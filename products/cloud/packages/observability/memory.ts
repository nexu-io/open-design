/**
 * Zero-dependency browser memory sampling and suspected-leak monitor shared across
 * OpenGame Studio shell (`studio_shell`) and embedded OpenTV Studio (`opentv_iframe`).
 */

import {
  ALLOWED_BROWSER_MEMORY_DOMAINS_BY_SURFACE,
  ALLOWED_DOMAIN_SETS_BY_SURFACE,
  BROWSER_MEMORY_PRODUCT_DOMAINS,
  BROWSER_MEMORY_SESSION_AGE_BUCKETS,
  BROWSER_MEMORY_SIGNALS,
  BROWSER_MEMORY_SURFACES,
  isAllowedBrowserMemorySignalTuple,
  isBrowserMemoryProductDomain,
  isBrowserMemorySignal,
  isBrowserMemorySurface,
  resolveMemorySessionAgeBucket,
  sanitizeMemoryRouteTemplate,
  type BrowserMemoryApiStatus,
  type BrowserMemoryProductDomain,
  type BrowserMemorySample,
  type BrowserMemorySessionAgeBucket,
  type BrowserMemorySignal,
  type BrowserMemorySignalPayload,
  type BrowserMemorySnapshot,
  type BrowserMemorySurface,
} from './memory-contract.ts';

export {
  ALLOWED_BROWSER_MEMORY_DOMAINS_BY_SURFACE,
  BROWSER_MEMORY_PRODUCT_DOMAINS,
  BROWSER_MEMORY_SESSION_AGE_BUCKETS,
  BROWSER_MEMORY_SIGNALS,
  BROWSER_MEMORY_SURFACES,
  isAllowedBrowserMemorySignalTuple,
  isBrowserMemoryProductDomain,
  isBrowserMemorySignal,
  isBrowserMemorySurface,
  resolveMemorySessionAgeBucket,
  sanitizeMemoryRouteTemplate,
  type BrowserMemoryApiStatus,
  type BrowserMemoryProductDomain,
  type BrowserMemorySample,
  type BrowserMemorySessionAgeBucket,
  type BrowserMemorySignal,
  type BrowserMemorySignalPayload,
  type BrowserMemorySnapshot,
  type BrowserMemorySurface,
};

export const DEFAULT_MEMORY_SAMPLE_INTERVAL_MS = 60_000;
export const DEFAULT_MEMORY_INITIAL_DELAY_MS = 5_000;
export const DEFAULT_MEMORY_SAMPLE_RATE = 0.1;
export const DEFAULT_MEMORY_SIGNAL_ENDPOINT = '/cloud-api/tracking/memory-signal';

export const MEMORY_DELTA_WINDOW_MS = 5 * 60_000;
export const MEMORY_PRESSURE_UTILIZATION_PCT = 75;
export const MEMORY_PRESSURE_HEAP_MB = 1024;
export const MEMORY_PRESSURE_CONSECUTIVE_SAMPLES = 2;
export const MEMORY_LEAK_WINDOW_MS = 10 * 60_000;
export const MEMORY_LEAK_HEAP_DELTA_MB = 250;
export const MEMORY_LEAK_DOM_DELTA = 5000;

const BYTES_PER_MIB = 1024 * 1024;
const MAX_HISTORY_POINTS = 32;
const MIN_LEAK_STRICT_INCREASES = 2;
const SYNTHETIC_COOKIE_NAMES = new Set(['od_synthetic', 'is_synthetic']);

export interface PerformanceMemoryLike {
  readonly usedJSHeapSize?: number;
  readonly totalJSHeapSize?: number;
  readonly jsHeapSizeLimit?: number;
}
export interface MemoryMonitorPerformanceLike { readonly memory?: PerformanceMemoryLike | null }
export interface MediaElementLike {
  readonly src?: string;
  readonly currentSrc?: string;
  readonly readyState?: number;
  readonly srcObject?: unknown;
  getAttribute?(name: string): string | null;
}
export interface MemoryMonitorDocumentLike {
  readonly hidden?: boolean;
  readonly cookie?: string;
  getElementsByTagName?(qualifiedName: string): ArrayLike<unknown>;
  querySelectorAll?(selectors: string): ArrayLike<unknown>;
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}
export interface MemoryMonitorNavigatorLike {
  readonly webdriver?: boolean;
  readonly doNotTrack?: string | null;
  readonly globalPrivacyControl?: boolean;
}
export interface MemoryMonitorWindowLike {
  readonly self?: unknown;
  readonly top?: unknown;
  readonly doNotTrack?: string | null;
  readonly location?: { readonly search?: string } | null;
  readonly __OD_SYNTHETIC__?: unknown;
  readonly __playwright__binding__?: unknown;
  readonly __pwInitScripts?: unknown;
  readonly Cypress?: unknown;
  readonly __nightmare?: unknown;
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}
export type MemorySignalFetchLike = (
  input: string,
  init?: {
    readonly method?: string;
    readonly credentials?: 'omit';
    readonly keepalive?: boolean;
    readonly headers?: Record<string, string>;
    readonly body?: string;
  },
) => Promise<unknown>;

