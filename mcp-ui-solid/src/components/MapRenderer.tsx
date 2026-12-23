/**
 * MapRenderer - Interactive map Component
 * Sprint 6: Markers + clustering
 * v3.1.0: GeoJSON, choropleth, popups, multi-layer, PMTiles
 */

import { Component, createEffect, onCleanup, createSignal, Show, untrack, deep } from 'solid-js';
import { isServer } from "@solidjs/web";
import type {
  UIComponent,
  MapComponentParams,
  MapClusterOptions,
  MapGeoJSONStyle,
  MapPopupConfig,
} from '../types';
import { ExpandableWrapper, useExpanded } from './ExpandableWrapper';
import { DegradedFallback } from './DegradedFallback';
import { mapToDegradedTable } from '../utils/degraded-projections';
import { escapeHtml } from '../utils/escape-html';
import { SANITIZE_PROFILES, sanitizeHtml } from '../utils/sanitize-html';
import { useTelemetry } from '../context/MCPUITelemetryContext';
import {
  DEFAULT_MCPUI_STRINGS,
  formatMCPUIString,
  useMCPUIStrings,
} from '../context/MCPUIStringsContext';

// Lazy load leaflet (it doesn't support SSR well)
let L: any = null;
// Track if marker cluster CSS has been loaded
let clusterCssLoaded = false;

export interface MapRendererProps {
  /**
   * UIComponent containing map params
   */
  component?: UIComponent;

  /**
   * Direct map params
   */
  params?: MapComponentParams;

  /**
   * Forwarded to the underlying `<ExpandableWrapper>` (v6.3.1).
   * @see ExpandableWrapperProps.toolbarVariant
   */
  toolbarVariant?: 'hover' | 'always-visible';

  /**
   * Trust marker / popup content as raw HTML (v6.10.0, audit P1.2).
   *
   * Leaflet renders bound tooltip/popup strings as HTML, so `marker.tooltip`,
   * `marker.popup` and a GeoJSON `popup.template` are XSS vectors when the
   * payload is untrusted (the default for an LLM/connector-driven public
   * package). **Default `false`** → those are escaped as plain text, and
   * `popup.template` is ignored in favour of the safe auto-generated popup.
   *
   * This is a **host-level** trust decision, deliberately NOT a payload field
   * (a malicious payload could just set its own flag). The
   * `<UIResourceRenderer>` path never sets it, so payload-driven maps are
   * always text-safe. A host rendering `<MapRenderer>` directly with trusted
   * data may set `allowHtmlPopups` to restore rich HTML popups. The
   * auto-generated popup (`titleField` / `fields`) is safe-by-construction
   * and unaffected either way.
   *
   * The same switch covers the two other strings Leaflet writes as HTML. By
   * default layer names are escaped, and an attribution keeps only its text
   * and links.
   */
  allowHtmlPopups?: boolean;
}

// ─── Helpers ────────────────────────────────────────────────

/**
 * Resolve choropleth color for a feature based on property value and scale stops.
 */
function getChoroplethColor(
  value: unknown,
  scale: Array<[number, string]>,
  fallback: string
): string {
  if (value == null || typeof value !== 'number' || !isFinite(value)) return fallback;

  // Scale is sorted ascending: [[0, '#eff3ff'], [100, '#084594']]
  if (scale.length === 0) return fallback;
  if (value <= scale[0][0]) return scale[0][1];
  if (value >= scale[scale.length - 1][0]) return scale[scale.length - 1][1];

  // Find surrounding stops and interpolate (use upper bracket color)
  for (let i = 1; i < scale.length; i++) {
    if (value <= scale[i][0]) return scale[i][1];
  }
  return scale[scale.length - 1][1];
}

/**
 * Build a Leaflet style function from MapGeoJSONStyle config.
 */
