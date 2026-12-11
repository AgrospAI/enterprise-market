/**
 * @jest-environment node
 */
import {
  FEEDBACK_TOKEN_TTL_MS,
  MAX_ERROR_MESSAGE_LENGTH,
  createTurnRecorder,
  feedbackToken,
  getTelemetryConfig,
  parseTelemetryRequest,
  promptVersion,
  userHash,
  verifyFeedbackToken
} from '../../pages/api/chat/_telemetry'
import { NO_ANSWER, OUT_OF_ROUNDS } from '../../pages/api/chat/_loop'
import {
  USER,
  computeIntent,
  downloadIntent
} from '../../../.jest/__fixtures__/chatIntents'

const SECRET = 's'.repeat(32)
const TURN = '0b7c4a52-8f1e-4d3a-9b6c-1e2f3a4b5c6d'
const CONVERSATION = '6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d'

describe('getTelemetryConfig', () => {
  const ENV = {
    LANGFUSE_BASE_URL: 'https://langfuse.example/',
    LANGFUSE_PUBLIC_KEY: 'pk-lf-1',
    LANGFUSE_SECRET_KEY: 'sk-lf-1',
    CHAT_TELEMETRY_SECRET: SECRET
  }
  afterEach(() => {
    for (const key of Object.keys(ENV)) delete process.env[key]
  })

  it('is off unless Langfuse and the secret are all set', () => {
    expect(getTelemetryConfig()).toBeUndefined()
    for (const missing of Object.keys(ENV)) {
      Object.assign(process.env, ENV)
      delete process.env[missing]
      expect(getTelemetryConfig()).toBeUndefined()
    }
  })

  it('is off with a short secret', () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    Object.assign(process.env, ENV, { CHAT_TELEMETRY_SECRET: 'short' })
    expect(getTelemetryConfig()).toBeUndefined()
  })

  it('reads Langfuse without a trailing slash', () => {
    Object.assign(process.env, ENV)
    expect(getTelemetryConfig()).toEqual({
      langfuseUrl: 'https://langfuse.example',
      publicKey: 'pk-lf-1',
      secretKey: 'sk-lf-1',
      secret: SECRET
    })
  })
})

describe('parseTelemetryRequest', () => {
  it('reads the conversation and the level', () => {
    expect(
      parseTelemetryRequest({
        conversationId: CONVERSATION.toUpperCase(),
        telemetry: 'off'
      })
    ).toEqual({ conversationId: CONVERSATION, level: 'off' })
  })

  it('defaults to metadata, and keeps content as metadata until consent exists', () => {
    expect(parseTelemetryRequest({})).toEqual({ level: 'metadata' })
    expect(parseTelemetryRequest({ telemetry: 'content' }).level).toBe(
      'metadata'
    )
  })

  it('ignores a conversation id that is not a UUID', () => {
    expect(
      parseTelemetryRequest({ conversationId: "x'; drop table chat_turns" })
    ).toEqual({ level: 'metadata' })
  })
})

describe('feedback tokens', () => {
  const now = Date.UTC(2026, 11, 9)

  it('accepts the token issued for the turn', () => {
    const token = feedbackToken(TURN, SECRET, now)
    expect(verifyFeedbackToken(TURN, token, SECRET, now + 1000)).toBe(true)
  })

  it('refuses it for another turn, with another secret, or tampered', () => {
    const token = feedbackToken(TURN, SECRET, now)
    expect(verifyFeedbackToken(CONVERSATION, token, SECRET, now)).toBe(false)
    expect(verifyFeedbackToken(TURN, token, 'o'.repeat(32), now)).toBe(false)
    const [seconds, signature] = token.split('.')
    expect(
      verifyFeedbackToken(TURN, `${Number(seconds) + 1}.${signature}`, SECRET)
    ).toBe(false)
    expect(verifyFeedbackToken(TURN, `${seconds}.`, SECRET, now)).toBe(false)
    expect(verifyFeedbackToken(TURN, undefined, SECRET, now)).toBe(false)
  })

  it('expires after a week', () => {
    const token = feedbackToken(TURN, SECRET, now)
    expect(
      verifyFeedbackToken(TURN, token, SECRET, now + FEEDBACK_TOKEN_TTL_MS + 1)
    ).toBe(false)
  })
})

describe('userHash', () => {
  it('is the same for a wallet whatever its case, and does not contain it', () => {
    const hash = userHash(USER, SECRET)
    expect(userHash(USER.toUpperCase(), SECRET)).toBe(hash)
    expect(hash).not.toContain(USER.toLowerCase().slice(2, 10))
    expect(userHash(USER, 'o'.repeat(32))).not.toBe(hash)
  })
})

