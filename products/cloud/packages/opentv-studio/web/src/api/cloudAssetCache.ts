import type { AssetItem } from '../../../../../packages/opentv-shared/types.ts';
import { classifyDroppedFile } from '../../../../../packages/opentv-shared/asset-drop.ts';
import { cloudScope, cloudSignal } from './cloud.ts';

export type AssetRow = {
  assetId: string;
  projectId: string;
  projectName?: string;
  blobSha256?: string;
  remoteCdnUrl?: string;
  sizeBytes?: string | number;
  createdAt?: string;
  kind?: AssetItem['kind'];
  mimeType?: string;
  name?: string;
  relativePath?: string;
  category?: AssetItem['category'];
  prompt?: string;
  source?: AssetItem['source'];
  canvasId?: string;
  url?: string;
  previewUrl?: string;
};

export type SignedAssetEntry = { url: string; expiresAt: string };

export const SIGNED_ASSET_STORAGE_PREFIX = 'opentv.signedAssets.v1:';
export const SIGNED_URL_SAFETY_BUFFER_MS = 60_000;
export const MAX_PERSISTED_SIGNED_ENTRIES = 300;
const AMZ_DATE_RE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;

const caches = new WeakMap<AbortSignal, Map<string, SignedAssetEntry>>();
const cacheKey = (project: string, id: string) => JSON.stringify([project, id]);

// Lightweight monotonic tick so React views (e.g. VideoEditorWorkbench, EditorPreviewMonitor,
// EditorTimeline) re-evaluate signed URLs immediately when async signing or renewal finishes,
// without forcing unnecessary re-renders on unrelated canvas nodes.
let signedCacheVersion = 0;
const signedCacheListeners = new Set<() => void>();

export function getSignedCacheVersion(): number {
  return signedCacheVersion;
}

export function subscribeSignedAssets(listener: () => void): () => void {
  signedCacheListeners.add(listener);
  return () => {
    signedCacheListeners.delete(listener);
  };
}

export function notifySignedCacheListeners(): void {
  signedCacheVersion += 1;
  for (const listener of signedCacheListeners) {
    try {
      listener();
    } catch {
      // fail-open: one failing subscriber must never block remaining subscribers
    }
  }
}

const ASSET_EXT_ALTERNATION =
  'mp4|m4v|webm|mov|png|jpe?g|webp|gif|avif|heic|heif|mp3|wav|m4a|aac|ogg|flac|srt|vtt|txt|md|json|glb|gltf';
const GENERATED_UUID_EXT_RE = new RegExp(
  `^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:\\.(?:${ASSET_EXT_ALTERNATION}))?$`,
  'i',
);
const CLOUD_ASSET_ID_STRIP_RE = new RegExp(
  `^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\\.(?:${ASSET_EXT_ALTERNATION})$`,
  'i',
);

// Generated media (video/image/audio) have a job UUID as the asset key and an extension display path.
export function cloudAssetId(path: string) {
  return path.replace(CLOUD_ASSET_ID_STRIP_RE, '$1');
}

