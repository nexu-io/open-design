import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { AuthError } from './auth/common.js';
import { authRoutes } from './auth/routes.js';
import { serveWeb } from './static-web.js';
import { readiness, type Probes } from './health.js';
import { previewGuard } from './preview-guard.js';

export function createApp(
  origin: string | undefined,
  probes: Probes,
  webDistDir = process.env.WEB_DIST_DIR ?? resolve(import.meta.dirname, '../../web/out'),
  auth = process.env.AUTH_MODE === 'oidc' ? authRoutes(process.env) : undefined,
) {
  const isPreview = previewGuard(origin);
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    const send = (status: number, body: object) => {
      res.statusCode = status;
      res.end(JSON.stringify(body));
    };

    const path = req.url?.split('?', 1)[0];
    const get = req.method === 'GET';
    if (get && path === '/api/health/live') {
      return send(200, { ok: true, status: 'live' });
    }
    // Preview requests terminate here before any session or main-site handler.
    if (isPreview(req.headers.host ?? '')) {
      return send(403, { error: 'PREVIEW_ORIGIN_ISOLATED' });
    }
    if (get && path === '/api/health/ready') {
      const result = await readiness(probes);
      return send(result.ok ? 200 : 503, result);
    }
    if (auth && path && (path.startsWith('/auth/') || path.startsWith('/api/'))) {
      try {
        return await auth.handle(req, res, path, send);
      } catch (error) {
        if (res.headersSent) return res.destroy();
        if (error instanceof AuthError) return send(error.status, { error: error.message });
        // Upstream and database errors may contain credentials or response bodies.
        console.error('Authentication dependency failed');
        return send(503, { error: 'AUTH_UNAVAILABLE' });
      }
    }
    try {
      const status = await serveWeb(req, res, path ?? '', webDistDir);
      if (status === 200) return;
      if (status === 400) return send(400, { error: 'BAD_REQUEST' });
      if (status === 'unavailable' && get && path === '/') {
        return send(200, { service: 'OpenDesign Cloud Fixed Test', status: 'running' });
      }
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ERR_STREAM_PREMATURE_CLOSE') return;
      console.error('Static frontend request failed', error);
      if (res.headersSent) return res.destroy();
      return send(500, { error: 'INTERNAL_ERROR' });
    }
    send(404, { error: 'NOT_FOUND' });
  });
  server.once('close', () => {
    void auth?.close().catch(() => console.error('Session database shutdown failed'));
  });
  return server;
}
