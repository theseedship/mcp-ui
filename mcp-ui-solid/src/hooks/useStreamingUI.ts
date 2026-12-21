/**
 * useStreamingUI Hook - Phase 2
 *
 * Client-side hook for consuming the streaming generative UI endpoint.
 * Handles SSE connection, component buffering, reordering, and error handling.
 *
 * Features:
 * - SSE connection with automatic reconnection
 * - Component buffering and reordering by sequenceId
 * - Progress tracking and loading states
 * - Error handling with recovery attempts
 * - Cleanup on unmount
 *
 * Usage:
 * ```tsx
 * const { components, isLoading, error, progress } = useStreamingUI({
 *   query: 'Show me revenue trends',
 *   spaceIds: ['uuid1', 'uuid2'],
 *   onComplete: (metadata) => console.log('Done!', metadata),
 * })
 * ```
 */

import { createSignal, onCleanup, onSettled, flush, untrack } from 'solid-js'
import type { UIComponent } from '../types'
import { createLogger } from '../utils/logger'
import { formatMCPUIString } from '../utils/format-string'

const logger = createLogger('useStreamingUI')

// SSR detection without importing solid-js/web (which might cause bundler issues)
const isServer = typeof window === 'undefined'

// ============================================================================
// Types
// ============================================================================

/**
 * Every string `useStreamingUI` puts into `progress().message` and
 * `error()` — both are rendered by `<StreamingUIRenderer>`.
 *
 * @since v6.20.0 — `StreamingUIRenderer` feeds these from `MCPUIStrings`
 * (`stream*` keys); a host calling the hook directly passes `messages`.
 */
export interface StreamingUIMessages {
  /** Initial progress message. */
  initializing: string
  /** Progress message while the request is sent. */
  connecting: string
  /** Progress message on `component-start`. Template — `{type}`. */
  loadingComponent: string
  /** Progress message on `complete`. */
  dashboardLoaded: string
  /** Progress message after an error. Template — `{message}`. */
  errorProgress: string
  /** `StreamError.error` when the fetch / read fails. */
  connectionFailed: string
  /** `StreamError.message` when the server answers non-OK without a message. */
  requestFailed: string
  /** `StreamError.message` when the response has no body. */
  emptyResponse: string
  /** `StreamError.message` when streaming starts during SSR. */
  serverSide: string
  /** `StreamError.message` when the failure carries no message. */
  unknownError: string
}

/** English defaults of {@link StreamingUIMessages}. */
export const DEFAULT_STREAMING_UI_MESSAGES: StreamingUIMessages = {
  initializing: 'Initializing...',
  connecting: 'Connecting to server...',
  loadingComponent: 'Loading {type} component...',
  dashboardLoaded: 'Dashboard loaded',
  errorProgress: 'Error: {message}',
  connectionFailed: 'Stream connection failed',
  requestFailed: 'Stream request failed',
  emptyResponse: 'Response body is null',
  serverSide: 'Streaming UI cannot start on server-side',
  unknownError: 'Unknown error',
}

export interface UseStreamingUIOptions {
  query: string
  spaceIds?: string[]
  sessionId?: string
  options?: {
    useCache?: boolean
    useLLM?: boolean
    maxComponents?: number
    preferredComponents?: Array<'chart' | 'table' | 'metric' | 'text'>
  }
  onComplete?: (metadata: CompleteMetadata) => void
  onError?: (error: StreamError) => void
  onComponentReceived?: (component: UIComponent) => void
  /**
   * Localized progress / error messages (v6.20.0). Each key is read when
   * the message is produced, so an object with getters stays reactive.
   * Omitted keys fall back to {@link DEFAULT_STREAMING_UI_MESSAGES}.
   */
  messages?: Partial<StreamingUIMessages>
}

export interface StreamingUIState {
  components: UIComponent[]
  isLoading: boolean
  isStreaming: boolean
  error: StreamError | null
  progress: StreamProgress
  metadata: CompleteMetadata | null
}

export interface StreamProgress {
  receivedCount: number
  totalCount: number | null
  message: string
  timestamp: string
}

export interface CompleteMetadata {
  layoutId: string
  componentsCount: number
  executionTimeMs: number
  /** Alias for executionTimeMs (for compatibility with FooterRenderer) */
  executionTime?: number
  firstTokenMs: number
  provider: 'groq' | 'mock'
  model: string
  tokensUsed?: number
  costUSD?: number
  cached: boolean
}

export interface StreamError {
  error: string
  message: string
  componentId?: string
  recoverable: boolean
}

interface ComponentBuffer {
  [sequenceId: number]: {
    component: UIComponent
    position: { colStart: number; colSpan: number; rowStart?: number; rowSpan?: number }
  }
}

// ============================================================================
// SSE Event Types (must match server)
// ============================================================================

type SSEEventType = 'status' | 'component-start' | 'component' | 'complete' | 'error'

interface StatusEvent {
  message: string
  timestamp: string
  totalComponents?: number
}

interface ComponentStartEvent {
  componentId: string
  type: 'chart' | 'table' | 'metric' | 'text'
  sequenceId: number
  position: { colStart: number; colSpan: number }
}