export interface InstallBrowserMemoryMonitorOptions {
  readonly surface: BrowserMemorySurface;
  readonly getProductDomain: () => BrowserMemoryProductDomain;
  readonly getRouteTemplate: () => string;
  readonly embedded?: boolean | (() => boolean);
  readonly sampleRate?: number;
  readonly intervalMs?: number;
  readonly initialDelayMs?: number;
  readonly deltaWindowMs?: number;
  readonly leakWindowMs?: number;
  readonly isAllowed?: () => boolean;
  readonly onSample?: (sample: BrowserMemorySample) => void;
  readonly onThresholdSignal?: (payload: BrowserMemorySignalPayload) => void;
  readonly win?: MemoryMonitorWindowLike | null;
  readonly doc?: MemoryMonitorDocumentLike | null;
  readonly nav?: MemoryMonitorNavigatorLike | null;
  readonly perf?: MemoryMonitorPerformanceLike | null;
  readonly now?: () => number;
  readonly random?: () => number;
  readonly setTimeoutImpl?: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimeoutImpl?: (id: ReturnType<typeof setTimeout>) => void;
}

interface HistoryPoint {
  readonly activeMs: number;
  readonly usedJsHeapMb?: number;
  readonly domNodes: number;
}

let latestMemorySnapshot: BrowserMemorySnapshot | null = null;
let activeMonitorStop: (() => void) | null = null;

const isTruthyFlag = (raw: string | null | undefined): boolean => {
  const normalized = raw?.trim().toLowerCase();
  return normalized === '1' || normalized === 'true';
};

const readGlobal = <T>(key: string): T | null =>
  typeof globalThis !== 'undefined' && key in globalThis
    ? ((globalThis as unknown as Record<string, T | undefined>)[key] ?? null)
    : null;

function hasSyntheticSearchParam(search: string | undefined): boolean {
  if (!search) return false;
  try {
    return new URLSearchParams(search).getAll('is_synthetic').some(isTruthyFlag);
  } catch {
    // fail-open: malformed search strings are treated as non-synthetic
    return false;
  }
}

function hasSyntheticCookie(cookieHeader: string | undefined): boolean {
  if (!cookieHeader) return false;
  return cookieHeader.split(';').some((pair) => {
    const eq = pair.indexOf('=');
    return eq > 0 && SYNTHETIC_COOKIE_NAMES.has(pair.slice(0, eq).trim().toLowerCase()) && isTruthyFlag(pair.slice(eq + 1));
  });
}

