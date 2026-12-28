import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { metrics } from '../../metrics.ts';
import { redis, runtime } from '../../runtime.ts';
import { storage, temporaryKey } from '../../storage/index.ts';
import { channel, publishJobSnapshots } from '../gen/queue.ts';
import { processMedia, stitchProgressKey, type MediaJob } from './jobs.ts';
import { objects } from './objects.ts';
import { mediaConfig } from './runtime.ts';

const { env, connectionString } = runtime(process);
const config = mediaConfig(env);
const db = new Pool({ connectionString, connectionTimeoutMillis: 10000, statement_timeout: 30000 });
const store = storage(env, {
  requestHandler: { connectionTimeout: 10000, socketTimeout: 30000 },
});
const monitor = metrics(env, { role: 'worker-media' });
const blobs = objects(store, env.S3_BUCKET!);
const conn = redis(env);
const events = new Redis(conn.url, { password: conn.password, maxRetriesPerRequest: 1 });
const worker = new Worker<MediaJob | { workspaceId: string; uploadId: string }>('tv-worker-media', async job => {
  if ('kind' in job.data) {
    const retry = job.attemptsMade + 1 < (job.opts.attempts ?? 1);
    const stitchJob = (job.data.kind === 'stitch' || job.data.kind === 'export') && job.data.writeToCanvas === true
      ? job.data
      : null;
    const progressJob = (job.data.kind === 'stitch' || job.data.kind === 'export') && job.data.jobId
      ? { workspaceId: job.data.workspaceId, jobId: job.data.jobId }
      : null;
    try {
      const result = await processMedia(
        db,
        blobs,
        config,
        job.data,
        retry,
        undefined,
        progressJob
          ? async update => {
              await events.set(
                stitchProgressKey(progressJob.workspaceId, progressJob.jobId),
                JSON.stringify(update),
                'EX',
                3600,
              ).catch(() => {});
            }
          : undefined,
      );
      if (progressJob) {
        await events.del(stitchProgressKey(progressJob.workspaceId, progressJob.jobId)).catch(() => {});
      }
      if (result.updatedCanvas) {
        await events.publish(
          channel(result.workspaceId) + 'proj:' + result.updatedCanvas.projectId,
          JSON.stringify({
            type: 'canvas:updated',
            projectId: result.updatedCanvas.projectId,
            canvasId: result.updatedCanvas.canvasId,
            timestamp: new Date().toISOString(),
          }),
        ).catch(() => {});
      }
      return result;
    } finally {
      if (progressJob && !retry) {
        await events.del(stitchProgressKey(progressJob.workspaceId, progressJob.jobId)).catch(() => {});
      }
      if (stitchJob?.jobId) {
        await publishJobSnapshots(db, events, stitchJob.workspaceId, [stitchJob.jobId]).catch(() => {
          // fail-open: preserve the media result or original processing error.
        });
      }
    }
  }
  const { workspaceId, uploadId } = job.data;
  const { rows } = await db.query(`SELECT expected_sha256 FROM tv_upload_sessions
    WHERE workspace_id = $1 AND upload_id = $2 AND expires_at > now()`, [workspaceId, uploadId]);
  if (!rows.length) throw new Error('Missing or expired upload');
  const hash = await store.hash(temporaryKey(workspaceId, uploadId));
  if (rows[0].expected_sha256 && rows[0].expected_sha256 !== hash) throw new Error('Upload digest mismatch');
  return hash;
}, {
  connection: redis(env),
  concurrency: config.concurrency,
  lockDuration: config.lockDuration,
});
worker.on('error', monitor.error);
worker.on('failed', (job, err) => {
  monitor.captureError(err, {
    area: 'worker-media',
    feature: job?.name ?? 'media',
    failureCode: 'service_unavailable',
  });
});
db.on('error', monitor.error);
process.once('SIGTERM', async () => {
  try {
    await worker.close();
  } finally {
    events.disconnect();
    store.client.destroy();
    await Promise.all([db.end(), monitor.close()]);
  }
});
