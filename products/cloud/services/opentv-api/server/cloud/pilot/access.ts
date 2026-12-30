import { Hono, type Context } from 'hono';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { WorkspaceActor } from '../../../../../packages/opentv-shared/cloud-contracts.ts';
import { digest, type Amr } from '../auth/amr.ts';
import { resolveSessionSecret, type CloudEnv } from '../auth/session.ts';
import { extractRejectedField, mapStatusToFailureCode } from '../metrics.ts';

export type DeniedStatus = 400 | 401 | 402 | 403 | 404 | 409 | 422 | 423 | 429 | 503;

export interface DeniedExtra {
  detail?: string;
  missingNodeIds?: string[];
  unpricedNodeIds?: string[];
  requiredUsd?: number;
}

export class Denied extends Error {
  readonly status: DeniedStatus;
  readonly detail?: string;
  readonly missingNodeIds?: string[];
  readonly unpricedNodeIds?: string[];
  readonly requiredUsd?: number;
  constructor(status: DeniedStatus, code: string, extra?: DeniedExtra | string) {
    super(code);
    this.status = status;
    if (typeof extra === 'string') {
      this.detail = extra;
    } else {
      this.detail = extra?.detail;
      this.missingNodeIds = extra?.missingNodeIds;
      this.unpricedNodeIds = extra?.unpricedNodeIds;
      this.requiredUsd = extra?.requiredUsd;
    }
  }
}

export function router() {
  return new Hono<CloudEnv>().onError((error, c) => {
    const monitor = c.get('monitor');
    const callerSource = c.get('callerSource');
    if (error instanceof Denied) {
      const failureCode = mapStatusToFailureCode(error.status, error.message);
      c.set('failureCode', failureCode);
      if (error.status >= 500) {
        monitor?.captureError(error, {
          area: 'pilot_router',
          method: c.req.method,
          route: c.req.path,
          callerSource,
          failureCode,
        });
      }
      return c.json(
        {
          error: error.message,
          ...(error.detail ? { message: error.detail } : {}),
          ...(error.missingNodeIds?.length ? { missingNodeIds: error.missingNodeIds } : {}),
          ...(error.unpricedNodeIds?.length ? { unpricedNodeIds: error.unpricedNodeIds } : {}),
          ...(error.requiredUsd !== undefined ? { requiredUsd: error.requiredUsd } : {}),
        },
        error.status,
      );
    }
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      c.set('failureCode', 'invalid_input');
      if (error instanceof z.ZodError) {
        const rejectedField = extractRejectedField(error);
        if (rejectedField) c.set('rejectedField', rejectedField);
      }
      return c.json({ error: 'INVALID_INPUT' }, 400);
    }
    c.set('failureCode', 'service_unavailable');
    monitor?.captureError(error, {
      area: 'pilot_router',
      method: c.req.method,
      route: c.req.path,
      callerSource,
      failureCode: 'service_unavailable',
    });
    return c.json({ error: 'SERVICE_UNAVAILABLE' }, 503);
  });
}

export const id = z.string().regex(/^[\w-]{1,128}$/);
export const revision = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .refine((v) => BigInt(v) <= 9223372036854775807n);

export async function transaction<T>(db: Pool, work: (client: PoolClient) => Promise<T>) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export function sameSecret(left: string, right: string) {
  return timingSafeEqual(Buffer.from(digest(left)), Buffer.from(digest(right)));
}

export interface Subject extends WorkspaceActor {
  projectId: string;
  credentialId: string;
  credentialRevision: string;
  authUserId: string;
  sessionHash?: string;
}

export function cookieHash(c: Context<CloudEnv>) {
  const cookie = resolveSessionSecret(c);
  if (!cookie || c.get('projectId') !== undefined) throw new Denied(403, 'SESSION_REQUIRED');
  return digest(cookie);
}

export async function verifyWriter(amr: Amr, authUserId: string, actor: WorkspaceActor) {
  const live = await amr.membership(authUserId, actor.workspaceId);
  if (
    !live?.writable ||
    live.memberId !== actor.memberId ||
    live.appUserId !== actor.appUserId ||
    live.workspaceId !== actor.workspaceId ||
    live.role !== actor.role
  ) {
    throw new Denied(403, 'ACCESS_REVOKED');
  }
}

