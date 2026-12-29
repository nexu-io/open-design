/**
 * Prism CMS loader for channel error catalog with 5-minute TTL cache,
 * strict publication identity verification, and seamless seed.json fallback.
 *
 * Mirrors shared/prism-channel-guides.ts so switching from local seed to a
 * published Prism resource requires zero consumer changes.
 */

import { matchesPrismPublication, prismCatalogUrl } from '../prism-publication.ts';
import { runtimeEnv } from '../runtime-env.ts';
import {
  sanitizeCatalogDocument,
  type ChannelErrorCatalogDocument,
} from './schema.ts';
import seedCatalogJson from './seed.json' with { type: 'json' };

/**
 * Default Prism resource ID slot for the Channel Error Catalog.
 * Override via options.resourceId once the resource is created in Prism CMS.
 */
const CHANNEL_ERROR_CATALOG_RESOURCE_ID = '00000000-0000-4000-8000-000000008148';

export type LoadedChannelErrorCatalog = {
  resourceId: string;
  environment: 'dev' | 'prod';
  source: 'prism' | 'seed-fallback';
  publicationId?: string;
  catalog: ChannelErrorCatalogDocument;
};

type PrismErrorCatalogPublication = {
  resourceId: string;
  environment: string;
  channel: string;
  publicationId: string;
  defaultLocale?: string;
  content: unknown;
};

const PUBLICATION_ID_PATTERN = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const CACHE_TTL_MS = 5 * 60_000;
const FETCH_TIMEOUT_MS = 8_000;
const MAX_CATALOG_BYTES = 2 * 1024 * 1024;

const SEED_CATALOG: ChannelErrorCatalogDocument =
  sanitizeCatalogDocument(seedCatalogJson) ?? {
    schemaVersion: 1,
    defaultLocale: 'en-US',
    entries: {},
  };

let cachedEntry:
  | { key: string; publicationId: string; catalog: ChannelErrorCatalogDocument; expiresAt: number }
  | undefined;

function resolvePrismEnvironment(explicit?: 'dev' | 'prod'): 'dev' | 'prod' {
  if (explicit === 'dev' || explicit === 'prod') return explicit;
  const configured = (runtimeEnv.raw('prismEnv') ?? 'prod').trim().toLowerCase();
  return configured === 'dev' || configured === 'prod' ? configured : 'prod';
}

function mergeWithSeed(remote: ChannelErrorCatalogDocument): ChannelErrorCatalogDocument {
  return {
    schemaVersion: remote.schemaVersion,
    updatedAt: remote.updatedAt ?? SEED_CATALOG.updatedAt,
    defaultLocale: remote.defaultLocale,
    entries: {
      ...SEED_CATALOG.entries,
      ...remote.entries,
    },
  };
}

async function fetchErrorCatalogPublication(
  environment: 'dev' | 'prod',
  resourceId: string,
  fetchImpl: typeof fetch,
): Promise<{ publicationId: string; catalog: ChannelErrorCatalogDocument }> {
  const url = prismCatalogUrl(environment, resourceId);
  const response = await fetchImpl(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Prism channel-error-catalog HTTP ${response.status}`);
  }
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > MAX_CATALOG_BYTES) {
    throw new Error('Prism channel-error-catalog payload too large');
  }
  const pub = JSON.parse(text) as PrismErrorCatalogPublication;
  if (
    !pub
    || !matchesPrismPublication(pub, environment, resourceId)
    || !PUBLICATION_ID_PATTERN.test(pub.publicationId)
  ) {
    throw new Error('Invalid Prism channel-error-catalog publication identity');
  }
  const sanitized = sanitizeCatalogDocument(pub.content);
  if (!sanitized) {
    throw new Error('Invalid Prism channel-error-catalog content schema');
  }
  return {
    publicationId: pub.publicationId,
    catalog: mergeWithSeed(sanitized),
  };
}

export function getSeedChannelErrorCatalog(): ChannelErrorCatalogDocument {
  return SEED_CATALOG;
}

export async function loadChannelErrorCatalog(options: {
  environment?: 'dev' | 'prod';
  resourceId?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
} = {}): Promise<LoadedChannelErrorCatalog> {
  const environment = resolvePrismEnvironment(options.environment);
  const resourceId = options.resourceId?.trim() || CHANNEL_ERROR_CATALOG_RESOURCE_ID;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const cacheKey = `${environment}:${resourceId}`;

  if (cachedEntry && cachedEntry.key === cacheKey && cachedEntry.expiresAt > now()) {
    return {
      resourceId,
      environment,
      source: 'prism',
      publicationId: cachedEntry.publicationId,
      catalog: cachedEntry.catalog,
    };
  }

  try {
    const loaded = await fetchErrorCatalogPublication(environment, resourceId, fetchImpl);
    cachedEntry = {
      key: cacheKey,
      publicationId: loaded.publicationId,
      catalog: loaded.catalog,
      expiresAt: now() + CACHE_TTL_MS,
    };
    return {
      resourceId,
      environment,
      source: 'prism',
      publicationId: loaded.publicationId,
      catalog: loaded.catalog,
    };
  } catch {
    // fail-open: live Prism publication may be unpublished or unreachable; fall back to local seed catalog
    return {
      resourceId,
      environment,
      source: 'seed-fallback',
      catalog: SEED_CATALOG,
    };
  }
}

export function resetChannelErrorCatalogCacheForTests(): void {
  cachedEntry = undefined;
}
