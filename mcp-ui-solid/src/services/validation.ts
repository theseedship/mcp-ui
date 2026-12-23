/**
 * Component Validation Service
 * Phase 0: Resource Limits & Schema Validation
 *
 * Validates LLM-generated components against:
 * - JSON schema
 * - Resource limits (data points, payload size, grid bounds)
 * - Security constraints (domain whitelist, XSS prevention)
 */

import type { ZodIssue, ZodSchema } from 'zod';
import {
  MetricComponentParamsSchema,
  TextComponentParamsSchema,
  IframeComponentParamsSchema,
  ImageComponentParamsSchema,
  LinkComponentParamsSchema,
  CarouselComponentParamsSchema,
  ArtifactComponentParamsSchema,
  ActionParamsSchema,
  VideoComponentParamsSchema,
  ImageGalleryParamsSchema,
  ActionGroupParamsSchema,
  CodeComponentParamsSchema,
  // v5.6.0 — added after spec@5.0.2 relaxations (deposium audit §M)
  MapComponentParamsSchema,
  FormComponentParamsSchema,
  // v6.0.0 — graph primitive (peer @antv/g6 ^5)
  GraphComponentParamsSchema,
  // Single source of truth for the component-type enum (kills spec↔solid drift).
  ComponentTypeSchema,
} from '@seed-ship/mcp-ui-spec';
import type {
  UIComponent,
  UILayout,
  ValidationResult,
  ResourceLimits,
  ChartComponentParams,
  TableComponentParams,
  FormFieldParams,
  IframePolicy,
  ValidationOptions,
  ComponentType,
} from '../types';
// Runtime-free template helper: `src/validation.ts` (the SSR-safe subpath)
// re-exports this module, so it must stay free of any solid-js import.
import { formatMCPUIString } from '../utils/format-string';
// Runtime-free as well (v6.24.0): the missing-value rules shared with the renderers.
import { PART_TO_WHOLE_CHART_TYPES } from '../utils/missing-value';
import { gridInteger } from '../utils/grid-style';

/**
 * All known ComponentType values — used to distinguish known-but-unvalidated
 * types (pass through) from truly unknown strings (reject).
 *
 * Derived directly from the spec's `ComponentTypeSchema` (the single source of
 * truth) rather than hand-maintained, so a new enum member in the spec can
 * never silently drift out of solid's known-types set again. This is what
 * restored `composite`: it is in the spec enum but had been dropped from the
 * former hand-written list, contradicting the pass-through docstrings below.
 */
const KNOWN_COMPONENT_TYPES: Set<string> = new Set<string>(ComponentTypeSchema.options);

/**
 * Spec-driven validation dispatch table (B.1 — v5.5.0, expanded in v5.6.0).
 *
 * For each ComponentType where we delegate shape validation to a Zod schema
 * from `@seed-ship/mcp-ui-spec`, this table maps:
 *   - the schema to safeParse against
 *   - the legacy error code to emit when shape parsing fails (preserves the
 *     pre-v5.5.0 `errors[].code` API contract — see MCP-UI-AUDIT-2026-04-26.md
 *     §I.3.a + §J.1)
 *
 * **v5.6.0** : `map` and `form` joined the dispatch after spec@5.0.2 relaxed
 * their schemas (LatLngPoint union for map.center, regex relax for
 * field.name) per deposium audit §L answers. As of v6.x this table
 * spec-validates 15 of the 21 component types; the remainder use imperative
 * validators (`chart`/`table`) or are pass-through (`grid`/`footer`/`composite`/`modal`).
 *
 * Types deliberately omitted (kept on the imperative path):
 *   - `chart`, `table` — have rich imperative validators with their own
 *     codes (MISSING_DATA, DATA_LENGTH_MISMATCH, RESOURCE_LIMIT_EXCEEDED, …)
 *   - `modal`          — all params are optional; nothing to enforce.
 *   - `grid`, `footer`, `composite` — pass-through, validated elsewhere.
 */
const SPEC_VALIDATORS: Partial<Record<ComponentType, { schema: ZodSchema; legacyCode: string }>> = {
  metric: { schema: MetricComponentParamsSchema, legacyCode: 'INVALID_METRIC' },
  text: { schema: TextComponentParamsSchema, legacyCode: 'INVALID_TEXT' },
  iframe: { schema: IframeComponentParamsSchema, legacyCode: 'INVALID_IFRAME' },
  image: { schema: ImageComponentParamsSchema, legacyCode: 'INVALID_IMAGE' },
  link: { schema: LinkComponentParamsSchema, legacyCode: 'INVALID_LINK' },
  action: { schema: ActionParamsSchema, legacyCode: 'INVALID_ACTION' },
  video: { schema: VideoComponentParamsSchema, legacyCode: 'INVALID_VIDEO' },
  carousel: { schema: CarouselComponentParamsSchema, legacyCode: 'EMPTY_CAROUSEL' },
  'image-gallery': { schema: ImageGalleryParamsSchema, legacyCode: 'EMPTY_GALLERY' },
  'action-group': { schema: ActionGroupParamsSchema, legacyCode: 'EMPTY_ACTION_GROUP' },
  code: { schema: CodeComponentParamsSchema, legacyCode: 'INVALID_CODE' },
  artifact: { schema: ArtifactComponentParamsSchema, legacyCode: 'INVALID_ARTIFACT' },
  // v5.6.0 additions
  form: { schema: FormComponentParamsSchema, legacyCode: 'EMPTY_FORM' },
  map: { schema: MapComponentParamsSchema, legacyCode: 'INVALID_MAP' },
  // v6.0.0 — graph primitive (no chained post-check : Zod's
  // `nodes.min(1)` covers the only structural invariant ; edge
  // source/target ids reference nodes by convention, not enforced here
  // because LLM payloads sometimes ship edges to nodes added later.
  // Unresolved refs are gracefully ignored by G6 v5.)
  graph: { schema: GraphComponentParamsSchema, legacyCode: 'INVALID_GRAPH' },
};

