import { useCallback, useEffect, useRef, useState } from 'react'
import { LoggerInstance } from '@oceanprotocol/lib'
import { DictationEvent, DictationTicket } from 'src/@types/Dictation'
import { createDownsampler, toPcm16 } from '@utils/dictation/audio'

export type DictationStatus = 'idle' | 'starting' | 'listening' | 'finishing'

/** Dictation stops by itself after this long, as if the user had stopped it. */
export const MAX_DICTATION_MS = 5 * 60_000
/** How long the service may take to answer: to open, and to finish. */
const CONNECT_TIMEOUT_MS = 10_000
const FINISH_TIMEOUT_MS = 10_000
/** How long to wait for the whole of it, before keeping what was streamed. */
const REWRITE_TIMEOUT_MS = 20_000
/** The loading state is shown at least this long, so that it does not flicker. */
export const MIN_FINISHING_MS = 300
/** Audio kept while the connection opens: past this, the oldest is dropped. */
const MAX_PENDING_SAMPLES = 16_000 * 10

// Constants, so that scripts/i18n/source-messages.mjs extracts them.
const DENIED_MESSAGE = 'Allow the microphone in your browser to dictate.'
const NO_MICROPHONE_MESSAGE = 'No microphone was found.'
const UNAVAILABLE_MESSAGE =
  'Dictation is unavailable right now. Please try again.'

export const DICTATION_ERRORS = {
  denied: DENIED_MESSAGE,
  noMicrophone: NO_MICROPHONE_MESSAGE,
  unavailable: UNAVAILABLE_MESSAGE
} as const

/** Records in the audio thread, and hands the samples over in chunks. */
const CAPTURE_PROCESSOR = `
class DictationCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buffer = new Float32Array(2048)
    this.size = 0
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0]
    if (channel) {
      for (let i = 0; i < channel.length; i++) {
        this.buffer[this.size++] = channel[i]
        if (this.size === this.buffer.length) {
          this.port.postMessage(this.buffer)
          this.buffer = new Float32Array(2048)
          this.size = 0
        }
      }
    }
    return true
  }
}
registerProcessor('dictation-capture', DictationCapture)
`

/** Safari before 14.1 has only the prefixed one. */
function webkitAudioContext(): typeof AudioContext | undefined {
  return (window as unknown as { webkitAudioContext?: typeof AudioContext })
    .webkitAudioContext
}

export function isDictationSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext !== false &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof (window.AudioContext ?? webkitAudioContext()) === 'function'
  )
}

/** What was there before dictating, and what was said after it. */
export function joinDictation(before: string, said: string): string {
  if (!said) return before
  if (!before || /\s$/.test(before)) return before + said
  return `${before} ${said}`
}

/** The utterances heard so far, in the order they were said. */
export function transcriptOf(utterances: Map<number, string>): string {
  return Array.from(utterances.entries())
    .sort(([a], [b]) => a - b)
    .map(([, text]) => text.trim())
    .filter(Boolean)
    .join(' ')
}

interface Session {
  before: string
  /** Text of each utterance, by the service's id: partial until final. */
  utterances: Map<number, string>
  stream?: MediaStream
  context?: AudioContext
  socket?: WebSocket
  isReady: boolean
  /** Recorded before the connection was ready. */
  pending: Int16Array[]
  pendingSamples: number
  /** All the audio sent, to transcribe it again at the end; unset if it cannot. */
  recording?: Int16Array[]
  isStopping: boolean
  /** When the loading state was first shown. */
  finishingSince?: number
  /** The service is done: the text is being rewritten, or about to unlock. */
  isFinishing?: boolean
  /** Being transcribed as a whole: aborted if the user leaves. */
  rewrite?: AbortController
  timers: ReturnType<typeof setTimeout>[]
  onFinished?: () => void
}

async function requestTicket(): Promise<DictationTicket | undefined> {
  try {
    const response = await fetch('/api/chat/dictation', { method: 'POST' })
    if (!response.ok) {
      LoggerInstance.error('[dictation] No ticket', response.status)
      return undefined
    }
    return (await response.json()) as DictationTicket
  } catch (err) {
    LoggerInstance.error('[dictation] No ticket', err)
    return undefined
  }
}

/** All that was said, transcribed at once; undefined if that failed. */
async function requestTranscript(
  recording: Int16Array[],
  signal: AbortSignal
): Promise<string | undefined> {
  try {
    const response = await fetch('/api/chat/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Blob(recording as BlobPart[]),
      signal
    })
    if (!response.ok) {
      LoggerInstance.error('[dictation] Not rewritten', response.status)
      return undefined
    }
    const { text } = (await response.json()) as { text?: string }
    return text?.trim() || undefined
  } catch (err) {
    if (!signal.aborted) LoggerInstance.error('[dictation] Not rewritten', err)
    return undefined
  }
}

function errorOf(error: unknown): keyof typeof DICTATION_ERRORS {
  const name = (error as DOMException)?.name
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'noMicrophone'
  }
  return 'unavailable'
}

