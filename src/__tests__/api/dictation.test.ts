/**
 * @jest-environment node
 */
import { generateKeyPairSync, KeyObject, verify } from 'crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts'
import { getDictationConfig } from '../../pages/api/chat/_config'
import {
  buildSessionCookie,
  getSiweConfig
} from '../../pages/api/siwe/_session'

const ORIGIN = 'https://market.example'
const keys = generateKeyPairSync('ed25519')
const PEM = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()

const ENV = {
  SIWE_SESSION_SECRET: 'x'.repeat(32),
  SIWE_ORIGIN: ORIGIN,
  SIWE_CHAIN_ID: '11155420',
  MCP_URL: 'http://mcp.test/mcp',
  MCP_AUTH_TOKEN: 'token-token-token',
  CHAT_LLM_BASE_URL: 'http://llm.test/api',
  CHAT_LLM_API_KEY: 'llm-key',
  CHAT_LLM_MODEL: 'model',
  STT_REALTIME_URL: 'wss://asr.test/v1/listen',
  STT_REALTIME_SIGNING_KEY: PEM
}

function request(overrides: Partial<NextApiRequest> = {}): NextApiRequest {
  return {
    method: 'POST',
    headers: { origin: ORIGIN },
    cookies: {},
    socket: { remoteAddress: '10.0.0.1' },
    ...overrides
  } as unknown as NextApiRequest
}

function response() {
  const result = {
    statusCode: 0,
    body: undefined as any,
    headers: {} as Record<string, string>
  }
  const res = {
    setHeader(name: string, value: string) {
      result.headers[name.toLowerCase()] = value
      return res
    },
    status(code: number) {
      result.statusCode = code
      return res
    },
    json(body: unknown) {
      result.body = body
      return res
    }
  }
  return { res: res as unknown as NextApiResponse, result }
}

/** What the streaming service checks, with only the public key. */
function readToken(token: string, publicKey: KeyObject = keys.publicKey) {
  const [body, signature] = token.split('.')
  const valid = verify(
    null,
    Buffer.from(body),
    publicKey,
    Buffer.from(signature, 'base64url')
  )
  return {
    valid,
    claims: JSON.parse(Buffer.from(body, 'base64url').toString())
  }
}

describe('/api/chat/dictation', () => {
  let handler: typeof import('../../pages/api/chat/dictation').default

  beforeEach(async () => {
    jest.resetModules()
    // A developer's .env may set these: each test sets what it needs.
    for (const name of Object.keys(process.env)) {
      if (name.startsWith('STT_')) delete process.env[name]
    }
    Object.assign(process.env, ENV)
    delete process.env.CHAT_ANONYMOUS_RATE_LIMIT_PER_MINUTE
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    handler = (await import('../../pages/api/chat/dictation')).default
  })

  afterEach(() => jest.restoreAllMocks())

  it('reads the configuration', () => {
    expect(getDictationConfig()).toMatchObject({
      url: 'wss://asr.test/v1/listen',
      audience: 'qwen3-asr-realtime',
      rateLimitPerMinute: 20
    })
    // Kept on one line, with \n for the newlines.
    process.env.STT_REALTIME_SIGNING_KEY = PEM.replace(/\n/g, '\\n')
    expect(getDictationConfig()).toBeDefined()
  })

  it('is off without a valid URL or Ed25519 key', () => {
    process.env.STT_REALTIME_URL = 'https://asr.test'
    expect(getDictationConfig()).toBeUndefined()
    process.env.STT_REALTIME_URL = ENV.STT_REALTIME_URL
    process.env.STT_REALTIME_SIGNING_KEY = generateKeyPairSync('rsa', {
      modulusLength: 1024
    })
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString()
    expect(getDictationConfig()).toBeUndefined()
    delete process.env.STT_REALTIME_SIGNING_KEY
    expect(getDictationConfig()).toBeUndefined()
  })

  it('gives a visitor a one-minute, single-use pass the service can check', async () => {
    const { res, result } = response()
    const before = Math.floor(Date.now() / 1000)
    await handler(request(), res)
    expect(result.statusCode).toBe(200)
    expect(result.headers['cache-control']).toBe('no-store')
    expect(result.body.url).toBe('wss://asr.test/v1/listen')

    const { valid, claims } = readToken(result.body.token)
    expect(valid).toBe(true)
    expect(claims.aud).toBe('qwen3-asr-realtime')
    expect(claims.exp).toBeGreaterThanOrEqual(before + 60)
    expect(claims.exp).toBeLessThanOrEqual(before + 61)
    expect(typeof claims.jti).toBe('string')

    const again = response()
    await handler(request(), again.res)
    expect(readToken(again.result.body.token).claims.jti).not.toBe(claims.jti)

    const otherKey = generateKeyPairSync('ed25519').publicKey
    expect(readToken(result.body.token, otherKey).valid).toBe(false)
  })

  it('gives one to a signed-in user', async () => {
    process.env.CHAT_ANONYMOUS_RATE_LIMIT_PER_MINUTE = '0'
    const { address } = privateKeyToAccount(generatePrivateKey())
    const cookie = await buildSessionCookie(address, getSiweConfig()!)
    const token = cookie.split(';')[0].split('=')[1]
    const { res, result } = response()
    await handler(request({ cookies: { siwe_session: token } }), res)
    expect(result.statusCode).toBe(200)
  })

  it('answers 404 when dictation is not set up', async () => {
    delete process.env.STT_REALTIME_URL
    const { res, result } = response()
    await handler(request(), res)
    expect(result.statusCode).toBe(404)
  })

  it('refuses other sites, other methods, and visitors where the chat needs a session', async () => {
    const foreign = response()
    await handler(
      request({ headers: { origin: 'https://evil.example' } }),
      foreign.res
    )
    expect(foreign.result.statusCode).toBe(403)

    const get = response()
    await handler(request({ method: 'GET' }), get.res)
    expect(get.result.statusCode).toBe(405)

    process.env.CHAT_ANONYMOUS_RATE_LIMIT_PER_MINUTE = '0'
    const anonymous = response()
    await handler(request(), anonymous.res)
    expect(anonymous.result.statusCode).toBe(401)
  })

  it('limits how many sessions are started a minute', async () => {
    process.env.STT_RATE_LIMIT_PER_MINUTE = '2'
    const statuses: number[] = []
    for (let i = 0; i < 3; i++) {
      const { res, result } = response()
      await handler(request(), res)
      statuses.push(result.statusCode)
      if (result.statusCode === 429) {
        expect(Number(result.headers['retry-after'])).toBeGreaterThan(0)
      }
    }
    expect(statuses).toEqual([200, 200, 429])
  })
})
