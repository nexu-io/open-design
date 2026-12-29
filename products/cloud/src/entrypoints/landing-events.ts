import { CLOUD_API_PREFIX, LEGACY_API_PREFIX } from '../../shared/api-paths.ts';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Redis } from 'ioredis';
import { Counter } from 'prom-client';
import { z } from 'zod';
import { landingFlowId, landingRollout, operationPattern, outcomes, terminalPath } from '../../shared/landing-flow.ts';
import { createLogger } from '../infra/logger.ts';
import { resolveTrustedClientIp, type WindowedRateLimiter } from '../infra/request-rate-limit.ts';
import { metricsRegistry } from '../observability/metrics.ts';
import { readStudioManifest, serveStudioManifest } from './flow-capabilities.ts';

const terminalCount = new Counter({
  name: 'studio_flow_terminal_total', help: 'Landing operations by final outcome.',
  labelNames: ['flow_id', 'variant', 'result', 'reason'], registers: [metricsRegistry],
});
const terminal = z.object({
  flow_id: z.literal(landingFlowId), operation_ref: z.string().regex(operationPattern).nullable(),
  variant: z.literal('new').nullable(), reason: z.string().max(8).nullable(), revision: z.string().max(40).nullable(),
  result: z.enum(['restored', 'partial', 'expired', 'conflict', 'failed']),
  reason_code: z.enum(['ok', 'attachments_skipped', 'expired', 'kept_existing', 'not_found', 'owner_mismatch', 'read_failed', 'save_failed', 'unknown']),
  auto_send: z.enum(['sent', 'failed', 'skipped', 'unknown']),
}).strict().refine(row => outcomes[row.reason_code] === row.result && (row.result === 'restored' || row.auto_send === 'skipped') &&
  (row.operation_ref ? landingRollout({ flowId: row.flow_id, operationRef: row.operation_ref,
    variant: row.variant, reason: row.reason, revision: row.revision }) :
    row.variant === null && row.reason === null && row.revision === null && ['not_found', 'read_failed'].includes(row.reason_code)));

export function landingEvents(runtimeRoot: string, limiter: WindowedRateLimiter, trustProxyHops: number,
  redis?: Pick<Redis, 'set'>, log = createLogger({ bindings: { service: 'api' } })) {
  const routes = new Hono();
  const prefixes = [LEGACY_API_PREFIX, CLOUD_API_PREFIX];
  routes.on('GET', prefixes.map(prefix => `${prefix}/capabilities`), () => serveStudioManifest(runtimeRoot));
  routes.on('POST', prefixes.map(prefix => `${prefix}/${terminalPath}`), bodyLimit({ maxSize: 1024 }), async c => {
    const headers = c.req.raw.headers;
    if (headers.get('sec-fetch-site') !== 'same-origin') return c.body(null, 403);
    const ip = resolveTrustedClientIp(headers, { trustProxyHops, fallback: 'local' });
    if (!await limiter.allow('landing-terminal', ip, { perKeyLimit: 60, globalLimit: 1200 })) return c.body(null, 429);
    if (headers.get('content-type')?.split(';')[0] !== 'application/json') return c.body(null, 415);
    // fail-open: invalid JSON is rejected as a malformed event below.
    const parsed = terminal.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.body(null, 400);
    const row = parsed.data;
    const delivery = headers.get('x-flow-delivery');
    if (!row.operation_ref && (!delivery || !operationPattern.test(delivery))) return c.body(null, 400);
    const key = row.operation_ref?.toLowerCase() ?? 'missing:' + delivery?.toLowerCase();
    if (!redis) return c.body(null, 503);
    try {
      const { release } = await readStudioManifest(runtimeRoot);
      if (await redis.set('studio:terminal:' + key, '1', 'EX', 86400, 'NX')) {
        log.info('flow_terminal', { ...row, actual_variant: 'new', site: 'studio', release, occurred_at: new Date().toISOString() });
        const { flow_id, variant, result, reason } = row;
        terminalCount.inc({ flow_id, variant: variant ?? '', result, reason: reason ?? '' });
      }
      return c.body(null, 204);
    } catch {
      log.warn('Could not persist a landing outcome');
      return c.body(null, 503);
    }
  });
  return routes;
}
