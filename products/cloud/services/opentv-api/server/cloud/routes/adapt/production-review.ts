import { createHash } from 'node:crypto';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import type { Pool } from 'pg';
import { blobKey } from '../../storage/index.ts';
import { stores } from '../assets/media.ts';
import { bucketOf } from '../assets/objects.ts';
import { reviewFilm, type FilmReview, type FilmShot } from './direction/film-review.ts';

const maxBytes = 10 * 1024 ** 2;
type Film = { db: Pool; workspaceId: string; projectId: string; assetId: string; signal?: AbortSignal };

// A successful stitch publishes its job ID as the film's project asset ID.
// Never read a caller-provided path, a CDN-only asset or an unrelated video job.
async function readFilm({ db, workspaceId, projectId, assetId, signal }: Film, onRead?: (tooLarge: boolean) => void) {
  const store = stores.get(db);
  if (!store) throw new Error('Missing application storage');
  const { rows: [asset] } = await db.query<{ blob_sha256: string; size_bytes: string }>(`
    SELECT a.blob_sha256, b.size_bytes
    FROM tv_project_assets a
    JOIN tv_workspace_blobs b ON b.workspace_id=a.workspace_id AND b.sha256=a.blob_sha256
    JOIN tv_jobs j ON j.workspace_id=a.workspace_id AND j.job_id=a.asset_id
    JOIN tv_dag_runs r ON r.workspace_id=j.workspace_id AND r.run_id=j.run_id AND r.project_id=a.project_id
    WHERE a.workspace_id=$1 AND a.project_id=$2 AND a.asset_id=$3
      AND j.status='succeeded' AND j.node_id LIKE 'adapt-film/%'`, [workspaceId, projectId, assetId]);
  const size = Number(asset?.size_bytes);
  if (size > maxBytes) onRead?.(true);
  if (!asset || !Number.isSafeInteger(size) || size < 12 || size > maxBytes) throw new Error('Film unavailable');
  const Key = blobKey(workspaceId, asset.blob_sha256);
  const deadline = AbortSignal.timeout(30_000);
  const abortSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const { Body, ContentLength } = await store.client.send(new GetObjectCommand({
    Bucket: await bucketOf(store), Key, Range: 'bytes=0-' + size,
  }), { abortSignal });
  if (!Body) throw new Error('Missing film');
  const stream = Body.transformToWebStream();
  try {
    // Ask for one byte beyond the declared end, and enforce the cap while reading too.
    if (ContentLength !== size) throw new Error('Film size mismatch');
    const bytes = Buffer.alloc(size);
    let used = 0;
    for await (const chunk of stream) {
      abortSignal.throwIfAborted();
      if (used + chunk.byteLength > size) throw new Error('Film too large');
      bytes.set(chunk, used);
      used += chunk.byteLength;
    }
    if (used !== size || bytes.toString('latin1', 4, 8) !== 'ftyp' ||
        createHash('sha256').update(bytes).digest('hex') !== asset.blob_sha256) throw new Error('Invalid film');
    return 'data:video/mp4;base64,' + bytes.toString('base64');
  } finally {
    if (!stream.locked) await stream.cancel();
  }
}

export function reviewProductionFilm(input: Film & {
  shots: readonly FilmShot[];
  onRead?: (tooLarge: boolean) => void;
  generate: (request: { system: string; prompt: string; video: string }) => Promise<string>;
}): Promise<FilmReview> {
  return reviewFilm({
    shots: input.shots, signal: input.signal,
    generate: async messages => {
      input.onRead?.(false);
      const video = await readFilm(input, input.onRead);
      input.signal?.throwIfAborted();
      return input.generate({ ...messages, video });
    },
  });
}
