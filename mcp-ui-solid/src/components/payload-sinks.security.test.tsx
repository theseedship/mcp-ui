/**
 * Payload fields that end up in a sensitive DOM sink (frame URL, inline style,
 * HTML written by Leaflet or G6, table cell markup), exercised through the
 * default configuration: no provider, no host opt-in.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, render, waitFor } from '@solidjs/testing-library'
import { createSignal, flush } from 'solid-js'
import { UIResourceRenderer } from './UIResourceRenderer'
import { MapRenderer } from './MapRenderer'
import { buildGraphConfig } from './GraphRenderer'
import { MCPUIConfigProvider } from '../context/MCPUIConfigContext'
import type { UIComponent, UILayout } from '../types'

const FULL = { colStart: 1, colSpan: 12 }
const MARKUP = '<img src="x" class="injected" onerror="window.__injected=1">'
const DECLARATIONS = '; position: fixed; inset: 0; z-index: 2147483647'

const component = (type: string, params: unknown, position: unknown = FULL) =>
  ({ id: `${type}-1`, type, position, params }) as unknown as UIComponent

const mount = (content: unknown) =>
  render(() => <UIResourceRenderer content={content as UILayout} />).container

afterEach(cleanup)

describe('iframe URL scheme', () => {
  const refused = [
    'javascript://docs.google.com/%0avoid(0)',
    'JaVaScRiPt://localhost/%0avoid(0)',
    ' java\nscript://docs.google.com/%0avoid(0)',
    'data://docs.google.com/text/html,x',
    'vbscript://docs.google.com/x',
    'blob://docs.google.com/x',
    'ftp://docs.google.com/x',
  ]

  it.each(refused)('does not mount a frame for %j', (url) => {
    expect(mount(component('iframe', { url })).querySelector('iframe')).toBeNull()
  })

  it('refuses script URLs under the allow-all policy too', () => {
    const { container } = render(() => (
      <MCPUIConfigProvider config={{ iframePolicy: 'allow-all' }}>
        <UIResourceRenderer content={component('iframe', { url: refused[0] })} />
      </MCPUIConfigProvider>
    ))
    expect(container.querySelector('iframe')).toBeNull()
  })

  it('removes the frame when its URL turns into a refused one', () => {
    const [url, setUrl] = createSignal('https://docs.google.com/document/d/1')
    const { container } = render(() => (
      <UIResourceRenderer content={component('iframe', { url: url() })} />
    ))
    expect(container.querySelector('iframe')).not.toBeNull()
    setUrl(refused[0])
    flush()
    expect(container.querySelector('iframe')).toBeNull()
  })

  it('still mounts a trusted https frame with its full sandbox', () => {
    const frame = mount(component('iframe', { url: 'https://docs.google.com/document/d/1' }))
      .querySelector('iframe')!
    expect(frame.getAttribute('src')).toBe('https://docs.google.com/document/d/1')
    expect(frame.getAttribute('sandbox')).toContain('allow-same-origin')
  })
})

describe('inline styles', () => {
  const text = (position: unknown = FULL) => component('text', { content: 'x' }, position)
  const layout = (grid: unknown, position?: unknown) => ({ id: 'l', grid, components: [text(position)] })

  const hostile: Array<[string, unknown]> = [
    ['layout gap', layout({ columns: 12, gap: `1rem${DECLARATIONS}` })],
    ['layout columns', layout({ columns: `12, 1fr)${DECLARATIONS}; x: (`, gap: '1rem' })],
    ...['colStart', 'colSpan', 'rowStart', 'rowSpan'].map((key): [string, unknown] => [
      `cell ${key}`,
      layout({ columns: 12, gap: '1rem' }, { ...FULL, rowStart: 1, [key]: `1${DECLARATIONS}` }),
    ]),
    ...(
      [
        ['gap', `1rem${DECLARATIONS}`],
        ['minRowHeight', `1px, auto)${DECLARATIONS}; x: (`],
        ['areas', [[`a"${DECLARATIONS}; x: "`]]],
      ] as Array<[string, unknown]>
    ).map(([key, value]): [string, unknown] => [
      `nested grid ${key}`,
      component('grid', { columns: 12, [key]: value, children: [text()] }),
    ]),
    [
      'nested cell colStart',
      component('grid', { children: [text({ ...FULL, colStart: `1${DECLARATIONS}` })] }),
    ],
    ['iframe height', component('iframe', { url: 'https://docs.google.com/d/1', height: `100vh${DECLARATIONS}` })],
  ]

  it.each(hostile)('%s cannot add a declaration', (_name, content) => {
    const container = mount(content)
    const styled = [...container.querySelectorAll<HTMLElement>('[style]')]
    expect(styled.length).toBeGreaterThan(0)
    for (const element of styled) {
      expect(element.getAttribute('style')).not.toMatch(/position|inset|z-index/)
    }
  })

  it('renders a layout that carries no grid', () => {
    expect(mount({ id: 'l', components: [text()] }).textContent).toContain('x')
  })

  it('leaves valid values as they were', () => {
    const container = mount({
      id: 'l',
      grid: { columns: 6, gap: '1rem 2rem' },
      components: [text({ colStart: 2, colSpan: 5, rowStart: 3 })],
    })
    const grid = container.querySelector('[data-mcp-ui-grid]')!
    expect(grid.getAttribute('style')).toContain('repeat(6, minmax(0, 1fr))')
    expect(grid.getAttribute('style')).toContain('gap: 1rem 2rem')
    expect(grid.firstElementChild!.getAttribute('style')).toMatch(/2 \/ span 5.*3 \/ span 1/)
  })
})

describe('table cells', () => {
  const cell = (value: unknown) =>
    mount(component('table', { columns: [{ key: 'c', label: 'C' }], rows: [{ c: value }] }))

  it.each([
    ['name object', { name: `x<style>*{color:red}</style><b style="position:fixed">y</b>` }],
    ['link object', { url: 'https://example.com', name: '<style>*{color:red}</style>x' }],
    ['plain string', `x</style><style>*{color:red}</style>`],
  ])('%s keeps no stylesheet and no inline style', (_name, value) => {
    const container = cell(value)
    expect(container.querySelector('td')!.textContent).toContain('x')
    expect(container.querySelector('style')).toBeNull()
    expect(container.querySelector('td [style]')).toBeNull()
  })

  it('keeps simple formatting', () => {
    expect(cell({ name: 'a <b>bold</b>' }).querySelector('td b')?.textContent).toBe('bold')
  })
})

describe('Leaflet strings', () => {
  const point = {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [2, 48] } }],
  }
  const params = {
    center: [48, 2],
    zoom: 5,
    attribution: `${MARKUP}<a href="https://osm.org" onclick="x()">OSM</a><a href="javascript:x()">bad</a>`,
    layers: [{ name: MARKUP, geojson: point }, { name: 'Plain & simple', geojson: point }],
  }
  const ready = (container: HTMLElement) =>
    waitFor(
      () => expect(container.querySelectorAll('.leaflet-control-layers-overlays label')).toHaveLength(2),
      { timeout: 8000 }
    )

  it('renders attribution links and layer names without payload markup', async () => {
    const container = mount(component('map', params))
    await ready(container)
    expect(container.querySelector('.injected')).toBeNull()

    const credit = container.querySelector('.leaflet-control-attribution')!
    const links = [...credit.querySelectorAll('a')]
    expect(links[0].getAttribute('href')).toBe('https://osm.org')
    expect(links[0].hasAttribute('onclick')).toBe(false)
    expect(links[1].hasAttribute('href')).toBe(false)

    const names = container.querySelector('.leaflet-control-layers-overlays')!.textContent
    expect(names).toContain(MARKUP)
    expect(names).toContain('Plain & simple')
  }, 20000)

  it('honours raw HTML when the host opts in', async () => {
    const { container } = render(() => <MapRenderer params={params as any} allowHtmlPopups />)
    await ready(container)
    expect(container.querySelector('.leaflet-control-attribution .injected')).not.toBeNull()
  }, 20000)
})

describe('G6 html nodes', () => {
  const graph = {
    nodes: [
      { id: 'a', type: 'html', size: [200, 40], style: { innerHTML: MARKUP, fill: 'red' } },
      { id: 'b', type: 'my-registered-node', style: { fill: 'blue' } },
    ],
    edges: [{ source: 'a', target: 'b', type: 'cubic', style: { innerHTML: MARKUP } }],
  } as any

  beforeAll(() => {
    // Enough of a 2D context for G6's canvas renderer to boot in jsdom.
    const values: Record<PropertyKey, unknown> = {
      measureText: () => ({ width: 10 }),
      getImageData: () => ({ data: [] }),
      canvas: document.createElement('canvas'),
    }
    const context = new Proxy(values, { get: (target, key) => target[key] ?? (() => undefined) })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as any)
    return () => vi.restoreAllMocks()
  })

  async function draw(config: Record<string, unknown>) {
    const { Graph } = await import('@antv/g6')
    const instance = new Graph({
      ...config, width: 600, height: 400, autoFit: undefined, layout: { type: 'grid' }, animation: false,
    } as any)
    await instance.render().catch(() => undefined)
    const injected = document.querySelector('.injected') !== null
    document.body.replaceChildren()
    return injected
  }
  const host = () => document.body.appendChild(document.createElement('div'))

  it('never reach the page from a payload', async () => {
    const config = buildGraphConfig(graph, host())
    expect(JSON.stringify(config.data)).not.toContain('innerHTML')
    expect((config.data as any).nodes).toEqual([
      { id: 'a', size: [200, 40], style: { fill: 'red' } },
      graph.nodes[1],
    ])
    expect((config.data as any).edges[0].type).toBe('cubic')
    expect(graph.nodes[0].type).toBe('html') // the payload itself is not mutated
    expect(await draw(config)).toBe(false)
  }, 30000)

  it('render when the host opts in', async () => {
    expect(await draw(buildGraphConfig(graph, host(), {}, true))).toBe(true)
  }, 30000)
})
