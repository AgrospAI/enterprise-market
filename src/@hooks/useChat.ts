import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LoggerInstance } from '@oceanprotocol/lib'
import {
  ANONYMOUS_CHAT,
  adoptAnonymousChat,
  clearChatHistory,
  isChatStale,
  newConversationId,
  readSavedChat,
  writeChatHistory
} from '@utils/chatHistory'
import { readChatStream } from '@utils/chatStream'
import {
  CHAT_MAX_CONTEXT_CHARS,
  CHAT_MAX_CONTEXT_MESSAGES,
  CHAT_MAX_MESSAGE_CHARS,
  ChatMessage,
  ChatStep,
  ChatUsage,
  JobResultAttachment,
  contextChars
} from 'src/@types/Chat'
import {
  type ChatIntent,
  MAX_PREPARED,
  preparedAction
} from 'src/@types/ChatIntent'
import {
  type LocationErrorReason,
  type LocationRequest,
  type UserLocation,
  LocationError,
  isFreshLocation,
  readBrowserLocation
} from '@utils/chat/location'

/** What the user asks when they send a job's results from its card. */
export const RESULTS_QUESTION = 'What do the results of this job show?'

export interface ChatContext {
  /** What is sent to the server with the next request. */
  messages: ChatMessage[]
  /** Characters of them counted against CHAT_MAX_CONTEXT_CHARS. */
  chars: number
  /** Index in the history of the oldest message sent, or 0 when all are. */
  firstSent: number
}

/**
 * The newest messages that fit in the context budget, with only the latest job
 * results: older ones would fill the model's context, and the server takes one.
 * The latest message always goes.
 */
export function planContext(history: ChatMessage[]): ChatContext {
  const latestResults = history.map((m) => !!m.attachment).lastIndexOf(true)
  const messages: ChatMessage[] = []
  let chars = 0
  let firstSent = history.length
  for (let index = history.length - 1; index >= 0; index--) {
    const { role, content: full, attachment, intents } = history[index]
    if (!full.trim()) continue
    const content = full.slice(0, CHAT_MAX_MESSAGE_CHARS)
    const sendsResults = !!attachment && index === latestResults
    // What the answer's cards prepared, so "the same for parcel 29" starts from it.
    const prepared =
      role === 'assistant' && intents?.length
        ? intents.slice(-MAX_PREPARED).map(preparedAction)
        : undefined
    const size = contextChars({ content, attachment, prepared }, sendsResults)
    if (
      messages.length &&
      (chars + size > CHAT_MAX_CONTEXT_CHARS ||
        messages.length >= CHAT_MAX_CONTEXT_MESSAGES)
    ) {
      break
    }
    messages.unshift({
      role,
      content,
      ...(sendsResults ? { attachment } : {}),
      ...(prepared ? { prepared } : {})
    })
    chars += size
    firstSent = index
  }
  // Empty messages before the oldest one sent are not left out: they never go.
  while (firstSent > 0 && !history[firstSent - 1].content.trim()) firstSent--
  return { messages, chars, firstSent: messages.length ? firstSent : 0 }
}

/** The messages sent to the server. */
export function toRequestMessages(history: ChatMessage[]) {
  return planContext(history).messages
}

function requestErrorMessage(status: number): string {
  if (status === 429) return 'Too many messages. Please wait a moment.'
  if (status === 409) return 'Your previous message is still being answered.'
  return 'The assistant is unavailable right now. Please try again.'
}

/**
 * A conversation that is not shown but can be brought back: one left too long
 * ago, or one the user has just deleted.
 */
export interface PreviousChat {
  reason: 'stale' | 'deleted'
  messages: ChatMessage[]
  updatedAt?: number
  conversationId?: string
}

/**
 * The conversation of a wallet's session, or of a visitor without one when
 * `address` is ANONYMOUS_CHAT: the server then only lets it search.
 */
