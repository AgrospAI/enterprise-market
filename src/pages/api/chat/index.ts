import type { NextApiRequest, NextApiResponse } from 'next'
import {
  CHAT_MAX_CONTEXT_CHARS,
  CHAT_MAX_CONTEXT_MESSAGES,
  CHAT_MAX_MESSAGE_CHARS,
  ChatMessage,
  ChatStreamEvent,
  contextChars,
  parseJobResultAttachment
} from 'src/@types/Chat'
import {
  getSiweConfig,
  getVerifiedSiweAddress,
  isTrustedOrigin,
  methodNotAllowed
} from '../siwe/_session'
import { parsePreparedActions } from 'src/@types/ChatIntent'
import { isPreciseLocation, parseUserLocation } from 'src/@utils/chat/location'
import { getChatConfig } from './_config'
import { CallLlm, createLlmCaller } from './_llm'
import { ANONYMOUS_SYSTEM_PROMPT, SYSTEM_PROMPT, runChatLoop } from './_loop'
import { sendTurn } from './_langfuse'
import { connectMcp } from './_mcp'
import { clientAddress, createRateLimiter } from './_rateLimit'
import {
  TurnEnding,
  TurnRecorder,
  createTurnRecorder,
  feedbackToken,
  getTelemetryConfig,
  parseTelemetryRequest,
  promptVersion,
  userHash
} from './_telemetry'

export const config = {
  api: { bodyParser: { sizeLimit: '256kb' }, responseLimit: false }
}

const REQUEST_TIMEOUT_MS = 180_000

let takeRateLimit: ReturnType<typeof createRateLimiter> | undefined
let takeAnonymousRateLimit: ReturnType<typeof createRateLimiter> | undefined
// Wallets, and network addresses of visitors without a session, with a request running.
const activeKeys = new Set<string>()

/**
 * Accepts only user and assistant text, and the results of one job on a user
 * message: the client cannot set a system prompt. All of it must fit in the
 * context budget, which the browser fills with the newest messages.
 */
export function parseMessages(body: unknown): ChatMessage[] | undefined {
  const messages = (body as { messages?: unknown })?.messages
  if (
    !Array.isArray(messages) ||
    messages.length === 0 ||
    messages.length > CHAT_MAX_CONTEXT_MESSAGES
  ) {
    return undefined
  }

  const parsed: ChatMessage[] = []
  let attachments = 0
  let chars = 0
  for (const message of messages) {
    const { role, content } = message ?? {}
    if (
      (role !== 'user' && role !== 'assistant') ||
      typeof content !== 'string' ||
      !content.trim() ||
      content.length > CHAT_MAX_MESSAGE_CHARS
    ) {
      return undefined
    }
    if (message.prepared !== undefined) {
      // What the cards of an earlier answer prepared: a follow-up starts from it.
      const prepared = parsePreparedActions(message.prepared)
      if (role !== 'assistant' || !prepared) return undefined
      parsed.push({ role, content, prepared })
    } else if (message.attachment === undefined) {
      parsed.push({ role, content })
    } else {
      // One set of results per request keeps the model's context bounded.
      const attachment = parseJobResultAttachment(message.attachment)
      if (role !== 'user' || !attachment || ++attachments > 1) return undefined
      parsed.push({ role, content, attachment })
    }
    chars += contextChars(parsed[parsed.length - 1])
    if (chars > CHAT_MAX_CONTEXT_CHARS) return undefined
  }
  return parsed[parsed.length - 1].role === 'user' ? parsed : undefined
}

