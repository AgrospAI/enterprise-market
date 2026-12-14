/**
 * Chat telemetry: what the chat did in each request, sent to Langfuse
 * (_langfuse.ts) so failures can be reviewed and turned into eval cases. See
 * docs/chat-telemetry-proposal.md.
 *
 * Off unless LANGFUSE_BASE_URL, LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY and
 * CHAT_TELEMETRY_SECRET are set. At the "metadata" level no conversation text
 * is sent: no messages, no answer, no tool arguments (they can hold the user's
 * words). Tool results are sent: they are public catalogue data. A failure to
 * send never affects the chat.
 */
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto'
import type { ChatStreamEvent } from 'src/@types/Chat'
import type { ChatIntent } from 'src/@types/ChatIntent'
import type { LlmTool, LlmUsage } from './_llm'
import { NO_ANSWER, OUT_OF_ROUNDS } from './_loop'

export type TelemetryLevel = 'off' | 'metadata' | 'content'

export interface TelemetryConfig {
  /** Langfuse, without a trailing slash: https://langfuse.example */
  langfuseUrl: string
  publicKey: string
  secretKey: string
  /** Signs rating tokens and hashes wallets. */
  secret: string
}

const MIN_SECRET_LENGTH = 32
/** How long a feedback token lets its holder rate the answer. */
export const FEEDBACK_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MAX_RESULT_CHARS = 16_000
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** The telemetry configuration, or undefined when telemetry is off. */
export function getTelemetryConfig(): TelemetryConfig | undefined {
  const {
    LANGFUSE_BASE_URL: langfuseUrl,
    LANGFUSE_PUBLIC_KEY: publicKey,
    LANGFUSE_SECRET_KEY: secretKey,
    CHAT_TELEMETRY_SECRET: secret
  } = process.env
  if (!langfuseUrl || !publicKey || !secretKey || !secret) return undefined
  if (secret.length < MIN_SECRET_LENGTH) {
    console.error(
      `CHAT_TELEMETRY_SECRET must have at least ${MIN_SECRET_LENGTH} characters: chat telemetry is off`
    )
    return undefined
  }
  return {
    langfuseUrl: langfuseUrl.replace(/\/+$/, ''),
    publicKey,
    secretKey,
    secret
  }
}

/**
 * What the browser asked to be kept, and which conversation the request is
 * part of. "content" needs the consent the chat does not ask for yet, so it is
 * kept as "metadata" until it does.
 */
export function parseTelemetryRequest(body: unknown): {
  conversationId?: string
  level: TelemetryLevel
} {
  const { conversationId, telemetry } = (body ?? {}) as Record<string, unknown>
  return {
    ...(typeof conversationId === 'string' && UUID_RE.test(conversationId)
      ? { conversationId: conversationId.toLowerCase() }
      : {}),
    level: telemetry === 'off' ? 'off' : 'metadata'
  }
}

function hmac(secret: string, purpose: string, value: string): Buffer {
  return createHmac('sha256', secret).update(`${purpose}\n${value}`).digest()
}

/** The wallet as the database knows it: the same for every turn, not reversible. */
export function userHash(address: string, secret: string): string {
  return hmac(secret, 'user', address.toLowerCase())
    .toString('hex')
    .slice(0, 32)
}

/**
 * Proof that whoever sends a rating for a turn received its answer: the
 * server signs the turn and when it was issued, and nobody else can.
 */
export function feedbackToken(
  turnId: string,
  secret: string,
  issuedAt = Date.now()
): string {
  const seconds = Math.floor(issuedAt / 1000)
  const signature = hmac(secret, 'feedback', `${turnId}.${seconds}`)
  return `${seconds}.${signature.toString('base64url')}`
}

