/**
 * @seed-ship/mcp-ui-solid
 *
 * SolidJS components and hooks for rendering MCP-generated UI resources
 *
 * @example
 * ```tsx
 * import { UIResourceRenderer, StreamingUIRenderer } from '@seed-ship/mcp-ui-solid'
 * import { useStreamingUI } from '@seed-ship/mcp-ui-solid/hooks'
 * import type { UIComponent, UILayout } from '@seed-ship/mcp-ui-solid/types'
 *
 * // Static rendering
 * function Dashboard() {
 *   const layout = { components: [...] }
 *   return <UIResourceRenderer content={layout} />
 * }
 *
 * // Streaming rendering
 * function StreamingDashboard() {
 *   return (
 *     <StreamingUIRenderer
 *       query="Show me revenue trends"
 *       spaceIds={['space-1']}
 *       onComplete={(metadata) => console.log('Done!', metadata)}
 *     />
 *   )
 * }
 * ```
 */

// Components
export { UIResourceRenderer, StreamingUIRenderer, GenerativeUIErrorBoundary } from './components'

// Drag-Drop Components
export { DraggableGridItem } from './components/DraggableGridItem'
export { ResizeHandle } from './components/ResizeHandle'
export { EditableUIResourceRenderer } from './components/EditableUIResourceRenderer'
export { ExpandableWrapper, useExpanded } from './components/ExpandableWrapper'
export { ComponentToolbar } from './components/ComponentToolbar'
export { FeedbackInline } from './components/FeedbackInline'
export type { FeedbackInlineProps, FeedbackInlineContext } from './components/FeedbackInline'

// Presentation feedback (v6.6.0 — R3 ; separate axis from FeedbackInline)
export {
  PresentationFeedback,
  DEFAULT_PRESENTATION_FEEDBACK_LABELS,
} from './components/PresentationFeedback'
export type {
  PresentationFeedbackProps,
  PresentationFeedbackLabels,
} from './components/PresentationFeedback'
export type {
  ConnectorRenderFeedback,
  ConnectorRenderProblem,
  ConnectorPreferredLayout,
} from '@seed-ship/mcp-ui-spec'

// Chat Bus (v2.4.0 — @experimental)
export { ChatBusProvider, useChatBus } from './hooks/useChatBus'
export { ChatPrompt } from './components/ChatPrompt'
export { ElicitationForm } from './components/ElicitationForm'
export { PortalDropdownMenu } from './components/PortalDropdownMenu'
export { ScratchpadPanel } from './components/ScratchpadPanel'
export {
  dispatchScratchpad,
  useScratchpadState,
  createScratchpadStore,
  ScratchpadStoreContext,
  ScratchpadStoreProvider,
} from './stores/scratchpad-store'
export type { ScratchpadStoreHandle } from './stores/scratchpad-store'

// Server Capabilities (v5.3.0)
export {
  setServerCapabilities,
  useServerCapabilities,
  createServerCapabilitiesStore,
  ServerCapabilitiesContext,
  ServerCapabilitiesProvider,
} from './stores/server-capabilities-store'
export type {
  ServerCapabilities,
  ServerInitializeInfo,
  ServerCapabilitiesStoreHandle,
} from './stores/server-capabilities-store'

// Data Verification Components (v3.1.0)
export { VerifiedText } from './components/VerifiedText'
export { DataPreviewSection } from './components/DataPreviewSection'

// Agent AITL Components (v4.1.0)
export { AgentCard, AgentStatusBadge } from './components/AgentCard'
export { SplitStepper } from './components/SplitStepper'
export { AgentHandoff } from './components/AgentHandoff'
export { BriefingDiff } from './components/BriefingDiff'

// Autocomplete Components
export { GhostText, GhostTextInput } from './components/GhostText'
export { AutocompleteDropdown } from './components/AutocompleteDropdown'
export { AutocompleteFormField } from './components/AutocompleteFormField'

export type {
  UIResourceRendererProps,
  StreamingUIRendererProps,
  GenerativeUIErrorBoundaryProps,
} from './components'

