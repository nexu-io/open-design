import type { Pool } from 'pg';
import { z } from 'zod';
import type { Amr } from '../auth/amr.ts';
import { wrapCachedCatalogMedia } from '../auth/sessionCoalesce.ts';
import { mapStatusToFailureCode, type CloudMonitor, type OpenTvFailureCode } from '../metrics.ts';
import type { Transport } from '../workers/gen/queue.ts';
import { Denied, id, issue, router, subject } from './access.ts';
import { serviceSecret, withTurn } from './grants.ts';
import { kernel } from './kernel.ts';
import { media, type Media } from './media.ts';
import { quotes } from './quotes.ts';

export function pilot(
  db: Pool,
  amr: Amr,
  env: NodeJS.ProcessEnv,
  getBus?: () => Transport | null,
  monitor?: CloudMonitor,
  request: typeof fetch = fetch,
  sharedWebMedia?: Media,
) {
  const pilotPricing = wrapCachedCatalogMedia(media(env, request, monitor, 'internal_pilot'));
  const webPricing = sharedWebMedia ?? wrapCachedCatalogMedia(media(env, request, monitor, 'web'));
  const sessions = router()
    .use('*', async (c, next) => {
      c.set('callerSource', 'internal_pilot');
      serviceSecret(env, c.req.raw.headers);
      await next();
    })
    .post('/sessions', async (c) => {
      const { projectId } = z.strictObject({ projectId: id }).parse(await c.req.json());
      const { credentialId, expiresAt } = await issue(db, c, projectId, 'pilot', true);
      return c.json({ sessionId: credentialId, expiresAt }, 201);
    })
    .delete('/sessions/:session', async (c) => {
      const actor = await subject(db, c, id.parse(c.req.param('session')));
      await db.query('UPDATE tv_mcp_credentials SET revoked_at=clock_timestamp() WHERE credential_id=$1', [
        actor.credentialId,
      ]);
      return c.body(null, 204);
    })
    .post('/sessions/:session/turns', async (c) => {
      const activeMonitor = monitor ?? c.get('monitor');
      const recordOutcome = (outcome: 'ok' | 'error', failureCode: OpenTvFailureCode) => {
        c.set('mcpOutcome', { outcome, failureCode });
        if (!c.get('mcpAccounted')) {
          activeMonitor?.recordMcpRequest({ callerSource: 'internal_pilot', outcome, failureCode });
        }
      };
      // Legacy 12 chatty `tv_*` Pilot turn tools are deprecated for SuperAgent sessions
      // (SuperAgent routes through the 15-core `opendesign_*` surface over `/api/internal/opentv/*`).
      if (env.OPENTV_DISABLE_LEGACY_PILOT_TOOLS === '1' || c.req.header('x-opendesign-super-agent') === '1') {
        recordOutcome('error', 'other');
        return c.json(
          {
            error: 'LEGACY_TV_TOOLS_DEPRECATED',
            message: 'Legacy chatty tv_* MCP tools are not exposed to SuperAgent sessions; use the unified opendesign_* Kernel v2 tools.',
          },
          410,
        );
      }
      try {
        const actor = await subject(db, c, id.parse(c.req.param('session')));
        const turn = z.strictObject({ name: id, arguments: z.record(z.string(), z.unknown()) }).parse(await c.req.json());
        const result = await withTurn(
          env,
          c.req.raw.headers,
          amr,
          actor,
          (check) => kernel(db, pilotPricing, actor, check).execute(turn.name, turn.arguments),
          request,
        );
        recordOutcome('ok', 'none');
        return c.json({ result });
      } catch (error) {
        const failureCode =
          error instanceof Denied
            ? mapStatusToFailureCode(error.status, error.message)
            : error instanceof z.ZodError || error instanceof SyntaxError
              ? 'invalid_input'
              : 'service_unavailable';
        recordOutcome('error', failureCode);
        throw error;
      }
    });
  return router()
    .route('/pilot', sessions)
    .route('/', quotes(db, amr, webPricing, env.SESSION_SECRET!, getBus));
}