function isFreshSignedEntry(entry: SignedAssetEntry | undefined, nowMs = Date.now()): entry is SignedAssetEntry {
  if (!entry || typeof entry.url !== 'string' || !/^https:\/\//i.test(entry.url)) return false;
  const expiresMs = Date.parse(entry.expiresAt);
  return Number.isFinite(expiresMs) && expiresMs > nowMs + SIGNED_URL_SAFETY_BUFFER_MS;
}

function storageKeyForWorkspace(workspaceId: string | undefined): string | null {
  if (!workspaceId || !/^[\w-]+$/.test(workspaceId)) return null;
  return SIGNED_ASSET_STORAGE_PREFIX + workspaceId;
}

function readPersistedCache(workspaceId: string | undefined): Map<string, SignedAssetEntry> {
  const map = new Map<string, SignedAssetEntry>();
  const key = storageKeyForWorkspace(workspaceId);
  if (!key || typeof globalThis.sessionStorage === 'undefined') return map;
  try {
    const raw = globalThis.sessionStorage.getItem(key);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return map;
    const nowMs = Date.now();
    for (const item of parsed) {
      if (!Array.isArray(item) || item.length !== 2) continue;
      const [k, entry] = item as [unknown, SignedAssetEntry];
      if (typeof k === 'string' && isFreshSignedEntry(entry, nowMs)) {
        map.set(k, entry);
      }
    }
  } catch {
    // fail-open: corrupt or unavailable sessionStorage simply falls back to in-memory cache
  }
  return map;
}

export function flushSignedCache(cache: Map<string, SignedAssetEntry>, workspaceId?: string) {
  const key = storageKeyForWorkspace(workspaceId ?? cloudScope()?.id);
  if (!key || typeof globalThis.sessionStorage === 'undefined') return;
  const nowMs = Date.now();
  const valid: Array<[string, SignedAssetEntry]> = [];
  for (const [k, entry] of cache) {
    if (isFreshSignedEntry(entry, nowMs)) {
      valid.push([k, entry]);
    } else {
      cache.delete(k);
    }
  }
  const bounded = valid.length > MAX_PERSISTED_SIGNED_ENTRIES
    ? valid.slice(valid.length - MAX_PERSISTED_SIGNED_ENTRIES)
    : valid;
  try {
    if (bounded.length === 0) {
      globalThis.sessionStorage.removeItem(key);
    } else {
      globalThis.sessionStorage.setItem(key, JSON.stringify(bounded));
    }
  } catch {
    // fail-open: QuotaExceededError or private browsing leaves the in-memory cache intact
  }
}

export function getSignedCache(signal: AbortSignal): Map<string, SignedAssetEntry> {
  const existing = caches.get(signal);
  if (existing) return existing;
  const activeScope = cloudScope();
  const workspaceId = activeScope?.controller.signal === signal ? activeScope.id : undefined;
  const created = readPersistedCache(workspaceId);
  caches.set(signal, created);
  return created;
}

export function setSignedCacheEntry(
  cache: Map<string, SignedAssetEntry>,
  project: string,
  id: string,
  entry: SignedAssetEntry,
  options?: { persist?: boolean; notify?: boolean },
) {
  const key = cacheKey(project, cloudAssetId(id));
  // Refresh Map insertion order so bounded sessionStorage persistence keeps most-recent entries.
  cache.delete(key);
  cache.set(key, entry);
  if (options?.persist !== false) {
    flushSignedCache(cache);
  }
  if (options?.notify ?? options?.persist !== false) {
    notifySignedCacheListeners();
  }
}

export function evictSignedCacheEntry(
  cache: Map<string, SignedAssetEntry>,
  project: string,
  id: string,
  options?: { persist?: boolean; notify?: boolean },
) {
  const deleted = cache.delete(cacheKey(project, cloudAssetId(id)));
  if (deleted && options?.persist !== false) {
    flushSignedCache(cache);
  }
  if (deleted && (options?.notify ?? options?.persist !== false)) {
    notifySignedCacheListeners();
  }
}

export function signedUrl(project: string, id: string) {
  const signal = cloudSignal();
  if (!signal) return '';
  const cache = getSignedCache(signal);
  const primaryId = cloudAssetId(id);
  const key = cacheKey(project, primaryId);
  const entry = cache.get(key);
  if (isFreshSignedEntry(entry)) return entry.url;
  if (entry) {
    cache.delete(key);
    flushSignedCache(cache);
  }
  // Directory-prefixed paths (e.g. `assets/<uuid>.mp4` or `remote/<uuid>.mp4`) map to the same
  // immutable generated UUID stored in `tv_project_assets` when exact path lookup misses.
  if (primaryId.includes('/')) {
    const leaf = primaryId.split('/').pop() ?? '';
    const uuidMatch = GENERATED_UUID_EXT_RE.exec(leaf);
    if (uuidMatch) {
      const leafKey = cacheKey(project, uuidMatch[1]);
      const leafEntry = cache.get(leafKey);
      if (isFreshSignedEntry(leafEntry)) return leafEntry.url;
      if (leafEntry) {
        cache.delete(leafKey);
        flushSignedCache(cache);
      }
    }
  }
  return '';
}

export const PROACTIVE_REFRESH_LEAD_MS = SIGNED_URL_SAFETY_BUFFER_MS + 30_000;

/**
 * Returns the parsed expiry timestamp (epoch ms) of a cached signed URL without mutating the
 * cache or notifying subscribers, supporting prefixed generated UUID fallback lookup.
 */
export function signedEntryExpiresAtMs(project: string, id: string): number | undefined {
  const signal = cloudSignal();
  if (!signal) return undefined;
  const cache = getSignedCache(signal);
  const primaryId = cloudAssetId(id);
  const lookup = (candidateId: string): number | undefined => {
    const entry = cache.get(cacheKey(project, candidateId));
    if (!entry || typeof entry.url !== 'string' || !/^https:\/\//i.test(entry.url)) return undefined;
    const ms = Date.parse(entry.expiresAt);
    return Number.isFinite(ms) ? ms : undefined;
  };
  const exact = lookup(primaryId);
  if (exact !== undefined) return exact;
  if (primaryId.includes('/')) {
    const leaf = primaryId.split('/').pop() ?? '';
    const uuidMatch = GENERATED_UUID_EXT_RE.exec(leaf);
    if (uuidMatch) return lookup(uuidMatch[1]);
  }
  return undefined;
}

/**
 * Computes milliseconds until the soonest cached signed URL in `groups` enters its proactive
 * refresh window (`expiresAt - leadTimeMs`), so long-lived views (e.g. VideoEditorWorkbench)
 * can renew all video, audio, and thumbnail URLs BEFORE `signedUrl()` evicts them.
 * Returns `0` if any entry is already due (unless skipped), or `null` if no valid cached entries exist.
 */
export function computeNextSignedRefreshDelayMs(
  groups: ReadonlyMap<string, readonly string[]>,
  options?: { leadTimeMs?: number; nowMs?: number; skipKeys?: ReadonlySet<string> },
): number | null {
  const leadTimeMs = options?.leadTimeMs ?? PROACTIVE_REFRESH_LEAD_MS;
  const nowMs = options?.nowMs ?? Date.now();
  const skipKeys = options?.skipKeys;
  let soonestDelay: number | null = null;
  for (const [project, ids] of groups) {
    for (const rawId of ids) {
      const normalized = cloudAssetId(rawId);
      if (!normalized || skipKeys?.has(`${project}:${normalized}`)) continue;
      const expiresAtMs = signedEntryExpiresAtMs(project, rawId);
      if (expiresAtMs === undefined) {
        return 0;
      }
      const delay = Math.max(0, expiresAtMs - leadTimeMs - nowMs);
      if (soonestDelay === null || delay < soonestDelay) {
        soonestDelay = delay;
      }
    }
  }
  return soonestDelay;
}

function parseSignedUrlExpiresAtIso(url: string, nowMs = Date.now()): string {
  const fallbackMs = 15 * 60_000;
  try {
    const parsed = new URL(url);
    const amzExpires = Number(parsed.searchParams.get('X-Amz-Expires'));
    const expiresSec = Number.isFinite(amzExpires) && amzExpires > 0 ? amzExpires : undefined;
    const amzDate = parsed.searchParams.get('X-Amz-Date');
    const match = amzDate ? AMZ_DATE_RE.exec(amzDate) : null;
    if (match && expiresSec) {
      const signedAtMs = Date.UTC(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
        Number(match[4]),
        Number(match[5]),
        Number(match[6]),
      );
      if (Number.isFinite(signedAtMs)) {
        return new Date(signedAtMs + expiresSec * 1000).toISOString();
      }
    }
    if (expiresSec) {
      return new Date(nowMs + expiresSec * 1000).toISOString();
    }
  } catch {
    // fail-open: malformed URL falls back to default TTL
  }
  return new Date(nowMs + fallbackMs).toISOString();
}

function sameAssetPath(a: string, b: string): boolean {
  try {
    const ua = new URL(a);
    const ub = new URL(b);
    return (
      ua.origin === ub.origin
      && ua.pathname === ub.pathname
      && (ua.searchParams.get('response-content-type') ?? '') === (ub.searchParams.get('response-content-type') ?? '')
    );
  } catch {
    // fail-open: malformed URLs are treated as different so the newer value wins
    return false;
  }
}

/**
 * Seeds the per-workspace signed URL cache from presigned `url`/`previewUrl` already returned by
 * `GET /api/opentv/assets` (or `/projects/:id/assets`), returning only rows that still need
 * an explicit `POST /assets/sign` call. Eliminates N+1 signing storms on large workspaces (OPEND-8412)
 * while preserving still-fresh cached URLs for the same immutable blob path so browser HTTP disk
 * cache stays warm across reloads.
 */
export function seedSignedAssetUrls(rows: readonly AssetRow[]): AssetRow[] {
  const signal = cloudSignal();
  const cache = signal ? getSignedCache(signal) : undefined;
  const unsigned: AssetRow[] = [];
  let wrote = false;
  const nowMs = Date.now();
  for (const row of rows) {
    const candidate = row.url || row.previewUrl || row.remoteCdnUrl;
    if (typeof candidate === 'string' && /^https:\/\//i.test(candidate)) {
      if (cache && row.projectId) {
        const entry: SignedAssetEntry = {
          url: candidate,
          expiresAt: parseSignedUrlExpiresAtIso(candidate, nowMs),
        };
        if (isFreshSignedEntry(entry, nowMs)) {
          const ids = new Set([row.assetId, row.relativePath].filter((v): v is string => Boolean(v)));
          for (const rawId of ids) {
            const existing = cache.get(cacheKey(row.projectId, cloudAssetId(rawId)));
            if (isFreshSignedEntry(existing, nowMs) && sameAssetPath(existing.url, candidate)) {
              continue;
            }
            setSignedCacheEntry(cache, row.projectId, rawId, entry, { persist: false });
            wrote = true;
          }
        }
      }
      continue;
    }
    unsigned.push(row);
  }
  if (cache && wrote) {
    flushSignedCache(cache);
    notifySignedCacheListeners();
  }
  return unsigned;
}

export function assetItem(row: AssetRow, file?: File): AssetItem {
  const leaf = file?.name ?? row.name ?? row.assetId.split('/').pop() ?? row.assetId;
  const size = file?.size ?? (row.sizeBytes !== undefined ? Number(row.sizeBytes) : undefined);
  const mimeType = file?.type || row.mimeType;
  const inferredKind = classifyDroppedFile(leaf, mimeType)?.assetKind;
  const kind: AssetItem['kind'] =
    (row.kind && row.kind !== 'other' ? row.kind : undefined)
    ?? inferredKind
    ?? row.kind
    ?? 'other';
  const candidateUrl = row.url || row.previewUrl || row.remoteCdnUrl;
  const cachedUrl = row.projectId ? signedUrl(row.projectId, row.assetId) : '';
  const resolvedUrl = cachedUrl && candidateUrl && sameAssetPath(cachedUrl, candidateUrl)
    ? cachedUrl
    : (candidateUrl || cachedUrl || undefined);
  return {
    id: row.assetId,
    projectId: row.projectId,
    projectName: row.projectName,
    canvasId: row.canvasId,
    relativePath: row.relativePath || row.assetId,
    name: leaf,
    kind,
    category: row.category,
    mimeType,
    sizeBytes: Number.isFinite(size) ? size : undefined,
    prompt: row.prompt,
    source: row.source ?? 'uploaded',
    sha256: row.blobSha256,
    url: resolvedUrl,
    createdAt: row.createdAt ?? new Date().toISOString(),
  };
}
