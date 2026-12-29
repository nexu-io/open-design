import { apiPath } from '../../../../../shared/public-base.ts';
import { smallUploadLimit } from '@shared/cloud-contracts';
import type { AssetItem, AssetKind, CrossStudioSource } from '@shared/types';
import {
  WORKSPACE_ASSET_API_BASE,
  inferUploadMimeType,
  isCrossStudioAsset,
  isSafeWorkspaceAssetFileUrl,
  sanitizeCrossStudioFilename,
  toWorkspaceModalityParam,
  toWorkspaceSourceParam,
  workspaceLibraryAssetToAssetItem,
  type WorkspaceLibraryListResponse,
} from '@shared/workspace-assets';
import { cloudSignal, isCloud, scopedRequest } from './cloud';
import { cloudAssetId } from './cloudAssets';

const MAX_CROSS_STUDIO_IMPORT_BYTES = 500 * 1024 * 1024;
const WORKSPACE_MULTIPART_THRESHOLD = 32 * 1024 * 1024;
const WORKSPACE_CONFIRM_TIMEOUT_MS = 30_000;
const WORKSPACE_CONFIRM_POLL_MS = 1_000;

export interface ListWorkspaceLibraryAssetsOptions {
  studio?: CrossStudioSource;
  kind?: AssetKind | 'all';
  query?: string;
  offset?: number;
  limit?: number;
  signal?: AbortSignal;
}

export interface ListWorkspaceLibraryAssetsResult {
  assets: AssetItem[];
  total: number;
  nextOffset: number | null;
  available: boolean;
}

export interface ExportToWorkspaceLibraryResult {
  assetId: string;
  versionId?: string;
  name: string;
  instantCommitted?: boolean;
}

function combineSignals(a?: AbortSignal, b?: AbortSignal): AbortSignal | undefined {
  if (a && b) return AbortSignal.any([a, b]);
  return a ?? b;
}

async function computeSha256Hex(blob: Blob): Promise<string | undefined> {
  if (blob.size <= 0 || blob.size >= smallUploadLimit || !globalThis.crypto?.subtle) {
    return undefined;
  }
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
}