// Validation error mode (v5.4.0)
export type { ValidationErrorMode } from './components/UIResourceRenderer'

// Citation chips in table cells (v5.7.0 — brief: BRIEF-citations-in-table-cells.md)
export { renderCellValue } from './components/UIResourceRenderer'
export type { CitationCtx } from './components/UIResourceRenderer'
export type { CitationEntry } from './types'

// Graph primitive (v6.0.0 — peer @antv/g6 ^5)
export { GraphRenderer, isG6Available, graphToMermaid, graphToJSON } from './components/GraphRenderer'
export type { GraphCameraControls, GraphCameraSnapshot } from './components/GraphRenderer'

// Runtime debug mode + perf marks (v5.4.0)
export { setDebugMode, isDebugEnabled } from './utils/logger'
export { markRenderStart, markRenderEnd, PERF_PREFIX } from './utils/perf'

// Identity stability + opt-in observability (v6.5.0 — closes BRIEF-MCPUI-2026-05-10)
export { getUiResourceStableKey } from './utils/stable-key'
export { setDuplicateMountReporter } from './utils/duplicate-mount-registry'
export type {
  DuplicateMountInfo,
  DuplicateMountReporter,
} from './utils/duplicate-mount-registry'

// Cursor-anchored zoom + drag-pan primitive (v6.22.0 — lightbox, expanded views)
export {
  createPanZoom,
  clampScale,
  contentPointAt,
  viewportPointOf,
  zoomAtAnchor,
} from './utils/pan-zoom'
export type {
  PanZoomOptions,
  PanZoomController,
  PanZoomState,
  PanZoomPoint,
  PanZoomCursor,
} from './utils/pan-zoom'

// Chrome i18n — library's own strings, EN defaults (v6.6.0 — D2/R4)
export {
  MCPUIStringsProvider,
  MCPUIStringsContext,
  useMCPUIStrings,
  DEFAULT_MCPUI_STRINGS,
  formatMCPUIString,
  resolveMCPUILocale,
} from './context/MCPUIStringsContext'
export type {
  MCPUIStrings,
  MCPUIStringsProviderProps,
} from './context/MCPUIStringsContext'

// Host rendering policy — iframe `credentialless` / COEP (v6.21.0)
export {
  MCPUIConfigProvider,
  MCPUIConfigContext,
  useMCPUIConfig,
  DEFAULT_MCPUI_CONFIG,
} from './context/MCPUIConfigContext'
export type {
  MCPUIConfig,
  MCPUIConfigInput,
  MCPUIConfigProviderProps,
} from './context/MCPUIConfigContext'

// Telemetry sink (B.5 — v5.6.0)
export {
  MCPUITelemetryProvider,
  MCPUITelemetryContext,
  useTelemetry,
} from './context/MCPUITelemetryContext'
export type { MCPUITelemetryProviderProps } from './context/MCPUITelemetryContext'
export { createTelemetryDispatcher } from './services/telemetry'
export type {
  TelemetryEvent,
  TelemetrySink,
  TelemetryOptions,
  TelemetryDispatcher,
} from './services/telemetry'

export type { DraggableGridItemProps } from './components/DraggableGridItem'
export type { ResizeHandleProps as ResizeHandleComponentProps } from './components/ResizeHandle'
export type { EditableUIResourceRendererProps } from './components/EditableUIResourceRenderer'
export type { ExpandableWrapperProps } from './components/ExpandableWrapper'
export type { ComponentToolbarProps, ToolbarAction, ToolbarIcon } from './components/ComponentToolbar'
export type { ChatPromptProps } from './components/ChatPrompt'
export type { ElicitationFormProps } from './components/ElicitationForm'
export type { PortalDropdownMenuProps } from './components/PortalDropdownMenu'
export type { ScratchpadPanelProps } from './components/ScratchpadPanel'
export type { VerifiedTextProps } from './components/VerifiedText'
export type { DataPreviewSectionProps } from './components/DataPreviewSection'
export type { AgentCardProps, AgentStatusBadgeProps } from './components/AgentCard'
export type { SplitStepperProps } from './components/SplitStepper'
export type { AgentHandoffProps } from './components/AgentHandoff'
export type { BriefingDiffProps } from './components/BriefingDiff'
export type { GhostTextProps, GhostTextInputProps } from './components/GhostText'
export type { AutocompleteDropdownProps } from './components/AutocompleteDropdown'
export type { AutocompleteFormFieldProps, AutocompleteFormFieldParams } from './components/AutocompleteFormField'

