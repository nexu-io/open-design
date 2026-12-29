import type { MemberChange } from '../auth/members.js';
import { validId } from '../auth/design-authorize.js';
import type { DesignPilotBinding } from '../auth/pilot.js';
import { CloudError } from '../contracts/errors.js';
import type { Queryable } from '../db/types.js';

export type PilotRunState = 'dispatching' | 'running' | 'unknown' | 'cancelling' | 'settling' | 'completed' | 'failed' | 'cancelled';
export interface PilotRunKey {
  workspaceId: string;
  projectId: string;
  requestId: string;
}

export interface PilotRun {
  readonly binding: DesignPilotBinding & { readonly projectId: string };
  readonly inputHash: string;
  readonly sessionId: string | null;
  readonly commandId: string | null;
  readonly grantId: string | null;
  readonly grantExpiresAt: Date | null;
  readonly sealedGrant: string | null;
  readonly sealedResult: string | null;
  readonly invalidated: boolean;
  readonly state: PilotRunState;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface PilotRunPatch {
  state?: PilotRunState;
  sessionId?: string;
  commandId?: string;
  grantId?: string;
  grantExpiresAt?: Date | null;
  sealedGrant?: string | null;
  sealedResult?: string | null;
}

export interface PilotRunStore {
  claim(binding: DesignPilotBinding, inputHash: string): Promise<{ created: boolean; run: PilotRun }>;
  get(key: PilotRunKey): Promise<PilotRun | null>;
  update(run: PilotRun, patch: PilotRunPatch): Promise<PilotRun>;
  invalidate(change: MemberChange): Promise<void>;
  pending(limit?: number, after?: PilotRunKey, member?: MemberChange): Promise<PilotRun[]>;
}

interface Row {
  workspace_id: string;
  project_id: string;
  request_id: string;
  app_user_id: string;
  auth_user_id: string;
  workspace_member_id: string;
  credential_kind: DesignPilotBinding['credentialKind'];
  credential_id: string;
  credential_revision: string;
  input_hash: string;
  session_id: string | null;
  command_id: string | null;
  grant_id: string | null;
  grant_expires_at: Date | null;
  sealed_grant: string | null;
  sealed_result: string | null;
  state: PilotRunState;
  invalidated: boolean;
  version: number;
  created_at: Date;
  updated_at: Date;
}

function decode(row: Row): PilotRun {
  return {
    binding: {
      action: 'pilot.start', workspaceId: row.workspace_id, projectId: row.project_id, requestId: row.request_id,
      appUserId: row.app_user_id, authUserId: row.auth_user_id, workspaceMemberId: row.workspace_member_id,
      credentialKind: row.credential_kind, credentialId: row.credential_id, credentialRevision: row.credential_revision,
    },
    inputHash: row.input_hash, sessionId: row.session_id, commandId: row.command_id, grantId: row.grant_id,
    grantExpiresAt: row.grant_expires_at && new Date(row.grant_expires_at),
    sealedGrant: row.sealed_grant, sealedResult: row.sealed_result, state: row.state,
    invalidated: Boolean(row.invalidated), version: row.version, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

const keyWhere = 'workspace_id = $1 AND project_id = $2 AND request_id = $3';
const pendingWhere = "state IN ('dispatching', 'running', 'unknown', 'cancelling', 'settling')";

function keyValues(key: PilotRunKey) {
  const values = [key.workspaceId, key.projectId, key.requestId];
  if (!values.every(validId)) throw new CloudError('INVALID_ARGUMENT', 'Invalid Pilot run key');
  return values;
}

function bindingValues(b: DesignPilotBinding, inputHash: string) {
  const scope = [b.appUserId, b.authUserId, b.workspaceMemberId, b.credentialKind, b.credentialId, b.credentialRevision];
  if (b.action !== 'pilot.start' || !validId(b.projectId) || !scope.every(validId) ||
      (b.credentialKind !== 'session' && b.credentialKind !== 'mcp') || !/^[a-f0-9]{64}$/.test(inputHash)) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid Pilot run binding');
  }
  const key = { workspaceId: b.workspaceId, projectId: b.projectId, requestId: b.requestId };
  return { key, values: [...keyValues(key), ...scope, inputHash] };
}

function terminal(state: PilotRunState) {
  return state === 'completed' || state === 'cancelled' || state === 'failed';
}

// Guard against accidental plaintext. Authentication of the ciphertext belongs to the service.
function sealed(value: string) {
  return /^[A-Za-z0-9_-]+$/.test(value) && !value.startsWith('amr-grant-') &&
    value.length % 4 !== 1 && Buffer.byteLength(value, 'base64url') > 28;
}

function pinned(current: string | null, next: string | undefined) {
  if (next === undefined) return current;
  if (!validId(next) || next.startsWith('amr-grant-')) throw new CloudError('INVALID_ARGUMENT', 'Invalid Pilot reference');
  if (current !== null && next !== current) throw new CloudError('CONFLICT', 'Pilot reference changed');
  return next;
}

export function createPilotRunStore(db: Queryable): PilotRunStore {
  async function get(key: PilotRunKey) {
    const result = await db.query<Row>(`SELECT * FROM design_pilot_runs WHERE ${keyWhere}`, keyValues(key));
    return result.rows[0] ? decode(result.rows[0]) : null;
  }

  return {
    get,
    async claim(binding, inputHash) {
      const { key, values } = bindingValues(binding, inputHash);
      const insert = await db.query<Row>(`INSERT INTO design_pilot_runs
        (workspace_id, project_id, request_id, app_user_id, auth_user_id, workspace_member_id,
         credential_kind, credential_id, credential_revision, input_hash, state)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'dispatching')
        ON CONFLICT (workspace_id, project_id, request_id) DO NOTHING RETURNING *`, values);
      if (insert.rows[0]) return { created: true, run: decode(insert.rows[0]) };

      // A new READ COMMITTED snapshot sees the winning insert after ON CONFLICT waited.
      // A replay may observe an uncertain dispatch. It must never send the command again.
      const run = await get(key);
      if (!run || bindingValues(run.binding, run.inputHash).values.some((value, i) => value !== values[i])) {
        throw new CloudError('CONFLICT', 'Pilot request already bound to another operation');
      }
      return { created: false, run };
    },

    async update(run, patch) {
      const state = patch.state ?? run.state;
      if (terminal(run.state) || (state === 'dispatching' && run.state !== state) ||
          (run.state === 'cancelling' && state !== 'cancelling' && state !== 'settling' && !terminal(state)) ||
          (run.state === 'settling' && (!terminal(state) ||
            (patch.sealedResult !== undefined && patch.sealedResult !== run.sealedResult)))) {
        throw new CloudError('CONFLICT', 'Invalid Pilot run transition');
      }
      const sealedGrant = terminal(state) ? null : patch.sealedGrant === undefined ? run.sealedGrant : patch.sealedGrant;
      const expires = terminal(state) ? null : patch.grantExpiresAt === undefined ? run.grantExpiresAt : patch.grantExpiresAt;
      const grantId = pinned(run.grantId, patch.grantId);
      // Persist the receipt before revocation so a restarted worker can finish the same run.
      const result = run.state === 'settling' ? run.sealedResult : patch.sealedResult ?? null;
      if ((sealedGrant !== null && (!sealed(sealedGrant) || !grantId || !expires)) ||
          (expires !== null && !Number.isFinite(expires.getTime())) ||
          (state === 'settling' && (!result || sealedGrant !== run.sealedGrant ||
            expires?.getTime() !== run.grantExpiresAt?.getTime())) ||
          (result !== null && ((!terminal(state) && state !== 'settling') || !sealed(result)))) {
        throw new CloudError('INVALID_ARGUMENT', 'Invalid sealed Pilot state');
      }
      const updated = await db.query<Row>(`UPDATE design_pilot_runs SET state=$12, session_id=$13, command_id=$14,
        grant_id=$15, grant_expires_at=$16, sealed_grant=$17, sealed_result=$18, version=version+1, updated_at=NOW()
        WHERE ${keyWhere} AND app_user_id=$4 AND auth_user_id=$5 AND workspace_member_id=$6
          AND credential_kind=$7 AND credential_id=$8 AND credential_revision=$9 AND input_hash=$10
          AND version=$11 AND ${pendingWhere} RETURNING *`, [
        ...bindingValues(run.binding, run.inputHash).values, run.version, state, pinned(run.sessionId, patch.sessionId),
        pinned(run.commandId, patch.commandId), grantId, expires, sealedGrant, result,
      ]);
      if (!updated.rows[0]) throw new CloudError('CONFLICT', 'Pilot run changed');
      return decode(updated.rows[0]);
    },

    async invalidate(change) {
      if (change.memberChange !== 'removed') return;
      // This flag is monotonic. A running worker can still checkpoint its remote IDs for cleanup.
      await db.query(`UPDATE design_pilot_runs SET invalidated = TRUE WHERE ${pendingWhere}
        AND workspace_id=$1 AND workspace_member_id=$2 AND app_user_id=$3`,
      [change.workspaceId, change.memberId, change.appUserId]);
    },

    async pending(limit = 100, after, member) {
      if (!Number.isSafeInteger(limit) || limit < 1) throw new CloudError('INVALID_ARGUMENT', 'Invalid batch size');
      const args: unknown[] = [limit];
      let filter = '';
      if (after) {
        args.push(...keyValues(after));
        filter += ' AND (workspace_id,project_id,request_id) > ($2,$3,$4)';
      }
      if (member) {
        const pos = args.length;
        args.push(member.workspaceId, member.memberId, member.appUserId);
        filter += ` AND workspace_id=$${pos + 1} AND workspace_member_id=$${pos + 2} AND app_user_id=$${pos + 3}`;
      }
      const result = await db.query<Row>(`SELECT * FROM design_pilot_runs WHERE ${pendingWhere}${filter}
        ORDER BY workspace_id, project_id, request_id LIMIT $1`, args);
      return result.rows.map(decode);
    },
  };
}
