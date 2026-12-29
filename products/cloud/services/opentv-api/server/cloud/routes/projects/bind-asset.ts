import { createHash, randomUUID } from 'node:crypto';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import type { Pool } from 'pg';
import { z } from 'zod';
import {
  OPENTV_APP_PREFIX,
  TV_ASSET_SHA256_RE,
  isUnsafeExternalAssetRef,
  type TvInternalBindNodeAssetResponse,
  type TvInternalIngestProjectAssetResponse,
} from '../../../../../../packages/opentv-contracts/index.ts';
import { blobKey, type Storage } from '../../storage/index.ts';
import {
  INTERNAL_ADAPT_PROJECT_ID,
  extractCanvasAssetMetadata,
  normalizeGeneratedAssetId,
  stores,
} from '../assets/media.ts';
import { bucketOf } from '../assets/objects.ts';
import { applyNodeMutationWithDownstreamStale } from './canvas-mutations.ts';
import { transaction } from './common.ts';

const UUID_RE = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export const bindNodeAssetInputSchema = z.object({
  assetId: z.string().trim().min(1).max(256).optional(),
  sourceProjectId: z.string().trim().min(1).max(128).optional(),
  blobSha256: z.string().trim().regex(TV_ASSET_SHA256_RE, 'blobSha256 must be a 64-char hex digest').optional(),
  expectedRevision: z.string().trim().min(1).max(64).optional(),
  kind: z.enum(['image', 'video', 'audio']).optional(),
  name: z.string().trim().min(1).max(256).optional(),
  requestId: z.string().trim().min(1).max(128).optional(),
}).refine(v => Boolean(v.assetId || v.blobSha256), {
  message: 'assetId or blobSha256 is required',
});

export type BindNodeAssetInput = z.infer<typeof bindNodeAssetInputSchema>;

type NodeMediaKind = 'image' | 'video' | 'audio';
type ClassifiedMediaKind = NodeMediaKind | 'unsupported';

