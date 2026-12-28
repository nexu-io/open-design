import { uploadCloudBlob } from '../../../../../packages/opentv-shared/cloud-upload.ts';
import type { CanvasDocument, EditorTimelineClip } from '../../../../../packages/opentv-shared/types.ts';
import { cloudSignal } from './cloud.ts';
import {
  PROACTIVE_REFRESH_LEAD_MS,
  assetItem,
  cloudAssetId,
  evictSignedCacheEntry,
  flushSignedCache,
  getSignedCache,
  notifySignedCacheListeners,
  seedSignedAssetUrls,
  setSignedCacheEntry,
  signedEntryExpiresAtMs,
  signedUrl,
  type AssetRow,
  type SignedAssetEntry,
} from './cloudAssetCache.ts';
import type { CloudRequest } from './cloudCanvas.ts';
import { putPart } from './transport.ts';

export { assetItem, cloudAssetId, seedSignedAssetUrls, signedUrl, type AssetRow };

type Bound = { blobSha256: string; asset?: AssetRow };

export async function upload(request: CloudRequest, file: Blob, projectId?: string): Promise<Bound> {
  const signal = cloudSignal();
  if (!signal) throw new Error('Invalid cloud upload');
  return uploadCloudBlob<Bound>(request, putPart, signal, file, projectId);
}

// Keep temporary bearer URLs out of the persisted graph and undo history.
export async function signAssets(request: CloudRequest, projectId: string, ids: string[], refresh = false) {
  const signal = cloudSignal();
  if (!signal) return;
  const cache = getSignedCache(signal);
  const pending = [...new Set(ids.map(cloudAssetId))].filter(
    id => id && !/^(?:https?:|data:|blob:)/i.test(id) && (refresh || !signedUrl(projectId, id)),
  );
  if (refresh && pending.length > 0) {
    for (const id of pending) evictSignedCacheEntry(cache, projectId, id, { persist: false, notify: false });
    flushSignedCache(cache);
  }
  for (let i = 0; i < pending.length; i += 100) {
    signal.throwIfAborted();
    const assetIds = pending.slice(i, i + 100);
    let urls: Record<string, SignedAssetEntry> | undefined;
    try {
      const response = await request<{ urls: Record<string, SignedAssetEntry> }>('/assets/sign', {
        method: 'POST', signal, body: JSON.stringify({ projectId, assetIds }),
      });
      urls = response.urls;
    } catch (error) {
      if (signal.aborted || refresh) throw error;
      // Background batch signing must continue signing remaining chunks even if one chunk is missing.
      continue;
    }
    signal.throwIfAborted();
    let wrote = false;
    for (const [id, value] of Object.entries(urls ?? {})) {
      setSignedCacheEntry(cache, projectId, id, value, { persist: false, notify: false });
      wrote = true;
    }
    if (wrote) {
      flushSignedCache(cache);
      notifySignedCacheListeners();
    }
  }
}

export function collectTimelineClipAssetGroups(
  projectId: string,
  clips: ReadonlyArray<Pick<EditorTimelineClip, 'assetPath' | 'sourceProjectId'>>,
  target = new Map<string, string[]>(),
): Map<string, string[]> {
  for (const clip of clips) {
    const rawPath = typeof clip.assetPath === 'string' ? clip.assetPath.trim() : '';
    if (!rawPath || /^(?:https?:|data:|blob:)/i.test(rawPath)) continue;
    const owner = clip.sourceProjectId || projectId;
    if (!owner) continue;
    const list = target.get(owner) ?? [];
    list.push(rawPath);
    target.set(owner, list);
  }
  return target;
}

export async function signTimelineAssets(
  request: CloudRequest,
  projectId: string,
  clips: ReadonlyArray<Pick<EditorTimelineClip, 'assetPath' | 'sourceProjectId'>>,
  refresh = false,
) {
  const groups = collectTimelineClipAssetGroups(projectId, clips);
  if (!groups.size) return;
  await Promise.allSettled([...groups].map(([project, ids]) => signAssets(request, project, ids, refresh)));
}

