/**
 * One malformed component must cost its own cell, not the layout around it.
 * Validation runs above the per-component error boundary, so it cannot throw.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@solidjs/testing-library'
import { UIResourceRenderer } from './UIResourceRenderer'
import { validateComponent, validateLayout } from '../services/validation'
import type { UIComponent, UILayout } from '../types'

const position = { colStart: 1, colSpan: 12 }
const table = (params: unknown) => ({ id: 'bad', type: 'table', position, params })
const chart = (data: unknown) => ({ id: 'bad', type: 'chart', position, params: { type: 'bar', data } })
const columns = [{ key: 'a', label: 'A' }]
const throwing = Object.defineProperty({ id: 'bad', type: 'text', position }, 'params', {
  enumerable: true,
  get() { throw new Error('boom') },
})

const malformed: Array<[string, unknown, string]> = [
  ['table without rows', table({ columns, data: [] }), 'MISSING_ROWS'],
  ['table without columns', table({ rows: [{ a: 1 }] }), 'MISSING_COLUMNS'],
  ['table with a null row', table({ columns, rows: [{ a: 1 }, null] }), 'INVALID_ROW'],
  ['table with a null column', table({ columns: [null], rows: [] }), 'INVALID_COLUMN'],
  ['chart with a null dataset', chart({ labels: ['x'], datasets: [null] }), 'INVALID_DATASET'],
  ['null entry', null, 'MISSING_PARAMS'],
  ['string entry', 'chart', 'MISSING_PARAMS'],
]

afterEach(cleanup)

describe('malformed components', () => {
  it.each(malformed)('%s leaves its neighbours alone and is reported', (_name, bad, code) => {
    const onError = vi.fn()
    const good = { id: 'good', type: 'text', position, params: { content: 'still here' } }
    const layout = { id: 'l', grid: { columns: 12, gap: '1rem' }, components: [bad, good] }
    const { container } = render(() => (
      <UIResourceRenderer content={layout as unknown as UILayout} onError={onError} />
    ))
    expect(container.textContent).toContain('still here')
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0][0].details[0].code).toBe(code)
  })

  it.each([undefined, null, {}])('renders an empty layout when components is %j', (components) => {
    const layout = { id: 'l', grid: { columns: 12, gap: '1rem' }, components }
    expect(() =>
      render(() => <UIResourceRenderer content={layout as unknown as UILayout} />)
    ).not.toThrow()
  })
})

describe('validators never throw', () => {
  it('turns an unexpected exception into a validation error', () => {
    expect(validateComponent(throwing as unknown as UIComponent).errors?.[0].code).toBe('MALFORMED_COMPONENT')
  })
  it('reports a layout without components or grid', () => {
    expect(validateLayout({ id: 'l' } as unknown as UILayout).errors?.[0].code).toBe('MISSING_COMPONENTS')
    const noGrid = validateLayout({ id: 'l', components: [null] } as unknown as UILayout)
    expect(noGrid.errors?.map((error) => error.code)).toEqual(['MISSING_PARAMS', 'INVALID_GRID_COLUMNS'])
  })
})
