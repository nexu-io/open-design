import type { Pool } from 'pg';
import { z } from 'zod';
import { cookieHash, id, issue, router } from '../../pilot/access.ts';

const path = '/projects/:project/mcp-tokens';

export function credentials(db: Pool) {
  return router()
    .post(path, async (c) => {
      const { canWrite } = z.strictObject({ canWrite: z.boolean().default(false) }).parse(await c.req.json());
      return c.json(await issue(db, c, id.parse(c.req.param('project')), 'pat', canWrite), 201);
    })
    .get(path, async (c) => {
      const { workspaceId, memberId, appUserId } = c.get('actor');
      const { rows } = await db.query(
        `SELECT credential_id AS "credentialId", can_write AS "canWrite",
        created_at AS "createdAt", m.expires_at AS "expiresAt", m.revoked_at AS "revokedAt"
        FROM tv_mcp_credentials m JOIN tv_auth_sessions s USING (workspace_id,app_user_id,auth_user_id)
        WHERE workspace_id=$1 AND project_id=$2 AND workspace_member_id=$3 AND app_user_id=$4
          AND s.session_sha256=$5 AND credential_id LIKE 'pat-%' ORDER BY created_at DESC`,
        [workspaceId, c.req.param('project'), memberId, appUserId, cookieHash(c)],
      );
      return c.json({ credentials: rows });
    })
    .delete(path + '/:credential', async (c) => {
      const { workspaceId, memberId, appUserId } = c.get('actor');
      const result = await db.query(
        `UPDATE tv_mcp_credentials m SET revoked_at=coalesce(m.revoked_at,clock_timestamp())
        FROM tv_auth_sessions s WHERE m.workspace_id=$1 AND m.project_id=$2 AND m.workspace_member_id=$3
          AND m.app_user_id=$4 AND s.session_sha256=$5 AND s.auth_user_id=m.auth_user_id
          AND credential_id=$6 AND credential_id LIKE 'pat-%'`,
        [workspaceId, c.req.param('project'), memberId, appUserId, cookieHash(c), c.req.param('credential')],
      );
      return c.body(null, result.rowCount ? 204 : 404);
    });
}
