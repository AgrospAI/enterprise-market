/**
 * Sends a chat request's trace to Langfuse, as the OpenTelemetry spans its
 * OTLP endpoint reads (/api/public/otel), with the attribute names of the
 * Langfuse SDK. The SDK itself is not used: it needs OpenTelemetry 2.x, and
 * the market's server logs use 3.x. The trace is complete when the request
 * ends, so it goes in one request, with no exporter to run.
 *
 * In Langfuse: one trace per request (its id is the turn id), in the session
 * of its conversation; a generation per call to the model, with its tokens; a
 * tool observation per tool call, with its result; an event per card. No
 * messages, answer or tool arguments: see _telemetry.ts.
 */
import { randomBytes } from 'crypto'
import type { TelemetryConfig, TurnTrace } from './_telemetry'

const SEND_TIMEOUT_MS = 5000
const SERVICE_NAME = 'enterprise-market'
const TRACE_NAME = 'chat-turn'

type ObservationType = 'agent' | 'generation' | 'tool' | 'event'
type Level = 'DEFAULT' | 'WARNING' | 'ERROR'

/** One Langfuse observation, before it becomes a span. */
export interface Observation {
  spanId: string
  parentSpanId?: string
  name: string
  type: ObservationType
  startTime: number
  endTime: number
  level?: Level
  statusMessage?: string
  model?: string
  usage?: { input: number; output: number; total: number }
  output?: string
  metadata?: Record<string, unknown>
}

export interface TraceTree {
  traceId: string
  /** Langfuse reads these on every span: they are set on all of them. */
  traceAttributes: Record<string, unknown>
  observations: Observation[]
}

/** The Langfuse trace id of a turn: its UUID without dashes, 32 hex digits. */
export function traceIdFor(turnId: string): string {
  return turnId.replace(/-/g, '').toLowerCase()
}

function newSpanId(): string {
  return randomBytes(8).toString('hex')
}

const LEVELS: Record<TurnTrace['status'], Level> = {
  ok: 'DEFAULT',
  sign_in: 'DEFAULT',
  aborted: 'WARNING',
  timeout: 'ERROR',
  error: 'ERROR'
}

/** What Langfuse shows for a turn, with nothing it should not see. */
export function turnToObservations(
  trace: TurnTrace,
  spanId: () => string = newSpanId
): TraceTree {
  const rootId = spanId()
  const end = trace.startedAt + trace.latencyMs
  const root: Observation = {
    spanId: rootId,
    name: TRACE_NAME,
    type: 'agent',
    startTime: trace.startedAt,
    endTime: end,
    level: LEVELS[trace.status],
    ...(trace.errorKind || trace.status !== 'ok'
      ? {
          statusMessage: [trace.errorKind ?? trace.status, trace.errorMessage]
            .filter(Boolean)
            .join(': ')
        }
      : {})
  }
  const rounds = trace.llmCalls.map(
    (call, index): Observation => ({
      spanId: spanId(),
      parentSpanId: rootId,
      name: `round ${index + 1}`,
      type: 'generation',
      startTime: call.startedAt,
      endTime: call.endedAt,
      model: call.model ?? trace.model,
      ...(call.usage
        ? {
            usage: {
              input: call.usage.promptTokens,
              output: call.usage.completionTokens,
              total: call.usage.promptTokens + call.usage.completionTokens
            }
          }
        : {})
    })
  )
  const tools = trace.tools.map((tool): Observation => {
    const endTime = tool.endedAt ?? end
    return {
      spanId: spanId(),
      parentSpanId: rootId,
      name: tool.name,
      type: 'tool',
      startTime: tool.startedAt ?? endTime,
      endTime,
      // Arguments are never sent: they can hold the user's words.
      ...(tool.result !== undefined ? { output: tool.result } : {}),
      ...(tool.isError ? { level: 'ERROR' as const } : {}),
      ...(tool.blocked ? { metadata: { blocked: tool.blocked } } : {})
    }
  })
  const cards = trace.intents.map(({ intentId, intent, at }): Observation => {
    const dataset = intent.kind === 'compute' ? intent.dataset : intent.asset
    return {
      spanId: spanId(),
      parentSpanId: rootId,
      name: `card ${intent.kind}`,
      type: 'event',
      startTime: at,
      endTime: at,
      metadata: {
        intentId,
        kind: intent.kind,
        datasetDid: dataset.did,
        datasetPrice: dataset.price ?? null,
        ...(intent.kind === 'compute'
          ? {
              algorithmDid: intent.algorithm.did,
              algorithmPrice: intent.algorithm.price ?? null,
              environmentCost: intent.environment.estimatedCost ?? null
            }
          : {})
      }
    }
  })

  const tags = [
    `status:${trace.status}`,
    ...(trace.errorKind ? [`error:${trace.errorKind}`] : []),
    trace.anonymous ? 'anonymous' : 'signed-in'
  ]
  const metadata: Record<string, unknown> = {
    model: trace.model,
    status: trace.status,
    errorKind: trace.errorKind,
    errorMessage: trace.errorMessage,
    anonymous: trace.anonymous,
    locale: trace.locale,
    settings: trace.settings,
    rounds: trace.rounds,
    promptTokens: trace.promptTokens,
    completionTokens: trace.completionTokens,
    maxContextTokens: trace.maxContextTokens,
    latencyMs: trace.latencyMs,
    firstTokenMs: trace.firstTokenMs,
    guardDropped: trace.guardDropped,
    historyRemoved: trace.historyRemoved
  }
  return {
    traceId: traceIdFor(trace.turnId),
    traceAttributes: {
      'langfuse.trace.name': TRACE_NAME,
      'session.id': trace.conversationId,
      ...(trace.userHash ? { 'user.id': trace.userHash } : {}),
      'langfuse.release': trace.appVersion,
      ...(trace.promptVersion
        ? { 'langfuse.version': trace.promptVersion }
        : {}),
      'langfuse.trace.tags': tags,
      ...Object.fromEntries(
        Object.entries(metadata)
          .filter(([, value]) => value !== undefined)
          .map(([key, value]) => [`langfuse.trace.metadata.${key}`, value])
      )
    },
    observations: [root, ...rounds, ...tools, ...cards]
  }
}

