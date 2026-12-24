import { createPrivateKey, KeyObject } from 'crypto'

const DEFAULT_RATE_LIMIT_PER_MINUTE = 10
const DEFAULT_ANONYMOUS_RATE_LIMIT_PER_MINUTE = 5

export interface ChatConfig {
  mcpUrl: string
  mcpAuthToken: string
  llmBaseUrl: string
  llmApiKey: string
  llmModel: string
  /** Whether the model reasons before each reply: slower, and off by default. */
  llmThinking: boolean
  /**
   * The model's window in tokens (vLLM's --max-model-len), if known. The chat
   * then shows how full it got, and stops calling tools before it overflows.
   */
  llmContextTokens?: number
  rateLimitPerMinute: number
  /**
   * Requests per minute and network address of visitors without a wallet
   * session, who may only search the catalogue. 0 turns it off: the chat then
   * needs signing in.
   */
  anonymousRateLimitPerMinute: number
}

function readRateLimit(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback
  const limit = Number(value)
  return Number.isSafeInteger(limit) && limit >= 0 ? limit : fallback
}

/** The chat configuration, or undefined when any required value is missing. */
export function getChatConfig(): ChatConfig | undefined {
  const {
    MCP_URL: mcpUrl,
    MCP_AUTH_TOKEN: mcpAuthToken,
    CHAT_LLM_BASE_URL: llmBaseUrl,
    CHAT_LLM_API_KEY: llmApiKey,
    CHAT_LLM_MODEL: llmModel,
    CHAT_LLM_THINKING: llmThinking,
    CHAT_LLM_CONTEXT_TOKENS: contextTokens,
    CHAT_RATE_LIMIT_PER_MINUTE: rateLimit,
    CHAT_ANONYMOUS_RATE_LIMIT_PER_MINUTE: anonymousRateLimit
  } = process.env
  if (!mcpUrl || !mcpAuthToken || !llmBaseUrl || !llmApiKey || !llmModel) {
    return undefined
  }

  const rateLimitPerMinute = Number(rateLimit)
  const llmContextTokens = Number(contextTokens)
  return {
    mcpUrl,
    mcpAuthToken,
    llmBaseUrl: llmBaseUrl.replace(/\/+$/, ''),
    llmApiKey,
    llmModel,
    llmThinking: llmThinking?.trim().toLowerCase() === 'on',
    ...(Number.isSafeInteger(llmContextTokens) && llmContextTokens > 0
      ? { llmContextTokens }
      : {}),
    rateLimitPerMinute:
      Number.isSafeInteger(rateLimitPerMinute) && rateLimitPerMinute > 0
        ? rateLimitPerMinute
        : DEFAULT_RATE_LIMIT_PER_MINUTE,
    anonymousRateLimitPerMinute: readRateLimit(
      anonymousRateLimit,
      DEFAULT_ANONYMOUS_RATE_LIMIT_PER_MINUTE
    )
  }
}

const DEFAULT_TRANSCRIPTION_MODEL = 'qwen3-asr-1.7b'
const DEFAULT_DICTATION_AUDIENCE = 'qwen3-asr-realtime'
/** Dictation sessions a wallet (or network address) may start in a minute. */
const DEFAULT_DICTATION_RATE_LIMIT_PER_MINUTE = 20

export interface DictationConfig {
  /** The streaming service's WebSocket, which the browser connects to. */
  url: string
  /** Signs the short-lived tokens the service accepts: never sent anywhere. */
  signingKey: KeyObject
  /** Must match the service's TOKEN_AUDIENCE. */
  audience: string
  rateLimitPerMinute: number
  /**
   * OpenAI-compatible endpoint that transcribes the whole recording once the
   * user stops. Unset, the text stays as it was streamed.
   */
  transcription?: { baseUrl: string; apiKey: string; model: string }
}

let warnedAboutDictation = false

function readSigningKey(pem: string): KeyObject | undefined {
  try {
    // Kept on one line in .env files and secret stores: \n stands for a newline.
    const key = createPrivateKey(pem.replace(/\\n/g, '\n'))
    return key.asymmetricKeyType === 'ed25519' ? key : undefined
  } catch {
    return undefined
  }
}

/**
 * The streaming speech-to-text service of the chat's microphone, or undefined
 * when it is not set up: the microphone is then not shown.
 */
export function getDictationConfig(): DictationConfig | undefined {
  const {
    STT_REALTIME_URL: url,
    STT_REALTIME_SIGNING_KEY: pem,
    STT_REALTIME_AUDIENCE: audience,
    STT_RATE_LIMIT_PER_MINUTE: rateLimit,
    STT_URL: transcriptionUrl,
    STT_API_KEY: transcriptionKey,
    STT_MODEL: transcriptionModel
  } = process.env
  if (!url || !pem) return undefined
  const signingKey = readSigningKey(pem)
  if (!/^wss?:\/\//i.test(url) || !signingKey) {
    if (!warnedAboutDictation) {
      warnedAboutDictation = true
      console.error(
        'Dictation is off: STT_REALTIME_URL must be a ws(s):// URL and STT_REALTIME_SIGNING_KEY an Ed25519 private key in PEM.'
      )
    }
    return undefined
  }
  const limit = readRateLimit(
    rateLimit,
    DEFAULT_DICTATION_RATE_LIMIT_PER_MINUTE
  )
  return {
    url,
    signingKey,
    audience: audience?.trim() || DEFAULT_DICTATION_AUDIENCE,
    rateLimitPerMinute:
      limit > 0 ? limit : DEFAULT_DICTATION_RATE_LIMIT_PER_MINUTE,
    ...(transcriptionUrl && transcriptionKey
      ? {
          transcription: {
            baseUrl: transcriptionUrl.replace(/\/+$/, ''),
            apiKey: transcriptionKey,
            model: transcriptionModel?.trim() || DEFAULT_TRANSCRIPTION_MODEL
          }
        }
      : {})
  }
}