function classifyAssetHint(hint: string | undefined): ClassifiedMediaKind | undefined {
  if (!hint) return undefined;
  const clean = hint.split(/[?#]/)[0]?.toLowerCase() ?? '';
  if (/\.(?:png|jpe?g|webp|gif)$/.test(clean)) return 'image';
  if (/\.(?:mp4|webm|mov)$/.test(clean)) return 'video';
  if (/\.(?:mp3|wav|m4a|aac|ogg|flac)$/.test(clean)) return 'audio';
  // Any other explicit file extension (e.g. .svg, .txt, .json, .srt, .glb) is not bindable to image/video/audio slots.
  if (/\.[a-z0-9]{1,8}$/.test(clean)) return 'unsupported';
  return undefined;
}

function asciiSlice(bytes: Uint8Array, start: number, end: number): string {
  if (bytes.length < end) return '';
  let out = '';
  for (let i = start; i < end; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

/**
 * Pure magic-byte + Content-Type classifier for stored workspace blobs when DB metadata
 * (canvas graph or stored filename extension) does not identify the asset's media kind.
 */
export function sniffMediaKindFromHeader(
  bytes: Uint8Array,
  contentType?: string,
): { kind: ClassifiedMediaKind; ext?: string } | undefined {
  if (bytes.length === 0) return { kind: 'unsupported' };
  // Images
  if (
    bytes.length >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return { kind: 'image', ext: '.png' };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { kind: 'image', ext: '.jpg' };
  }
  const head6 = asciiSlice(bytes, 0, 6);
  if (head6 === 'GIF87a' || head6 === 'GIF89a') {
    return { kind: 'image', ext: '.gif' };
  }
  const head4 = asciiSlice(bytes, 0, 4);
  if (head4 === 'RIFF' && bytes.length >= 12) {
    const form = asciiSlice(bytes, 8, 12);
    if (form === 'WEBP') return { kind: 'image', ext: '.webp' };
    if (form === 'WAVE') return { kind: 'audio', ext: '.wav' };
  }
  // ISO BMFF (MP4 / MOV / M4A)
  if (bytes.length >= 12 && asciiSlice(bytes, 4, 8) === 'ftyp') {
    const brand = asciiSlice(bytes, 8, 12);
    if (brand === 'M4A ' || brand === 'M4B ' || brand === 'M4P ' || brand === 'mp4a') {
      return { kind: 'audio', ext: '.m4a' };
    }
    if (brand === 'qt  ') {
      return { kind: 'video', ext: '.mov' };
    }
    if (
      brand === 'isom' || brand === 'iso2' || brand === 'iso4' || brand === 'iso5' || brand === 'iso6'
      || brand === 'mp41' || brand === 'mp42' || brand === 'avc1' || brand === 'M4V '
      || brand === 'f4v ' || brand === 'dash' || brand === '3gp4' || brand === '3gp5' || brand === '3gp6'
    ) {
      return { kind: 'video', ext: '.mp4' };
    }
    return { kind: 'unsupported' };
  }
  // WebM / EBML
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { kind: 'video', ext: '.webm' };
  }
  // Audio
  if (head4 === 'OggS') return { kind: 'audio', ext: '.ogg' };
  if (head4 === 'fLaC') return { kind: 'audio', ext: '.flac' };
  if (asciiSlice(bytes, 0, 3) === 'ID3') return { kind: 'audio', ext: '.mp3' };
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) !== 0x00) {
    return { kind: 'audio', ext: '.mp3' };
  }
  // Explicit non-media documents/markup
  if (head4 === '%PDF' || (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)) {
    return { kind: 'unsupported' };
  }
  const textPrefix = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 32)).trimStart().toLowerCase();
  if (
    textPrefix.startsWith('<svg')
    || textPrefix.startsWith('<?xml')
    || textPrefix.startsWith('<!doctype')
    || textPrefix.startsWith('<html')
  ) {
    return { kind: 'unsupported' };
  }

  // Fallback to S3 Content-Type only when magic bytes were inconclusive (never trust octet-stream).
  const mime = contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (mime === 'image/png') return { kind: 'image', ext: '.png' };
  if (mime === 'image/jpeg') return { kind: 'image', ext: '.jpg' };
  if (mime === 'image/webp') return { kind: 'image', ext: '.webp' };
  if (mime === 'image/gif') return { kind: 'image', ext: '.gif' };
  if (mime === 'video/mp4') return { kind: 'video', ext: '.mp4' };
  if (mime === 'video/webm') return { kind: 'video', ext: '.webm' };
  if (mime === 'video/quicktime') return { kind: 'video', ext: '.mov' };
  if (mime === 'audio/mpeg' || mime === 'audio/mp3') return { kind: 'audio', ext: '.mp3' };
  if (mime === 'audio/wav' || mime === 'audio/x-wav') return { kind: 'audio', ext: '.wav' };
  if (mime === 'audio/mp4' || mime === 'audio/aac') return { kind: 'audio', ext: '.m4a' };
  if (mime === 'audio/ogg') return { kind: 'audio', ext: '.ogg' };
  if (mime === 'audio/flac') return { kind: 'audio', ext: '.flac' };
  if (mime && mime !== 'application/octet-stream' && mime !== 'binary/octet-stream') {
    return { kind: 'unsupported' };
  }
  return undefined;
}

async function sniffWorkspaceBlobMediaKind(
  store: Storage,
  workspaceId: string,
  sha256: string,
): Promise<{ kind: ClassifiedMediaKind; ext?: string } | undefined> {
  try {
    const Bucket = await bucketOf(store);
    const Key = blobKey(workspaceId, sha256);
    const res = await store.client.send(
      new GetObjectCommand({ Bucket, Key, Range: 'bytes=0-31' }),
      { abortSignal: AbortSignal.timeout(5000) },
    );
    const raw = res.Body ? await res.Body.transformToByteArray() : new Uint8Array();
    return sniffMediaKindFromHeader(raw.subarray(0, 32), res.ContentType);
  } catch {
    return undefined;
  }
}

