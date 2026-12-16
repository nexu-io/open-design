import { createServer } from 'node:http';
import { readiness, type Probes } from './health.js';
import { previewGuard } from './preview-guard.js';

export function createApp(origin: string | undefined, probes: Probes) {
  const isPreview = previewGuard(origin);
  return createServer(async (req, res) => {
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
    if (get && path === '/') {
      return send(200, { service: 'OpenDesign Cloud Fixed Test', status: 'running' });
    }
    send(404, { error: 'NOT_FOUND' });
  });
}
