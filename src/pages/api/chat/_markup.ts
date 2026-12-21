/**
 * What the model must not show the user, taken out of its text as it streams.
 *
 * The server writes some text for the model only: the <prepared_cards> and
 * <job_results> blocks after earlier answers, and the "[checked now: …]",
 * "[note from the server …]" and "[removed by the server …]" annotations of
 * earlier answers (_loop.ts, _history.ts). The model sometimes copies them
 * into its answer. Qwen also sometimes writes a tool call as text
 * (<tool_call><function=get_asset><parameter=did>…) instead of calling it:
 * that text is turned into the tool call it meant.
 */

interface Marker {
  start: string
  end: string
  /** A tool call written as text: parsed instead of dropped. */
  call?: boolean
}

const MARKERS: Marker[] = [
  { start: '<prepared_cards>', end: '</prepared_cards>' },
  { start: '<job_results>', end: '</job_results>' },
  { start: '[checked now:', end: ']' },
  { start: '[note from the server', end: ']' },
  { start: '[removed by the server', end: ']' },
  { start: '<tool_call>', end: '</tool_call>', call: true },
  // Without the <tool_call> around it.
  { start: '<function=', end: '</function>', call: true }
]

/** Closing tags left on their own, for example after a block cut short. */
const STRAY = [
  '</prepared_cards>',
  '</job_results>',
  '</tool_call>',
  '</function>'
]

export interface TextToolCall {
  name: string
  arguments: string
}

/** A parameter value as the model meant it: a number or JSON when it is one. */
function parameterValue(raw: string): unknown {
  const text = raw.trim()
  const looksJson =
    ['true', 'false', 'null'].includes(text) ||
    (text !== '' && !Number.isNaN(Number(text))) ||
    ((text.startsWith('[') || text.startsWith('{')) &&
      (text.endsWith(']') || text.endsWith('}')))
  if (looksJson) {
    try {
      return JSON.parse(text)
    } catch {
      // A string that looks like JSON but is not.
    }
  }
  return text
}

/**
 * The tool call in the text of a <tool_call> block: Qwen's XML
 * (<function=name><parameter=key>value…) or Hermes JSON
 * ({"name": …, "arguments": {…}}). Undefined when it names no function.
 */
export function parseTextToolCall(block: string): TextToolCall | undefined {
  const body = block
    .replace(/<\/?tool_call>/gi, '')
    .replace(/<\/function>/gi, '')
    .trim()
  if (body.startsWith('{')) {
    try {
      const parsed = JSON.parse(body) as { name?: unknown; arguments?: unknown }
      if (typeof parsed.name !== 'string' || !parsed.name) return undefined
      const args =
        typeof parsed.arguments === 'string'
          ? parsed.arguments
          : JSON.stringify(parsed.arguments ?? {})
      return { name: parsed.name, arguments: args }
    } catch {
      return undefined
    }
  }
  const name = /<function=([\w.-]+)>/i.exec(body)?.[1]
  if (!name) return undefined
  const args: Record<string, unknown> = {}
  const parameter =
    /<parameter=([\w.-]+)>([\s\S]*?)(?=<\/parameter>|<parameter=|$)/gi
  for (const [, key, value] of body.matchAll(parameter)) {
    args[key] = parameterValue(value)
  }
  return { name, arguments: JSON.stringify(args) }
}

/**
 * Filters a streamed text: write() and end() return what can be shown, and
 * toolCalls() the tool calls the text held. Text that could be the start of
 * a marker is held back until the next delta tells.
 */
export function createModelTextFilter() {
  let pending = ''
  let open: Marker | undefined
  let block = ''
  const calls: TextToolCall[] = []

  const close = () => {
    if (open?.call) {
      const call = parseTextToolCall(block)
      if (call) calls.push(call)
    }
    open = undefined
    block = ''
  }

  const drain = (final: boolean): string => {
    let shown = ''
    for (;;) {
      if (open) {
        const at = pending.toLowerCase().indexOf(open.end)
        if (at < 0) {
          if (final) {
            block += pending
            pending = ''
            close()
          }
          return shown
        }
        block += pending.slice(0, at + open.end.length)
        pending = pending.slice(at + open.end.length)
        close()
        continue
      }
      const lower = pending.toLowerCase()
      let first: { at: number; marker?: Marker; stray?: string } | undefined
      for (const marker of MARKERS) {
        const at = lower.indexOf(marker.start)
        if (at >= 0 && (!first || at < first.at)) first = { at, marker }
      }
      for (const stray of STRAY) {
        const at = lower.indexOf(stray)
        if (at >= 0 && (!first || at < first.at)) first = { at, stray }
      }
      if (first) {
        shown += pending.slice(0, first.at)
        if (first.marker) {
          open = first.marker
          block = pending.slice(first.at, first.at + first.marker.start.length)
          pending = pending.slice(first.at + first.marker.start.length)
        } else {
          pending = pending.slice(first.at + (first.stray as string).length)
        }
        continue
      }
      if (final) {
        shown += pending
        pending = ''
        return shown
      }
      // Hold back a tail that may still become a marker.
      let keep = pending.length
      for (let i = Math.max(0, pending.length - 40); i < pending.length; i++) {
        const tail = lower.slice(i)
        if (
          (tail[0] === '<' || tail[0] === '[') &&
          [...MARKERS.map((m) => m.start), ...STRAY].some((s) =>
            s.startsWith(tail)
          )
        ) {
          keep = i
          break
        }
      }
      shown += pending.slice(0, keep)
      pending = pending.slice(keep)
      return shown
    }
  }

  return {
    write(delta: string): string {
      pending += delta
      return drain(false)
    },
    end(): string {
      return drain(true)
    },
    toolCalls(): TextToolCall[] {
      return calls
    }
  }
}