function buildStyleFn(
  style: MapGeoJSONStyle | undefined
): (feature: any) => Record<string, unknown> {
  if (!style) {
    return () => ({
      fillColor: '#3388ff',
      fillOpacity: 0.6,
      color: '#333',
      weight: 1,
      opacity: 1,
    });
  }

  return (feature: any) => {
    let fillColor = style.fillColor || '#3388ff';

    // Choropleth: override fillColor based on feature property
    if (style.choroplethField && style.choroplethScale && feature?.properties) {
      const val = feature.properties[style.choroplethField];
      fillColor = getChoroplethColor(
        val,
        style.choroplethScale,
        style.choroplethFallback || '#ccc'
      );
    }

    return {
      fillColor,
      fillOpacity: style.fillOpacity ?? 0.6,
      color: style.strokeColor || '#333',
      weight: style.strokeWeight ?? 1,
      opacity: style.strokeOpacity ?? 1,
    };
  };
}

/**
 * Build popup HTML from a feature's properties using popup config.
 *
 * `allowHtml` (audit P1.2) gates the raw-HTML `popup.template`: it is honored
 * only when the host trusts the payload. On the default (untrusted) path the
 * template is ignored and we fall through to the auto-generated popup, whose
 * structure is renderer-authored and whose values are always escaped — safe
 * by construction. Even in the trusted path, substituted `{{prop}}` values
 * are escaped (they are data, not markup).
 */
export function buildPopupContent(
  feature: any,
  popup: MapPopupConfig | undefined,
  allowHtml = false,
  /** BCP-47 tag for numeric values (`MCPUIStrings.locale`). Was `'fr-FR'` before 6.20.0. */
  locale: string = DEFAULT_MCPUI_STRINGS.locale
): string | null {
  if (!popup || !feature?.properties) return null;
  const props = feature.properties;

  // Custom template — raw HTML, so trusted-host only.
  if (allowHtml && popup.template) {
    return popup.template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
      const val = props[key];
      return val != null ? escapeHtml(String(val)) : '';
    });
  }

  // Auto-generated popup
  const parts: string[] = [];

  if (popup.titleField && props[popup.titleField] != null) {
    parts.push(`<strong>${escapeHtml(String(props[popup.titleField]))}</strong>`);
  }

  const fields = popup.fields || Object.keys(props).slice(0, 8);
  for (const key of fields) {
    if (key === popup.titleField) continue;
    const val = props[key];
    if (val == null) continue;
    const formatted = typeof val === 'number' ? val.toLocaleString(locale) : String(val);
    parts.push(
      `<span style="color:#666;font-size:11px">${escapeHtml(key)}</span>: ${escapeHtml(formatted)}`
    );
  }

  return parts.join('<br/>');
}

/**
 * Resolve a marker's tooltip/popup string for binding (audit P1.2). Leaflet
 * renders bound strings as HTML; `marker.tooltip` / `marker.popup` come from
 * the (untrusted) payload, so they are escaped to plain text unless the host
 * has opted into raw HTML via `allowHtmlPopups`. Pure + exported for tests.
 */
export function popupSafeText(value: string | undefined, allowHtml = false): string | undefined {
  if (value == null) return undefined;
  return allowHtml ? value : escapeHtml(value);
}

/**
 * Resolve an attribution string for Leaflet, which writes it as HTML. Credits
 * legitimately carry links (OpenStreetMap requires one), so the default keeps
 * text and `<a>` instead of escaping everything.
 */
export function attributionSafeHtml(value: string | undefined, allowHtml = false): string | undefined {
  if (value == null) return undefined;
  return allowHtml ? value : sanitizeHtml(value, SANITIZE_PROFILES.mapAttribution);
}

/** Bind a marker's tooltip + popup, escaping by default (see popupSafeText). */
export function bindMarkerContent(
  m: any,
  marker: { tooltip?: string; popup?: string },
  allowHtml: boolean
): void {
  const tooltip = popupSafeText(marker.tooltip, allowHtml);
  if (tooltip) m.bindTooltip(tooltip);
  const popup = popupSafeText(marker.popup, allowHtml);
  if (popup) m.bindPopup(popup);
}

/**
 * Add a GeoJSON layer to the map with style and popup support.
 * Returns the layer for bounds calculation.
 */