type OtlpValue =
  | { stringValue: string }
  | { intValue: string }
  | { doubleValue: number }
  | { boolValue: boolean }
  | { arrayValue: { values: OtlpValue[] } }

function otlpValue(value: unknown): OtlpValue {
  if (typeof value === 'string') return { stringValue: value }
  if (typeof value === 'boolean') return { boolValue: value }
  if (typeof value === 'number') {
    return Number.isSafeInteger(value)
      ? { intValue: String(value) }
      : { doubleValue: value }
  }
  if (Array.isArray(value) && value.every((v) => typeof v === 'string')) {
    return { arrayValue: { values: value.map((v) => ({ stringValue: v })) } }
  }
  // Objects, as the SDK sends them: JSON text.
  return { stringValue: JSON.stringify(value) }
}

function otlpAttributes(attributes: Record<string, unknown>) {
  return Object.entries(attributes)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => ({ key, value: otlpValue(value) }))
}

function nanos(ms: number): string {
  return `${BigInt(Math.round(ms)) * BigInt(1_000_000)}`
}

/** The OTLP/HTTP JSON body of a trace. */
export function toOtlp(tree: TraceTree) {
  const spans = tree.observations.map((o) => ({
    traceId: tree.traceId,
    spanId: o.spanId,
    ...(o.parentSpanId ? { parentSpanId: o.parentSpanId } : {}),
    name: o.name,
    kind: 1,
    startTimeUnixNano: nanos(o.startTime),
    endTimeUnixNano: nanos(Math.max(o.endTime, o.startTime)),
    attributes: otlpAttributes({
      ...tree.traceAttributes,
      'langfuse.observation.type': o.type,
      'langfuse.observation.level': o.level,
      'langfuse.observation.status_message': o.statusMessage,
      'langfuse.observation.model.name': o.model,
      'langfuse.observation.usage_details': o.usage
        ? JSON.stringify(o.usage)
        : undefined,
      'langfuse.observation.output': o.output,
      ...Object.fromEntries(
        Object.entries(o.metadata ?? {}).map(([key, value]) => [
          `langfuse.observation.metadata.${key}`,
          typeof value === 'string' ? value : JSON.stringify(value)
        ])
      )
    }),
    status: o.level === 'ERROR' ? { code: 2, message: o.statusMessage } : {}
  }))
  return {
    resourceSpans: [
      {
        resource: {
          attributes: otlpAttributes({ 'service.name': SERVICE_NAME })
        },
        scopeSpans: [{ scope: { name: 'agrospai-market-chat' }, spans }]
      }
    ]
  }
}

/** Sends one trace. Rejects on failure, without its content: the caller logs it. */
export async function sendTurn(
  config: TelemetryConfig,
  trace: TurnTrace,
  send: typeof fetch = fetch
): Promise<void> {
  const auth = Buffer.from(`${config.publicKey}:${config.secretKey}`).toString(
    'base64'
  )
  const response = await send(
    `${config.langfuseUrl}/api/public/otel/v1/traces`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${auth}`,
        // Without it Langfuse may take up to ten minutes to show the trace.
        'x-langfuse-ingestion-version': '4'
      },
      body: JSON.stringify(toOtlp(turnToObservations(trace))),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS)
    }
  )
  if (!response.ok) throw new Error(`Langfuse answered ${response.status}`)
}