export function verifyFeedbackToken(
  turnId: string,
  token: unknown,
  secret: string,
  now = Date.now()
): boolean {
  if (typeof token !== 'string') return false
  const [seconds, signature, ...rest] = token.split('.')
  const issuedAt = Number(seconds) * 1000
  if (rest.length || !signature || !Number.isSafeInteger(issuedAt)) {
    return false
  }
  if (issuedAt > now + 60_000 || now - issuedAt > FEEDBACK_TOKEN_TTL_MS) {
    return false
  }
  const expected = hmac(secret, 'feedback', `${turnId}.${seconds}`)
  const given = Buffer.from(signature, 'base64url')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/**
 * Everything the model reads as instructions: the system prompt and the tool
 * definitions the MCP server sent. Any change to either changes it.
 */
export function promptVersion(systemPrompt: string, tools: LlmTool[]): string {
  return createHash('sha256')
    .update(JSON.stringify({ systemPrompt, tools }))
    .digest('hex')
    .slice(0, 12)
}

/** A tool call as the chat loop saw it. */
export interface ToolObservation {
  name: string
  args?: unknown
  result?: string
  isError: boolean
  /** Why it did not reach the MCP server, when it did not. */
  blocked?:
    | 'no_lookup'
    | 'out_of_scope'
    | 'unavailable'
    | 'sign_in'
    | 'too_many'
  /** When the call started, for calls that reached the MCP server. */
  startedAt?: number
  latencyMs?: number
  /** When the loop had its result; stamped by the recorder. */
  endedAt?: number
}

/** One call to the model: a round of the loop. */
export interface LlmCallRecord {
  startedAt: number
  endedAt: number
  usage?: LlmUsage
  /** The model the server says answered, when it says. */
  model?: string
}

/** What the chat loop reports to telemetry beyond what it streams. */
export interface LoopObserver {
  tool: (observation: ToolObservation) => void
  /** Assets earlier answers named that the catalogue does not have. */
  historyRemoved: (count: number) => void
}

export type TurnStatus = 'ok' | 'error' | 'timeout' | 'aborted' | 'sign_in'

export interface IntentRecord {
  intentId: string
  intent: ChatIntent
  /** When the card reached the browser. */
  at: number
}

export interface TurnTrace {
  turnId: string
  startedAt: number
  conversationId: string
  userHash?: string
  anonymous: boolean
  locale?: string
  model: string
  promptVersion?: string
  appVersion: string
  settings: Record<string, unknown>
  status: TurnStatus
  errorKind?: string
  /** What the failure said ("The language model answered HTTP 400: Model not found"). */
  errorMessage?: string
  rounds: number
  llmCalls: LlmCallRecord[]
  promptTokens?: number
  completionTokens?: number
  maxContextTokens?: number
  latencyMs: number
  firstTokenMs?: number
  guardDropped: number
  historyRemoved: number
  tools: ToolObservation[]
  intents: IntentRecord[]
}

/** Longest error message kept in a trace. */
export const MAX_ERROR_MESSAGE_LENGTH = 300

/** How the request ended, when the handler knows better than the stream. */
export type TurnEnding = 'timeout' | 'aborted' | 'exception'

/** Error messages the loop streams, as error kinds. */
const ERROR_KINDS: Record<string, string> = {
  [NO_ANSWER]: 'no_answer',
  [OUT_OF_ROUNDS]: 'out_of_rounds'
}

/**
 * Collects one request's trace from the events it streams, the tool calls of
 * the loop and the model calls, then hands it over with finish().
 */
export function createTurnRecorder({
  turnId = randomUUID(),
  conversationId,
  userHash,
  anonymous,
  locale,
  model,
  appVersion,
  settings,
  startedAt = Date.now()
}: {
  turnId?: string
  conversationId?: string
  userHash?: string
  anonymous: boolean
  locale?: string
  model: string
  appVersion: string
  settings: Record<string, unknown>
  startedAt?: number
}) {
  const conversation = conversationId ?? randomUUID()
  const tools: ToolObservation[] = []
  const intents: IntentRecord[] = []
  const llmCalls: LlmCallRecord[] = []
  let promptVersionValue: string | undefined
  let servedModel: string | undefined
  let promptTokens: number | undefined
  let completionTokens: number | undefined
  let maxContextTokens: number | undefined
  let firstTokenMs: number | undefined
  let guardDropped = 0
  let historyRemoved = 0
  let errorKind: string | undefined
  let errorMessage: string | undefined
  let askedToSignIn = false

  const observer: LoopObserver = {
    tool: (observation) => {
      tools.push({
        ...observation,
        endedAt: Date.now(),
        ...(observation.result !== undefined
          ? { result: observation.result.slice(0, MAX_RESULT_CHARS) }
          : {})
      })
    },
    historyRemoved: (count) => {
      historyRemoved += count
    }
  }

  return {
    turnId,
    conversationId: conversation,
    observer,
    setPromptVersion(value: string) {
      promptVersionValue = value
    },
    /** One call to the model: a round of the loop. */
    llmCall(call: LlmCallRecord) {
      llmCalls.push(call)
      const { usage } = call
      if (!usage) return
      promptTokens = (promptTokens ?? 0) + usage.promptTokens
      completionTokens = (completionTokens ?? 0) + usage.completionTokens
    },
    event(event: ChatStreamEvent, now = Date.now()) {
      if (event.type === 'text' && firstTokenMs === undefined) {
        firstTokenMs = now - startedAt
      }
      if (event.type === 'intent' && event.intentId) {
        intents.push({
          intentId: event.intentId,
          intent: event.intent,
          at: now
        })
      }
      if (event.type === 'guard') guardDropped += event.dropped
      if (event.type === 'signIn') askedToSignIn = true
      if (event.type === 'error') {
        errorKind ??= ERROR_KINDS[event.message] ?? 'error'
      }
      if (event.type === 'usage') {
        maxContextTokens =
          event.usage.promptTokens + event.usage.completionTokens
        if (event.usage.model) servedModel = event.usage.model
      }
    },
    /** The message of the error that ended the request, cut to one short line. */
    failed(message: string | undefined) {
      const line = message?.replace(/\s+/g, ' ').trim()
      if (line) errorMessage = line.slice(0, MAX_ERROR_MESSAGE_LENGTH)
    },
    finish(ending?: TurnEnding, now = Date.now()): TurnTrace {
      const status: TurnStatus =
        ending === 'timeout' || ending === 'aborted'
          ? ending
          : ending === 'exception' || errorKind
          ? 'error'
          : askedToSignIn
          ? 'sign_in'
          : 'ok'
      return {
        turnId,
        startedAt,
        conversationId: conversation,
        ...(userHash ? { userHash } : {}),
        anonymous,
        ...(locale ? { locale } : {}),
        model: servedModel ?? model,
        ...(promptVersionValue ? { promptVersion: promptVersionValue } : {}),
        appVersion,
        settings,
        status,
        ...(status === 'error'
          ? {
              errorKind: ending === 'exception' ? ending : errorKind ?? 'error'
            }
          : {}),
        ...(status !== 'ok' && status !== 'sign_in' && errorMessage
          ? { errorMessage }
          : {}),
        rounds: llmCalls.length,
        llmCalls,
        promptTokens,
        completionTokens,
        maxContextTokens,
        latencyMs: now - startedAt,
        firstTokenMs,
        guardDropped,
        historyRemoved,
        tools,
        intents
      }
    }
  }
}

export type TurnRecorder = ReturnType<typeof createTurnRecorder>
