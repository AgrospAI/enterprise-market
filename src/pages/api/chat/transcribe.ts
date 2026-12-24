import type { NextApiRequest, NextApiResponse } from 'next'
import { DICTATION_SAMPLE_RATE } from 'src/@types/Dictation'
import { createDictationAccess } from './_dictationAccess'

// The audio is read as it comes: it is not JSON, and larger than the default.
export const config = { api: { bodyParser: false } }

/** Five minutes of 16-bit audio, the longest dictation, and some margin. */
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024
const TIMEOUT_MS = 20_000

/**
 * The model does not know our brand: it is told to expect it, and what it still
 * gets wrong is respelled. The streaming service does the same: keep these in
 * step with its ASR_CONTEXT and ASR_CORRECTIONS.
 */
const CONTEXT = 'AgrospAI, the agrifood data space and data marketplace.'
const BRAND_PATTERN =
  /(?<!\w)agro[\s.-]*(?:spa(?:[\s.-]*a)?[\s.-]*(?:i|y|ie|ai|a\.?\s*i\.?)|sp[iy]|s[\s.-]*p[\s.-]*a[\s.-]*i)(?!\w)/gi

const checkAccess = createDictationAccess()

/** The request's body, or undefined when it is too large. */
async function readAudio(req: NextApiRequest): Promise<Buffer | undefined> {
  if (Number(req.headers['content-length']) > MAX_AUDIO_BYTES) return undefined
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_AUDIO_BYTES) return undefined
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/** 16-bit mono PCM as a WAV file. */
function toWav(pcm: Buffer): Buffer {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(DICTATION_SAMPLE_RATE, 24)
  header.writeUInt32LE(DICTATION_SAMPLE_RATE * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

/**
 * Transcribes a whole dictation at once. While it streams, each utterance is
 * transcribed without the others; with all of it the model has the context to
 * get more of the words, and the punctuation across pauses, right.
 * Takes the audio as raw 16 kHz mono PCM16.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<{ text: string } | { error: string }>
) {
  const dictation = await checkAccess(req, res)
  if (!dictation) return
  const { transcription } = dictation
  if (!transcription) return res.status(404).json({ error: 'Not found' })

  const pcm = await readAudio(req)
  if (!pcm) {
    // The rest of the body is not read: the connection cannot be reused.
    res.setHeader('Connection', 'close')
    return res.status(413).json({ error: 'Too much audio' })
  }
  if (!pcm.length || pcm.length % 2) {
    return res.status(400).json({ error: 'Not 16-bit audio' })
  }

  const form = new FormData()
  form.append('model', transcription.model)
  // LiteLLM's default, verbose_json, is not supported for Qwen3-ASR.
  form.append('response_format', 'json')
  form.append('prompt', CONTEXT)
  form.append(
    'file',
    new Blob([new Uint8Array(toWav(pcm))], { type: 'audio/wav' }),
    'dictation.wav'
  )

  try {
    const response = await fetch(
      `${transcription.baseUrl}/audio/transcriptions`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${transcription.apiKey}` },
        body: form,
        signal: AbortSignal.timeout(TIMEOUT_MS)
      }
    )
    if (!response.ok) throw new Error(`status ${response.status}`)
    const { text } = (await response.json()) as { text?: unknown }
    if (typeof text !== 'string') throw new Error('no text')
    return res
      .status(200)
      .json({ text: text.trim().replace(BRAND_PATTERN, 'AgrospAI') })
  } catch (err) {
    console.error('[dictation] Transcription failed:', (err as Error).message)
    return res.status(502).json({ error: 'Transcription failed' })
  }
}