interface ComponentEvent {
  componentId: string
  sequenceId: number
  component: UIComponent
  position: { colStart: number; colSpan: number; rowStart?: number; rowSpan?: number }
}

// ============================================================================
// Hook Implementation
// ============================================================================

export function useStreamingUI(options: UseStreamingUIOptions) {
  const msg = (key: keyof StreamingUIMessages): string =>
    options.messages?.[key] ?? DEFAULT_STREAMING_UI_MESSAGES[key]

  // State
  const [components, setComponents] = createSignal<UIComponent[]>([])
  const [isLoading, setIsLoading] = createSignal(false)
  const [isStreaming, setIsStreaming] = createSignal(false)
  const [error, setError] = createSignal<StreamError | null>(isServer ? {
    error: 'ssr', message: untrack(() => msg('serverSide')), recoverable: false,
  } : null)
  const [progress, setProgress] = createSignal<StreamProgress>({
    receivedCount: 0,
    totalCount: null,
    message: untrack(() => msg('initializing')),
    timestamp: new Date().toISOString(),
  })
  const [metadata, setMetadata] = createSignal<CompleteMetadata | null>(null)

  // Component buffer for reordering
  let componentBuffer: ComponentBuffer = {}
  let nextSequenceId = 0
  let requestController: AbortController | null = null
  let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let generation = 0
  let disposed = false
  let reconnectAttempts = 0
  const maxReconnectAttempts = 3

  const cancelConnection = () => {
    generation++
    requestController?.abort()
    requestController = null
    const reader = activeReader
    activeReader = null
    if (reader) void reader.cancel().catch(() => { /* An aborted reader may already be closed. */ })
    if (reconnectTimer !== null) clearTimeout(reconnectTimer)
    reconnectTimer = null
  }

  /**
   * Flush components from buffer in sequence order
   */
  const flushBuffer = () => {
    const flushed: UIComponent[] = []

    while (componentBuffer[nextSequenceId]) {
      const { component } = componentBuffer[nextSequenceId]
      flushed.push(component)
      delete componentBuffer[nextSequenceId]
      nextSequenceId++
    }

    if (flushed.length > 0) {
      setComponents((prev) => [...prev, ...flushed])

      setProgress((prev) => ({
        ...prev,
        receivedCount: prev.receivedCount + flushed.length,
      }))

      logger.debug('Flushed components from buffer', {
        count: flushed.length,
        nextSequenceId,
      })
    }
  }

  /**
   * Handle SSE status event
   */
  const handleStatusEvent = (data: StatusEvent) => {
    logger.debug('Status event received', data as unknown as Record<string, unknown>)

    setProgress((previous) => ({
      receivedCount: previous.receivedCount,
      totalCount: data.totalComponents ?? previous.totalCount,
      message: data.message,
      timestamp: data.timestamp,
    }))
  }

  /**
   * Handle SSE component-start event
   */
  const handleComponentStartEvent = (data: ComponentStartEvent) => {
    logger.debug('Component-start event received', data as unknown as Record<string, unknown>)

    setProgress((prev) => ({
      ...prev,
      message: formatMCPUIString(msg('loadingComponent'), { type: data.type }),
      timestamp: new Date().toISOString(),
    }))
  }

  /**
   * Handle SSE component event
   */
  const handleComponentEvent = (data: ComponentEvent) => {
    logger.debug('Component event received', {
      componentId: data.componentId,
      sequenceId: data.sequenceId,
    })

    // Add to buffer
    componentBuffer[data.sequenceId] = {
      component: data.component,
      position: data.position,
    }

    // Flush buffer in sequence
    flushBuffer()

    // Notify callback
    if (options.onComponentReceived) {
      flush() // Public callbacks may synchronously inspect the hook's state.
      options.onComponentReceived(data.component)
    }
  }

  /**
   * Handle SSE complete event
   */
  const handleCompleteEvent = (data: CompleteMetadata) => {
    logger.info('Stream completed', data as unknown as Record<string, unknown>)

    setIsStreaming(false)
    setIsLoading(false)
    // Normalize executionTimeMs to executionTime for compatibility with FooterRenderer
    setMetadata({
      ...data,
      executionTime: data.executionTimeMs || data.executionTime,
    })

    // Flush any remaining buffered components
    flushBuffer()

    setProgress((prev) => ({
      ...prev,
      message: msg('dashboardLoaded'),
      timestamp: new Date().toISOString(),
    }))

    // Notify callback
    if (options.onComplete) {
      flush()
      options.onComplete(data)
    }
  }

  /**
   * Handle SSE error event
   */
  const handleErrorEvent = (data: StreamError) => {
    const errorGeneration = generation
    logger.error('Stream error received', data as unknown as Record<string, unknown>)

    setError(data)
    setIsStreaming(false)
    setIsLoading(false)

    setProgress((prev) => ({
      ...prev,
      message: formatMCPUIString(msg('errorProgress'), { message: data.message }),
      timestamp: new Date().toISOString(),
    }))

    // Notify callback
    if (options.onError) {
      flush()
      options.onError(data)
    }

    // Try to reconnect if recoverable
    if (!disposed && generation === errorGeneration && data.recoverable && reconnectAttempts < maxReconnectAttempts) {
      reconnectAttempts++
      logger.warn('Attempting to reconnect', { attempt: reconnectAttempts })
      if (reconnectTimer !== null) clearTimeout(reconnectTimer)
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null
        if (!disposed && generation === errorGeneration) startStreaming()
      }, 1000 * reconnectAttempts)
    }
  }

  /**
   * Parse SSE event
   */
  // An SSE chunk can contain several events. Commit each event's public state
  // before its callbacks inspect it or the next event is handled.
  const parseSSEEvent = (event: MessageEvent, eventType: SSEEventType) => flush(() => {
    try {
      const data = JSON.parse(event.data)

      switch (eventType) {
        case 'status':
          handleStatusEvent(data as StatusEvent)
          break
        case 'component-start':
          handleComponentStartEvent(data as ComponentStartEvent)
          break
        case 'component':
          handleComponentEvent(data as ComponentEvent)
          break
        case 'complete':
          handleCompleteEvent(data as CompleteMetadata)
          break
        case 'error':
          handleErrorEvent(data as StreamError)
          break
        default:
          logger.warn('Unknown SSE event type', { eventType })
      }
    } catch (error) {
      logger.error('Failed to parse SSE event', {
        error: error instanceof Error ? error.message : String(error),
        eventType,
      })
    }
  })

  /**
   * Start SSE streaming
   */
  const startStreaming = () => {
    if (disposed) return
    cancelConnection()
    // SSR Guard: Prevent execution on server-side (Node.js environment)
    // fetch() and ReadableStream APIs are only available in browsers
    if (isServer) {
      logger.warn('startStreaming called on server-side - skipping')
      setError({
        error: 'ssr',
        message: msg('serverSide'),
        recoverable: false,
      })
      setIsLoading(false)
      return
    }

    // Reset state
    const currentGeneration = generation
    const controller = new AbortController()
    requestController = controller
    setComponents([])
    setError(null)
    setIsLoading(true)
    setIsStreaming(true)
    componentBuffer = {}
    nextSequenceId = 0

    setProgress({
      receivedCount: 0,
      totalCount: null,
      message: msg('connecting'),
      timestamp: new Date().toISOString(),
    })

    logger.info('Starting SSE stream', {
      query: options.query,
      spaceIds: options.spaceIds,
    })

    // Build request body
    const requestBody = {
      query: options.query,
      spaceIds: options.spaceIds,
      sessionId: options.sessionId,
      options: options.options,
    }

    // EventSource doesn't support POST; use fetch + ReadableStream instead.
    fetch('/api/mcp/generative-ui-stream', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    })
      .then(async (response) => {
        if (disposed || generation !== currentGeneration || controller.signal.aborted) return
        if (!response.ok) {
          const errorData = await response.json()
          throw new Error(errorData.message || msg('requestFailed'))
        }

        if (!response.body) {
          throw new Error(msg('emptyResponse'))
        }

        const reader = response.body.getReader()
        activeReader = reader
        const decoder = new TextDecoder()

        let buffer = ''

        // Read stream
        const readChunk = async (): Promise<void> => {
          const { done, value } = await reader.read()
          if (disposed || generation !== currentGeneration || controller.signal.aborted) return

          if (done) {
            if (activeReader === reader) activeReader = null
            logger.info('Stream ended')
            return
          }

          buffer += decoder.decode(value, { stream: true })

          // Process SSE messages
          const lines = buffer.split('\n')
          buffer = lines.pop() || '' // Keep incomplete line in buffer

          let currentEvent: SSEEventType | null = null

          for (const line of lines) {
            if (disposed || generation !== currentGeneration || controller.signal.aborted) return
            if (line.startsWith('event: ')) {
              currentEvent = line.slice(7) as SSEEventType
            } else if (line.startsWith('data: ') && currentEvent) {
              const data = line.slice(6)
              parseSSEEvent({ data } as MessageEvent, currentEvent)
              currentEvent = null
            }
          }

          // Continue reading
          return readChunk()
        }

        await readChunk()
      })
      .catch((err) => {
        // Cancellation and superseded streams never emit errors or reconnect.
        if (disposed || generation !== currentGeneration || controller.signal.aborted) return
        logger.error('Stream fetch failed', {
          error: err instanceof Error ? err.message : String(err),
        })

        handleErrorEvent({
          error: msg('connectionFailed'),
          message: err instanceof Error ? err.message : msg('unknownError'),
          recoverable: true,
        })
      })
  }

  /**
   * Stop streaming
   */
  const stopStreaming = () => {
    cancelConnection()

    setIsStreaming(false)
    setIsLoading(false)

    logger.info('Streaming stopped')
  }

  /**
   * Cleanup on unmount
   */
  onCleanup(() => {
    disposed = true
    cancelConnection()
  })

  // Auto-start streaming
  onSettled(startStreaming)

  // Return state accessors and controls
  return {
    components,
    isLoading,
    isStreaming,
    error,
    progress,
    metadata,
    startStreaming,
    stopStreaming,
  }
}
