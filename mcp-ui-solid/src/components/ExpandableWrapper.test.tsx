import { flush } from 'solid-js';
/**
 * Tests for ExpandableWrapper component
 * P1: Expand/fullscreen for tables, charts, code
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, fireEvent, cleanup } from '@solidjs/testing-library'
import { ExpandableWrapper } from './ExpandableWrapper'

// Mock Portal to render inline for testing
vi.mock('@solidjs/web', async () => {
  const actual = await vi.importActual('@solidjs/web') as any
  return {
    ...actual,
    Portal: (props: any) => props.children,
  }
})

describe('ExpandableWrapper', () => {
  beforeEach(() => {
    cleanup()
  })

  it('renders children inline', () => {
    const { getByText } = render(() => (
      <ExpandableWrapper title="Test">
        <div>Hello World</div>
      </ExpandableWrapper>
    ))

    expect(getByText('Hello World')).toBeDefined()
  })

  it('shows expand button on render', () => {
    const { getByLabelText } = render(() => (
      <ExpandableWrapper title="Test">
        <div>Content</div>
      </ExpandableWrapper>
    ))

    expect(getByLabelText('Expand')).toBeDefined()
  })

  it('opens modal when expand button is clicked', async () => {
    const { getByLabelText, getByRole } = render(() => (
      <ExpandableWrapper title="Test Title">
        <div>Content</div>
      </ExpandableWrapper>
    ))

    const expandBtn = getByLabelText('Expand')
    flush(() => fireEvent.click(expandBtn))

    // Modal dialog should appear
    const dialog = getByRole('dialog')
    expect(dialog).toBeDefined()
  })

  it('exposes a stable data-mcp-ui-portal="dialog" hook on the fullscreen overlay root', () => {
    const { getByLabelText, getByRole } = render(() => (
      <ExpandableWrapper title="Test Title">
        <div>Content</div>
      </ExpandableWrapper>
    ))

    flush(() => fireEvent.click(getByLabelText('Expand')))
    const dialog = getByRole('dialog')
    expect(dialog.getAttribute('data-mcp-ui-portal')).toBe('dialog')
  })

  it('displays title in expanded modal header', async () => {
    const { getByLabelText, getByText } = render(() => (
      <ExpandableWrapper title="Sales Data">
        <div>Table content</div>
      </ExpandableWrapper>
    ))

    flush(() => fireEvent.click(getByLabelText('Expand')))

    // Title should be visible in the modal header
    expect(getByText('Sales Data')).toBeDefined()
  })

  it('closes modal when close button is clicked', async () => {
    const { getByLabelText, queryByRole } = render(() => (
      <ExpandableWrapper title="Test">
        <div>Content</div>
      </ExpandableWrapper>
    ))

    // Open
    flush(() => fireEvent.click(getByLabelText('Expand')))
    expect(queryByRole('dialog')).not.toBeNull()

    // Close
    flush(() => fireEvent.click(getByLabelText('Close expanded view')))

    // Dialog should be gone
    expect(queryByRole('dialog')).toBeNull()
  })

  it('closes modal on Escape key', async () => {
    const { getByLabelText, queryByRole } = render(() => (
      <ExpandableWrapper title="Test">
        <div>Content</div>
      </ExpandableWrapper>
    ))

    flush(() => fireEvent.click(getByLabelText('Expand')))
    expect(queryByRole('dialog')).not.toBeNull()

    flush(() => fireEvent.keyDown(document, { key: 'Escape' }))

    expect(queryByRole('dialog')).toBeNull()
  })

  it('shows copy button when copyData is provided', async () => {
    const { getByLabelText } = render(() => (
      <ExpandableWrapper title="Test" copyData="some data" copyLabel="Copy TSV">
        <div>Content</div>
      </ExpandableWrapper>
    ))

    flush(() => fireEvent.click(getByLabelText('Expand')))

    expect(getByLabelText('Copy TSV')).toBeDefined()
  })

  it('does not show copy button when no copyData', async () => {
    const { getByLabelText, queryByLabelText } = render(() => (
      <ExpandableWrapper title="Test">
        <div>Content</div>
      </ExpandableWrapper>
    ))

    flush(() => fireEvent.click(getByLabelText('Expand')))

    expect(queryByLabelText('Copy to clipboard')).toBeNull()
  })

  it('copies data to clipboard when copy button is clicked', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })

    const testData = `col1\tcol2\nval1\tval2`
    const { getByLabelText } = render(() => (
      <ExpandableWrapper title="Test" copyData={testData}>
        <div>Content</div>
      </ExpandableWrapper>
    ))

    flush(() => fireEvent.click(getByLabelText('Expand')))
    flush(() => fireEvent.click(getByLabelText('Copy to clipboard')))

    expect(writeText).toHaveBeenCalledWith(testData)
  })

  it('uses default title "Expanded view" when no title provided', async () => {
    const { getByLabelText, getByText } = render(() => (
      <ExpandableWrapper>
        <div>Content</div>
      </ExpandableWrapper>
    ))

    flush(() => fireEvent.click(getByLabelText('Expand')))

    // v6.6.0: default heading comes from MCPUIStrings.expandedView (D2).
    // Also unified to a single casing — the pre-v6.6.0 code had
    // 'Expanded View' as the heading but 'Expanded view' as the aria-label.
    expect(getByText('Expanded view')).toBeDefined()
  })

  it('expanded content area is scrollable (overflow-auto)', async () => {
    const { getByLabelText, getByRole } = render(() => (
      <ExpandableWrapper title="Scrollable Table">
        <div style={{ height: '2000px' }}>Tall content</div>
      </ExpandableWrapper>
    ))

    flush(() => fireEvent.click(getByLabelText('Expand')))

    const dialog = getByRole('dialog')
    // Content area inside the modal panel should have overflow-auto
    const contentArea = dialog.querySelector('.overflow-auto')
    expect(contentArea).not.toBeNull()
    expect(contentArea!.classList.contains('overflow-auto')).toBe(true)
  })

  it('makes the reparented content box a growing flex column only while expanded (v8.4.3)', () => {
    // jsdom has no layout: tests/expand-layout/browser.mjs measures the result in Chromium.
    const { getByLabelText, getByRole, getByText } = render(() => (
      <ExpandableWrapper title="Fill">
        <div>Filled content</div>
      </ExpandableWrapper>
    ))
    const content = getByText('Filled content').parentElement as HTMLElement
    expect(content.getAttribute('style')).toBeNull()

    flush(() => fireEvent.click(getByLabelText('Expand')))
    expect(getByRole('dialog').contains(content)).toBe(true)
    expect(content.style.display).toBe('flex')
    expect(content.style.flexDirection).toBe('column')
    expect(content.style.flexGrow).toBe('1')
    expect(content.style.flexShrink).toBe('0')
    expect(content.style.flexBasis).toBe('auto')

    flush(() => fireEvent.keyDown(document, { key: 'Escape' }))
    expect(content.closest('[role="dialog"]')).toBeNull()
    expect(content.getAttribute('style')).toBeNull()
  })

  it('closes modal on backdrop click', async () => {
    const { getByLabelText, getByRole, queryByRole } = render(() => (
      <ExpandableWrapper title="Test">
        <div>Content</div>
      </ExpandableWrapper>
    ))

    flush(() => fireEvent.click(getByLabelText('Expand')))
    const dialog = getByRole('dialog')
    expect(dialog).toBeDefined()

    // Click directly on the backdrop (the dialog element itself, not the inner panel)
    flush(() => fireEvent.click(dialog))

    expect(queryByRole('dialog')).toBeNull()
  })

  it('does not close when a drag that started inside the panel is released on the backdrop', async () => {
    const { getByLabelText, getByRole, getByText, queryByRole } = render(() => (
      <ExpandableWrapper title="Test">
        <div>Content</div>
      </ExpandableWrapper>
    ))

    flush(() => fireEvent.click(getByLabelText('Expand')))
    const dialog = getByRole('dialog')

    // A pan or a text selection presses inside the panel and releases over the
    // 16px backdrop margin. Per the UI Events spec the browser then dispatches
    // `click` on the nearest common ancestor — the backdrop — which used to
    // close the modal mid-gesture.
    flush(() => fireEvent.pointerDown(getByText('Content')))
    flush(() => fireEvent.click(dialog))

    expect(queryByRole('dialog')).not.toBeNull()
  })

  it('has dark theme classes on modal elements', async () => {
    const { getByLabelText, getByRole } = render(() => (
      <ExpandableWrapper title="Dark Theme Test">
        <div>Content</div>
      </ExpandableWrapper>
    ))

    flush(() => fireEvent.click(getByLabelText('Expand')))

    const dialog = getByRole('dialog')
    const panel = dialog.firstElementChild
    expect(panel?.className).toContain('dark:bg-[color:var(--mcp-ui-surface,')
    const title = dialog.querySelector('h2')
    expect(title?.className).toContain('dark:text-[color:var(--mcp-ui-fg,')
    const header = panel?.firstElementChild
    expect(header?.className).toContain('dark:border-[color:var(--mcp-ui-border,')
  })

  it('prevents body scroll when expanded', async () => {
    const { getByLabelText } = render(() => (
      <ExpandableWrapper title="Test">
        <div>Content</div>
      </ExpandableWrapper>
    ))

    const originalOverflow = document.body.style.overflow

    flush(() => fireEvent.click(getByLabelText('Expand')))
    expect(document.body.style.overflow).toBe('hidden')

    flush(() => fireEvent.keyDown(document, { key: 'Escape' }))
    expect(document.body.style.overflow).toBe(originalOverflow)
  })
})

describe('ExpandableWrapper data-mcp-ui-action hooks (v6.19.0)', () => {
  beforeEach(() => {
    cleanup()
  })

  it('exposes stable data-mcp-ui-action hooks on the expand, copy and close buttons', () => {
    const { container, getByLabelText } = render(() => (
      <ExpandableWrapper title="Test" copyData="some data">
        <div>Content</div>
      </ExpandableWrapper>
    ))

    const expand = container.querySelector('button[data-mcp-ui-action="expand"]')
    expect(expand).not.toBeNull()
    // The accessible name comes from MCPUIStrings (default "Expand"), not a
    // hardcoded English literal — hosts must target the data hook, not the text.
    expect(expand!.getAttribute('aria-label')).toBe('Expand')

    flush(() => fireEvent.click(getByLabelText('Expand')))

    expect(container.querySelector('button[data-mcp-ui-action="copy"]')).not.toBeNull()
    expect(container.querySelector('button[data-mcp-ui-action="close"]')).not.toBeNull()
  })

  it('marks the expand, copy and close buttons as type="button" (v6.19.0)', () => {
    // Without an explicit type a <button> defaults to type="submit": rendered
    // inside a host's form, clicking "expand" would submit it.
    const { container, getByLabelText } = render(() => (
      <ExpandableWrapper title="Test" copyData="some data">
        <div>Content</div>
      </ExpandableWrapper>
    ))

    const expand = container.querySelector('button[data-mcp-ui-action="expand"]')!
    expect(expand.getAttribute('type')).toBe('button')

    flush(() => fireEvent.click(getByLabelText('Expand')))

    expect(container.querySelector('button[data-mcp-ui-action="copy"]')!.getAttribute('type')).toBe('button')
    expect(container.querySelector('button[data-mcp-ui-action="close"]')!.getAttribute('type')).toBe('button')
  })
})

describe('ExpandableWrapper onExpandedChange (v6.19.0)', () => {
  beforeEach(() => {
    cleanup()
  })

  it('reports the expanded state on mount, on open and on close', () => {
    const seen: boolean[] = []
    const { container } = render(() => (
      <ExpandableWrapper title="Test" onExpandedChange={(e) => seen.push(e)}>
        <div>Content</div>
      </ExpandableWrapper>
    ))
    expect(seen).toEqual([false])
    flush(() => fireEvent.click(container.querySelector('button[data-mcp-ui-action="expand"]')!))
    expect(seen).toEqual([false, true])
    flush(() => fireEvent.click(container.querySelector('button[data-mcp-ui-action="close"]')!))
    expect(seen).toEqual([false, true, false])
  })
})
