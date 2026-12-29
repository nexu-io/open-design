import type { Pool, PoolClient } from 'pg';
import { digest } from '../auth/amr.ts';
import { Denied, fenceCredential, transaction, type Subject } from './access.ts';

export interface Write {
  canvasId: string;
  expectedRevision: string;
  requestId: string;
}

// JSON object order is not part of the request identity.
function canonical(_key: string, value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

async function projectLock(client: PoolClient, workspace: string, project: string) {
  // A unique index alone would wait for another uncommitted INSERT, then
  // miss the contention entirely. Return busy before touching any rows.
  const lock = await client.query('SELECT pg_try_advisory_xact_lock(hashtext($1),hashtext($2)) AS acquired', [
    workspace,
    project,
  ]);
  if (!lock.rows[0].acquired) throw new Denied(423, 'PROJECT_BUSY');
}

// 0005 makes receipt_revision unique per project, whereas 0001 versions
// each canvas independently. Sequence receipts under the project lock. Bind
// the actual canvas CAS to the payload and reconstruct only deterministic
// results from that exact payload on replay (never from the latest canvas).
export async function fenced(
  db: Pool,
  actor: Subject,
  tool: string,
  input: Write,
  checkGrant: () => void,
  apply: (client: PoolClient, graphText: string) => Promise<void>,
) {
  const { workspaceId, projectId, credentialId, credentialRevision, authUserId, appUserId, memberId } = actor;
  const { requestId, expectedRevision, canvasId } = input;
  const key = 'mcp-v1-' + digest(JSON.stringify([workspaceId, projectId, requestId]));
  const payload = digest(JSON.stringify([tool, input], canonical));
  const scope = [workspaceId, projectId];
  return transaction(db, async (client) => {
    await projectLock(client, workspaceId, projectId);
    const claim = await client.query(
      `INSERT INTO tv_mcp_requests (workspace_id,project_id,canvas_id,operation_kind,request_key,request_id,
      credential_id,credential_revision,auth_user_id,app_user_id,workspace_member_id,expected_revision,
      payload_sha256,state,expires_at)
      SELECT $1,$2,$11,'canvas_write',$3,$4,$5,$6,$7,$8,$9,coalesce(max(receipt_revision),0),$10,'acquired',now()+interval '1 minute'
      FROM tv_mcp_requests WHERE workspace_id=$1 AND project_id=$2 AND coalesce(canvas_id,'')=$11 AND state='completed' AND operation_kind='canvas_write'
      ON CONFLICT DO NOTHING`,
      [...scope, key, requestId, credentialId, credentialRevision, authUserId, appUserId, memberId, payload, canvasId],
    );
    if (!claim.rowCount) {
      const {
        rows: [prior],
      } = await client.query(
        `SELECT * FROM tv_mcp_requests
        WHERE workspace_id=$1 AND project_id=$2 AND request_id=$3`,
        [...scope, requestId],
      );
      if (!prior || prior.state !== 'completed') throw new Denied(423, 'PROJECT_BUSY');
      await fenceCredential(client, actor);
      if (
        prior.payload_sha256 !== payload ||
        prior.credential_id !== credentialId ||
        prior.credential_revision !== credentialRevision ||
        prior.workspace_member_id !== memberId ||
        prior.auth_user_id !== authUserId ||
        prior.app_user_id !== appUserId
      ) {
        throw new Denied(409, 'REQUEST_ID_CONFLICT');
      }
      checkGrant();
      return;
    }
    const {
      rows: [canvas],
    } = await client.query(
      `SELECT revision::text,graph::text FROM tv_canvases
      WHERE workspace_id=$1 AND project_id=$2 AND canvas_id=$3 FOR UPDATE`,
      [...scope, canvasId],
    );
    if (!canvas) throw new Denied(404, 'CANVAS_NOT_FOUND');
    await fenceCredential(client, actor);
    if (canvas.revision !== expectedRevision) throw new Denied(409, 'REVISION_CONFLICT');
    checkGrant();
    await apply(client, canvas.graph);
    await client.query(
      `UPDATE tv_mcp_requests SET state='completed',receipt_revision=expected_revision+1
      WHERE workspace_id=$1 AND project_id=$2 AND request_key=$3`,
      [...scope, key],
    );
    checkGrant();
  });
}

export async function writeGraph(
  db: Pool,
  actor: Subject,
  tool: string,
  input: Write,
  checkGrant: () => void,
  edit: (graph: unknown) => unknown,
) {
  const { canvasId, expectedRevision, requestId } = input;
  await fenced(db, actor, tool, input, checkGrant, async (client, graphText) => {
    const graph = edit(JSON.parse(graphText));
    const changed = await client.query(
      `UPDATE tv_canvases SET graph=$5::jsonb WHERE workspace_id=$1
      AND project_id=$2 AND canvas_id=$3 AND revision=$4 AND graph IS DISTINCT FROM $5::jsonb`,
      [actor.workspaceId, actor.projectId, canvasId, expectedRevision, JSON.stringify(graph)],
    );
    if (!changed.rowCount) throw new Denied(409, 'REVISION_CONFLICT');
  });
  return { requestId, canvasId, revision: String(BigInt(expectedRevision) + 1n) };
}