export function addGeoJSONLayer(
  mapInst: any,
  leaflet: any,
  geojson: unknown,
  style?: MapGeoJSONStyle,
  popup?: MapPopupConfig,
  allowHtml = false,
  /**
   * BCP-47 tag forwarded to {@link buildPopupContent}, or a getter. With a
   * getter, each popup is bound to a function Leaflet evaluates when the popup
   * opens, so it follows locale changes without rebuilding the layer.
   */
  locale: string | (() => string) = DEFAULT_MCPUI_STRINGS.locale
): any {
  const styleFn = buildStyleFn(style);

  const layer = leaflet.geoJSON(geojson, {
    style: styleFn,
    pointToLayer: (feature: any, latlng: any) => {
      // Render points as circle markers for consistency
      const s = styleFn(feature);
      return leaflet.circleMarker(latlng, {
        radius: 6,
        fillColor: s.fillColor,
        fillOpacity: s.fillOpacity,
        color: s.color,
        weight: s.weight,
        opacity: s.opacity,
      });
    },
    onEachFeature: (feature: any, featureLayer: any) => {
      // `untrack`: onEachFeature runs synchronously inside the map setup effect
      // when Leaflet is already loaded. A tracked read there would subscribe
      // that non-idempotent effect to the locale.
      const currentLocale = () => (typeof locale === 'function' ? untrack(locale) : locale);
      const html = buildPopupContent(feature, popup, allowHtml, currentLocale());
      if (html) {
        featureLayer.bindPopup(
          typeof locale === 'function'
            ? () => buildPopupContent(feature, popup, allowHtml, currentLocale()) ?? ''
            : html,
          { maxWidth: 300 }
        );
      }
    },
  });

  layer.addTo(mapInst);
  return layer;
}

// ─── Component ──────────────────────────────────────────────

/**
 * Build a GeoJSON FeatureCollection from the map's `markers` (and any
 * inlined GeoJSON layers, when present). Used by the "Copy data" button
 * shipped via `<ExpandableWrapper>` (v6.2.0). Best-effort — clusters,
 * tile layers, and choropleth-only data don't get round-tripped.
 */
function mapToGeoJSON(p: MapComponentParams | undefined): string {
  if (!p) return '{"type":"FeatureCollection","features":[]}';
  const features: any[] = [];
  for (const marker of p.markers ?? []) {
    const pos: any = marker.position as any;
    // Accept both [lat, lng] tuple and {lat, lng} object shapes (v5.0.2 spec)
    const lat = Array.isArray(pos) ? pos[0] : pos?.lat;
    const lng = Array.isArray(pos) ? pos[1] : pos?.lng;
    if (typeof lat !== 'number' || typeof lng !== 'number') continue;
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lng, lat] },
      properties: {
        ...(marker.tooltip ? { tooltip: marker.tooltip } : {}),
        ...(marker.popup ? { popup: marker.popup } : {}),
      },
    });
  }
  return JSON.stringify({ type: 'FeatureCollection', features }, null, 2);
}

