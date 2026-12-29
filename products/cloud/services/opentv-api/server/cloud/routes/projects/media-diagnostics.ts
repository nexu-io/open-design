/**
 * Cloud media probe (`GET /:project/media/probe`) and canvas media health
 * (`GET|POST /:project/canvases/:canvas/media-health`) routes (`OPEND-8402`).
 *
 * Keeps cloud editor timeline duration probing accurate without needing `ffprobe`
 * in the API pod, and eliminates 404 console noise on every canvas open while
 * providing real workspace-scoped asset existence checks.
 */
import type { Pool } from 'pg';
import {
  collectCanvasMediaRefs,
  isLocalRelativeMediaPath,
  isTemplateMedia,
  mediaBaseName,
  mediaHealthKey,
  type ConsumedMediaRef,
  type MediaHealthMap,
  type MediaInputDiagnostic,
  type MediaInputKind,
} from '../../../../../../packages/opentv-shared/media-refs.ts';
import type { CanvasDocument } from '../../../../../../packages/opentv-shared/types.ts';
import { probeCloudStorageBlob, type CloudMediaProbeResult } from '../../media/header-probe.ts';
import type { Storage } from '../../storage/index.ts';
import { normalizeGeneratedAssetId, stores } from '../assets/media.ts';
import { checkTvProjectAccess, router } from './common.ts';

const INTERNAL_PROJECT_ID = 'adapt-studio';
const MAX_HEALTH_ASSETS = 1000;
const VALID_MEDIA_KINDS = new Set<MediaInputKind>(['image', 'video', 'audio']);

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif', '.svg']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.aac', '.m4a', '.ogg', '.flac']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.mkv', '.m4v']);

function extractAssetLookupKeys(rawPath: string): { leaf: string; candidates: string[] } | null {
  const cleaned = rawPath.trim().replaceAll('\\', '/').split(/[?#]/)[0] ?? '';
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) return null;
  const trimmed = cleaned.replace(/^\/+/, '');
  const leaf = trimmed.split('/').pop() ?? '';
  if (!leaf || leaf === '.' || leaf === '..') return null;
  const normalized = normalizeGeneratedAssetId(leaf);
  const candidates = [...new Set([trimmed, leaf, normalized].filter(Boolean))];
  return { leaf, candidates };
}

function extensionOf(value: string): string {
  const dot = value.lastIndexOf('.');
  return dot >= 0 ? value.slice(dot).toLowerCase() : '';
}

function inferFallbackProbeFromCanvas(
  canvases: Array<{ graph: Record<string, unknown> | null }>,
  candidates: readonly string[],
  rawPath: string,
): CloudMediaProbeResult {
  const candidateSet = new Set(candidates);
  const ext = extensionOf(rawPath);

  for (const row of canvases) {
    const nodes = Array.isArray(row.graph?.nodes) ? row.graph.nodes : [];
    for (const rawNode of nodes) {
      if (!rawNode || typeof rawNode !== 'object') continue;
      const data = (rawNode as { data?: Record<string, unknown> }).data;
      if (!data || typeof data !== 'object') continue;
      const lists = [data.outputAssets, data.inputAssets].filter(Array.isArray) as Array<unknown[]>;
      for (const list of lists) {
        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const ref = item as Record<string, unknown>;
          const rel = typeof ref.relativePath === 'string' ? ref.relativePath.trim() : '';
          const id = typeof ref.id === 'string' ? ref.id.trim() : '';
          const leaf = (rel || id).split('/').pop() ?? '';
          if (
            !candidateSet.has(rel) &&
            !candidateSet.has(id) &&
            !candidateSet.has(leaf) &&
            !candidateSet.has(normalizeGeneratedAssetId(leaf))
          ) {
            continue;
          }
          const kind = typeof ref.kind === 'string' ? ref.kind.toLowerCase() : '';
          const durationSec = typeof ref.durationSec === 'number' && Number.isFinite(ref.durationSec) && ref.durationSec > 0
            ? ref.durationSec
            : 0;
          const width = typeof ref.width === 'number' && Number.isFinite(ref.width) && ref.width > 0 ? ref.width : 0;
          const height = typeof ref.height === 'number' && Number.isFinite(ref.height) && ref.height > 0 ? ref.height : 0;
          return {
            durationSec,
            width,
            height,
            hasAudio: kind === 'audio' || kind === 'video' || AUDIO_EXTS.has(ext) || VIDEO_EXTS.has(ext),
            hasVideo: kind === 'video' || kind === 'image' || VIDEO_EXTS.has(ext) || IMAGE_EXTS.has(ext),
          };
        }
      }
    }
  }

  return {
    durationSec: 0,
    width: 0,
    height: 0,
    hasAudio: AUDIO_EXTS.has(ext) || VIDEO_EXTS.has(ext),
    hasVideo: VIDEO_EXTS.has(ext) || IMAGE_EXTS.has(ext),
  };
}