/** The browser's first language, as a short tag ("es", "ca-ES"). */
function acceptedLanguage(req: NextApiRequest): string | undefined {
  const header = req.headers['accept-language']
  const first = (Array.isArray(header) ? header[0] : header)
    ?.split(',')[0]
    ?.split(';')[0]
    ?.trim()
  if (!first || first.length > 12) return undefined
  const [language, region, ...rest] = first.split('-')
  return /^[A-Za-z]{2,3}$/.test(language) &&
    (region === undefined || /^[A-Za-z0-9]{2,8}$/.test(region)) &&
    !rest.length
    ? first
    : undefined
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method !== 'POST') return methodNotAllowed(res, 'POST')

  res.setHeader('Cache-Control', 'no-store, no-transform')

  const siwe = getSiweConfig()
  const chat = getChatConfig()
  if (!siwe || !chat) return res.status(404).json({ error: 'Not found' })
  if (!isTrustedOrigin(req, siwe)) {
    return res.status(403).json({ error: 'Forbidden' })
  }

  // Without a session the visitor may only search the catalogue (see _loop.ts).
  // So may a browser that shows the search-only chat: a session can outlive
  // the wallet that signed it, and the page then hides what it would add, such
  // as the button to share the location.
  const isSearchOnly =
    (req.body as { searchOnly?: unknown } | undefined)?.searchOnly === true
  const address = isSearchOnly
    ? undefined
    : await getVerifiedSiweAddress(req, siwe)
  if (!address && chat.anonymousRateLimitPerMinute === 0) {
    return res.status(401).json({ error: 'No session' })
  }

  const key = address ?? `ip:${clientAddress(req)}`
  const takeLimit = address
    ? (takeRateLimit ??= createRateLimiter(chat.rateLimitPerMinute))
    : (takeAnonymousRateLimit ??= createRateLimiter(
        chat.anonymousRateLimitPerMinute
      ))
  const { allowed, retryAfterSeconds } = takeLimit(key)
  if (!allowed) {
    res.setHeader('Retry-After', String(retryAfterSeconds))
    return res.status(429).json({ error: 'Too many requests' })
  }
  if (activeKeys.has(key)) {
    return res.status(409).json({ error: 'A request is already in progress' })
  }

  const messages = parseMessages(req.body)
  // Job results are read with a wallet: a visitor without a session has none.
  if (!messages || (!address && messages.some((m) => m.attachment))) {
    return res.status(400).json({ error: 'Invalid messages' })
  }
  // The position the user shared from their browser. Only a signed-in user
  // has the tool that reads it; it is never logged. The browser refuses a
  // position too rough to find a parcel, so one here is not from the chat.
  const sentLocation = (req.body as { location?: unknown })?.location
  const location =
    sentLocation === undefined ? undefined : parseUserLocation(sentLocation)
  if (
    sentLocation !== undefined &&
    (!location || !isPreciseLocation(location) || !address)
  ) {
    return res.status(400).json({ error: 'Invalid location' })
  }

  activeKeys.add(key)
  const controller = new AbortController()
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, REQUEST_TIMEOUT_MS)
  res.on('close', () => {
    if (!res.writableEnded) controller.abort()
  })

  const settings = {
    guard: process.env.CHAT_OUTPUT_GUARD !== '0',
    historyCheck: process.env.CHAT_HISTORY_CHECK !== '0',
    forceLookup: process.env.CHAT_FORCE_LOOKUP !== '0'
  }
  const telemetry = getTelemetryConfig()
  const request = parseTelemetryRequest(req.body)
  const recorder: TurnRecorder | undefined =
    telemetry && request.level !== 'off'
      ? createTurnRecorder({
          conversationId: request.conversationId,
          ...(address ? { userHash: userHash(address, telemetry.secret) } : {}),
          anonymous: !address,
          locale: acceptedLanguage(req),
          model: chat.llmModel,
          appVersion: process.env.COMMIT_REF || 'unknown',
          settings: { ...settings, thinking: chat.llmThinking }
        })
      : undefined

  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'X-Accel-Buffering': 'no'
  })
  const emit = (event: ChatStreamEvent) => {
    recorder?.event(event)
    if (!res.destroyed) res.write(`${JSON.stringify(event)}\n`)
  }
  if (telemetry && recorder) {
    emit({
      type: 'turn',
      turnId: recorder.turnId,
      feedbackToken: feedbackToken(recorder.turnId, telemetry.secret)
    })
  }

  const callModel = createLlmCaller(chat, controller.signal)
  // Every call to the model is a round of the loop, and its tokens count.
  const callLlm: CallLlm = recorder
    ? async (...args) => {
        const startedAt = Date.now()
        const reply = await callModel(...args)
        recorder.llmCall({
          startedAt,
          endedAt: Date.now(),
          ...(reply.usage ? { usage: reply.usage } : {}),
          ...(reply.model ? { model: reply.model } : {})
        })
        return reply
      }
    : callModel

  let ending: TurnEnding | undefined
  let mcp: Awaited<ReturnType<typeof connectMcp>> | undefined
  try {
    mcp = await connectMcp(
      chat,
      address,
      controller.signal,
      undefined,
      location
    )
    recorder?.setPromptVersion(
      promptVersion(
        address ? SYSTEM_PROMPT : ANONYMOUS_SYSTEM_PROMPT,
        mcp.tools
      )
    )
    await runChatLoop({
      messages,
      address,
      mcp,
      callLlm,
      emit,
      contextTokens: chat.llmContextTokens,
      trace:
        process.env.CHAT_EVAL_TRACE === '1' &&
        process.env.NODE_ENV === 'development',
      ...settings,
      observe: recorder?.observer
    })
  } catch (error) {
    // Conversation content is never logged: upstream details go to the log and the trace.
    if (!controller.signal.aborted || !res.destroyed) {
      console.error('Chat request failed:', (error as Error)?.message)
    }
    recorder?.failed((error as Error)?.message)
    ending = timedOut
      ? 'timeout'
      : controller.signal.aborted
      ? 'aborted'
      : 'exception'
    emit({
      type: 'error',
      message: controller.signal.aborted
        ? 'The request took too long. Please try again.'
        : 'The assistant is unavailable right now. Please try again.'
    })
  } finally {
    clearTimeout(timeout)
    activeKeys.delete(key)
    await mcp?.close().catch(() => undefined)
    emit({ type: 'done' })
    res.end()
    // Sent after the answer, so the user never waits for it.
    if (telemetry && recorder) {
      sendTurn(telemetry, recorder.finish(ending)).catch((error) =>
        console.error('Chat telemetry send failed:', (error as Error)?.message)
      )
    }
  }
}
