/**
 * Server-sent events reader for a fetch body.
 *
 * Network chunks split anywhere: inside a multi-byte UTF-8 character, inside a
 * line, between the lines of one event. The decoder runs in streaming mode
 * (it holds back an incomplete character), lines are cut only at complete
 * line ends, and an event is emitted only at its blank line.
 */

export interface SseEvent {
  /** The `event:` field, or 'message' when the event has none. */
  event: string
  /** The `data:` lines joined with '\n'. */
  data: string
}

export async function* readSse(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal
): AsyncGenerator<SseEvent> {
  const reader = body.getReader()
  // A pending read must end on cancel even if the body itself ignores the
  // signal (it normally errors with it, but nothing here relies on that).
  const onAbort = (): void => void reader.cancel(signal?.reason).catch(() => undefined)
  signal?.addEventListener('abort', onAbort, { once: true })
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let eventName = ''
  let dataLines: string[] = []

  const flush = (): SseEvent | null => {
    if (dataLines.length === 0) {
      eventName = ''
      return null
    }
    const out = { event: eventName || 'message', data: dataLines.join('\n') }
    eventName = ''
    dataLines = []
    return out
  }

  const takeLine = (line: string): SseEvent | null => {
    if (line === '') return flush()
    if (line.startsWith(':')) return null // comment / keep-alive
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') eventName = value
    else if (field === 'data') dataLines.push(value)
    return null
  }

  try {
    for (;;) {
      if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError')
      const { value, done } = await reader.read()
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
      // Complete lines only; a trailing '\r' may be the first half of '\r\n'.
      for (;;) {
        const match = /\r\n|\n|\r(?=[^\n])/.exec(buffer)
        if (!match) break
        const line = buffer.slice(0, match.index)
        buffer = buffer.slice(match.index + match[0].length)
        const ev = takeLine(line)
        if (ev) yield ev
      }
      if (done) {
        // A stream that ends without the final blank line still delivers
        // what it completed.
        if (buffer.length > 0) {
          const ev = takeLine(buffer.replace(/\r$/, ''))
          buffer = ''
          if (ev) yield ev
        }
        const last = flush()
        if (last) yield last
        return
      }
    }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    // Stops the download when the consumer leaves early (cancel, error);
    // harmless once the stream has ended.
    reader.cancel().catch(() => undefined)
  }
}
