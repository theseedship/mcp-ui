/**
 * GridRenderer - CSS Grid layout component for nested layouts
 * Phase 5.0: Quick Wins - Enables template builder layouts
 * Updated: Uses RenderContext to avoid circular dependencies
 */

import { Component, For, createMemo } from 'solid-js'
import type { UIComponent } from '../types'
import { useRenderContext } from './RenderContext'
import { createResponsiveGrid } from '../hooks/createResponsiveGrid'
import { useMCPUIStrings } from '../context/MCPUIStringsContext'
import { gridContainerStyle, gridItemStyle } from '../utils/grid-style'

/**
 * Parameters for GridRenderer component
 */
export interface GridComponentParams {
  /**
   * Number of columns (default: 12)
   */
  columns?: number

  /**
   * Gap between grid items (default: '1rem')
   */
  gap?: string

  /**
   * Minimum row height (optional)
   */
  minRowHeight?: string

  /**
   * CSS Grid template areas for named regions
   * Example: [['header', 'header'], ['sidebar', 'main'], ['footer', 'footer']]
   */
  areas?: string[][]

  /**
   * Child components to render within the grid
   */
  children: UIComponent[]
}

export interface GridRendererProps {
  /**
   * Grid component with params
   */
  component: UIComponent

  /**
   * Error callback
   */
  onError?: (error: any) => void
}

/**
 * GridRenderer Component
 * Renders a CSS Grid container with nested UIComponents
 */
export const GridRenderer: Component<GridRendererProps> = (props) => {
  const responsiveGrid = createResponsiveGrid()
  // Use render context to avoid circular dependency
  const { renderComponent } = useRenderContext()
  const strings = useMCPUIStrings()

  // Extract params with defaults
  const params = createMemo(() => {
    const p = props.component.params as GridComponentParams
    return {
      columns: p.columns ?? 12,
      gap: p.gap ?? '1rem',
      minRowHeight: p.minRowHeight,
      areas: p.areas,
      children: p.children ?? [],
    }
  })

  // Title/label may be carried on the component or its params (neither is
  // part of the typed shape today) — fall back to the localized default.
  //
  // A blank / whitespace-only string counts as ABSENT (v6.19.0): `??` only
  // skips null and undefined, so `title: ''` used to win the chain and leave
  // the grid with an empty, useless accessible name.
  const gridLabel = createMemo(() => {
    const p = props.component.params as { title?: string; label?: string } | undefined
    const candidates = [(props.component as { title?: string }).title, p?.title, p?.label]
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim() !== '') return candidate
    }
    return strings.gridRegion
  })

  const containerStyle = createMemo(() => gridContainerStyle(params(), responsiveGrid.stacked()))

  return (
    <div
      class="w-full h-full bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden"
      data-component-type="grid"
      data-component-id={props.component.id}
      role="group"
      aria-label={gridLabel()}
    >
      <div ref={responsiveGrid.ref} class="p-4 h-full" style={containerStyle()} data-mcp-ui-grid data-mcp-ui-stacked={responsiveGrid.stacked() ? 'true' : 'false'}>
        <For each={params().children}>
          {(child) => (
            <div
              style={gridItemStyle(child.position, responsiveGrid.stacked())}
              class="min-w-0 h-full"
            >
              {/* Use RenderContext for recursive rendering (avoids circular dependency) */}
              {renderComponent(child, props.onError)}
            </div>
          )}
        </For>
      </div>
    </div>
  )
}

export default GridRenderer
