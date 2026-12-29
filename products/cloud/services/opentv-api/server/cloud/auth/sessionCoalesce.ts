import { createHmac, randomBytes } from 'node:crypto';
import type { Context } from 'hono';
import type { WorkspaceActor } from '../../../../../packages/opentv-shared/cloud-contracts.ts';
import type { CloudCatalogModelEntry } from '../pilot/media.ts';
import { IdentityResolutionError, type IdentityResolver, type ResolvedIdentity } from './identityResolver.ts';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const DEFAULT_SESSION_CACHE_TTL_MS = 5_000;
const MAX_SESSION_CACHE_TTL_MS = 30_000;
const DEFAULT_SESSION_CACHE_MAX_ENTRIES = 1_024;
const DEFAULT_TOUCH_TTL_MS = 60_000;
const DEFAULT_TOUCH_MAX_ENTRIES = 4_096;
const DEFAULT_CATALOG_CACHE_TTL_MS = 30_000;
const DEFAULT_CATALOG_CACHE_MAX_ENTRIES = 256;

export interface CoalesceIdentityResolverOptions {
  /** Short read-only TTL cache in ms (default 5000ms; 0 disables TTL cache while preserving in-flight dedup). */
  readonly cacheTtlMs?: number;
  /** Maximum cached read entries before FIFO/LRU eviction. */
  readonly maxEntries?: number;
  /** Secret key for HMAC-hashing credential cache keys (ephemeral random key if omitted). */
  readonly secretKey?: string;
  /** Clock override for deterministic unit tests. */
  readonly now?: () => number;
}

export function resolveSessionCacheTtlMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.OPENTV_SESSION_CACHE_TTL_MS?.trim();
  if (!raw) return DEFAULT_SESSION_CACHE_TTL_MS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_SESSION_CACHE_TTL_MS;
  return Math.min(MAX_SESSION_CACHE_TTL_MS, Math.floor(parsed));
}

export function resolveSessionTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.OPENTV_SESSION_RESOLVE_TIMEOUT_MS?.trim();
  if (!raw) return 8_000;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1_000) return 8_000;
  return Math.min(30_000, Math.floor(parsed));
}

export function resolvePgPoolMax(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.PG_POOL_MAX?.trim();
  if (!raw) return 20;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 5) return 20;
  return Math.min(100, Math.floor(parsed));
}

function extractCredentialFingerprintInput(c: Context): { kind: 'cookie' | 'bearer'; raw: string } | null {
  const cookie = c.req.header('cookie')?.trim();
  if (cookie) {
    const omCookieMatch = /(?:^|;\s*)((?:om_session|om_sso_session(?:_[a-f0-9]{32})?)=[^;]+)/.exec(cookie);
    if (omCookieMatch?.[1]) {
      return { kind: 'cookie', raw: omCookieMatch[1] };
    }
  }
  const authorization = c.req.header('authorization')?.trim();
  if (authorization) {
    const bearerMatch = /^Bearer\s+(\S+)$/i.exec(authorization);
    if (bearerMatch?.[1]) {
      return { kind: 'bearer', raw: bearerMatch[1] };
    }
  }
  return null;
}

function cloneResolvedIdentity(value: ResolvedIdentity): ResolvedIdentity {
  return {
    ...value,
    actor: { ...value.actor },
  };
}

function setBounded<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (map.has(key)) map.delete(key);
  while (map.size >= maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  map.set(key, value);
}

/**
 * Wraps an `IdentityResolver` with per-(credential, workspaceId) in-flight coalescing and a
 * short read-only TTL cache (default 5s) so concurrent page-load GET bursts share ONE upstream
 * `POST /api/internal/session/resolve` call instead of causing thundering-herd 503 timeouts.
 *
 * Security invariants:
 * - Mutation requests (POST/PUT/PATCH/DELETE) ALWAYS bypass the read cache and verify live.
 * - Unauthenticated (`null`) and error responses (`403`/`503`) are NEVER cached.
 * - If a live mutation resolve returns `null` or `403`, any cached read entry for that key is evicted immediately.
 */
