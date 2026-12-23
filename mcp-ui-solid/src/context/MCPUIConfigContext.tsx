/**
 * MCPUIConfigContext — host-level rendering policy: the library's iframes
 * (v6.21.0) and, since v6.22.0, where a chart may capture the wheel.
 *
 * @since v6.21.0
 *
 * ## Why
 *
 * A host that serves `Cross-Origin-Embedder-Policy: credentialless` makes the
 * browser refuse every cross-origin iframe whose own document does not send a
 * COEP header — which is YouTube, Vimeo, Google Docs, Notion and nearly all of
 * `DEFAULT_IFRAME_DOMAINS`. The escape hatch is the boolean HTML attribute
 * `credentialless` on the `<iframe>` itself: the document then loads, but
 * without access to the cookies and storage of its own origin.
 *
 * That trade-off is free for a public video or chart and fatal for an
 * authenticated embed, so the library keys it on the distinction it already
 * makes: `TRUSTED_IFRAME_DOMAINS` (the hosts that receive `allow-same-origin`
 * because they need their own cookies) do NOT get the attribute; everything
 * else does. This context lets a host override that, add its own trusted
 * hosts, and control the "open in a new tab" fallback link.
 *
 * ## Scope — policy only, NOT strings
 *
 * Text lives in `MCPUIStrings` (`MCPUIStringsContext`). This context carries
 * only behavioural switches, and like the strings context every renderer works
 * standalone: with no provider mounted, `DEFAULT_MCPUI_CONFIG` applies.
 *
 * @example
 * ```tsx
 * import { MCPUIConfigProvider } from '@seed-ship/mcp-ui-solid'
 *
 * <MCPUIConfigProvider config={{ customTrustedIframeDomains: ['embed.acme.com'] }}>
 *   <App />
 * </MCPUIConfigProvider>
 * ```
 */

import { createContext, merge, useContext } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { IframePolicy } from '../types'

/**
 * Host-level rendering policy. Every field has a default — a provider passes
 * a partial override.
 *
 * ## Two names, because there are two jobs
 *
 * This type grows a key every time the library gains a policy switch, and
 * those releases are MINOR — so neither AUTHORING a config nor READING one
 * may break when a key appears. Those two demands pull in opposite
 * directions, and one name cannot serve both:
 *
 * - an author must be allowed to omit the new key, so the fields they write
 *   have to be OPTIONAL;
 * - a reader assigning `const p: IframePolicy = config.iframePolicy` must not
 *   suddenly face `undefined`, so the fields they read have to be REQUIRED.
 *
 * Hence {@link MCPUIConfigInput} (what a host writes — every field optional)
 * and {@link MCPUIConfig} (what the library hands back — every field
 * resolved). `MCPUIConfig` is derived from the input type, so the two can
 * never drift and a key is declared exactly once.
 *
 * Which one you name depends on the surface:
 *
 * - `<MCPUIConfigProvider config={…}>` takes `MCPUIConfigInput` — name that
 *   type for a partial you build, and it merges the rest;
 * - `<MCPUIConfigContext value={…}>` takes the RESOLVED
 *   `MCPUIConfig`, because that context is read as well as written, so a
 *   direct provider hands over `{ ...DEFAULT_MCPUI_CONFIG, ...mine }`;
 * - anything you RECEIVE is `MCPUIConfig`, which is what
 *   {@link useMCPUIConfig} returns.
 */
export interface MCPUIConfigInput {
  /**
   * When the library puts the boolean `credentialless` attribute on an
   * `<iframe>` it renders.
   *
   * - `'auto'` (default) — on every iframe whose host is NOT in
   *   `TRUSTED_IFRAME_DOMAINS` (plus `customTrustedIframeDomains`). Those
   *   hosts already ran without cookies, since their sandbox has no
   *   `allow-same-origin`; the attribute is what unblocks them under COEP.
   * - `'always'` — on every iframe, trusted hosts included. An authenticated
   *   embed will then render its login screen.
   * - `'never'` — never. The right value for a host that sends no COEP header
   *   and does not want its embeds to lose their cookies.
   *
   * Chrome/Edge 110+ honour the attribute; Firefox ignores it (iframes stay
   * blocked while the host sends COEP); Safari ignores the COEP value itself,
   * so nothing is blocked there in the first place.
   */
  iframeCredentialless?: 'auto' | 'always' | 'never'

  /**
   * Extra hosts treated as trusted, on top of `TRUSTED_IFRAME_DOMAINS`:
   * no `credentialless` attribute, and `allow-same-origin` in the sandbox.
   * A subdomain of a listed host matches too.
   *
   * This only RECLASSIFIES a host the allow-list already accepts. To render an
   * iframe whose host is outside `DEFAULT_IFRAME_DOMAINS`, add it to
   * {@link MCPUIConfigInput.customIframeDomains} with `iframePolicy: 'extend'`.
   */
  customTrustedIframeDomains?: string[]

  /**
   * How `UIResourceRenderer` validates an `iframe` component's host:
   * `'strict'` (default) accepts `DEFAULT_IFRAME_DOMAINS` only, `'extend'`
   * also accepts {@link MCPUIConfigInput.customIframeDomains}.
   */
  iframePolicy?: IframePolicy

  /**
   * Extra hosts the allow-list accepts when `iframePolicy` is `'extend'`.
   * Without this, a component pointing at an unlisted host is replaced by the
   * validation card before any renderer runs.
   */
  customIframeDomains?: string[]