// Hooks
export {
  useStreamingUI,
  DEFAULT_STREAMING_UI_MESSAGES,
  useAction,
  useToolAction,
  useConditionalField,
  evaluateCondition,
  useModal,
  useConfirmModal,
  useFormPersistence,
  // Drag-Drop hooks
  useDragDrop,
  useResize,
  // Autocomplete hooks
  useAutocomplete,
  // Data Validator hooks (v3.1.0)
  useDataValidator,
} from './hooks'

export type {
  UseStreamingUIOptions,
  StreamingUIMessages,
  StreamingUIState,
  StreamProgress,
  StreamError,
  CompleteMetadata,
  UseActionReturn,
  UseActionOptions,
  UseToolActionReturn,
  UseConditionalFieldOptions,
  UseModalReturn,
  UseConfirmModalReturn,
  UseFormPersistenceOptions,
  UseFormPersistenceReturn,
  // Drag-Drop types
  UseDragDropOptions,
  UseDragDropReturn,
  DragProps,
  UseResizeOptions,
  UseResizeReturn,
  ResizeEdge,
  // Autocomplete types
  UseAutocompleteOptions,
  UseAutocompleteReturn,
  // Data Validator types (v3.1.0)
  UseDataValidatorOptions,
  UseDataValidatorReturn,
} from './hooks'

// Context (Phase 5.0)
export { MCPActionProvider, MCPActionContext, useMCPAction, useMCPActionSafe } from './context'
// Autocomplete Context
export {
  AutocompleteProvider,
  useAutocompleteContext,
  useAutocompleteContextSafe,
} from './context/AutocompleteContext'

export type {
  MCPActionContextValue,
  MCPActionProviderProps,
  ActionRequest,
  ActionResult,
} from './context'

export type {
  AutocompleteContextValue,
  AutocompleteProviderProps,
} from './context/AutocompleteContext'

// Plugins (Sprint Autocomplete)
// Note: DuckDB plugin is exported separately due to WASM dependencies
export {
  createGroqPlugin,
  createSupabasePlugin,
  createRestPlugin,
} from './plugins'

// DuckDB plugin is available via direct import:
// import { createDuckDBPlugin, preloadDuckDB } from '@seed-ship/mcp-ui-solid/plugins/duckdb'

// Types
export type {
  UIComponent,
  UILayout,
  GridPosition,
  ComponentType,
  RendererError,
  ChartComponentParams,
  TableComponentParams,
  MetricComponentParams,
  TextComponentParams,
  ActionComponentParams,
  GridComponentParams,
  // Form types (Sprint 1)
  FormFieldOption,
  FormFieldType,
  FormFieldParams,
  FormComponentParams,
  // Conditional field types (Sprint 2)
  ShowWhenOperator,
  ShowWhenCondition,
  // Action lifecycle types (Sprint 2)
  ActionRequestBase,
  ActionResultBase,
  ActionLifecycleCallbacks,
  // Modal types (Sprint 3)
  ModalSize,
  ModalComponentParams,
  // Action group types (Sprint 3)
  ActionGroupLayout,
  ActionGroupGap,
  ActionGroupParams,
  // Media types (Sprint 5)
  GalleryImage,
  ImageGalleryParams,
  VideoComponentParams,
  // Code & Maps types (Sprint 6 + v3.1.0)
  CodeComponentParams,
  LatLngPoint,
  MapMarker,
  MapComponentParams,
  MapPopupConfig,
  MapGeoJSONStyle,
  MapLayer,
  MapPMTilesConfig,
  // Validation options (v2.0.0)
  IframePolicy,
  ValidationOptions,
  // Drag-Drop types (Sprint Drag-Drop)
  ResizeConstraints,
  DragDropConfig,
  DragEventData,
  DraggableGridItemProps as DraggableGridItemPropsType,
  // Autocomplete types (Sprint Autocomplete)
  AutocompleteResultType,
  AutocompleteOption,
  AutocompleteResult,
  AutocompleteContext,
  AutocompletePlugin,
  GroqPluginConfig,
  SupabasePluginConfig,
  DuckDBPluginConfig,
  RestPluginConfig,
  FieldAutocompleteConfig,
  AutocompleteProviderConfig,
} from './types'

