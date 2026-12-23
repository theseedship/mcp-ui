/**
 * ScratchpadPanel v3 — Full HITL/AITL workspace
 * v2.9.0: Interactive filters, form sections, stepper, preview auto-refresh
 *
 * @experimental
 */

import { Component, Show, For, Switch, Match, createSignal, createMemo, createEffect, onCleanup, onSettled, untrack, deep } from 'solid-js'
import type { ScratchpadState, ScratchpadSection, VerifiedTextContent, DataPreviewContent, MapSectionContent, AgentCardContent, SplitStepperContent, AgentHandoffContent, BriefingDiffContent } from '../types/chat-bus'
import type { FormFieldParams, ChartComponentParams } from '../types'
import { FormFieldRenderer } from './FormFieldRenderer'
import { VerifiedText } from './VerifiedText'
import { DataPreviewSection } from './DataPreviewSection'
import { MapRenderer } from './MapRenderer'
import { ChartJSRenderer } from './ChartJSRenderer'
import { AgentCard, AgentStatusBadge } from './AgentCard'
import { SplitStepper } from './SplitStepper'
import { AgentHandoff } from './AgentHandoff'
import { BriefingDiff } from './BriefingDiff'
import { useMCPUIConfig } from '../context/MCPUIConfigContext'
import { isAllowedEndpoint, previewRequest, toPreview } from '../utils/scratchpad-preview'
import { formatMCPUIString, useMCPUIStrings } from '../context/MCPUIStringsContext'

export interface ScratchpadPanelProps {
  state: ScratchpadState
  onFilterChange?: (filters: Record<string, string | string[]>) => void
  onAction?: (action: string, data?: unknown) => void
  onSectionEdit?: (sectionId: string, content: unknown) => void
  /** Dedicated callback for form submissions (cleaner than onAction) */
  onSubmit?: (sectionId: string, values: Record<string, unknown>) => void
  /** Called when user clicks retry on error state */
  onRetry?: () => void
  onClose?: () => void
  /** When true, action buttons show loading spinner and stay open until next server update */
  asyncAction?: boolean
  /** When true (set by server), scratchpad stays visible during stream */
  pinned?: boolean
  /** Log events/actions to console */
  debug?: boolean
  /** Show mini debug overlay */
  debugOverlay?: boolean
  /** Show collapsible debug trace panel under forms */
  debugTrace?: boolean
  closable?: boolean
  autoCloseDelay?: number
  collapsible?: boolean
  maxHeight?: string
}

/**
 * Status badges. The record stays module-level (it is static styling), but
 * it carries a `labelKey` instead of English: the label is resolved from
 * `useMCPUIStrings()` at render time, so a host provider localizes it.
 * Same technique as `SOURCE_BADGES` in `FormFieldRenderer`.
 */
type StatusLabelKey =
  | 'statusLoading'
  | 'statusActionAvailable'
  | 'statusYourTurn'
  | 'statusProcessing'
  | 'statusComplete'
  | 'scratchpadError'

const STATUS_BADGES: Record<
  ScratchpadState['status'],
  { labelKey: StatusLabelKey; class: string }
> = {
  loading: { labelKey: 'statusLoading', class: 'bg-[color:var(--mcp-ui-warning-soft,var(--color-yellow-100))] text-[color:var(--mcp-ui-warning,var(--color-yellow-700))] dark:bg-[color:var(--mcp-ui-warning-soft,color-mix(in_oklab,var(--color-yellow-900)_30%,transparent))] dark:text-[color:var(--mcp-ui-warning,var(--color-yellow-400))]' },
  ready: { labelKey: 'statusActionAvailable', class: 'bg-[color:var(--mcp-ui-info-soft,var(--color-cyan-100))] text-[color:var(--mcp-ui-info,var(--color-cyan-700))] dark:bg-[color:var(--mcp-ui-info-soft,color-mix(in_oklab,var(--color-cyan-900)_30%,transparent))] dark:text-[color:var(--mcp-ui-info,var(--color-cyan-400))]' },
  waiting_human: { labelKey: 'statusYourTurn', class: 'bg-[color:var(--mcp-ui-accent-soft,var(--color-blue-100))] text-[color:var(--mcp-ui-accent,var(--color-blue-700))] dark:bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-900)_30%,transparent))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-400))] animate-pulse' },
  processing: { labelKey: 'statusProcessing', class: 'bg-[color:var(--mcp-ui-secondary-soft,var(--color-purple-100))] text-[color:var(--mcp-ui-secondary,var(--color-purple-700))] dark:bg-[color:var(--mcp-ui-secondary-soft,color-mix(in_oklab,var(--color-purple-900)_30%,transparent))] dark:text-[color:var(--mcp-ui-secondary,var(--color-purple-400))]' },
  complete: { labelKey: 'statusComplete', class: 'bg-[color:var(--mcp-ui-success-soft,var(--color-green-100))] text-[color:var(--mcp-ui-success,var(--color-green-600))] dark:bg-[color:var(--mcp-ui-success-soft,color-mix(in_oklab,var(--color-green-900)_30%,transparent))] dark:text-[color:var(--mcp-ui-success,var(--color-green-400))]' },
  // The error badge reuses the existing `scratchpadError` key ('Error').
  error: { labelKey: 'scratchpadError', class: 'bg-[color:var(--mcp-ui-danger-soft,var(--color-red-100))] text-[color:var(--mcp-ui-danger,var(--color-red-600))] dark:bg-[color:var(--mcp-ui-danger-soft,color-mix(in_oklab,var(--color-red-900)_30%,transparent))] dark:text-[color:var(--mcp-ui-danger,var(--color-red-400))]' },
}