/**
 * Map a Zod issue list to the legacy `ValidationError[]` shape.
 *
 * Preserves the pre-v5.5.0 contract: `path` always begins with `params`,
 * `code` is the per-type legacy code (so consumers that filtered by
 * `errors[].code === 'EMPTY_CAROUSEL'` keep working), `message` is Zod's
 * native human-readable message.
 */
function mapZodIssuesToErrors(
  issues: readonly ZodIssue[],
  legacyCode: string
): NonNullable<ValidationResult['errors']> {
  return issues.map((issue) => ({
    path: issue.path.length > 0 ? `params.${issue.path.join('.')}` : 'params',
    message: issue.message,
    code: legacyCode,
  }));
}

/**
 * Default resource limits (configurable via env)
 */
export const DEFAULT_RESOURCE_LIMITS: ResourceLimits = {
  maxDataPoints: 1000,
  maxTableRows: 100,
  // v6.8.0 — raised 50KB → 512KB. The single payload-size guard is shared by
  // every component type ; 50KB rejected otherwise-valid `map` components
  // carrying a realistic `params.geojson` FeatureCollection (a dense
  // multi-feature map — e.g. a département-wide choropleth — runs 300-500KB
  // even after reasonable geometry simplification). 512KB leaves real
  // headroom for that while still rejecting runaway payloads ; genuinely
  // large datasets belong in vector tiles (PMTiles), not inline GeoJSON.
  // The guard itself (`validatePayloadSize`) is unchanged — only the
  // default ceiling moved.
  maxPayloadSize: 512 * 1024, // 512KB
  renderTimeout: 5000, // 5 seconds
};

/**
 * Default allowed iframe domains (whitelist)
 * Must match CSP frame-src directive
 * Updated Sprint 7: Added code, design, docs, and map providers
 *
 * This list is exported for transparency and can be extended via ValidationOptions
 */
export const DEFAULT_IFRAME_DOMAINS = [
  // Charts
  'quickchart.io',
  'www.quickchart.io',

  // Deposium
  'deposium.com',
  'deposium.vip',
  'deposium.ai',

  // Development
  'localhost',

  // Video providers (Sprint 5)
  'youtube.com',
  'www.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
  'youtu.be',
  'vimeo.com',
  'player.vimeo.com',

  // Code playgrounds (Sprint 7)
  'codepen.io',
  'codesandbox.io',
  'stackblitz.com',
  'jsfiddle.net',

  // Design tools (Sprint 7)
  'figma.com',
  'www.figma.com',
  'miro.com',

  // Google services (Sprint 7)
  'docs.google.com',
  'drive.google.com',
  'sheets.google.com',
  'slides.google.com',
  'maps.google.com',
  'www.google.com',
  'datastudio.google.com',
  'lookerstudio.google.com',

  // Productivity (Sprint 7)
  'airtable.com',
  'notion.so',
  'www.notion.so',

  // Maps (Sprint 7)
  'openstreetmap.org',
  'www.openstreetmap.org',

  // Analytics/Dashboards (Sprint 7)
  'public.tableau.com',
  'app.powerbi.com',
  'observablehq.com',

  // Diagrams & Whiteboards (v2.0.0)
  'mermaid.live',
  'excalidraw.com',
  'lucidchart.com',
  'lucid.app',

  // Video - Business (v2.0.0)
  'loom.com',
  'www.loom.com',
  'cloudflarestream.com',
  'streamable.com',

  // Code repositories (v2.0.0)
  'github.com',
  'gist.github.com',
  'gitlab.com',
  'replit.com',
  'glitch.com',

  // Business tools (v2.0.0)
  'calendly.com',
  'typeform.com',
  'cal.com',

  // Design (v2.0.0)
  'canva.com',

  // Deploy previews (v2.0.0)
  'vercel.app',
  'netlify.app',

  // E-commerce (v2.0.0)
  'amazon.com',
  'amazon.fr',
  'amazon.de',
  'amazon.co.uk',
  'amazon.es',
  'amazon.it',
  'amazon.ca',
  'amazon.co.jp',
  'images-amazon.com',
  'media-amazon.com',
  'ws-na.amazon-adsystem.com',

  // MCP Connectors — embed-capable services (v2.2.7)
  'gamma.app',
  'www.gamma.app',
  'app.hubspot.com',
  'share.hubspot.com',
  'www.data.gouv.fr',
  'data.gouv.fr',
  'clinicaltrials.gov',
  'www.clinicaltrials.gov',
  'linear.app',
  'www.linear.app',

  // Payment platforms (v2.2.12)
  'polar.sh',
  'www.polar.sh',
  'checkout.stripe.com',
  'js.stripe.com',
  'billing.stripe.com',
  'buy.stripe.com',
  'connect.stripe.com',
  'invoice.stripe.com',
];