async function readJsonSafe(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text().catch(() => '');
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Lists read-only assets from the workspace's unified OpenDesign library (`/motion-api/assets`),
 * covering Design Studio AI outputs (`generated`), Game Studio assets (`game`), Motion renders
 * (`render`), and workspace uploads (`upload`) strictly within the caller's workspace boundary.
 */
export async function listWorkspaceLibraryAssets(
  options: ListWorkspaceLibraryAssetsOptions = {},
): Promise<ListWorkspaceLibraryAssetsResult> {
  if (!isCloud()) {
    return { assets: [], total: 0, nextOffset: null, available: false };
  }
  const params = new URLSearchParams();
  const apiSource = toWorkspaceSourceParam(options.studio);
  const apiModality = toWorkspaceModalityParam(options.kind);
  if (apiSource) params.set('source', apiSource);
  if (apiModality) params.set('modality', apiModality);
  const trimmedQuery = options.query?.trim();
  if (trimmedQuery) params.set('query', trimmedQuery);
  params.set('limit', String(Math.max(1, Math.min(100, options.limit ?? 36))));
  if (typeof options.offset === 'number' && options.offset > 0) {
    params.set('offset', String(options.offset));
  }

  const init = scopedRequest({
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
    signal: options.signal,
  });

  const response = await fetch(apiPath(`${WORKSPACE_ASSET_API_BASE}?${params.toString()}`), init);
  if (response.status === 404 || response.status === 401 || response.status === 403) {
    return { assets: [], total: 0, nextOffset: null, available: false };
  }
  if (!response.ok) {
    const payload = await readJsonSafe(response);
    const msg = typeof payload.error === 'string' ? payload.error : `Workspace asset list failed (${response.status})`;
    throw new Error(msg);
  }
  const data = (await response.json()) as Partial<WorkspaceLibraryListResponse>;
  const rawList = Array.isArray(data.assets) ? data.assets : [];
  const items = rawList
    .map((entry) => workspaceLibraryAssetToAssetItem(entry))
    .filter((item): item is AssetItem => item !== null);
  return {
    assets: items,
    total: typeof data.total === 'number' ? data.total : items.length,
    nextOffset: typeof data.nextOffset === 'number' ? data.nextOffset : null,
    available: true,
  };
}

/**
 * Safely copies a verified cross-studio workspace asset (Design / Game / Motion / Upload)
 * into a TV project's independent `tv_project_assets` CAS store, minting a valid signed URL
 * while leaving the source studio's asset ownership and refcounts completely untouched.
 */
export async function importWorkspaceAssetToProject(
  targetProjectId: string,
  source: AssetItem,
  uploadAsset: (projectId: string, file: File) => Promise<AssetItem>,
): Promise<AssetItem> {
  if (!isCloud()) {
    throw new Error('Cross-studio asset import is only available in cloud mode.');
  }
  if (!isCrossStudioAsset(source) || !isSafeWorkspaceAssetFileUrl(source.crossStudio.fileUrl)) {
    throw new Error('Invalid cross-studio workspace asset reference.');
  }
  const signal = cloudSignal();
  const response = await fetch(apiPath(source.crossStudio.fileUrl), {
    method: 'GET',
    credentials: 'include',
    signal,
  });
  if (!response.ok) {
    throw new Error(`Failed to read workspace asset (${response.status})`);
  }
  const blob = await response.blob();
  signal?.throwIfAborted();
  if (!blob.size) {
    throw new Error('Workspace asset file is empty.');
  }
  if (blob.size > MAX_CROSS_STUDIO_IMPORT_BYTES) {
    throw new Error('Workspace asset exceeds the 500 MiB TV import limit.');
  }
  const resolvedMime = blob.type && blob.type !== 'application/octet-stream'
    ? blob.type
    : source.mimeType || 'application/octet-stream';
  const filename = sanitizeCrossStudioFilename(source.name, resolvedMime, source.kind);
  const file = new File([blob], filename, { type: resolvedMime });

  const uploaded = await uploadAsset(targetProjectId, file);
  return {
    ...source,
    ...uploaded,
    projectId: targetProjectId,
    crossStudio: undefined,
    kind: uploaded.kind && uploaded.kind !== 'other' ? uploaded.kind : source.kind,
    name: source.name || uploaded.name,
    mimeType: uploaded.mimeType || resolvedMime,
    width: uploaded.width ?? source.width,
    height: uploaded.height ?? source.height,
    durationSec: uploaded.durationSec ?? source.durationSec,
    prompt: source.prompt ?? uploaded.prompt,
    model: source.model ?? uploaded.model,
    category: source.category ?? uploaded.category,
  };
}

interface WorkspaceUploadTicket {
  uploadId: string;
  uploadUrl?: string;
  headers?: Record<string, string>;
  mode?: 'single' | 'multipart';
  partSize?: number;
  totalParts?: number;
  instantCommitted?: boolean;
  asset?: { id?: string; currentVersionId?: string; name?: string };
}

async function fetchTvAssetBlob(
  projectId: string,
  asset: AssetItem,
  resolvedSignedUrl: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const candidates: Array<{ url: string; credentials?: RequestCredentials }> = [];
  if (resolvedSignedUrl && /^https?:\/\//.test(resolvedSignedUrl)) {
    candidates.push({ url: resolvedSignedUrl });
  }
  const assetKey = cloudAssetId(asset.relativePath || asset.id);
  if (projectId && assetKey) {
    candidates.push({
      url: apiPath(`/api/opentv/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetKey)}/file`),
      credentials: 'include',
    });
  }
  let lastStatus = 0;
  for (const candidate of candidates) {
    try {
      const resp = await fetch(candidate.url, {
        method: 'GET',
        ...(candidate.credentials ? { credentials: candidate.credentials } : {}),
        signal,
      });
      if (resp.ok) {
        const blob = await resp.blob();
        if (blob.size > 0) return blob;
      }
      lastStatus = resp.status;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
    }
  }
  throw new Error(
    lastStatus ? `Failed to read TV asset (${lastStatus})` : 'Failed to read TV asset bytes for workspace sync.',
  );
}

/**
 * Exports a TV project asset into the workspace's unified OpenDesign asset library
 * (`/motion-api/assets`) so Design, Game, and Motion studios can reuse it immediately
 * with independent CAS ownership and zero mutation to `tv_project_assets`.
 */
export async function exportTvAssetToWorkspaceLibrary(
  projectId: string,
  asset: AssetItem,
  resolveSignedUrl: (projectId: string, asset: AssetItem) => Promise<string>,
  signal?: AbortSignal,
): Promise<ExportToWorkspaceLibraryResult> {
  if (!isCloud()) {
    throw new Error('Workspace library sync is only available in cloud mode.');
  }
  const modality = toWorkspaceModalityParam(asset.kind);
  if (!modality) {
    throw new Error('Only image, video, audio, and 3D assets can be synced to the workspace library.');
  }

  const effectiveSignal = combineSignals(cloudSignal(), signal);
  const mediaUrl = await resolveSignedUrl(projectId, asset);
  const blob = await fetchTvAssetBlob(projectId, asset, mediaUrl, effectiveSignal);
  effectiveSignal?.throwIfAborted();

  const filename = sanitizeCrossStudioFilename(asset.name, blob.type || asset.mimeType, asset.kind);
  const mimeType = inferUploadMimeType(filename, blob.type || asset.mimeType, modality);
  const sha256 = await computeSha256Hex(blob);
  const useMultipart = blob.size >= WORKSPACE_MULTIPART_THRESHOLD;

  const ticketResp = await fetch(apiPath(`${WORKSPACE_ASSET_API_BASE}/uploads/tickets`), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      purpose: 'library_asset',
      filename,
      mimeType,
      sizeBytes: blob.size,
      expectedModality: modality,
      ...(sha256 ? { expectedSha256: sha256 } : {}),
      allowInstantCommit: !useMultipart,
      ...(useMultipart ? { multipart: true } : {}),
    }),
    signal: effectiveSignal,
  });
  const ticketPayload = (await readJsonSafe(ticketResp)) as unknown as WorkspaceUploadTicket & { error?: string };
  if (!ticketResp.ok) {
    throw new Error(ticketPayload.error || `Failed to request workspace upload ticket (${ticketResp.status})`);
  }

  if (ticketPayload.instantCommitted) {
    return {
      assetId: ticketPayload.asset?.id ?? ticketPayload.uploadId,
      versionId: ticketPayload.asset?.currentVersionId,
      name: ticketPayload.asset?.name ?? asset.name,
      instantCommitted: true,
    };
  }

  if (ticketPayload.mode === 'multipart') {
    const partsResp = await fetch(
      apiPath(`${WORKSPACE_ASSET_API_BASE}/uploads/${encodeURIComponent(ticketPayload.uploadId)}/parts`),
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({}),
        signal: effectiveSignal,
      },
    );
    const partsData = (await readJsonSafe(partsResp)) as {
      urls?: Array<{ partNumber: number; uploadUrl: string }>;
      partSize?: number;
      error?: string;
    };
    if (!partsResp.ok || !Array.isArray(partsData.urls) || !partsData.urls.length) {
      throw new Error(partsData.error || `Failed to prepare workspace multipart upload (${partsResp.status})`);
    }
    const partSize = partsData.partSize ?? ticketPayload.partSize ?? 10 * 1024 * 1024;
    const completedParts: Array<{ partNumber: number; etag: string }> = [];
    for (const part of partsData.urls) {
      const start = (part.partNumber - 1) * partSize;
      const chunk = blob.slice(start, Math.min(blob.size, start + partSize));
      const putResp = await fetch(part.uploadUrl, { method: 'PUT', body: chunk, signal: effectiveSignal });
      if (!putResp.ok) throw new Error(`Workspace upload part ${part.partNumber} failed (${putResp.status})`);
      const etag = putResp.headers.get('etag');
      if (!etag) throw new Error(`Missing ETag for workspace upload part ${part.partNumber}`);
      completedParts.push({ partNumber: part.partNumber, etag });
    }
    const completeResp = await fetch(
      apiPath(`${WORKSPACE_ASSET_API_BASE}/uploads/${encodeURIComponent(ticketPayload.uploadId)}/complete-multipart`),
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ parts: completedParts }),
        signal: effectiveSignal,
      },
    );
    if (!completeResp.ok) {
      const errData = await readJsonSafe(completeResp);
      throw new Error(
        typeof errData.error === 'string' ? errData.error : `Workspace multipart complete failed (${completeResp.status})`,
      );
    }
  } else {
    if (!ticketPayload.uploadUrl) {
      throw new Error('Missing workspace upload URL.');
    }
    const putResp = await fetch(ticketPayload.uploadUrl, {
      method: 'PUT',
      headers: ticketPayload.headers ?? { 'Content-Type': mimeType },
      body: blob,
      signal: effectiveSignal,
    });
    if (!putResp.ok) {
      throw new Error(`Workspace asset upload failed (${putResp.status})`);
    }
  }

  const deadline = Date.now() + WORKSPACE_CONFIRM_TIMEOUT_MS;
  while (true) {
    effectiveSignal?.throwIfAborted();
    const confirmResp = await fetch(
      apiPath(`${WORKSPACE_ASSET_API_BASE}/uploads/${encodeURIComponent(ticketPayload.uploadId)}/confirm`),
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          name: asset.name,
          ...(sha256 ? { expectedSha256: sha256 } : {}),
        }),
        signal: effectiveSignal,
      },
    );
    const confirmData = await readJsonSafe(confirmResp);
    if (!confirmResp.ok && confirmResp.status !== 202) {
      throw new Error(
        typeof confirmData.error === 'string'
          ? confirmData.error
          : `Workspace asset confirm failed (${confirmResp.status})`,
      );
    }
    const state = typeof confirmData.state === 'string' ? confirmData.state : '';
    const result = confirmData.result && typeof confirmData.result === 'object'
      ? (confirmData.result as Record<string, unknown>)
      : undefined;
    if (state === 'failed') {
      const reason = typeof result?.error === 'string' ? result.error : 'Workspace asset processing failed';
      throw new Error(reason);
    }
    if (state === 'committed' || confirmResp.status === 200) {
      const committedAsset = result?.asset && typeof result.asset === 'object'
        ? (result.asset as { id?: string; currentVersionId?: string; name?: string })
        : undefined;
      return {
        assetId: committedAsset?.id ?? (typeof result?.assetId === 'string' ? result.assetId : ticketPayload.uploadId),
        versionId: committedAsset?.currentVersionId ?? (typeof result?.versionId === 'string' ? result.versionId : undefined),
        name: committedAsset?.name ?? asset.name,
      };
    }
    if (Date.now() >= deadline) {
      return {
        assetId: ticketPayload.uploadId,
        name: asset.name,
      };
    }
    await new Promise((resolve) => setTimeout(resolve, WORKSPACE_CONFIRM_POLL_MS));
  }
}
