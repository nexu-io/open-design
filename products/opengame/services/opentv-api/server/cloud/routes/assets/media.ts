import type { Context } from 'hono';
import type { Pool } from 'pg';
import type { WorkspaceActor } from '../../../../../../packages/opentv-shared/cloud-contracts.ts';
import { detectMediaMimeType } from '../../auth/amr.ts';
import type { CloudEnv } from '../../auth/session.ts';
import { blobKey, type Storage } from '../../storage/index.ts';
import { tvProjectReadableSql } from '../projects/common.ts';

// Only assets(db, storage) receives the store in the fixed route registry.
// Scope the sibling project/material file handlers to that same application pool.
export const stores = new WeakMap<Pool, Storage>();

export type Media = {
  blob_sha256: string | null;
  remote_cdn_url?: string | null;
  size_bytes?: string;
  mime_type?: string | null;
};

const GENERIC_MIME_TYPES = new Set(['application/octet-stream', 'binary/octet-stream']);
const MIME_TYPE_RE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/;
const ACTIVE_CONTENT_TYPE_RE =
  /(?:^text\/html$|^application\/xhtml\+xml$|^image\/svg\+xml$|\+xml$|^text\/xml$|^application\/xml$|javascript|ecmascript)/i;
const SAFE_INLINE_CONTENT_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/heic',
  'image/heif',
  'image/bmp',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
  'audio/mpeg',
  'audio/wav',
  'audio/mp4',
  'audio/aac',
  'audio/ogg',
  'audio/flac',
  'audio/webm',
  'model/gltf-binary',
  'model/gltf+json',
  'text/plain',
  'text/markdown',
  'text/vtt',
  'application/x-subrip',
  'application/json',
]);

export function isGenericMimeType(mime?: string | null): boolean {
  if (!mime) return true;
  const normalized = mime.split(';')[0]?.trim().toLowerCase() ?? '';
  return !normalized || GENERIC_MIME_TYPES.has(normalized);
}

export function isActiveContentType(mime?: string | null): boolean {
  if (!mime) return false;
  const normalized = mime.split(';')[0]?.trim().toLowerCase() ?? '';
  return Boolean(normalized && ACTIVE_CONTENT_TYPE_RE.test(normalized));
}

export function normalizeMimeType(mime?: string | null): string | undefined {
  if (!mime) return undefined;
  const normalized = mime.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!normalized || GENERIC_MIME_TYPES.has(normalized) || !MIME_TYPE_RE.test(normalized)) {
    return undefined;
  }
  return normalized.slice(0, 128);
}

/**
 * Enforces the preview-boundary active-content policy: only passive media/text
 * types in `SAFE_INLINE_CONTENT_TYPES` may be stored as S3 `ContentType` or
 * emitted via presigned `response-content-type` for inline rendering.
 * Active types (`image/svg+xml`, `text/html`, `*+xml`, JS, etc.) are neutralized.
 */
export function safeInlineContentType(mime?: string | null): string | undefined {
  const normalized = normalizeMimeType(mime);
  if (!normalized || isActiveContentType(normalized)) return undefined;
  return SAFE_INLINE_CONTENT_TYPES.has(normalized) ? normalized : undefined;
}

export function sanitizeUploadFilename(raw?: string | null): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const leaf = raw
    .toWellFormed()
    .replace(/[\r\n\x00-\x1f\x7f]+/g, ' ')
    .split(/[\\/]/)
    .pop()
    ?.trim();
  if (!leaf) return undefined;
  return Array.from(leaf).slice(0, 255).join('').toWellFormed() || undefined;
}

function remote(media: Media) {
  const url = media.remote_cdn_url && URL.parse(media.remote_cdn_url);
  return url && url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
}

/**
 * Builds an RFC 5987 `Content-Disposition: attachment` header value safe against
 * header injection, quotes, path traversal, lone UTF-16 surrogates, and non-ASCII
 * filenames (OPEND-8372).
 */
