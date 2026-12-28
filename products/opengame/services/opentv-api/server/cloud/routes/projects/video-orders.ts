import type { Context } from 'hono';
import type { Pool } from 'pg';
import { isInspectableVideoFailure, isSettledTransferPending } from '../../../../../../packages/opentv-shared/generation-outcome.ts';
import type { Amr } from '../../auth/amr.ts';
import type { CloudEnv } from '../../auth/session.ts';
import { browserCanvas } from '../../failure-response.ts';
import { readCanvas } from '../../db/index.ts';
import { checkTvProjectAccess } from './common.ts';

type VideoOrderRow = {
  canvasId: string;
  idempotencyKey: string;
  errorCode: string | null;
  taskId: string | null;
  modality: string | null;
  orderStatus: string;
  jobStatus: string;
};

function diagnosticToken(value: unknown) {
  const token = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return /^[a-z0-9_-]{1,80}$/.test(token) ? token : null;
}

export async function recoverCloudVideoOrder(
  c: Context<CloudEnv>,
  db: Pool,
  projectId: string,
  orderId: string,
  amr?: Amr,
): Promise<Response> {
  const actor = c.get('actor');
  if (!actor.writable) return c.body(null, 403);
  const access = await checkTvProjectAccess(db, actor, projectId);
  if (access === 'hidden') {
    return c.json({ error: 'Video order unavailable / 视频订单不可用' }, 404);
  }
  if (access !== 'writable') {
    return c.json({ error: 'forbidden' }, 403);
  }

  const { rows } = await db.query<VideoOrderRow>(
    `SELECT r.canvas_id AS "canvasId",
            o.idempotency_key AS "idempotencyKey",
            j.error_code AS "errorCode",
            o.task_id AS "taskId",
            o.modality, o.status AS "orderStatus",
            j.status AS "jobStatus"
     FROM tv_video_orders o
     JOIN tv_jobs j USING (workspace_id, job_id)
     JOIN tv_dag_runs r USING (workspace_id, run_id)
     WHERE o.workspace_id = $1
       AND r.project_id = $2
       AND (o.idempotency_key = $3 OR o.job_id = $3 OR o.task_id = $3)
     ORDER BY o.order_seq DESC
     LIMIT 1`,
    [actor.workspaceId, projectId, orderId],
  );
  if (!rows.length) {
    return c.json({ error: 'Video order unavailable / 视频订单不可用' }, 404);
  }
  const row = rows[0];

  const loadCanvas = async () => {
    const canvas = await readCanvas(db, actor.workspaceId, projectId, row.canvasId);
    return canvas ? browserCanvas({ id: row.canvasId, ...canvas }) : undefined;
  };

  if (row.orderStatus === 'succeeded' || row.jobStatus === 'succeeded') {
    return c.json({ status: 'saved', canvas: await loadCanvas() });
  }
  const failed = row.orderStatus === 'failed';
  const taskId = row.taskId?.trim();
  const uncertain = failed && isInspectableVideoFailure(row.errorCode);
  if (row.orderStatus === 'cancelled' || (failed && !uncertain)) {
    return c.json({ status: row.orderStatus, canvas: await loadCanvas() });
  }
  if (row.modality && row.modality !== 'video') {
    return c.json({ error: 'Not a video order' }, 400);
  }

  // Only the worker has the outbound fingerprint and knows when the submission lease expires.
  if (!taskId) {
    if (uncertain) {
      return c.json({ status: 'failed', errorCode: row.errorCode, safeToRetry: false, upstreamTaskId: null,
        waitTimedOut: 'needs_reconciliation', canvas: await loadCanvas() });
    }
    return c.json({ status: 'pending', safeToRetry: false, waitTimedOut: row.orderStatus === 'submitting' ? 'needs_reconciliation' : false });
  }
  if (taskId === '.' || taskId === '..') return c.json({ error: 'Invalid video task ID' }, 502);
  if (!failed) {
    // Expedite only the normal poll interval, never a worker's inspection or download lease.
    await db.query(
      `UPDATE tv_video_orders SET inspect_at = now()
       WHERE workspace_id = $1 AND idempotency_key = $2 AND task_id = $3
         AND inspect_at <= now() + interval '2.5 seconds'
         AND status IN ('submitting', 'queued', 'running', 'cancelling')`,
      [actor.workspaceId, row.idempotencyKey, taskId],
    );
  }

  // A late upstream success is diagnostic only. The worker owns writeback, slot release and DAG advancement.
  const settledTransfer = !failed && isSettledTransferPending(row.errorCode, row.jobStatus);
  const settledFallback = () => c.json({
    status: 'running',
    recovering: true,
    settled: true,
    safeToRetry: false,
    upstreamTaskId: taskId,
    waitTimedOut: false,
  });
  if (!amr) return settledTransfer ? settledFallback() : c.json({ error: 'Video task inspection unavailable' }, 503);
  let upstream: Response;
  try {
    upstream = await amr.inspect(actor, taskId, 'video');
  } catch (error) {
    console.warn('[opentv-video-inspect]', { taskId, error: error instanceof Error ? error.name : 'unknown' });
    return settledTransfer ? settledFallback() : c.json({ error: 'Video task inspection failed' }, 502);
  }
  if (!upstream.ok) {
    await upstream.body?.cancel();
    return settledTransfer ? settledFallback() : c.json({ error: 'Video task inspection failed', upstreamHttpStatus: upstream.status }, 502);
  }
  const data = await upstream.json().catch(() => null);
  const upstreamStatus = diagnosticToken(data?.status);
  const upstreamPhase = diagnosticToken(data?.phase);
  const returnedId = typeof data?.task_id === 'string' ? data.task_id.trim() : '';
  if (!upstreamStatus || (returnedId && returnedId !== taskId)) {
    return settledTransfer ? settledFallback() : c.json({ error: 'Invalid upstream video task response' }, 502);
  }
  const recovering = !failed && upstreamPhase !== 'needs_reconciliation'
    && (settledTransfer || upstreamStatus === 'succeeded');
  return c.json({
    status: failed ? 'failed' : recovering ? 'running' : 'pending',
    ...(recovering ? { recovering: true, settled: true } : {}),
    safeToRetry: false,
    ...(uncertain ? { errorCode: row.errorCode } : {}),
    upstreamTaskId: taskId,
    upstreamStatus,
    upstreamPhase,
    waitTimedOut: upstreamPhase === 'needs_reconciliation' ? 'needs_reconciliation' : false,
  });
}
