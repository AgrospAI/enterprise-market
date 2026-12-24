/**
 * @jest-environment node
 */
import { generateKeyPairSync } from 'crypto'
import { Readable } from 'stream'
import type { NextApiRequest, NextApiResponse } from 'next'

const ORIGIN = 'https://market.example'
const PEM = generateKeyPairSync('ed25519')
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString()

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
  STT_REALTIME_SIGNING_KEY: PEM,
  STT_URL: 'http://stt.test/v1/',
  STT_API_KEY: 'stt-key'
}

const originalFetch = global.fetch

describe('/api/chat/transcribe', () => {
  let route: typeof import('../../pages/api/chat/transcribe')
  const fetchMock = jest.fn()

  beforeEach(async () => {
    jest.resetModules()
    for (const name of Object.keys(process.env)) {
      if (name.startsWith('STT_')) delete process.env[name]
    }
    Object.assign(process.env, ENV)
    delete process.env.CHAT_ANONYMOUS_RATE_LIMIT_PER_MINUTE
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    fetchMock.mockReset()
    fetchMock.mockResolvedValue(Response.json({ text: ' Hello. ' }))
    global.fetch = fetchMock
    route = await import('../../pages/api/chat/transcribe')
  })

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  async function post(chunks: Buffer[], headers: Record<string, string> = {}) {
    const req = Object.assign(Readable.from(chunks), {
      method: 'POST',
      headers: { origin: ORIGIN, ...headers },
      cookies: {},
      socket: { remoteAddress: '10.0.0.1' }
    }) as unknown as NextApiRequest
    const result = { statusCode: 0, body: undefined as any }
    const res = {
      setHeader: () => res,
      status(code: number) {
        result.statusCode = code
        return res
      },
      json(body: unknown) {
        result.body = body
        return res
      }
    }
    await route.default(req, res as unknown as NextApiResponse)
    return result
  }

  it('sends the whole recording as one WAV file', async () => {
    const result = await post([Buffer.from([1, 2, 3]), Buffer.from([4])])
    expect(result).toEqual({ statusCode: 200, body: { text: 'Hello.' } })

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('http://stt.test/v1/audio/transcriptions')
    expect(init.headers.Authorization).toBe('Bearer stt-key')
    expect(init.body.get('model')).toBe('qwen3-asr-1.7b')
    expect(init.body.get('response_format')).toBe('json')
    expect(init.body.get('prompt')).toContain('AgrospAI')
    const wav = Buffer.from(await init.body.get('file').arrayBuffer())
    expect(wav.toString('latin1', 0, 4)).toBe('RIFF')
    expect(wav.readUInt32LE(24)).toBe(16_000)
    expect(wav.readUInt32LE(40)).toBe(4)
    expect(Array.from(wav.subarray(44))).toEqual([1, 2, 3, 4])
  })

  it.each(['agrospay', 'Agro Spai', 'agrosp-AI', 'AgroSpa A.I', 'AgrospAI'])(
    'spells the brand right: %s',
    async (heard) => {
      fetchMock.mockResolvedValue(Response.json({ text: `In ${heard}, find` }))
      const { body } = await post([Buffer.alloc(2)])
      expect(body.text).toBe('In AgrospAI, find')
    }
  )

  it('leaves other words alone', async () => {
    const text = 'Agrospace and agro spas in agronomy'
    fetchMock.mockResolvedValue(Response.json({ text }))
    expect((await post([Buffer.alloc(2)])).body.text).toBe(text)
  })

  it('refuses what is not a dictation', async () => {
    expect((await post([])).statusCode).toBe(400)
    expect((await post([Buffer.alloc(3)])).statusCode).toBe(400)
    const half = Buffer.alloc(route.MAX_AUDIO_BYTES / 2 + 2)
    expect((await post([half, half])).statusCode).toBe(413)
    expect(
      (await post([Buffer.alloc(2)], { origin: 'https://evil.example' }))
        .statusCode
    ).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('answers 404 when it is not set up', async () => {
    delete process.env.STT_API_KEY
    expect((await post([Buffer.alloc(2)])).statusCode).toBe(404)
  })

  it('answers 502 when the model fails', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 500 }))
    expect((await post([Buffer.alloc(2)])).statusCode).toBe(502)
    fetchMock.mockRejectedValue(new Error('down'))
    expect((await post([Buffer.alloc(2)])).statusCode).toBe(502)
  })
})