export function formatAttachmentDisposition(rawFilename: string): string {
  const cleaned = rawFilename
    .toWellFormed()
    .replace(/[\r\n\x00-\x1f\x7f]+/g, ' ')
    .split(/[\\/]/)
    .pop()
    ?.trim() ?? '';
  const leaf = Array.from(cleaned).slice(0, 180).join('').toWellFormed() || 'download';
  const asciiFallback = leaf
    .replace(/["\\;]/g, '_')
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/\s+/g, ' ')
    .trim() || 'download';
  const encoded = encodeURIComponent(leaf).replace(/[!'()*]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

const AMZ_DATE_RE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;

export function computeSignedUrlExpiresAt(url: string, fallbackSeconds = 900, nowMs = Date.now()): string {
  try {
    const parsed = new URL(url);
    const amzExpires = Number(parsed.searchParams.get('X-Amz-Expires'));
    const expiresSec = Number.isFinite(amzExpires) && amzExpires > 0 ? amzExpires : fallbackSeconds;
    const amzDate = parsed.searchParams.get('X-Amz-Date');
    const match = amzDate ? AMZ_DATE_RE.exec(amzDate) : null;
    if (match) {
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
    return new Date(nowMs + expiresSec * 1000).toISOString();
  } catch {
    // fail-open: non-URL test stubs fall back to relative TTL
    return new Date(nowMs + fallbackSeconds * 1000).toISOString();
  }
}

export async function signed(
  store: Storage,
  workspace: string,
  media: Media,
  options?: { downloadFilename?: string; responseContentType?: string },
) {
  const activeMime = isActiveContentType(media.mime_type) || isActiveContentType(options?.responseContentType);
  const safeInline = safeInlineContentType(media.mime_type) ?? safeInlineContentType(options?.responseContentType);
  const responseContentDisposition = options?.downloadFilename
    ? formatAttachmentDisposition(options.downloadFilename)
    : activeMime
      ? formatAttachmentDisposition('download')
      : undefined;
  const responseContentType = safeInline ?? (activeMime ? 'application/octet-stream' : undefined);
  const signOpts =
    responseContentDisposition || responseContentType
      ? {
          ...(responseContentDisposition ? { responseContentDisposition } : {}),
          ...(responseContentType ? { responseContentType } : {}),
        }
      : undefined;
  const url = media.blob_sha256
    ? await store.signGet(blobKey(workspace, media.blob_sha256), signOpts)
    : remote(media);
  if (!url) return;
  return {
    url,
    expiresAt: media.blob_sha256 ? computeSignedUrlExpiresAt(url, 900) : new Date(Date.now() + 900 * 1000).toISOString(),
    attachmentReady: Boolean(media.blob_sha256 && responseContentDisposition),
  };
}

export async function file(c: Context<CloudEnv>, db: Pool, media?: Media, fallbackFilename?: string) {
  if (!media) return c.body(null, 404);
  const workspace = c.get('actor').workspaceId;
  const store = stores.get(db);
  if (!store) throw new Error('Missing application storage');
  // Hono dispatches HEAD through GET. A CDN-only row denotes an available
  // catalog reference. Do not turn existence checks into server-side URL fetches.
  if (c.req.method === 'HEAD') {
    if (!media.blob_sha256) return c.body(null, remote(media) ? 200 : 404);
    if (!await store.exists(blobKey(workspace, media.blob_sha256))) return c.body(null, 404);
    if (media.size_bytes) c.header('Content-Length', media.size_bytes);
    c.header('Content-Type', safeInlineContentType(media.mime_type) ?? 'application/octet-stream');
    return c.body(null, 200);
  }
  const downloadFlag = c.req.query('download')?.trim().toLowerCase();
  const wantsDownload = downloadFlag === '1' || downloadFlag === 'true';
  const requestedName = c.req.query('filename')?.trim();
  const downloadFilename = wantsDownload ? (requestedName || fallbackFilename || 'download') : undefined;
  const target = await signed(store, workspace, media, downloadFilename ? { downloadFilename } : undefined);
  if (!target) return c.body(null, 404);
  if (wantsDownload && !target.attachmentReady) {
    // CDN-only catalog references cannot be signed with S3 ResponseContentDisposition;
    // return an explicit status so callers never navigate an embedded iframe to a raw CDN URL.
    return c.json({ error: 'REMOTE_ASSET_ATTACHMENT_UNAVAILABLE', url: target.url }, 422);
  }
  return c.redirect(target.url);
}

export const INTERNAL_ADAPT_PROJECT_ID = 'adapt-studio';
const internalProjectId = INTERNAL_ADAPT_PROJECT_ID;
const generatedAssetExtRe =
  /^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.(?:mp4|m4v|webm|mov|png|jpe?g|webp|gif|avif|heic|heif|mp3|wav|m4a|aac|ogg|flac|srt|vtt|txt|md|json|glb|gltf)$/i;

export function normalizeGeneratedAssetId(assetId: string) {
  return assetId.replace(generatedAssetExtRe, '$1');
}

/**
 * Returns ordered candidate `tv_project_assets.asset_id` keys for a canvas/timeline asset path
 * (handling bare UUIDs, `<uuid>.<ext>`, and directory-prefixed paths like `assets/<id>` or
 * `remote/<id>` consistently across `/assets/sign`, `/assets/file`, `/assets/download-url`,
 * and `/stitch`).
 */
export function resolveAssetLookupCandidates(rawId: string): string[] {
  const trimmed = rawId.trim().replace(/^\/+/, '');
  if (!trimmed) return [];
  const normalized = normalizeGeneratedAssetId(trimmed);
  const leaf = trimmed.split('/').pop() ?? trimmed;
  const leafNormalized = normalizeGeneratedAssetId(leaf);
  return [...new Set([trimmed, normalized, leaf, leafNormalized].filter(Boolean))];
}

export async function assetDownloadUrl(
  c: Context<CloudEnv>,
  db: Pool,
  project: string,
  asset?: string,
  requestedFilename?: string,
) {
  if (!asset || project === internalProjectId) return c.body(null, 404);
  const store = stores.get(db);
  if (!store) throw new Error('Missing application storage');
  const actor = c.get('actor');
  const workspace = actor.workspaceId;
  const candidates = resolveAssetLookupCandidates(asset);
  if (!candidates.length) return c.body(null, 404);
  const { rows } = await db.query<Media & { exact?: boolean; filename?: string | null }>(
    `SELECT a.blob_sha256, a.remote_cdn_url, b.size_bytes::text,
      COALESCE(NULLIF(a.mime_type, ''), b.mime_type) AS mime_type,
      a.filename,
      (a.asset_id = $3) AS exact
    FROM tv_project_assets a
    JOIN tv_projects p ON p.workspace_id = a.workspace_id AND p.project_id = a.project_id
    LEFT JOIN tv_workspace_blobs b ON b.workspace_id = a.workspace_id AND b.sha256 = a.blob_sha256
    WHERE a.workspace_id = $1 AND a.project_id = $2 AND (a.asset_id = $3 OR a.asset_id = ANY($4::text[]))
      AND ${tvProjectReadableSql('p.', '$5', '$6')}
    ORDER BY exact DESC LIMIT 1`,
    [workspace, project, asset, candidates, actor.workspaceType ?? 'personal', actor.memberId],
  );
  if (!rows.length) return c.body(null, 404);
  const row = rows[0];
  let mimeType = normalizeMimeType(row.mime_type);
  if (!mimeType && row.blob_sha256) {
    const recovered = await recoverLegacyBlobMimes(db, store, workspace, [row.blob_sha256]);
    mimeType = recovered.get(row.blob_sha256);
  }
  const filename = requestedFilename?.trim() || row.filename?.trim() || asset;
  const target = await signed(store, workspace, { ...row, mime_type: mimeType ?? row.mime_type }, { downloadFilename: filename });
  if (!target) return c.body(null, 404);
  return c.json({
    url: target.url,
    expiresAt: target.expiresAt,
    attachmentReady: target.attachmentReady,
    filename,
  });
}

export async function assetFile(c: Context<CloudEnv>, db: Pool, project: string, asset?: string) {
  if (!asset || project === internalProjectId) return c.body(null, 404);
  const actor = c.get('actor');
  const candidates = resolveAssetLookupCandidates(asset);
  if (!candidates.length) return c.body(null, 404);
  const { rows } = await db.query<Media & { exact?: boolean; filename?: string | null }>(
    `SELECT a.blob_sha256, a.remote_cdn_url, b.size_bytes::text,
      COALESCE(NULLIF(a.mime_type, ''), b.mime_type) AS mime_type,
      a.filename,
      (a.asset_id = $3) AS exact
    FROM tv_project_assets a
    JOIN tv_projects p ON p.workspace_id = a.workspace_id AND p.project_id = a.project_id
    LEFT JOIN tv_workspace_blobs b ON b.workspace_id = a.workspace_id AND b.sha256 = a.blob_sha256
    WHERE a.workspace_id = $1 AND a.project_id = $2 AND (a.asset_id = $3 OR a.asset_id = ANY($4::text[]))
      AND ${tvProjectReadableSql('p.', '$5', '$6')}
    ORDER BY exact DESC LIMIT 1`,
    [actor.workspaceId, project, asset, candidates, actor.workspaceType ?? 'personal', actor.memberId],
  );
  const row = rows[0];
  const store = stores.get(db);
  if (row && store && row.blob_sha256 && isGenericMimeType(row.mime_type)) {
    const recovered = await recoverLegacyBlobMimes(db, store, actor.workspaceId, [row.blob_sha256]);
    const sniffed = recovered.get(row.blob_sha256);
    if (sniffed) row.mime_type = sniffed;
  }
  return file(c, db, row, row?.filename?.trim() || asset);
}

export type CloudAssetMetadata = {
  kind: 'image' | 'video' | 'audio' | 'script' | 'model3d' | 'other';
  mimeType?: string;
  name?: string;
  relativePath?: string;
  category?: string;
  prompt?: string;
  source?: 'generated' | 'uploaded';
  canvasId?: string;
};

const EXT_METADATA: Record<string, { kind: CloudAssetMetadata['kind']; mimeType: string }> = {
  png: { kind: 'image', mimeType: 'image/png' },
  jpg: { kind: 'image', mimeType: 'image/jpeg' },
  jpeg: { kind: 'image', mimeType: 'image/jpeg' },
  webp: { kind: 'image', mimeType: 'image/webp' },
  gif: { kind: 'image', mimeType: 'image/gif' },
  avif: { kind: 'image', mimeType: 'image/avif' },
  heic: { kind: 'image', mimeType: 'image/heic' },
  heif: { kind: 'image', mimeType: 'image/heif' },
  mp4: { kind: 'video', mimeType: 'video/mp4' },
  m4v: { kind: 'video', mimeType: 'video/mp4' },
  webm: { kind: 'video', mimeType: 'video/webm' },
  mov: { kind: 'video', mimeType: 'video/quicktime' },
  mp3: { kind: 'audio', mimeType: 'audio/mpeg' },
  wav: { kind: 'audio', mimeType: 'audio/wav' },
  m4a: { kind: 'audio', mimeType: 'audio/mp4' },
  aac: { kind: 'audio', mimeType: 'audio/aac' },
  ogg: { kind: 'audio', mimeType: 'audio/ogg' },
  flac: { kind: 'audio', mimeType: 'audio/flac' },
  srt: { kind: 'script', mimeType: 'application/x-subrip' },
  vtt: { kind: 'script', mimeType: 'text/vtt' },
  txt: { kind: 'script', mimeType: 'text/plain' },
  md: { kind: 'script', mimeType: 'text/markdown' },
  json: { kind: 'script', mimeType: 'application/json' },
  glb: { kind: 'model3d', mimeType: 'model/gltf-binary' },
  gltf: { kind: 'model3d', mimeType: 'model/gltf+json' },
};

const DEFAULT_MIME_BY_KIND: Record<CloudAssetMetadata['kind'], string | undefined> = {
  image: 'image/png',
  video: 'video/mp4',
  audio: 'audio/mpeg',
  script: 'text/plain',
  model3d: 'model/gltf-binary',
  other: undefined,
};

const DEFAULT_EXT_BY_KIND: Record<CloudAssetMetadata['kind'], string> = {
  image: '.png',
  video: '.mp4',
  audio: '.mp3',
  script: '.txt',
  model3d: '.glb',
  other: '',
};

export function inferFromPath(value: string | null | undefined): { kind: CloudAssetMetadata['kind']; mimeType: string } | undefined {
  if (!value) return undefined;
  const clean = value.split(/[?#]/)[0] ?? '';
  const match = /\.([a-z0-9]{2,5})$/i.exec(clean);
  if (!match) return undefined;
  return EXT_METADATA[match[1].toLowerCase()];
}

export function mimeToAssetKind(mimeType?: string | null): CloudAssetMetadata['kind'] | undefined {
  const normalized = safeInlineContentType(mimeType);
  if (!normalized) return undefined;
  if (normalized.startsWith('image/')) return 'image';
  if (normalized.startsWith('video/')) return 'video';
  if (normalized.startsWith('audio/')) return 'audio';
  if (normalized === 'model/gltf-binary' || normalized === 'model/gltf+json') return 'model3d';
  if (
    normalized.startsWith('text/')
    || normalized === 'application/json'
    || normalized === 'application/x-subrip'
  ) {
    return 'script';
  }
  return undefined;
}

export function resolveDeclaredUploadMime(
  filename?: string | null,
  rawMimeType?: string | null,
): string | undefined {
  // Never promote active content (SVG/HTML/XML/JS) to an inline MIME type.
  if (isActiveContentType(rawMimeType)) return undefined;
  const fromExt = safeInlineContentType(inferFromPath(filename)?.mimeType);
  const declared = safeInlineContentType(rawMimeType);
  return declared ?? fromExt;
}

/**
 * Repairs persisted canvas `image` nodes that were mistakenly created from a legacy
 * untyped upload (`kind === 'other'`) whose underlying S3 blob is actually a video or
 * audio file (OPEND-9146). Preserves node IDs, positions, and edges, and persists the
 * repaired graph back to `tv_canvases` via revision-checked optimistic CAS.
 */
export async function reconcileLegacyCanvasNodes<
  T extends { id: string | null; graph: unknown; revision?: string | null },
>(
  db: Pool,
  workspaceId: string,
  projectId: string,
  rows: readonly T[],
): Promise<T[]> {
  if (!rows.length || projectId === internalProjectId) return [...rows];

  // Fast path: scan for candidate `image` nodes carrying outputAssets that might be
  // misclassified legacy uploads (kind='other' or bare UUID without image extension).
  const candidateAssetRefs = new Set<string>();
  const isCandidateNode = (rawNode: unknown): rawNode is Record<string, unknown> => {
    if (!rawNode || typeof rawNode !== 'object') return false;
    const node = rawNode as { type?: unknown; data?: Record<string, unknown> };
    if (node.type !== 'image') return false;
    const outputs = Array.isArray(node.data?.outputAssets) ? node.data!.outputAssets : [];
    if (!outputs.length) return false;
    for (const rawAsset of outputs) {
      if (!rawAsset || typeof rawAsset !== 'object') continue;
      const item = rawAsset as Record<string, unknown>;
      const rawRef =
        (typeof item.relativePath === 'string' && item.relativePath.trim())
        || (typeof item.id === 'string' && item.id.trim())
        || '';
      if (!rawRef || /^(?:https?:|data:|blob:)/i.test(rawRef)) continue;
      const itemKind = typeof item.kind === 'string' ? item.kind.trim().toLowerCase() : '';
      const inferredExt = inferFromPath(rawRef)?.kind;
      if (itemKind === 'other' || !inferredExt || inferredExt === 'video' || inferredExt === 'audio') {
        return true;
      }
    }
    return false;
  };

  for (const row of rows) {
    if (!row.id || !row.graph || typeof row.graph !== 'object') continue;
    const nodes = Array.isArray((row.graph as { nodes?: unknown }).nodes)
      ? ((row.graph as { nodes: unknown[] }).nodes)
      : [];
    for (const node of nodes) {
      if (!isCandidateNode(node)) continue;
      const outputs = (node.data as { outputAssets: Array<Record<string, unknown>> }).outputAssets;
      for (const item of outputs) {
        const rawRef =
          (typeof item?.relativePath === 'string' && item.relativePath.trim())
          || (typeof item?.id === 'string' && item.id.trim())
          || '';
        for (const cand of resolveAssetLookupCandidates(rawRef)) candidateAssetRefs.add(cand);
      }
    }
  }
  if (!candidateAssetRefs.size) return [...rows];

  let assetRows: Array<{
    assetId: string;
    blobSha256: string | null;
    filename?: string | null;
    assetMimeType?: string | null;
    blobMimeType?: string | null;
  }> = [];
  try {
    const res = await db.query<{
      assetId: string;
      blobSha256: string | null;
      filename?: string | null;
      assetMimeType?: string | null;
      blobMimeType?: string | null;
    }>(
      `SELECT a.asset_id AS "assetId", a.blob_sha256 AS "blobSha256",
        a.filename AS "filename", a.mime_type AS "assetMimeType", b.mime_type AS "blobMimeType"
       FROM tv_project_assets a
       LEFT JOIN tv_workspace_blobs b ON b.workspace_id = a.workspace_id AND b.sha256 = a.blob_sha256
       WHERE a.workspace_id = $1 AND a.project_id = $2 AND a.asset_id = ANY($3::text[])`,
      [workspaceId, projectId, [...candidateAssetRefs]],
    );
    assetRows = res.rows;
  } catch {
    return [...rows];
  }
  if (!assetRows.length) return [...rows];

  const store = stores.get(db);
  const missingShas = assetRows
    .filter(r => r.blobSha256 && !safeInlineContentType(r.blobMimeType) && !safeInlineContentType(r.assetMimeType))
    .map(r => r.blobSha256!);
  const recovered = missingShas.length
    ? await recoverLegacyBlobMimes(db, store, workspaceId, missingShas)
    : new Map<string, string>();

  const assetById = new Map<string, { kind: 'video' | 'audio'; mimeType: string; filename?: string; assetId: string }>();
  for (const r of assetRows) {
    const mime =
      safeInlineContentType((r.blobSha256 ? recovered.get(r.blobSha256) : undefined) ?? r.blobMimeType)
      ?? safeInlineContentType(r.assetMimeType)
      ?? safeInlineContentType(inferFromPath(r.filename)?.mimeType);
    const kind = mimeToAssetKind(mime);
    if (mime && (kind === 'video' || kind === 'audio')) {
      assetById.set(r.assetId, {
        kind,
        mimeType: mime,
        filename: sanitizeUploadFilename(r.filename),
        assetId: r.assetId,
      });
    }
  }
  if (!assetById.size) return [...rows];

  const lookupResolved = (item: Record<string, unknown>) => {
    const rawRef =
      (typeof item.relativePath === 'string' && item.relativePath.trim())
      || (typeof item.id === 'string' && item.id.trim())
      || '';
    for (const cand of resolveAssetLookupCandidates(rawRef)) {
      const hit = assetById.get(cand);
      if (hit) return hit;
    }
    return undefined;
  };

  const patchAssetEntry = (rawItem: unknown): { next: unknown; changed: boolean } => {
    if (!rawItem || typeof rawItem !== 'object') return { next: rawItem, changed: false };
    const item = rawItem as Record<string, unknown>;
    const resolved = lookupResolved(item);
    if (!resolved) return { next: rawItem, changed: false };
    const ext = DEFAULT_EXT_BY_KIND[resolved.kind];
    const idWithExt = ext && !resolved.assetId.includes('.') ? `${resolved.assetId}${ext}` : resolved.assetId;
    const rawName = typeof item.name === 'string' ? item.name.trim() : '';
    const rawNameKind = inferFromPath(rawName)?.kind;
    const nextName =
      resolved.filename
      ?? (rawName && rawNameKind === resolved.kind ? rawName : idWithExt);
    const nextRel = idWithExt;
    const changed =
      item.kind !== resolved.kind
      || item.mimeType !== resolved.mimeType
      || item.name !== nextName
      || item.relativePath !== nextRel;
    if (!changed) return { next: rawItem, changed: false };
    return {
      changed: true,
      next: {
        ...item,
        kind: resolved.kind,
        mimeType: resolved.mimeType,
        name: nextName,
        relativePath: nextRel,
      },
    };
  };

  const result: T[] = [];
  for (const row of rows) {
    if (!row.id || !row.graph || typeof row.graph !== 'object') {
      result.push(row);
      continue;
    }
    const baseGraph = row.graph as Record<string, unknown>;
    const nodes = Array.isArray(baseGraph.nodes) ? baseGraph.nodes : null;
    if (!nodes) {
      result.push(row);
      continue;
    }
    let canvasChanged = false;
    const nextNodes = nodes.map(rawNode => {
      if (!isCandidateNode(rawNode)) return rawNode;
      const data = rawNode.data as Record<string, unknown>;
      const outputs = data.outputAssets as Array<Record<string, unknown>>;
      const resolvedKinds = new Set<'video' | 'audio'>();
      let allMatched = true;
      for (const item of outputs) {
        const resolved = lookupResolved(item);
        if (!resolved) {
          allMatched = false;
          break;
        }
        resolvedKinds.add(resolved.kind);
      }
      if (!allMatched || resolvedKinds.size !== 1) return rawNode;
      const targetKind = [...resolvedKinds][0]!;
      canvasChanged = true;

      const patchedOutputs = outputs.map(item => patchAssetEntry(item).next);
      const patchedTakes = Array.isArray(data.takeHistory)
        ? (data.takeHistory as Array<Record<string, unknown>>).map(take => {
            if (!take || typeof take !== 'object' || !Array.isArray(take.outputAssets)) return take;
            return {
              ...take,
              outputAssets: take.outputAssets.map(item => patchAssetEntry(item).next),
            };
          })
        : undefined;
      const firstPatched = patchedOutputs[0] as Record<string, unknown> | undefined;
      const rawLabel = typeof data.label === 'string' ? data.label.trim() : '';
      const rawLabelKind = inferFromPath(rawLabel)?.kind;
      const nextLabel =
        firstPatched && typeof firstPatched.name === 'string' && (!rawLabel || rawLabelKind === 'image' || rawLabel === String(firstPatched.id ?? ''))
          ? firstPatched.name
          : data.label;

      return {
        ...rawNode,
        type: targetKind,
        data: {
          ...data,
          ...(data.kind === 'image' || data.kind === 'other' ? { kind: targetKind } : {}),
          ...(nextLabel !== undefined ? { label: nextLabel } : {}),
          outputAssets: patchedOutputs,
          ...(patchedTakes ? { takeHistory: patchedTakes } : {}),
        },
      };
    });

    if (!canvasChanged) {
      result.push(row);
      continue;
    }
    const nextGraph = { ...baseGraph, nodes: nextNodes };
    let nextRevision = row.revision;
    if (row.revision) {
      try {
        const updated = await db.query<{ revision: string }>(
          `UPDATE tv_canvases
           SET graph = $4::jsonb
           WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3 AND revision = $5::bigint
           RETURNING revision::text`,
          [workspaceId, projectId, row.id, nextGraph, row.revision],
        );
        if (updated.rows[0]?.revision) {
          nextRevision = updated.rows[0].revision;
        }
      } catch {
        // fail-open: still return the repaired graph in-memory even if persistence races or fails
      }
    }
    result.push({
      ...row,
      graph: nextGraph,
      ...(nextRevision !== undefined ? { revision: nextRevision } : {}),
    });
  }
  return result;
}

const MAX_LEGACY_MIME_PROBES_PER_REQUEST = 24;
const LEGACY_MIME_PROBE_CONCURRENCY = 8;

/**
 * Lazily sniffs the first 64 bytes of legacy S3 blobs that were uploaded before
 * `tv_workspace_blobs.mime_type` existed (OPEND-9146), and persists the verified
 * MIME type back to Postgres so subsequent reads require zero S3 probes.
 */
export async function recoverLegacyBlobMimes(
  db: Pool,
  store: Storage | undefined,
  workspace: string,
  blobShas: readonly string[],
): Promise<Map<string, string>> {
  const recovered = new Map<string, string>();
  if (!store || typeof store.readHead !== 'function') return recovered;
  const unique = [...new Set(blobShas.filter(Boolean))].slice(0, MAX_LEGACY_MIME_PROBES_PER_REQUEST);
  if (!unique.length) return recovered;

  for (let i = 0; i < unique.length; i += LEGACY_MIME_PROBE_CONCURRENCY) {
    const batch = unique.slice(i, i + LEGACY_MIME_PROBE_CONCURRENCY);
    await Promise.all(
      batch.map(async sha => {
        try {
          const head = await store.readHead(blobKey(workspace, sha), 64);
          if (!head || head.byteLength === 0) return;
          const sniffed = safeInlineContentType(detectMediaMimeType(head));
          if (!sniffed) return;
          recovered.set(sha, sniffed);
          await db.query(
            `UPDATE tv_workspace_blobs
             SET mime_type = $3
             WHERE workspace_id = $1 AND sha256 = $2
               AND (mime_type IS NULL OR mime_type IN ('', 'application/octet-stream', 'binary/octet-stream'))`,
            [workspace, sha, sniffed],
          ).catch(() => {});
        } catch {
          // fail-open: never break asset listing on transient S3 read errors
        }
      }),
    );
  }
  return recovered;
}

function normalizeAssetKind(value: unknown): CloudAssetMetadata['kind'] | undefined {
  if (typeof value !== 'string') return undefined;
  const lower = value.trim().toLowerCase();
  if (lower === 'image' || lower === 'video' || lower === 'audio' || lower === 'script' || lower === 'model3d') {
    return lower;
  }
  if (lower === 'editor' || lower === 'stitch') return 'video';
  if (lower === 'text') return 'script';
  return undefined;
}

export function extractCanvasAssetMetadata(
  rows: Array<{ projectId: string; canvasId: string; graph: Record<string, unknown> | null }>,
): Map<string, CloudAssetMetadata> {
  const index = new Map<string, CloudAssetMetadata>();
  const record = (
    projectId: string,
    canvasId: string,
    rawAsset: unknown,
    fallbackKind: CloudAssetMetadata['kind'] | undefined,
    source: 'generated' | 'uploaded',
    nodePrompt?: string,
  ) => {
    if (!rawAsset || typeof rawAsset !== 'object') return;
    const item = rawAsset as Record<string, unknown>;
    const rawRel = typeof item.relativePath === 'string' ? item.relativePath.trim() : '';
    const rawId = typeof item.id === 'string' ? item.id.trim() : '';
    const leaf = (rawRel || rawId).split('/').pop() ?? '';
    if (!leaf || /^https?:\/\//i.test(leaf)) return;
    const normalized = normalizeGeneratedAssetId(leaf);
    const inferred = inferFromPath(rawRel) ?? inferFromPath(rawId) ?? inferFromPath(typeof item.name === 'string' ? item.name : '');
    const kind = normalizeAssetKind(item.kind) ?? inferred?.kind ?? fallbackKind ?? 'other';
    const mimeType =
      (typeof item.mimeType === 'string' && item.mimeType.trim())
      || inferred?.mimeType
      || DEFAULT_MIME_BY_KIND[kind];
    const name =
      (typeof item.name === 'string' && item.name.trim())
      || (rawRel ? rawRel.split('/').pop() : undefined)
      || (DEFAULT_EXT_BY_KIND[kind] && !leaf.includes('.') ? `${leaf}${DEFAULT_EXT_BY_KIND[kind]}` : leaf);
    const category = typeof item.category === 'string' && item.category.trim() ? item.category.trim() : undefined;
    const prompt =
      (typeof item.prompt === 'string' && item.prompt.trim())
      || (nodePrompt && nodePrompt.trim())
      || undefined;
    const meta: CloudAssetMetadata = {
      kind,
      ...(mimeType ? { mimeType } : {}),
      ...(name ? { name } : {}),
      ...(rawRel ? { relativePath: rawRel } : {}),
      ...(category ? { category } : {}),
      ...(prompt ? { prompt } : {}),
      source,
      canvasId,
    };
    for (const candidateKey of new Set([leaf, normalized])) {
      const composite = `${projectId}:${candidateKey}`;
      const existing = index.get(composite);
      if (!existing || (existing.kind === 'other' && meta.kind !== 'other')) {
        index.set(composite, meta);
      }
    }
  };

  for (const row of rows) {
    const nodes = Array.isArray(row.graph?.nodes) ? row.graph.nodes : [];
    for (const rawNode of nodes) {
      if (!rawNode || typeof rawNode !== 'object') continue;
      const node = rawNode as { type?: unknown; data?: Record<string, unknown> };
      const data = node.data && typeof node.data === 'object' ? node.data : {};
      const nodeKind = normalizeAssetKind(node.type ?? data.kind);
      const nodePrompt = typeof data.prompt === 'string' ? data.prompt : undefined;
      if (Array.isArray(data.outputAssets)) {
        for (const item of data.outputAssets) record(row.projectId, row.canvasId, item, nodeKind, 'generated', nodePrompt);
      }
      if (Array.isArray(data.takeHistory)) {
        for (const take of data.takeHistory) {
          if (take && typeof take === 'object' && Array.isArray((take as { outputAssets?: unknown }).outputAssets)) {
            for (const item of (take as { outputAssets: unknown[] }).outputAssets) {
              record(row.projectId, row.canvasId, item, nodeKind, 'generated', nodePrompt);
            }
          }
        }
      }
      if (Array.isArray(data.inputAssets)) {
        for (const item of data.inputAssets) record(row.projectId, row.canvasId, item, undefined, 'uploaded');
      }
    }
  }
  return index;
}

export interface ListAssetsOptions {
  kind?: CloudAssetMetadata['kind'];
  projectIds?: readonly string[];
  coversOnly?: boolean;
}

export async function listAssets(
  db: Pool,
  actorOrWorkspace: Pick<WorkspaceActor, 'workspaceId' | 'memberId' | 'workspaceType'> | string,
  project?: string,
  prefix = '',
  options?: ListAssetsOptions,
) {
  if (project === internalProjectId) return [];
  const workspace = typeof actorOrWorkspace === 'string' ? actorOrWorkspace : actorOrWorkspace.workspaceId;
  const wsType = typeof actorOrWorkspace === 'string' ? 'personal' : (actorOrWorkspace.workspaceType ?? 'personal');
  const memberId = typeof actorOrWorkspace === 'string' ? '' : actorOrWorkspace.memberId;

  const projectIdFilter = project
    ? null
    : options?.projectIds
      ? [...new Set(options.projectIds.map(id => id.trim()).filter(id => id && id !== internalProjectId))].slice(0, 100)
      : null;
  if (projectIdFilter && projectIdFilter.length === 0) return [];

  const { rows } = await db.query<{
    projectId: string;
    projectName: string;
    assetId: string;
    blobSha256: string | null;
    remoteCdnUrl: string | null;
    filename?: string | null;
    assetMimeType?: string | null;
    blobMimeType?: string | null;
    generatedKind?: 'image' | 'audio' | 'video' | null;
    sizeBytes: string | null;
    createdAt: string;
  }>(`SELECT a.project_id AS "projectId", p.title AS "projectName",
    a.asset_id AS "assetId", a.blob_sha256 AS "blobSha256", a.remote_cdn_url AS "remoteCdnUrl",
    a.filename AS "filename", a.mime_type AS "assetMimeType", b.mime_type AS "blobMimeType",
    COALESCE(a.generated_kind, (
      SELECT o.modality FROM tv_video_orders o
      WHERE o.workspace_id=a.workspace_id AND o.project_id=a.project_id AND o.job_id=a.asset_id
        AND o.status='succeeded' AND o.modality IN ('image','audio','video')
      ORDER BY o.order_seq DESC LIMIT 1
    )) AS "generatedKind",
    b.size_bytes::text AS "sizeBytes", p.created_at AS "createdAt"
    FROM tv_project_assets a
    JOIN tv_projects p ON p.workspace_id = a.workspace_id AND p.project_id = a.project_id
    LEFT JOIN tv_workspace_blobs b ON b.workspace_id = a.workspace_id AND b.sha256 = a.blob_sha256
    WHERE a.workspace_id = $1 AND a.project_id <> $3
      AND ($2::text IS NULL OR a.project_id = $2)
      AND ($6::text[] IS NULL OR a.project_id = ANY($6::text[]))
      AND ${tvProjectReadableSql('p.', '$4', '$5')}
    ORDER BY p.created_at DESC, a.project_id, a.asset_id`,
    [workspace, project ?? null, internalProjectId, wsType, memberId, projectIdFilter]);

  if (!rows.length) return [];

  const projectIds = [...new Set(rows.map(r => r.projectId))];
  const canvasRes = await db.query<{ projectId: string; canvasId: string; graph: Record<string, unknown> | null }>(
    `SELECT project_id AS "projectId", canvas_id AS "canvasId", graph
     FROM tv_canvases
     WHERE workspace_id = $1 AND project_id = ANY($2::text[])`,
    [workspace, projectIds],
  );
  const metadataByKey = extractCanvasAssetMetadata(canvasRes.rows);
  const store = stores.get(db);

  // Lazily sniff and backfill legacy blobs lacking a verified MIME type (OPEND-9146)
  // so misclassified uploaded media (e.g. MP4 stuck as other/image) recovers automatically.
  const legacyShasToProbe = rows
    .filter(row => {
      if (!row.blobSha256) return false;
      if (!isGenericMimeType(row.blobMimeType)) return false;
      if (!isGenericMimeType(row.assetMimeType)) return false;
      // Skip probing when the asset ID or stored filename already carries a concrete extension.
      if (inferFromPath(row.filename) || inferFromPath(row.assetId)) return false;
      return true;
    })
    .map(row => row.blobSha256!);
  const recoveredMimes = await recoverLegacyBlobMimes(db, store, workspace, legacyShasToProbe);

  // Resolve metadata and apply kind/coversOnly filters BEFORE S3 presigning so
  // Home cover lookups never sign hundreds of unused workspace assets.
  const enriched = rows.map(row => {
    const normalized = normalizeGeneratedAssetId(row.assetId);
    const fromCanvas =
      metadataByKey.get(`${row.projectId}:${row.assetId}`)
      ?? metadataByKey.get(`${row.projectId}:${normalized}`);
    const verifiedBlobMime = safeInlineContentType(
      (row.blobSha256 ? recoveredMimes.get(row.blobSha256) : undefined) ?? row.blobMimeType,
    );
    const storedAssetMime = safeInlineContentType(row.assetMimeType);
    const fromStoredName = inferFromPath(row.filename);
    const fromExt = inferFromPath(row.assetId) ?? inferFromPath(row.remoteCdnUrl);

    // Verified binary/upload metadata must override stale canvas-node fallback guesses
    // (e.g. a legacy MP4 previously mis-added into an image node as image/png).
    const authoritativeMime = verifiedBlobMime ?? storedAssetMime ?? fromStoredName?.mimeType ?? fromExt?.mimeType;
    const authoritativeKind = mimeToAssetKind(authoritativeMime) ?? fromStoredName?.kind ?? fromExt?.kind;
    const kind = authoritativeKind ?? row.generatedKind ?? fromCanvas?.kind ?? 'other';
    const mimeType = authoritativeMime ?? safeInlineContentType(fromCanvas?.mimeType) ?? DEFAULT_MIME_BY_KIND[kind];
    const ext = DEFAULT_EXT_BY_KIND[kind];

    const storedFilename = sanitizeUploadFilename(row.filename);
    const canvasName = fromCanvas?.name;
    const canvasNameKind = inferFromPath(canvasName)?.kind;
    const safeCanvasName =
      canvasName && (!authoritativeKind || !canvasNameKind || canvasNameKind === authoritativeKind)
        ? canvasName
        : undefined;
    const idWithExt = ext && !row.assetId.includes('.') ? `${row.assetId}${ext}` : row.assetId;
    const displayName =
      storedFilename
      ?? safeCanvasName
      ?? idWithExt;
    const canvasRelKind = inferFromPath(fromCanvas?.relativePath)?.kind;
    const safeCanvasRel =
      fromCanvas?.relativePath
      && (!authoritativeKind || canvasRelKind === authoritativeKind || (!ext && !canvasRelKind))
        ? fromCanvas.relativePath
        : undefined;
    const relativePath = safeCanvasRel ?? idWithExt;
    const source: 'generated' | 'uploaded' = row.generatedKind ? 'generated' : fromCanvas?.source ?? 'uploaded';
    return {
      row,
      fromCanvas,
      kind,
      mimeType,
      displayName,
      relativePath,
      source,
    };
  });

  let selected = options?.kind
    ? enriched.filter(item => item.kind === options.kind)
    : enriched;

  if (options?.coversOnly) {
    // Preserve CardCover's exact per-project cover precedence (first generated + first other).
    const picked: typeof selected = [];
    const seenSlots = new Map<string, { generated?: boolean; other?: boolean }>();
    for (const item of selected) {
      const slot = seenSlots.get(item.row.projectId) ?? {};
      const key = item.source === 'generated' ? 'generated' : 'other';
      if (slot[key]) continue;
      slot[key] = true;
      seenSlots.set(item.row.projectId, slot);
      picked.push(item);
    }
    selected = picked;
  }

  return Promise.all(
    selected.map(async ({ row, fromCanvas, kind, mimeType, displayName, relativePath, source }) => {
      let previewUrl = row.remoteCdnUrl ?? `${prefix}/api/opentv/assets/${encodeURIComponent(row.projectId)}/${encodeURIComponent(row.assetId)}/file`;
      if (store && (row.blobSha256 || row.remoteCdnUrl)) {
        const signedEntry = await signed(store, workspace, {
          blob_sha256: row.blobSha256,
          remote_cdn_url: row.remoteCdnUrl,
          mime_type: mimeType,
        }).catch(() => undefined);
        if (signedEntry?.url) previewUrl = signedEntry.url;
      }
      const { filename: _rawFilename, assetMimeType: _assetMime, blobMimeType: _blobMime, ...baseRow } = row;
      return {
        ...baseRow,
        kind,
        ...(mimeType ? { mimeType } : {}),
        name: displayName,
        relativePath,
        source,
        ...(fromCanvas?.category ? { category: fromCanvas.category } : {}),
        ...(fromCanvas?.prompt ? { prompt: fromCanvas.prompt } : {}),
        ...(fromCanvas?.canvasId ? { canvasId: fromCanvas.canvasId } : {}),
        url: previewUrl,
        previewUrl,
      };
    }),
  );
}