export function useChat(
  address: string | undefined,
  onSessionLost: () => void
) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [isStreaming, setIsStreaming] = useState(false)
  const [activeTool, setActiveTool] = useState<string>()
  const [error, setError] = useState<string>()
  const [previous, setPrevious] = useState<PreviousChat>()
  // Tokens of the last answer, as the model server counted them. Not saved.
  const [usage, setUsage] = useState<ChatUsage>()
  const abortRef = useRef<AbortController>()
  // Intents received in this page. Saved ones are shown, but cannot run again.
  const liveIntents = useRef(new WeakSet<ChatIntent>())
  // Names the conversation shown in chat telemetry; a new one gets a new id.
  const conversationId = useRef<string>()
  // The position the user shared in this page, sent while it is recent. It is
  // never saved: after a reload the user is asked again.
  const location = useRef<UserLocation>()
  const [isLocating, setLocating] = useState(false)
  const [locationError, setLocationError] = useState<LocationErrorReason>()

  const cancelRequest = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = undefined
  }, [])

  useEffect(() => {
    cancelRequest()
    setError(undefined)
    setUsage(undefined)
    location.current = undefined
    setLocationError(undefined)
    if (address) adoptAnonymousChat(address)
    const saved = address ? readSavedChat(address) : { messages: [] }
    // It stays saved until a new message replaces it, so it can be continued.
    if (saved.messages.length && isChatStale(saved)) {
      setMessages([])
      setPrevious({ reason: 'stale', ...saved })
      conversationId.current = undefined
    } else {
      setMessages(saved.messages)
      setPrevious(undefined)
      conversationId.current = saved.conversationId
    }
  }, [address, cancelRequest])

  useEffect(() => () => abortRef.current?.abort(), [])

  const send = useCallback(
    async (
      text: string,
      attachment?: JobResultAttachment,
      /** The conversation the message continues: the one shown, by default. */
      before: ChatMessage[] = messages
    ) => {
      const content = text.trim()
      if (!address || !content || isStreaming) return
      if (content.length > CHAT_MAX_MESSAGE_CHARS) {
        setError('That message is too long.')
        return
      }

      const history: ChatMessage[] = [
        ...before,
        { role: 'user', content, ...(attachment ? { attachment } : {}) }
      ]
      setMessages(history)
      if (!before.length || !conversationId.current) {
        conversationId.current = newConversationId()
      }
      const conversation = conversationId.current
      // A new conversation replaces the one put aside when it is saved.
      setPrevious(undefined)
      setError(undefined)
      setLocationError(undefined)
      setIsStreaming(true)

      const controller = new AbortController()
      abortRef.current = controller
      let answer = ''
      const steps: ChatStep[] = []
      const intents: ChatIntent[] = []
      let asksToSignIn = false
      let asksForLocation: LocationRequest | undefined
      const withAnswer = (): ChatMessage[] => {
        const content = answer.trim()
        return content || steps.length || intents.length
          ? [
              ...history,
              {
                role: 'assistant',
                content,
                ...(steps.length ? { steps: [...steps] } : {}),
                ...(intents.length ? { intents: [...intents] } : {}),
                ...(asksToSignIn ? { asksToSignIn } : {}),
                ...(asksForLocation ? { asksForLocation } : {})
              }
            ]
          : history
      }

      if (location.current && !isFreshLocation(location.current)) {
        location.current = undefined
      }
      const sharedLocation = location.current

      try {
        const response = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: toRequestMessages(history),
            conversationId: conversation,
            // The panel shows the search-only chat: the server answers it as
            // such, even with a session left from a wallet now disconnected.
            ...(address === ANONYMOUS_CHAT ? { searchOnly: true } : {}),
            ...(sharedLocation ? { location: sharedLocation } : {})
          }),
          signal: controller.signal
        })
        if (response.status === 401) {
          onSessionLost()
          return
        }
        if (!response.ok || !response.body) {
          setError(requestErrorMessage(response.status))
          return
        }

        await readChatStream(response.body, (event) => {
          if (event.type === 'text') {
            answer += event.delta
            setMessages(withAnswer())
          }
          if (event.type === 'narration') {
            const text = answer.trim()
            if (text) steps.push({ type: 'note', text })
            answer = ''
            setMessages(withAnswer())
          }
          if (event.type === 'tool') {
            if (event.status === 'running') {
              steps.push({ type: 'tool', name: event.name })
            }
            setActiveTool(event.status === 'running' ? event.name : undefined)
            setMessages(withAnswer())
          }
          if (event.type === 'intent') {
            liveIntents.current.add(event.intent)
            intents.push(event.intent)
            setMessages(withAnswer())
          }
          if (event.type === 'signIn') {
            asksToSignIn = true
            setMessages(withAnswer())
          }
          if (event.type === 'locationRequest') {
            asksForLocation = event.purpose ? { purpose: event.purpose } : {}
            setMessages(withAnswer())
          }
          if (event.type === 'usage') setUsage(event.usage)
          if (event.type === 'error') setError(event.message)
        })
      } catch (err) {
        if (!controller.signal.aborted) {
          LoggerInstance.error('[chat] Request failed', err)
          setError(requestErrorMessage(0))
        }
      } finally {
        setActiveTool(undefined)
        setIsStreaming(false)
        // A partial answer is kept, so stopping does not lose what was written.
        // Steps without an answer are dropped: there is nothing to send back. A
        // request cancelled by deleting the conversation must not bring it back.
        if (abortRef.current === controller) {
          const final = answer.trim() || intents.length ? withAnswer() : history
          setMessages(final)
          writeChatHistory(address, final, undefined, conversation)
        }
      }
    },
    [address, isStreaming, messages, onSessionLost]
  )

  /** Asks the assistant about the results of a job, read by its card. */
  const askAboutResults = useCallback(
    (attachment: JobResultAttachment) => send(RESULTS_QUESTION, attachment),
    [send]
  )

  /**
   * Just signed in: the request that asked for it is answered now. The answer
   * that only asked to sign in is replaced, so the user does not ask again.
   * Returns whether there was such a request.
   */
  const resumeAfterSignIn = useCallback((): boolean => {
    const latest = messages[messages.length - 1]
    const request = messages[messages.length - 2]
    if (
      latest?.role !== 'assistant' ||
      !latest.asksToSignIn ||
      request?.role !== 'user' ||
      request.attachment
    ) {
      return false
    }
    send(request.content, undefined, messages.slice(0, -2))
    return true
  }, [messages, send])

  /**
   * The user pressed "Share my location" under the latest answer: the browser
   * asks for permission, and the request that needed it is answered again with
   * the position, replacing the answer that asked for it.
   */
  const shareLocation = useCallback(async () => {
    const latest = messages[messages.length - 1]
    const request = messages[messages.length - 2]
    if (
      isStreaming ||
      isLocating ||
      latest?.role !== 'assistant' ||
      !latest.asksForLocation ||
      request?.role !== 'user'
    ) {
      return
    }
    setLocationError(undefined)
    setLocating(true)
    try {
      location.current = await readBrowserLocation()
    } catch (err) {
      setLocationError(
        err instanceof LocationError ? err.reason : 'unavailable'
      )
      return
    } finally {
      setLocating(false)
    }
    send(request.content, request.attachment, messages.slice(0, -2))
  }, [isLocating, isStreaming, messages, send])

  const stop = useCallback(() => abortRef.current?.abort(), [])

  /** Deletes the conversation. It can be brought back until a new message. */
  const clear = useCallback(() => {
    cancelRequest()
    location.current = undefined
    setLocationError(undefined)
    setPrevious(
      messages.length
        ? {
            reason: 'deleted',
            messages,
            ...(conversationId.current
              ? { conversationId: conversationId.current }
              : {})
          }
        : undefined
    )
    conversationId.current = undefined
    setMessages([])
    setError(undefined)
    setUsage(undefined)
    if (address) clearChatHistory(address)
  }, [address, cancelRequest, messages])

  const restorePrevious = useCallback(() => {
    if (!previous || !address) return
    setMessages(previous.messages)
    setPrevious(undefined)
    setError(undefined)
    setUsage(undefined)
    conversationId.current = previous.conversationId
    writeChatHistory(
      address,
      previous.messages,
      undefined,
      previous.conversationId
    )
  }, [address, previous])

  const isLiveIntent = useCallback(
    (intent: ChatIntent) => liveIntents.current.has(intent),
    []
  )

  const context = useMemo(() => planContext(messages), [messages])

  return {
    messages,
    context,
    usage,
    isStreaming,
    activeTool,
    error,
    send,
    askAboutResults,
    resumeAfterSignIn,
    shareLocation,
    isLocating,
    locationError,
    stop,
    clear,
    previous,
    restorePrevious,
    isLiveIntent
  }
}
