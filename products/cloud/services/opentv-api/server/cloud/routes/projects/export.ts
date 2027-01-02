import { GetObjectCommand } from '@aws-sdk/client-s3';
import type { Context } from 'hono';
import JSZip from 'jszip';
import type { Pool } from 'pg';
import type { CloudEnv } from '../../auth/session.ts';
import { browserCanvas } from '../../failure-response.ts';
import { blobKey, type Storage } from '../../storage/index.ts';
import { normalizeGeneratedAssetId, stores } from '../assets/media.ts';
import { trackOpenTvExportFinished } from '../../tracking-v2.ts';
import { tvProjectReadableSql } from './common.ts';

const MAX_EXPORT_BYTES = 128 * 1024 * 1024;
const MAX_SINGLE_ASSET_BYTES = 64 * 1024 * 1024;

export type CloudProjectExportOptions = {
  mode?: 'full' | 'lightweight';
  includeSessions?: boolean;
};

type ExportCanvasRow = {
  id: string;
  graph: Record<string, unknown> | null;
  nodePositions: Record<string, { x: number; y: number }> | null;
  revision: string;
};

type ExportAssetRow = {
  assetId: string;
  blobSha256: string | null;
  remoteCdnUrl: string | null;
  sizeBytes: string | null;
};

function sanitizeArchiveFilename(title: string, projectId: string): string {
  const cleaned = title
    .replace(/[\r\n\t/\\:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const stem = cleaned || projectId;
  return `${stem}.opendesign-tv.zip`;
}

function buildContentDisposition(filename: string, projectId: string): string {
  const asciiFallback = `${projectId.replace(/[^a-zA-Z0-9._-]/g, '_') || 'project'}.opendesign-tv.zip`;
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

function isSafeRelativeZipPath(value: string): boolean {
  if (!value || value.startsWith('/') || value.includes('\\')) return false;
  return value.split('/').every(segment => segment.length > 0 && segment !== '.' && segment !== '..');
}

function collectReferencedAssets(
  graph: Record<string, unknown>,
  includeTakeHistory: boolean,
): { referencedIds: Set<string>; pathByAssetId: Map<string, string> } {
  const referencedIds = new Set<string>();
  const pathByAssetId = new Map<string, string>();
  const nodes = Array.isArray(graph.nodes) ? graph.nodes : [];

  const recordAsset = (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    const item = raw as Record<string, unknown>;
    const rawRel = typeof item.relativePath === 'string' ? item.relativePath.trim() : '';
    const rawId = typeof item.id === 'string' ? item.id.trim() : '';
    const candidate = rawRel || rawId;
    if (!candidate || /^https?:\/\//i.test(candidate)) return;
    const leaf = candidate.split('/').pop() ?? candidate;
    const normalized = normalizeGeneratedAssetId(leaf);
    if (!normalized) return;
    const keys = [normalized, leaf];
    if (rawId && !/^https?:\/\//i.test(rawId)) {
      keys.push(rawId, normalizeGeneratedAssetId(rawId));
    }
    const zipTarget =
      rawRel && isSafeRelativeZipPath(rawRel)
        ? (rawRel.startsWith('assets/') ? rawRel : `assets/${rawRel}`)
        : isSafeRelativeZipPath(leaf)
          ? `assets/${leaf}`
          : undefined;
    for (const key of keys) {
      if (!key) continue;
      referencedIds.add(key);
      if (zipTarget && !pathByAssetId.has(key)) {
        pathByAssetId.set(key, zipTarget);
      }
    }
  };

  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    const data = (node as { data?: unknown }).data;
    if (!data || typeof data !== 'object') continue;
    const d = data as Record<string, unknown>;
    if (Array.isArray(d.inputAssets)) d.inputAssets.forEach(recordAsset);
    if (Array.isArray(d.outputAssets)) d.outputAssets.forEach(recordAsset);
    if (includeTakeHistory && Array.isArray(d.takeHistory)) {
      for (const take of d.takeHistory) {
        if (take && typeof take === 'object' && Array.isArray((take as { outputAssets?: unknown }).outputAssets)) {
          ((take as { outputAssets: unknown[] }).outputAssets).forEach(recordAsset);
        }
      }
    }
  }
  return { referencedIds, pathByAssetId };
}

function materializeCanvasForExport(
  row: ExportCanvasRow,
  lightweight: boolean,
): Record<string, unknown> {
  const baseGraph = row.graph && typeof row.graph === 'object' ? { ...row.graph } : {};
  const positions = row.nodePositions && typeof row.nodePositions === 'object' ? row.nodePositions : {};
  const rawNodes = Array.isArray(baseGraph.nodes) ? baseGraph.nodes : [];
  const nodes = rawNodes.map(node => {
    if (!node || typeof node !== 'object') return node;
    const rec = { ...(node as Record<string, unknown>) };
    const id = typeof rec.id === 'string' ? rec.id : '';
    const pos = id ? positions[id] : undefined;
    if (pos && typeof pos.x === 'number' && typeof pos.y === 'number') {
      rec.position = { x: pos.x, y: pos.y };
    }
    if (lightweight && rec.data && typeof rec.data === 'object') {
      const nextData = { ...(rec.data as Record<string, unknown>) };
      delete nextData.takeHistory;
      delete nextData.activeTakeIndex;
      rec.data = nextData;
    }
    return rec;
  });
  return {
    ...baseGraph,
    id: row.id,
    revision: row.revision,
    nodes,
    edges: Array.isArray(baseGraph.edges) ? baseGraph.edges : [],
  };
}

async function readBlobBytes(
  store: Storage,
  bucket: string | undefined,
  key: string,
): Promise<Uint8Array | null> {
  const maybeClient = store.client as { send?: (cmd: unknown) => Promise<{ Body?: { transformToByteArray?: () => Promise<Uint8Array> } }> } | undefined;
  if (bucket && maybeClient && typeof maybeClient.send === 'function') {
    try {
      const response = await maybeClient.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (response.Body && typeof response.Body.transformToByteArray === 'function') {
        const bytes = await response.Body.transformToByteArray();
        if (bytes.byteLength <= MAX_SINGLE_ASSET_BYTES) return bytes;
        return null;
      }
    } catch {
      // Fall through to presigned GET if direct S3 client read is unavailable (e.g. test doubles).
    }
  }
  const signedUrl = await store.signGet(key).catch(() => '');
  if (!signedUrl || !/^https?:\/\//i.test(signedUrl)) return null;
  try {
    const res = await fetch(signedUrl, { signal: AbortSignal.timeout(15_000), redirect: 'error' });
    if (!res.ok) return null;
    const len = Number(res.headers.get('content-length'));
    if (Number.isFinite(len) && len > MAX_SINGLE_ASSET_BYTES) {
      await res.body?.cancel();
      return null;
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.byteLength <= MAX_SINGLE_ASSET_BYTES ? buf : null;
  } catch {
    return null;
  }
}

export async function exportCloudProjectBundle(
  c: Context<CloudEnv>,
  db: Pool,
  projectId: string,
  options: CloudProjectExportOptions = {},
  storageOverride?: Storage,
  env?: NodeJS.ProcessEnv,
): Promise<Response> {
  const actor = c.get('actor');
  const workspaceId = actor.workspaceId;
  const startedAt = Date.now();
  const projectRes = await db.query<{ id: string; title: string; createdAt: string }>(
    `SELECT project_id AS id, title, created_at AS "createdAt"
     FROM tv_projects
     WHERE workspace_id = $1 AND project_id = $2
       AND ${tvProjectReadableSql('', '$3', '$4')}`,
    [workspaceId, projectId, actor.workspaceType ?? 'personal', actor.memberId],
  );
  if (!projectRes.rows.length) return c.notFound();
  const project = projectRes.rows[0];

  const canvasRes = await db.query<ExportCanvasRow>(
    `SELECT canvas_id AS id, graph, node_positions AS "nodePositions", revision::text
     FROM tv_canvases
     WHERE workspace_id = $1 AND project_id = $2
     ORDER BY canvas_id`,
    [workspaceId, projectId],
  );
  const lightweight = options.mode === 'lightweight';
  const referencedIds = new Set<string>();
  const pathByAssetId = new Map<string, string>();
  const canvasEntries: Array<{ id: string; name: string; file: string; doc: Record<string, unknown> }> = [];

  for (const [idx, row] of canvasRes.rows.entries()) {
    const doc = materializeCanvasForExport(browserCanvas(row), lightweight);
    const { referencedIds: refs, pathByAssetId: paths } = collectReferencedAssets(doc, !lightweight);
    for (const id of refs) referencedIds.add(id);
    for (const [id, rel] of paths) {
      if (!pathByAssetId.has(id)) pathByAssetId.set(id, rel);
    }
    const canvasName = typeof doc.name === 'string' && doc.name.trim() ? doc.name.trim() : `Canvas ${idx + 1}`;
    const safeCanvasId = row.id.replace(/[^a-zA-Z0-9._-]/g, '_') || `canvas-${idx + 1}`;
    canvasEntries.push({
      id: row.id,
      name: canvasName,
      file: `canvases/${safeCanvasId}.canvas.json`,
      doc,
    });
  }

  const assetRes = await db.query<ExportAssetRow>(
    `SELECT a.asset_id AS "assetId", a.blob_sha256 AS "blobSha256",
            a.remote_cdn_url AS "remoteCdnUrl", b.size_bytes::text AS "sizeBytes"
     FROM tv_project_assets a
     LEFT JOIN tv_workspace_blobs b
       ON b.workspace_id = a.workspace_id AND b.sha256 = a.blob_sha256
     WHERE a.workspace_id = $1 AND a.project_id = $2
     ORDER BY a.asset_id`,
    [workspaceId, projectId],
  );

  const zip = new JSZip();
  zip.file(
    'project.json',
    JSON.stringify(
      {
        version: 1,
        id: project.id,
        name: project.title,
        title: project.title,
        createdAt: project.createdAt,
        exportedAt: new Date().toISOString(),
        exportMode: lightweight ? 'lightweight' : 'full',
        canvases: canvasEntries.map(entry => ({
          id: entry.id,
          name: entry.name,
          file: entry.file,
        })),
      },
      null,
      2,
    ),
  );

  for (const entry of canvasEntries) {
    zip.file(entry.file, JSON.stringify(entry.doc, null, 2));
  }

  const store = storageOverride ?? stores.get(db);
  const bucket = env?.S3_BUCKET ?? process.env.S3_BUCKET;
  let totalAssetBytes = 0;

  if (store) {
    for (const row of assetRes.rows) {
      if (!row.blobSha256) continue;
      const normalized = normalizeGeneratedAssetId(row.assetId);
      if (lightweight && !referencedIds.has(normalized) && !referencedIds.has(row.assetId)) {
        continue;
      }
      const declaredSize = row.sizeBytes ? Number(row.sizeBytes) : 0;
      if (declaredSize > MAX_SINGLE_ASSET_BYTES || totalAssetBytes + declaredSize > MAX_EXPORT_BYTES) {
        continue;
      }
      const bytes = await readBlobBytes(store, bucket, blobKey(workspaceId, row.blobSha256));
      if (!bytes) continue;
      if (totalAssetBytes + bytes.byteLength > MAX_EXPORT_BYTES) break;
      totalAssetBytes += bytes.byteLength;
      const zipPath =
        pathByAssetId.get(normalized)
        ?? pathByAssetId.get(row.assetId)
        ?? (isSafeRelativeZipPath(row.assetId) ? `assets/${row.assetId}` : `assets/${normalized}`);
      zip.file(zipPath, bytes, { binary: true });
    }
  }

  try {
    const archiveBuffer = await zip.generateAsync({
      type: 'uint8array',
      compression: 'DEFLATE',
      compressionOptions: { level: 3 },
    });
    const filename = sanitizeArchiveFilename(project.title, project.id);
    trackOpenTvExportFinished(
      {
        accountId: actor.appUserId || actor.memberId,
        workspaceId: actor.workspaceId,
        workspaceType: actor.workspaceType,
      },
      {
        workId: project.id,
        format: 'source_zip',
        caller: 'user',
        outcome: 'success',
        durationMs: Date.now() - startedAt,
      },
      env,
    );
    return new Response(new Uint8Array(archiveBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': buildContentDisposition(filename, project.id),
        'Content-Length': String(archiveBuffer.byteLength),
        'X-Export-Filename': encodeURIComponent(filename),
      },
    });
  } catch (error) {
    trackOpenTvExportFinished(
      {
        accountId: actor.appUserId || actor.memberId,
        workspaceId: actor.workspaceId,
        workspaceType: actor.workspaceType,
      },
      {
        workId: project.id,
        format: 'source_zip',
        caller: 'user',
        outcome: 'failure',
        failureStage: 'package',
        failureCode: 'package_failed',
        failureCategory: 'infra',
        durationMs: Date.now() - startedAt,
      },
      env,
    );
    throw error;
  }
}
