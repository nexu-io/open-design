import type { CapabilityDefinition } from '../../../shared/capability-registry';
import { hasFreeWalletMediaAccess, type GatewayStatus, type Model } from '../../../shared/gateway';
import { isClientCacheEnabled } from '../utils/clientCacheMode';
import { getPrivateSwrIdentity, subscribePrivateCacheInvalidation } from './swrCache';
import { getCachedCloudDisklessMode, getCloudAuthHint } from '../utils/cloudRuntime';

export const GATEWAY_CACHE_TTL_MS = 30_000;
const GATEWAY_SESSION_PREFILL_TTL_MS = 5 * 60_000;
const GATEWAY_SESSION_STORAGE_KEY = 'om_gateway_cache_v1';

export type LoadedGateway = { status: GatewayStatus; models: Model[]; catalogRefreshing?: boolean; mode?: 'opendesign' | 'mock'; capabilities?: CapabilityDefinition[] };

type SessionAuthScope = 'local' | 'guest' | `workspace:${string}`;

type StoredGatewayEntry = {
  value: LoadedGateway;
  expiresAt: number;
  prefillUntil: number;
  cloud: boolean;
  authScope: SessionAuthScope;
};

let cacheGeneration = 0;
let cachedGateway: StoredGatewayEntry | null = null;

export function getGatewayAuthScope(): SessionAuthScope | null {
  if (!getCachedCloudDisklessMode()) return 'local';
  const hint = getCloudAuthHint();
  if (hint === 'guest') return 'guest';
  const identity = hint === 'authenticated' ? getPrivateSwrIdentity() : null;
  return identity ? `workspace:${identity}` : null;
}

function readSessionEntry(): StoredGatewayEntry | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    const raw = window.sessionStorage.getItem(GATEWAY_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredGatewayEntry>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !parsed.value ||
      !Array.isArray(parsed.value.status?.providers) ||
      parsed.value.status.providers.some(provider => !provider || typeof provider.id !== 'string') ||
      !Array.isArray(parsed.value.models) ||
      typeof parsed.prefillUntil !== 'number' ||
      typeof parsed.cloud !== 'boolean' ||
      typeof parsed.authScope !== 'string'
    ) {
      window.sessionStorage.removeItem(GATEWAY_SESSION_STORAGE_KEY);
      return null;
    }
    const cloud = getCachedCloudDisklessMode();
    const authScope = getGatewayAuthScope();
    if (!authScope || parsed.cloud !== cloud || parsed.authScope !== authScope || parsed.prefillUntil <= Date.now()) {
      window.sessionStorage.removeItem(GATEWAY_SESSION_STORAGE_KEY);
      return null;
    }
    // Restored session entries are stale-prefill only (expiresAt: 0) so a full page reload always
    // revalidates against the server in the background while avoiding a Frame-0 skeleton flash.
    return {
      value: parsed.value as LoadedGateway,
      expiresAt: 0,
      prefillUntil: parsed.prefillUntil,
      cloud: parsed.cloud,
      authScope: parsed.authScope,
    };
  } catch {
    return null;
  }
}

function writeSessionEntry(entry: StoredGatewayEntry): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.setItem(GATEWAY_SESSION_STORAGE_KEY, JSON.stringify({
      value: entry.value,
      prefillUntil: entry.prefillUntil,
      cloud: entry.cloud,
      authScope: entry.authScope,
    }));
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

function clearSessionEntry(): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.removeItem(GATEWAY_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage failures.
  }
}

function activeEntry(): StoredGatewayEntry | null {
  if (!isClientCacheEnabled()) return null;
  if (cachedGateway) {
    const cloud = getCachedCloudDisklessMode();
    const authScope = getGatewayAuthScope();
    if (!authScope || cachedGateway.cloud !== cloud || cachedGateway.authScope !== authScope) {
      cachedGateway = null;
      clearSessionEntry();
      return null;
    }
    return cachedGateway;
  }
  const restored = readSessionEntry();
  if (restored) cachedGateway = restored;
  return restored;
}

export function getGatewayCacheGeneration(): number {
  return cacheGeneration;
}

/** Returns the last cached snapshot for metadata consumers, including route resolution. */
export function peekCachedGateway(): LoadedGateway | undefined {
  return activeEntry()?.value;
}

/** Prefill media views without presenting an upgrade gate from stale billing. */
export function peekCachedMediaGateway(): LoadedGateway | undefined {
  const entry = activeEntry();
  // Do not paint an upgrade gate from a previous signed-in cloud billing read.
  // The user's subscription may have changed in the AMR console since that read.
  if (entry?.cloud && entry.authScope.startsWith('workspace:') &&
      entry.value.status.providers.some(provider => provider.mediaEntitlement === 'not-included' && !hasFreeWalletMediaAccess(provider))) {
    return undefined;
  }
  return entry?.value;
}

export function getFreshCachedGateway(options?: { prefetch?: boolean }): LoadedGateway | undefined {
  const entry = activeEntry();
  if (!entry || entry.expiresAt <= Date.now()) return undefined;
  // The cached catalog is useful for visual prefill, not current entitlement.
  // Revalidate authenticated cloud reads (including return-to-tab) with AMR.
  if (entry.cloud && entry.authScope.startsWith('workspace:') && !options?.prefetch) return undefined;
  return entry.value;
}

export function saveCachedGateway(
  value: LoadedGateway,
  generation: number,
  scope = getGatewayAuthScope(),
): void {
  if (!isClientCacheEnabled() || generation !== cacheGeneration || !scope || scope !== getGatewayAuthScope()) return;
  const now = Date.now();
  const entry: StoredGatewayEntry = {
    value,
    expiresAt: now + GATEWAY_CACHE_TTL_MS,
    prefillUntil: now + GATEWAY_SESSION_PREFILL_TTL_MS,
    cloud: getCachedCloudDisklessMode(),
    authScope: scope,
  };
  cachedGateway = entry;
  writeSessionEntry(entry);
}

export function clearGatewayCacheState(): void {
  cacheGeneration++;
  cachedGateway = null;
  clearSessionEntry();
}

subscribePrivateCacheInvalidation(clearGatewayCacheState);