/**
 * Dictation into a text box: while the user speaks, what they say is written
 * after the text that was there, and corrected as more of it is heard. The
 * audio streams to the speech-to-text service, which finds the pauses and
 * sends the words back; /api/chat/dictation hands out the pass to it. Once
 * they stop, all of it is transcribed again at once, which is more accurate,
 * and replaces what was streamed.
 */
export function useDictation({
  value,
  onChange,
  enabled
}: {
  value: string
  onChange: (value: string) => void
  enabled: boolean
}) {
  const [status, setStatus] = useState<DictationStatus>('idle')
  const [error, setError] = useState<keyof typeof DICTATION_ERRORS>()
  // Known after mounting, so the server and the first render agree.
  const [isSupported, setSupported] = useState(false)
  const session = useRef<Session>()
  const valueRef = useRef(value)
  valueRef.current = value
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  // Whether a microphone the browser grants now may still be used.
  const canRecord = useRef(enabled)
  canRecord.current = enabled
  useEffect(() => {
    canRecord.current = enabled
    return () => {
      canRecord.current = false
    }
  }, [enabled])

  useEffect(() => setSupported(isDictationSupported()), [])

  /** Stops the microphone: nothing more is recorded. */
  const stopRecording = useCallback((current: Session) => {
    current.stream?.getTracks().forEach((track) => track.stop())
    current.context?.close().catch(() => undefined)
    current.stream = undefined
    current.context = undefined
  }, [])

  /** Closes the microphone and the connection. */
  const disconnect = useCallback(
    (current: Session) => {
      current.timers.forEach(clearTimeout)
      stopRecording(current)
      const { socket } = current
      if (socket) {
        socket.onmessage = null
        socket.onclose = null
        if (socket.readyState <= WebSocket.OPEN) socket.close()
      }
    },
    [stopRecording]
  )

  const release = useCallback(
    (current: Session) => {
      disconnect(current)
      current.rewrite?.abort()
      if (session.current === current) session.current = undefined
    },
    [disconnect]
  )

  /** Shows that the text is still being worked on. */
  const showFinishing = useCallback((current: Session) => {
    current.finishingSince ??= performance.now()
    setStatus('finishing')
  }, [])

  const finish = useCallback(
    async (current: Session) => {
      if (session.current !== current || current.isFinishing) return
      current.isFinishing = true
      current.isStopping = true
      disconnect(current)
      let text: string | undefined
      // Without words there was only silence, for which the model makes some up.
      if (current.recording?.length && transcriptOf(current.utterances)) {
        const rewrite = new AbortController()
        current.rewrite = rewrite
        showFinishing(current)
        const timer = setTimeout(() => rewrite.abort(), REWRITE_TIMEOUT_MS)
        text = await requestTranscript(current.recording, rewrite.signal)
        clearTimeout(timer)
      }
      if (current.finishingSince !== undefined) {
        const shown = performance.now() - current.finishingSince
        if (shown < MIN_FINISHING_MS) {
          await new Promise((resolve) =>
            setTimeout(resolve, MIN_FINISHING_MS - shown)
          )
        }
      }
      // Gone, or turned off, in the meantime.
      if (session.current !== current) return
      // Only now, so that the text changes as the loading state ends.
      if (text) onChangeRef.current(joinDictation(current.before, text))
      release(current)
      setStatus('idle')
      current.onFinished?.()
    },
    [disconnect, release, showFinishing]
  )

  const fail = useCallback(
    (current: Session, reason: keyof typeof DICTATION_ERRORS) => {
      if (session.current !== current) return
      release(current)
      setError(reason)
      setStatus('idle')
    },
    [release]
  )

  const stop = useCallback(() => {
    const { current } = session
    if (!current || current.isStopping) return
    current.isStopping = true
    stopRecording(current)
    if (!current.isReady) {
      // Nothing was sent yet: there is nothing to wait for.
      finish(current)
      return
    }
    // The service writes out the last of what was said, then says it is done.
    current.socket?.send(JSON.stringify({ type: 'stop' }))
    current.timers.push(setTimeout(() => finish(current), FINISH_TIMEOUT_MS))
    showFinishing(current)
  }, [finish, showFinishing, stopRecording])

  const send = useCallback((current: Session, pcm: Int16Array) => {
    if (current.isStopping || !pcm.length) return
    if (current.isReady) {
      current.socket?.send(pcm)
      current.recording?.push(pcm)
      return
    }
    current.pending.push(pcm)
    current.pendingSamples += pcm.length
    while (current.pendingSamples > MAX_PENDING_SAMPLES) {
      current.pendingSamples -= current.pending.shift()?.length ?? 0
    }
  }, [])

  const receive = useCallback(
    (current: Session, event: DictationEvent) => {
      if (session.current !== current) return
      switch (event.type) {
        case 'ready':
          current.isReady = true
          current.pending.forEach((pcm) => {
            current.socket?.send(pcm)
            current.recording?.push(pcm)
          })
          current.pending = []
          current.pendingSamples = 0
          if (!current.isStopping) setStatus('listening')
          return
        case 'partial':
        case 'final':
          current.utterances.set(event.id, event.text)
          onChangeRef.current(
            joinDictation(current.before, transcriptOf(current.utterances))
          )
          return
        case 'done':
          finish(current)
          return
        case 'error':
          // One utterance was lost: the rest goes on.
          if (event.code === 'transcription_failed') return
          LoggerInstance.error('[dictation] Refused:', event.code)
          fail(current, 'unavailable')
      }
    },
    [fail, finish]
  )

  const connect = useCallback(
    (current: Session, ticket: DictationTicket) => {
      const socket = new WebSocket(ticket.url)
      socket.binaryType = 'arraybuffer'
      current.socket = socket
      socket.onopen = () =>
        socket.send(JSON.stringify({ type: 'start', token: ticket.token }))
      socket.onmessage = (message) => {
        if (typeof message.data !== 'string') return
        try {
          receive(current, JSON.parse(message.data) as DictationEvent)
        } catch (err) {
          LoggerInstance.error('[dictation] Unreadable message', err)
        }
      }
      socket.onclose = () => {
        // Closed after stopping: whatever was written out stays.
        if (current.isStopping) finish(current)
        else fail(current, 'unavailable')
      }
      current.timers.push(
        setTimeout(() => {
          if (!current.isReady) fail(current, 'unavailable')
        }, CONNECT_TIMEOUT_MS)
      )
    },
    [fail, finish, receive]
  )

  /** Records from the microphone, at the service's rate, into `send`. */
  const record = useCallback(
    async (current: Session, stream: MediaStream) => {
      const AudioContextClass = window.AudioContext ?? webkitAudioContext()
      const context: AudioContext = new AudioContextClass()
      current.context = context
      const downsample = createDownsampler(context.sampleRate)
      const take = (samples: Float32Array) =>
        send(current, toPcm16(downsample(samples)))
      const source = context.createMediaStreamSource(stream)
      if (context.audioWorklet) {
        const url = URL.createObjectURL(
          new Blob([CAPTURE_PROCESSOR], { type: 'application/javascript' })
        )
        try {
          await context.audioWorklet.addModule(url)
        } finally {
          URL.revokeObjectURL(url)
        }
        const node = new AudioWorkletNode(context, 'dictation-capture', {
          numberOfOutputs: 1,
          outputChannelCount: [1]
        })
        node.port.onmessage = (event) => take(event.data)
        source.connect(node)
        // Silent, but a node must reach the output to be run in every browser.
        node.connect(context.destination)
      } else {
        // Browsers without AudioWorklet.
        const node = context.createScriptProcessor(2048, 1, 1)
        node.onaudioprocess = (event) =>
          take(new Float32Array(event.inputBuffer.getChannelData(0)))
        source.connect(node)
        node.connect(context.destination)
      }
      if (context.state === 'suspended') await context.resume()
    },
    [send]
  )

  const start = useCallback(
    async (onFinished?: () => void) => {
      if (!enabled || session.current || !isDictationSupported()) return
      setError(undefined)
      setStatus('starting')
      // Asked for while the browser asks for the microphone.
      const ticket = requestTicket()

      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        })
      } catch (err) {
        setError(errorOf(err))
        setStatus('idle')
        return
      }
      // Gone, or turned off, while the browser asked for the microphone.
      if (!canRecord.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }

      const current: Session = {
        before: valueRef.current,
        utterances: new Map(),
        stream,
        isReady: false,
        pending: [],
        pendingSamples: 0,
        isStopping: false,
        timers: [],
        onFinished
      }
      session.current = current

      try {
        // Recording starts now: what is said while connecting is kept.
        await record(current, stream)
      } catch (err) {
        LoggerInstance.error('[dictation] Could not record', err)
        fail(current, 'unavailable')
        return
      }
      const pass = await ticket
      // Gone, or stopped, in the meantime.
      if (session.current !== current || current.isStopping) return
      if (!pass) {
        fail(current, 'unavailable')
        return
      }
      if (pass.canRewrite) current.recording = []
      connect(current, pass)
      current.timers.push(setTimeout(stop, MAX_DICTATION_MS))
    },
    [connect, enabled, fail, record, stop]
  )

  // Leaving the page, or the chat, while dictating: nothing more is sent.
  useEffect(
    () => () => {
      if (session.current) release(session.current)
    },
    [release]
  )

  useEffect(() => {
    const { current } = session
    if (enabled || !current) return
    release(current)
    setStatus('idle')
  }, [enabled, release])

  return {
    /** Whether this browser can record: the microphone is shown only then. */
    isSupported: enabled && isSupported,
    status,
    /** Recording, or writing out the last of what was said. */
    isActive: status !== 'idle',
    /** An English message ID, translated where it is shown. */
    error: error ? DICTATION_ERRORS[error] : undefined,
    clearError: useCallback(() => setError(undefined), []),
    start,
    stop
  }
}
