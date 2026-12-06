/**
 * Renderers that own their `<ExpandableWrapper>` — expanded layout (v8.4.2).
 *
 * Each of these reads `useExpanded()` for its layout classes but renders its
 * own wrapper, so that call sits above the wrapper's provider and never saw
 * the wrapper's state: the content kept its inline sizing in the fullscreen
 * panel. The wrapper now reports its state through `onExpandedChange`.
 * (MapRenderer has its own file: it also needs a Leaflet mock.)
 */

import { describe, it, expect } from 'vitest'
import { flush } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { render, fireEvent } from '@solidjs/testing-library'
import { CodeBlockRenderer } from './CodeBlockRenderer'
import { VideoRenderer } from './VideoRenderer'
import { ImageGalleryRenderer } from './ImageGalleryRenderer'
import { CarouselRenderer } from './CarouselRenderer'

const cases: Array<[string, () => JSX.Element]> = [
  ['CodeBlockRenderer', () => <CodeBlockRenderer params={{ code: 'const a = 1', language: 'ts' }} />],
  ['VideoRenderer', () => <VideoRenderer params={{ url: 'https://vimeo.com/123456789', title: 'Clip' }} />],
  [
    'ImageGalleryRenderer',
    () => <ImageGalleryRenderer params={{ images: [{ url: 'https://example.com/a.jpg', alt: 'A' }] }} />,
  ],
  ['CarouselRenderer', () => <CarouselRenderer items={[]} />],
]

describe.each(cases)('%s expanded layout', (_name, renderer) => {
  it('switches to the fill layout inside the fullscreen panel and back', () => {
    const view = render(renderer)
    // `.mcp-ui-root > inline slot > content` — the node the wrapper reparents.
    const content = view.container.querySelector(':scope > .mcp-ui-root > div > div')!
    const root = content.firstElementChild as HTMLElement
    const opener = view.container.querySelector('button[data-mcp-ui-action="expand"]')!
    expect(root.classList.contains('flex-1')).toBe(false)

    flush(() => fireEvent.click(opener))
    expect(content.closest('[role="dialog"]')).not.toBeNull()
    expect(root.classList.contains('flex-1')).toBe(true)
    expect(root.classList.contains('min-h-0')).toBe(true)

    flush(() => fireEvent.keyDown(document, { key: 'Escape' }))
    expect(content.closest('[role="dialog"]')).toBeNull()
    expect(root.classList.contains('flex-1')).toBe(false)
  })
})
