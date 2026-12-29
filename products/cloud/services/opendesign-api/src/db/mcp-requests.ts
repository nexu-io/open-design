import type { DesignProjectRecord, Queryable, TransactionalDb } from './types.js';
import { ExternalMcpError } from '../contracts/external-mcp.js';

export interface RequestRow {
  project_id: string;
  request_key: string;
  request_id: string;
  credential_id: string;
  credential_revision: string;
  auth_user_id: string;
  app_user_id: string;
  workspace_id: string;
  workspace_member_id: string;
  shelf_project_id: string;
  expected_revision: string;
  base_version_id: string | null;
  payload_sha256: string;
  entry_path: string;
  entry_sha256: string;
  entry_bytes: number;
  state: 'acquired' | 'recovering' | 'completed' | 'not_applied' | 'unknown' | 'committed' | 'quarantined';
  generation: string;
  expires_at: Date;
  design_revision: string;
  design_version_id: string | null;
  shelf_revision: string | null;
  failure_code: string | null;
  verified_generation: string | null;
  verified_head: string | null;
  replay_until: Date | null;
}

export function busy(): never {
  throw new ExternalMcpError({ error: {
    code: 'PROJECT_BUSY', message: 'Project write in progress', retryable: true, retryAfterMs: 1000,
  } });
}

export async function lockedProject<T>(db: TransactionalDb, projectId: string,
  work: (tx: Queryable, project: DesignProjectRecord | undefined) => Promise<T>) {
  try {
    return await db.withTransaction(async tx => {
      await tx.query("SET LOCAL lock_timeout = '2s'");
      const { rows } = await tx.query<DesignProjectRecord>(
        'SELECT * FROM design_projects WHERE project_id = $1 FOR UPDATE', [projectId]);
      return work(tx, rows[0]);
    });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === '55P03') busy();
    throw error;
  }
}

export async function clock(tx: Queryable) {
  // Never use transaction start time, especially after a lock wait.
  return (await tx.query<{ db_now: Date }>('SELECT clock_timestamp() AS db_now')).rows[0]!.db_now;
}

export async function request(tx: Queryable, projectId: string, key: string) {
  return (await tx.query<RequestRow>(
    'SELECT * FROM design_mcp_requests WHERE project_id=$1 AND request_key=$2 FOR UPDATE', [projectId, key])).rows[0];
}

export async function pending(tx: Queryable, projectId: string) {
  return (await tx.query<RequestRow>(`SELECT * FROM design_mcp_requests WHERE project_id=$1
    AND state NOT IN ('not_applied','completed','quarantined') FOR UPDATE`, [projectId])).rows[0];
}
