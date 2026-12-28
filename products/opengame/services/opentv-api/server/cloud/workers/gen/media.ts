import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { get } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type { Pool, PoolClient } from 'pg';
import { standaloneApiPrefix } from '../../../../../../packages/opentv-shared/api-prefix.ts';
import type { Attribution } from '../../auth/amr.ts';
import { blobKey, type Storage } from '../../storage/index.ts';
import { checkSize, resolvePublicUrl } from '../../../remake/url-ingest.ts';

export interface BlobInfo {
  sha: string;
  size: number;
  contentType?: string;
}

export interface Media {
  cancel(actor: Attribution, taskId: string): Promise<'cancelled' | 'not_found' | 'not_cancellable' | 'failed'>;
  save(actor: Attribution, taskId: string): Promise<BlobInfo>;
  saveUrl?(actor: Attribution, url: string, contentType: string): Promise<BlobInfo>;
  saveBytes?(actor: Attribution, bytes: Uint8Array, contentType: string): Promise<BlobInfo>;
  readAsset?(db: Pool, workspaceId: string, projectId: string, assetId: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
}

export function resolveNodeOutputAssetId(nodeData: Record<string, unknown> | undefined): { assetId: string; kind?: string; contentType: string } | null {
  if (!nodeData) return null;
  const pickFromAssets = (list: unknown): { assetId: string; kind?: string; contentType: string } | null => {
    if (!Array.isArray(list)) return null;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const rawId = typeof rec.relativePath === 'string' && rec.relativePath.trim() && rec.relativePath.includes('/')
        ? rec.relativePath.trim().replace(/\\/g, '/')
        : typeof rec.id === 'string' && rec.id.trim()
          ? rec.id.trim().replace(/\\/g, '/')
          : typeof rec.relativePath === 'string' && rec.relativePath.trim()
            ? rec.relativePath.trim().replace(/\\/g, '/')
            : typeof rec.name === 'string' && rec.name.trim()
              ? rec.name.trim().replace(/\\/g, '/')
              : '';
      if (!rawId) continue;
      const base = rawId.split('/').pop() ?? rawId;
      const extMatch = /\.([a-z0-9]+)$/i.exec(base);
      const ext = extMatch?.[1]?.toLowerCase() ?? '';
      // Preserve directory-prefixed relative paths (e.g. "assets/hero.png") stored in tv_project_assets;
      // strip file extension for bare UUID generated asset IDs.
      const assetId = rawId.includes('/')
        ? rawId
        : base.replace(/\.(png|jpe?g|webp|gif|mp4|webm|mov|mp3|wav|m4a|aac|ogg)$/i, '');
      if (!assetId) continue;
      const kind = typeof rec.kind === 'string' ? rec.kind.toLowerCase() : undefined;
      const contentType = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
        : ext === 'webp' ? 'image/webp'
        : ext === 'mp4' ? 'video/mp4'
        : ext === 'webm' ? 'video/webm'
        : ext === 'mp3' ? 'audio/mpeg'
        : ext === 'wav' ? 'audio/wav'
        : kind === 'video' ? 'video/mp4'
        : kind === 'audio' ? 'audio/mpeg'
        : 'image/png';
      return { assetId, kind, contentType };
    }
    return null;
  };
  const direct = pickFromAssets(nodeData.outputAssets);
  if (direct) return direct;
  const takes = Array.isArray(nodeData.takes)
    ? nodeData.takes
    : Array.isArray(nodeData.takeHistory)
      ? nodeData.takeHistory
      : [];
  if (takes.length > 0) {
    const idx = typeof nodeData.activeTakeIndex === 'number' && nodeData.activeTakeIndex >= 0 && nodeData.activeTakeIndex < takes.length
      ? nodeData.activeTakeIndex
      : takes.length - 1;
    const take = takes[idx] as Record<string, unknown> | undefined;
    const fromTake = pickFromAssets(take?.outputAssets);
    if (fromTake) return fromTake;
  }
  const fromInput = pickFromAssets(nodeData.inputAssets);
  if (fromInput) return fromInput;
  return null;
}

// Use a new request with pinned public DNS and no upstream headers.
async function download(location: string, signal: AbortSignal): Promise<import('node:stream').Readable> {
  const { url, address } = await resolvePublicUrl(location);
  if (url.protocol !== 'https:') throw new Error('Invalid content redirect');
  return new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    get(url, { signal, agent: false, family: address.includes(':') ? 6 : 4,
      lookup: (_host, _opts, done) => done(null, address, address.includes(':') ? 6 : 4) },
    response => {
      if (response.statusCode === 200) resolve(response);
      else {
        response.destroy();
        reject(new Error('Media download failed'));
      }
    }).on('error', reject);
  });
}