export function isBrowserMemoryCollectionBlocked(env?: {
  readonly win?: MemoryMonitorWindowLike | null;
  readonly doc?: MemoryMonitorDocumentLike | null;
  readonly nav?: MemoryMonitorNavigatorLike | null;
}): boolean {
  const win = env && 'win' in env ? env.win : readGlobal<MemoryMonitorWindowLike>('window');
  const doc = env && 'doc' in env ? env.doc : readGlobal<MemoryMonitorDocumentLike>('document');
  const nav = env && 'nav' in env ? env.nav : readGlobal<MemoryMonitorNavigatorLike>('navigator');
  try {
    if (nav?.webdriver === true || nav?.doNotTrack === '1' || win?.doNotTrack === '1' || nav?.globalPrivacyControl === true) {
      return true;
    }
    if (win) {
      if (
        win.__OD_SYNTHETIC__ === true || '__playwright__binding__' in win ||
        '__pwInitScripts' in win || 'Cypress' in win || '__nightmare' in win ||
        hasSyntheticSearchParam(win.location?.search)
      ) {
        return true;
      }
    }
    if (hasSyntheticCookie(doc?.cookie)) return true;
  } catch {
    // fail-open: restricted browser globals must not break telemetry gating
  }
  return false;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

function readChromiumHeap(perf: MemoryMonitorPerformanceLike | null) {
  try {
    const mem = perf?.memory;
    if (!mem || typeof mem !== 'object') return { memory_api: 'unsupported' as const };
    const { usedJSHeapSize: used, totalJSHeapSize: total, jsHeapSizeLimit: limit } = mem;
    if (
      typeof used !== 'number' || !Number.isFinite(used) || used < 0 ||
      typeof total !== 'number' || !Number.isFinite(total) || total < 0 ||
      typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0
    ) {
      return { memory_api: 'unsupported' as const };
    }
    return {
      memory_api: 'chromium_performance_memory' as const,
      used_js_heap_mb: round1(used / BYTES_PER_MIB),
      total_js_heap_mb: round1(total / BYTES_PER_MIB),
      js_heap_limit_mb: round1(limit / BYTES_PER_MIB),
      heap_utilization_pct: Math.min(100, Math.max(0, round1((used / limit) * 100))),
    };
  } catch {
    // fail-open: unsupported or restricted performance.memory degrades cleanly
    return { memory_api: 'unsupported' as const };
  }
}

function isMediaElementActive(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const el = raw as MediaElementLike;
  try {
    if (typeof el.currentSrc === 'string' && el.currentSrc.trim().length > 0) return true;
    if (typeof el.readyState === 'number' && Number.isFinite(el.readyState) && el.readyState > 0) return true;
    if (el.srcObject) return true;
    const rawAttr = typeof el.getAttribute === 'function' ? el.getAttribute('src') : null;
    if (typeof rawAttr === 'string') return rawAttr.trim().length > 0;
    return typeof el.src === 'string' && el.src.trim().length > 0;
  } catch {
    // fail-open: unreadable media element properties are treated as inactive
    return false;
  }
}

function countActiveMedia(list: ArrayLike<unknown>): number {
  let active = 0;
  for (let i = 0; i < list.length; i += 1) {
    if (isMediaElementActive(list[i])) active += 1;
  }
  return active;
}

function readDomResidency(doc: MemoryMonitorDocumentLike | null) {
  if (!doc) return { dom_nodes: 0, media_elements: 0, active_media_elements: 0, canvas_elements: 0 };
  try {
    const byTag = typeof doc.getElementsByTagName === 'function' ? (t: string) => doc.getElementsByTagName!(t) : null;
    const byQuery = typeof doc.querySelectorAll === 'function' ? (s: string) => doc.querySelectorAll!(s) : null;
    const domNodes = byTag ? byTag('*').length : byQuery ? byQuery('*').length : 0;
    const canvasElements = byTag ? byTag('canvas').length : byQuery ? byQuery('canvas').length : 0;
    let mediaCount = 0;
    let activeMediaCount = 0;
    if (byTag) {
      const videos = byTag('video');
      const audios = byTag('audio');
      mediaCount = videos.length + audios.length;
      activeMediaCount = countActiveMedia(videos) + countActiveMedia(audios);
    } else if (byQuery) {
      const media = byQuery('video, audio');
      mediaCount = media.length;
      activeMediaCount = countActiveMedia(media);
    }
    return {
      dom_nodes: Math.max(0, Math.floor(domNodes)),
      media_elements: Math.max(0, Math.floor(mediaCount)),
      active_media_elements: Math.max(0, Math.floor(activeMediaCount)),
      canvas_elements: Math.max(0, Math.floor(canvasElements)),
    };
  } catch {
    // fail-open: DOM query errors degrade to zero residency counts without breaking sampling
    return { dom_nodes: 0, media_elements: 0, active_media_elements: 0, canvas_elements: 0 };
  }
}

function findWindowBaseIndex(
  history: readonly HistoryPoint[],
  latestActiveMs: number,
  windowMs: number,
  toleranceMs: number,
): number {
  const cutoff = latestActiveMs - Math.max(0, windowMs - toleranceMs);
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i]!.activeMs <= cutoff) return i;
  }
  return -1;
}

function hasSustainedMonotonicGrowth(values: readonly number[], minNetDelta: number): boolean {
  if (values.length < 3) return false;
  let strictIncreases = 0;
  for (let i = 1; i < values.length; i += 1) {
    if (values[i]! < values[i - 1]!) return false;
    if (values[i]! > values[i - 1]!) strictIncreases += 1;
  }
  return strictIncreases >= MIN_LEAK_STRICT_INCREASES && values[values.length - 1]! - values[0]! >= minNetDelta;
}