/**
 * Proactively re-signs only timeline clip assets that are missing or within `leadTimeMs` of
 * expiring (default 90s before S3 expiry, i.e. 30s before `signedUrl()` eviction), keeping
 * video previews, background audio tracks, and non-active timeline thumbnails alive past the
 * 15-minute presigned URL TTL. Any IDs that remain unresolved after signing are added to
 * `failedKeys` so genuinely missing/deleted assets are not repeatedly polled.
 */
export async function refreshExpiringTimelineAssets(
  request: CloudRequest,
  projectId: string,
  clips: ReadonlyArray<Pick<EditorTimelineClip, 'assetPath' | 'sourceProjectId'>>,
  options?: { leadTimeMs?: number; nowMs?: number; failedKeys?: Set<string> },
): Promise<void> {
  const leadTimeMs = options?.leadTimeMs ?? PROACTIVE_REFRESH_LEAD_MS;
  const nowMs = options?.nowMs ?? Date.now();
  const failedKeys = options?.failedKeys;
  const groups = collectTimelineClipAssetGroups(projectId, clips);
  const dueByProject = new Map<string, string[]>();
  for (const [owner, ids] of groups) {
    const due: string[] = [];
    for (const rawId of ids) {
      const normalized = cloudAssetId(rawId);
      if (!normalized || failedKeys?.has(`${owner}:${normalized}`)) continue;
      const expiresAtMs = signedEntryExpiresAtMs(owner, rawId);
      if (expiresAtMs === undefined || expiresAtMs <= nowMs + leadTimeMs) {
        due.push(rawId);
      }
    }
    if (due.length > 0) dueByProject.set(owner, due);
  }
  if (!dueByProject.size) return;
  await Promise.allSettled(
    [...dueByProject].map(async ([owner, ids]) => {
      const signal = cloudSignal();
      if (!signal) return;
      const cache = getSignedCache(signal);
      const uniqueIds = [...new Set(ids.map(cloudAssetId))].filter(Boolean);
      for (let i = 0; i < uniqueIds.length; i += 100) {
        signal.throwIfAborted();
        const assetIds = uniqueIds.slice(i, i + 100);
        try {
          const { urls } = await request<{ urls: Record<string, SignedAssetEntry> }>('/assets/sign', {
            method: 'POST',
            signal,
            body: JSON.stringify({ projectId: owner, assetIds }),
          });
          signal.throwIfAborted();
          let wrote = false;
          for (const id of assetIds) {
            const value = urls?.[id];
            if (value) {
              setSignedCacheEntry(cache, owner, id, value, { persist: false, notify: false });
              failedKeys?.delete(`${owner}:${id}`);
              wrote = true;
            } else {
              failedKeys?.add(`${owner}:${id}`);
            }
          }
          if (wrote) {
            flushSignedCache(cache);
            notifySignedCacheListeners();
          }
        } catch (error) {
          if (signal.aborted) throw error;
          for (const id of assetIds) failedKeys?.add(`${owner}:${id}`);
        }
      }
    }),
  );
}

export async function signCanvases(request: CloudRequest, docs: CanvasDocument[]) {
  const groups = new Map<string, string[]>();
  for (const doc of docs) for (const { data } of doc.nodes) {
    const takeOutputs = (data.takeHistory ?? []).flatMap(take => take.outputAssets ?? []);
    for (const asset of [...data.inputAssets ?? [], ...data.outputAssets ?? [], ...takeOutputs]) {
      const project = asset.sourceProjectId || doc.projectId;
      const ids = groups.get(project) ?? [];
      ids.push(asset.relativePath || asset.id);
      groups.set(project, ids);
    }
    if (data.editorTimeline?.clips?.length) {
      collectTimelineClipAssetGroups(doc.projectId, data.editorTimeline.clips, groups);
    }
    if (data.editorTimeline?.lastRenderedAssetPath) {
      const ids = groups.get(doc.projectId) ?? [];
      ids.push(data.editorTimeline.lastRenderedAssetPath);
      groups.set(doc.projectId, ids);
    }
  }
  // Missing media must not prevent opening a project or recovering a draft.
  await Promise.allSettled([...groups].map(([project, ids]) => signAssets(request, project, ids)));
}
