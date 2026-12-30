import { useEffect, useState } from 'react';
import type { MediaModel } from './models';

export interface VelaMediaModelsResult {
  image: MediaModel[];
  video: MediaModel[];
}

export interface UseVelaMediaModelsOptions {
  workspaceId?: string | null;
  accountKey?: string | number | null;
  enabled?: boolean;
}

const cachedCatalogues = new Map<string, VelaMediaModelsResult>();
const inFlightRequests = new Map<string, Promise<VelaMediaModelsResult>>();

function cacheKeyFor(options?: UseVelaMediaModelsOptions): string {
  const account = options?.accountKey != null ? String(options.accountKey).trim() : '';
  const workspace = options?.workspaceId ? options.workspaceId.trim() : '';
  return `${account}|${workspace}`;
}

export function resetVelaMediaModelsCacheForTests(): void {
  cachedCatalogues.clear();
  inFlightRequests.clear();
}

export async function fetchVelaMediaModels(
  workspaceId?: string | null,
  signal?: AbortSignal,
): Promise<VelaMediaModelsResult> {
  const query = workspaceId?.trim()
    ? `?workspaceId=${encodeURIComponent(workspaceId.trim())}`
    : '';
  const res = await fetch(`/api/media/providers/vela/models${query}`, {
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) {
    throw new Error(`vela media catalog ${res.status}`);
  }
  const payload = (await res.json()) as {
    ok?: unknown;
    image?: unknown;
    video?: unknown;
  };
  if (
    payload?.ok !== true
    || !Array.isArray(payload.image)
    || !Array.isArray(payload.video)
  ) {
    throw new Error('vela media catalog returned unexpected payload');
  }
  const isValidModel = (item: unknown): item is MediaModel =>
    Boolean(item)
    && typeof item === 'object'
    && typeof (item as MediaModel).id === 'string'
    && Boolean((item as MediaModel).id)
    && typeof (item as MediaModel).label === 'string'
    && (item as MediaModel).provider === 'vela';

  return {
    image: payload.image.filter(isValidModel),
    video: payload.video.filter(isValidModel),
  };
}

/**
 * Replace static `vela` seed entries with the live account/workspace list when
 * available (`dynamic !== null`). When `dynamic` is `null` (not loaded yet,
 * signed out, offline, or legacy CLI), keep the static `vela/*` seeds intact.
 */
export function mergeVelaModels(
  base: MediaModel[],
  dynamic: MediaModel[] | null,
): MediaModel[] {
  if (dynamic === null) return base;
  const withoutSeeds = base.filter((model) => model.provider !== 'vela');
  return [...dynamic, ...withoutSeeds];
}

function loadOnce(
  key: string,
  workspaceId?: string | null,
): Promise<VelaMediaModelsResult> {
  const cached = cachedCatalogues.get(key);
  if (cached) return Promise.resolve(cached);
  let pending = inFlightRequests.get(key);
  if (!pending) {
    pending = fetchVelaMediaModels(workspaceId)
      .then((result) => {
        cachedCatalogues.set(key, result);
        return result;
      })
      .finally(() => {
        if (inFlightRequests.get(key) === pending) {
          inFlightRequests.delete(key);
        }
      });
    inFlightRequests.set(key, pending);
  }
  return pending;
}

/**
 * Subscribe to the live Vela (OpenDesign Cloud) image & video model lists.
 * Returns `null` before the first successful fetch or whenever fetching fails,
 * so callers can fall back to the static `vela/*` seed list.
 */
export function useVelaMediaModels(
  options?: UseVelaMediaModelsOptions,
): VelaMediaModelsResult | null {
  const enabled = options?.enabled ?? true;
  const workspaceId = options?.workspaceId ?? null;
  const key = cacheKeyFor(options);
  const [catalogue, setCatalogue] = useState<VelaMediaModelsResult | null>(
    () => (enabled ? cachedCatalogues.get(key) ?? null : null),
  );

  useEffect(() => {
    if (!enabled) {
      setCatalogue(null);
      return;
    }
    const existing = cachedCatalogues.get(key) ?? null;
    setCatalogue(existing);
    if (existing) return;

    let active = true;
    loadOnce(key, workspaceId)
      .then((fetched) => {
        if (active) setCatalogue(fetched);
      })
      .catch(() => {
        if (active) setCatalogue(null);
      });
    return () => {
      active = false;
    };
  }, [enabled, key, workspaceId]);

  return catalogue;
}
