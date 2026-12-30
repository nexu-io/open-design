import { and, eq, inArray, sql } from 'drizzle-orm';
import type { StoragePort } from '../contracts/storage.ts';
import type { Database } from '../db/client.ts';
import { asUpdate } from '../db/helpers.ts';
import { uploadTickets } from '../db/schema/blobs-assets.ts';

type StagedUpload = Pick<typeof uploadTickets.$inferSelect, 'id' | 'workspaceId' | 's3StagingKey' | 'licenseS3StagingKey'>;

// Only call after a durable terminal transition. S3 deletes are idempotent, so a crash
// between the deletes and the acknowledgement can safely replay both operations.
export async function cleanupTerminalUpload(
  deps: { db: Database; storage: Pick<StoragePort, 'deleteObject'> },
  ticket: StagedUpload,
) {
  await deps.storage.deleteObject(ticket.s3StagingKey);
  if (ticket.licenseS3StagingKey) await deps.storage.deleteObject(ticket.licenseS3StagingKey);
  await deps.db.update(uploadTickets).set(asUpdate(uploadTickets, {
    resultPayload: sql`coalesce(${uploadTickets.resultPayload}, '{}'::jsonb) || '{"stagingCleanup":"done"}'::jsonb`,
  })).where(and(
    eq(uploadTickets.id, ticket.id),
    eq(uploadTickets.workspaceId, ticket.workspaceId),
    inArray(uploadTickets.state, ['failed', 'expired']),
  ));
}
