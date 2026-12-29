import type { Pool } from 'pg';
import type { CloudCanvas, WorkspaceActor } from '../../../../../packages/opentv-shared/cloud-contracts.ts';

export async function reserveRetake(db: Pool, actor: WorkspaceActor, projectId: string, quoteId: string, cost: bigint) {
  const result = await db.query(`
    UPDATE tv_quote_confirmations SET reserved_cost = reserved_cost + $5
    WHERE workspace_id = $1 AND member_id = $2 AND project_id = $3 AND quote_id = $4
      AND expires_at > now() AND $5::bigint > 0 AND $5 <= baseline_cost / 5 - reserved_cost
    RETURNING reserved_cost::text`, [actor.workspaceId, actor.memberId, projectId, quoteId, cost]);
  return result.rowCount === 1;
}

export async function readCanvas(db: Pool, workspaceId: string, projectId: string, canvasId: string) {
  const result = await db.query<CloudCanvas>(`
    SELECT graph, node_positions AS "nodePositions", revision::text FROM tv_canvases
    WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3`, [workspaceId, projectId, canvasId]);
  return result.rows[0];
}