/**
 * Trusted iframe domains that require allow-same-origin to function.
 * These domains need access to their own cookies/storage for auth.
 * All other whitelisted domains get a restrictive sandbox without allow-same-origin.
 */
export const TRUSTED_IFRAME_DOMAINS = [
  // Deposium (own domains)
  'deposium.com',
  'deposium.vip',
  'deposium.ai',
  'localhost',

  // Google services (need auth cookies)
  'docs.google.com',
  'drive.google.com',
  'sheets.google.com',
  'slides.google.com',
  'maps.google.com',
  'datastudio.google.com',
  'lookerstudio.google.com',

  // Productivity (need auth)
  'notion.so',
  'www.notion.so',
  'airtable.com',
  'figma.com',
  'www.figma.com',
  'miro.com',

  // Payment (need auth + cookies for checkout)
  'polar.sh',
  'www.polar.sh',
  'checkout.stripe.com',
  'js.stripe.com',
  'billing.stripe.com',
  'buy.stripe.com',
  'connect.stripe.com',
  'invoice.stripe.com',

  // Business tools (need auth)
  'app.hubspot.com',
  'share.hubspot.com',
  'app.powerbi.com',
  'linear.app',
  'www.linear.app',
  'calendly.com',
  'typeform.com',
  'cal.com',
  'canva.com',
];

/**
 * Validate grid position bounds (1-12 columns)
 */