describe('promptVersion', () => {
  const tool = {
    type: 'function' as const,
    function: {
      name: 'search_assets',
      description: 'Searches.',
      parameters: {}
    }
  }

  it('changes with the prompt or with any tool definition', () => {
    const version = promptVersion('prompt', [tool])
    expect(version).toMatch(/^[0-9a-f]{12}$/)
    expect(promptVersion('prompt', [tool])).toBe(version)
    expect(promptVersion('prompt.', [tool])).not.toBe(version)
    expect(
      promptVersion('prompt', [
        { ...tool, function: { ...tool.function, description: 'Finds.' } }
      ])
    ).not.toBe(version)
  })
})

describe('createTurnRecorder', () => {
  const start = 1_000_000
  const recorder = (anonymous = false) =>
    createTurnRecorder({
      turnId: TURN,
      conversationId: CONVERSATION,
      anonymous,
      model: 'configured-model',
      appVersion: 'abc123',
      settings: { guard: true },
      startedAt: start
    })

  it('collects the trace of a request from what it streams', () => {
    const turn = recorder()
    turn.setPromptVersion('0123456789ab')
    turn.llmCall({
      startedAt: start + 10,
      endedAt: start + 400,
      usage: { promptTokens: 100, completionTokens: 5 }
    })
    turn.observer.tool({
      name: 'search_assets',
      result: 'x'.repeat(20_000),
      isError: false,
      latencyMs: 40
    })
    turn.llmCall({
      startedAt: start + 500,
      endedAt: start + 1900,
      usage: { promptTokens: 300, completionTokens: 50 },
      model: 'served'
    })
    turn.event({ type: 'text', delta: 'Hi' }, start + 900)
    turn.event({ type: 'text', delta: ' there' }, start + 950)
    const intent = computeIntent()
    turn.event({ type: 'intent', intent, intentId: 'i-1' })
    turn.event({ type: 'guard', dropped: 2 })
    turn.observer.historyRemoved(1)
    turn.event({
      type: 'usage',
      usage: { promptTokens: 300, completionTokens: 50, model: 'served' }
    })

    const trace = turn.finish(undefined, start + 2000)
    expect(trace).toMatchObject({
      turnId: TURN,
      conversationId: CONVERSATION,
      model: 'served',
      promptVersion: '0123456789ab',
      status: 'ok',
      rounds: 2,
      promptTokens: 400,
      completionTokens: 55,
      maxContextTokens: 350,
      latencyMs: 2000,
      firstTokenMs: 900,
      guardDropped: 2,
      historyRemoved: 1,
      startedAt: start,
      llmCalls: [
        expect.objectContaining({ startedAt: start + 10 }),
        expect.objectContaining({ model: 'served' })
      ],
      intents: [{ intentId: 'i-1', intent, at: expect.any(Number) }]
    })
    expect(trace.errorKind).toBeUndefined()
    expect(trace.tools[0].result).toHaveLength(16_000)
  })

  it('gives each way of failing its status and kind', () => {
    const noAnswer = recorder()
    noAnswer.event({ type: 'error', message: NO_ANSWER })
    expect(noAnswer.finish()).toMatchObject({
      status: 'error',
      errorKind: 'no_answer'
    })

    const outOfRounds = recorder()
    outOfRounds.event({ type: 'error', message: OUT_OF_ROUNDS })
    expect(outOfRounds.finish().errorKind).toBe('out_of_rounds')

    const crashed = recorder()
    crashed.event({ type: 'error', message: 'The assistant is unavailable' })
    expect(crashed.finish('exception')).toMatchObject({
      status: 'error',
      errorKind: 'exception'
    })

    const failed = recorder()
    failed.failed('  The language model answered\n HTTP 400: Model not found ')
    expect(failed.finish('exception').errorMessage).toBe(
      'The language model answered HTTP 400: Model not found'
    )
    const long = recorder()
    long.failed('x'.repeat(1000))
    expect(long.finish('exception').errorMessage).toHaveLength(
      MAX_ERROR_MESSAGE_LENGTH
    )
    // A message without a failure is not kept.
    const fine = recorder()
    fine.failed('stale')
    expect(fine.finish()).not.toHaveProperty('errorMessage')

    expect(recorder().finish('timeout').status).toBe('timeout')
    expect(recorder().finish('aborted').status).toBe('aborted')

    const signIn = recorder(true)
    signIn.event({ type: 'signIn' })
    expect(signIn.finish().status).toBe('sign_in')
  })

  it('gives a conversation of its own to a request without one', () => {
    const turn = createTurnRecorder({
      anonymous: true,
      model: 'm',
      appVersion: 'v',
      settings: {}
    })
    expect(turn.finish().conversationId).toMatch(/^[0-9a-f-]{36}$/)
  })
})
