/**
 * @jest-environment node
 */
import { createReplyAssembler } from '../../pages/api/chat/_llm'
import {
  createModelTextFilter,
  parseTextToolCall
} from '../../pages/api/chat/_markup'

const DID =
  'did:ope:b1169a0b878dfa5a45fb2d276dd4c3985f04e354a84da7fa907d807b16a6bcc4'

/** Streams the text in pieces of `size` characters and returns what is shown. */
function stream(text: string, size: number) {
  const filter = createModelTextFilter()
  let shown = ''
  for (let i = 0; i < text.length; i += size) {
    shown += filter.write(text.slice(i, i + size))
  }
  shown += filter.end()
  return { shown, calls: filter.toolCalls() }
}

const SIZES = [1, 2, 3, 7, 1000]

describe('the model text filter', () => {
  // Shortened from answers of a production conversation (2026-12-21) and of
  // saved eval runs.
  it.each(SIZES)(
    'drops the [checked now: …] annotations (pieces of %i)',
    (size) => {
      const text =
        '* [Clip Raster](https://x/asset/did:ope:61) - Gratis mediante Compute-to-Data. [checked now: "Clip Raster: Sentinel-2 Vegetation Indices for a Parcel" — free, Compute-to-Data]\n* Otro.'
      expect(stream(text, size).shown).toBe(
        '* [Clip Raster](https://x/asset/did:ope:61) - Gratis mediante Compute-to-Data. \n* Otro.'
      )
    }
  )

  it.each(SIZES)('drops a <prepared_cards> block (pieces of %i)', (size) => {
    const text =
      'Revisa la tarjeta y confírmala.\n\n<prepared_cards>\nThe cards shown with this answer prepared:\n1. prepare_compute_job: dataset "SIGPAC" (did:ope:1)\n</prepared_cards>'
    expect(stream(text, size).shown).toBe('Revisa la tarjeta y confírmala.\n\n')
  })

  it.each(SIZES)('drops the server notes (pieces of %i)', (size) => {
    const text =
      'A.\n- [removed by the server: this line named an asset that does not exist in the catalogue]\nB. [note from the server: not reliable]'
    expect(stream(text, size).shown).toBe('A.\n- \nB. ')
  })

  it.each(SIZES)(
    'turns a Qwen tool call written as text into a call (pieces of %i)',
    (size) => {
      const text = `<tool_call>\n<function=get_asset>\n<parameter=did>\n${DID}\n\n\n</tool_call>`
      const { shown, calls } = stream(text, size)
      expect(shown).toBe('')
      expect(calls).toEqual([
        { name: 'get_asset', arguments: JSON.stringify({ did: DID }) }
      ])
    }
  )

  it.each(SIZES)(
    'keeps markdown links and ordinary brackets (pieces of %i)',
    (size) => {
      const text =
        'Mira [SIGPAC (Spanish LPIS)](https://x/asset/did:ope:1) y el valor x < 3 [nota].'
      expect(stream(text, size).shown).toBe(text)
    }
  )

  it('drops an annotation cut short by the end of the stream', () => {
    expect(stream('Hola [checked now: "X" — free', 4).shown).toBe('Hola ')
  })
})

describe('parseTextToolCall', () => {
  it('reads several parameters, numbers and JSON', () => {
    expect(
      parseTextToolCall(
        '<tool_call>\n<function=search_assets>\n<parameter=text>\nNDVI\n</parameter>\n<parameter=pageSize>\n5\n</parameter>\n<parameter=tags>\n["sigpac"]\n</parameter>\n</function>\n</tool_call>'
      )
    ).toEqual({
      name: 'search_assets',
      arguments: JSON.stringify({ text: 'NDVI', pageSize: 5, tags: ['sigpac'] })
    })
  })

  it('reads Hermes JSON', () => {
    expect(
      parseTextToolCall(
        '<tool_call>{"name": "get_asset", "arguments": {"did": "did:ope:1"}}</tool_call>'
      )
    ).toEqual({ name: 'get_asset', arguments: '{"did":"did:ope:1"}' })
  })

  it('gives nothing without a function name', () => {
    expect(parseTextToolCall('<tool_call>\nhola\n</tool_call>')).toBeUndefined()
  })
})

describe('createReplyAssembler', () => {
  it('shows the filtered text and returns the text tool call as a call', () => {
    const shown: string[] = []
    const assembler = createReplyAssembler((delta) => shown.push(delta))
    for (const piece of [
      '<tool_',
      'call>\n<function=get_asset>\n<parameter=did>\n',
      DID,
      '\n</tool_call>'
    ]) {
      assembler.add({ content: piece })
    }
    const reply = assembler.reply()
    expect(shown.join('')).toBe('')
    expect(reply.content).toBe('')
    expect(reply.toolCalls).toEqual([
      {
        id: 'call_text_0',
        type: 'function',
        function: { name: 'get_asset', arguments: JSON.stringify({ did: DID }) }
      }
    ])
  })

  it('keeps the native tool calls first', () => {
    const assembler = createReplyAssembler(() => undefined)
    assembler.add({
      tool_calls: [
        {
          index: 0,
          id: 'a',
          function: { name: 'search_assets', arguments: '{}' }
        }
      ]
    })
    assembler.add({
      content: '<function=get_asset><parameter=did>x</parameter></function>'
    })
    expect(assembler.reply().toolCalls.map((c) => c.id)).toEqual([
      'a',
      'call_text_0'
    ])
  })
})