function isSuspectedLeak(history: readonly HistoryPoint[], leakWindowMs: number, toleranceMs: number): boolean {
  if (history.length < 3) return false;
  const baseIdx = findWindowBaseIndex(history, history[history.length - 1]!.activeMs, leakWindowMs, toleranceMs);
  if (baseIdx < 0) return false;
  const slice = history.slice(baseIdx);
  if (slice.length < 3) return false;
  if (slice.every((p) => typeof p.usedJsHeapMb === 'number')) {
    if (hasSustainedMonotonicGrowth(slice.map((p) => p.usedJsHeapMb as number), MEMORY_LEAK_HEAP_DELTA_MB)) {
      return true;
    }
  }
  return hasSustainedMonotonicGrowth(slice.map((p) => p.domNodes), MEMORY_LEAK_DOM_DELTA);
}

function resolveEmbeddedFlag(embeddedOption: boolean | (() => boolean) | undefined, win: MemoryMonitorWindowLike | null): boolean {
  try {
    if (typeof embeddedOption === 'function') return Boolean(embeddedOption());
    if (typeof embeddedOption === 'boolean') return embeddedOption;
    return Boolean(win && win.self !== undefined && win.top !== undefined && win.self !== win.top);
  } catch {
    // fail-open: cross-origin frame access checks default to non-embedded
    return false;
  }
}

