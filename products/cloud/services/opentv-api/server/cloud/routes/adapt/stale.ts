import type { Pool, PoolClient } from 'pg';
import { ADAPT_WORKER_INTERRUPTED, tryHint } from '../../adapt-errors.ts';
import { transaction } from '../projects/common.ts';
import { failQueuedRuns } from './store.ts';

export interface RecoveryOptions {
  env?: NodeJS.ProcessEnv;
  publish?: (job: { workspaceId: string; jobId: string }) => Promise<void>;
}

type Time = Date | string | null;
export interface AdaptState {
  status: string;
  heartbeat_at?: Time;
  created_at?: Time;
  error_code?: string | null;
}

function limits(env: NodeJS.ProcessEnv = {}) {
  function ms(key: string, fallback: number) {
    if (env[key] === undefined) return fallback;
    const value = Number(env[key]);
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error('Invalid ' + key);
    return value;
  }
  return [
    ms('OPENTV_ADAPT_STALE_RUNNING_MS', 90_000),
    ms('OPENTV_ADAPT_STALE_LEGACY_RUNNING_MS', 600_000),
    ms('OPENTV_ADAPT_STALE_QUEUED_MS', 1_200_000),
  ];
}

function stale(row: AdaptState, env?: NodeJS.ProcessEnv) {
  const { status, heartbeat_at, created_at } = row;
  const time = status === 'queued' ? created_at : heartbeat_at ?? created_at;
  if (!time || !['queued', 'running', 'cancelling'].includes(status)) return false;
  const [running, legacy, queued] = limits(env);
  const threshold = status === 'queued' ? queued : status === 'running' && !heartbeat_at ? legacy : running;
  return Date.now() - new Date(time).getTime() >= threshold;
}

// Repeat the full age test in UPDATE. A claim, heartbeat or completion can
// win between the diagnostic read and acquiring the job row lock.
const expired = `r.project_id='adapt-studio' AND left(j.node_id,6)='adapt_'
  AND j.status IN ('queued','running','cancelling')
  AND CASE WHEN j.status='queued' THEN r.created_at
    ELSE COALESCE(j.heartbeat_at,r.created_at) END <= now() - interval '1 millisecond' *
  CASE WHEN j.status='queued' THEN $3::double precision
    WHEN j.status='running' AND j.heartbeat_at IS NULL THEN $2::double precision
    ELSE $1::double precision END`;

const lookup = `SELECT j.status,j.error_code,j.heartbeat_at,r.created_at
  FROM tv_jobs j JOIN tv_dag_runs r USING(workspace_id,run_id)
  WHERE j.workspace_id=$1 AND j.job_id=$2 AND r.project_id='adapt-studio'`;

type Terminal = AdaptState & { status: 'failed' | 'cancelled'; run_id: string };

async function reap(tx: PoolClient, ws: string, id: string, options: RecoveryOptions) {
  // Match advance/cancel lock order: lock tv_dag_runs before tv_jobs to avoid
  // lock-order cycles with concurrent cancellation.
  await tx.query(`SELECT r.run_id FROM tv_dag_runs r JOIN tv_jobs j USING(workspace_id,run_id)
    WHERE j.workspace_id=$1 AND j.job_id=$2 AND r.project_id='adapt-studio' FOR UPDATE OF r`, [ws, id]);
  const { rows: [job] } = await tx.query<Terminal>(`UPDATE tv_jobs j SET
    status=CASE WHEN j.status='cancelling' THEN 'cancelled' ELSE 'failed' END,
    error_code=CASE WHEN j.status='cancelling' THEN NULL ELSE COALESCE(j.error_code,'${ADAPT_WORKER_INTERRUPTED}') END,
    error_message=NULL
    FROM tv_dag_runs r WHERE j.workspace_id=$4 AND j.job_id=$5
    AND r.workspace_id=j.workspace_id AND r.run_id=j.run_id AND ${expired}
    RETURNING j.run_id,j.status,j.error_code`, [...limits(options.env), ws, id]);
  if (!job) return;
  await tx.query('UPDATE tv_dag_runs SET status=$3 WHERE workspace_id=$1 AND run_id=$2', [ws, job.run_id, job.status]);
  await failQueuedRuns(tx, ws, id, job.status);
  // Legacy Pilot grants have no durable job binding. Never delete another live session.
  await tx.query('DELETE FROM tv_auth_sessions WHERE workspace_id=$1 AND expires_at <= now()', [ws]);
  return job;
}

export async function recoverJob(db: Pool, workspaceId: string, jobId: string, row: AdaptState, options: RecoveryOptions = {}) {
  if (!stale(row, options.env)) return;
  const job = await transaction(db, tx => reap(tx, workspaceId, jobId, options));
  if (!job) return (await db.query<AdaptState>(lookup, [workspaceId, jobId])).rows[0];
  if (options.publish) await tryHint(() => options.publish!({ workspaceId, jobId }));
  return job;
}

// Dedup must hold the original source/advisory lock through replacement.
// Publish only after that transaction commits, so SSE reads the terminal row.
export async function withRecovery<T>(db: Pool, workspaceId: string, options: RecoveryOptions,
  action: (tx: PoolClient, current: (id: string) => Promise<AdaptState | undefined>) => Promise<T>) {
  const reaped: string[] = [];
  const result = await transaction(db, tx => action(tx, async id => {
    const read = async () => (await tx.query<AdaptState>(lookup, [workspaceId, id])).rows[0];
    const row = await read();
    if (!row || !stale(row, options.env)) return row;
    const job = await reap(tx, workspaceId, id, options);
    if (!job) return read();
    reaped.push(id);
    return job;
  }));
  if (options.publish) {
    for (const jobId of reaped) await tryHint(() => options.publish!({ workspaceId, jobId }));
  }
  return result;
}

export async function sweepStaleJobs(db: Pool, options: RecoveryOptions, signal?: AbortSignal) {
  const { rows } = await db.query(`SELECT j.workspace_id,j.job_id FROM tv_jobs j
    JOIN tv_dag_runs r USING(workspace_id,run_id) WHERE ${expired}
    ORDER BY r.created_at LIMIT 50`, limits(options.env));
  for (const { workspace_id: workspaceId, job_id: jobId } of rows) {
    if (signal?.aborted) break;
    const job = await transaction(db, tx => reap(tx, workspaceId, jobId, options));
    if (job && options.publish) await tryHint(() => options.publish!({ workspaceId, jobId }));
  }
}