export function media(env: NodeJS.ProcessEnv, store: Storage, request = fetch, external = download): Media {
  function call(actor: Attribution, id: string, action: 'cancel' | 'content', signal: AbortSignal) {
    const path = standaloneApiPrefix + '/v1/media/videos/tasks/' + encodeURIComponent(id)
      + (action === 'content' ? '/content' : '');
    return request(new URL(path, env.AMR_API_INTERNAL_URL), {
      method: action === 'cancel' ? 'DELETE' : 'GET', redirect: 'manual', signal,
      headers: {
        'x-internal-token': env.AMR_INTERNAL_TOKEN!,
        'x-workspace-team-id': actor.workspaceId,
        'x-workspace-member-id': actor.memberId,
        'x-workspace-role': actor.role,
      },
    });
  }
  async function streamToStore(actor: Attribution, body: AsyncIterable<Uint8Array>, contentType: string, signal: AbortSignal): Promise<BlobInfo> {
    const dir = await mkdtemp(join(tmpdir(), 'opentv-gen-'));
    const file = join(dir, 'asset');
    try {
      const hash = createHash('sha256');
      let size = 0;
      await pipeline(body, async function* (chunks) {
        for await (const chunk of chunks) {
          checkSize(size += chunk.length);
          hash.update(chunk);
          yield chunk;
        }
      }, createWriteStream(file, { flags: 'wx' }), { signal });
      if (!size) throw new Error('Empty media content');
      const sha = hash.digest('hex');
      await store.client.send(new PutObjectCommand({
        Bucket: env.S3_BUCKET, Key: blobKey(actor.workspaceId, sha), Body: createReadStream(file),
        ContentLength: size, ContentType: contentType,
      }), { abortSignal: signal });
      return { sha, size, contentType };
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  }
  return {
    async cancel(actor, taskId) {
      let response: Response;
      try {
        response = await call(actor, taskId, 'cancel', AbortSignal.timeout(5000));
      } catch (error) {
        console.warn('[opentv-video-cancel]', { taskId, outcome: 'failed', error: error instanceof Error ? error.name : 'unknown' });
        return 'failed';
      }
      const { status } = response;
      await response.body?.cancel().catch(() => {
        console.warn('[opentv-video-cancel]', { taskId, status, outcome: 'body_cleanup_failed' });
      });
      if (response.ok) return 'cancelled';
      const outcome = status === 404 ? 'not_found' : status === 409 ? 'not_cancellable' : 'failed';
      console.warn('[opentv-video-cancel]', { taskId, status, outcome });
      return outcome;
    },
    async save(actor, taskId) {
      const signal = AbortSignal.timeout(120000);
      const response = await call(actor, taskId, 'content', signal);
      const redirect = response.headers.get('location');
      if (response.status !== 200) await response.body?.cancel();
      const body = response.status === 302 && redirect ? await external(redirect, signal) : response.body;
      if (!body || ![200,302].includes(response.status) || (response.status === 302 && !redirect)) {
        throw new Error('Missing video content');
      }
      return streamToStore(actor, body as AsyncIterable<Uint8Array>, 'video/mp4', signal);
    },
    async saveUrl(actor, location, contentType) {
      const signal = AbortSignal.timeout(120000);
      const body = await external(location, signal);
      return streamToStore(actor, body as AsyncIterable<Uint8Array>, contentType, signal);
    },
    async saveBytes(actor, bytes, contentType) {
      const signal = AbortSignal.timeout(60000);
      checkSize(bytes.byteLength);
      if (!bytes.byteLength) throw new Error('Empty media content');
      const sha = createHash('sha256').update(bytes).digest('hex');
      await store.client.send(new PutObjectCommand({
        Bucket: env.S3_BUCKET, Key: blobKey(actor.workspaceId, sha), Body: bytes,
        ContentLength: bytes.byteLength, ContentType: contentType,
      }), { abortSignal: signal });
      return { sha, size: bytes.byteLength, contentType };
    },
    async readAsset(db, workspaceId, projectId, assetId) {
      const extRe = /\.(png|jpe?g|webp|gif|mp4|webm|mov|mp3|wav|m4a|aac|ogg)$/i;
      const normalized = assetId.replace(extRe, '');
      const leaf = assetId.split('/').pop() ?? assetId;
      const leafNormalized = leaf.replace(extRe, '');
      const candidates = [...new Set([assetId, normalized, leaf, leafNormalized].filter(Boolean))];
      const { rows } = await db.query<{ s3_key: string | null; blob_sha256: string | null; remote_cdn_url: string | null }>(
        `SELECT b.s3_key, a.blob_sha256, a.remote_cdn_url
         FROM tv_project_assets a
         LEFT JOIN tv_workspace_blobs b ON b.workspace_id = a.workspace_id AND b.sha256 = a.blob_sha256
         WHERE a.workspace_id = $1 AND a.project_id = $2 AND a.asset_id = ANY($3::text[])
         LIMIT 1`,
        [workspaceId, projectId, candidates],
      );
      if (!rows.length) return null;
      const row = rows[0];
      if (row.s3_key) {
        const res = await store.client.send(new GetObjectCommand({
          Bucket: env.S3_BUCKET,
          Key: row.s3_key,
        }), { abortSignal: AbortSignal.timeout(30_000) });
        if (!res.Body) return null;
        const bytes = await res.Body.transformToByteArray();
        if (!bytes.byteLength) return null;
        const contentType = res.ContentType?.split(';')[0]?.trim() || 'image/png';
        return { bytes, contentType };
      }
      if (row.remote_cdn_url) {
        const signal = AbortSignal.timeout(30_000);
        const stream = await external(row.remote_cdn_url, signal);
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of stream) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          checkSize(size += buf.byteLength);
          chunks.push(buf);
        }
        if (!size) return null;
        const lower = (assetId + ' ' + row.remote_cdn_url).toLowerCase();
        const contentType = /\.jpe?g\b/.test(lower) ? 'image/jpeg'
          : /\.webp\b/.test(lower) ? 'image/webp'
          : /\.mp4\b/.test(lower) ? 'video/mp4'
          : 'image/png';
        return { bytes: new Uint8Array(Buffer.concat(chunks)), contentType };
      }
      return null;
    },
  };
}

