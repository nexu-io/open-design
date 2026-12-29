import type { IncomingMessage } from 'node:http';
import { isIPv4 } from 'node:net';
import type { Context, MiddlewareHandler } from 'hono';
import { routePath } from 'hono/route';
import { hostedApiPrefix, standaloneApiPrefix } from '../../../packages/opentv-shared/api-prefix.ts';

const localHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::(\d{1,5}))?$/i;

export function peerSocket(c: Context) {
  return (c.env as { incoming?: IncomingMessage } | undefined)?.incoming?.socket;
}

export type Peer = Pick<IncomingMessage['socket'], 'remoteAddress' | 'localPort'>;

function isLoopback(address = '') {
  const ip = address.replace(/^::ffff:/i, '');
  return ip === '::1' || (ip.startsWith('127.') && isIPv4(ip));
}

export function loopbackPort(host: string) {
  const match = localHost.exec(host);
  if (!match) return;
  const port = Number(match[1] ?? 80);
  return port > 0 && port <= 65535 ? port : undefined;
}

export function httpOrigin(value: string): string | undefined {
  // Check the raw authority too, before URL parsing can discard dot segments.
  if (!/^https?:\/\/[^\s,/@?#\\]+$/i.test(value)) return;
  const parsed = URL.parse(value);
  if (!parsed || parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username || parsed.password) return;
  return parsed.origin;
}

function hostedOrigin(req: Request): string | undefined {
  // Without an explicit allowlist, the gateway must replace forwarding headers.
  const forwarded = req.headers.get('x-forwarded-host');
  const proto = req.headers.get('x-forwarded-proto')?.toLowerCase();
  if (forwarded === null && proto === undefined) return new URL(req.url).origin;
  const host = forwarded ?? req.headers.get('host');
  if (!host || (proto !== 'http' && proto !== 'https')) return;
  return httpOrigin(proto + '://' + host);
}

export function localRequestPort(req: Request, peer: Peer | undefined) {
  const port = loopbackPort(req.headers.get('host') ?? '');
  if (port && port === peer?.localPort && isLoopback(peer.remoteAddress)) return port;
}

export function trustedSource(req: Request, peer: Peer | undefined, hosted: boolean, origins?: ReadonlySet<string>): boolean {
  const site = req.headers.get('sec-fetch-site')?.toLowerCase();
  if (site === 'cross-site') return false;
  let origin = req.headers.get('origin');
  if (origin === null) {
    if (site === 'same-site') return false;
    const referer = req.headers.get('referer');
    if (referer !== null) {
      const page = URL.parse(referer);
      if (!page || !['http:', 'https:'].includes(page.protocol)) return false;
      origin = page.origin;
    }
  }
  if (hosted) return origin === null || (origins ? origins.has(origin) : origin === hostedOrigin(req));

  const port = localRequestPort(req, peer);
  if (!port) return false;
  if (origin === null) return true;
  const suffix = port === 80 ? '' : ':' + port;
  return ['127.0.0.1', 'localhost', '[::1]'].some(name => origin === 'http://' + name + suffix);
}

export function mediaType(req: Request) {
  return req.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
}

// Match Hono's registered patterns, never user-supplied project IDs.
const optionalBodies = new Set([
  '/projects/:id/canvases/:cid/media-health', '/providers/:id/test',
  '/projects/:id/export', '/jobs/:jid/cancel', '/generation/jobs/:id/cancel', '/templates/refresh', '/account/logout', '/local-h3/stop',
  '/agents/:id/inspect', '/projects/:id/video-orders/:orderId/recover',
  '/projects/:id/canvases/:cid/nodes/:nid/takes/:index',
  ...['stop', 'undo-deletion', 'abort', 'queue/:qid/send', 'compact'].map(action =>
    '/projects/:id/agent/sessions/:sid/' + action),
]);

export const multipartRoutes: ReadonlySet<string> = new Set([
  'POST /remake/adapt/analyze',
  'POST /remake/adapt/:analysisId/upload-cast',
]);

export function hasEmptyBody(c: Context) {
  const req = c.req.raw;
  if (req.headers.has('transfer-encoding')) return false;
  const length = req.headers.get('content-length');
  if (length !== null) return length === '0';
  // The Node adapter supplies a stream even for unframed HTTP/1 requests.
  const incoming = (c.env as { incoming?: IncomingMessage } | undefined)?.incoming;
  return incoming?.httpVersionMajor === 1 || req.body === null;
}

function acceptsBody(c: Context, route: string) {
  const req = c.req.raw;
  const type = mediaType(req);
  if (type === 'multipart/form-data' && multipartRoutes.has(req.method + ' ' + route)) return true;
  if (req.method === 'POST' && route === '/voice-companion/transcribe') {
    return type === 'multipart/form-data' || /^audio\/[\w.+-]+$/.test(type ?? '');
  }
  if (req.method === 'POST' && route === '/projects/import') {
    return type === 'multipart/form-data' || type === 'application/zip' || type === 'application/octet-stream';
  }
  if (req.method === 'PUT' && route === '/projects/:id/assets/recovery') return type === 'application/octet-stream';
  if (req.method === 'POST' && route === '/projects/:id/assets') {
    return type === 'multipart/form-data' || type === 'application/octet-stream' ||
      /^(?:image|audio|video|model)\/[\w.+-]+$/.test(type ?? '') || type === 'application/json';
  }
  if (type === undefined && (req.method === 'DELETE' || (req.method === 'POST' && optionalBodies.has(route)))) {
    return hasEmptyBody(c);
  }
  return type === 'application/json';
}

function isBillingPath(reqPath: string) {
  return reqPath === standaloneApiPrefix + '/billing' ||
    reqPath.startsWith(standaloneApiPrefix + '/billing/') ||
    reqPath === hostedApiPrefix + '/billing' ||
    reqPath.startsWith(hostedApiPrefix + '/billing/');
}

function rejectSource(c: Context) {
  if (isBillingPath(c.req.path)) {
    c.header('Cache-Control', 'no-store');
    return c.json({ error: 'cross_origin_forbidden' }, 403);
  }
  return c.json({ error: 'Forbidden request source' }, 403);
}

export function guardApiRequests(hosted: boolean, trustedOrigins?: readonly string[]): MiddlewareHandler {
  const origins = trustedOrigins && new Set(trustedOrigins.map(httpOrigin).filter(origin => origin !== undefined));
  return async (c, next) => {
    if (c.req.method === 'OPTIONS') return next();
    if (c.req.method === 'GET' || c.req.method === 'HEAD') {
      if (hosted || localRequestPort(c.req.raw, peerSocket(c))) return next();
      return rejectSource(c);
    }
    if (!trustedSource(c.req.raw, peerSocket(c), hosted, origins)) {
      return rejectSource(c);
    }
    const pattern = routePath(c, -1);
    const prefix = pattern.startsWith(hostedApiPrefix + '/') ? hostedApiPrefix : standaloneApiPrefix;
    const route = pattern.slice(prefix.length);
    if (hosted && route.startsWith('/skills/')) {
      return c.json({ error: 'Forbidden in hosted mode' }, 403);
    }
    if (!acceptsBody(c, route)) {
      if (isBillingPath(c.req.path)) {
        c.header('Cache-Control', 'no-store');
        return c.json({ error: 'unsupported_media_type' }, 415);
      }
      return c.json({ error: 'Unsupported Content-Type' }, 415);
    }
    return next();
  };
}
