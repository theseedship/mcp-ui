/**
 * Incremental parser for a `text/event-stream` body read through `fetch`.
 *
 * Network reads split the stream anywhere, including between the two lines of
 * an event or between `\r` and `\n`, so all state lives across `push` calls.
 * Follows the WHATWG event stream rules: LF, CR or CRLF line ends, an optional
 * space after the colon, multi-line `data`, `:` comments, dispatch on a blank
 * line. `id` and `retry` are ignored, the caller has no use for them.
 */

export interface SSEMessage {
  /** `event` field, `'message'` when the stream gives none. */
  event: string
  /** `data` lines joined with `\n`. */
  data: string
}

export interface SSEParser {
  /** Feed the next piece of decoded text. */
  push: (chunk: string) => void
  /**
   * Signal the end of the body. Unlike `EventSource`, a last event that lacks
   * its closing blank line is still dispatched.
   */
  end: () => void
}

export function createSSEParser(onMessage: (message: SSEMessage) => void): SSEParser {
  /** Pieces of the current line. Joined once, so a long line stays linear. */
  let partial: string[] = []
  let event = ''
  let data: string[] = []
  let skipLineFeed = false

  const dispatch = () => {
    const message = data.length > 0 ? { event: event || 'message', data: data.join('\n') } : null
    event = ''
    data = []
    if (message) onMessage(message)
  }

  const readLine = (line: string) => {
    if (line === '') return dispatch()
    const colon = line.indexOf(':')
    if (colon === 0) return
    const field = colon === -1 ? line : line.slice(0, colon)
    if (field !== 'event' && field !== 'data') return
    const value = colon === -1 ? '' : line.slice(line[colon + 1] === ' ' ? colon + 2 : colon + 1)
    if (field === 'event') event = value
    else data.push(value)
  }

  return {
    push(chunk) {
      if (chunk === '') return
      let start = skipLineFeed && chunk[0] === '\n' ? 1 : 0
      skipLineFeed = false

      const lineEnd = /\r\n|\r|\n/g
      lineEnd.lastIndex = start
      for (let match = lineEnd.exec(chunk); match; match = lineEnd.exec(chunk)) {
        partial.push(chunk.slice(start, match.index))
        const line = partial.join('')
        partial = []
        start = lineEnd.lastIndex
        // A `\r` closing the chunk may be the first half of a CRLF.
        skipLineFeed = match[0] === '\r' && start === chunk.length
        readLine(line)
      }
      if (start < chunk.length) partial.push(chunk.slice(start))
    },
    end() {
      const line = partial.join('')
      partial = []
      if (line !== '') readLine(line)
      dispatch()
    },
  }
}
