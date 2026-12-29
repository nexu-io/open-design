import { gameFetch } from '../gameHostBoundary/api';
import { listAssetsCached } from '../motion/assetClient';
import { assetAttachments } from './composerCatalog';
import { useCloudAccountEpoch, useCloudDisklessMode, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { brandCatalogFile, type BrandCatalog } from '../../../shared/brand-catalog';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { Modality } from '../../../shared/gateway';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { fetchWorkspaceResources, subscribeSuperAgentCacheOwner, superAgentCacheOwner } from './superAgentClient';

export const PAGE_BATCH_SIZE = 24;

type ResourceListState =
  | { status: 'loading' | 'error' }
  | { status: 'ready'; items: SuperAgentResourceAttachment[]; total: number; nextOffset: number | null; pageError?: boolean };

const loadingResources: ResourceListState = { status: 'loading' };

function brandCatalogEntryToAttachment(entry: BrandCatalog['entries'][number]): SuperAgentResourceAttachment {
  return {
    id: `catalog:${entry.id}`,
    kind: 'brand-kit',
    title: entry.name,
    subtitle: `${entry.category} · Official Brand Kit`,
    previewUrl: brandCatalogFile(entry.id, 'style-cover.svg'),
    swatches: entry.sample?.colors?.slice(0, 5) ?? entry.colors?.slice(0, 5),
    tags: entry.tags,
  };
}

async function loadPublicBrandKits(signal: AbortSignal): Promise<SuperAgentResourceAttachment[]> {
  const res = await gameFetch('/motion-api/brand-kits/catalog', { signal });
  if (!res.ok) return [];
  const data = (await res.json()) as Partial<BrandCatalog> | null;
  const entries = Array.isArray(data?.entries) ? data.entries : [];
  return entries.map(brandCatalogEntryToAttachment);
}

export function useWorkspaceResourceList(
  kind: 'asset' | 'brand-kit' | null,
  enabled: boolean,
  modality?: Modality,
  query = '',
  locale?: string,
) {
  const cloud = useCloudDisklessMode();
  const cloudGuest = useIsKnownCloudGuest();
  // The shell keeps this workspace mounted, so a guest that signs in (or a user who signs out
  // in place) only re-reads these private lists when the account epoch or workspace owner changes.
  const accountEpoch = useCloudAccountEpoch();
  const cacheOwner = useSyncExternalStore(subscribeSuperAgentCacheOwner, superAgentCacheOwner, superAgentCacheOwner);
  const key = JSON.stringify([kind, modality, query, locale, cloudGuest, accountEpoch, cacheOwner]);
  const initial: { key: string; state: ResourceListState; offset: number; attempt: number } = {
    key, state: loadingResources, offset: 0, attempt: 0,
  };
  const [request, setRequest] = useState(initial);
  const { state, offset, attempt } = request.key === key ? request : initial;
  if (request.key !== key) setRequest(initial);
  const loadingMore = state.status === 'ready' && offset > 0 && state.nextOffset === offset && !state.pageError;

  useEffect(() => {
    if (!enabled || !kind) return;
    // A confirmed guest owns no private workspace assets or personal brand kits: return empty assets
    // without touching `/resources`, and load only the public official Brand Kit catalog when needed.
    if (cloudGuest) {
      if (kind !== 'brand-kit') {
        setRequest(previous => previous.key !== key ? previous : {
          ...previous,
          offset: 0,
          state: { status: 'ready', items: [], total: 0, nextOffset: null },
        });
        return;
      }
      setRequest(previous => previous.key !== key ? previous : {
        ...previous,
        offset: 0,
        state: loadingResources,
      });
      const controller = new AbortController();
      void loadPublicBrandKits(controller.signal)
        .then(catalog => {
          const term = query.trim().toLowerCase();
          const items = term ? catalog.filter(item => [item.title, item.subtitle, ...(item.tags ?? [])]
            .some(value => value?.toLowerCase().includes(term))) : catalog;
          if (controller.signal.aborted) return;
          setRequest(previous => previous.key !== key ? previous : {
            ...previous,
            offset: 0,
            state: { status: 'ready', items, total: items.length, nextOffset: null },
          });
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setRequest(previous => previous.key !== key ? previous : {
            ...previous,
            offset: 0,
            state: { status: 'ready', items: [], total: 0, nextOffset: null },
          });
        });
      return () => controller.abort();
    }
    const controller = new AbortController();
    const load = () => {
      // The hosted resource catalog excludes assets. Use the same paged library as the cloud mention menu.
      const page = cloud && kind === 'asset'
        ? listAssetsCached({ modality, query, offset, limit: PAGE_BATCH_SIZE }).then(({ assets, total, nextOffset }) => ({
            items: assetAttachments(assets), assetPage: { total, nextOffset },
          }))
        : fetchWorkspaceResources({
            kind, modality, query, locale, offset, limit: kind === 'asset' ? PAGE_BATCH_SIZE : 1000, signal: controller.signal,
          });
      void page.then(({ items, assetPage }) => {
        if (!Array.isArray(items) || (kind === 'asset' && !assetPage)) throw new Error('Invalid workspace resource list');
        if (controller.signal.aborted) return;
        setRequest(previous => {
          if (previous.key !== key) return previous;
          const prior = offset && previous.state.status === 'ready' ? previous.state.items : [];
          const merged = offset ? [...new Map([...prior, ...items].map(item => [item.id, item])).values()] : items;
          return { ...previous, state: {
            status: 'ready',
            items: merged,
            total: assetPage?.total ?? items.length,
            nextOffset: assetPage?.nextOffset ?? null,
          } };
        });
      }).catch((error: unknown) => {
        if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) return;
        setRequest(previous => previous.key !== key ? previous : {
          ...previous,
          state: offset && previous.state.status === 'ready'
            ? { ...previous.state, pageError: true }
            : { status: 'error' },
        });
      });
    };
    const timer = query && offset === 0 ? setTimeout(load, 160) : undefined;
    if (timer === undefined) load();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [kind, enabled, modality, query, locale, key, offset, attempt, cloud, cloudGuest, accountEpoch, cacheOwner]);

  const loadMore = useCallback(() => {
    if (state.status !== 'ready' || state.nextOffset === null || loadingMore) return;
    const nextOffset = state.nextOffset;
    if (state.pageError) {
      setRequest(previous => ({ ...previous, state: { ...state, pageError: false }, attempt: previous.attempt + 1 }));
      return;
    }
    setRequest(previous => ({ ...previous, offset: nextOffset }));
  }, [loadingMore, state]);

  return {
    state,
    loadingMore,
    loadMore,
    retry: () => {
      setRequest(previous => ({ ...previous, state: loadingResources, offset: 0, attempt: previous.attempt + 1 }));
    },
  };
}