export function validateGridPosition(position: UIComponent['position']): ValidationResult {
  const errors: ValidationResult['errors'] = [];

  // ✅ PHASE 3 FIX: Defensive check for undefined position
  if (!position) {
    return {
      valid: false,
      errors: [
        {
          path: 'position',
          message: 'Position is required',
          code: 'MISSING_POSITION',
        },
      ],
    };
  }

  // An absent coordinate is auto-placed by the renderer; one that is present
  // has to be a grid integer. Comparisons alone let any non-numeric string
  // through, because they are all false on NaN.
  const isMalformed = (value: unknown) => value !== undefined && gridInteger(value) === undefined;

  if (isMalformed(position.colStart) || position.colStart > 12) {
    errors.push({
      path: 'position.colStart',
      message: 'Column start must be between 1 and 12',
      code: 'INVALID_GRID_COL_START',
    });
  }

  if (isMalformed(position.colSpan) || position.colSpan > 12) {
    errors.push({
      path: 'position.colSpan',
      message: 'Column span must be between 1 and 12',
      code: 'INVALID_GRID_COL_SPAN',
    });
  }

  if (position.colStart + position.colSpan - 1 > 12) {
    errors.push({
      path: 'position',
      message: 'Column start + span exceeds grid width (12)',
      code: 'GRID_OVERFLOW',
    });
  }

  if (isMalformed(position.rowStart)) {
    errors.push({
      path: 'position.rowStart',
      message: 'Row start must be >= 1',
      code: 'INVALID_GRID_ROW_START',
    });
  }

  if (isMalformed(position.rowSpan)) {
    errors.push({
      path: 'position.rowSpan',
      message: 'Row span must be >= 1',
      code: 'INVALID_GRID_ROW_SPAN',
    });
  }

  return {
    valid: errors.length === 0,
    errors: errors.length > 0 ? errors : undefined,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * Validate chart component against resource limits
 */
export function validateChartComponent(
  params: ChartComponentParams,
  limits: ResourceLimits = DEFAULT_RESOURCE_LIMITS
): ValidationResult {
  const errors: ValidationResult['errors'] = [];

  // Guard: params.data must exist with labels + datasets
  if (!params?.data) {
    return {
      valid: false,
      errors: [{ path: 'params.data', message: 'Missing chart data object', code: 'MISSING_DATA' }],
    };
  }
  if (!Array.isArray(params.data.datasets)) {
    return {
      valid: false,
      errors: [
        {
          path: 'params.data.datasets',
          message: 'Missing or invalid datasets array',
          code: 'MISSING_DATASETS',
        },
      ],
    };
  }
  const brokenDataset = params.data.datasets.findIndex((dataset) => !isRecord(dataset));
  if (brokenDataset !== -1) {
    return {
      valid: false,
      errors: [
        {
          path: `params.data.datasets[${brokenDataset}]`,
          message: 'Dataset must be an object',
          code: 'INVALID_DATASET',
        },
      ],
    };
  }
  // Detect point-based charts (scatter/bubble) or object data (time-series line)
  const chartType = params.type || 'bar';
  const usesPoints = (data: unknown[]) => data.some(value =>
    typeof value === 'object' && value !== null && 'x' in value
  );
  const hasObjectData = params.data.datasets.some(dataset =>
    Array.isArray(dataset.data) && usesPoints(dataset.data)
  );
  const isPointChart = chartType === 'scatter' || chartType === 'bubble' || hasObjectData;

  // Labels required only for categorical charts (not scatter/bubble/time-series)
  if (!isPointChart) {
    if (!Array.isArray(params.data.labels)) {
      return {
        valid: false,
        errors: [
          {
            path: 'params.data.labels',
            message: 'Missing or invalid labels array',
            code: 'MISSING_LABELS',
          },
        ],
      };
    }
  }

  // Validate data points count
  const totalDataPoints = params.data.datasets.reduce(
    (sum, dataset) => sum + (Array.isArray(dataset.data) ? dataset.data.length : 0),
    0
  );

  if (totalDataPoints > limits.maxDataPoints) {
    errors.push({
      path: 'params.data',
      message: `Chart exceeds max data points: ${totalDataPoints} > ${limits.maxDataPoints}`,
      code: 'RESOURCE_LIMIT_EXCEEDED',
    });
  }

  // Length mismatch check — only for categorical charts, skip empty datasets
  if (chartType !== 'scatter' && chartType !== 'bubble' && Array.isArray(params.data.labels)) {
    const expectedLength = params.data.labels.length;
    for (const [index, dataset] of params.data.datasets.entries()) {
      if (
        Array.isArray(dataset.data) &&
        !usesPoints(dataset.data) &&
        dataset.data.length > 0 &&
        dataset.data.length !== expectedLength
      ) {
        errors.push({
          path: `params.data.datasets[${index}]`,
          message: `Dataset length mismatch: expected ${expectedLength}, got ${dataset.data.length}`,
          code: 'DATA_LENGTH_MISMATCH',
        });
      }
    }
  }

  // Data type validation — numbers for categorical, {x,y} objects for point charts.
  //
  // `null` is an explicit missing value (v6.24.0): a number slot, or a point's
  // `y`, that exists but was not observed. Line, bar, radar, scatter and bubble
  // charts keep its slot and mark it. Pie, doughnut and polar-area charts
  // cannot: Chart.js parses a null share as `0`, so the other shares and the
  // wedge itself would all be drawn wrong — those types refuse it.
  const missingUnsupported = PART_TO_WHOLE_CHART_TYPES.has(chartType);
  for (const [index, dataset] of params.data.datasets.entries()) {
    if (!Array.isArray(dataset.data)) continue;
    const datasetIsPointChart = chartType === 'scatter' || chartType === 'bubble' || usesPoints(dataset.data);
    for (const [dataIndex, value] of dataset.data.entries()) {
      const path = `params.data.datasets[${index}].data[${dataIndex}]`;
      if (datasetIsPointChart) {
        const vObj = value as any;
        if (
          typeof value !== 'object' ||
          value === null ||
          vObj.x == null ||
          (vObj.y !== null && typeof vObj.y !== 'number') ||
          (vObj.r !== undefined && (typeof vObj.r !== 'number' || !Number.isFinite(vObj.r) || vObj.r < 0))
        ) {
          errors.push({
            path,
            message: `Invalid point data: expected {x, y} object (y may be null for a missing value)`,
            code: 'INVALID_POINT_DATA',
          });
        } else if (missingUnsupported && vObj.y === null) {
          errors.push({
            path,
            message: `Missing value (null) is not supported by '${chartType}' charts, which would draw it as a zero share — use a bar or line chart, or a table`,
            code: 'MISSING_VALUE_UNSUPPORTED',
          });
        }
      } else if (value === null) {
        if (missingUnsupported) {
          errors.push({
            path,
            message: `Missing value (null) is not supported by '${chartType}' charts, which would draw it as a zero share — use a bar or line chart, or a table`,
            code: 'MISSING_VALUE_UNSUPPORTED',
          });
        }
      } else if (typeof value !== 'number' || !Number.isFinite(value)) {
        errors.push({
          path,
          message: `Invalid data value: ${value} (must be a finite number, or null for a missing value)`,
          code: 'INVALID_DATA_TYPE',
        });
      }
    }
  }

  // `unit` (v6.24.0) ends up in the value-axis title, in every tooltip and in
  // the data-view headers: a short string, or nothing. An empty string is
  // tolerated — the renderer treats it as "no unit" — so a producer that
  // emits `unit: ''` does not lose its whole chart over it.
  const unit = (params as { unit?: unknown }).unit;
  if (unit !== undefined && (typeof unit !== 'string' || unit.length > 32)) {
    errors.push({
      path: 'params.unit',
      message: 'Invalid unit: expected a string of at most 32 characters',
      code: 'INVALID_UNIT',
    });
  }

  return {
    valid: errors.length === 0,
    errors: errors.length > 0 ? errors : undefined,
  };
}

/**
 * Validate table component against resource limits
 */
export function validateTableComponent(
  params: TableComponentParams,
  limits: ResourceLimits = DEFAULT_RESOURCE_LIMITS
): ValidationResult {
  const errors: ValidationResult['errors'] = [];

  for (const key of ['pageSize', 'chatPageSize', 'initialPage'] as const) {
    const value = params[key];
    if (value !== undefined && (typeof value !== 'number' || !Number.isInteger(value) || value < 0)) {
      errors.push({
        path: `params.${key}`,
        message: `${key} must be a nonnegative integer`,
        code: 'INVALID_PAGINATION',
      });
    }
  }

  // Everything below reads these two arrays and their entries.
  for (const key of ['columns', 'rows'] as const) {
    if (!Array.isArray(params[key])) {
      errors.push({
        path: `params.${key}`,
        message: `Missing or invalid ${key} array`,
        code: key === 'rows' ? 'MISSING_ROWS' : 'MISSING_COLUMNS',
      });
      continue;
    }
    const broken = (params[key] as unknown[]).findIndex((entry) => !isRecord(entry));
    if (broken !== -1) {
      errors.push({
        path: `params.${key}[${broken}]`,
        message: `Table ${key === 'rows' ? 'row' : 'column'} must be an object`,
        code: key === 'rows' ? 'INVALID_ROW' : 'INVALID_COLUMN',
      });
    }
  }
  if (errors.some((error) => error.code !== 'INVALID_PAGINATION')) return { valid: false, errors };

  // Validate row count
  if (params.rows.length > limits.maxTableRows) {
    errors.push({
      path: 'params.rows',
      message: `Table exceeds max rows: ${params.rows.length} > ${limits.maxTableRows}`,
      code: 'RESOURCE_LIMIT_EXCEEDED',
    });
  }

  // Validate columns
  if (params.columns.length === 0) {
    errors.push({
      path: 'params.columns',
      message: 'Table must have at least one column',
      code: 'EMPTY_COLUMNS',
    });
  }

  // Validate column keys are unique
  const columnKeys = new Set<string>();
  for (const [index, column] of params.columns.entries()) {
    if (columnKeys.has(column.key)) {
      errors.push({
        path: `params.columns[${index}]`,
        message: `Duplicate column key: ${column.key}`,
        code: 'DUPLICATE_COLUMN_KEY',
      });
    }
    columnKeys.add(column.key);
  }

  // Validate rows have valid data for defined columns
  for (const [rowIndex, row] of params.rows.entries()) {
    for (const column of params.columns) {
      if (!(column.key in row)) {
        errors.push({
          path: `params.rows[${rowIndex}]`,
          message: `Missing column key: ${column.key}`,
          code: 'MISSING_COLUMN_DATA',
        });
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors: errors.length > 0 ? errors : undefined,
  };
}

/**
 * Validate payload size
 */
export function validatePayloadSize(
  component: UIComponent,
  limits: ResourceLimits = DEFAULT_RESOURCE_LIMITS
): ValidationResult {
  const payloadSize = JSON.stringify(component).length;

  if (payloadSize > limits.maxPayloadSize) {
    return {
      valid: false,
      errors: [
        {
          path: 'component',
          message: `Payload size exceeds limit: ${payloadSize} > ${limits.maxPayloadSize} bytes`,
          code: 'PAYLOAD_TOO_LARGE',
        },
      ],
    };
  }

  return { valid: true };
}

/**
 * Sanitize string to prevent XSS
 * Basic implementation - DOMPurify used at render time
 */
export function sanitizeString(input: string): string {
  return input
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/on\w+="[^"]*"/gi, '')
    .replace(/javascript:/gi, '');
}

/**
 * Scheme of `url`, resolved the way a browser resolves an `<iframe src>`.
 * `undefined` when the URL cannot be parsed. A relative URL reads as `https:`.
 */
function frameProtocol(url: string): string | undefined {
  try {
    return new URL(url, 'https://mcp-ui.invalid/').protocol;
  } catch {
    return undefined;
  }
}

/** Schemes whose URL is code: the frame would run it instead of loading a page. */
const SCRIPT_PROTOCOLS = new Set(['javascript:', 'vbscript:']);

const isWebProtocol = (protocol: string | undefined) =>
  protocol === 'https:' || protocol === 'http:';

/**
 * Validate iframe domain against whitelist
 *
 * The host alone does not identify a page: any scheme can be followed by
 * `//host`. Only `http(s)` URLs are matched against the list, and script
 * schemes are refused under every policy, `'allow-all'` included.
 *
 * @param url - The URL to validate
 * @param options - Optional validation options
 * @param options.policy - 'strict' (default), 'extend', or 'allow-all'
 * @param options.customDomains - Additional domains when policy is 'extend'
 */
export function validateIframeDomain(
  url: string,
  options?: { policy?: IframePolicy; customDomains?: string[] }
): ValidationResult {
  const protocol = frameProtocol(url);
  const schemeRefused =
    options?.policy === 'allow-all'
      ? protocol !== undefined && SCRIPT_PROTOCOLS.has(protocol)
      : protocol !== undefined && !isWebProtocol(protocol);
  if (schemeRefused) {
    return {
      valid: false,
      errors: [
        {
          path: 'url',
          message: `URL scheme not allowed: ${protocol}`,
          code: 'URL_SCHEME_NOT_ALLOWED',
        },
      ],
    };
  }

  // If allow-all, skip the domain check
  if (options?.policy === 'allow-all') {
    return { valid: true };
  }

  try {
    const parsedUrl = new URL(url);
    const domain = parsedUrl.hostname;

    // Build effective whitelist
    let effectiveWhitelist = DEFAULT_IFRAME_DOMAINS;
    if (options?.policy === 'extend' && options.customDomains) {
      effectiveWhitelist = [...DEFAULT_IFRAME_DOMAINS, ...options.customDomains];
    }

    // SECURITY (v5.5.1) — pre-fix bug: predicate was `allowed === 'localhost'`
    // which trivially returned true for every URL once the whitelist contained
    // 'localhost' (an entry from DEFAULT_IFRAME_DOMAINS), making the entire
    // domain whitelist inoperative. Fixed: only the URL's actual hostname
    // being 'localhost' (or a 127.0.0.x loopback) bypasses the whitelist.
    const isLoopback = domain === 'localhost' || /^127(\.\d{1,3}){3}$/.test(domain);
    const isAllowed =
      isLoopback ||
      effectiveWhitelist.some(
        (allowed) =>
          allowed !== 'localhost' && (domain === allowed || domain.endsWith(`.${allowed}`))
      );

    if (!isAllowed) {
      return {
        valid: false,
        errors: [
          {
            path: 'url',
            message: `Domain not whitelisted: ${domain}`,
            code: 'DOMAIN_NOT_WHITELISTED',
          },
        ],
      };
    }

    return { valid: true };
  } catch (error) {
    return {
      valid: false,
      errors: [
        {
          path: 'url',
          message: 'Invalid URL format',
          code: 'INVALID_URL',
        },
      ],
    };
  }
}

/**
 * Is this URL's host a trusted iframe host?
 *
 * A host matches when it equals an entry of `TRUSTED_IFRAME_DOMAINS` (plus
 * `options.customTrustedDomains`) or is a subdomain of one. Trusted hosts
 * need their own cookies/storage to authenticate, which is why they receive
 * `allow-same-origin` in `getIframeSandbox` and deliberately do NOT receive
 * the `credentialless` iframe attribute (an authenticated embed loaded
 * without its cookies only shows a login screen).
 *
 * An unparsable URL, or one that is not `http(s)`, is never trusted.
 *
 * @param url - The iframe URL
 * @param options - Optional custom trusted domains, merged over the defaults
 * @returns `true` when the URL's host is trusted
 * @since v6.21.0 — extracted from `getIframeSandbox`, identical matching.
 */
export function isTrustedIframeDomain(
  url: string,
  options?: { customTrustedDomains?: string[] }
): boolean {
  try {
    const { hostname: domain, protocol } = new URL(url);
    if (!isWebProtocol(protocol)) return false;
    const trustedList = options?.customTrustedDomains
      ? [...TRUSTED_IFRAME_DOMAINS, ...options.customTrustedDomains]
      : TRUSTED_IFRAME_DOMAINS;

    return trustedList.some(
      (trusted) => domain === trusted || domain.endsWith(`.${trusted}`)
    );
  } catch {
    // Invalid URL — never trusted.
    return false;
  }
}

/**
 * Get the appropriate sandbox attribute for an iframe URL.
 *
 * Trusted domains (Google, Deposium, payment, auth-requiring services) get
 * `allow-same-origin` so they can access their own cookies/storage.
 * All other whitelisted domains get a restrictive sandbox without it,
 * preventing access to the parent page's localStorage/cookies.
 *
 * @param url - The iframe URL
 * @param options - Optional custom trusted domains
 * @returns sandbox attribute string
 */
export function getIframeSandbox(
  url: string,
  options?: { customTrustedDomains?: string[] }
): string {
  const baseSandbox = 'allow-scripts allow-popups';

  if (isTrustedIframeDomain(url, options)) {
    return `${baseSandbox} allow-same-origin allow-forms`;
  }

  return baseSandbox;
}

/**
 * Validate entire component
 *
 * Never throws: the renderer calls this outside the per-component error
 * boundary, so an exception here would take the whole layout down with it.
 *
 * @param component - The component to validate
 * @param options - Optional validation options (limits, iframePolicy, customIframeDomains)
 */
export function validateComponent(
  component: UIComponent,
  options?: ValidationOptions
): ValidationResult {
  try {
    return checkComponent(component, options);
  } catch {
    return {
      valid: false,
      errors: [{ path: 'params', message: 'Malformed component', code: 'MALFORMED_COMPONENT' }],
    };
  }
}

function checkComponent(component: UIComponent, options?: ValidationOptions): ValidationResult {
  const limits = options?.limits ?? DEFAULT_RESOURCE_LIMITS;
  const errors: ValidationResult['errors'] = [];

  // Guard: params must exist
  if (!component?.params) {
    return {
      valid: false,
      errors: [{ path: 'params', message: 'Missing component params', code: 'MISSING_PARAMS' }],
    };
  }

  // Validate grid position
  const gridResult = validateGridPosition(component.position);
  if (!gridResult.valid) {
    errors.push(...(gridResult.errors || []));
  }

  // Validate payload size
  const sizeResult = validatePayloadSize(component, limits);
  if (!sizeResult.valid) {
    errors.push(...(sizeResult.errors || []));
  }

  // Type-specific validation (B.1 — v5.5.0, expanded v5.6.0).
  //
  // 14 types delegate shape validation to Zod schemas in `mcp-ui-spec` via
  // SPEC_VALIDATORS. The 3 remaining types stay imperative because they
  // need cross-field consistency, resource limits, or have nothing to validate
  // (see SPEC_VALIDATORS docstring).
  const specValidator = SPEC_VALIDATORS[component.type];
  if (specValidator) {
    const result = specValidator.schema.safeParse(component.params);
    if (!result.success) {
      errors.push(...mapZodIssuesToErrors(result.error.issues, specValidator.legacyCode));
    }
    // Post-spec chained checks. Skipped when the shape parse failed to avoid
    // cascading errors on already-broken payloads.
    if (result.success) {
      // Iframe + video: domain whitelist
      if (component.type === 'iframe' || component.type === 'video') {
        const url = (component.params as { url?: string })?.url;
        if (typeof url === 'string') {
          const domainResult = validateIframeDomain(url, {
            policy: options?.iframePolicy,
            customDomains: options?.customIframeDomains,
          });
          if (!domainResult.valid) {
            errors.push(...(domainResult.errors || []));
          }
        }
      }
      // Map (v5.6.0; widened v6.8.2): a map must carry at least one
      // visualizable thing. Originally only center/markers counted, but since
      // spec@5.2.0 a `type:'map'` may render purely from `geojson`, named
      // `layers`, or a `pmtiles` source (e.g. a Cadastre choropleth with no
      // markers and an auto-fit viewport). Rejecting those as INVALID_MAP
      // blocked valid maps the renderer draws. Accept ANY of:
      // center | markers | geojson | layers | pmtiles.
      if (component.type === 'map') {
        const mapParams = component.params as {
          center?: unknown;
          markers?: unknown[];
          geojson?: unknown;
          layers?: unknown[];
          pmtiles?: unknown;
        };
        const hasContent =
          mapParams.center != null ||
          (Array.isArray(mapParams.markers) && mapParams.markers.length > 0) ||
          mapParams.geojson != null ||
          (Array.isArray(mapParams.layers) && mapParams.layers.length > 0) ||
          mapParams.pmtiles != null;
        if (!hasContent) {
          errors.push({
            path: 'params',
            message: 'Map must have center, markers, geojson, layers, or pmtiles',
            code: 'INVALID_MAP',
          });
        }
      }
    }
  } else {
    // Imperative path for chart/table/modal/grid/footer/composite.
    switch (component.type) {
      case 'chart': {
        const chartResult = validateChartComponent(
          component.params as ChartComponentParams,
          limits
        );
        if (!chartResult.valid) {
          errors.push(...(chartResult.errors || []));
        }
        break;
      }

      case 'table': {
        const tableResult = validateTableComponent(
          component.params as TableComponentParams,
          limits
        );
        if (!tableResult.valid) {
          errors.push(...(tableResult.errors || []));
        }
        break;
      }

      case 'modal':
        // Modal is valid with minimal params (title optional, content can be children).
        break;

      default:
        // Known types without specific validation pass through — renderer handles errors.
        // Truly unknown types (e.g. typos in streamed JSON) are rejected.
        if (!KNOWN_COMPONENT_TYPES.has(component.type)) {
          errors.push({
            path: 'type',
            message: `Unknown component type: ${component.type}`,
            code: 'UNKNOWN_COMPONENT_TYPE',
          });
        }
        break;
    }
  }

  return {
    valid: errors.length === 0,
    errors: errors.length > 0 ? errors : undefined,
  };
}

/**
 * Validate entire layout
 *
 * @param layout - The layout to validate
 * @param options - Optional validation options (limits, iframePolicy, customIframeDomains)
 */
export function validateLayout(layout: UILayout, options?: ValidationOptions): ValidationResult {
  const errors: ValidationResult['errors'] = [];

  if (!Array.isArray(layout?.components)) {
    return {
      valid: false,
      errors: [
        { path: 'components', message: 'Missing or invalid components array', code: 'MISSING_COMPONENTS' },
      ],
    };
  }

  // Validate component count
  if (layout.components.length === 0) {
    errors.push({
      path: 'components',
      message: 'Layout must have at least one component',
      code: 'EMPTY_LAYOUT',
    });
  }

  if (layout.components.length > 12) {
    errors.push({
      path: 'components',
      message: `Layout exceeds max components: ${layout.components.length} > 12`,
      code: 'TOO_MANY_COMPONENTS',
    });
  }

  // Validate each component
  for (const [index, component] of layout.components.entries()) {
    const result = validateComponent(component, options);
    if (!result.valid) {
      errors.push(
        ...(result.errors?.map((error) => ({
          ...error,
          path: `components[${index}].${error.path}`,
        })) || [])
      );
    }
  }

  // Validate grid configuration
  if (layout.grid?.columns !== 12) {
    errors.push({
      path: 'grid.columns',
      message: 'Grid must have 12 columns (Bootstrap-like)',
      code: 'INVALID_GRID_COLUMNS',
    });
  }

  return {
    valid: errors.length === 0,
    errors: errors.length > 0 ? errors : undefined,
  };
}

/**
 * The end-user form-validation wording.
 *
 * `validateFieldValue` / `validateFormData` are pure and SSR-safe (they are
 * re-exported from the `@seed-ship/mcp-ui-solid/validation` subpath), so
 * they cannot read `MCPUIStrings`. The wording is injected instead: both
 * take an optional trailing `messages` partial, and `FormRenderer` feeds it
 * from `useMCPUIStrings()` (keys `fieldRequired`, `fieldMinLength`, …).
 *
 * The STRUCTURAL validators (`validateComponent`, `validateLayout`, …) keep
 * their English `ValidationError.message`: those are payload diagnostics
 * addressed to whoever produced the payload, not end-user chrome.
 *
 * @since v6.20.0
 */
export interface FormValidationMessages {
  /** Template \u2014 `{field}`. */
  required: string;
  /** Template \u2014 `{field}`. */
  mustBeChecked: string;
  /** Template \u2014 `{min}`. */
  minLength: string;
  /** Template \u2014 `{max}`. */
  maxLength: string;
  /** Value does not match `field.pattern`. */
  invalidPattern: string;
  /** Value is not a valid email address. */
  invalidEmail: string;
  /** Value is not a number. */
  invalidNumber: string;
  /** Template \u2014 `{min}`. */
  minValue: string;
  /** Template \u2014 `{max}`. */
  maxValue: string;
  /** Template \u2014 `{min}`. */
  minDate: string;
  /** Template \u2014 `{max}`. */
  maxDate: string;
  /** Value is not one of `field.options`. */
  invalidOption: string;
  /** Template \u2014 `{format}`. `field.valueFormatHint` still wins. */
  invalidFormat: string;
}

/** English defaults for {@link FormValidationMessages}. */
export const DEFAULT_VALIDATION_MESSAGES: FormValidationMessages = {
  required: '{field} is required',
  mustBeChecked: '{field} must be checked',
  minLength: 'Minimum {min} characters required',
  maxLength: 'Maximum {max} characters allowed',
  invalidPattern: 'Invalid format',
  invalidEmail: 'Invalid email address',
  invalidNumber: 'Must be a valid number',
  minValue: 'Minimum value is {min}',
  maxValue: 'Maximum value is {max}',
  minDate: 'Date must be after {min}',
  maxDate: 'Date must be before {max}',
  invalidOption: 'Please select a valid option',
  invalidFormat: 'Invalid format (expected: {format})',
};

/**
 * Validate a single form field value against field rules
 */
export function validateFieldValue(
  value: any,
  field: FormFieldParams,
  messages?: Partial<FormValidationMessages>
): { valid: boolean; error?: string } {
  const m: FormValidationMessages = { ...DEFAULT_VALIDATION_MESSAGES, ...messages };
  const fieldName = field.label || field.name;

  // Required check
  if (field.required) {
    if (value === undefined || value === null || value === '') {
      return { valid: false, error: formatMCPUIString(m.required, { field: fieldName }) };
    }
    if (field.type === 'checkbox' && value !== true) {
      return { valid: false, error: formatMCPUIString(m.mustBeChecked, { field: fieldName }) };
    }
  }

  // Skip further validation if value is empty and not required
  if (value === undefined || value === null || value === '') {
    return { valid: true };
  }

  // Type-specific validation
  switch (field.type) {
    case 'text':
    case 'textarea':
    case 'password':
      if (field.minLength && String(value).length < field.minLength) {
        return {
          valid: false,
          error: formatMCPUIString(m.minLength, { min: field.minLength }),
        };
      }
      if (field.maxLength && String(value).length > field.maxLength) {
        return {
          valid: false,
          error: formatMCPUIString(m.maxLength, { max: field.maxLength }),
        };
      }
      if (field.pattern && !new RegExp(field.pattern).test(String(value))) {
        return { valid: false, error: m.invalidPattern };
      }
      break;

    case 'email':
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value))) {
        return { valid: false, error: m.invalidEmail };
      }
      break;

    case 'number': {
      const numValue = Number(value);
      if (isNaN(numValue)) {
        return { valid: false, error: m.invalidNumber };
      }
      if (field.min !== undefined && numValue < field.min) {
        return { valid: false, error: formatMCPUIString(m.minValue, { min: field.min }) };
      }
      if (field.max !== undefined && numValue > field.max) {
        return { valid: false, error: formatMCPUIString(m.maxValue, { max: field.max }) };
      }
      break;
    }

    case 'date':
      if (field.minDate && value < field.minDate) {
        return { valid: false, error: formatMCPUIString(m.minDate, { min: field.minDate }) };
      }
      if (field.maxDate && value > field.maxDate) {
        return { valid: false, error: formatMCPUIString(m.maxDate, { max: field.maxDate }) };
      }
      break;

    case 'select':
    case 'radio':
      // Validate that value is one of the options
      if (field.options && field.options.length > 0) {
        const validValues = field.options.map((opt) => opt.value);
        if (!validValues.includes(String(value))) {
          return { valid: false, error: m.invalidOption };
        }
      }
      break;
  }

  // valueFormat validation (v4.3.0) — runs after type-specific checks
  if (field.valueFormat && value !== undefined && value !== null && value !== '') {
    const vals = Array.isArray(value) ? value : [String(value)];
    for (const v of vals) {
      if (!new RegExp(field.valueFormat).test(v)) {
        return {
          valid: false,
          error:
            field.valueFormatHint ||
            formatMCPUIString(m.invalidFormat, { format: field.valueFormat }),
        };
      }
    }
  }

  return { valid: true };
}

/**
 * Validate entire form data against field definitions
 */
export function validateFormData(
  data: Record<string, any>,
  fields: FormFieldParams[],
  messages?: Partial<FormValidationMessages>
): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};

  for (const field of fields) {
    const result = validateFieldValue(data[field.name], field, messages);
    if (!result.valid && result.error) {
      errors[field.name] = result.error;
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}
