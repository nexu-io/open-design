import type { IncomingMessage } from 'node:http';
import { Hono } from 'hono';
import { z } from 'zod';
import { loopbackPort } from '../request-guard.ts';
import { SwitchError } from './error.ts';
import type { createAgentService } from './service.ts';

const agent = z.enum(['codex', 'claude', 'antigravity', 'opencode', 'hermes']);
const selection = z.object({ agent, model: z.string().min(1) });
const activation = selection.extend({ previewId: z.string().min(1) });
const restore = z.object({ agent: agent.or(z.literal('all')) });

export function agentRoutes(service: ReturnType<typeof createAgentService>) {
  const app = new Hono<{ Bindings: { incoming?: IncomingMessage } }>();
  app.onError((err, c) => {
    const error = err instanceof SwitchError ? err : new SwitchError('write_failed');
    const { code, message } = error;
    const status = code === 'forbidden' ? 403 : code === 'conflict' || code === 'preview_expired' ? 409
      : code === 'write_failed' ? 500 : code === 'link_failed' ? 502 : 400;
    return c.json({ error: { code, message } }, status);
  });
  app.use('*', async (c, next) => {
    const req = c.req.raw;
    const url = new URL(req.url);
    const origin = req.headers.get('origin');
    const host = req.headers.get('host');
    const site = req.headers.get('sec-fetch-site');
    const remote = c.env?.incoming?.socket?.remoteAddress;
    if (!loopbackPort(url.host) || (host && host.toLowerCase() !== url.host) ||
        (remote && !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)) ||
        (origin !== null && origin !== url.origin) || (site && site !== 'same-origin') ||
        (req.method === 'POST' && (!origin || !/^application\/json(?:;|$)/i.test(req.headers.get('content-type') ?? '')))) {
      throw new SwitchError('forbidden');
    }
    c.header('Cache-Control', 'no-store');
    await next();
  });

  app.get('/status', async c => c.json(await service.status()));
  app.get('/models', async c => {
    const id = agent.safeParse(c.req.query('agent'));
    if (!id.success) throw new SwitchError('invalid_request');
    return c.json(await service.models(id.data));
  });
  app.post('/restore', async c => {
    const body = restore.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new SwitchError('invalid_request');
    return c.json(await service.restore(body.data.agent));
  });
  if (!service.enabled) {
    app.on('POST', ['/preview', '/enable'], c =>
      c.json({ error: { code: 'disabled', message: 'Agent model switching is disabled.' } }, 404));
    return app;
  }
  app.post('/preview', async c => {
    const body = selection.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new SwitchError('invalid_request');
    return c.json(await service.preview(body.data.agent, body.data.model));
  });
  app.post('/enable', async c => {
    const body = activation.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new SwitchError('invalid_request');
    return c.json(await service.enable(body.data.agent, body.data.model, body.data.previewId));
  });
  return app;
}
