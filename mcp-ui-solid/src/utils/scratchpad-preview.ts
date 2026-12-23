/**
 * Live preview of a scratchpad: which endpoint may be called, how, and what is
 * accepted back. The endpoint, method and headers come from the payload and the
 * request carries the user's cookies, so only the host decides where it may go.
 */

import type { ScratchpadState } from '../types/chat-bus'

type Preview = NonNullable<ScratchpadState['preview']>

function webUrl(url: string): URL | undefined {
  try {
    const parsed = new URL(url, document.baseURI)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed : undefined
  } catch {
    return undefined
  }
}

/** Does `endpoint` have the origin and path of an entry of `allowed`? */
export function isAllowedEndpoint(endpoint: string, allowed: readonly string[]): boolean {
  const target = webUrl(endpoint)
  return (
    target !== undefined &&
    allowed.some((entry) => {
      const candidate = webUrl(entry)
      return candidate?.origin === target.origin && candidate.pathname === target.pathname
    })
  )
}

/** Arguments for `fetch`, or `undefined` when `method` is neither GET nor POST. */
export function previewRequest(
  endpoint: string,
  method: string | undefined,
  headers: Record<string, string>,
  filters: unknown
): [url: string, init: RequestInit] | undefined {
  const verb = (method || 'POST').toUpperCase()
  if (verb === 'POST') {
    return [
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        credentials: 'include',
        body: JSON.stringify({ filters }),
      },
    ]
  }
  if (verb !== 'GET') return undefined
  // A GET cannot have a body: the filters travel as a JSON query parameter.
  const url = new URL(endpoint, document.baseURI)
  url.searchParams.set('filters', JSON.stringify(filters))
  return [url.href, { method: 'GET', headers, credentials: 'include' }]
}

/** `value` when it can be displayed as a preview, without its unusable rows. */
export function toPreview(value: unknown): Preview | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { count, summary, rows } = value as Record<string, unknown>
  if (typeof count !== 'number') return undefined
  return {
    count,
    summary: typeof summary === 'string' ? summary : '',
    rows: Array.isArray(rows)
      ? rows.filter((row) => typeof row === 'object' && row !== null)
      : undefined,
  }
}
