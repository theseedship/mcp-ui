import { describe, expect, it } from 'vitest'
import { cssSize, gridContainerStyle, gridInteger, gridItemStyle } from './grid-style'

describe('gridInteger', () => {
  it.each([[1, 1], [12, 12], ['3', 3]])('accepts %j', (value, expected) => {
    expect(gridInteger(value)).toBe(expected)
  })
  it.each([0, -1, 1.5, NaN, Infinity, '', 'x', '1; color: red', null, undefined, [2], {}, true])(
    'rejects %j',
    (value) => expect(gridInteger(value)).toBeUndefined()
  )
})

describe('cssSize', () => {
  it.each(['0', '16px', '1rem 2rem', '50%', '.5em', 'calc(100vh - 2rem)', 'var(--gap)', 'min-content'])(
    'keeps %j',
    (value) => expect(cssSize(value, 'fallback')).toBe(value)
  )
  it.each(['', '1px; x: y', 'a:b', '1px /* c', '"1px"', '1px}', '\\3b', '1px !important', 16, null, 'x'.repeat(101)])(
    'replaces %j',
    (value) => expect(cssSize(value, 'fallback')).toBe('fallback')
  )
})

describe('gridContainerStyle', () => {
  const base = 'display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 1rem'

  it('falls back on every missing or unusable field', () => {
    expect(gridContainerStyle(undefined, false)).toBe(base)
    expect(gridContainerStyle({ columns: 'x', gap: 4, minRowHeight: '1:2', areas: [['a;']] }, false)).toBe(base)
    expect(gridContainerStyle({ areas: ['a b'] }, false)).toBe(base)
  })
  it('writes rows and areas, and drops areas when stacked', () => {
    const grid = { columns: 2, gap: '8px', minRowHeight: '4rem', areas: [['en-tête', 'en-tête'], ['.', 'main']] }
    expect(gridContainerStyle(grid, false)).toBe(
      'display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; ' +
        'grid-auto-rows: minmax(4rem, auto); grid-template-areas: "en-tête en-tête" ". main"'
    )
    expect(gridContainerStyle(grid, true)).not.toContain('areas')
  })
  it('caps the number of columns', () => {
    expect(gridContainerStyle({ columns: 1e9 }, false)).toContain('repeat(100,')
  })
})

describe('gridItemStyle', () => {
  it('writes explicit positions', () => {
    expect(gridItemStyle({ colStart: 2, colSpan: 5 }, false)).toBe('grid-column: 2 / span 5; grid-row: auto')
    expect(gridItemStyle({ colStart: 1, colSpan: 4, rowStart: 2, rowSpan: 3 }, false)).toBe(
      'grid-column: 1 / span 4; grid-row: 2 / span 3'
    )
  })
  it('takes the full width when stacked or without a usable span', () => {
    const full = 'grid-column: 1 / -1; grid-row: auto'
    expect(gridItemStyle({ colStart: 2, colSpan: 5 }, true)).toBe(full)
    expect(gridItemStyle(undefined, false)).toBe(full)
    expect(gridItemStyle({ colStart: 2 }, false)).toBe(full)
  })
  it('auto-places a cell that only gives its span', () => {
    expect(gridItemStyle({ colSpan: 6 }, false)).toBe('grid-column: auto / span 6; grid-row: auto')
  })
})
