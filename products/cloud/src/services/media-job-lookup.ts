import { and, eq } from 'drizzle-orm';
import type { Database } from '../db/client.ts';
import { jobs } from '../db/schema/jobs.ts';

export async function findWorkspaceMediaRequest(
  db: Pick<Database, 'select'>,
  workspaceId: string,
  requestId: string,
): Promise<typeof jobs.$inferSelect | undefined> {
  const query = db.select().from(jobs).where(and(
    eq(jobs.workspaceId, workspaceId),
    eq(jobs.kind, 'media_generate'),
    eq(jobs.idempotencyKey, requestId),
  ));
  const rows = typeof query?.limit === 'function' ? await query.limit(1) : await query;
  return Array.isArray(rows) ? rows[0] : undefined;
}
