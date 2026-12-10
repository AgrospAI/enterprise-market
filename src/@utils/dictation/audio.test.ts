import { createDownsampler, toPcm16 } from './audio'
import { joinDictation, transcriptOf } from '@hooks/useDictation'

describe('createDownsampler', () => {
  it('turns 48 kHz into 16 kHz across chunks, without losing samples', () => {
    const downsample = createDownsampler(48_000)
    let total = 0
    // Chunk sizes that do not divide by three.
    for (let i = 0; i < 100; i++) {
      total += downsample(new Float32Array(128).fill(0.5)).length
    }
    expect(Math.abs(total - (100 * 128) / 3)).toBeLessThanOrEqual(1)
  })

  it('averages the samples it merges', () => {
    const downsample = createDownsampler(32_000)
    expect(Array.from(downsample(Float32Array.from([0, 1, 1, 1])))).toEqual([
      0.5, 1
    ])
  })

  it('handles 44.1 kHz, a fractional ratio', () => {
    const downsample = createDownsampler(44_100)
    const out = downsample(new Float32Array(44_100).fill(0.25))
    expect(Math.abs(out.length - 16_000)).toBeLessThanOrEqual(1)
    expect(out.every((sample) => Math.abs(sample - 0.25) < 1e-6)).toBe(true)
  })
})

describe('toPcm16', () => {
  it('scales to 16 bits, clipping instead of wrapping', () => {
    expect(Array.from(toPcm16(Float32Array.from([0, 1, -1, 2, -2])))).toEqual([
      0, 0x7fff, -0x8000, 0x7fff, -0x8000
    ])
  })
})

describe('transcriptOf', () => {
  it('joins utterances in order, with what is being said last', () => {
    const utterances = new Map([
      [2, 'show the open ones'],
      [1, 'Find olive oil datasets.'],
      [3, '']
    ])
    expect(transcriptOf(utterances)).toBe(
      'Find olive oil datasets. show the open ones'
    )
  })
})

describe('joinDictation', () => {
  it('puts what was said after what was written', () => {
    expect(joinDictation('', 'Hello')).toBe('Hello')
    expect(joinDictation('Find', 'olive oil')).toBe('Find olive oil')
    expect(joinDictation('Find ', 'olive oil')).toBe('Find olive oil')
    expect(joinDictation('Find', '')).toBe('Find')
  })
})