// Bind each Pilot session to the original login, even after the same user signs in again.
function pilotBinding(sessionHash: string, credentialId: string) {
  return digest(JSON.stringify(['pilot-v1', sessionHash, credentialId]));
}
export async function issue(db: Pool, c: Context<CloudEnv>, projectId: string, kind: 'pilot' | 'pat', write: boolean) {
  const { workspaceId, memberId, appUserId, writable, workspaceType } = c.get('actor');
  if (write && !writable) throw new Denied(403, 'READ_ONLY');
  const wsType = workspaceType ?? 'personal';
  const sessionHash = cookieHash(c);
  const token = kind === 'pat' ? randomBytes(32).toString('base64url') : undefined;
  const credentialId = kind + '-' + randomUUID();
  const { rows } = await db.query(
    `INSERT INTO tv_mcp_credentials
    (credential_id, token_sha256, auth_user_id, app_user_id, workspace_id, workspace_member_id, project_id, can_write)
    SELECT $1,$2,s.auth_user_id,s.app_user_id,s.workspace_id,$3,p.project_id,$4
    FROM tv_auth_sessions s JOIN tv_projects p USING (workspace_id)
    WHERE s.session_sha256=$5 AND s.workspace_id=$6 AND s.app_user_id=$7 AND p.project_id=$8
      AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
      AND ($9::text <> 'team' OR p.owner_member_id=$3 OR (NOT $4::boolean AND p.visibility='team'))
    RETURNING expires_at AS "expiresAt"`,
    [
      credentialId,
      token ? digest(token) : pilotBinding(sessionHash, credentialId),
      memberId,
      write,
      sessionHash,
      workspaceId,
      appUserId,
      projectId,
      wsType,
    ],
  );
  if (!rows.length) throw new Denied(403, 'PROJECT_FORBIDDEN');
  return { credentialId, expiresAt: rows[0].expiresAt, ...(kind === 'pat' && { token, canWrite: write }) };
}

export async function subject(db: Pool, c: Context<CloudEnv>, pilotSession?: string): Promise<Subject> {
  const actor = c.get('actor');
  const wsType = actor.workspaceType ?? 'personal';
  const sessionHash = pilotSession ? cookieHash(c) : undefined;
  const bearer = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1];
  if (!pilotSession && (!bearer || !c.get('projectId'))) throw new Denied(403, 'PAT_REQUIRED');
  const {
    rows: [row],
  } = await db.query(
    `SELECT m.credential_id, m.credential_revision::text, m.auth_user_id,
    m.project_id, m.can_write, p.owner_member_id, p.visibility
    FROM tv_mcp_credentials m
    JOIN tv_projects p ON p.workspace_id = m.workspace_id AND p.project_id = m.project_id
    WHERE m.workspace_id=$1 AND m.workspace_member_id=$2 AND m.app_user_id=$3
      AND m.revoked_at IS NULL AND m.expires_at>clock_timestamp()
      AND (${pilotSession ? '$7' : '$6'}::text <> 'team' OR p.owner_member_id=$2 OR p.visibility='team')
      AND ${
        pilotSession
          ? `m.credential_id=$4 AND m.credential_id LIKE 'pilot-%' AND m.token_sha256=$6 AND EXISTS
        (SELECT 1 FROM tv_auth_sessions s WHERE session_sha256=$5 AND s.auth_user_id=m.auth_user_id
         AND s.workspace_id=m.workspace_id AND s.app_user_id=m.app_user_id AND s.revoked_at IS NULL
         AND s.expires_at>clock_timestamp())`
          : `m.token_sha256=$4 AND m.project_id=$5 AND m.credential_id NOT LIKE 'pilot-%'`
      }`,
    [
      actor.workspaceId,
      actor.memberId,
      actor.appUserId,
      ...(pilotSession && sessionHash
        ? [pilotSession, sessionHash, pilotBinding(sessionHash, pilotSession), wsType]
        : [digest(bearer!), c.get('projectId'), wsType]),
    ],
  );
  if (!row) throw new Denied(403, 'CREDENTIAL_REVOKED');
  const ownerCanWrite = wsType !== 'team' || row.owner_member_id === actor.memberId;
  return {
    ...actor,
    projectId: row.project_id,
    credentialId: row.credential_id,
    credentialRevision: row.credential_revision,
    authUserId: row.auth_user_id,
    writable: actor.writable && row.can_write && ownerCanWrite,
    sessionHash,
  };
}

// Recheck after waiting for the canvas. Hold credential, session, and project visibility bindings through commit.
export async function fenceCredential(client: PoolClient, actor: Subject) {
  const wsType = actor.workspaceType ?? 'personal';
  const result = await client.query(
    `SELECT 1 FROM tv_mcp_credentials m
    JOIN tv_projects p ON p.workspace_id = m.workspace_id AND p.project_id = m.project_id
    WHERE m.credential_id=$1
      AND m.credential_revision=$2
      AND m.can_write
      AND m.revoked_at IS NULL
      AND m.expires_at>clock_timestamp()
      AND ($3::text <> 'team' OR p.owner_member_id=$4)
    FOR SHARE`,
    [actor.credentialId, actor.credentialRevision, wsType, actor.memberId],
  );
  if (!result.rowCount || !actor.writable) throw new Denied(403, 'CREDENTIAL_REVOKED');
  if (actor.sessionHash) {
    const session = await client.query(
      `SELECT 1 FROM tv_auth_sessions WHERE session_sha256=$1 AND auth_user_id=$2
      AND app_user_id=$3 AND workspace_id=$4 AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE`,
      [actor.sessionHash, actor.authUserId, actor.appUserId, actor.workspaceId],
    );
    if (!session.rowCount) throw new Denied(403, 'SESSION_REVOKED');
  }
}
