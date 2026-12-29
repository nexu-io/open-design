import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import { asUpdate } from '../db/helpers.ts';
import { uploadTickets } from '../db/schema/blobs-assets.ts';
import { jobs } from '../db/schema/jobs.ts';
import type { QueueService } from '../infra/queues.ts';
import type { MediaIngestDeps } from './media-ingest.ts';
import { settleMediaImportFailure } from './media-import-failure.ts';

export type UploadDeliveryDeps = Pick<MediaIngestDeps, 'db' | 'logger' | 'eventBus'> & {
  storage: Pick<MediaIngestDeps['storage'], 'deleteObject'>;
  queues: Pick<QueueService, 'uploadDeliveryState'>;
};

// The failed event is a fast path. The scheduled sweep also covers missed events
// and a producer dying after the database commit but before queue.add().
export async function reconcileUploadDeliveries(deps: UploadDeliveryDeps, failedJobId?: string) {
  const cutoff = new Date(Date.now() - 10 * 60_000);
  const candidates = await deps.db.select({
    jobId: jobs.id, workspaceId: jobs.workspaceId, claimToken: jobs.claimToken, updatedAt: jobs.updatedAt,
    uploadId: uploadTickets.id, name: uploadTickets.filename, purpose: uploadTickets.purpose,
    targetProjectId: uploadTickets.targetProjectId, targetPath: uploadTickets.targetPath,
  }).from(uploadTickets).innerJoin(jobs, and(
    eq(jobs.workspaceId, uploadTickets.workspaceId),
    // Older project tickets only have the reverse link. Never guess between live jobs.
    eq(jobs.id, sql`coalesce((${uploadTickets.resultPayload}->>'jobId')::uuid, (
      SELECT min(j.id::text)::uuid FROM jobs j
      WHERE ${uploadTickets.purpose} = 'project_asset' AND j.workspace_id = ${uploadTickets.workspaceId}
        AND j.project_id = ${uploadTickets.targetProjectId} AND j.kind = 'media_ingest'
        AND j.state IN ('queued', 'running') AND j.input_payload->>'kind' = 'upload_ticket'
        AND j.input_payload->>'uploadId' = ${uploadTickets.id}::text
      HAVING count(*) = 1
    ))`),
  )).where(and(
    inArray(uploadTickets.state, ['uploaded', 'processing']),
    eq(jobs.kind, 'media_ingest'), inArray(jobs.state, ['queued', 'running']),
    failedJobId ? eq(jobs.id, failedJobId) : lte(uploadTickets.updatedAt, cutoff),
  )).orderBy(uploadTickets.updatedAt).limit(failedJobId ? 1 : 100);

  for (const row of candidates) {
    if (row.claimToken && row.updatedAt > cutoff) continue;
    const state = await deps.queues.uploadDeliveryState(row.jobId);
    if (state === 'pending' || (state === 'missing' && row.updatedAt > cutoff)) {
      // Rotate the bounded scan past a backlog of healthy queued uploads.
      if (!failedJobId) await deps.db.update(uploadTickets).set(asUpdate(uploadTickets, { updatedAt: new Date() }))
        .where(and(eq(uploadTickets.id, row.uploadId), lte(uploadTickets.updatedAt, cutoff)));
      continue;
    }
    // A new delivery during the Redis lookup changes the claim and wins the PG race.
    const { claimToken, updatedAt, targetProjectId, targetPath, ...payload } = row;
    await settleMediaImportFailure({ ...deps, claimToken }, {
      ...payload, targetProjectId: targetProjectId ?? undefined, targetPath: targetPath ?? undefined,
    }, new Error(state === 'failed' ? 'Upload worker failed' : 'Upload delivery was interrupted'));
  }
}
