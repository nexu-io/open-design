import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Logger } from '../infra/logger.ts';
import { resolveTrustedClientIp, type WindowedRateLimiter } from '../infra/request-rate-limit.ts';

export const STUDIO_CSP_REPORT_PATH = '/api/security/csp-report';

const MAX_BATCH = 20;
const DIRECTIVES = new Set([
  'default-src', 'script-src', 'script-src-elem', 'script-src-attr', 'style-src', 'style-src-elem',
  'style-src-attr', 'frame-src', 'child-src', 'connect-src', 'img-src', 'media-src', 'font-src',
  'worker-src', 'object-src', 'base-uri', 'form-action', 'frame-ancestors', 'manifest-src',
]);
const SPECIAL_RESOURCES = new Set(['inline', 'eval', 'wasm-eval', 'data', 'data:', 'blob', 'blob:', 'about', 'about:', 'self']);

function isBodyDisconnect(error: unknown, request: Request): boolean {
  return error instanceof Error && (
    error.name === 'AbortError' ||
    ('code' in error && error.code === 'ECONNRESET' && request.signal.aborted)
  );
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

// Drop document URL, referrer, source location, sample, policy, query, path, fragment and userinfo.
// The only report fields retained are a recognized directive and coarse blocked-resource origin.
function resourceOrigin(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048) return 'unknown';
  if (SPECIAL_RESOURCES.has(value)) return value.replace(/:$/, '');
  try {
    const url = new URL(value);
    if (['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) && !url.username && !url.password) return url.origin;
    if (['data:', 'blob:', 'about:'].includes(url.protocol)) return url.protocol.slice(0, -1);
  } catch { /* Browser may redact the blocked URL. */ }
  return 'unknown';
}

function normalizeReport(body: unknown, modern: boolean) {
  const input = record(body);
  if (!input) return null;
  const directive = input[modern ? 'effectiveDirective' : 'effective-directive'];
  if (typeof directive !== 'string' || !DIRECTIVES.has(directive)) return null;
  return { directive, resourceOrigin: resourceOrigin(input[modern ? 'blockedURL' : 'blocked-uri']) };
}

/** Anonymous, bounded, same-origin telemetry; never resolves a session or uses raw report fields. */
export function cspReportRoutes(options: {
  logger: Logger;
  limiter: WindowedRateLimiter;
  trustProxyHops: number;
  appOrigin: string;
}) {
  const router = new Hono();
  const limitReport = bodyLimit({ maxSize: 32 * 1024 });
  router.post('/', async (c, next) => {
    // Chunked bodies are read by the limiter before the JSON handler runs.
    let reading = true;
    try {
      return await limitReport(c, () => {
        reading = false;
        return next();
      });
    } catch (error) {
      if (reading && isBodyDisconnect(error, c.req.raw)) return c.body(null, 204);
      throw error;
    }
  }, async (c) => {
    const origin = c.req.header('origin');
    const site = c.req.header('sec-fetch-site');
    if ((origin && origin !== options.appOrigin && origin !== 'null') || (site && site !== 'same-origin' && site !== 'none')) {
      return c.body(null, 403);
    }
    const contentType = c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase();
    if (contentType !== 'application/csp-report' && contentType !== 'application/reports+json') return c.body(null, 415);
    const ip = resolveTrustedClientIp(c.req.raw.headers, { trustProxyHops: options.trustProxyHops, fallback: 'local' });
    if (!await options.limiter.allow('csp-report-requests', ip, { perKeyLimit: 120, globalLimit: 6000 })) return c.body(null, 429);
    // With Content-Length the limiter checks the header and leaves the stream unread.
    let json: unknown = null;
    try {
      json = await c.req.json();
    } catch (error) {
      if (isBodyDisconnect(error, c.req.raw)) return c.body(null, 204);
      if (!(error instanceof SyntaxError)) throw error;
    }
    const modern = contentType === 'application/reports+json';
    if (modern && (!Array.isArray(json) || json.length > MAX_BATCH)) return c.body(null, 400);
    const reports: unknown[] = modern ? json as unknown[] : [record(json)?.['csp-report']];
    for (const report of reports) {
      const wrapper = record(report);
      if (modern && wrapper?.type !== 'csp-violation') continue;
      const normalized = normalizeReport(modern ? wrapper?.body : report, modern);
      if (!normalized) continue;
      if (!await options.limiter.allow('csp-report-entries', ip, { perKeyLimit: 60, globalLimit: 6000 })) {
        return c.body(null, 429);
      }
      options.logger.warn('Studio CSP violation', normalized);
    }
    return c.body(null, 204);
  });
  return router;
}
