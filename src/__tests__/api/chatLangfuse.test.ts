/**
 * @jest-environment node
 */
import {
  sendTurn,
  toOtlp,
  traceIdFor,
  turnToObservations
} from '../../pages/api/chat/_langfuse'
import { createTurnRecorder } from '../../pages/api/chat/_telemetry'
import {
  computeIntent,
  downloadIntent
} from '../../../.jest/__fixtures__/chatIntents'

const TURN = '0b7c4a52-8f1e-4d3a-9b6c-1e2f3a4b5c6d'
const CONVERSATION = '6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d'
const START = 1_765_400_000_000
const CONFIG = {
  langfuseUrl: 'https://langfuse.example',
  publicKey: 'pk-lf-1',
  secretKey: 'sk-lf-1',
  secret: 's'.repeat(32)
}

function trace({ fail = false } = {}) {
  const turn = createTurnRecorder({
    turnId: TURN,
    conversationId: CONVERSATION,
    userHash: 'h'.repeat(32),
    anonymous: false,
    locale: 'es',
    model: 'configured',
    appVersion: 'abc123',
    settings: { guard: true },
    startedAt: START
  })
  turn.setPromptVersion('251827ff3221')
  turn.llmCall({
    startedAt: START + 10,
    endedAt: START + 400,
    usage: { promptTokens: 100, completionTokens: 5 },
    model: 'served'
  })
  turn.observer.tool({
    name: 'search_assets',
    args: { query: 'lo que escribió el usuario' },
    result: '{"total":4}',
    isError: false,
    startedAt: START + 410,
    latencyMs: 300
  })
  turn.observer.tool({ name: 'sign_in', isError: false, blocked: 'sign_in' })
  turn.llmCall({ startedAt: START + 800, endedAt: START + 1900 })
  turn.event({ type: 'intent', intent: computeIntent(), intentId: 'i-1' })
  turn.event({ type: 'intent', intent: downloadIntent(), intentId: 'i-2' })
  if (fail)
    turn.event({ type: 'error', message: 'The model returned no answer.' })
  return turn.finish(undefined, START + 2000)
}

let ids = 0
const spanId = () => (++ids).toString(16).padStart(16, '0')

describe('turnToObservations', () => {
  beforeEach(() => {
    ids = 0
  })

  it("makes the turn a trace in its conversation's session", () => {
    const tree = turnToObservations(trace(), spanId)
    expect(tree.traceId).toBe('0b7c4a528f1e4d3a9b6c1e2f3a4b5c6d')
    expect(tree.traceId).toBe(traceIdFor(TURN))
    expect(tree.traceAttributes).toMatchObject({
      'langfuse.trace.name': 'chat-turn',
      'session.id': CONVERSATION,
      'user.id': 'h'.repeat(32),
      'langfuse.release': 'abc123',
      'langfuse.version': '251827ff3221',
      'langfuse.trace.tags': ['status:ok', 'signed-in'],
      'langfuse.trace.metadata.rounds': 2,
      'langfuse.trace.metadata.locale': 'es',
      'langfuse.trace.metadata.settings': { guard: true }
    })
  })

  it('has a root, a generation per round, a tool per call and an event per card', () => {
    const [root, ...rest] = turnToObservations(trace(), spanId).observations
    expect(root).toMatchObject({
      name: 'chat-turn',
      type: 'agent',
      startTime: START,
      endTime: START + 2000,
      level: 'DEFAULT'
    })
    expect(rest.every((o) => o.parentSpanId === root.spanId)).toBe(true)
    expect(rest.map((o) => `${o.type}:${o.name}`)).toEqual([
      'generation:round 1',
      'generation:round 2',
      'tool:search_assets',
      'tool:sign_in',
      'event:card compute',
      'event:card download'
    ])
    expect(rest[0]).toMatchObject({
      model: 'served',
      usage: { input: 100, output: 5, total: 105 },
      startTime: START + 10,
      endTime: START + 400
    })
    expect(rest[1]).toMatchObject({ model: 'configured' })
    expect(rest[1].usage).toBeUndefined()
    expect(rest[2]).toMatchObject({
      output: '{"total":4}',
      startTime: START + 410
    })
    expect(rest[3]).toMatchObject({ metadata: { blocked: 'sign_in' } })
    expect(rest[4].metadata).toMatchObject({
      intentId: 'i-1',
      kind: 'compute',
      datasetDid: computeIntent().dataset.did,
      algorithmDid: computeIntent().algorithm.did
    })
  })

  it('never sends what the user wrote', () => {
    const body = JSON.stringify(toOtlp(turnToObservations(trace(), spanId)))
    expect(body).not.toContain('lo que escribió el usuario')
    expect(body).not.toContain('"langfuse.observation.input"')
  })

  it('marks a failed turn as an error', () => {
    const tree = turnToObservations(trace({ fail: true }), spanId)
    expect(tree.observations[0]).toMatchObject({
      level: 'ERROR',
      statusMessage: 'no_answer'
    })
    expect(tree.traceAttributes['langfuse.trace.tags']).toEqual([
      'status:error',
      'error:no_answer',
      'signed-in'
    ])
  })

  it('says what the failure said', () => {
    const turn = createTurnRecorder({
      turnId: TURN,
      conversationId: CONVERSATION,
      anonymous: true,
      model: 'configured',
      appVersion: 'abc123',
      settings: {},
      startedAt: START
    })
    turn.failed('The language model answered HTTP 400: Model not found')
    const tree = turnToObservations(
      turn.finish('exception', START + 170),
      spanId
    )
    expect(tree.observations[0]).toMatchObject({
      level: 'ERROR',
      statusMessage:
        'exception: The language model answered HTTP 400: Model not found'
    })
    expect(tree.traceAttributes['langfuse.trace.metadata.errorMessage']).toBe(
      'The language model answered HTTP 400: Model not found'
    )
  })
})

