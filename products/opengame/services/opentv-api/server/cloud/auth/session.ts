import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import type { Pool } from 'pg';
import { remoteMcpPath, workspaceHeader, type WorkspaceActor } from '../../../../../packages/opentv-shared/cloud-contracts.ts';
import { digest, type Amr } from './amr.ts';
import { IdentityResolutionError, type IdentityResolver, type ResolvedIdentity } from './identityResolver.ts';
import { createSessionTouchThrottle } from './sessionCoalesce.ts';
import type { CloudMonitor, OpenTvCallerSource, OpenTvFailureCode } from '../metrics.ts';

export type CloudEnv = {
  Variables: {
    actor: WorkspaceActor;
    publicPagePrefix?: string;
    projectId?: string;
    sessionSecret?: string;
    /** Set only inside the service-authenticated Pilot → Adapt dispatcher. */
    adaptPilot?: { authUserId: string; turnId: string };
    monitor?: CloudMonitor;
    callerSource?: OpenTvCallerSource;
    failureCode?: OpenTvFailureCode;
    rejectedField?: string;
    mcpAccounted?: boolean;
    mcpOutcome?: { readonly outcome: 'ok' | 'error'; readonly failureCode: OpenTvFailureCode };
  };
};
export const sessionCookie = '__Host-opentv';

export function resolveSessionSecret(c: Context<CloudEnv>): string | undefined {
  return c.get('sessionSecret') ?? getCookie(c, sessionCookie);
}

export function requireWorkspace(
  db: Pool,
  amr: Pick<Amr, 'membership'>,
  resolvers: readonly IdentityResolver[] = [],
): MiddlewareHandler<CloudEnv> {
  const touchThrottle = createSessionTouchThrottle();
  return async (c: Context<CloudEnv>, next) => {
    const headerWorkspaceId = c.req.header(workspaceHeader);
    if (headerWorkspaceId && !/^[\w-]+$/.test(headerWorkspaceId)) return c.body(null, 403);
    const mcp = c.req.path === remoteMcpPath;

    if (!mcp && resolvers.length > 0) {
      for (const resolver of resolvers) {
        let resolved: ResolvedIdentity | null;
        try {
          resolved = await resolver.resolve(c, headerWorkspaceId || undefined);
        } catch (error) {
          if (error instanceof IdentityResolutionError) {
            return c.json(
              { error: error.status === 403 ? 'Forbidden' : 'Service unavailable' },
              error.status,
            );
          }
          throw error;
        }
        if (!resolved) continue;
        if (!resolved.actor.writable && !['HEAD', 'GET'].includes(c.req.method)) {
          return c.json(
            {
              error: 'read_only',
              code: 'WORKSPACE_READ_ONLY',
              message: 'Workspace is read-only and does not permit write operations.',
            },
            403,
          );
        }
        c.set('actor', resolved.actor);
        c.get('monitor')?.identify(resolved.actor.appUserId, resolved.actor.workspaceId);
        if (resolved.sessionSecret && (resolved.actor.writable || !resolved.sessionSecret.startsWith('om-pat:'))) {
          c.set('sessionSecret', resolved.sessionSecret);
          if (resolved.authUserId) {
            const sessionSha256 = digest(resolved.sessionSecret);
            const touchKey = `${sessionSha256}:${resolved.authUserId}:${resolved.actor.appUserId}:${resolved.actor.workspaceId}`;
            await touchThrottle.touch(touchKey, async () => {
              await db.query(
                `INSERT INTO tv_auth_sessions (session_sha256, auth_user_id, app_user_id, workspace_id, expires_at, revoked_at)
                 VALUES ($1, $2, $3, $4, clock_timestamp() + interval '15 minutes', NULL)
                 ON CONFLICT (session_sha256) DO UPDATE
                 SET auth_user_id = EXCLUDED.auth_user_id,
                     app_user_id = EXCLUDED.app_user_id,
                     workspace_id = EXCLUDED.workspace_id,
                     expires_at = GREATEST(tv_auth_sessions.expires_at, EXCLUDED.expires_at),
                     revoked_at = NULL`,
                [sessionSha256, resolved.authUserId, resolved.actor.appUserId, resolved.actor.workspaceId],
              );
            });
          }
        }
        if (resolved.projectId) c.set('projectId', resolved.projectId);
        await next();
        return;
      }
    }

    const workspaceId = headerWorkspaceId;
    if (!workspaceId) return c.body(null, 403);
    const secret = mcp ? /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1] : getCookie(c, sessionCookie);
    if (!secret) return c.body(null, 403);
    const result = await db.query(mcp ? `
      SELECT auth_user_id, app_user_id, workspace_member_id, project_id, can_write
      FROM tv_mcp_credentials WHERE token_sha256 = $1 AND workspace_id = $2
      AND revoked_at IS NULL AND expires_at > now()` : `
      SELECT auth_user_id, app_user_id FROM tv_auth_sessions WHERE session_sha256 = $1
      AND workspace_id = $2 AND revoked_at IS NULL AND expires_at > now()`, [digest(secret), workspaceId]);
    const session = result.rows[0];
    if (!session) return c.body(null, 403);
    const actor = await amr.membership(session.auth_user_id, workspaceId);
    if (!actor || actor.workspaceId !== workspaceId || actor.appUserId !== session.app_user_id ||
        (mcp && session.workspace_member_id !== actor.memberId)) return c.body(null, 403);
    if (mcp) {
      c.set('projectId', session.project_id);
      actor.writable = actor.writable && session.can_write;
    } else if (!actor.writable && !['HEAD', 'GET'].includes(c.req.method)) {
      return c.json(
        {
          error: 'read_only',
          code: 'WORKSPACE_READ_ONLY',
          message: 'Workspace is read-only and does not permit write operations.',
        },
        403,
      );
    }
    c.set('actor', actor);
    c.get('monitor')?.identify(actor.appUserId, actor.workspaceId);
    await next();
  };
}