// Services
export {
  validateComponent,
  validateLayout,
  validateIframeDomain,
  getIframeSandbox,
  // v6.21.0 — the trusted-host test behind `getIframeSandbox` and the
  // `credentialless` iframe attribute.
  isTrustedIframeDomain,
  DEFAULT_RESOURCE_LIMITS,
  DEFAULT_IFRAME_DOMAINS,
  TRUSTED_IFRAME_DOMAINS,
  ComponentRegistry,
  createEventEmitter,
  createCommandHandler,
  createChatBus,
  mergeScratchpadSections,
  validateAgainstSource,
} from './services'

// i18n of the pure helpers (v6.20.0) — English baselines a host spreads and
// overrides when it renders in another language. The helpers themselves take
// the table as a trailing optional parameter, so nothing else changes.
export {
  validateFieldValue,
  validateFormData,
  DEFAULT_VALIDATION_MESSAGES,
} from './services/validation'
export type { FormValidationMessages } from './services/validation'
export {
  graphToDegradedTable,
  mapToDegradedTable,
  chartToDegradedTable,
  DEGRADED_PROJECTION_LABELS,
} from './utils/degraded-projections'
export type { DegradedProjectionLabels } from './utils/degraded-projections'
export { MCPUIMathProvider } from './context/MCPUIMathContext'
export type { MathRenderer, MathRenderOptions, MCPUIMathProviderProps } from './context/MCPUIMathContext'

export { chartToDataTable, CHART_DATA_TABLE_LABELS } from './components/chart-data-table'
export type { ChartDataTableLabels } from './components/chart-data-table'

// Clarification → Prompt helper (v4.3.9)
export { clarificationToPromptConfig } from './services/chat-bus'

// Elicitation → Prompt helper (v5.2.0)
export { elicitationToPromptConfig } from './services/chat-bus'

// Chat prompt controller (v5.2.0)
export {
  createChatPromptController,
  PromptReplacedError,
} from './services/chat-prompt-controller'
export type { ChatPromptController } from './services/chat-prompt-controller'

// Testing utilities (v4.3.9)
export { createMockChatBus } from './testing'
export type { MockChatBusOptions } from './testing'

// Chat Bus Types (v2.4.0 — @experimental)
export type {
  ChatEventBase,
  ChatEvents,
  ChatCommands,
  ChatBus,
  ChatEventEmitter,
  ChatCommandHandler,
  EventSubscribeOptions,
  ChatPromptConfig,
  ChatPromptResponse,
  ChoicePromptConfig,
  ChoiceOption,
  ConfirmPromptConfig,
  FormPromptConfig,
  SuggestionItem,
  AgentContext,
  BriefingEvent,
  BriefingSection,
  ScratchpadState,
  ScratchpadSection,
  ScratchpadEvent,
  StreamDoneMetadata,
  ChatError,
  Citation,
  ToolCallEvent,
  ClarificationEvent,
  ElicitationEvent,
  ElicitationRequestedSchema,
  ElicitationPropertySchema,
  // Data Validation types (v3.1.0)
  DataValidation,
  LLMNumber,
  HallucinatedNumber,
  DataValidationOptions,
  VerifiedTextContent,
  DataPreviewColumn,
  DataPreviewContent,
  MapSectionContent,
  // Agent AITL types (v4.1.0)
  AgentCardContent,
  SplitStepperContent,
  AgentHandoffContent,
  BriefingDiffContent,
} from './types/chat-bus'