export function coalesceIdentityResolver(
  inner: IdentityResolver,
  options: CoalesceIdentityResolverOptions = {},
): IdentityResolver {
  const cacheTtlMs = Math.max(0, Math.min(MAX_SESSION_CACHE_TTL_MS, options.cacheTtlMs ?? DEFAULT_SESSION_CACHE_TTL_MS));
  const maxEntries = Math.max(16, options.maxEntries ?? DEFAULT_SESSION_CACHE_MAX_ENTRIES);
  const now = options.now ?? (() => Date.now());
  const hmacKey = options.secretKey?.trim() || randomBytes(32).toString('hex');

  const cache = new Map<string, { expiresAt: number; value: ResolvedIdentity }>();
  const inFlight = new Map<string, Promise<ResolvedIdentity | null>>();

  const deriveKey = (c: Context, workspaceId?: string): string | null => {
    const cred = extractCredentialFingerprintInput(c);
    if (!cred) return null;
    return createHmac('sha256', hmacKey)
      .update(JSON.stringify([cred.kind, cred.raw, workspaceId ?? '']))
      .digest('hex');
  };

  return {
    name: `${inner.name}:coalesced`,
    async resolve(c, requestedWorkspaceId) {
      const key = deriveKey(c, requestedWorkspaceId);
      const isRead = SAFE_METHODS.has(c.req.method.toUpperCase());

      if (!key) {
        return inner.resolve(c, requestedWorkspaceId);
      }

      if (!isRead) {
        try {
          const live = await inner.resolve(c, requestedWorkspaceId);
          if (!live) {
            cache.delete(key);
          } else if (cacheTtlMs > 0) {
            setBounded(cache, key, { expiresAt: now() + cacheTtlMs, value: cloneResolvedIdentity(live) }, maxEntries);
          }
          return live;
        } catch (error) {
          if (error instanceof IdentityResolutionError && error.status === 403) {
            cache.delete(key);
          }
          throw error;
        }
      }

      if (cacheTtlMs > 0) {
        const hit = cache.get(key);
        if (hit && hit.expiresAt > now()) {
          return cloneResolvedIdentity(hit.value);
        }
        if (hit) cache.delete(key);
      }

      const pending = inFlight.get(key);
      if (pending) {
        const shared = await pending;
        return shared ? cloneResolvedIdentity(shared) : null;
      }

      const task = (async (): Promise<ResolvedIdentity | null> => {
        try {
          const resolved = await inner.resolve(c, requestedWorkspaceId);
          if (resolved && cacheTtlMs > 0) {
            setBounded(cache, key, { expiresAt: now() + cacheTtlMs, value: cloneResolvedIdentity(resolved) }, maxEntries);
          }
          return resolved;
        } finally {
          inFlight.delete(key);
        }
      })();

      inFlight.set(key, task);
      const resolved = await task;
      return resolved ? cloneResolvedIdentity(resolved) : null;
    },
  };
}

export interface SessionTouchThrottle {
  touch(key: string, write: () => Promise<void>): Promise<void>;
}

/**
 * Coalesces concurrent `tv_auth_sessions` UPSERTs and throttles redundant 15-minute expiry bumps
 * per `(sessionSha256, authUserId, appUserId, workspaceId)` to at most once per `ttlMs` (default 60s),
 * eliminating Postgres row-lock contention on `tv_auth_sessions` under concurrent page-load bursts.
 */
export function createSessionTouchThrottle(options: {
  readonly ttlMs?: number;
  readonly maxEntries?: number;
  readonly now?: () => number;
} = {}): SessionTouchThrottle {
  const ttlMs = Math.max(0, options.ttlMs ?? DEFAULT_TOUCH_TTL_MS);
  const maxEntries = Math.max(64, options.maxEntries ?? DEFAULT_TOUCH_MAX_ENTRIES);
  const now = options.now ?? (() => Date.now());
  const freshUntil = new Map<string, number>();
  const inFlight = new Map<string, Promise<void>>();

  return {
    async touch(key, write) {
      const ts = now();
      const expiry = freshUntil.get(key);
      if (expiry !== undefined && expiry > ts) return;
      if (expiry !== undefined) freshUntil.delete(key);

      const pending = inFlight.get(key);
      if (pending) return pending;

      const task = (async () => {
        try {
          await write();
          if (ttlMs > 0) {
            setBounded(freshUntil, key, now() + ttlMs, maxEntries);
          }
        } finally {
          inFlight.delete(key);
        }
      })();
      inFlight.set(key, task);
      return task;
    },
  };
}

/**
 * Decorates a cloud `media` adapter's `catalog(actor)` method with short-TTL per-(workspaceId, memberId)
 * caching and in-flight deduplication while preserving error propagation (never caches failures).
 */
export function wrapCachedCatalogMedia<
  T extends { catalog(actor: WorkspaceActor): Promise<CloudCatalogModelEntry[]> },
>(
  inner: T,
  options: {
    readonly ttlMs?: number;
    readonly maxEntries?: number;
    readonly now?: () => number;
  } = {},
): T {
  const ttlMs = Math.max(0, options.ttlMs ?? DEFAULT_CATALOG_CACHE_TTL_MS);
  const maxEntries = Math.max(16, options.maxEntries ?? DEFAULT_CATALOG_CACHE_MAX_ENTRIES);
  const now = options.now ?? (() => Date.now());
  const cache = new Map<string, { expiresAt: number; models: CloudCatalogModelEntry[] }>();
  const inFlight = new Map<string, Promise<CloudCatalogModelEntry[]>>();

  return {
    ...inner,
    async catalog(actor: WorkspaceActor): Promise<CloudCatalogModelEntry[]> {
      const key = `${actor.workspaceId}:${actor.memberId}:${actor.role}:${actor.appUserId ?? ''}`;
      const ts = now();
      const hit = cache.get(key);
      if (hit && hit.expiresAt > ts) {
        return hit.models;
      }
      if (hit) cache.delete(key);

      const pending = inFlight.get(key);
      if (pending) return pending;

      const task = (async () => {
        try {
          const models = await inner.catalog(actor);
          const hasMediaModels = models.some(
            (entry) => entry.modality === 'image' || entry.modality === 'video' || entry.modality === 'audio',
          );
          if (ttlMs > 0 && hasMediaModels) {
            setBounded(cache, key, { expiresAt: now() + ttlMs, models }, maxEntries);
          }
          return models;
        } finally {
          inFlight.delete(key);
        }
      })();
      inFlight.set(key, task);
      return task;
    },
  };
}
