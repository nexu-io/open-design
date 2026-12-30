/**
 * Pure contracts, bounded allowlists, and zero-PII route/session helpers for
 * `@openmotion/observability/memory`. Zero dependencies and pure structural types.
 */

export const BROWSER_MEMORY_PRODUCT_DOMAINS = [
  'tv',
  'motion',
  'game',
  'design',
  'agent',
  'explore',
  'other',
] as const;
export type BrowserMemoryProductDomain = (typeof BROWSER_MEMORY_PRODUCT_DOMAINS)[number];

export const BROWSER_MEMORY_SURFACES = [
  'studio_shell',
  'opentv_iframe',
  'share_web',
] as const;
export type BrowserMemorySurface = (typeof BROWSER_MEMORY_SURFACES)[number];

export const BROWSER_MEMORY_SIGNALS = [
  'memory_pressure_high',
  'memory_leak_suspected',
] as const;
export type BrowserMemorySignal = (typeof BROWSER_MEMORY_SIGNALS)[number];

export const BROWSER_MEMORY_SESSION_AGE_BUCKETS = [
  'lt_10m',
  '10_30m',
  '30_60m',
  'gt_60m',
] as const;
export type BrowserMemorySessionAgeBucket = (typeof BROWSER_MEMORY_SESSION_AGE_BUCKETS)[number];

export type BrowserMemoryApiStatus = 'chromium_performance_memory' | 'unsupported';

/**
 * Bounded `(surface -> allowed product_domain[])` matrix keeping total Prometheus
 * `opengame_browser_memory_signals_total` cardinality provably < 30 (max 24 series).
 */
export const ALLOWED_BROWSER_MEMORY_DOMAINS_BY_SURFACE: Readonly<
  Record<BrowserMemorySurface, readonly BrowserMemoryProductDomain[]>
> = Object.freeze({
  studio_shell: BROWSER_MEMORY_PRODUCT_DOMAINS,
  opentv_iframe: ['tv'] as const,
  share_web: ['design', 'game', 'motion', 'other'] as const,
});

export interface BrowserMemorySample {
  readonly memory_api: BrowserMemoryApiStatus;
  readonly used_js_heap_mb?: number;
  readonly total_js_heap_mb?: number;
  readonly js_heap_limit_mb?: number;
  readonly heap_utilization_pct?: number;
  readonly heap_delta_5m_mb?: number;
  readonly dom_nodes: number;
  readonly media_elements: number;
  readonly active_media_elements: number;
  readonly canvas_elements: number;
  readonly product_domain: BrowserMemoryProductDomain;
  readonly surface: BrowserMemorySurface;
  readonly route_template: string;
  readonly session_age_bucket: BrowserMemorySessionAgeBucket;
  readonly embedded: boolean;
}

export interface BrowserMemorySnapshot extends BrowserMemorySample {
  readonly session_age_min: number;
}

export interface BrowserMemorySignalPayload {
  readonly signal: BrowserMemorySignal;
  readonly product_domain: BrowserMemoryProductDomain;
  readonly surface: BrowserMemorySurface;
}

const MAX_ROUTE_TEMPLATE_LENGTH = 120;
const PRODUCT_DOMAIN_SET = new Set<string>(BROWSER_MEMORY_PRODUCT_DOMAINS);
const SURFACE_SET = new Set<string>(BROWSER_MEMORY_SURFACES);
const SIGNAL_SET = new Set<string>(BROWSER_MEMORY_SIGNALS);

export const ALLOWED_DOMAIN_SETS_BY_SURFACE: Readonly<
  Record<BrowserMemorySurface, ReadonlySet<string>>
> = {
  studio_shell: new Set<string>(ALLOWED_BROWSER_MEMORY_DOMAINS_BY_SURFACE.studio_shell),
  opentv_iframe: new Set<string>(ALLOWED_BROWSER_MEMORY_DOMAINS_BY_SURFACE.opentv_iframe),
  share_web: new Set<string>(ALLOWED_BROWSER_MEMORY_DOMAINS_BY_SURFACE.share_web),
};

const SAFE_ROUTE_TEMPLATE_RE =
  /^(?:other|\/(?:(?:[a-z0-9][a-z0-9_-]*|:[a-z0-9_]+|\*)(?:\/(?:[a-z0-9][a-z0-9_-]*|:[a-z0-9_]+|\*)){0,7})?)$/;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export function isBrowserMemorySignal(value: unknown): value is BrowserMemorySignal {
  return typeof value === 'string' && SIGNAL_SET.has(value);
}

export function isBrowserMemoryProductDomain(value: unknown): value is BrowserMemoryProductDomain {
  return typeof value === 'string' && PRODUCT_DOMAIN_SET.has(value);
}

export function isBrowserMemorySurface(value: unknown): value is BrowserMemorySurface {
  return typeof value === 'string' && SURFACE_SET.has(value);
}

export function isAllowedBrowserMemorySignalTuple(
  signal: unknown,
  productDomain: unknown,
  surface: unknown,
): boolean {
  if (
    !isBrowserMemorySignal(signal) ||
    !isBrowserMemoryProductDomain(productDomain) ||
    !isBrowserMemorySurface(surface)
  ) {
    return false;
  }
  return ALLOWED_DOMAIN_SETS_BY_SURFACE[surface].has(productDomain);
}

export function resolveMemorySessionAgeBucket(activeMs: number): BrowserMemorySessionAgeBucket {
  const safeMs = Number.isFinite(activeMs) && activeMs > 0 ? activeMs : 0;
  if (safeMs < 10 * 60_000) return 'lt_10m';
  if (safeMs < 30 * 60_000) return '10_30m';
  if (safeMs < 60 * 60_000) return '30_60m';
  return 'gt_60m';
}

export function sanitizeMemoryRouteTemplate(raw: unknown): string {
  if (typeof raw !== 'string') return 'other';
  const stripped = raw.trim().split(/[?#]/, 1)[0]?.replace(/\/{2,}/g, '/') ?? '';
  if (!stripped) return '/';
  const normalized = stripped.length > 1 && stripped.endsWith('/') ? stripped.slice(0, -1) : stripped;
  const lowered = normalized.toLowerCase();
  if (lowered.length > MAX_ROUTE_TEMPLATE_LENGTH || UUID_RE.test(lowered)) {
    return 'other';
  }
  return SAFE_ROUTE_TEMPLATE_RE.test(lowered) ? lowered : 'other';
}
