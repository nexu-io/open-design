import { Hono } from 'hono';
import type { Pool } from 'pg';
import { creditsToUsd } from '../../../../../../packages/opentv-contracts/quote-usd.ts';
import type { Amr } from '../../auth/amr.ts';
import type { CloudEnv } from '../../auth/session.ts';

export function pilot(_db: Pool, _amr: Amr) {
  return new Hono<CloudEnv>().get('/status', c =>
    c.json({ ok: true, workspaceId: c.get('actor').workspaceId, issuer: 'opentv' }));
}

export function quotes(db: Pool) {
  return new Hono<CloudEnv>().get('/:quoteId', async c => {
    const { rows } = await db.query<{
      quote_id: string;
      project_id: string;
      batch_id: string;
      execution_id: string | null;
      baseline_cost: string;
      reserved_cost: string;
      expires_at: Date | string;
    }>(
      `SELECT quote_id, project_id, batch_id, execution_id, baseline_cost::text, reserved_cost::text, expires_at
       FROM tv_quote_confirmations WHERE workspace_id = $1 AND quote_id = $2`,
      [c.get('actor').workspaceId, c.req.param('quoteId')]);
    if (!rows.length) return c.notFound();
    const row = rows[0];
    const baseline = BigInt(row.baseline_cost);
    const retakeCap = baseline / 5n;
    const reserved = BigInt(row.reserved_cost);
    return c.json({
      ...row,
      baselineCostUsd: creditsToUsd(baseline),
      retakeCap: String(retakeCap),
      retakeCapUsd: creditsToUsd(retakeCap),
      reservedCostUsd: creditsToUsd(reserved),
    });
  });
}
