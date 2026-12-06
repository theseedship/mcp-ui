/**
 * MapRenderer — fullscreen expansion (v8.4.2).
 *
 * MapRenderer renders its own `<ExpandableWrapper>`, so its `useExpanded()`
 * call sits above that wrapper's provider and never saw the wrapper's state:
 * the map kept its inline size inside the fullscreen panel. The wrapper now
 * reports its state through `onExpandedChange`.
 *
 * Own file: the Leaflet mock records `invalidateSize`, and a module mock
 * shared with `MapRenderer.test.tsx` is not reliably applied to the
 * component's dynamic `import('leaflet')` there.
 */

import { describe, it, expect, vi } from 'vitest'
import { flush } from 'solid-js'
import { render, waitFor, fireEvent } from '@solidjs/testing-library'
import { MapRenderer } from './MapRenderer'
import type { MapComponentParams } from '../types'

const leaflet = vi.hoisted(() => ({ invalidateSize: vi.fn() }))

vi.mock('leaflet', () => {
  const bounds = () => ({ pad: () => ({}), isValid: () => true })
  const mapInstance: Record<string, unknown> = {
    eachLayer: () => {},
    removeLayer: () => {},
    remove: () => {},
    getZoom: () => 3,
    addLayer: () => {},
    invalidateSize: leaflet.invalidateSize,
  }
  mapInstance.setView = () => mapInstance
  mapInstance.fitBounds = () => mapInstance
  return {
    default: {
      map: (element: HTMLElement) => {
        element.classList.add('leaflet-container')
        return mapInstance
      },
      tileLayer: () => ({ addTo: () => ({}) }),
      marker: () => ({ addTo: () => ({}) }),
      featureGroup: () => ({ getBounds: bounds }),
      control: {
        attribution: () => ({ addTo: () => ({}) }),
        layers: () => ({ addTo: () => {} }),
      },
      geoJSON: () => {
        const layer = { addTo: () => layer, getBounds: bounds }
        return layer
      },
      circleMarker: () => ({ bindPopup: () => ({}) }),
      GeoJSON: class {},
      CircleMarker: class {},
      Marker: class {},
      Icon: { Default: { prototype: {}, mergeOptions: () => {} } },
    },
  }
})
vi.mock('leaflet/dist/leaflet.css', () => ({}))

describe('MapRenderer fullscreen expansion', () => {
  it('applies the expanded layout and re-measures Leaflet on expand and on collapse', async () => {
    const params = { markers: [], attribution: '', height: '300px' } as MapComponentParams
    const view = render(() => <MapRenderer params={params} />)
    await waitFor(() => expect(view.container.querySelector('.leaflet-container')).not.toBeNull())
    const mapElement = view.container.querySelector('.leaflet-container') as HTMLElement
    const opener = view.container.querySelector('button[data-mcp-ui-action="expand"]')!

    // Inline: fixed height, no flex-fill classes on the card.
    expect(mapElement.style.height).toBe('300px')
    expect(mapElement.parentElement!.classList.contains('flex-1')).toBe(false)
    leaflet.invalidateSize.mockClear()

    // Expand.
    flush(() => fireEvent.click(opener))
    expect(mapElement.closest('[role="dialog"]')).not.toBeNull()
    expect(mapElement.style.height).toBe('100%')
    expect(mapElement.style.flex).toContain('1')
    expect(mapElement.parentElement!.classList.contains('flex-1')).toBe(true)
    expect(mapElement.parentElement!.classList.contains('min-h-0')).toBe(true)
    await waitFor(() => expect(leaflet.invalidateSize).toHaveBeenCalledTimes(1))
    // Re-measured after the content was moved into the fullscreen panel.
    expect(mapElement.closest('[role="dialog"]')).not.toBeNull()

    // Collapse.
    leaflet.invalidateSize.mockClear()
    flush(() => fireEvent.keyDown(document, { key: 'Escape' }))
    expect(view.container.querySelector('.leaflet-container')).toBe(mapElement)
    expect(mapElement.closest('[role="dialog"]')).toBeNull()
    expect(mapElement.style.height).toBe('300px')
    expect(mapElement.parentElement!.classList.contains('flex-1')).toBe(false)
    await waitFor(() => expect(leaflet.invalidateSize).toHaveBeenCalledTimes(1))
  })
})
