import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { AuthError, digest, randomToken, required } from './common.js';
import type { Queryable } from '../db/types.js';
import type { Identity } from './identity.js';

export const sessionTtl = 7 * 86400;
export interface Session {
  id: string;
  authUserId: string;
  appUserId: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  activeWorkspaceId: string | null;
  credentialRevision: string;
}

type BrowserIdentity = Pick<Session, 'id' | 'authUserId' | 'appUserId' | 'credentialRevision'>;

/** Only for server-stored continuations. A session ID is not a browser credential. */
export async function liveBrowserIdentity(db: Queryable, id: string) {
  const { rows } = await db.query<BrowserIdentity>(`SELECT id, auth_user_id AS "authUserId",
    app_user_id AS "appUserId", credential_revision AS "credentialRevision"
    FROM design_auth_sessions WHERE id = $1 AND revoked_at IS NULL AND expires_at > NOW()`, [id]);
  return rows[0] ?? null;
}

export function postgresSessions(env: NodeJS.ProcessEnv) {
  const db = new Pool({
    connectionString: required(env.DATABASE_URL, 'DATABASE_URL'),
    connectionTimeoutMillis: 3000, query_timeout: 5000,
  });
  db.on('error', () => console.error('Session database connection lost'));
  return {
    async create(identity: Identity) {
      const token = randomToken();
      // No downstream use for the provider token. Persist only canonical identity.
      await db.query(`INSERT INTO design_auth_sessions
        (id, token_hash, auth_user_id, app_user_id, email, name, avatar_url,
         active_workspace_id, credential_revision, expires_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW() + $10 * INTERVAL '1 second')`,
        [randomUUID(), digest(token), identity.authUserId, identity.appUserId, identity.email,
          identity.name, identity.image, identity.workspace?.workspaceId, randomUUID(), sessionTtl]);
      return token;
    },
    async read(token: string) {
      const result = await db.query<Session>(`UPDATE design_auth_sessions SET last_seen_at = NOW()
        WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > NOW()
        RETURNING id, auth_user_id AS "authUserId", app_user_id AS "appUserId", email, name,
          avatar_url AS "avatarUrl", active_workspace_id AS "activeWorkspaceId",
          credential_revision AS "credentialRevision"`, [digest(token)]);
      return result.rows[0] ?? null;
    },
    async revoke(id: string) {
      await db.query('UPDATE design_auth_sessions SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL', [id]);
    },
    async select(id: string, workspaceId: string, replaceOnly?: string) {
      const result = await db.query(`UPDATE design_auth_sessions SET active_workspace_id = $2
        WHERE id = $1 AND revoked_at IS NULL AND expires_at > NOW()
          AND ($3::text IS NULL OR active_workspace_id IN ($3, $2))`, [id, workspaceId, replaceOnly ?? null]);
      if (!result.rowCount && replaceOnly) throw new AuthError(409, 'SESSION_CHANGED');
      if (!result.rowCount) throw new AuthError(401, 'UNAUTHORIZED');
    },
    close: () => db.end(),
  };
}
export type Sessions = ReturnType<typeof postgresSessions>;