export const ScratchpadPanel: Component<ScratchpadPanelProps> = (props) => {
  const strings = useMCPUIStrings()
  const hostConfig = useMCPUIConfig()
  const [collapsed, setCollapsed] = createSignal(false)
  const [localPreview, setLocalPreview] = createSignal<ScratchpadState['preview']>(undefined)
  const [loadingAction, setLoadingAction] = createSignal<string | null>(null)
  const badge = () => STATUS_BADGES[props.state.status] || STATUS_BADGES.loading
  const isClosable = () => props.closable !== false
  const isCollapsible = () => props.collapsible !== false
  const preview = createMemo(() => toPreview(localPreview() || props.state.preview))
  const hasFilters = () => Object.keys(props.state.filters || {}).length > 0
  const [eventCount, setEventCount] = createSignal(0)
  const [lastEvent, setLastEvent] = createSignal('')

  // Apply callbacks must not resolve host prop getters: a JSX conditional can
  // create a memo when read. Pass an already-computed context instead.
  const debugLog = (event: string, data: unknown, enabled: boolean | undefined, id: string) => {
    if (!enabled) return
    setEventCount(c => c + 1)
    setLastEvent(event)
    console.log(`[ScratchpadPanel:${id}] ${event}`, data || '')
  }

  // ─── DX1: Proactive console messages (always, not just debug) ───

  const VALID_TRANSITIONS: Record<string, string[]> = {
    loading: ['processing', 'waiting_human', 'error'],
    waiting_human: ['processing', 'ready', 'complete', 'error'],
    processing: ['ready', 'complete', 'error', 'waiting_human'],
    ready: ['processing', 'complete', 'error', 'waiting_human'],
    complete: [],
    error: ['processing', 'ready', 'waiting_human'],
  }
  let prevStatus = untrack(() => props.state.status)

  // This is deliberately a mount-only snapshot. Owner-backed onSettled is a
  // children-forbidden scope, so resolve lazy host getters during setup.
  const created = untrack(() => ({
    id: props.state.id,
    sections: props.state.sections?.length || 0,
    status: props.state.status,
    pinned: props.pinned,
  }))

  // Etape 1: create log
  onSettled(() => console.info(
    `%c[MCP-UI] Scratchpad created%c id=${created.id} sections=${created.sections} status=${created.status}${created.pinned ? ' pinned=true' : ''}`,
    'color: #10b981; font-weight: bold', 'color: inherit'
  ))

  // Etape 3: status transitions + Etape 4: auto-close info
  createEffect(() => ({ status: props.state.status, id: props.state.id, delay: props.autoCloseDelay }),
    ({ status: newStatus, id, delay }) => {
    if (newStatus !== prevStatus) {
      console.info(`%c[MCP-UI] Scratchpad status%c ${id}: ${prevStatus} → ${newStatus}`, 'color: #3b82f6; font-weight: bold', 'color: inherit')
      if (!VALID_TRANSITIONS[prevStatus]?.includes(newStatus)) {
        console.warn(`[MCP-UI] Scratchpad ${id}: unusual transition ${prevStatus} → ${newStatus}. Expected: ${VALID_TRANSITIONS[prevStatus]?.join(', ') || 'none (terminal)'}`)
      }
      prevStatus = newStatus
    }
    // Etape 4
    if (delay && newStatus !== 'complete') {
      console.info(`[MCP-UI] Scratchpad ${id}: autoCloseDelay=${delay}ms but status='${newStatus}' — auto-close will NOT trigger.`)
    }
  })

  // Action aliases that auto-close the scratchpad
  const CLOSE_ALIASES = new Set(['done', 'close', 'dismiss', 'validate', 'cancel', 'sufficient'])

  const handleAction = (action: string, data?: unknown) => {
    // DX1 Etape 5: action dispatch
    console.info(`%c[MCP-UI] Action dispatched%c value='${action}' asyncAction=${!!props.asyncAction}`, 'color: #f59e0b; font-weight: bold', 'color: inherit')
    if (!props.asyncAction && /^(try_alt:|retry|fetch|load)/.test(action)) {
      console.warn(`[MCP-UI] ScratchpadPanel: action '${action}' looks async but asyncAction prop is not set. The button will NOT show a loading state.`)
    }
    debugLog('onAction', { action, asyncAction: props.asyncAction, data }, props.debug, props.state.id)
    if (props.asyncAction && !CLOSE_ALIASES.has(action)) {
      setLoadingAction(action)
    }
    props.onAction?.(action, data)
    if (CLOSE_ALIASES.has(action) && props.onClose) {
      props.onClose()
    }
  }

  // Debug: log state changes
  createEffect(() => ({ enabled: props.debug, id: props.state.id,
    state: { status: props.state.status, sections: props.state.sections?.length,
      filters: Object.keys(props.state.filters || {}), turn: props.state.turn } }),
    ({ enabled, id, state }) => debugLog('state', state, enabled, id))

  // Auto-close on complete (unless pinned)
  createEffect(() => ({ status: props.state.status, delay: props.autoCloseDelay,
    pinned: props.pinned, close: props.onClose, loading: loadingAction() }),
    ({ status, delay, pinned, close, loading }) => {
    // Clear loading action when server responds
    if (status !== 'processing' && loading) {
      setLoadingAction(null)
    }
    if (status === 'complete' && delay && !pinned) {
      const timer = setTimeout(() => close?.(), delay)
      return () => clearTimeout(timer)
    }
  })

  // A preview pushed by the server replaces the last one fetched here.
  createEffect(
    () => props.state.preview,
    () => {
      setLocalPreview(undefined)
    }
  )

  // Preview auto-refresh when filters change
  createEffect(() => ({ endpoint: props.state.previewEndpoint, filters: deep(props.state.filters ?? {}),
    method: props.state.previewMethod, headers: deep(props.state.previewHeaders ?? {}), debounce: props.state.previewDebounce,
    allowed: hostConfig.previewEndpoints }),
    ({ endpoint, filters, method, headers, debounce, allowed }) => {
    if (!endpoint) return
    if (!filters || Object.keys(filters).length === 0) return
    if (!isAllowedEndpoint(endpoint, allowed)) {
      console.warn(`[ScratchpadPanel] Preview request to "${endpoint}" not sent: add it to MCPUIConfig.previewEndpoints to allow it.`)
      return
    }
    const request = previewRequest(endpoint, method, headers, filters)
    if (!request) return

    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(request[0], { ...request[1], signal: controller.signal })
        const body = res.ok ? toPreview(await res.json()) : undefined
        if (body && !controller.signal.aborted) setLocalPreview(body)
      } catch { /* ignore */ }
    }, debounce || 500)
    // Newer filters, or an unmount, make this answer obsolete.
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  })

  return (
    <div
      class={`mcp-ui-root w-full bg-[color:var(--mcp-ui-surface,var(--color-white,#fff))] dark:bg-[color:var(--mcp-ui-surface,var(--color-gray-800,#1f2937))] rounded-xl border shadow-[var(--mcp-ui-shadow,var(--shadow-lg))] overflow-visible ${
        props.state.status === 'waiting_human'
          ? 'border-[color:var(--mcp-ui-accent-border,var(--color-blue-300))] dark:border-[color:var(--mcp-ui-accent-border,var(--color-blue-600))]'
          : 'border-[color:var(--mcp-ui-border,var(--color-gray-200,#e5e7eb))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-700,#374151))]'
      } ${props.pinned ? 'sticky top-0 z-40' : ''}`}
      style={{
        animation: 'scratchpad-slide-down 0.2s ease-out',
        'scrollbar-color': 'var(--mcp-ui-scrollbar-thumb,auto) var(--mcp-ui-scrollbar-track,transparent)',
      }}
    >
      {/* Header */}
      <div
        class={`flex items-center justify-between px-4 py-3 border-b border-[color:var(--mcp-ui-border,var(--color-gray-100,#f3f4f6))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-700,#374151))] ${isCollapsible() ? 'cursor-pointer select-none hover:bg-[color:var(--mcp-ui-surface-hover,var(--color-gray-50,#f9fafb))] dark:hover:bg-[color:var(--mcp-ui-surface-hover,var(--color-gray-750))]' : ''}`}
        onClick={() => isCollapsible() && setCollapsed(!collapsed())}
      >
        <div class="flex items-center gap-2">
          <span class="text-base">&#128221;</span>
          <h3 class="text-sm font-semibold text-[color:var(--mcp-ui-fg,var(--color-gray-900,#111827))] dark:text-[color:var(--mcp-ui-fg,var(--color-white,#fff))]">{props.state.title}</h3>
          {/* AgentStatusBadge — auto-detected from agent_card sections (v4.1.0) */}
          {(() => {
            const agentSection = props.state.sections.find(s => s.type === 'agent_card')
            if (!agentSection) return null
            const ac = parseContent(agentSection.content) as AgentCardContent | null
            if (!ac?.name) return null
            return <AgentStatusBadge agentName={ac.name} status={ac.status || 'idle'} />
          })()}
          <Show when={isCollapsible()}>
            <svg class={`w-3.5 h-3.5 text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))] transition-transform ${collapsed() ? '-rotate-90' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
            </svg>
          </Show>
        </div>
        <div class="flex items-center gap-2">
          <span class={`px-2 py-0.5 text-xs font-medium rounded-full ${badge().class}`}>{strings[badge().labelKey]}</span>
          <Show when={isClosable() && props.onClose}>
            <button onClick={(e) => { e.stopPropagation(); props.onClose?.() }} class="p-1 text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))] hover:text-[color:var(--mcp-ui-fg-muted,var(--color-gray-600,#4b5563))] dark:hover:text-[color:var(--mcp-ui-fg,var(--color-gray-300,#d1d5db))] rounded-full hover:bg-[color:var(--mcp-ui-surface-hover,var(--color-gray-100,#f3f4f6))] dark:hover:bg-[color:var(--mcp-ui-surface-hover,var(--color-gray-700,#374151))] transition-colors" aria-label={strings.scratchpadClose}>
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </Show>
        </div>
      </div>

      {/* Body */}
      <Show when={!collapsed()}>
        <div style={{ "max-height": props.maxHeight || "500px", "overflow-y": "auto" }}>
          {/* Turn history header */}
          <Show when={props.state.turnHistory && props.state.turnHistory.length > 0}>
            <div class="px-4 py-2 border-b border-[color:var(--mcp-ui-border,var(--color-gray-100,#f3f4f6))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-700,#374151))] flex flex-wrap items-center gap-1.5">
              <For each={props.state.turnHistory}>
                {(turn, i) => (
                  <>
                    <Show when={i() > 0}>
                      <svg class="w-3 h-3 text-[color:var(--mcp-ui-fg-muted,var(--color-gray-300,#d1d5db))] dark:text-[color:var(--mcp-ui-fg-muted,var(--color-gray-600,#4b5563))] flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" /></svg>
                    </Show>
                    <span class={`text-xs font-medium px-2 py-0.5 rounded-full ${
                      turn.status === 'done' ? 'bg-[color:var(--mcp-ui-success-soft,var(--color-green-100))] dark:bg-[color:var(--mcp-ui-success-soft,color-mix(in_oklab,var(--color-green-900)_30%,transparent))] text-[color:var(--mcp-ui-success,var(--color-green-700))] dark:text-[color:var(--mcp-ui-success,var(--color-green-400))]'
                      : turn.status === 'active' ? 'bg-[color:var(--mcp-ui-accent-soft,var(--color-blue-100))] dark:bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-900)_30%,transparent))] text-[color:var(--mcp-ui-accent,var(--color-blue-700))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-400))]'
                      : turn.status === 'skipped' ? 'bg-[color:var(--mcp-ui-surface-muted,var(--color-gray-100,#f3f4f6))] dark:bg-[color:var(--mcp-ui-surface-muted,var(--color-gray-700,#374151))] text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))] line-through'
                      : 'bg-[color:var(--mcp-ui-surface-muted,var(--color-gray-100,#f3f4f6))] dark:bg-[color:var(--mcp-ui-surface-muted,var(--color-gray-700,#374151))] text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]'
                    }`}>
                      {turn.status === 'done' ? '✅' : turn.status === 'active' ? '●' : '○'} {turn.label}
                      <Show when={turn.summary}><span class="ml-1 font-normal opacity-75">— {turn.summary}</span></Show>
                    </span>
                  </>
                )}
              </For>
            </div>
          </Show>

          {/* Sections */}
          <div class="divide-y divide-[color:var(--mcp-ui-border,var(--color-gray-100,#f3f4f6))] dark:divide-[color:var(--mcp-ui-border,var(--color-gray-700,#374151))]">
            <For each={props.state.sections}>
              {(section) => (
                <SectionRenderer
                  section={section}
                  filters={props.state.filters}
                  onFilterChange={props.onFilterChange}
                  onAction={handleAction}
                  onSectionEdit={props.onSectionEdit}
                  onSubmit={props.onSubmit}
                  debugTrace={props.debugTrace}
                />
              )}
            </For>
          </div>

          {/* Agent messages */}
          <Show when={props.state.agentMessages.length > 0}>
            <div class="px-4 py-3 border-t border-[color:var(--mcp-ui-border,var(--color-gray-100,#f3f4f6))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-700,#374151))] space-y-2">
              <For each={props.state.agentMessages}>
                {(msg) => (
                  <div class={`flex items-start gap-2 text-sm rounded-lg px-3 py-2 ${
                    msg.type === 'warning' ? 'bg-[color:var(--mcp-ui-warning-soft,var(--color-amber-50))] dark:bg-[color:var(--mcp-ui-warning-soft,color-mix(in_oklab,var(--color-amber-900)_10%,transparent))] text-[color:var(--mcp-ui-warning,var(--color-amber-700))] dark:text-[color:var(--mcp-ui-warning,var(--color-amber-400))]'
                    : msg.type === 'question' ? 'bg-[color:var(--mcp-ui-accent-soft,var(--color-blue-50))] dark:bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-900)_10%,transparent))] text-[color:var(--mcp-ui-accent,var(--color-blue-700))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-400))] border border-[color:var(--mcp-ui-accent-border,var(--color-blue-200))] dark:border-[color:var(--mcp-ui-accent-border,var(--color-blue-800))]'
                    : 'bg-[color:var(--mcp-ui-surface-muted,var(--color-gray-50,#f9fafb))] dark:bg-[color:var(--mcp-ui-surface-muted,color-mix(in_oklab,var(--color-gray-700,#374151)_50%,transparent))] text-[color:var(--mcp-ui-fg-muted,var(--color-gray-600,#4b5563))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]'
                  }`}>
                    <span class="flex-shrink-0 mt-0.5">{msg.type === 'warning' ? '⚠️' : msg.type === 'question' ? '❓' : 'ℹ️'}</span>
                    <p>{msg.text}</p>
                  </div>
                )}
              </For>
            </div>
          </Show>

          {/* Preview */}
          <Show when={preview()}>
            <div class="px-4 py-3 border-t border-[color:var(--mcp-ui-border,var(--color-gray-100,#f3f4f6))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-700,#374151))]">
              <Show when={preview()!.count === 0} fallback={
                <>
                  <div class="flex items-center gap-2 mb-2">
                    <span class="text-xs font-medium text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))] uppercase tracking-wide">{strings.scratchpadPreview}</span>
                    <span class="px-1.5 py-0.5 text-xs font-bold bg-[color:var(--mcp-ui-accent-soft,var(--color-blue-100))] dark:bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-900)_30%,transparent))] text-[color:var(--mcp-ui-accent,var(--color-blue-700))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-300))] rounded">{preview()!.count.toLocaleString(strings.locale)}</span>
                  </div>
                  <p class="text-sm text-[color:var(--mcp-ui-fg,var(--color-gray-700,#374151))] dark:text-[color:var(--mcp-ui-fg,var(--color-gray-300,#d1d5db))]">{preview()!.summary}</p>
                  <Show when={preview()!.rows && preview()!.rows!.length > 0}>
                    <div class="mt-2 overflow-x-auto">
                      <table class="min-w-full text-xs">
                        <thead><tr><For each={Object.keys(preview()!.rows![0])}>{(k) => <th class="px-2 py-1 text-left font-medium text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]">{k}</th>}</For></tr></thead>
                        <tbody><For each={preview()!.rows!.slice(0, 5)}>{(row) => <tr class="border-t border-[color:var(--mcp-ui-border,var(--color-gray-100,#f3f4f6))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-700,#374151))]"><For each={Object.values(row)}>{(v) => <td class="px-2 py-1 text-[color:var(--mcp-ui-fg,var(--color-gray-700,#374151))] dark:text-[color:var(--mcp-ui-fg,var(--color-gray-300,#d1d5db))]">{String(v)}</td>}</For></tr>}</For></tbody>
                      </table>
                    </div>
                  </Show>
                </>
              }>
                <div class="flex flex-col items-center gap-2 py-4 text-center">
                  <span class="text-2xl">&#128269;</span>
                  <p class="text-sm text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]">{strings.scratchpadNoResults}</p>
                  <button type="button" onClick={() => props.onAction?.('refine_filters')} class="px-3 py-1.5 text-xs font-medium text-[color:var(--mcp-ui-accent,var(--color-blue-600))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-400))] hover:bg-[color:var(--mcp-ui-accent-soft,var(--color-blue-50))] dark:hover:bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-900)_20%,transparent))] rounded-lg transition-colors">{strings.scratchpadModifyFilters}</button>
                </div>
              </Show>
            </div>
          </Show>

          {/* Error state with retry */}
          <Show when={props.state.status === 'error' && props.state.error}>
            <div class="px-4 py-3 border-t border-[color:var(--mcp-ui-danger-border,var(--color-red-100))] dark:border-[color:var(--mcp-ui-danger-border,color-mix(in_oklab,var(--color-red-900)_30%,transparent))] bg-[color:var(--mcp-ui-danger-soft,var(--color-red-50))] dark:bg-[color:var(--mcp-ui-danger-soft,color-mix(in_oklab,var(--color-red-900)_10%,transparent))]">
              <div class="flex items-start gap-2 text-sm text-[color:var(--mcp-ui-danger,var(--color-red-700))] dark:text-[color:var(--mcp-ui-danger,var(--color-red-400))]">
                <span class="flex-shrink-0 mt-0.5">⚠️</span>
                <div class="flex-1">
                  <p class="font-medium">{props.state.error!.message}</p>
                  <Show when={props.state.error!.code}>
                    <p class="text-xs text-[color:var(--mcp-ui-danger,var(--color-red-500))] dark:text-[color:var(--mcp-ui-danger,var(--color-red-500))] mt-0.5">
                      {formatMCPUIString(strings.scratchpadErrorCode, { code: props.state.error!.code! })}
                    </p>
                  </Show>
                </div>
              </div>
              <div class="flex gap-2 mt-2">
                <Show when={props.state.error!.retryable !== false}>
                  <button type="button" onClick={() => props.onRetry?.()}
                    class="px-3 py-1.5 text-sm font-medium rounded-lg bg-[color:var(--mcp-ui-danger,var(--color-red-600))] text-[color:var(--mcp-ui-accent-fg,var(--color-white,#fff))] hover:bg-[color:var(--mcp-ui-danger-hover,var(--color-red-700))] transition-colors flex items-center gap-1">
                    &#128260; {strings.retry}
                  </button>
                </Show>
                <Show when={props.onClose}>
                  <button type="button" onClick={() => props.onClose?.()}
                    class="px-3 py-1.5 text-sm font-medium rounded-lg border border-[color:var(--mcp-ui-border,var(--color-gray-200,#e5e7eb))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-600,#4b5563))] text-[color:var(--mcp-ui-fg,var(--color-gray-700,#374151))] dark:text-[color:var(--mcp-ui-fg,var(--color-gray-300,#d1d5db))] hover:bg-[color:var(--mcp-ui-surface-hover,var(--color-gray-100,#f3f4f6))] dark:hover:bg-[color:var(--mcp-ui-surface-hover,var(--color-gray-700,#374151))] transition-colors">
                    {strings.scratchpadClose}
                  </button>
                </Show>
              </div>
            </div>
          </Show>

          {/* Search button when waiting_human */}
          <Show when={props.state.status === 'waiting_human' && hasFilters()}>
            <div class="px-4 py-3 border-t border-[color:var(--mcp-ui-border,var(--color-gray-100,#f3f4f6))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-700,#374151))]">
              <button
                type="button"
                onClick={() => handleAction('search', { filters: props.state.filters })}
                class="w-full px-4 py-2.5 text-sm font-semibold rounded-lg text-[color:var(--mcp-ui-accent-fg,var(--color-white,#fff))] bg-[color:var(--mcp-ui-accent,var(--color-blue-600))] hover:bg-[color:var(--mcp-ui-accent-hover,var(--color-blue-700))] transition-colors flex items-center justify-center gap-2"
              >
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                {strings.scratchpadSearch}
              </button>
            </div>
          </Show>
        </div>
      </Show>

      <style>{`
        @keyframes scratchpad-slide-down { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: translateY(0); } }
      `}</style>

      {/* Debug overlay */}
      <Show when={props.debugOverlay}>
        <div class="absolute bottom-1 right-1 px-2 py-1 text-[9px] font-mono bg-[color:var(--mcp-ui-overlay,color-mix(in_oklab,var(--color-black,#000)_80%,transparent))] text-[color:var(--mcp-ui-success,var(--color-green-400))] rounded z-50 pointer-events-none">
          {props.state.id} | ev:{eventCount()} | sec:{props.state.sections?.length || 0} | {props.state.status} | last:{lastEvent()}
        </div>
      </Show>
    </div>
  )
}

// ─── Helpers ────────────────────────────────────────────────

/** Parse content that may arrive as a JSON string from SSE transport */
function parseContent(content: unknown): unknown {
  if (typeof content === 'string') {
    try { return JSON.parse(content) } catch { return content }
  }
  return content
}

// ─── Section Renderer ────────────────────────────────────────

const SectionRenderer: Component<{
  section: ScratchpadSection
  filters: Record<string, string | string[]>
  onFilterChange?: (filters: Record<string, string | string[]>) => void
  onAction?: (action: string, data?: unknown) => void
  onSectionEdit?: (sectionId: string, content: unknown) => void
  onSubmit?: (sectionId: string, values: Record<string, unknown>) => void
  debugTrace?: boolean
}> = (props) => {
  return (
    <div class="px-4 py-3 animate-[slideDown_0.2s_ease-out]">
      <h4 class="text-xs font-medium text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))] uppercase tracking-wide mb-2">{props.section.title}</h4>
      <Switch>
        <Match when={props.section.type === 'data'}><DataSection content={parseContent(props.section.content)} /></Match>
        <Match when={props.section.type === 'filter'}><InteractiveFilterSection content={parseContent(props.section.content)} filters={props.filters} onFilterChange={props.onFilterChange} /></Match>
        <Match when={props.section.type === 'message'}><p class="text-sm text-[color:var(--mcp-ui-fg,var(--color-gray-700,#374151))] dark:text-[color:var(--mcp-ui-fg,var(--color-gray-300,#d1d5db))]">{String(props.section.content)}</p></Match>
        <Match when={props.section.type === 'action'}><ActionSection content={parseContent(props.section.content)} onAction={props.onAction} /></Match>
        <Match when={props.section.type === 'steps'}><EnrichedStepsSection content={parseContent(props.section.content)} onAction={props.onAction} onFilterChange={props.onFilterChange} /></Match>
        <Match when={props.section.type === 'form'}><EmbeddedFormSection content={parseContent(props.section.content)} sectionId={props.section.id} onAction={props.onAction} onSubmit={props.onSubmit} debugTrace={props.debugTrace} /></Match>
        <Match when={props.section.type === 'understanding'}><UnderstandingSection content={parseContent(props.section.content)} /></Match>
        <Match when={props.section.type === 'feedback'}><FeedbackSection content={parseContent(props.section.content)} onAction={props.onAction} /></Match>
        <Match when={props.section.type === 'prompt'}><PromptSection content={parseContent(props.section.content)} onAction={props.onAction} /></Match>
        <Match when={props.section.type === 'stepper'}><StepperProgressSection content={parseContent(props.section.content)} /></Match>
        <Match when={props.section.type === 'error'}><ErrorSectionRenderer content={parseContent(props.section.content)} onAction={props.onAction} /></Match>
        <Match when={props.section.type === 'source_card'}><SourceCardSection content={parseContent(props.section.content)} /></Match>
        <Match when={props.section.type === 'diff'}><DiffSection content={parseContent(props.section.content)} /></Match>
        <Match when={props.section.type === 'verified_text'}><VerifiedText {...(parseContent(props.section.content) as VerifiedTextContent)} onHallucinationClick={(h) => props.onAction?.('hallucination_click', h)} /></Match>
        <Match when={props.section.type === 'data_preview'}><DataPreviewSection content={parseContent(props.section.content) as DataPreviewContent} /></Match>
        <Match when={props.section.type === 'map'}>{(() => { const c = parseContent(props.section.content) as MapSectionContent; return <MapRenderer params={{ geojson: c.geojson, center: c.center, zoom: c.zoom, geojsonStyle: c.style, popup: c.popup, layers: c.layers, height: c.height || '300px', fitBounds: true }} /> })()}</Match>
        <Match when={props.section.type === 'chart'}>{(() => { const c = parseContent(props.section.content) as ChartComponentParams; return <ChartJSRenderer component={{ id: props.section.id, type: 'chart', position: { colStart: 1, colSpan: 12 }, params: { ...c, renderer: 'native', height: (c as any)?.height || '250px' } }} /> })()}</Match>
        <Match when={props.section.type === 'agent_card'}><AgentCard content={parseContent(props.section.content) as AgentCardContent} /></Match>
        <Match when={props.section.type === 'split_stepper'}><SplitStepper content={parseContent(props.section.content) as SplitStepperContent} /></Match>
        <Match when={props.section.type === 'agent_handoff'}><AgentHandoff content={parseContent(props.section.content) as AgentHandoffContent} /></Match>
        <Match when={props.section.type === 'briefing_diff'}><BriefingDiff content={parseContent(props.section.content) as BriefingDiffContent} /></Match>
        <Match when={true}><pre class="text-xs text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] overflow-auto">{JSON.stringify(props.section.content, null, 2)}</pre></Match>
      </Switch>
    </div>
  )
}

// ─── Data Section ────────────────────────────────────────────

const DataSection: Component<{ content: unknown }> = (props) => {
  const entries = () => typeof props.content === 'object' && props.content ? Object.entries(props.content as Record<string, unknown>) : []
  return (
    <div class="space-y-1">
      <For each={entries()}>{([k, v]) => <div class="flex gap-2 text-xs"><span class="text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))] font-mono min-w-[120px]">{k}:</span><span class="text-[color:var(--mcp-ui-fg,var(--color-gray-900,#111827))] dark:text-[color:var(--mcp-ui-fg,var(--color-white,#fff))]">{Array.isArray(v) ? v.join(', ') : String(v)}</span></div>}</For>
    </div>
  )
}

// ─── Interactive Filter Section (#4, #5) ─────────────────────

const InteractiveFilterSection: Component<{
  content: unknown
  filters: Record<string, string | string[]>
  onFilterChange?: (filters: Record<string, string | string[]>) => void
}> = (props) => {
  const strings = useMCPUIStrings()
  const [editingKey, setEditingKey] = createSignal<string | null>(null)
  const [editValue, setEditValue] = createSignal('')

  // Content can be a filter definition or just use props.filters
  const filterDefs = () => {
    if (typeof props.content === 'object' && props.content) return props.content as Record<string, any>
    return {}
  }

  const allKeys = () => {
    const fromContent = Object.keys(filterDefs())
    const fromFilters = Object.keys(props.filters || {})
    return [...new Set([...fromContent, ...fromFilters])]
  }

  const removeFilter = (key: string) => {
    const next = { ...props.filters }
    delete next[key]
    props.onFilterChange?.(next)
  }

  const setFilter = (key: string, value: string) => {
    props.onFilterChange?.({ ...props.filters, [key]: value })
    setEditingKey(null)
    setEditValue('')
  }

  const getDef = (key: string) => filterDefs()[key] || {}

  return (
    <div class="flex flex-wrap gap-1.5">
      <For each={allKeys()}>
        {(key) => {
          const def = () => getDef(key)
          const value = () => props.filters[key]
          const hasValue = () => value() !== undefined && value() !== ''

          return (
            <div class="relative">
              <Show when={hasValue()} fallback={
                <button type="button" onClick={() => { setEditingKey(key); setEditValue('') }}
                  class="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-dashed border-[color:var(--mcp-ui-border,var(--color-gray-300,#d1d5db))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-600,#4b5563))] text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))] rounded-full hover:border-[color:var(--mcp-ui-accent-border,var(--color-blue-400))] hover:text-[color:var(--mcp-ui-accent,var(--color-blue-500))] transition-colors">
                  + {def()?.label || key}
                </button>
              }>
                <span class="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-[color:var(--mcp-ui-accent-soft,var(--color-blue-100))] dark:bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-900)_30%,transparent))] text-[color:var(--mcp-ui-accent,var(--color-blue-700))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-300))] rounded-full">
                  <button type="button" onClick={() => { setEditingKey(key); setEditValue(String(value() || '')) }} class="hover:underline">
                    <span class="text-[color:var(--mcp-ui-accent,var(--color-blue-500))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-400))]">{def()?.label || key}:</span> {Array.isArray(value()) ? (value() as string[]).join(', ') : String(value())}
                  </button>
                  <Show when={props.onFilterChange}>
                    <button type="button" onClick={() => removeFilter(key)} class="ml-0.5 hover:text-[color:var(--mcp-ui-accent,var(--color-blue-900))] dark:hover:text-[color:var(--mcp-ui-accent,var(--color-blue-100))]" aria-label={formatMCPUIString(strings.removeItem, { name: key })}>&times;</button>
                  </Show>
                </span>
              </Show>

              {/* Inline editor */}
              <Show when={editingKey() === key}>
                <div class="absolute z-50 mt-1 left-0 bg-[color:var(--mcp-ui-surface,var(--color-white,#fff))] dark:bg-[color:var(--mcp-ui-surface,var(--color-gray-800,#1f2937))] border border-[color:var(--mcp-ui-border,var(--color-gray-200,#e5e7eb))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-600,#4b5563))] rounded-lg shadow-[var(--mcp-ui-shadow,var(--shadow-lg))] p-2 min-w-[200px]">
                  <Show when={def()?.options} fallback={
                    <form onSubmit={(e) => { e.preventDefault(); setFilter(key, editValue()) }} class="flex gap-1">
                      <input type="text" value={editValue()} onInput={(e) => setEditValue(e.currentTarget.value)} placeholder={def()?.placeholder || key} autofocus
                        class="flex-1 px-2 py-1 text-sm border border-[color:var(--mcp-ui-border,var(--color-gray-200,#e5e7eb))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-600,#4b5563))] rounded bg-[color:var(--mcp-ui-surface,var(--color-white,#fff))] dark:bg-[color:var(--mcp-ui-surface-muted,var(--color-gray-700,#374151))] text-[color:var(--mcp-ui-fg,var(--color-gray-900,#111827))] dark:text-[color:var(--mcp-ui-fg,var(--color-white,#fff))] focus:border-[color:var(--mcp-ui-focus,var(--color-blue-400))] outline-none" />
                      <button type="submit" class="px-2 py-1 text-xs bg-[color:var(--mcp-ui-accent,var(--color-blue-600))] text-[color:var(--mcp-ui-accent-fg,var(--color-white,#fff))] rounded hover:bg-[color:var(--mcp-ui-accent-hover,var(--color-blue-700))]">{strings.ok}</button>
                      <button type="button" onClick={() => setEditingKey(null)} class="px-2 py-1 text-xs text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] hover:text-[color:var(--mcp-ui-fg,var(--color-gray-700,#374151))]">{strings.cancel}</button>
                    </form>
                  }>
                    <div class="max-h-48 overflow-y-auto">
                      <For each={def().options as Array<{ value: string; label: string }>}>
                        {(opt) => (
                          <button type="button" onClick={() => setFilter(key, opt.value)}
                            class={`w-full text-left px-2 py-1.5 text-sm rounded hover:bg-[color:var(--mcp-ui-accent-soft,var(--color-blue-50))] dark:hover:bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-900)_20%,transparent))] ${
                              String(value()) === opt.value ? 'text-[color:var(--mcp-ui-accent,var(--color-blue-600))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-400))] bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-50)_50%,transparent))] dark:bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-900)_10%,transparent))]' : 'text-[color:var(--mcp-ui-fg,var(--color-gray-900,#111827))] dark:text-[color:var(--mcp-ui-fg,var(--color-white,#fff))]'
                            }`}>
                            {opt.label}
                            <Show when={String(value()) === opt.value}><span class="ml-1">✓</span></Show>
                          </button>
                        )}
                      </For>
                    </div>
                    <button type="button" onClick={() => setEditingKey(null)} class="mt-1 w-full px-2 py-1 text-xs text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] hover:text-[color:var(--mcp-ui-fg,var(--color-gray-700,#374151))] text-center">{strings.cancel}</button>
                  </Show>
                </div>
              </Show>
            </div>
          )
        }}
      </For>
      <Show when={allKeys().length === 0}>
        <p class="text-xs text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))] italic">{strings.scratchpadNoFilters}</p>
      </Show>
    </div>
  )
}

// ─── Embedded Form Section (#7, #8) ──────────────────────────

const EmbeddedFormSection: Component<{
  content: unknown
  sectionId: string
  onAction?: (action: string, data?: unknown) => void
  onSubmit?: (sectionId: string, values: Record<string, unknown>) => void
  debugTrace?: boolean
}> = (props) => {
  const strings = useMCPUIStrings()
  const [dynamicOptions, setDynamicOptions] = createSignal<Record<string, Array<{ label: string; value: string }>>>({})

  const config = () => {
    const c = props.content as any
    return {
      fields: c?.fields || [],
      submitLabel: c?.submitLabel || strings.submit,
      autoSubmitDelay: c?.autoSubmitDelay as number | undefined,
    }
  }

  // Initialize form data with prefill values (v4.2.0)
  const buildInitial = () => {
    const initial: Record<string, any> = {}
    for (const field of config().fields) {
      initial[field.name] = field.prefill ?? field.defaultValue ?? ''
    }
    return initial
  }

  const [formData, setFormData] = createSignal<Record<string, any>>(untrack(buildInitial))

  // Re-init when content changes (streaming updates)
  createEffect(() => deep(config().fields), fields => {
    if (fields.length > 0) {
      setFormData((prev) => {
        const next = { ...prev }
        for (const field of fields) {
          // Only apply prefill if the user hasn't changed the field yet
          if (field.prefill != null && (next[field.name] === undefined || next[field.name] === '')) {
            next[field.name] = field.prefill
          }
        }
        return next
      })
    }
  })

  // Auto-submit countdown (v4.2.0)
  const [countdown, setCountdown] = createSignal<number | null>(null)
  let countdownTimer: ReturnType<typeof setInterval> | null = null
  const [userInteracted, setUserInteracted] = createSignal(false)

  const clearCountdownTimer = () => {
    if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null }
  }

  const cancelCountdown = () => {
    clearCountdownTimer()
    setCountdown(null)
  }

  onCleanup(clearCountdownTimer)

  const hostConfig = useMCPUIConfig()
  let formElement: HTMLFormElement | undefined

  createEffect(() => ({ delay: hostConfig.allowAutoSubmit ? config().autoSubmitDelay : undefined,
    interacted: userInteracted(), fields: deep(config().fields) }), ({ delay, interacted, fields }) => {
    if (!delay || interacted) return
    const required = fields.filter((f: any) => f.required)
    if (required.length === 0 || !required.every((f: any) => f.prefill != null)) return

    let remaining = Math.ceil(delay / 1000)
    setCountdown(remaining)
    countdownTimer = setInterval(() => {
      remaining--
      if (remaining <= 0) {
        cancelCountdown()
        formElement?.requestSubmit()
      } else {
        setCountdown(remaining)
      }
    }, 1000)
    return () => { if (countdownTimer) clearInterval(countdownTimer); countdownTimer = null }
  })

  const updateField = (name: string, value: any) => {
    if (!userInteracted()) { setUserInteracted(true); cancelCountdown() }
    setFormData(prev => ({ ...prev, [name]: value }))
  }

  // depends_on reactive (#9)
  createEffect(() => ({ data: formData(), fields: deep(config().fields) }), ({ data, fields }) => {
    for (const field of fields) {
      const dep = field.depends_on || field.dependsOn
      if (!dep) continue
      const parentValue = data[dep.field]
      if (!parentValue) continue
      const url = (dep.options_endpoint || dep.apiUrl || '').replace('{value}', encodeURIComponent(parentValue))
      if (!url) continue
      const params = new URLSearchParams(dep.extraParams || dep.extra_params || {})
      fetch(`${url}${url.includes('?') ? '&' : '?'}${params}`)
        .then(r => r.json())
        .then(items => {
          const arr = Array.isArray(items) ? items : items.results || items.features || []
          const lf = dep.label_field || dep.labelField || 'label'
          const vf = dep.value_field || dep.valueField || 'value'
          setDynamicOptions(prev => ({ ...prev, [field.name]: arr.map((i: any) => ({ label: i[lf] || String(i), value: String(i[vf] || i[lf] || i) })) }))
        })
        .catch(() => {})
    }
  })

  const getField = (field: any): FormFieldParams => {
    const dynOpts = dynamicOptions()[field.name]
    return dynOpts ? { ...field, options: dynOpts } as FormFieldParams : field as FormFieldParams
  }

  // Debug trace: track submitted values
  const [submittedValues, setSubmittedValues] = createSignal<Record<string, any> | null>(null)

  const handleSubmit = (e: Event) => {
    e.preventDefault()

    // Filter out unsupported fields, keep only values with content
    const values = Object.fromEntries(
      Object.entries(formData())
        .filter(([key]) => {
          const field = config().fields.find((f: any) => f.name === key)
          return field?.fieldStatus !== 'unsupported'
        })
        .filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0))
    )

    setSubmittedValues(values)

    // DX1 Etape 7: form submit log
    console.info(`%c[MCP-UI] Form submitted%c section=${props.sectionId} fields=${Object.keys(values).join(',')}`, 'color: #8b5cf6; font-weight: bold', 'color: inherit')

    if (props.onSubmit) {
      props.onSubmit(props.sectionId, values)
    } else {
      props.onAction?.('submit_form', { sectionId: props.sectionId, values })
    }
  }

  // Proposal 3: prefill confidence summary
  const prefillSummary = () => {
    const fields = config().fields
    const total = fields.length
    const prefilled = fields.filter((f: any) => f.prefill != null).length
    return { total, prefilled }
  }

  // Proposal 4: auto-submit toast mode — compact view when ALL fields prefilled
  const [expanded, setExpanded] = createSignal(false)
  const allFieldsPrefilled = () => {
    const fields = config().fields
    return fields.length > 0 && fields.every((f: any) => f.prefill != null)
  }
  const showToast = () => allFieldsPrefilled() && !userInteracted() && !expanded() && countdown() != null

  return (
    <>
    <Show when={!showToast()} fallback={
      <div class="flex items-center gap-3 p-3 bg-[color:var(--mcp-ui-accent-soft,var(--color-blue-50))] dark:bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-900)_20%,transparent))] border border-[color:var(--mcp-ui-accent-border,var(--color-blue-200))] dark:border-[color:var(--mcp-ui-accent-border,var(--color-blue-800))] rounded-lg text-sm">
        <span class="flex-1 text-[color:var(--mcp-ui-accent,var(--color-blue-800))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-200))] font-medium">
          {config().fields.map((f: any) => f.displayHint || f.prefill).join(', ')}
        </span>
        <span class="text-[color:var(--mcp-ui-accent,var(--color-blue-600))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-300))]">{countdown()}s...</span>
        <button type="button" onClick={() => { setExpanded(true); cancelCountdown(); setUserInteracted(true) }}
          class="text-[color:var(--mcp-ui-accent,var(--color-blue-600))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-400))] underline text-xs">{strings.scratchpadEdit}</button>
        <button type="button" onClick={() => { cancelCountdown(); setUserInteracted(true) }}
          class="text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))] hover:text-[color:var(--mcp-ui-fg-muted,var(--color-gray-600,#4b5563))] dark:hover:text-[color:var(--mcp-ui-fg,var(--color-gray-300,#d1d5db))]">&times;</button>
      </div>
    }>
    <form ref={(element) => { formElement = element }} id={`scratchpad-form-${props.sectionId}`} onSubmit={handleSubmit} class="flex flex-col gap-3">
      {/* Proposal 3: prefill summary */}
      <Show when={prefillSummary().prefilled > 0}>
        <p class="text-xs text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]">
          {formatMCPUIString(
            prefillSummary().prefilled === 1 ? strings.formPrefilledOne : strings.formPrefilledMany,
            { count: prefillSummary().prefilled, total: prefillSummary().total }
          )}
        </p>
      </Show>
      <For each={config().fields}>
        {(field) => (
          <FormFieldRenderer
            field={getField(field)}
            value={formData()[field.name]}
            onChange={(val) => updateField(field.name, val)}
            formData={formData}
          />
        )}
      </For>
      <Show when={countdown() != null}>
        <div class="flex items-center gap-3 p-2 bg-[color:var(--mcp-ui-accent-soft,var(--color-blue-50))] dark:bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-900)_20%,transparent))] border border-[color:var(--mcp-ui-accent-border,var(--color-blue-200))] dark:border-[color:var(--mcp-ui-accent-border,var(--color-blue-800))] rounded-md text-sm">
          <span class="text-[color:var(--mcp-ui-accent,var(--color-blue-700))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-300))]">
            {formatMCPUIString(strings.formSubmitCountdown, {
              label: config().submitLabel,
              seconds: countdown()!,
            })}
          </span>
          <button
            type="button"
            onClick={() => { cancelCountdown(); setUserInteracted(true) }}
            class="text-[color:var(--mcp-ui-accent,var(--color-blue-600))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-400))] underline hover:text-[color:var(--mcp-ui-accent,var(--color-blue-800))] dark:hover:text-[color:var(--mcp-ui-accent,var(--color-blue-200))]"
          >
            {strings.cancel}
          </button>
        </div>
      </Show>
      <div class="flex justify-end">
        <button type="submit" class="px-4 py-2 text-sm font-medium rounded-lg text-[color:var(--mcp-ui-accent-fg,var(--color-white,#fff))] bg-[color:var(--mcp-ui-accent,var(--color-blue-600))] hover:bg-[color:var(--mcp-ui-accent-hover,var(--color-blue-700))] transition-colors">
          {config().submitLabel}
        </button>
      </div>
    </form>
    </Show>

    {/* Debug trace panel */}
    <Show when={props.debugTrace}>
      <FormDebugTrace
        fields={config().fields}
        formData={formData()}
        submittedValues={submittedValues()}
        autoSubmitDelay={config().autoSubmitDelay}
        userInteracted={userInteracted()}
        rawContent={props.content}
      />
    </Show>
    </>
  )
}

// ─── Form Debug Trace Panel ─────────────────────────────────

const FormDebugTrace: Component<{
  fields: any[]
  formData: Record<string, any>
  submittedValues: Record<string, any> | null
  autoSubmitDelay?: number
  userInteracted: boolean
  rawContent: unknown
}> = (props) => {
  const strings = useMCPUIStrings()
  const [open, setOpen] = createSignal(false)
  const [showRaw, setShowRaw] = createSignal(false)

  const prefilledCount = () => props.fields.filter((f: any) => f.prefill != null).length
  const requiredFields = () => props.fields.filter((f: any) => f.required)
  const missingRequired = () => requiredFields().filter((f: any) => f.prefill == null)

  const autoSubmitReason = () => {
    if (!props.autoSubmitDelay) return 'no autoSubmitDelay configured'
    if (missingRequired().length > 0) return `${missingRequired().length} required field(s) without prefill`
    if (props.userInteracted) return 'user interacted — cancelled'
    return 'all conditions met'
  }

  // Server-side _debug data
  const serverDebug = () => (props.rawContent as any)?._debug

  return (
    <div class="mt-2 border border-[color:var(--mcp-ui-border,var(--color-gray-200,#e5e7eb))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-700,#374151))] rounded-md text-xs font-mono">
      <button
        type="button"
        onClick={() => setOpen(!open())}
        class="w-full px-3 py-1.5 text-left text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))] hover:bg-[color:var(--mcp-ui-surface-hover,var(--color-gray-50,#f9fafb))] dark:hover:bg-[color:var(--mcp-ui-surface-hover,var(--color-gray-800,#1f2937))] flex items-center gap-1"
      >
        <span>{open() ? '\u25BE' : '\u25B8'}</span>
        Debug trace ({prefilledCount()}/{props.fields.length} prefilled)
      </button>
      <Show when={open()}>
        <div class="px-3 pb-3 space-y-2 text-[color:var(--mcp-ui-fg-muted,var(--color-gray-600,#4b5563))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))] border-t border-[color:var(--mcp-ui-border,var(--color-gray-200,#e5e7eb))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-700,#374151))] pt-2">
          <div>Fields: {props.fields.length} total, {prefilledCount()} prefilled</div>

          <For each={props.fields}>
            {(field: any) => (
              <div class="pl-2 border-l-2 border-[color:var(--mcp-ui-border,var(--color-gray-200,#e5e7eb))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-600,#4b5563))] space-y-0.5">
                <div class="text-[color:var(--mcp-ui-fg,var(--color-gray-800,#1f2937))] dark:text-[color:var(--mcp-ui-fg,var(--color-gray-200,#e5e7eb))] font-medium">{field.name}:</div>
                <Show when={field.prefill != null}>
                  <div>  prefill: {JSON.stringify(field.prefill)}</div>
                </Show>
                <Show when={!field.prefill}>
                  <div class="text-[color:var(--mcp-ui-warning,var(--color-amber-500))]">  prefill: (none)</div>
                </Show>
                <Show when={field.source}><div>  source: {field.source}</div></Show>
                <Show when={field.displayHint}><div>  displayHint: "{field.displayHint}"</div></Show>
                <Show when={field.muted}><div>  muted: true</div></Show>
                <Show when={field.prefillMode}><div>  prefillMode: {field.prefillMode}</div></Show>
                <Show when={field.valueFormat}><div>  valueFormat: /{field.valueFormat}/</div></Show>
                <Show when={props.submittedValues}>
                  {(() => {
                    const v = props.submittedValues![field.name]
                    const hasValue = v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0)
                    return (
                      <div class={hasValue ? 'text-[color:var(--mcp-ui-success,var(--color-green-600))] dark:text-[color:var(--mcp-ui-success,var(--color-green-400))]' : 'text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]'}>
                        {'\u2192'} submitted: {hasValue ? `${JSON.stringify(v)} \u2713` : '(empty)'}
                      </div>
                    )
                  })()}
                </Show>
              </div>
            )}
          </For>

          <div class="pt-1 border-t border-[color:var(--mcp-ui-border,var(--color-gray-200,#e5e7eb))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-600,#4b5563))]">
            autoSubmit: {props.autoSubmitDelay ? 'true' : 'false'}
            {props.autoSubmitDelay ? ` (${props.autoSubmitDelay}ms)` : ''}
            <div>  reason: {autoSubmitReason()}</div>
          </div>

          <Show when={serverDebug()}>
            <div class="pt-1 border-t border-[color:var(--mcp-ui-border,var(--color-gray-200,#e5e7eb))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-600,#4b5563))]">
              <div class="font-medium text-[color:var(--mcp-ui-fg,var(--color-gray-800,#1f2937))] dark:text-[color:var(--mcp-ui-fg,var(--color-gray-200,#e5e7eb))]">Server _debug:</div>
              <Show when={serverDebug()?.resolvers}>
                <For each={serverDebug().resolvers}>
                  {(r: any) => (
                    <div class="pl-2">
                      {r.field}: {r.resolver} "{r.input}" {'\u2192'} "{r.output}" ({r.ms}ms)
                    </div>
                  )}
                </For>
              </Show>
              <Show when={serverDebug()?.routing}>
                <div class="pl-2">routing: {serverDebug().routing.topic} via {serverDebug().routing.method} ({serverDebug().routing.ms}ms)</div>
              </Show>
              <Show when={serverDebug()?.missingFields}>
                <div class="pl-2 text-[color:var(--mcp-ui-warning,var(--color-amber-500))]">missing: {serverDebug().missingFields.join(', ')}</div>
              </Show>
            </div>
          </Show>

          <div class="pt-1 border-t border-[color:var(--mcp-ui-border,var(--color-gray-200,#e5e7eb))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-600,#4b5563))]">
            <button type="button" onClick={() => setShowRaw(!showRaw())} class="text-[color:var(--mcp-ui-accent,var(--color-blue-500))] hover:text-[color:var(--mcp-ui-accent,var(--color-blue-700))] underline">
              {showRaw() ? strings.scratchpadHideRaw : strings.scratchpadShowRaw}
            </button>
            <Show when={showRaw()}>
              <pre class="mt-1 p-2 bg-[color:var(--mcp-ui-surface-muted,var(--color-gray-50,#f9fafb))] dark:bg-[color:var(--mcp-ui-surface,var(--color-gray-900,#111827))] rounded max-h-48 overflow-auto text-[10px]">
                {JSON.stringify(props.rawContent, null, 2)}
              </pre>
            </Show>
          </div>
        </div>
      </Show>
    </div>
  )
}

// ─── Enriched Steps Section (#6) ─────────────────────────────

const EnrichedStepsSection: Component<{
  content: unknown
  onAction?: (action: string, data?: unknown) => void
  onFilterChange?: (filters: Record<string, string | string[]>) => void
}> = (props) => {
  const strings = useMCPUIStrings()
  const stepsData = () => {
    const c = props.content as any
    return { steps: c?.steps || [], currentStep: c?.currentStep ?? 0 }
  }

  return (
    <div class="space-y-3">
      <For each={stepsData().steps}>
        {(step: any) => (
          <div class={`rounded-lg ${step.status === 'active' ? 'bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-50)_50%,transparent))] dark:bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-900)_10%,transparent))] border border-[color:var(--mcp-ui-accent-border,var(--color-blue-200))] dark:border-[color:var(--mcp-ui-accent-border,var(--color-blue-800))] p-3 animate-pulse' : 'px-1'}`}>
            <div class={`flex items-center gap-2 text-sm font-medium ${
              step.status === 'done' ? 'text-[color:var(--mcp-ui-success,var(--color-green-600))] dark:text-[color:var(--mcp-ui-success,var(--color-green-400))]'
              : step.status === 'active' ? 'text-[color:var(--mcp-ui-accent,var(--color-blue-600))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-400))]'
              : 'text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]'
            }`}>
              <span>{step.status === 'done' ? '✅' : step.status === 'active' ? '●' : '○'}</span>
              {step.label}
              <Show when={step.description && step.status === 'active'}>
                <span class="text-xs font-normal text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]">— {step.description}</span>
              </Show>
            </div>

            {/* Embedded content for active step */}
            <Show when={step.status === 'active' && step.content}>
              <div class="mt-2 ml-6">
                <SectionRenderer
                  section={step.content}
                  filters={{}}
                  onFilterChange={props.onFilterChange}
                  onAction={props.onAction}
                />
              </div>
            </Show>
          </div>
        )}
      </For>

      {/* Next button */}
      <Show when={stepsData().steps.some((s: any) => s.status === 'active')}>
        <div class="flex justify-end">
          <button type="button" onClick={() => props.onAction?.('next_step', { step: stepsData().currentStep })}
            class="px-3 py-1.5 text-sm font-medium text-[color:var(--mcp-ui-accent,var(--color-blue-600))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-400))] hover:bg-[color:var(--mcp-ui-accent-soft,var(--color-blue-50))] dark:hover:bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-900)_20%,transparent))] rounded-lg transition-colors flex items-center gap-1">
            {strings.scratchpadNextStep} <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" /></svg>
          </button>
        </div>
      </Show>
    </div>
  )
}

// ─── Action Section ──────────────────────────────────────────

const ActionSection: Component<{
  content: unknown
  onAction?: (action: string, data?: unknown) => void
}> = (props) => {
  const strings = useMCPUIStrings()
  const data = () => {
    const c = props.content as any
    if (Array.isArray(c)) return { actions: c, title: undefined, preview: undefined, validation: undefined }
    if (c && Array.isArray(c.actions)) return { actions: c.actions, title: c.title, preview: c.preview, validation: c.validation }
    return { actions: [], title: undefined, preview: undefined, validation: undefined }
  }

  return (
    <div>
      {/* Confirm checkpoint: title + preview (v4.1.0) */}
      <Show when={data().title}>
        <p class="text-sm font-medium text-[color:var(--mcp-ui-fg,var(--color-gray-800,#1f2937))] dark:text-[color:var(--mcp-ui-fg,var(--color-gray-200,#e5e7eb))] mb-2">{data().title}</p>
      </Show>
      <Show when={data().preview}>
        {(preview) => (
          <div class="mb-2 p-2 rounded bg-[color:var(--mcp-ui-surface-muted,var(--color-gray-50,#f9fafb))] dark:bg-[color:var(--mcp-ui-surface,var(--color-gray-800,#1f2937))] border border-[color:var(--mcp-ui-border,var(--color-gray-200,#e5e7eb))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-700,#374151))] text-xs text-[color:var(--mcp-ui-fg-muted,var(--color-gray-600,#4b5563))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]">
            <Show when={preview().count != null}>
              <span class="font-medium text-[color:var(--mcp-ui-fg,var(--color-gray-800,#1f2937))] dark:text-[color:var(--mcp-ui-fg,var(--color-gray-200,#e5e7eb))]">{preview().count}</span> {strings.scratchpadItems}
            </Show>
            <Show when={preview().summary}>
              <span class="ml-1">&mdash; {preview().summary}</span>
            </Show>
          </div>
        )}
      </Show>
      <Show when={data().validation && data().validation.confidence != null}>
        <div class="mb-2 flex items-center gap-2 text-xs">
          <span class={{
            'text-[color:var(--mcp-ui-success,var(--color-green-600))] dark:text-[color:var(--mcp-ui-success,var(--color-green-400))]': data().validation.confidence >= 0.8,
            'text-[color:var(--mcp-ui-warning,var(--color-amber-600))] dark:text-[color:var(--mcp-ui-warning,var(--color-amber-400))]': data().validation.confidence >= 0.5 && data().validation.confidence < 0.8,
            'text-[color:var(--mcp-ui-danger,var(--color-red-600))] dark:text-[color:var(--mcp-ui-danger,var(--color-red-400))]': data().validation.confidence < 0.5,
          }}>
            {formatMCPUIString(strings.verifiedConfidence, {
              pct: Math.round(data().validation.confidence * 100),
            })}
          </span>
          <Show when={data().validation.hallucinated?.length > 0}>
            <span class="text-[color:var(--mcp-ui-warning,var(--color-amber-600))]">
              {formatMCPUIString(strings.verifiedUnverifiedCount, {
                count: data().validation.hallucinated.length,
              })}
            </span>
          </Show>
        </div>
      </Show>

      {/* Action buttons */}
      <div class="flex flex-wrap gap-2">
        <For each={data().actions as Array<{ label: string; value?: string; action?: string; variant?: string; icon?: string }>}>
          {(item) => (
            <button type="button" onClick={() => props.onAction?.(item.value || item.action || item.label, item)}
              class={`px-3 py-1.5 text-sm font-medium rounded-lg transition-colors ${
                item.variant === 'primary' ? 'bg-[color:var(--mcp-ui-accent,var(--color-blue-600))] text-[color:var(--mcp-ui-accent-fg,var(--color-white,#fff))] hover:bg-[color:var(--mcp-ui-accent-hover,var(--color-blue-700))]'
                : item.variant === 'danger' ? 'bg-[color:var(--mcp-ui-danger,var(--color-red-600))] text-[color:var(--mcp-ui-accent-fg,var(--color-white,#fff))] hover:bg-[color:var(--mcp-ui-danger-hover,var(--color-red-700))]'
                : item.variant === 'secondary' ? 'border border-[color:var(--mcp-ui-accent-border,var(--color-blue-300))] dark:border-[color:var(--mcp-ui-accent-border,var(--color-blue-600))] text-[color:var(--mcp-ui-accent,var(--color-blue-700))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-300))] hover:bg-[color:var(--mcp-ui-accent-soft,var(--color-blue-50))] dark:hover:bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-900)_20%,transparent))]'
                : 'border border-[color:var(--mcp-ui-border,var(--color-gray-200,#e5e7eb))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-600,#4b5563))] text-[color:var(--mcp-ui-fg,var(--color-gray-700,#374151))] dark:text-[color:var(--mcp-ui-fg,var(--color-gray-300,#d1d5db))] hover:bg-[color:var(--mcp-ui-surface-hover,var(--color-gray-100,#f3f4f6))] dark:hover:bg-[color:var(--mcp-ui-surface-hover,var(--color-gray-700,#374151))]'
              }`}>
              <Show when={item.icon}><span class="mr-1">{item.icon}</span></Show>
              {item.label}
            </button>
          )}
        </For>
      </div>
    </div>
  )
}

// ─── Understanding Section — agent comprehension ─────────────

const UnderstandingSection: Component<{ content: unknown }> = (props) => {
  const data = () => {
    const c = props.content as any
    return { detections: c?.detections || [], warnings: c?.warnings || [] }
  }

  const confidenceClass = (conf?: string) => {
    switch (conf) {
      case 'high': return 'bg-[color:var(--mcp-ui-success-soft,var(--color-green-100))] dark:bg-[color:var(--mcp-ui-success-soft,color-mix(in_oklab,var(--color-green-900)_30%,transparent))] text-[color:var(--mcp-ui-success,var(--color-green-700))] dark:text-[color:var(--mcp-ui-success,var(--color-green-400))]'
      case 'medium': return 'bg-[color:var(--mcp-ui-warning-soft,var(--color-yellow-100))] dark:bg-[color:var(--mcp-ui-warning-soft,color-mix(in_oklab,var(--color-yellow-900)_30%,transparent))] text-[color:var(--mcp-ui-warning,var(--color-yellow-700))] dark:text-[color:var(--mcp-ui-warning,var(--color-yellow-400))]'
      case 'low': return 'bg-[color:var(--mcp-ui-danger-soft,var(--color-red-100))] dark:bg-[color:var(--mcp-ui-danger-soft,color-mix(in_oklab,var(--color-red-900)_30%,transparent))] text-[color:var(--mcp-ui-danger,var(--color-red-700))] dark:text-[color:var(--mcp-ui-danger,var(--color-red-400))]'
      default: return 'bg-[color:var(--mcp-ui-surface-muted,var(--color-gray-100,#f3f4f6))] dark:bg-[color:var(--mcp-ui-surface-muted,var(--color-gray-700,#374151))] text-[color:var(--mcp-ui-fg-muted,var(--color-gray-600,#4b5563))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]'
    }
  }

  return (
    <div class="space-y-2">
      <div class="space-y-1.5">
        <For each={data().detections}>
          {(det: any) => (
            <div class="flex items-center gap-2 text-sm">
              <span class={`px-1.5 py-0.5 text-xs font-medium rounded ${confidenceClass(det.confidence)}`}>
                {det.label}
              </span>
              <span class="text-[color:var(--mcp-ui-fg,var(--color-gray-900,#111827))] dark:text-[color:var(--mcp-ui-fg,var(--color-white,#fff))]">{det.value}</span>
            </div>
          )}
        </For>
      </div>
      <Show when={data().warnings.length > 0}>
        <div class="space-y-1">
          <For each={data().warnings}>
            {(w: string) => (
              <div class="flex items-start gap-1.5 text-xs text-[color:var(--mcp-ui-warning,var(--color-amber-600))] dark:text-[color:var(--mcp-ui-warning,var(--color-amber-400))]">
                <span class="flex-shrink-0">⚠️</span>
                <span>{w}</span>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}

// ─── Feedback Section — thumbs up/down ───────────────────────

const FeedbackSection: Component<{
  content: unknown
  onAction?: (action: string, data?: unknown) => void
}> = (props) => {
  const strings = useMCPUIStrings()
  const [comment, setComment] = createSignal('')
  const [showComment, setShowComment] = createSignal(false)
  const [submitted, setSubmitted] = createSignal<string | null>(null)
  // The badge shows the chosen option's LABEL (payload or localized default),
  // never its machine value ('approve' / 'reject' / 'comment').
  const [submittedLabel, setSubmittedLabel] = createSignal('')
  const data = () => {
    const c = props.content as any
    const options = c?.options || [
      { value: c?.approve?.value || 'approve', label: c?.approve?.label || strings.yes, icon: '\uD83D\uDC4D', variant: 'primary' },
      { value: c?.reject?.value || 'reject', label: c?.reject?.label || strings.no, icon: '\uD83D\uDC4E' },
    ]
    return {
      question: c?.question || '',
      options: options as Array<{ value: string; label: string; icon?: string; variant?: string; needsComment?: boolean }>,
      allowFreeText: c?.allowFreeText ?? c?.allowComment ?? false,
      placeholder: c?.placeholder || c?.commentPlaceholder || strings.scratchpadCommentPlaceholder,
      // v4.1.0: per-step feedback
      agentId: c?.agentId as string | undefined,
      stepId: c?.stepId as string | undefined,
    }
  }

  const handleOption = (option: any) => {
    if (option.needsComment) {
      setShowComment(true)
      return
    }
    setSubmitted(option.value)
    setSubmittedLabel(option.label ?? '')
    const payload = {
      option: option.value,
      comment: comment(),
      ...(data().agentId ? { agentId: data().agentId } : {}),
      ...(data().stepId ? { stepId: data().stepId } : {}),
    }
    console.info('[MCP-UI:HITL] user responded', {
      agentId: data().agentId, stepId: data().stepId, action: option.value,
    })
    props.onAction?.('feedback', payload)
  }

  return (
    <div class="space-y-3">
      <p class="text-sm text-[color:var(--mcp-ui-fg,var(--color-gray-700,#374151))] dark:text-[color:var(--mcp-ui-fg,var(--color-gray-300,#d1d5db))]">{data().question}</p>

      {/* Already submitted — show micro-badge */}
      <Show when={submitted()}>
        <div class="flex items-center gap-2 text-xs text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]">
          <span class={{
            'text-[color:var(--mcp-ui-success,var(--color-green-600))]': submitted() === 'approve',
            'text-[color:var(--mcp-ui-danger,var(--color-red-600))]': submitted() === 'reject',
            'text-[color:var(--mcp-ui-accent,var(--color-blue-600))]': submitted() !== 'approve' && submitted() !== 'reject',
          }}>
            {submitted() === 'approve' ? '\u2705' : submitted() === 'reject' ? '\u274C' : '\uD83D\uDCAC'} {submittedLabel()}
          </span>
          <Show when={comment()}>
            <span class="italic">&mdash; {comment()}</span>
          </Show>
        </div>
      </Show>

      {/* Buttons — hidden after submit */}
      <Show when={!submitted()}>
        <div class="flex flex-wrap gap-2">
          <For each={data().options}>
            {(option) => (
              <button type="button" onClick={() => handleOption(option)}
                class={`px-3 py-1.5 text-sm font-medium rounded-lg transition-colors flex items-center gap-1 ${
                  option.variant === 'primary' ? 'bg-[color:var(--mcp-ui-accent,var(--color-blue-600))] text-[color:var(--mcp-ui-accent-fg,var(--color-white,#fff))] hover:bg-[color:var(--mcp-ui-accent-hover,var(--color-blue-700))]'
                  : option.variant === 'danger' ? 'bg-[color:var(--mcp-ui-danger,var(--color-red-600))] text-[color:var(--mcp-ui-accent-fg,var(--color-white,#fff))] hover:bg-[color:var(--mcp-ui-danger-hover,var(--color-red-700))]'
                  : 'border border-[color:var(--mcp-ui-border,var(--color-gray-200,#e5e7eb))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-600,#4b5563))] text-[color:var(--mcp-ui-fg,var(--color-gray-700,#374151))] dark:text-[color:var(--mcp-ui-fg,var(--color-gray-300,#d1d5db))] hover:bg-[color:var(--mcp-ui-surface-hover,var(--color-gray-100,#f3f4f6))] dark:hover:bg-[color:var(--mcp-ui-surface-hover,var(--color-gray-700,#374151))]'
                }`}>
                <Show when={option.icon}><span>{option.icon}</span></Show>
                {option.label}
              </button>
            )}
          </For>
        </div>
        <Show when={data().allowFreeText || showComment()}>
          <div class="flex gap-1">
            <input type="text" value={comment()} onInput={(e) => setComment(e.currentTarget.value)}
              placeholder={data().placeholder} autofocus={showComment()}
              class="flex-1 px-3 py-2 text-sm border border-[color:var(--mcp-ui-border,var(--color-gray-200,#e5e7eb))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-600,#4b5563))] rounded-lg bg-[color:var(--mcp-ui-surface,var(--color-white,#fff))] dark:bg-[color:var(--mcp-ui-surface-muted,var(--color-gray-700,#374151))] text-[color:var(--mcp-ui-fg,var(--color-gray-900,#111827))] dark:text-[color:var(--mcp-ui-fg,var(--color-white,#fff))] focus:border-[color:var(--mcp-ui-focus,var(--color-blue-400))] outline-none" />
            <button type="button" onClick={() => { setSubmitted('comment'); setSubmittedLabel(''); props.onAction?.('feedback', { option: 'comment', comment: comment(), agentId: data().agentId, stepId: data().stepId }) }}
              class="px-3 py-2 text-sm bg-[color:var(--mcp-ui-accent,var(--color-blue-600))] text-[color:var(--mcp-ui-accent-fg,var(--color-white,#fff))] rounded-lg hover:bg-[color:var(--mcp-ui-accent-hover,var(--color-blue-700))]">{strings.scratchpadSend}</button>
          </div>
        </Show>
      </Show>
    </div>
  )
}

// ─── Prompt Section — agent interpretation ───────────────────

const PromptSection: Component<{
  content: unknown
  onAction?: (action: string, data?: unknown) => void
}> = (props) => {
  const strings = useMCPUIStrings()
  const data = () => {
    const c = props.content as any
    return {
      originalQuery: c?.originalQuery || '',
      interpretation: c?.interpretation || '',
      extracted: c?.extracted || {},
      plan: c?.plan || '',
      editable: c?.editable ?? false,
    }
  }

  return (
    <div class="space-y-2">
      <Show when={data().originalQuery}>
        <p class="text-xs text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))] italic">"{data().originalQuery}"</p>
      </Show>
      <div class="space-y-1">
        <For each={Object.entries(data().extracted)}>
          {([key, value]) => (
            <div class="flex gap-2 text-sm">
              <span class="text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))] font-medium min-w-[80px]">{key}:</span>
              <span class="text-[color:var(--mcp-ui-fg,var(--color-gray-900,#111827))] dark:text-[color:var(--mcp-ui-fg,var(--color-white,#fff))]">{String(value)}</span>
            </div>
          )}
        </For>
      </div>
      <Show when={data().plan}>
        <div class="mt-2 px-3 py-2 bg-[color:var(--mcp-ui-accent-soft,var(--color-blue-50))] dark:bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-900)_10%,transparent))] rounded-lg text-sm text-[color:var(--mcp-ui-accent,var(--color-blue-700))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-300))]">
          <span class="font-medium">{strings.scratchpadPlan}</span> {data().plan}
        </div>
      </Show>
      <Show when={data().editable}>
        <button type="button" onClick={() => props.onAction?.('edit_prompt', data())}
          class="text-xs text-[color:var(--mcp-ui-accent,var(--color-blue-600))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-400))] hover:underline flex items-center gap-1">
          &#9998; {strings.scratchpadModify}
        </button>
      </Show>
    </div>
  )
}

// ─── Stepper Progress Section (multi-source) ─────────────────

const StepperProgressSection: Component<{ content: unknown }> = (props) => {
  const data = () => {
    const c = props.content as any
    return {
      steps: (c?.steps || []) as Array<{ id: string; label: string; status: string; summary?: string; duration_ms?: number }>,
      orientation: c?.orientation || 'horizontal',
    }
  }

  const statusIcon = (status: string) => {
    switch (status) {
      case 'done': return '✅'
      case 'active': return '🔄'
      case 'error': return '❌'
      default: return '⏳'
    }
  }

  const isHorizontal = () => data().orientation === 'horizontal'

  return (
    <Show when={isHorizontal()} fallback={
      <div class="space-y-2">
        <For each={data().steps}>
          {(step) => (
            <div class={`flex items-start gap-2 text-sm ${step.status === 'active' ? 'font-medium' : ''} ${step.status === 'pending' ? 'text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]' : 'text-[color:var(--mcp-ui-fg,var(--color-gray-700,#374151))] dark:text-[color:var(--mcp-ui-fg,var(--color-gray-300,#d1d5db))]'}`}>
              <span class="flex-shrink-0">{statusIcon(step.status)}</span>
              <div>
                <span>{step.label}</span>
                <Show when={step.summary}>
                  <span class="ml-1 text-xs text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]">— {step.summary}</span>
                </Show>
                <Show when={step.duration_ms}>
                  <span class="ml-1 text-xs text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]">({step.duration_ms}ms)</span>
                </Show>
              </div>
            </div>
          )}
        </For>
      </div>
    }>
      <div class="flex items-center gap-1 flex-wrap">
        <For each={data().steps}>
          {(step, i) => (
            <>
              <Show when={i() > 0}>
                <svg class="w-3 h-3 text-[color:var(--mcp-ui-fg-muted,var(--color-gray-300,#d1d5db))] dark:text-[color:var(--mcp-ui-fg-muted,var(--color-gray-600,#4b5563))] flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" /></svg>
              </Show>
              <div class={`flex items-center gap-1 px-2 py-1 rounded text-xs ${
                step.status === 'done' ? 'bg-[color:var(--mcp-ui-success-soft,var(--color-green-50))] dark:bg-[color:var(--mcp-ui-success-soft,color-mix(in_oklab,var(--color-green-900)_20%,transparent))] text-[color:var(--mcp-ui-success,var(--color-green-700))] dark:text-[color:var(--mcp-ui-success,var(--color-green-400))]'
                : step.status === 'active' ? 'bg-[color:var(--mcp-ui-accent-soft,var(--color-blue-50))] dark:bg-[color:var(--mcp-ui-accent-soft,color-mix(in_oklab,var(--color-blue-900)_20%,transparent))] text-[color:var(--mcp-ui-accent,var(--color-blue-700))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-400))] font-medium animate-pulse'
                : step.status === 'error' ? 'bg-[color:var(--mcp-ui-danger-soft,var(--color-red-50))] dark:bg-[color:var(--mcp-ui-danger-soft,color-mix(in_oklab,var(--color-red-900)_20%,transparent))] text-[color:var(--mcp-ui-danger,var(--color-red-700))] dark:text-[color:var(--mcp-ui-danger,var(--color-red-400))]'
                : 'text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]'
              }`}>
                <span>{statusIcon(step.status)}</span>
                <span>{step.label}</span>
                <Show when={step.summary}>
                  <span class="text-[10px] opacity-75">{step.summary}</span>
                </Show>
              </div>
            </>
          )}
        </For>
      </div>
    </Show>
  )
}

// ─── Error Section (F6) ──────────────────────────────────────

const ErrorSectionRenderer: Component<{
  content: unknown
  onAction?: (action: string, data?: unknown) => void
}> = (props) => {
  const strings = useMCPUIStrings()
  const [showDetails, setShowDetails] = createSignal(false)
  const data = () => {
    const c = props.content as any
    const d = { message: c?.message || strings.scratchpadError, severity: c?.severity || 'error', retryAction: c?.retryAction, retryLabel: c?.retryLabel || strings.retry, details: c?.details, timestamp: c?.timestamp }
    // DX1 Etape 8
    console.info(`%c[MCP-UI] Error section rendered%c severity=${d.severity} retry=${!!d.retryAction}`, 'color: #ef4444; font-weight: bold', 'color: inherit')
    return d
  }
  const isWarning = () => data().severity === 'warning'

  return (
    <div class={`rounded-lg px-3 py-2 text-sm ${isWarning() ? 'bg-[color:var(--mcp-ui-warning-soft,var(--color-amber-50))] dark:bg-[color:var(--mcp-ui-warning-soft,color-mix(in_oklab,var(--color-amber-900)_10%,transparent))] text-[color:var(--mcp-ui-warning,var(--color-amber-700))] dark:text-[color:var(--mcp-ui-warning,var(--color-amber-400))] border border-[color:var(--mcp-ui-warning-border,var(--color-amber-200))] dark:border-[color:var(--mcp-ui-warning-border,var(--color-amber-800))]' : 'bg-[color:var(--mcp-ui-danger-soft,var(--color-red-50))] dark:bg-[color:var(--mcp-ui-danger-soft,color-mix(in_oklab,var(--color-red-900)_10%,transparent))] text-[color:var(--mcp-ui-danger,var(--color-red-700))] dark:text-[color:var(--mcp-ui-danger,var(--color-red-400))] border border-[color:var(--mcp-ui-danger-border,var(--color-red-200))] dark:border-[color:var(--mcp-ui-danger-border,var(--color-red-800))]'}`}>
      <div class="flex items-start gap-2">
        <span class="flex-shrink-0">{isWarning() ? '⚠️' : '❌'}</span>
        <div class="flex-1">
          <p>{data().message}</p>
          <div class="flex gap-2 mt-2">
            <Show when={data().retryAction}>
              <button type="button" onClick={() => props.onAction?.(data().retryAction!)} class={`px-2 py-1 text-xs font-medium rounded ${isWarning() ? 'bg-[color:var(--mcp-ui-warning,var(--color-amber-600))] text-[color:var(--mcp-ui-accent-fg,var(--color-white,#fff))] hover:bg-[color:var(--mcp-ui-warning-hover,var(--color-amber-700))]' : 'bg-[color:var(--mcp-ui-danger,var(--color-red-600))] text-[color:var(--mcp-ui-accent-fg,var(--color-white,#fff))] hover:bg-[color:var(--mcp-ui-danger-hover,var(--color-red-700))]'} transition-colors`}>&#128260; {data().retryLabel}</button>
            </Show>
            <Show when={data().details}>
              <button type="button" onClick={() => setShowDetails(!showDetails())} class="px-2 py-1 text-xs opacity-70 hover:opacity-100">&#9654; {strings.scratchpadDetails}</button>
            </Show>
          </div>
          <Show when={showDetails() && data().details}>
            <pre class="mt-2 text-xs opacity-70 overflow-x-auto">{data().details}</pre>
          </Show>
        </div>
      </div>
    </div>
  )
}

// ─── Source Card Section (F9) ────────────────────────────────

const SourceCardSection: Component<{ content: unknown }> = (props) => {
  const strings = useMCPUIStrings()
  const data = () => {
    const c = props.content as any
    return { name: c?.name || strings.scratchpadSource, status: c?.status || 'available', capabilities: c?.capabilities || [], latency_ms: c?.latency_ms, freshness: c?.freshness, row_count: c?.row_count }
  }
  const statusIcon = () => ({ queried: '✅', available: '📦', error: '❌' } as Record<string, string>)[data().status] || '📦'

  return (
    <div class="rounded-lg border border-[color:var(--mcp-ui-border,var(--color-gray-200,#e5e7eb))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-700,#374151))] px-3 py-2">
      <div class="flex items-center justify-between mb-1.5">
        <span class="text-sm font-medium text-[color:var(--mcp-ui-fg,var(--color-gray-900,#111827))] dark:text-[color:var(--mcp-ui-fg,var(--color-white,#fff))]">{statusIcon()} {data().name}</span>
        <Show when={data().row_count !== undefined}>
          <span class="text-xs font-bold text-[color:var(--mcp-ui-accent,var(--color-blue-600))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-400))]">
            {formatMCPUIString(strings.scratchpadResultCount, {
              count: data().row_count?.toLocaleString(strings.locale) ?? '',
            })}
          </span>
        </Show>
      </div>
      <div class="flex flex-wrap gap-1.5 mb-1">
        <For each={data().capabilities}>
          {(cap: any) => (
            <span class={`text-[10px] px-1.5 py-0.5 rounded ${cap.supported ? 'bg-[color:var(--mcp-ui-success-soft,var(--color-green-100))] dark:bg-[color:var(--mcp-ui-success-soft,color-mix(in_oklab,var(--color-green-900)_30%,transparent))] text-[color:var(--mcp-ui-success,var(--color-green-700))] dark:text-[color:var(--mcp-ui-success,var(--color-green-400))]' : 'bg-[color:var(--mcp-ui-danger-soft,var(--color-red-100))] dark:bg-[color:var(--mcp-ui-danger-soft,color-mix(in_oklab,var(--color-red-900)_30%,transparent))] text-[color:var(--mcp-ui-danger,var(--color-red-600))] dark:text-[color:var(--mcp-ui-danger,var(--color-red-400))]'}`}>
              {cap.supported ? '✅' : '❌'} {cap.label}
            </span>
          )}
        </For>
      </div>
      <Show when={data().freshness || data().latency_ms}>
        <p class="text-[10px] text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]">{[data().freshness, data().latency_ms ? `${data().latency_ms}ms` : ''].filter(Boolean).join(' · ')}</p>
      </Show>
    </div>
  )
}

// ─── Diff Section (F10) ──────────────────────────────────────

const DiffSection: Component<{ content: unknown }> = (props) => {
  const data = () => {
    const c = props.content as any
    return { left: c?.left || { label: 'A', rows: [] }, right: c?.right || { label: 'B', rows: [] }, highlight: c?.highlight_columns || [] }
  }
  const allKeys = () => {
    const l = data().left.rows[0] || {}
    const r = data().right.rows[0] || {}
    return [...new Set([...Object.keys(l), ...Object.keys(r)])]
  }

  return (
    <div class="overflow-x-auto">
      <table class="min-w-full text-xs">
        <thead>
          <tr>
            <th class="px-2 py-1 text-left text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]"></th>
            <th class="px-2 py-1 text-left font-medium text-[color:var(--mcp-ui-accent,var(--color-blue-600))] dark:text-[color:var(--mcp-ui-accent,var(--color-blue-400))]">{data().left.label}</th>
            <th class="px-2 py-1 text-left font-medium text-[color:var(--mcp-ui-secondary,var(--color-purple-600))] dark:text-[color:var(--mcp-ui-secondary,var(--color-purple-400))]">{data().right.label}</th>
          </tr>
        </thead>
        <tbody>
          <For each={allKeys()}>
            {(key) => {
              const lVal = () => data().left.rows[0]?.[key]
              const rVal = () => data().right.rows[0]?.[key]
              const isDiff = () => String(lVal()) !== String(rVal()) && data().highlight.includes(key)
              return (
                <tr class={`border-t border-[color:var(--mcp-ui-border,var(--color-gray-100,#f3f4f6))] dark:border-[color:var(--mcp-ui-border,var(--color-gray-700,#374151))] ${isDiff() ? 'bg-[color:var(--mcp-ui-warning-soft,var(--color-yellow-50))] dark:bg-[color:var(--mcp-ui-warning-soft,color-mix(in_oklab,var(--color-yellow-900)_10%,transparent))]' : ''}`}>
                  <td class="px-2 py-1 font-mono text-[color:var(--mcp-ui-fg-muted,var(--color-gray-500,#6b7280))] dark:text-[color:var(--mcp-ui-fg-subtle,var(--color-gray-400,#9ca3af))]">{key}</td>
                  <td class="px-2 py-1 text-[color:var(--mcp-ui-fg,var(--color-gray-900,#111827))] dark:text-[color:var(--mcp-ui-fg,var(--color-white,#fff))]">{lVal() !== undefined ? String(lVal()) : '—'}</td>
                  <td class="px-2 py-1 text-[color:var(--mcp-ui-fg,var(--color-gray-900,#111827))] dark:text-[color:var(--mcp-ui-fg,var(--color-white,#fff))]">{rVal() !== undefined ? String(rVal()) : '—'}</td>
                </tr>
              )
            }}
          </For>
        </tbody>
      </table>
    </div>
  )
}
