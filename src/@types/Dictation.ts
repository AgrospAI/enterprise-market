/** The rate the streaming service takes audio at: 16-bit mono PCM. */
export const DICTATION_SAMPLE_RATE = 16_000

/** What /api/chat/dictation returns: where to stream, and the pass to do so. */
export interface DictationTicket {
  url: string
  /** Single use, and valid for about a minute. */
  token: string
  /** Whether /api/chat/transcribe can transcribe all of it again at the end. */
  canRewrite?: boolean
}

/** What the streaming service sends, as JSON text frames. */
export type DictationEvent =
  | { type: 'ready'; sample_rate: number }
  | { type: 'speech'; id: number }
  /** Utterance `id` so far: replaced by later partials and by its final. */
  | { type: 'partial'; id: number; text: string }
  | { type: 'final'; id: number; text: string }
  | { type: 'done'; reason: 'stop' | 'limit' }
  | { type: 'error'; code: string }