function inferExtFromHints(hints: Array<string | undefined>, kind: NodeMediaKind): string {
  for (const hint of hints) {
    if (!hint) continue;
    const clean = hint.split(/[?#]/)[0]?.toLowerCase() ?? '';
    const match = /\.(png|jpe?g|webp|gif|mp4|webm|mov|mp3|wav|m4a|aac|ogg)$/.exec(clean);
    if (!match) continue;
    const ext = `.${match[1]}`;
    if (kind === 'image' && /\.(png|jpe?g|webp|gif)$/.test(ext)) return ext;
    if (kind === 'video' && /\.(mp4|webm|mov)$/.test(ext)) return ext;
    if (kind === 'audio' && /\.(mp3|wav|m4a|aac|ogg)$/.test(ext)) return ext;
  }
  return kind === 'image' ? '.png' : kind === 'audio' ? '.mp3' : '.mp4';
}

export const MAX_INTERNAL_ASSET_INGEST_BYTES = 50 * 1024 * 1024;

const EXT_TO_CANONICAL_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
};

export type IngestProjectAssetOutcome =
  | { ok: true; status: 201; body: TvInternalIngestProjectAssetResponse }
  | { ok: false; status: 400 | 404 | 413 | 503; error: string; details?: Record<string, unknown> };

type IngestInput = { bytes: Uint8Array; filename?: string; mimeType?: string; expectedSha256?: string };
type AdaptIngestOutcome = Exclude<IngestProjectAssetOutcome, { ok: true }>
  | { ok: true; status: 201; body: { blobSha256: string } };

/**
 * Controlled S2S ingestion of an already-authenticated workspace library asset
 * (e.g. OpenGame chat upload or workspace library media) into OpenTV's content-addressed
 * blob store (`tv_workspace_blobs` + `tv_project_assets`) so `bind_node_asset` can bind it
 * seamlessly without exposing external URL fetching (OPEND-8555).
 */
export function ingestVerifiedWorkspaceBlob(
  db: Pool, scope: { workspaceId: string; projectId: string }, input: IngestInput, opts?: { storage?: Storage },
): Promise<IngestProjectAssetOutcome>;
export function ingestVerifiedWorkspaceBlob(
  db: Pool, scope: { workspaceId: string; adapt: true }, input: IngestInput, opts?: { storage?: Storage },
): Promise<AdaptIngestOutcome>;
export async function ingestVerifiedWorkspaceBlob(
  db: Pool,
  scope: { workspaceId: string; projectId: string } | { workspaceId: string; adapt: true },
  input: IngestInput,
  opts?: { storage?: Storage },
): Promise<IngestProjectAssetOutcome | AdaptIngestOutcome> {
  if ('projectId' in scope && scope.projectId === INTERNAL_ADAPT_PROJECT_ID) {
    return { ok: false, status: 404, error: 'PROJECT_NOT_FOUND' };
  }
  const { bytes } = input;
  if (!bytes || bytes.byteLength === 0) {
    return {
      ok: false,
      status: 400,
      error: 'EMPTY_ASSET',
      details: { message: 'Ingested asset payload must not be empty.' },
    };
  }
  if (bytes.byteLength > MAX_INTERNAL_ASSET_INGEST_BYTES) {
    return {
      ok: false,
      status: 413,
      error: 'ASSET_TOO_LARGE',
      details: {
        message: `Asset size (${bytes.byteLength} bytes) exceeds the ${MAX_INTERNAL_ASSET_INGEST_BYTES}-byte limit.`,
      },
    };
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (input.expectedSha256 && input.expectedSha256.trim().toLowerCase() !== sha256) {
    return {
      ok: false,
      status: 400,
      error: 'DIGEST_MISMATCH',
      details: { message: 'Asset SHA-256 digest does not match expectedSha256.' },
    };
  }

  const sniffed = sniffMediaKindFromHeader(bytes.subarray(0, 32), 'adapt' in scope ? undefined : input.mimeType);
  if ('adapt' in scope && sniffed?.kind !== 'video') {
    return { ok: false, status: 400, error: 'VIDEO_REQUIRED' };
  }
  if (!sniffed || sniffed.kind === 'unsupported') {
    return {
      ok: false,
      status: 400,
      error: 'UNSUPPORTED_MEDIA_TYPE',
      details: {
        message: 'Only verified image, video, and audio assets may be ingested into OpenTV.',
      },
    };
  }
  const mediaKind: NodeMediaKind = sniffed.kind;

  const activeStorage = opts?.storage ?? stores.get(db);
  if (!activeStorage) {
    return {
      ok: false,
      status: 503,
      error: 'STORAGE_UNAVAILABLE',
      details: { message: 'OpenTV asset storage is not configured.' },
    };
  }

  const dest = blobKey(scope.workspaceId, sha256);
  const canonicalMime = (sniffed.ext && EXT_TO_CANONICAL_MIME[sniffed.ext])
    || (mediaKind === 'image' ? 'image/png' : mediaKind === 'audio' ? 'audio/mpeg' : 'video/mp4');

  return transaction(db, async client => {
    if ('projectId' in scope) {
      const projectRes = await client.query(
        `SELECT 1 FROM tv_projects WHERE workspace_id = $1 AND project_id = $2 FOR KEY SHARE`,
        [scope.workspaceId, scope.projectId],
      );
      if (!projectRes.rows.length) {
        return { ok: false as const, status: 404 as const, error: 'PROJECT_NOT_FOUND' };
      }
    }

    await client.query(
      `INSERT INTO tv_workspace_blobs(workspace_id, sha256, s3_key, size_bytes)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (workspace_id, sha256) DO UPDATE
       SET unreferenced_at = CASE WHEN tv_workspace_blobs.ref_count = 0 THEN now() END`,
      [scope.workspaceId, sha256, dest, bytes.byteLength],
    );

    const alreadyStored = await activeStorage.exists(dest);
    if (!alreadyStored) {
      await activeStorage.put(dest, bytes, canonicalMime);
    }
    // Like a browser direct upload, this blob is referenced by the source
    // when analysis starts. There is no user project until build_workflow.
    if ('adapt' in scope) {
      return { ok: true as const, status: 201 as const, body: { blobSha256: sha256 } };
    }

    const existing = await client.query<{ asset_id: string }>(
      `SELECT asset_id FROM tv_project_assets
       WHERE workspace_id = $1 AND project_id = $2 AND blob_sha256 = $3
       LIMIT 1`,
      [scope.workspaceId, scope.projectId, sha256],
    );
    let assetId: string;
    if (existing.rows.length) {
      assetId = existing.rows[0].asset_id;
    } else {
      assetId = randomUUID();
      await client.query(
        `INSERT INTO tv_project_assets(workspace_id, project_id, asset_id, blob_sha256)
         VALUES ($1, $2, $3, $4)`,
        [scope.workspaceId, scope.projectId, assetId, sha256],
      );
    }

    return {
      ok: true as const,
      status: 201 as const,
      body: {
        projectId: scope.projectId,
        assetId,
        blobSha256: sha256,
        kind: mediaKind,
        sizeBytes: bytes.byteLength,
        deduplicated: alreadyStored,
      },
    };
  });
}

export type BindNodeAssetOutcome =
  | { ok: true; status: 200; body: TvInternalBindNodeAssetResponse; canvas: Record<string, unknown>; node: Record<string, unknown> }
  | { ok: false; status: 400 | 404 | 409; error: string; details?: Record<string, unknown> };

/**
 * Controlled, workspace-authenticated binding of an existing real workspace asset
 * onto a target TV canvas node's output slot (OPEND-8432).
 *
 * Security invariants:
 * - Strictly rejects external URLs (`http(s)://`, `data:`, etc.) and path traversal —
 *   callers can only bind assets verified in `tv_project_assets`, `tv_materials`, or
 *   `tv_workspace_blobs` for `workspaceId`.
 * - Enforces media-kind parity against the target node type (`image`/`video`/`audio`).
 * - Enforces optimistic CAS (`expectedRevision`) when supplied.
 * - Registers a UUID-addressed asset reference in the target project's `tv_project_assets`
 *   so frontend thumbnail rendering (`assetFile`) and downstream `readAsset` (`OPEND-8354`),
 *   export, and stitch all resolve it deterministically without cross-project collisions.
 */
export async function bindVerifiedWorkspaceAssetToNode(
  db: Pool,
  scope: {
    workspaceId: string;
    projectId: string;
    canvasId?: string;
    nodeId: string;
  },
  input: BindNodeAssetInput,
  opts?: { storage?: Storage },
): Promise<BindNodeAssetOutcome> {
  if (scope.projectId === INTERNAL_ADAPT_PROJECT_ID) {
    return { ok: false, status: 404, error: 'CANVAS_NOT_FOUND' };
  }
  if (input.sourceProjectId === INTERNAL_ADAPT_PROJECT_ID) {
    return {
      ok: false,
      status: 404,
      error: 'WORKSPACE_ASSET_NOT_FOUND',
      details: { message: 'Referenced asset was not found in this workspace.' },
    };
  }
  if (input.assetId && isUnsafeExternalAssetRef(input.assetId)) {
    return {
      ok: false,
      status: 400,
      error: 'TV_UNVERIFIED_EXTERNAL_ASSET_FORBIDDEN',
      details: { message: 'Only verified workspace assets (assetId or blobSha256) may be bound to a canvas node.' },
    };
  }

  return transaction(db, async client => {
    // 1. Lock target canvas row
    const canvasRes = await client.query<{
      id: string;
      graph: Record<string, unknown> | null;
      nodePositions: Record<string, { x: number; y: number }> | null;
      revision: string;
    }>(
      `SELECT canvas_id AS id, graph, node_positions AS "nodePositions", revision::text
       FROM tv_canvases
       WHERE workspace_id = $1 AND project_id = $2 AND ($3::text IS NULL OR canvas_id = $3)
       ORDER BY canvas_id
       LIMIT 1
       FOR UPDATE`,
      [scope.workspaceId, scope.projectId, scope.canvasId ?? null],
    );
    if (!canvasRes.rows.length) {
      return { ok: false, status: 404, error: 'CANVAS_NOT_FOUND' };
    }
    const current = canvasRes.rows[0];
    if (input.expectedRevision && input.expectedRevision !== current.revision) {
      return {
        ok: false,
        status: 409,
        error: 'REVISION_CONFLICT',
        details: { currentRevision: current.revision },
      };
    }

    const baseGraph = current.graph && typeof current.graph === 'object' ? current.graph : {};
    const nodes = Array.isArray(baseGraph.nodes) ? (baseGraph.nodes as Array<Record<string, unknown>>) : [];
    const edges = Array.isArray(baseGraph.edges) ? (baseGraph.edges as Array<Record<string, unknown>>) : [];
    const targetIdx = nodes.findIndex(n => n && typeof n === 'object' && n.id === scope.nodeId);
    if (targetIdx < 0) {
      return { ok: false, status: 404, error: 'NODE_NOT_FOUND' };
    }
    const targetNode = nodes[targetIdx];
    const nodeType = typeof targetNode.type === 'string' ? targetNode.type.toLowerCase() : '';
    if (nodeType !== 'image' && nodeType !== 'video' && nodeType !== 'audio') {
      return {
        ok: false,
        status: 400,
        error: 'NODE_TYPE_NOT_BINDABLE',
        details: { nodeType, message: 'Only image, video, and audio canvas nodes accept bound media assets.' },
      };
    }
    const expectedKind = nodeType as NodeMediaKind;

    // 2. Verify asset exists in this workspace (`tv_project_assets`, `tv_materials`, or `tv_workspace_blobs`)
    let resolvedSourceProjectId: string | null = null;
    let resolvedSourceAssetId: string | null = null;
    let resolvedSourceName: string | undefined;
    let resolvedBlobSha256: string | null = null;
    let resolvedRemoteCdnUrl: string | null = null;

    if (input.assetId) {
      const leaf = input.assetId.split('/').pop() ?? input.assetId;
      const normalized = normalizeGeneratedAssetId(leaf);
      const assetLookup = await client.query<{
        project_id: string;
        asset_id: string;
        blob_sha256: string | null;
        remote_cdn_url: string | null;
      }>(
        `SELECT project_id, asset_id, blob_sha256, remote_cdn_url
         FROM tv_project_assets
         WHERE workspace_id = $1
           AND project_id <> $6
           AND ($2::text IS NULL OR project_id = $2)
           AND (asset_id = $3 OR asset_id = $4)
         ORDER BY (project_id = $5) DESC, (asset_id = $3) DESC
         LIMIT 1`,
        [scope.workspaceId, input.sourceProjectId ?? null, leaf, normalized, scope.projectId, INTERNAL_ADAPT_PROJECT_ID],
      );
      if (assetLookup.rows.length) {
        const hit = assetLookup.rows[0];
        resolvedSourceProjectId = hit.project_id;
        resolvedSourceAssetId = hit.asset_id;
        resolvedBlobSha256 = hit.blob_sha256;
        resolvedRemoteCdnUrl = hit.remote_cdn_url;
      } else if (!input.sourceProjectId) {
        const materialLookup = await client.query<{
          material_id: string;
          blob_sha256: string;
          name: string;
        }>(
          `SELECT material_id, blob_sha256, name
           FROM tv_materials
           WHERE workspace_id = $1 AND (material_id = $2 OR material_id = $3)
           LIMIT 1`,
          [scope.workspaceId, leaf, normalized],
        );
        if (materialLookup.rows.length) {
          const hit = materialLookup.rows[0];
          resolvedSourceAssetId = hit.material_id;
          resolvedSourceName = hit.name;
          resolvedBlobSha256 = hit.blob_sha256;
        }
      }
    }

    if (!resolvedBlobSha256 && !resolvedRemoteCdnUrl && input.blobSha256) {
      const sha = input.blobSha256.toLowerCase();
      const blobLookup = await client.query<{ sha256: string }>(
        `SELECT sha256 FROM tv_workspace_blobs WHERE workspace_id = $1 AND sha256 = $2 LIMIT 1`,
        [scope.workspaceId, sha],
      );
      if (blobLookup.rows.length) {
        resolvedBlobSha256 = blobLookup.rows[0].sha256;
        // Recover server-side metadata if a visible project asset or material already references this blob.
        const linkedAsset = await client.query<{ project_id: string; asset_id: string }>(
          `SELECT project_id, asset_id
           FROM tv_project_assets
           WHERE workspace_id = $1 AND project_id <> $3 AND blob_sha256 = $2
           ORDER BY (project_id = $4) DESC
           LIMIT 1`,
          [scope.workspaceId, sha, INTERNAL_ADAPT_PROJECT_ID, scope.projectId],
        );
        if (linkedAsset.rows.length) {
          resolvedSourceProjectId = linkedAsset.rows[0].project_id;
          resolvedSourceAssetId = linkedAsset.rows[0].asset_id;
        } else {
          const linkedMaterial = await client.query<{ material_id: string; name: string }>(
            `SELECT material_id, name
             FROM tv_materials
             WHERE workspace_id = $1 AND blob_sha256 = $2
             LIMIT 1`,
            [scope.workspaceId, sha],
          );
          if (linkedMaterial.rows.length) {
            resolvedSourceAssetId = linkedMaterial.rows[0].material_id;
            resolvedSourceName = linkedMaterial.rows[0].name;
          } else {
            // Never copy caller-supplied `input.assetId` into server-verified metadata;
            // force S3 magic-byte / Content-Type verification when no DB row describes the blob.
            resolvedSourceAssetId = randomUUID();
          }
        }
      }
    }

    if (!resolvedSourceAssetId || (!resolvedBlobSha256 && !resolvedRemoteCdnUrl)) {
      return {
        ok: false,
        status: 404,
        error: 'WORKSPACE_ASSET_NOT_FOUND',
        details: { message: 'Referenced asset was not found in this workspace.' },
      };
    }

    // 3. Validate media kind from verified server metadata BEFORE trusting caller hints.
    let verifiedKind: ClassifiedMediaKind | undefined;
    if (resolvedSourceProjectId) {
      const sourceCanvases = await client.query<{
        projectId: string;
        canvasId: string;
        graph: Record<string, unknown> | null;
      }>(
        `SELECT project_id AS "projectId", canvas_id AS "canvasId", graph
         FROM tv_canvases
         WHERE workspace_id = $1 AND project_id = $2`,
        [scope.workspaceId, resolvedSourceProjectId],
      );
      const metaIndex = extractCanvasAssetMetadata(sourceCanvases.rows);
      const normId = normalizeGeneratedAssetId(resolvedSourceAssetId);
      const meta =
        metaIndex.get(`${resolvedSourceProjectId}:${resolvedSourceAssetId}`)
        ?? metaIndex.get(`${resolvedSourceProjectId}:${normId}`);
      if (meta) {
        if (meta.kind === 'image' || meta.kind === 'video' || meta.kind === 'audio') {
          verifiedKind = meta.kind;
        } else if (meta.kind !== 'other') {
          verifiedKind = 'unsupported';
        }
      }
    }
    const dbHintKind =
      verifiedKind
      ?? classifyAssetHint(resolvedSourceName)
      ?? classifyAssetHint(resolvedSourceAssetId)
      ?? classifyAssetHint(resolvedRemoteCdnUrl ?? undefined);
    const activeStorage = opts?.storage ?? stores.get(db);
    const sniffed =
      !dbHintKind && resolvedBlobSha256 && activeStorage
        ? await sniffWorkspaceBlobMediaKind(activeStorage, scope.workspaceId, resolvedBlobSha256)
        : undefined;
    const serverHintKind = dbHintKind ?? sniffed?.kind;
    const callerHintKind =
      classifyAssetHint(input.name)
      ?? classifyAssetHint(input.assetId);

    if (serverHintKind === 'unsupported' || callerHintKind === 'unsupported') {
      return {
        ok: false,
        status: 400,
        error: 'ASSET_KIND_MISMATCH',
        details: { expectedKind, actualKind: 'unsupported' },
      };
    }
    if (serverHintKind && input.kind && input.kind !== serverHintKind) {
      return {
        ok: false,
        status: 400,
        error: 'ASSET_KIND_MISMATCH',
        details: { expectedKind, actualKind: serverHintKind, requestedKind: input.kind },
      };
    }
    if (serverHintKind && callerHintKind && callerHintKind !== serverHintKind) {
      return {
        ok: false,
        status: 400,
        error: 'ASSET_KIND_MISMATCH',
        details: { expectedKind, actualKind: serverHintKind, requestedKind: callerHintKind },
      };
    }
    if (input.kind && callerHintKind && input.kind !== callerHintKind) {
      return {
        ok: false,
        status: 400,
        error: 'ASSET_KIND_MISMATCH',
        details: { expectedKind, actualKind: callerHintKind, requestedKind: input.kind },
      };
    }

    // Never trust caller-supplied `input.kind` or filename suffix when verified server
    // metadata (canvas graph, stored filename/material extension, or blob magic bytes) is absent.
    const resolvedKind = serverHintKind;
    if (!resolvedKind) {
      return {
        ok: false,
        status: 400,
        error: 'ASSET_KIND_UNKNOWN',
        details: {
          expectedKind,
          message: 'Could not verify asset media kind from workspace metadata or stored media bytes.',
        },
      };
    }
    if (resolvedKind !== expectedKind) {
      return {
        ok: false,
        status: 400,
        error: 'ASSET_KIND_MISMATCH',
        details: { expectedKind, actualKind: resolvedKind },
      };
    }

    // 4. Bind asset row into target project under a UUID-compatible asset_id so both
    // `GET /projects/:project/assets/:file` (assetFile) and downstream `readAsset` resolve reliably.
    const candidateUuid = UUID_RE.test(resolvedSourceAssetId) ? resolvedSourceAssetId : null;
    let targetAssetId: string;
    if (candidateUuid) {
      const existingTarget = await client.query<{
        blob_sha256: string | null;
        remote_cdn_url: string | null;
      }>(
        `SELECT blob_sha256, remote_cdn_url
         FROM tv_project_assets
         WHERE workspace_id = $1 AND project_id = $2 AND asset_id = $3
         LIMIT 1`,
        [scope.workspaceId, scope.projectId, candidateUuid],
      );
      if (!existingTarget.rows.length) {
        targetAssetId = candidateUuid;
        await client.query(
          `INSERT INTO tv_project_assets(workspace_id, project_id, asset_id, blob_sha256, remote_cdn_url)
           VALUES ($1, $2, $3, $4, $5)`,
          [scope.workspaceId, scope.projectId, targetAssetId, resolvedBlobSha256, resolvedRemoteCdnUrl],
        );
      } else if (
        existingTarget.rows[0].blob_sha256 === resolvedBlobSha256
        && existingTarget.rows[0].remote_cdn_url === resolvedRemoteCdnUrl
      ) {
        targetAssetId = candidateUuid;
      } else {
        targetAssetId = randomUUID();
        await client.query(
          `INSERT INTO tv_project_assets(workspace_id, project_id, asset_id, blob_sha256, remote_cdn_url)
           VALUES ($1, $2, $3, $4, $5)`,
          [scope.workspaceId, scope.projectId, targetAssetId, resolvedBlobSha256, resolvedRemoteCdnUrl],
        );
      }
    } else {
      targetAssetId = randomUUID();
      await client.query(
        `INSERT INTO tv_project_assets(workspace_id, project_id, asset_id, blob_sha256, remote_cdn_url)
         VALUES ($1, $2, $3, $4, $5)`,
        [scope.workspaceId, scope.projectId, targetAssetId, resolvedBlobSha256, resolvedRemoteCdnUrl],
      );
    }

    // 5. Write bound asset into node outputAssets & takeHistory/takes, mark completed, clear stale,
    //    and mark downstream nodes with existing output stale so DAG freshness stays consistent.
    const existingData = targetNode.data && typeof targetNode.data === 'object'
      ? (targetNode.data as Record<string, unknown>)
      : {};
    const ext =
      sniffed?.ext
      ?? inferExtFromHints(
        [resolvedSourceName, resolvedSourceAssetId, resolvedRemoteCdnUrl ?? undefined, input.name, input.assetId],
        expectedKind,
      );
    const relativePath = `${targetAssetId}${ext}`;
    const displayName = input.name || resolvedSourceName || relativePath;
    const createdAt = new Date().toISOString();
    const boundAsset = {
      id: targetAssetId,
      projectId: scope.projectId,
      kind: expectedKind,
      name: displayName,
      relativePath,
      source: 'bound_workspace_asset',
      createdAt,
    };
    const prevHistory = Array.isArray(existingData.takeHistory)
      ? (existingData.takeHistory as Array<Record<string, unknown>>)
      : Array.isArray(existingData.takes)
        ? (existingData.takes as Array<Record<string, unknown>>)
        : [];
    const newTake = {
      id: `bind-${randomUUID()}`,
      createdAt,
      source: 'bound_workspace_asset',
      outputAssets: [boundAsset],
    };
    const nextHistory = [...prevHistory, newTake];
    const activeTakeIndex = nextHistory.length - 1;
    const nextNodeData: Record<string, unknown> = {
      ...existingData,
      outputAssets: [boundAsset],
      takeHistory: nextHistory,
      takes: nextHistory,
      activeTakeIndex,
      status: 'completed',
      stale: false,
    };
    delete nextNodeData.staleReason;
    delete nextNodeData.errorMessage;

    const nextNode: { id: string; data: Record<string, unknown>; [k: string]: unknown } = {
      ...targetNode,
      id: scope.nodeId,
      data: nextNodeData,
    };

    const nodeLabel = (typeof existingData.label === 'string' && existingData.label.trim())
      || nodeType
      || scope.nodeId;
    const staleReason = `上游节点「${nodeLabel}」已绑定新资产 (v${activeTakeIndex + 1})`;
    const nextNodes = applyNodeMutationWithDownstreamStale(
      nodes as Array<{ id: string; data?: Record<string, unknown>; [k: string]: unknown }>,
      edges,
      targetIdx,
      nextNode,
      staleReason,
    );
    const nextGraph = { ...baseGraph, nodes: nextNodes };

    const updated = await client.query<{
      id: string;
      graph: Record<string, unknown>;
      nodePositions: Record<string, { x: number; y: number }>;
      revision: string;
    }>(
      `UPDATE tv_canvases SET graph = $4::jsonb
       WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3
       RETURNING canvas_id AS id, graph, node_positions AS "nodePositions", revision::text`,
      [scope.workspaceId, scope.projectId, current.id, nextGraph],
    );
    const saved = updated.rows[0] ?? current;

    return {
      ok: true,
      status: 200,
      canvas: saved,
      node: nextNode,
      body: {
        projectId: scope.projectId,
        canvasId: current.id,
        nodeId: scope.nodeId,
        revision: saved.revision,
        assetId: targetAssetId,
        kind: expectedKind,
        activeTakeIndex,
        embedPath: `${OPENTV_APP_PREFIX}/projects/${encodeURIComponent(scope.projectId)}/canvas/${encodeURIComponent(current.id)}?cloud=1&embed=studio`,
      },
    };
  });
}
