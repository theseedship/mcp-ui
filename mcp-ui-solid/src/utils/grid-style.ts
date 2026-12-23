/**
 * Inline styles for layout containers and cells.
 *
 * Grid coordinates, `gap`, `minRowHeight`, `areas` and frame heights come from
 * the payload and end up in a `style` attribute. Every value is checked here
 * before it is written, so one field can only ever set its own property: a
 * string carrying a second declaration falls back to the default instead.
 */

import type { GridPosition } from '../types'

const FULL_WIDTH = 'grid-column: 1 / -1; grid-row: auto'
const DEFAULT_COLUMNS = 12
const MAX_COLUMNS = 100

/**
 * Characters found in a CSS size (`1rem 2rem`, `50%`, `calc(1rem + 2px)`,
 * `var(--gap)`). `;`, `:`, quotes, braces, `\`, `@` and `!` are left out: they
 * are what it takes to end the declaration or start another one.
 */
const CSS_SIZE_RE = /^[\w\s.%+\-*/(),]{1,100}$/

/** One `grid-template-areas` token: an identifier, or dots for an empty cell. */
const AREA_NAME_RE = /^(?:\.+|[\p{L}_-][\p{L}\p{N}_-]*)$/u

/** A 1-based grid line or span, or `undefined`. Numeric strings are accepted. */
export function gridInteger(value: unknown): number | undefined {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : undefined
}

/** `value` when it is a plain CSS size, else `fallback`. */
export function cssSize(value: unknown, fallback: string): string {
  return typeof value === 'string' && CSS_SIZE_RE.test(value) && !value.includes('/*')
    ? value
    : fallback
}

function templateAreas(areas: unknown): string | undefined {
  if (!Array.isArray(areas) || areas.length === 0) return undefined
  const rows: string[] = []
  for (const row of areas) {
    if (!Array.isArray(row)) return undefined
    const names = row.join(' ').trim().split(/\s+/)
    if (!names.every((name) => AREA_NAME_RE.test(name))) return undefined
    rows.push(`"${names.join(' ')}"`)
  }
  return rows.join(' ')
}

/** Style of a grid container. `stacked` collapses it to a single column. */
export function gridContainerStyle(
  grid: { columns?: unknown; gap?: unknown; minRowHeight?: unknown; areas?: unknown } | null | undefined,
  stacked: boolean
): string {
  const columns = gridInteger(grid?.columns) ?? DEFAULT_COLUMNS
  let style = `display: grid; grid-template-columns: repeat(${
    stacked ? 1 : Math.min(columns, MAX_COLUMNS)
  }, minmax(0, 1fr)); gap: ${cssSize(grid?.gap, '1rem')}`

  const minRowHeight = cssSize(grid?.minRowHeight, '')
  if (minRowHeight) style += `; grid-auto-rows: minmax(${minRowHeight}, auto)`

  const areas = stacked ? undefined : templateAreas(grid?.areas)
  if (areas) style += `; grid-template-areas: ${areas}`

  return style
}

/** Style of a grid cell. A missing or unusable position takes the full width. */
export function gridItemStyle(position: Partial<GridPosition> | null | undefined, stacked: boolean): string {
  const colSpan = gridInteger(position?.colSpan)
  if (stacked || !position || colSpan === undefined) return FULL_WIDTH

  const rowStart = gridInteger(position.rowStart)
  const row = rowStart ? `${rowStart} / span ${gridInteger(position.rowSpan) ?? 1}` : 'auto'
  return `grid-column: ${gridInteger(position.colStart) ?? 'auto'} / span ${colSpan}; grid-row: ${row}`
}