  /**
   * When the library renders an "open in a new tab" link under an embed
   * (`strings.iframeOpenInNewTab`).
   *
   * A COEP-blocked iframe fires no event the parent page can observe, so
   * without this the user sees an unexplained blank frame.
   *
   * - `'auto'` (default) — only when the page is cross-origin isolated
   *   (`window.crossOriginIsolated`). That flag needs COOP `same-origin` AND
   *   COEP, so a host that sends COEP alone still blocks embeds while the
   *   flag is false: set `'always'` there. Read after mount, never during
   *   render, so SSR markup and hydration agree.
   * - `'always'` / `'never'` — unconditional.
   */
  iframeFallbackLink?: 'auto' | 'always' | 'never'

  /**
   * Where `ChartJSRenderer` enables wheel-zoom / drag-pan / pinch on a chart
   * (through the optional `chartjs-plugin-zoom` peer dependency — absent, the
   * chart renders exactly as it does without this setting).
   *
   * Hijacking the mouse wheel on a component sitting inline in a scrolling
   * chat feed is hostile: the user scrolls the conversation and the chart eats
   * the gesture. So zoom belongs to a surface that OWNS its viewport, which
   * here is `ExpandableWrapper`'s fullscreen modal.
   *
   * - `'expanded'` (default) — only inside the fullscreen modal.
   * - `'always'` — inline as well. For a host that lays charts out in a
   *   dashboard rather than in a feed, where the wheel has nothing to steal.
   * - `'never'` — off everywhere; the plugin is never registered.
   *
   * @since 6.22.0
   */
  chartZoom?: 'expanded' | 'always' | 'never'

  /**
   * Honour `autoSubmitDelay`: once every required field is prefilled, the form
   * counts down and submits by itself.
   *
   * The payload picks the delay, the prefilled values and the tool to call, so
   * a submission nobody clicked is the host's call. **Default `false`**: the
   * form is shown prefilled and waits for the user.
   *
   * @since 8.5.1
   */
  allowAutoSubmit?: boolean

  /**
   * Endpoints a scratchpad's `previewEndpoint` may target, absolute or relative
   * to the page. Origin and path must match; the query string is free.
   *
   * The preview request is sent without a click, with the user's cookies, to a
   * URL found in the payload. **Default `[]`**: no preview request.
   *
   * @since 8.5.1
   */
  previewEndpoints?: string[]
}

/**
 * The resolved host policy: every key present. This is what the library hands
 * back, so a reader never null-checks a policy.
 *
 * Extends `Required<`{@link MCPUIConfigInput}`>` rather than declaring the
 * fields again, so a key exists in exactly one place and the two views cannot
 * drift. It remains an interface so existing consumers can extend or augment
 * the public contract as they could before 6.22.0.
 */
export interface MCPUIConfig extends Required<MCPUIConfigInput> {}

/**
 * Defaults. Chosen so a host that sends no COEP header sees no change from
 * 6.20.0 apart from the fallback link, which `'auto'` keeps hidden there —
 * and, since 6.22.0, so no inline component ever captures the wheel
 * (`chartZoom: 'expanded'`).
 *
 * Typed `MCPUIConfig` (i.e. resolved): that annotation is what stops a new
 * key from shipping without a default.
 */
export const DEFAULT_MCPUI_CONFIG: MCPUIConfig = {
  iframeCredentialless: 'auto',
  customTrustedIframeDomains: [],
  iframePolicy: 'strict',
  customIframeDomains: [],
  iframeFallbackLink: 'auto',
  chartZoom: 'expanded',
  allowAutoSubmit: false,
  previewEndpoints: [],
}

/**
 * Typed with the RESOLVED view, because this context is read as well as
 * written: it is exported, so a consumer may call
 * `useContext(MCPUIConfigContext)` directly, and typing it as the input view
 * would hand them `IframePolicy | undefined` — exactly the regression this
 * whole split exists to undo.
 *
 * The cost lands on the rarer side: a host feeding this context directly
 * passes a COMPLETE value, `{ ...DEFAULT_MCPUI_CONFIG, ...mine }`. Anyone who
 * wants to pass only the keys they care about uses `MCPUIConfigProvider`,
 * whose `config` prop takes `Partial<`{@link MCPUIConfig}`>` and does that
 * merge. That preserves optional properties added through declaration
 * merging; {@link MCPUIConfigInput} remains the unaugmented built-in input
 * shape a host can name for ordinary authored configs.
 */
export const MCPUIConfigContext = createContext<MCPUIConfig>(DEFAULT_MCPUI_CONFIG)

/**
 * Reads the active host config, resolved: every key is present, whether it
 * came from the provider or from `DEFAULT_MCPUI_CONFIG`. Returns the defaults
 * outright when no `<MCPUIConfigProvider>` is mounted above.
 */
export function useMCPUIConfig(): MCPUIConfig {
  const context = useContext(MCPUIConfigContext)
  return merge(DEFAULT_MCPUI_CONFIG, () => Object.fromEntries(
    Object.entries(context ?? {}).filter(([, value]) => value !== undefined),
  ) as Partial<MCPUIConfig>)
}

export interface MCPUIConfigProviderProps {
  /**
   * Partial override of the host config. Any key left unset falls back to
   * `DEFAULT_MCPUI_CONFIG`.
   */
  config?: Partial<MCPUIConfig>
  children: JSX.Element
}

/**
 * Provides the host config to every MCP-UI renderer below it.
 * Merges the partial `config` override over the defaults.
 */
export function MCPUIConfigProvider(props: MCPUIConfigProviderProps): JSX.Element {
  // The function source keeps replacement `config` objects reactive while
  // Undefined overrides retain the default, while `merge` keeps replacements reactive.
  const value = merge(DEFAULT_MCPUI_CONFIG, () => Object.fromEntries(
    Object.entries(props.config ?? {}).filter(([, value]) => value !== undefined),
  ) as Partial<MCPUIConfig>)
  return (
    <MCPUIConfigContext value={value}>
      {props.children}
    </MCPUIConfigContext>
  )
}