export function installBrowserMemoryMonitor(options: InstallBrowserMemoryMonitorOptions): () => void {
  activeMonitorStop?.();
  activeMonitorStop = null;

  const win = 'win' in options ? (options.win ?? null) : readGlobal<MemoryMonitorWindowLike>('window');
  const doc = 'doc' in options ? (options.doc ?? null) : readGlobal<MemoryMonitorDocumentLike>('document');
  const nav = 'nav' in options ? (options.nav ?? null) : readGlobal<MemoryMonitorNavigatorLike>('navigator');
  const perf = 'perf' in options ? (options.perf ?? null) : readGlobal<MemoryMonitorPerformanceLike>('performance');
  const now = options.now ?? (() => Date.now());
  const random = options.random ?? Math.random;
  const setTimeoutFn = options.setTimeoutImpl ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimeoutFn = options.clearTimeoutImpl ?? ((id) => clearTimeout(id));

  if (!win || !doc || isBrowserMemoryCollectionBlocked({ win, doc, nav })) return () => {};

  const surface: BrowserMemorySurface = isBrowserMemorySurface(options.surface) ? options.surface : 'studio_shell';
  const intervalMs = typeof options.intervalMs === 'number' && Number.isFinite(options.intervalMs) && options.intervalMs >= 100
    ? Math.floor(options.intervalMs) : DEFAULT_MEMORY_SAMPLE_INTERVAL_MS;
  const initialDelayMs = typeof options.initialDelayMs === 'number' && Number.isFinite(options.initialDelayMs) && options.initialDelayMs >= 0
    ? Math.floor(options.initialDelayMs) : DEFAULT_MEMORY_INITIAL_DELAY_MS;
  const deltaWindowMs = typeof options.deltaWindowMs === 'number' && Number.isFinite(options.deltaWindowMs) && options.deltaWindowMs > 0
    ? Math.floor(options.deltaWindowMs) : MEMORY_DELTA_WINDOW_MS;
  const leakWindowMs = typeof options.leakWindowMs === 'number' && Number.isFinite(options.leakWindowMs) && options.leakWindowMs > 0
    ? Math.floor(options.leakWindowMs) : MEMORY_LEAK_WINDOW_MS;
  const rawRate = typeof options.sampleRate === 'number' && Number.isFinite(options.sampleRate)
    ? Math.min(1, Math.max(0, options.sampleRate)) : DEFAULT_MEMORY_SAMPLE_RATE;
  const sampledForTracert = rawRate > 0 && (rawRate >= 1 || random() < rawRate);
  const windowToleranceMs = Math.min(5_000, Math.floor(intervalMs / 4));

  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let accumulatedActiveMs = 0;
  let visibleSinceMs: number | null = null;
  let hasTakenInitialSample = false;
  let consecutiveHighPressure = 0;
  const history: HistoryPoint[] = [];
  const emittedSignals = new Set<BrowserMemorySignal>();

  const currentActiveMs = () =>
    visibleSinceMs === null ? accumulatedActiveMs : accumulatedActiveMs + Math.max(0, now() - visibleSinceMs);

  function pause(): void {
    if (timer !== null) {
      clearTimeoutFn(timer);
      timer = null;
    }
    if (visibleSinceMs !== null) {
      accumulatedActiveMs += Math.max(0, now() - visibleSinceMs);
      visibleSinceMs = null;
    }
  }

  function resolveDomain(): BrowserMemoryProductDomain {
    try {
      const candidate = options.getProductDomain();
      if (isBrowserMemoryProductDomain(candidate)) return candidate;
    } catch {
      // fail-open: domain resolver failures fall back to bounded 'other' bucket
    }
    return 'other';
  }

  function resolveRoute(): string {
    try {
      return sanitizeMemoryRouteTemplate(options.getRouteTemplate());
    } catch {
      // fail-open: route resolver failures fall back to bounded 'other' template
      return 'other';
    }
  }

  function emitSignalOnce(signal: BrowserMemorySignal, productDomain: BrowserMemoryProductDomain): void {
    if (emittedSignals.has(signal)) return;
    emittedSignals.add(signal);
    const normalizedDomain: BrowserMemoryProductDomain = ALLOWED_DOMAIN_SETS_BY_SURFACE[surface].has(productDomain)
      ? productDomain : surface === 'opentv_iframe' ? 'tv' : 'other';
    try {
      options.onThresholdSignal?.({ signal, product_domain: normalizedDomain, surface });
    } catch {
      // fail-open: threshold callbacks must never break the page or timer loop
    }
  }

  function collectSample(): void {
    if (disposed || doc?.hidden) return;
    if (isBrowserMemoryCollectionBlocked({ win, doc, nav })) {
      latestMemorySnapshot = null;
      stop();
      return;
    }
    try {
      if (options.isAllowed && !options.isAllowed()) return;
    } catch {
      // fail-open: consent gate failures skip this sample safely
      return;
    }

    const activeMs = currentActiveMs();
    const heap = readChromiumHeap(perf);
    const dom = readDomResidency(doc);
    history.push({
      activeMs,
      ...(heap.used_js_heap_mb !== undefined ? { usedJsHeapMb: heap.used_js_heap_mb } : {}),
      domNodes: dom.dom_nodes,
    });
    const maxRetainedMs = Math.max(leakWindowMs * 2, deltaWindowMs * 2, intervalMs * 20);
    while (history.length > MAX_HISTORY_POINTS || (history.length > 2 && activeMs - history[0]!.activeMs > maxRetainedMs)) {
      history.shift();
    }

    let heapDelta5mMb: number | undefined;
    if (heap.used_js_heap_mb !== undefined) {
      const base5mIdx = findWindowBaseIndex(history, activeMs, deltaWindowMs, windowToleranceMs);
      const baseHeap = base5mIdx >= 0 ? history[base5mIdx]!.usedJsHeapMb : undefined;
      if (typeof baseHeap === 'number') heapDelta5mMb = round1(heap.used_js_heap_mb - baseHeap);
    }

    const productDomain = resolveDomain();
    const sample: BrowserMemorySample = Object.freeze({
      memory_api: heap.memory_api,
      ...(heap.used_js_heap_mb !== undefined ? { used_js_heap_mb: heap.used_js_heap_mb } : {}),
      ...(heap.total_js_heap_mb !== undefined ? { total_js_heap_mb: heap.total_js_heap_mb } : {}),
      ...(heap.js_heap_limit_mb !== undefined ? { js_heap_limit_mb: heap.js_heap_limit_mb } : {}),
      ...(heap.heap_utilization_pct !== undefined ? { heap_utilization_pct: heap.heap_utilization_pct } : {}),
      ...(heapDelta5mMb !== undefined ? { heap_delta_5m_mb: heapDelta5mMb } : {}),
      dom_nodes: dom.dom_nodes,
      media_elements: dom.media_elements,
      active_media_elements: dom.active_media_elements,
      canvas_elements: dom.canvas_elements,
      product_domain: productDomain,
      surface,
      route_template: resolveRoute(),
      session_age_bucket: resolveMemorySessionAgeBucket(activeMs),
      embedded: resolveEmbeddedFlag(options.embedded, win),
    });

    latestMemorySnapshot = Object.freeze({ ...sample, session_age_min: Math.floor(activeMs / 60_000) });

    if (sampledForTracert && options.onSample) {
      try {
        options.onSample(sample);
      } catch {
        // fail-open: sample sink failures must never disrupt monitor lifecycle
      }
    }

    const isHighPressure =
      heap.memory_api === 'chromium_performance_memory' &&
      ((heap.heap_utilization_pct !== undefined && heap.heap_utilization_pct >= MEMORY_PRESSURE_UTILIZATION_PCT) ||
        (heap.used_js_heap_mb !== undefined && heap.used_js_heap_mb >= MEMORY_PRESSURE_HEAP_MB));
    if (isHighPressure) {
      consecutiveHighPressure += 1;
      if (consecutiveHighPressure >= MEMORY_PRESSURE_CONSECUTIVE_SAMPLES) emitSignalOnce('memory_pressure_high', productDomain);
    } else {
      consecutiveHighPressure = 0;
    }

    if (!emittedSignals.has('memory_leak_suspected') && isSuspectedLeak(history, leakWindowMs, windowToleranceMs)) {
      emitSignalOnce('memory_leak_suspected', productDomain);
    }
  }

  function scheduleNext(delayMs: number): void {
    if (disposed || doc?.hidden || timer !== null) return;
    timer = setTimeoutFn(() => {
      timer = null;
      hasTakenInitialSample = true;
      collectSample();
      if (!disposed && !doc?.hidden) scheduleNext(intervalMs);
    }, delayMs);
  }

  function resume(): void {
    if (disposed || doc?.hidden) return;
    if (visibleSinceMs === null) visibleSinceMs = now();
    if (timer !== null) return;
    if (!hasTakenInitialSample && initialDelayMs <= 0) {
      hasTakenInitialSample = true;
      collectSample();
      if (!disposed && !doc?.hidden) scheduleNext(intervalMs);
      return;
    }
    scheduleNext(hasTakenInitialSample ? intervalMs : initialDelayMs);
  }

  const onVisibilityChange = () => {
    if (disposed) return;
    if (doc.hidden) pause();
    else resume();
  };

  function stop(): void {
    if (disposed) return;
    disposed = true;
    pause();
    try {
      doc?.removeEventListener?.('visibilitychange', onVisibilityChange);
      win?.removeEventListener?.('pagehide', stop);
    } catch {
      // fail-open: listener cleanup errors on unload must never throw
    }
    if (activeMonitorStop === stop) activeMonitorStop = null;
  }

  try {
    doc.addEventListener?.('visibilitychange', onVisibilityChange);
    win.addEventListener?.('pagehide', stop);
  } catch {
    // fail-open: continue even if listener registration is restricted
  }

  activeMonitorStop = stop;
  if (!doc.hidden) resume();
  return stop;
}