describe('toOtlp', () => {
  it('writes OTLP JSON spans with Langfuse attributes', () => {
    ids = 0
    const body = toOtlp(turnToObservations(trace(), spanId))
    const [resource] = body.resourceSpans
    const [{ spans }] = resource.scopeSpans
    expect(spans).toHaveLength(7)
    const [root, round] = spans
    expect(root).toMatchObject({
      traceId: traceIdFor(TURN),
      spanId: '0000000000000001',
      name: 'chat-turn',
      startTimeUnixNano: `${START}000000`,
      endTimeUnixNano: `${START + 2000}000000`
    })
    expect(root).not.toHaveProperty('parentSpanId')
    const attr = (span: typeof root, key: string) =>
      span.attributes.find((a) => a.key === key)?.value
    expect(attr(root, 'session.id')).toEqual({ stringValue: CONVERSATION })
    expect(attr(root, 'langfuse.trace.tags')).toEqual({
      arrayValue: {
        values: [{ stringValue: 'status:ok' }, { stringValue: 'signed-in' }]
      }
    })
    expect(attr(root, 'langfuse.trace.metadata.rounds')).toEqual({
      intValue: '2'
    })
    expect(round.parentSpanId).toBe('0000000000000001')
    expect(attr(round, 'langfuse.observation.type')).toEqual({
      stringValue: 'generation'
    })
    expect(attr(round, 'langfuse.observation.usage_details')).toEqual({
      stringValue: '{"input":100,"output":5,"total":105}'
    })
    // Trace attributes go on every span, so Langfuse can filter by them.
    expect(spans.every((s) => attr(s, 'session.id'))).toBe(true)
  })
})

describe('sendTurn', () => {
  it('posts the trace to the OTLP endpoint of Langfuse', async () => {
    const send = jest.fn(async () => new Response(null, { status: 200 }))
    await sendTurn(CONFIG, trace(), send as unknown as typeof fetch)

    const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://langfuse.example/api/public/otel/v1/traces')
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({
      'Content-Type': 'application/json',
      Authorization: `Basic ${Buffer.from('pk-lf-1:sk-lf-1').toString(
        'base64'
      )}`,
      'x-langfuse-ingestion-version': '4'
    })
    const body = JSON.parse(init.body as string)
    expect(body.resourceSpans[0].scopeSpans[0].spans[0].traceId).toBe(
      traceIdFor(TURN)
    )
  })

  it('rejects when Langfuse refuses it', async () => {
    const send = jest.fn(async () => new Response('no', { status: 401 }))
    await expect(
      sendTurn(CONFIG, trace(), send as unknown as typeof fetch)
    ).rejects.toThrow('Langfuse answered 401')
  })
})