export const MapRenderer: Component<MapRendererProps> = (props) => {
  const strings = useMCPUIStrings();
  let mapContainer: HTMLDivElement | undefined;
  let mapInstance: any = null;
  const [error, setError] = createSignal<string | null>(null);
  // PMTiles is an optional overlay on top of the base map. When it fails we
  // keep the base map but surface a visible notice (audit P1.3) instead of a
  // silent console.warn that leaves the user with an unexplained empty layer.
  const [pmtilesError, setPmtilesError] = createSignal<string | null>(null);
  // This renderer renders its own `<ExpandableWrapper>` below, so the wrapper's
  // context provider sits UNDER us: `useExpanded()` here only sees an OUTER
  // wrapper. The own wrapper reports its state through `onExpandedChange`
  // (see ExpandableWrapperProps.onExpandedChange); an outer one still counts.
  const outerExpanded = useExpanded();
  const [selfExpanded, setSelfExpanded] = createSignal(false);
  const isExpanded = () => selfExpanded() || outerExpanded();
  const telemetry = useTelemetry();
  // Host-level trust for raw HTML in marker/popup content (audit P1.2).
  // Default false → tooltip/popup escaped, GeoJSON `popup.template` ignored.
  const allowHtml = () => props.allowHtmlPopups === true;

  const params = () => props.params || (props.component?.params as MapComponentParams);

  // v6.2.0 — Leaflet has to be told to re-measure when its container
  // resizes (e.g. transitioning to fullscreen via ExpandableWrapper).
  // We give the DOM a tick to settle the new dimensions, then ask
  // Leaflet to reflow tiles.
  createEffect(isExpanded, (expanded) => {
    if (!mapInstance) return;
    // Read the signal so the effect re-runs on toggle ; the value is
    // observed for its side effects on layout.
    void expanded;
    const timer = setTimeout(() => mapInstance?.invalidateSize?.(), 100);
    return () => clearTimeout(timer);
  });

  // Initialize Map
  createEffect(() => {
    const value = params();
    return { p: value === undefined ? undefined : deep(value), htmlAllowed: allowHtml() };
  }, ({ p, htmlAllowed }) => {
    if (isServer) return; // Don't run on server
    let cancelled = false;
    void (async () => {

    if (!L) {
      try {
        const module = await import('leaflet');
        if (cancelled) return;
        L = module.default || module;
        await import('leaflet/dist/leaflet.css'); // Import CSS
        if (cancelled) return;
      } catch (e) {
        if (cancelled) return;
        console.warn('Failed to load leaflet', e);
        setError(strings.mapLibraryUnavailable);
        return;
      }
    }

    if (mapContainer && !mapInstance) {
      const center = p?.center || [51.505, -0.09]; // Default to London
      const zoom = p?.zoom || 13;

      mapInstance = L.map(mapContainer, {
        zoomControl: p?.zoomControl !== false,
        scrollWheelZoom: p?.scrollWheelZoom !== false,
        attributionControl: false,
      }).setView(center, zoom);

      // Add OpenStreetMap tile layer
      const tileLayerUrl = p?.tileLayer || 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
      L.tileLayer(tileLayerUrl, {
        attribution:
          attributionSafeHtml(p?.attribution, htmlAllowed) ||
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(mapInstance);

      if (p?.attribution !== '') {
        L.control.attribution({ prefix: false }).addTo(mapInstance);
      }

      // Fix marker icons (Leaflet issue with bundlers)
      delete (L.Icon.Default.prototype as any)._getIconUrl;
      L.Icon.Default.mergeOptions({
        iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
        iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
        shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
      });
    }

    // Update markers and view
    if (mapInstance && L) {
      try {
        const allBoundsLayers: any[] = [];

        // Clear existing layers (markers, cluster groups, GeoJSON)
        mapInstance.eachLayer((layer: any) => {
          if (
            layer instanceof L.Marker ||
            layer instanceof L.GeoJSON ||
            layer instanceof L.CircleMarker ||
            layer._group ||
            layer._featureGroup
          ) {
            mapInstance.removeLayer(layer);
          }
        });

        // ─── Markers (legacy) ────────────────────────
        const markers: any[] = [];
        const shouldCluster = p?.clustering && p?.markers && p.markers.length > 0;

        if (shouldCluster) {
          try {
            await import('leaflet.markercluster');
            if (cancelled) return;
            if (!clusterCssLoaded) {
              await import('leaflet.markercluster/dist/MarkerCluster.css');
              await import('leaflet.markercluster/dist/MarkerCluster.Default.css');
              if (cancelled) return;
              clusterCssLoaded = true;
            }
            const clusterOpts: MapClusterOptions =
              typeof p.clustering === 'object' ? p.clustering : {};
            const clusterGroup = (L as any).markerClusterGroup({
              maxClusterRadius: clusterOpts.maxClusterRadius ?? 80,
              spiderfyOnMaxZoom: clusterOpts.spiderfyOnMaxZoom ?? true,
              showCoverageOnHover: clusterOpts.showCoverageOnHover ?? true,
              disableClusteringAtZoom: clusterOpts.disableClusteringAtZoom,
              animate: clusterOpts.animateAddingMarkers ?? true,
            });
            p?.markers?.forEach((marker) => {
              const m = L.marker(marker.position);
              bindMarkerContent(m, marker, htmlAllowed);
              clusterGroup.addLayer(m);
              markers.push(m);
            });
            mapInstance.addLayer(clusterGroup);
          } catch {
            if (cancelled) return;
            p?.markers?.forEach((marker) => {
              const m = L.marker(marker.position).addTo(mapInstance);
              bindMarkerContent(m, marker, htmlAllowed);
              markers.push(m);
            });
          }
        } else {
          p?.markers?.forEach((marker) => {
            const m = L.marker(marker.position).addTo(mapInstance);
            bindMarkerContent(m, marker, htmlAllowed);
            markers.push(m);
          });
        }

        if (markers.length > 0) {
          allBoundsLayers.push(...markers);
        }

        // ─── GeoJSON (v3.1.0) ───────────────────────
        if (p?.geojson) {
          const geoLayer = addGeoJSONLayer(
            mapInstance,
            L,
            p.geojson,
            p.geojsonStyle,
            p.popup,
            htmlAllowed,
            // A getter, not a value: popups read the current locale when they
            // open. Tracking the locale here would re-run this effect, which is
            // not idempotent (layer control, PMTiles layer, view reset).
            () => strings.locale
          );
          allBoundsLayers.push(geoLayer);
        }

        // ─── Named layers (v3.1.0) ──────────────────
        if (p?.layers && p.layers.length > 0) {
          const overlays: Record<string, any> = {};

          for (const layerDef of p.layers) {
            const geoLayer = addGeoJSONLayer(
              mapInstance,
              L,
              layerDef.geojson,
              layerDef.style || p?.geojsonStyle,
              layerDef.popup || p?.popup,
              htmlAllowed,
              () => strings.locale
            );

            overlays[popupSafeText(String(layerDef.name), htmlAllowed)!] = geoLayer;
            allBoundsLayers.push(geoLayer);

            // Respect initial visibility
            if (layerDef.visible === false) {
              mapInstance.removeLayer(geoLayer);
            }
          }

          // Add layer control if multiple layers
          if (Object.keys(overlays).length > 1) {
            L.control.layers(null, overlays, { collapsed: true }).addTo(mapInstance);
          }
        }

        // ─── PMTiles (v3.1.0) ────────────────────────
        setPmtilesError(null);
        if (p?.pmtiles) {
          try {
            // Keep the namespace import visible to the host bundler. A
            // vite-ignore bare specifier cannot resolve in production browsers.
            const module = await import('protomaps-leaflet');
            if (cancelled) return;
              const protomaps = (module as { default?: typeof module }).default ?? module;
            if (typeof protomaps?.leafletLayer !== 'function') {
              throw new Error('The optional protomaps-leaflet peer does not expose leafletLayer().');
            }
            const pmConfig = p.pmtiles;

            const paintRules =
              pmConfig.paintRules?.map((rule) => ({
                dataLayer: rule.dataLayer,
                symbolizer: new (protomaps as any)[
                  rule.symbolizer === 'polygon'
                    ? 'PolygonSymbolizer'
                    : rule.symbolizer === 'line'
                      ? 'LineSymbolizer'
                      : 'CircleSymbolizer'
                ]({
                  fill: rule.color || '#3388ff',
                  stroke: rule.color || '#333',
                  width: rule.width ?? 1,
                  opacity: rule.opacity ?? 0.6,
                }),
              })) || [];

            const labelRules =
              pmConfig.labelRules?.map((rule) => ({
                dataLayer: rule.dataLayer,
                symbolizer: new (protomaps as any).TextSymbolizer({
                  label_props: [rule.textField],
                  fontSize: rule.fontSize ?? 12,
                }),
              })) || [];

            const pmLayer = (protomaps as any).leafletLayer({
              url: pmConfig.url,
              attribution: attributionSafeHtml(pmConfig.attribution, htmlAllowed),
              paintRules,
              labelRules,
              maxZoom: pmConfig.maxZoom,
              minZoom: pmConfig.minZoom,
            });

            pmLayer.addTo(mapInstance);
          } catch (e) {
            if (cancelled) return;
            // P1.3 — do NOT fail silently. Keep the base map, but surface a
            // visible notice and report a renderer error via telemetry. The
            // most common cause is the optional `protomaps-leaflet` peer not
            // being installed.
            const detail = e instanceof Error ? e.message : String(e);
            // English diagnostic for logs and telemetry (P7); the visible
            // banner reads the localized `mapPmtilesUnavailable` key.
            const diagnostic =
              'PMTiles layer unavailable — the optional "protomaps-leaflet" ' +
              'peer dependency failed to load or render.';
            console.warn('[MCP-UI] ' + diagnostic, e);
            setPmtilesError(strings.mapPmtilesUnavailable);
            telemetry?.dispatch({
              type: 'render:error',
              errorMessage: `${diagnostic} (${detail})`,
              id: props.component?.id ?? '',
              componentType: 'map',
              ts: Date.now(),
            });
          }
        }

        // ─── Fit bounds ─────────────────────────────
        if (p?.fitBounds && allBoundsLayers.length > 0) {
          const group = L.featureGroup(allBoundsLayers);
          const bounds = group.getBounds();
          if (bounds.isValid()) {
            mapInstance.fitBounds(bounds.pad(0.1));
          }
        } else if (p?.center) {
          mapInstance.setView(p.center, p.zoom || mapInstance.getZoom());
        }
      } catch (err) {
        if (cancelled) return;
        // Fallback ladder (P2.5): a Leaflet drawing failure degrades to
        // the coordinate table below instead of a blank/partial map.
        const message = err instanceof Error ? err.message : strings.mapRenderError;
        setError(message);
        telemetry?.dispatch({
          type: 'render:error',
          errorMessage: message,
          id: props.component?.id ?? '',
          componentType: 'map',
          ts: Date.now(),
        });
      }
    }
    })().catch((err) => {
      if (cancelled) return;
      setError(err instanceof Error ? err.message : strings.mapRenderError);
    });
    return () => { cancelled = true; };
  });

  // Cleanup
  onCleanup(() => {
    if (mapInstance) {
      mapInstance.remove();
      mapInstance = null;
    }
  });

  return (
    <ExpandableWrapper
      title={strings.mapTitle}
      copyData={mapToGeoJSON(params())}
      copyLabel={strings.mapCopy}
      toolbarVariant={props.toolbarVariant}
      onExpandedChange={setSelfExpanded}
    >
      <div
        class={`w-full bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden ${params()?.className || ''} ${
          isExpanded() ? 'flex-1 min-h-0 flex flex-col' : ''
        }`}
      >
        <Show when={error()}>
          {/* Fallback ladder (P2.5): degrade to a coordinate table
                        rather than a bare error string. */}
          <div class="p-3">
            <DegradedFallback
              message={formatMCPUIString(strings.mapRenderFailed, { error: String(error()) })}
              caption={strings.mapDegradedCaption}
              {...mapToDegradedTable(params() ?? {}, {
                type: strings.degradedColType,
                lat: strings.degradedColLat,
                lng: strings.degradedColLng,
                info: strings.degradedColInfo,
                marker: strings.degradedMarker,
                feature: strings.degradedFeature,
              })}
            />
          </div>
        </Show>
        <Show when={!error()}>
          {/* P1.3 — visible notice when the PMTiles overlay fails but the
                        base map is still usable. */}
          <Show when={pmtilesError()}>
            <div
              role="alert"
              class="m-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-700/50 dark:bg-amber-900/20 dark:text-amber-200"
            >
              {pmtilesError()} {strings.mapBaseMapStillShown}
            </div>
          </Show>
          {/* Leaflet owns additional classes on this element. Expansion only
              changes our explicit styles, never its engine-owned class list. */}
          <div
            ref={mapContainer}
            style={
              isExpanded()
                ? { height: '100%', width: '100%', 'z-index': 0, flex: '1 1 0%', 'min-height': 0 }
                : { height: params()?.height || '400px', width: '100%', 'z-index': 0 }
            }
            class="relative z-0"
          />
        </Show>
      </div>
    </ExpandableWrapper>
  );
};