export class MediaTargetMissing extends Error {}

export async function writeTake(
  cx: PoolClient,
  ws: string,
  job: string,
  seq: string,
  blob?: BlobInfo,
  kind: 'video' | 'image' | 'audio' = 'video',
): Promise<{ projectId: string; canvasId: string }> {
  const { rows: [row] } = await cx.query(`SELECT r.project_id, r.canvas_id, j.node_id
    FROM tv_jobs j JOIN tv_dag_runs r USING (workspace_id, run_id)
    WHERE j.workspace_id=$1 AND j.job_id=$2`, [ws, job]);
  if (!row) throw new Error('Media completion job no longer exists');
  const { project_id: project, canvas_id: canvas, node_id: node } = row;
  const mediaTypes = {
    image: { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' },
    audio: { 'audio/mpeg': '.mp3', 'audio/wav': '.wav', 'audio/mp4': '.m4a', 'audio/ogg': '.ogg' },
    video: { 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov' },
  };
  const formats: Record<string, string> = mediaTypes[kind];
  const type = blob?.contentType?.split(';')[0].trim().toLowerCase();
  const mimeType = type && Object.hasOwn(formats, type) ? type : Object.keys(formats)[0];
  const ext = formats[mimeType];
  if (blob) {
    await cx.query(`INSERT INTO tv_workspace_blobs(workspace_id,sha256,s3_key,size_bytes)
      VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [ws, blob.sha, blobKey(ws, blob.sha), blob.size]);
    const asset = await cx.query(`INSERT INTO tv_project_assets(workspace_id,project_id,asset_id,blob_sha256,generated_kind,mime_type)
      VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (workspace_id,project_id,asset_id) DO UPDATE
      SET generated_kind=excluded.generated_kind, mime_type=excluded.mime_type
      WHERE tv_project_assets.blob_sha256=excluded.blob_sha256`, [ws, project, job, blob.sha, kind, mimeType]);
    if (asset.rowCount !== 1) throw new Error('Media completion asset changed');
  }
  const createdAt = new Date().toISOString();
  const take = { id: job, createdAt, orderSeq: seq, outputAssets: [
    { id: job, kind, mimeType, source: 'generated', name: job + ext, relativePath: job + ext, createdAt },
  ] };
  // Patch the locked JSONB value in SQL. Do not round-trip unrelated bigint fields through JS.
  const updated = await cx.query(`WITH locked AS MATERIALIZED (
    SELECT graph FROM tv_canvases WHERE workspace_id=$1 AND project_id=$2 AND canvas_id=$3 FOR UPDATE
  ), target AS (
    SELECT (n.idx-1)::text AS idx, n.item->'data' AS data,
      COALESCE(n.item->'data'->'takes', n.item->'data'->'takeHistory', '[]'::jsonb) AS history
    FROM locked, jsonb_array_elements(graph->'nodes') WITH ORDINALITY n(item,idx)
    WHERE n.item->>'id'=$4 AND jsonb_typeof(n.item->'data')='object'
  )
  UPDATE tv_canvases c SET graph=jsonb_set(c.graph, ARRAY['nodes',t.idx,'data'],
    CASE WHEN t.history @> jsonb_build_array(jsonb_build_object('id',$7::text)) THEN t.data ELSE
    (t.data - 'errorCode' - 'errorMessage') || jsonb_build_object('takes', t.history || $5::jsonb, 'takeHistory', t.history || $5::jsonb)
    || CASE WHEN $6::bigint >= COALESCE((t.data->>'activeOrderSeq')::bigint,0) THEN
       jsonb_build_object('activeOrderSeq',$6::bigint,'activeTakeIndex',jsonb_array_length(t.history),
         'outputAssets',$5::jsonb->'outputAssets','lastJobId',$7::text,'status','completed')
       ELSE '{}'::jsonb END END)
    FROM target t WHERE c.workspace_id=$1 AND c.project_id=$2 AND c.canvas_id=$3`,
    [ws, project, canvas, node, take, seq, job]);
  if (updated.rowCount === 0) throw new MediaTargetMissing('Media completion target no longer exists');
  if (updated.rowCount !== 1) throw new Error('Unexpected media completion update count');
  return { projectId: project, canvasId: canvas };
}

export async function writeTextTake(
  cx: PoolClient,
  ws: string,
  job: string,
  seq: string,
  outputText: string,
): Promise<{ projectId: string; canvasId: string }> {
  const { rows: [row] } = await cx.query(`SELECT r.project_id, r.canvas_id, j.node_id
    FROM tv_jobs j JOIN tv_dag_runs r USING (workspace_id, run_id)
    WHERE j.workspace_id=$1 AND j.job_id=$2`, [ws, job]);
  const { project_id: project, canvas_id: canvas, node_id: node } = row;
  const updated = await cx.query(`WITH target AS (
    SELECT (n.idx-1)::text AS idx, n.item->'data' AS data
    FROM tv_canvases c, jsonb_array_elements(c.graph->'nodes') WITH ORDINALITY n(item,idx)
    WHERE workspace_id=$1 AND project_id=$2 AND canvas_id=$3 AND n.item->>'id'=$4 FOR UPDATE OF c
  )
  UPDATE tv_canvases c SET graph=jsonb_set(c.graph, ARRAY['nodes',t.idx,'data'],
    (t.data - 'errorCode' - 'errorMessage') || jsonb_build_object('outputText', $5::text, 'activeOrderSeq', $6::bigint, 'lastJobId', $7::text, 'status', 'completed'))
    FROM target t WHERE c.workspace_id=$1 AND c.project_id=$2 AND c.canvas_id=$3`,
    [ws, project, canvas, node, outputText, seq, job]);
  if (updated.rowCount !== 1) throw new Error('Text completion target no longer exists');
  return { projectId: project, canvasId: canvas };
}

/**
 * Persists a terminal job failure (`status='error'`, `errorCode`, `errorMessage`, `lastJobId`)
 * back onto the node in `tv_canvases.graph` so failed or timed-out jobs NEVER silently revert
 * to blank `idle` nodes without an error reason (OPEND-8748).
 */
export async function writeNodeFailure(
  cx: PoolClient,
  ws: string,
  job: string,
  errorCode: string | null,
  errorMessage: string | null,
  seq: string,
): Promise<{ projectId: string; canvasId: string } | undefined> {
  const { rows: [row] } = await cx.query<{ project_id: string; canvas_id: string; node_id: string }>(
    `SELECT r.project_id, r.canvas_id, j.node_id
     FROM tv_jobs j JOIN tv_dag_runs r USING (workspace_id, run_id)
     WHERE j.workspace_id=$1 AND j.job_id=$2`,
    [ws, job],
  );
  if (!row) return undefined;
  const { project_id: project, canvas_id: canvas, node_id: node } = row;
  const code = (errorCode || 'GENERATION_FAILED').slice(0, 80);
  const message = (errorMessage || 'Generation failed.').slice(0, 500);
  const updated = await cx.query(
    `WITH target AS (
       SELECT (n.idx-1)::text AS idx, n.item->'data' AS data
       FROM tv_canvases c, jsonb_array_elements(c.graph->'nodes') WITH ORDINALITY n(item,idx)
       WHERE workspace_id=$1 AND project_id=$2 AND canvas_id=$3 AND n.item->>'id'=$4 FOR UPDATE OF c
     )
     UPDATE tv_canvases c SET graph=jsonb_set(c.graph, ARRAY['nodes',t.idx,'data'],
       t.data || jsonb_build_object(
         'status', 'error',
         'errorCode', $5::text,
         'errorMessage', $6::text,
         'lastJobId', $7::text
       ))
     FROM target t WHERE c.workspace_id=$1 AND c.project_id=$2 AND c.canvas_id=$3
       AND $8::bigint >= COALESCE((t.data->>'activeOrderSeq')::bigint,0)`,
    [ws, project, canvas, node, code, message, job, seq],
  );
  return updated.rowCount ? { projectId: project, canvasId: canvas } : undefined;
}
