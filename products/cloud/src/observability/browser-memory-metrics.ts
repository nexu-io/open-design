import { Counter } from 'prom-client';
import {
  ALLOWED_BROWSER_MEMORY_DOMAINS_BY_SURFACE,
  BROWSER_MEMORY_PRODUCT_DOMAINS,
  BROWSER_MEMORY_SIGNALS,
  BROWSER_MEMORY_SURFACES,
  isAllowedBrowserMemorySignalTuple,
  isBrowserMemoryProductDomain,
  isBrowserMemorySignal,
  isBrowserMemorySurface,
  type BrowserMemoryProductDomain,
  type BrowserMemorySignal,
  type BrowserMemorySurface,
} from '../../packages/observability/memory.ts';
import { METRIC_NAME_PREFIX, metricsRegistry } from './metrics.ts';

export {
  ALLOWED_BROWSER_MEMORY_DOMAINS_BY_SURFACE,
  BROWSER_MEMORY_PRODUCT_DOMAINS,
  BROWSER_MEMORY_SIGNALS,
  BROWSER_MEMORY_SURFACES,
  isAllowedBrowserMemorySignalTuple,
  isBrowserMemoryProductDomain,
  isBrowserMemorySignal,
  isBrowserMemorySurface,
  type BrowserMemoryProductDomain,
  type BrowserMemorySignal,
  type BrowserMemorySurface,
};

/**
 * Low-cardinality browser memory pressure & suspected leak signal counter.
 * Strictly bounded to `(signal, product_domain, surface)` tuples (< 30 total series);
 * never includes `route`, `user_id`, `session_id`, or `project_id`.
 */
export const browserMemorySignalsTotal = new Counter({
  name: `${METRIC_NAME_PREFIX}browser_memory_signals_total`,
  help: 'Total allowlisted browser memory pressure and suspected leak signals by signal, product_domain, and surface.',
  labelNames: ['signal', 'product_domain', 'surface'] as const,
  registers: [metricsRegistry],
});

const INITIALIZED_MEMORY_SIGNAL_SURFACES: readonly BrowserMemorySurface[] = [
  'studio_shell',
  'opentv_iframe',
];

export function initBrowserMemorySignals(): void {
  for (const surface of INITIALIZED_MEMORY_SIGNAL_SURFACES) {
    for (const productDomain of ALLOWED_BROWSER_MEMORY_DOMAINS_BY_SURFACE[surface]) {
      for (const signal of BROWSER_MEMORY_SIGNALS) {
        browserMemorySignalsTotal.inc(
          { signal, product_domain: productDomain, surface },
          0,
        );
      }
    }
  }
}

export function recordBrowserMemorySignal(params: {
  signal: BrowserMemorySignal;
  product_domain: BrowserMemoryProductDomain;
  surface: BrowserMemorySurface;
}): boolean {
  if (!isAllowedBrowserMemorySignalTuple(params.signal, params.product_domain, params.surface)) {
    return false;
  }
  browserMemorySignalsTotal.inc({
    signal: params.signal,
    product_domain: params.product_domain,
    surface: params.surface,
  });
  return true;
}
