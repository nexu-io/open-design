import { randomUUID } from 'node:crypto';
import type { Queryable, TransactionalDb } from '../db/types.js';
import { AuthError } from './common.js';
import type { Identity, amr } from './identity.js';
import type { MemberChange } from './members.js';
import type { PlatformClaims } from './platform-assertion.js';
import { sessionTtl, type Session } from './session.js';

interface Binding {
  issuer: string;
  sid: string;
  authUserId: string;
  appUserId: string;
  workspaceId: string;
  workspaceMemberId: string;
  writable: boolean;
  role: PlatformClaims['role'];
}

/** Trusted host integration only. Check the original live source session, including
 * current subject, active workspace and scopes. Throw on outage, return false on denial. */
export type CheckPlatformSource = (binding: Readonly<Binding>) => Promise<boolean>;

type Row = Binding & Pick<Session, 'id' | 'credentialRevision'>;

const columns = `issuer, sid, id, credential_revision AS "credentialRevision", auth_user_id AS "authUserId",
  app_user_id AS "appUserId", workspace_id AS "workspaceId", workspace_member_id AS "workspaceMemberId",
  platform_role AS role, writable`;

function unauthorized(): never { throw new AuthError(401, 'UNAUTHORIZED'); }
function forbidden(): never { throw new AuthError(403, 'WORKSPACE_FORBIDDEN'); }

async function revoke(db: Queryable, id: string) {
  await db.query('UPDATE design_platform_sessions SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL', [id]);
}

// All issuers and source sessions for the same AMR membership share this lock.
// Read the marker in a separate statement after acquiring the lock (READ COMMITTED).
async function lockMember(tx: Queryable, key: readonly string[]) {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['design-member:' + JSON.stringify(key)]);
}

const removedMember = `EXISTS (SELECT 1 FROM design_platform_member_removals r
  WHERE r.workspace_id = design_platform_sessions.workspace_id
    AND r.workspace_member_id = design_platform_sessions.workspace_member_id
    AND r.app_user_id = design_platform_sessions.app_user_id)`;

