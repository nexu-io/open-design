import { and, desc, eq, gt, inArray, sql, type SQL } from 'drizzle-orm';
import { CloudError } from '../contracts/errors.ts';
import type { DbExecutor } from '../db/client.ts';
import { jobs } from '../db/schema/jobs.ts';

const WINDOW_MS = 10 * 60_000;
const VERSION_LIMIT = 3;
const USER_LIMIT = 10;

// Terminal jobs are shared across API replicas and workers. Read only the last N
// outcomes per scope, so a success breaks the streak and cancellations are neutral.
export async function checkExportCooldown(db: DbExecutor, target: {
  workspaceId: string;
  projectId: string;
  versionId: string;
  revision: string;
  format: string;
  userId: string;
}): Promise<void> {
  const now = Date.now();
  const cutoff = new Date(now - WINDOW_MS);
  async function retryAt(limit: number, ...scope: SQL[]) {
    const outcomes = await db.select({ state: jobs.state, terminalAt: jobs.terminalAt })
      .from(jobs)
      .where(and(
        eq(jobs.kind, 'export_render'),
        inArray(jobs.state, ['failed', 'completed']),
        gt(jobs.terminalAt, cutoff),
        sql`${jobs.inputPayload} ->> 'isSynthetic' IS DISTINCT FROM 'true'`,
        ...scope,
      ))
      .orderBy(desc(jobs.terminalAt), desc(jobs.id))
      .limit(limit);
    const oldest = outcomes[limit - 1]?.terminalAt;
    return oldest && outcomes.every(row => row.state === 'failed') ? oldest.getTime() + WINDOW_MS : 0;
  }

  const version = await retryAt(VERSION_LIMIT,
    eq(jobs.workspaceId, target.workspaceId),
    eq(jobs.projectId, target.projectId),
    eq(jobs.versionId, target.versionId),
    eq(jobs.revision, target.revision),
    sql`${jobs.inputPayload} ->> 'format' = ${target.format}`,
  );
  // Account identity comes from auth on both submission paths, across workspaces.
  const user = await retryAt(USER_LIMIT, sql`${jobs.inputPayload} ->> 'userId' = ${target.userId}`);
  if (!version && !user) return;

  throw new CloudError('EXPORT_FAILURE_COOLDOWN', 'Repeated export failures. Wait before retrying.', {
    applied: false,
    retryable: true,
    details: {
      scope: user ? 'user' : 'version',
      retryAfterSeconds: Math.ceil((Math.max(version, user) - now) / 1000),
      ...(!user && { versionId: target.versionId, revision: target.revision }),
    },
  });
}
