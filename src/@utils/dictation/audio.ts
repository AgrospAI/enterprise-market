import { DICTATION_SAMPLE_RATE } from 'src/@types/Dictation'

/**
 * Turns the microphone's audio, at the rate of the user's audio device (often
 * 48 kHz), into the rate the model expects. Each output sample is the average
 * of the input samples it covers, which also keeps most of the frequencies too
 * high for the new rate out. It keeps what is left of a chunk for the next one.
 */
export function createDownsampler(
  inputRate: number,
  outputRate = DICTATION_SAMPLE_RATE
): (input: Float32Array) => Float32Array {
  const ratio = inputRate / outputRate
  let pending = new Float32Array(0)
  // Where, in `pending`, the next output sample starts: it may be fractional.
  let offset = 0

  return (input) => {
    const data = new Float32Array(pending.length + input.length)
    data.set(pending)
    data.set(input, pending.length)

    const output = new Float32Array(
      Math.max(0, Math.floor((data.length - offset) / ratio))
    )
    let count = 0
    let start = offset
    while (start + ratio <= data.length && count < output.length) {
      const from = Math.floor(start)
      const to = Math.max(from + 1, Math.floor(start + ratio))
      let sum = 0
      for (let i = from; i < to; i++) sum += data[i]
      output[count++] = sum / (to - from)
      start += ratio
    }

    const kept = Math.floor(start)
    pending = data.slice(kept)
    offset = start - kept
    return output.subarray(0, count)
  }
}

/** Samples in [-1, 1] as 16-bit PCM, what the streaming service takes. */
export function toPcm16(samples: Float32Array): Int16Array {
  const pcm = new Int16Array(samples.length)
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]))
    pcm[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
  }
  return pcm
}
