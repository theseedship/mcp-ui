/** Nothing leaves the page on the payload's initiative unless the host allows it. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@solidjs/testing-library'
import { createSignal, flush } from 'solid-js'
import { FormRenderer } from './FormRenderer'
import { ScratchpadPanel } from './ScratchpadPanel'
import { MCPUIConfigProvider, type MCPUIConfigInput } from '../context/MCPUIConfigContext'

const position = { colStart: 1, colSpan: 12 }
const field = { name: 'city', type: 'text', label: 'City', required: true, prefill: 'Paris' }
const state = (extra: object) =>
  ({
    id: 's',
    title: 'S',
    sections: [],
    filters: {},
    agentMessages: [],
    status: 'ready',
    ...extra,
  }) as any
const wait = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
  flush()
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('auto-submit', () => {
  const submitted = async (config: MCPUIConfigInput, fields: unknown[], id = 'f') => {
    const onSubmit = vi.fn()
    const submits = vi
      .spyOn(HTMLFormElement.prototype, 'requestSubmit')
      .mockImplementation(function (this: HTMLFormElement) {
        onSubmit(this.id)
      })
    const params = { fields, autoSubmitDelay: 1000 }
    render(() => (
      <MCPUIConfigProvider config={config}>
        <form id="form-victim" />
        <FormRenderer component={{ id, type: 'form', position, params } as any} />
        <ScratchpadPanel
          state={state({ sections: [{ id, type: 'form', title: 'F', content: params }] })}
        />
      </MCPUIConfigProvider>
    ))
    await wait(3000)
    submits.mockRestore()
    return onSubmit.mock.calls.flat()
  }

  it('does not happen by default', async () => {
    expect(await submitted({}, [field])).toEqual([])
  })
  it('happens once per form when the host allows it', async () => {
    expect(await submitted({ allowAutoSubmit: true }, [field])).toEqual([
      'form-f',
      'scratchpad-form-f',
    ])
  })
  it('needs a required field', async () => {
    expect(await submitted({ allowAutoSubmit: true }, [{ ...field, required: false }])).toEqual([])
  })
  it('only targets its own form, whatever the id', async () => {
    const id = 'x, #form-victim'
    expect(await submitted({ allowAutoSubmit: true }, [field], id)).not.toContain('form-victim')
  })
})

describe('scratchpad preview', () => {
  const filters = { q: 'x' }
  const answer = (body: unknown) => ({ ok: true, json: async () => body })
  const panel = (
    initial: object,
    config: MCPUIConfigInput = {},
    body: unknown = { count: 1234, summary: 'found' }
  ) => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => answer(body))
    vi.stubGlobal('fetch', fetchMock)
    const [current, setCurrent] = createSignal(state(initial))
    const { container } = render(() => (
      <MCPUIConfigProvider config={config}>
        <ScratchpadPanel state={current()} />
      </MCPUIConfigProvider>
    ))
    const update = (extra: object) => {
      setCurrent(() => state(extra))
      flush()
    }
    return { fetchMock, container, update }
  }
  const allowed = { previewEndpoints: ['/api/preview'] }

  it.each([
    ['no configuration', '/api/account', 'POST', {}],
    ['another path', '/api/account', 'POST', allowed],
    ['a path that climbs out', '/api/preview/../account', 'POST', allowed],
    ['another origin', 'https://other.example/api/preview', 'POST', allowed],
    ['another method', '/api/preview', 'DELETE', allowed],
  ])('sends nothing with %s', async (_name, previewEndpoint, previewMethod, config) => {
    const { fetchMock } = panel({ filters, previewEndpoint, previewMethod }, config)
    await wait(1000)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('posts the filters to an allowed endpoint and shows the answer', async () => {
    const { fetchMock, container } = panel(
      { filters, previewEndpoint: '/api/preview?v=2' },
      allowed
    )
    await wait(1000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ filters }),
    })
    expect(container.textContent).toContain('1,234')
  })

  it('puts the filters in the query of a GET', async () => {
    const { fetchMock } = panel(
      { filters, previewEndpoint: '/api/preview', previewMethod: 'GET' },
      allowed
    )
    await wait(1000)
    const [url, init] = fetchMock.mock.calls[0]
    expect(new URL(url).searchParams.get('filters')).toBe(JSON.stringify(filters))
    expect(init.body).toBeUndefined()
  })

  it.each([{}, null, { summary: 'x' }, { count: '3' }])('survives the answer %j', async (body) => {
    const { container, update } = panel({ filters, previewEndpoint: '/api/preview' }, allowed, body)
    await wait(1000)
    update({ title: 'Still reactive' })
    expect(container.textContent).toContain('Still reactive')
  })

  it('survives a malformed preview in the event', () => {
    const { container, update } = panel({ preview: { summary: 'x', rows: [null] } })
    update({
      title: 'Still reactive',
      preview: { count: 2, summary: 'ok', rows: [null, { a: 1 }] },
    })
    expect(container.textContent).toContain('Still reactive')
    expect(container.textContent).toContain('ok')
  })

  it('lets a newer server preview replace the fetched one', async () => {
    const base = { filters, previewEndpoint: '/api/preview' }
    const { container, update } = panel(base, allowed)
    await wait(1000)
    expect(container.textContent).toContain('found')
    update({ ...base, preview: { count: 7, summary: 'from server' } })
    expect(container.textContent).toContain('from server')
  })

  it('ignores an answer that newer filters made obsolete', async () => {
    const base = { previewEndpoint: '/api/preview' }
    const { fetchMock, container, update } = panel({ ...base, filters: { q: 'old' } }, allowed)
    let release!: () => void
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((ok) => {
          release = () => ok(answer({ count: 1, summary: 'OLD' }))
        })
    )
    await wait(600)
    update({ ...base, filters: { q: 'new' } })
    await wait(600)
    release()
    await wait(10)
    expect(container.textContent).toContain('found')
    expect(container.textContent).not.toContain('OLD')
  })
})