export function getLatestMemorySnapshot(): BrowserMemorySnapshot | null {
  return latestMemorySnapshot;
}

export function attachBrowserMemoryContext<T extends { contexts?: Record<string, unknown> }>(
  event: T | null,
): T | null {
  if (!event) return null;
  const snapshot = latestMemorySnapshot;
  if (!snapshot) return event;
  event.contexts = { ...event.contexts, browser_memory: { ...snapshot } };
  return event;
}

export function attachBrowserMemoryContextToResult<
  T extends { contexts?: Record<string, unknown> },
>(result: T | null | PromiseLike<T | null>): T | null | PromiseLike<T | null> {
  if (!result || !latestMemorySnapshot) return result;
  if (typeof (result as PromiseLike<T | null>).then === 'function') {
    return (result as PromiseLike<T | null>).then(attachBrowserMemoryContext);
  }
  return attachBrowserMemoryContext(result as T);
}

export function sendBrowserMemorySignal(
  payload: BrowserMemorySignalPayload,
  options: { readonly endpoint?: string; readonly fetchImpl?: MemorySignalFetchLike } = {},
): void {
  if (!isAllowedBrowserMemorySignalTuple(payload.signal, payload.product_domain, payload.surface)) return;
  const fetchFn = options.fetchImpl ?? readGlobal<MemorySignalFetchLike>('fetch');
  if (typeof fetchFn !== 'function') return;
  try {
    void Promise.resolve(
      fetchFn(options.endpoint ?? DEFAULT_MEMORY_SIGNAL_ENDPOINT, {
        method: 'POST',
        credentials: 'omit',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          signal: payload.signal,
          product_domain: payload.product_domain,
          surface: payload.surface,
        }),
      }),
    ).catch(() => {
      // fail-open: memory signal beacons are best-effort and must never disturb user workflows
    });
  } catch {
    // fail-open: synchronous transport failures must never propagate
  }
}

export function resetBrowserMemoryMonitorForTests(): void {
  activeMonitorStop?.();
  activeMonitorStop = null;
  latestMemorySnapshot = null;
}