export interface CloudMediaDiagnosticsOptions {
  storage?: Storage;
  fetchImpl?: typeof fetch;
}

export function mediaDiagnostics(db: Pool, options: CloudMediaDiagnosticsOptions = {}) {
  const app = router();

  app.get('/:project/media/probe', async c => {
    const projectId = c.req.param('project');
    if (!projectId || projectId === INTERNAL_PROJECT_ID) return c.notFound();
    const relPath = c.req.query('path')?.trim() || '';
    if (!relPath) {
      return c.json({ error: 'Query param "path" is required' }, 400);
    }
    const lookup = extractAssetLookupKeys(relPath);
    if (!lookup) {
      return c.json({ error: 'Forbidden path' }, 403);
    }

    const actor = c.get('actor');
    if (await checkTvProjectAccess(db, actor, projectId) === 'hidden') return c.notFound();
    const workspaceId = actor.workspaceId;
    const { rows } = await db.query<{
      asset_id: string;
      blob_sha256: string | null;
      remote_cdn_url: string | null;
      size_bytes: string | null;
    }>(
      `SELECT a.asset_id, a.blob_sha256, a.remote_cdn_url, b.size_bytes::text
       FROM tv_project_assets a
       LEFT JOIN tv_workspace_blobs b
         ON b.workspace_id = a.workspace_id AND b.sha256 = a.blob_sha256
       WHERE a.workspace_id = $1 AND a.project_id = $2 AND a.asset_id = ANY($3::text[])
       ORDER BY (a.asset_id = $4) DESC
       LIMIT 1`,
      [workspaceId, projectId, lookup.candidates, lookup.leaf],
    );
    const asset = rows[0];
    if (!asset) {
      return c.json({ error: 'Asset file not found' }, 404);
    }

    const store = options.storage ?? stores.get(db);
    if (asset.blob_sha256 && store) {
      const totalSize = asset.size_bytes ? Number(asset.size_bytes) : undefined;
      try {
        const probed = await probeCloudStorageBlob(store, workspaceId, asset.blob_sha256, {
          totalSize: Number.isSafeInteger(totalSize) ? totalSize : undefined,
          signal: c.req.raw.signal,
          fetchImpl: options.fetchImpl,
        });
        if (probed) {
          return c.json(probed);
        }
      } catch {
        // Fall through to canvas metadata / extension fallback below.
      }
    }

    const { rows: canvasRows } = await db.query<{ graph: Record<string, unknown> | null }>(
      `SELECT graph FROM tv_canvases WHERE workspace_id = $1 AND project_id = $2`,
      [workspaceId, projectId],
    );
    return c.json(inferFallbackProbeFromCanvas(canvasRows, lookup.candidates, relPath));
  });

  app.on(['GET', 'POST'], '/:project/canvases/:canvas/media-health', async c => {
    const projectId = c.req.param('project');
    const canvasId = c.req.param('canvas');
    if (!projectId || !canvasId || projectId === INTERNAL_PROJECT_ID) return c.notFound();

    const actor = c.get('actor');
    if (await checkTvProjectAccess(db, actor, projectId) === 'hidden') return c.notFound();
    const workspaceId = actor.workspaceId;
    const { rows: canvasRows } = await db.query<{ graph: Record<string, unknown> | null }>(
      `SELECT graph FROM tv_canvases WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3`,
      [workspaceId, projectId, canvasId],
    );
    if (!canvasRows.length) return c.notFound();

    let requestedAssets: ConsumedMediaRef[] | undefined;
    let bodyCanvas: CanvasDocument | undefined;
    if (c.req.method === 'POST') {
      const rawBody = (await c.req.json().catch(() => ({}))) as {
        canvas?: CanvasDocument;
        assets?: Array<{ kind?: unknown; relativePath?: unknown; label?: unknown }>;
      };
      if (rawBody.canvas && typeof rawBody.canvas === 'object' && Array.isArray(rawBody.canvas.nodes)) {
        bodyCanvas = rawBody.canvas;
      }
      if (Array.isArray(rawBody.assets) && rawBody.assets.length <= MAX_HEALTH_ASSETS) {
        requestedAssets = [];
        for (const item of rawBody.assets) {
          if (
            !item ||
            typeof item !== 'object' ||
            typeof item.kind !== 'string' ||
            !VALID_MEDIA_KINDS.has(item.kind as MediaInputKind) ||
            typeof item.relativePath !== 'string' ||
            !item.relativePath.trim()
          ) {
            continue;
          }
          const relativePath = item.relativePath.trim();
          requestedAssets.push({
            kind: item.kind as MediaInputKind,
            relativePath,
            label:
              typeof item.label === 'string' && item.label.trim()
                ? item.label.trim()
                : mediaBaseName(relativePath),
          });
        }
      }
    }

    const storedGraph = canvasRows[0]?.graph ?? {};
    const canvasDoc =
      bodyCanvas ??
      ({
        id: canvasId,
        projectId,
        name: '',
        nodes: Array.isArray(storedGraph.nodes) ? storedGraph.nodes : [],
        edges: Array.isArray(storedGraph.edges) ? storedGraph.edges : [],
      } as unknown as CanvasDocument);

    const templateKeys = new Set<string>();
    for (const node of canvasDoc.nodes ?? []) {
      if (!node?.data) continue;
      for (const ref of [...(node.data.outputAssets ?? []), ...(node.data.inputAssets ?? [])]) {
        if (ref && isTemplateMedia(ref)) {
          templateKeys.add(mediaHealthKey(ref.kind, ref.relativePath));
        }
      }
    }

    const refs = requestedAssets ?? collectCanvasMediaRefs(canvasDoc);
    if (refs.length === 0) {
      return c.json({ mediaHealth: {} satisfies MediaHealthMap }, 200, { 'Cache-Control': 'no-store' });
    }

    const deduped = new Map<string, ConsumedMediaRef>();
    const allCandidateIds = new Set<string>();
    const lookupProjects = new Set<string>([projectId]);
    for (const ref of refs) {
      if (!ref.relativePath?.trim() || !isLocalRelativeMediaPath(ref.relativePath)) continue;
      const key = mediaHealthKey(ref.kind, ref.relativePath);
      if (templateKeys.has(key) || deduped.has(key)) continue;
      deduped.set(key, ref);
      if (ref.sourceProjectId?.trim() && ref.sourceProjectId.trim() !== INTERNAL_PROJECT_ID) {
        lookupProjects.add(ref.sourceProjectId.trim());
      }
      const lookup = extractAssetLookupKeys(ref.relativePath);
      if (lookup) {
        for (const candidate of lookup.candidates) allCandidateIds.add(candidate);
      }
    }

    if (deduped.size === 0) {
      return c.json({ mediaHealth: {} satisfies MediaHealthMap }, 200, { 'Cache-Control': 'no-store' });
    }

    const byProjectAndAsset = new Map<string, { blob_sha256: string | null; remote_cdn_url: string | null; size_bytes: string | null }>();
    if (allCandidateIds.size > 0) {
      const { rows } = await db.query<{
        project_id: string;
        asset_id: string;
        blob_sha256: string | null;
        remote_cdn_url: string | null;
        size_bytes: string | null;
      }>(
        `SELECT a.project_id, a.asset_id, a.blob_sha256, a.remote_cdn_url, b.size_bytes::text
         FROM tv_project_assets a
         LEFT JOIN tv_workspace_blobs b
           ON b.workspace_id = a.workspace_id AND b.sha256 = a.blob_sha256
         WHERE a.workspace_id = $1 AND a.project_id = ANY($2::text[]) AND a.asset_id = ANY($3::text[])`,
        [workspaceId, [...lookupProjects], [...allCandidateIds]],
      );
      for (const row of rows) {
        byProjectAndAsset.set(`${row.project_id}:${row.asset_id}`, row);
      }
    }

    const mediaHealth: Record<string, MediaInputDiagnostic> = {};
    for (const [key, ref] of deduped) {
      const lookup = extractAssetLookupKeys(ref.relativePath);
      if (!lookup) {
        mediaHealth[key] = {
          relativePath: ref.relativePath,
          kind: ref.kind,
          name: ref.label || mediaBaseName(ref.relativePath),
          reason: 'unreadable',
        };
        continue;
      }
      const targetProject = ref.sourceProjectId?.trim() || projectId;
      const matched = lookup.candidates.map(id => byProjectAndAsset.get(`${targetProject}:${id}`)).find(Boolean);
      if (!matched) {
        mediaHealth[key] = {
          relativePath: ref.relativePath,
          kind: ref.kind,
          name: ref.label || mediaBaseName(ref.relativePath),
          reason: 'missing',
        };
        continue;
      }
      if (matched.blob_sha256) {
        const sizeBytes = matched.size_bytes ? Number(matched.size_bytes) : 0;
        if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
          mediaHealth[key] = {
            relativePath: ref.relativePath,
            kind: ref.kind,
            name: ref.label || mediaBaseName(ref.relativePath),
            reason: 'empty',
            sizeBytes: 0,
          };
        }
      } else if (!matched.remote_cdn_url) {
        mediaHealth[key] = {
          relativePath: ref.relativePath,
          kind: ref.kind,
          name: ref.label || mediaBaseName(ref.relativePath),
          reason: 'missing',
        };
      }
    }

    return c.json({ mediaHealth }, 200, { 'Cache-Control': 'no-store' });
  });

  return app;
}
