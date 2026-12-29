import { Hono } from 'hono';
import type { Pool } from 'pg';
import type { Amr } from '../../auth/amr.ts';
import type { CloudEnv } from '../../auth/session.ts';

export function pilot(_db: Pool, _amr: Amr) {
  return new Hono<CloudEnv>().get('/status', c =>
    c.json({ ok: true, workspaceId: c.get('actor').workspaceId, issuer: 'opentv' }));
}

export function quotes(db: Pool) {
  return new Hono<CloudEnv>().get('/:quoteId', async c => {
    const { rows } = await db.query(
      `SELECT quote_id, project_id, batch_id, execution_id, baseline_cost::text, reserved_cost::text, expires_at
       FROM tv_quote_confirmations WHERE workspace_id = $1 AND quote_id = $2`,
      [c.get('actor').workspaceId, c.req.param('quoteId')]);
    return rows.length ? c.json(rows[0]) : c.notFound();
  });
}
