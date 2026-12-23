import { describe, expect, it } from 'vitest'
import { createSSEParser, type SSEMessage } from './sse-parser'

function parse(chunks: string[]) {
  const messages: SSEMessage[] = []
  const parser = createSSEParser((message) => messages.push(message))
  chunks.forEach(parser.push)
  parser.end()
  return messages
}

const STREAM = ': hi\n\nevent: a\ndata: {"x":1}\n\nevent:b\ndata:one\ndata: two\nid: 4\n\ndata: tail\n\n'
const EXPECTED = [
  { event: 'a', data: '{"x":1}' },
  { event: 'b', data: 'one\ntwo' },
  { event: 'message', data: 'tail' },
]

describe('createSSEParser', () => {
  it.each([['LF', '\n'], ['CRLF', '\r\n'], ['CR', '\r']])(
    'gives the same events wherever a %s stream is split',
    (_name, lineEnd) => {
      const text = STREAM.replaceAll('\n', lineEnd)
      expect(parse([text])).toEqual(EXPECTED)
      expect(parse([...text])).toEqual(EXPECTED)
      for (let at = 1; at < text.length; at++) {
        expect(parse([text.slice(0, at), text.slice(at)])).toEqual(EXPECTED)
      }
    }
  )

  it('accepts `data` before `event`, and keeps extra leading spaces', () => {
    expect(parse(['data:  x\nevent: a\n\n'])).toEqual([{ event: 'a', data: ' x' }])
  })

  it('ignores an event without data', () => {
    expect(parse(['event: a\n\ndata: x\n\n'])).toEqual([{ event: 'message', data: 'x' }])
  })

  it('dispatches a last event that lacks its blank line', () => {
    expect(parse(['event: a\ndata: x'])).toEqual([{ event: 'a', data: 'x' }])
  })
})
