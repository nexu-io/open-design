/**
 * Fail-closed AMR media task observer bound to a verified workspace membership (OPEND-7941).
 *
 * - Coalesces concurrent cold-cache membership + AMR identity lookups per `(workspaceId, userId)`
 *   (singleflight) while honoring each caller's `AbortSignal` independently.
 * - Uses bounded O(1) LRU eviction instead of full-map clears to prevent pod-wide stampedes.
 * - Keeps local TTL short (`15s`) so it never stacks another 60s on top of `AmrIdentityClient`'s
 *   Redis cache while still absorbing bursty turn polls.
 * - Returns `null` only for definitive missing/inactive/mismatched identities; transient DB or
 *   AMR identity errors reject so the caller's backoff and circuit breaker can retry safely
 *   without issuing any AMR media task request.
 */
import { setProcessWorkspaceDefaultMediaModelsResolver } from '../../gateway/cloud/pilot/workspace-defaults.ts';
import type { CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import type { AmrIdentityClient } from '../auth/amr-identity.ts';
import type { AuthStore } from '../auth/store.ts';
import { createWorkspaceDefaultMediaModelsResolver } from './workspace-default-media-models.ts';
import type {
  GatewayCallContext,
  GatewayMediaTaskEndpoint,
  GatewayObservedMediaTask,
  PlatformModelGateway,
} from './model-gateway.ts';

export type CloudBridgeMediaObserver = (
  owner: CloudDataOwner,
  input: { endpoint: GatewayMediaTaskEndpoint; remoteTaskId: string; signal?: AbortSignal },
) => Promise<GatewayObservedMediaTask | null>;

let activeCloudBridgeMediaObserver: CloudBridgeMediaObserver | undefined;

export function bindCloudBridgeMediaObserver(input: {
  enabled: boolean;
  authStore: Pick<AuthStore, 'findMembership'> & Partial<Pick<AuthStore, 'findWorkspaceById'>>;
  amrIdentity?: Pick<AmrIdentityClient, 'lookupIdentity'>;
  gateway: Pick<PlatformModelGateway, 'observeMediaTask'> & Partial<Pick<PlatformModelGateway, 'listMediaModels' | 'getBillingSummary'>>;
}): void {
  activeCloudBridgeMediaObserver =
    input.enabled && input.amrIdentity && input.gateway.observeMediaTask
      ? createCloudBridgeMediaObserver({
          authStore: input.authStore,
          amrIdentity: input.amrIdentity,
          observeMediaTask: input.gateway.observeMediaTask.bind(input.gateway),
        })
      : undefined;
  setProcessWorkspaceDefaultMediaModelsResolver(
    input.enabled && input.authStore.findWorkspaceById && input.gateway.listMediaModels && input.gateway.getBillingSummary
      ? createWorkspaceDefaultMediaModelsResolver({
          authStore: {
            findMembership: input.authStore.findMembership.bind(input.authStore),
            findWorkspaceById: input.authStore.findWorkspaceById.bind(input.authStore),
          },
          amrIdentity: input.amrIdentity,
          gateway: {
            listMediaModels: input.gateway.listMediaModels.bind(input.gateway),
            getBillingSummary: input.gateway.getBillingSummary.bind(input.gateway),
          },
        })
      : undefined,
  );
}

export const delegatedCloudBridgeMediaObserver: CloudBridgeMediaObserver = (owner, input) =>
  activeCloudBridgeMediaObserver ? activeCloudBridgeMediaObserver(owner, input) : Promise.resolve(null);

export const CLOUD_MEDIA_OBSERVER_IDENTITY_TTL_MS = 15_000;
export const CLOUD_MEDIA_OBSERVER_CACHE_LIMIT = 500;

function createAbortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) return signal.reason;
  const err = new Error('Media observation aborted');
  err.name = 'AbortError';
  return err;
}

function awaitWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(createAbortError(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      value => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      error => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

function evictExpiredAndLru(
  cache: Map<string, { ctx: GatewayCallContext; expiresAt: number }>,
  nowMs: number,
  maxEntries: number,
): void {
  if (cache.size < maxEntries) return;
  for (const [key, entry] of cache.entries()) {
    if (nowMs >= entry.expiresAt) {
      cache.delete(key);
    }
  }
  while (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

export function createCloudBridgeMediaObserver(deps: {
  authStore: Pick<AuthStore, 'findMembership'>;
  amrIdentity: Pick<AmrIdentityClient, 'lookupIdentity'>;
  observeMediaTask: NonNullable<PlatformModelGateway['observeMediaTask']>;
  now?: () => number;
  identityTtlMs?: number;
  cacheLimit?: number;
}): CloudBridgeMediaObserver {
  const now = deps.now ?? (() => Date.now());
  const identityTtlMs = Math.max(1_000, Math.floor(deps.identityTtlMs ?? CLOUD_MEDIA_OBSERVER_IDENTITY_TTL_MS));
  const cacheLimit = Math.max(1, Math.floor(deps.cacheLimit ?? CLOUD_MEDIA_OBSERVER_CACHE_LIMIT));
  const identityCache = new Map<string, { ctx: GatewayCallContext; expiresAt: number }>();
  const inFlightLookups = new Map<string, Promise<GatewayCallContext | null>>();

  const resolveContext = (owner: CloudDataOwner): Promise<GatewayCallContext | null> => {
    const cacheKey = `${owner.workspaceId}:${owner.userId}`;
    const currentNow = now();
    const cached = identityCache.get(cacheKey);
    if (cached && currentNow < cached.expiresAt) {
      // Refresh LRU recency in insertion-ordered Map.
      identityCache.delete(cacheKey);
      identityCache.set(cacheKey, cached);
      return Promise.resolve(cached.ctx);
    }
    if (cached) {
      identityCache.delete(cacheKey);
    }

    const existingFlight = inFlightLookups.get(cacheKey);
    if (existingFlight) {
      return existingFlight;
    }

    const lookupPromise = (async (): Promise<GatewayCallContext | null> => {
      // Let DB or AMR-identity service errors reject so callers retry with backoff rather than
      // treating transient outages as permanent workspace revocations.
      const membership = await deps.authStore.findMembership(owner.workspaceId, owner.userId);
      const expectedWsId = membership?.workspace.externalWorkspaceId?.trim();
      const oidcSub = membership?.user.oidcSub?.trim();
      if (!membership || !expectedWsId || !oidcSub) {
        return null;
      }

      const lookup = await deps.amrIdentity.lookupIdentity(oidcSub, { externalWorkspaceId: expectedWsId });
      if (
        lookup.kind !== 'ok'
        || lookup.data.active !== true
        || lookup.data.workspace?.workspaceId !== expectedWsId
        || !lookup.data.workspace.workspaceMemberId?.trim()
        || !lookup.data.workspace.role
      ) {
        return null;
      }

      const ctx: GatewayCallContext = {
        workspaceId: owner.workspaceId,
        externalWorkspaceId: lookup.data.workspace.workspaceId,
        externalUserId: lookup.data.authUserId,
        appUserId: lookup.data.appUserId,
        amrWorkspaceMemberId: lookup.data.workspace.workspaceMemberId,
        amrWorkspaceRole: lookup.data.workspace.role,
        amrWorkspaceLifecycleState: lookup.data.workspace.lifecycleState,
      };
      const writeNow = now();
      evictExpiredAndLru(identityCache, writeNow, cacheLimit);
      identityCache.set(cacheKey, {
        ctx,
        expiresAt: writeNow + identityTtlMs,
      });
      return ctx;
    })().finally(() => {
      if (inFlightLookups.get(cacheKey) === lookupPromise) {
        inFlightLookups.delete(cacheKey);
      }
    });

    inFlightLookups.set(cacheKey, lookupPromise);
    return lookupPromise;
  };

  return async (owner, input) => {
    if (input.signal?.aborted) {
      throw createAbortError(input.signal);
    }

    const ctx = await awaitWithAbort(resolveContext(owner), input.signal);
    if (input.signal?.aborted) {
      throw createAbortError(input.signal);
    }
    if (!ctx) {
      return null;
    }

    return deps.observeMediaTask(
      { ...ctx, ...(input.signal ? { signal: input.signal } : {}) },
      { endpoint: input.endpoint, remoteTaskId: input.remoteTaskId },
    );
  };
}
