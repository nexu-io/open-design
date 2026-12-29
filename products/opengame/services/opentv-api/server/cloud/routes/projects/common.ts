import { Hono, type Context } from 'hono';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { WorkspaceActor } from '../../../../../../packages/opentv-shared/cloud-contracts.ts';
import type { CloudEnv } from '../../auth/session.ts';

export const name = z.string().trim().min(1).max(256).refine(s => !s.includes('\0'));
export const digest = z.string().regex(/^[a-f0-9]{64}$/);

/**
 * Shared OpenTV project visibility predicates (OPEND-8266 review #04 / #07):
 * - Readable: personal workspaces allow all workspace projects; team workspaces allow owner or `visibility = 'team'`.
 * - Writable (mutating original project / canvases / assets): personal workspaces allow workspace holder;
 *   team workspaces are strictly owner-only (`owner_member_id = actor.memberId`), aligned with Design.
 */
export const tvProjectReadableSql = (alias: string, wsTypeParam: string, memberParam: string) =>
  `(${wsTypeParam}::text <> 'team' OR ${alias}owner_member_id = ${memberParam} OR ${alias}visibility = 'team')`;

export const tvProjectWritableSql = (alias: string, wsTypeParam: string, memberParam: string) =>
  `(${wsTypeParam}::text <> 'team' OR ${alias}owner_member_id = ${memberParam})`;

export async function checkTvProjectAccess(
  db: Pick<Pool, 'query'> | Pick<PoolClient, 'query'>,
  actor: Pick<WorkspaceActor, 'workspaceId' | 'workspaceType' | 'memberId'>,
  projectId: string,
): Promise<'writable' | 'readable' | 'hidden'> {
  const wsType = actor.workspaceType ?? 'personal';
  const { rows } = await db.query<{ owner_member_id: string; visibility: string }>(
    `SELECT p.owner_member_id, p.visibility FROM tv_projects p
    WHERE p.workspace_id = $1 AND p.project_id = $2
      AND ${tvProjectReadableSql('p.', '$3', '$4')}`,
    [actor.workspaceId, projectId, wsType, actor.memberId],
  );
  if (!rows.length) return 'hidden';
  if (wsType !== 'team' || rows[0].owner_member_id === actor.memberId) return 'writable';
  return 'readable';
}

class InvalidJson extends Error {}

export function router() {
  const app = new Hono<CloudEnv>();
  app.onError((error, c) => {
    if (error instanceof z.ZodError || error instanceof InvalidJson) return c.json({ error: 'invalid_request' }, 400);
    if ('code' in error && (error.code === '23503' || error.code === '23505' || error.code === '55P03')) {
      return c.json({ error: 'resource_conflict' }, 409);
    }
    throw error;
  });
  return app;
}

export async function body<T>(c: Context<CloudEnv>, schema: z.ZodType<T>) {
  return schema.parse(await c.req.json().catch(cause => {
    throw new InvalidJson('Invalid JSON body', { cause });
  }));
}

export async function transaction<T>(db: Pool, action: (client: PoolClient) => Promise<T>) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await action(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