export async function recordPlatformRemoval(db: TransactionalDb, event: MemberChange) {
  const key = [event.workspaceId, event.memberId, event.appUserId];
  await db.withTransaction(async tx => {
    await tx.query("SET LOCAL lock_timeout = '3s'");
    await lockMember(tx, key);
    await tx.query(`INSERT INTO design_platform_member_removals (workspace_id, workspace_member_id, app_user_id)
      VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, key);
  });
}

// The marker already denies access. Updating older session rows and acknowledging
// cleanup commit together, independently of project ownership and the marker insert.
export async function revokePlatformSessions(db: TransactionalDb,
  { workspaceId, memberId, appUserId }: Pick<MemberChange, 'workspaceId' | 'memberId' | 'appUserId'>, recorded: boolean) {
  const key = [workspaceId, memberId, appUserId];
  await db.withTransaction(async tx => {
    await tx.query("SET LOCAL lock_timeout = '3s'");
    await tx.query(`UPDATE design_platform_sessions SET revoked_at = NOW() WHERE workspace_id = $1
      AND workspace_member_id = $2 AND app_user_id = $3 AND revoked_at IS NULL`, key);
    if (recorded) {
      await tx.query(`UPDATE design_platform_member_removals SET sessions_revoked_at = NOW() WHERE workspace_id = $1
        AND workspace_member_id = $2 AND app_user_id = $3 AND sessions_revoked_at IS NULL`, key);
    }
  });
}

export async function reconcilePlatformSessions(db: TransactionalDb, workspaceId: string) {
  const { rows } = await db.query<{ memberId: string; appUserId: string }>(`
    SELECT workspace_member_id AS "memberId", app_user_id AS "appUserId" FROM design_platform_member_removals
    WHERE workspace_id = $1 AND sessions_revoked_at IS NULL ORDER BY removed_at LIMIT 20`, [workspaceId]);
  for (const row of rows) await revokePlatformSessions(db, { workspaceId, ...row }, true);
}

// Never resolve a mounted id through the bearer/cookie store, including on older workers.
export async function livePlatformIdentity(db: Queryable, id: string, workspaceId: string,
  check: CheckPlatformSource | undefined, write: boolean) {
  if (!check) return null;
  const { rows } = await db.query<Row>(`SELECT ${columns} FROM design_platform_sessions
    WHERE id = $1 AND workspace_id = $2 AND revoked_at IS NULL AND expires_at > NOW()
      AND NOT ${removedMember}`, [id, workspaceId]);
  const current = rows[0];
  if (!current || (write && !current.writable)) return null;
  if (await check(Object.freeze(current)) !== true) {
    await revoke(db, id);
    return null;
  }
  const live = await db.query(`SELECT 1 FROM design_platform_sessions
    WHERE id = $1 AND revoked_at IS NULL AND expires_at > NOW() AND NOT ${removedMember}`, [id]);
  return live.rowCount ? current : null;
}

export function platformSessions(db: TransactionalDb, lookup: ReturnType<typeof amr>['lookup'],
  check?: CheckPlatformSource) {
  async function logout({ iss, sid, sub, wid, role, iat }: PlatformClaims) {
    // Even a logout racing the first exchange must close this sid.
    await db.query(`INSERT INTO design_platform_sessions
      (issuer,sid,id,credential_revision,app_user_id,workspace_id,platform_role,writable,last_iat,expires_at,revoked_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,false,$8,NOW(),NOW())
      ON CONFLICT (issuer,sid) DO UPDATE SET revoked_at = NOW()`,
    [iss, sid, 'platform:' + randomUUID(), randomUUID(), sub, wid, role, iat]);
  }

  async function exchange(claims: PlatformClaims, checkTime: () => void, expectedCredentialRevision?: unknown) {
    const { iss, sid, wid, mid, sub, role, writable, iat } = claims;
    // Only canonical OIDC-to-AMR receipts establish this mapping. An old receipt
    // supplies a candidate subject, never an authority to access a workspace.
    const mapped = await db.query<{ auth_user_id: string }>(
      'SELECT DISTINCT auth_user_id FROM design_auth_sessions WHERE app_user_id = $1 LIMIT 2', [sub]);
    if (mapped.rows.length !== 1) unauthorized();
    const authUserId = mapped.rows[0]!.auth_user_id;

    async function membership(): Promise<Identity & { workspace: NonNullable<Identity['workspace']> }> {
      const user = await lookup(authUserId, wid, false);
      if (!user || user.authUserId !== authUserId || user.appUserId !== sub) unauthorized();
      const ws = user.workspace;
      if (!ws || ws.workspaceId !== wid || !['active', 'billing_past_due', 'locked'].includes(ws.lifecycleState)) forbidden();
      // Platform grants are ceilings. Do not use an account role as proof of AMR ownership.
      const workspace = { ...ws,
        role: role === 'owner' ? ws.role : role === 'admin' && ws.role !== 'member' ? 'admin' as const : 'member' as const,
        effectiveWriteAccess: writable ? ws.effectiveWriteAccess : 'read_only' as const };
      return { ...user, workspace, workspaces: [workspace] };
    }

    // A stale request must not revoke a newer workspace binding.
    const revokeObserved = () => db.query(`UPDATE design_platform_sessions SET revoked_at = NOW()
      WHERE issuer = $1 AND sid = $2 AND workspace_id = $3 AND last_iat <= $4`, [iss, sid, wid, iat]);
    const user = await membership().catch(async error => {
      if (error instanceof AuthError && [401, 403].includes(error.status)) await revokeObserved();
      throw error;
    });
    const member = user.workspace.workspaceMemberId;
    if (check && await check({ issuer: iss, sid, authUserId, appUserId: sub, workspaceId: wid,
      workspaceMemberId: member, writable, role }) !== true) {
      await revokeObserved();
      unauthorized();
    }
    const row = await db.withTransaction(async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [iss + ':' + sid]);
      const key = [wid, member, sub];
      await lockMember(tx, key);
      checkTime();
      const removed = await tx.query(`SELECT 1 FROM design_platform_member_removals
        WHERE workspace_id = $1 AND workspace_member_id = $2 AND app_user_id = $3`, key);
      if (removed.rowCount) unauthorized();
      const result = await tx.query<Row & { since: string; last: string; revoked: boolean; expired: boolean }>(
        `SELECT ${columns}, valid_from_iat AS since, last_iat AS last,
          (revoked_at IS NOT NULL OR ${removedMember}) AS revoked, expires_at <= NOW() AS expired
         FROM design_platform_sessions WHERE issuer = $1 AND sid = $2 FOR UPDATE`, [iss, sid]);
      const old = result.rows[0];
      const changed = old && (old.workspaceId !== wid || old.writable !== writable || old.role !== role);
      // Slow signed uploads can arrive behind newer reads on the same binding.
      if (old && (old.revoked || iat < Number(old.since) ||
          (iat < Number(old.last) && (changed || old.expired || old.workspaceMemberId !== member)))) unauthorized();
      if (old && (old.appUserId !== sub || old.authUserId !== authUserId ||
          (old.workspaceId === wid && old.workspaceMemberId !== member))) {
        await revoke(tx, old.id);
        return null;
      }
      if (mid && mid !== member) forbidden();
      // With only second-resolution iat, contradictory assertions cannot be ordered.
      if (old && old.expired && iat === Number(old.last)) unauthorized();
      if (changed && iat === Number(old.last)) {
        await tx.query('UPDATE design_platform_sessions SET expires_at = NOW() WHERE id = $1', [old.id]);
        return null;
      }
      const reuse = old && !old.expired && !changed;
      const id = reuse ? old.id : 'platform:' + randomUUID();
      const revision = reuse ? old.credentialRevision : randomUUID();
      // A stale tab must not rotate or refresh a binding as a side effect of a rejected confirmation.
      if (expectedCredentialRevision !== undefined && expectedCredentialRevision !== revision) {
        throw new AuthError(409, 'SESSION_CHANGED');
      }
      const saved = await tx.query<Row>(`INSERT INTO design_platform_sessions
        (issuer,sid,id,credential_revision,auth_user_id,app_user_id,workspace_id,workspace_member_id,
         platform_role,writable,last_iat,expires_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW() + $12 * INTERVAL '1 second')
        ON CONFLICT (issuer,sid) DO UPDATE SET id = EXCLUDED.id, credential_revision = EXCLUDED.credential_revision,
          workspace_id = EXCLUDED.workspace_id, workspace_member_id = EXCLUDED.workspace_member_id,
          platform_role = EXCLUDED.platform_role, writable = EXCLUDED.writable,
          valid_from_iat = CASE WHEN design_platform_sessions.id = EXCLUDED.id
            THEN design_platform_sessions.valid_from_iat ELSE EXCLUDED.last_iat END,
          last_iat = GREATEST(design_platform_sessions.last_iat, EXCLUDED.last_iat), expires_at = EXCLUDED.expires_at
        WHERE design_platform_sessions.revoked_at IS NULL RETURNING ${columns}`,
      [iss, sid, id, revision, authUserId, sub, wid, member, role, writable, iat, sessionTtl]);
      checkTime();
      return saved.rows[0];
    });
    if (!row) unauthorized();
    const session: Session = {
      id: row.id, credentialRevision: row.credentialRevision, authUserId, appUserId: sub,
      activeWorkspaceId: wid, email: user.email, name: user.name, avatarUrl: user.image,
    };

    async function resolve(workspaceId: string) {
      if (workspaceId !== wid) forbidden();
      const current = await membership().catch(async error => {
        if (error instanceof AuthError && [401, 403].includes(error.status)) await revoke(db, session.id);
        throw error;
      });
      if (current.workspace.workspaceMemberId !== member) {
        await revoke(db, session.id);
        forbidden();
      }
      const live = await db.query(`SELECT 1 FROM design_platform_sessions
        WHERE id = $1 AND credential_revision = $2 AND revoked_at IS NULL AND expires_at > NOW() AND NOT ${removedMember}`,
      [session.id, session.credentialRevision]);
      if (!live.rowCount) unauthorized();
      return current;
    }
    return { session, user, resolve };
  }
  return { logout, exchange };
}
