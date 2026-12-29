import { pricingClient } from './pricing-client.ts';
import {
  parseCorouterModelsContent,
  PRISM_COROUTER_MODELS_RESOURCE_ID,
  resolvePricingPrismEnv,
  type GoPricingRow,
  type PricingPrismEnv,
} from '../../../packages/opentv-shared/prism-pricing.ts';

// Public reference catalog from Prism CMS (`corouterModels`). Never use these display prices for settlement.
export type { GoPricingRow };

const CACHE_TTL_MS = 3_600_000;
const ERROR_BACKOFF_MS = 60_000;

export interface GoPricingSnapshot {
  rows: GoPricingRow[];
  imageMicrosBySlug: Record<string, number>;
  version: string | null;
  source: 'prism' | 'fallback';
}

interface CacheEntry {
  expires: number;
  snapshot: GoPricingSnapshot;
}

const caches = new Map<string, CacheEntry>();
const pendingRequests = new Map<string, Promise<GoPricingSnapshot>>();

export function resetGoPricingCache(): void {
  caches.clear();
  pendingRequests.clear();
}

export async function goPricingWithMeta(options?: {
  environment?: PricingPrismEnv;
  resourceId?: string;
}): Promise<GoPricingSnapshot> {
  const environment = options?.environment ?? resolvePricingPrismEnv();
  const resourceId = options?.resourceId?.trim() || PRISM_COROUTER_MODELS_RESOURCE_ID;

  if (environment === 'off') {
    return { rows: [], imageMicrosBySlug: {}, version: null, source: 'fallback' };
  }

  const cacheKey = `${environment}:${resourceId}`;
  const existing = caches.get(cacheKey);
  if (existing && existing.expires > Date.now()) {
    return existing.snapshot;
  }

  const inflight = pendingRequests.get(cacheKey);
  if (inflight) return inflight;

  const client = pricingClient(environment);

  const promise = (async (): Promise<GoPricingSnapshot> => {
    try {
      const result = await client.resource(resourceId, {
        locale: 'en',
        parse: parseCorouterModelsContent,
      });
      const snapshot: GoPricingSnapshot = {
        rows: result.data.rows,
        imageMicrosBySlug: result.data.imageMicrosBySlug,
        version: result.meta.version,
        source: 'prism',
      };
      caches.set(cacheKey, { snapshot, expires: Date.now() + CACHE_TTL_MS });
      return snapshot;
    } catch {
      const fallback: GoPricingSnapshot = existing?.snapshot ?? {
        rows: [],
        imageMicrosBySlug: {},
        version: null,
        source: 'fallback',
      };
      caches.set(cacheKey, { snapshot: fallback, expires: Date.now() + ERROR_BACKOFF_MS });
      return fallback;
    }
  })().finally(() => {
    pendingRequests.delete(cacheKey);
  });

  pendingRequests.set(cacheKey, promise);
  return promise;
}

export async function goPricing(): Promise<GoPricingRow[]> {
  const snapshot = await goPricingWithMeta();
  return snapshot.rows;
}
