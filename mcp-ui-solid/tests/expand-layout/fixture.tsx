import { render } from '@solidjs/web'
import { UIResourceRenderer } from 'expand-source/components/UIResourceRenderer'
import { CodeBlockRenderer } from 'expand-source/components/CodeBlockRenderer'
import { VideoRenderer } from 'expand-source/components/VideoRenderer'
import { ImageGalleryRenderer } from 'expand-source/components/ImageGalleryRenderer'
import type { UIComponent } from 'expand-source/types'
import './fixture.css'

const position = { colStart: 1, colSpan: 12 }
const component = (id: string, type: string, params: Record<string, unknown>) =>
  ({ id, type, position, params }) as unknown as UIComponent
const pixel = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="#4a90d9"/></svg>')
const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ name: `Row ${index + 1}`, value: index }))

function Fixture() {
  return <main>
    <section id="map"><UIResourceRenderer content={component('map', 'map', { center: [48.85, 2.35], zoom: 5, height: '300px', markers: [{ position: [48.85, 2.35], popup: 'Paris' }] })} /></section>
    <section id="chart"><UIResourceRenderer content={component('chart', 'chart', { type: 'bar', title: 'Values', renderer: 'native', data: { labels: ['A', 'B', 'C'], datasets: [{ label: 'Value', data: [3, 5, 2] }] } })} /></section>
    <section id="table"><UIResourceRenderer content={component('table', 'table', { title: 'Short table', columns: [{ key: 'name', label: 'Name' }, { key: 'value', label: 'Value' }], rows: rows(3) })} /></section>
    <section id="tall-table"><UIResourceRenderer content={component('tall-table', 'table', { title: 'Tall table', pageSize: 60, columns: [{ key: 'name', label: 'Name' }, { key: 'value', label: 'Value' }], rows: rows(80) })} /></section>
    <section id="graph"><UIResourceRenderer content={component('graph', 'graph', { title: 'Graph', nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], edges: [{ source: 'a', target: 'b' }] })} /></section>
    <section id="code"><CodeBlockRenderer params={{ code: 'const a = 1', language: 'ts' }} /></section>
    <section id="video"><VideoRenderer params={{ url: 'https://vimeo.com/123456789', title: 'Clip' }} /></section>
    <section id="gallery"><ImageGalleryRenderer params={{ images: [{ url: pixel, alt: 'A' }, { url: pixel, alt: 'B' }] }} /></section>
    {/* Through UIResourceRenderer: it provides the RenderProvider the carousel needs to render its slides. */}
    <section id="carousel"><UIResourceRenderer content={component('carousel', 'carousel', { items: [component('carousel-text', 'text', { content: 'Carousel slide' })] })} /></section>
  </main>
}
render(() => <Fixture />, document.getElementById('app')!)
