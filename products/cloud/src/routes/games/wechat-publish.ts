import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { PublishError } from '../../../shared/wechat-publish.ts';
import { getAuthContext, type AuthEnv } from '../../auth/middleware.ts';
import { CloudError } from '../../contracts/errors.ts';
import type { WechatCloudPublishService } from '../../services/wechat-cloud-publish.ts';
import { gameRequestContext } from './publication.ts';

async function body(c: Context<AuthEnv>) {
  let value;
  try { value = JSON.parse(await c.req.text() || '{}'); } catch { /* Never echo credential input. */ }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PublishError(400, 'INVALID_REQUEST', 'Expected a JSON object.');
  const { workspaceId, ...fields } = value;
  if (workspaceId !== undefined && workspaceId !== getAuthContext(c).workspaceId) throw new PublishError(403, 'FORBIDDEN', 'Workspace does not match the signed-in user.');
  return fields;
}

export function wechatPublishRoutes(service: WechatCloudPublishService | undefined, auth: MiddlewareHandler<AuthEnv>) {
  const router = new Hono<AuthEnv>();
  router.use('*', auth, gameRequestContext, async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (!service) throw new PublishError(503, 'SERVICE_UNAVAILABLE', 'Game storage is unavailable.');
    await next();
  }, bodyLimit({ maxSize: 16 * 1024, onError: c => c.json({ error: { code: 'INVALID_REQUEST', message: 'Request exceeds 16 KiB.' } }, 413) }));
  router.onError((e, c) => {
    const error = e instanceof PublishError || e instanceof CloudError ? e : new PublishError(500, 'WECHAT_PUBLISH_ERROR', 'WeChat publishing could not complete the request.');
    return c.json({ error: { code: error.code, message: error.message } }, error.status as ContentfulStatusCode);
  });
  router.get('/credentials', async c => c.json(await service!.credentials(getAuthContext(c))));
  router.put('/credentials', async c => c.json(await service!.saveKey(getAuthContext(c), await body(c))));
  router.get('/credentials/:appid', async c => c.json(await service!.credentialInfo(getAuthContext(c), c.req.param('appid'))));
  router.delete('/credentials/:appid', async c => c.json(await service!.removeKey(getAuthContext(c), c.req.param('appid'))));
  router.get('/state/:id', async c => c.json(await service!.action(getAuthContext(c), { id: c.req.param('id'), action: 'status' })));
  router.get('/preview-image/:id', async c => c.body(new Uint8Array(await service!.previewImage(getAuthContext(c), c.req.param('id'))),
    200, { 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff' }));
  router.post('/ip-check', async c => c.json(await service!.probeIp(getAuthContext(c), (await body(c)).appid)));
  for (const kind of ['preview', 'upload'] as const) {
    router.post('/' + kind, async c => c.json(await service!.legacyPublish(getAuthContext(c), kind, await body(c))));
  }
  const actions = { appid: 'set_appid', confirm: 'confirm', 'confirm-upload': 'confirm_upload',
    'ip-check': 'ip_check', preview: 'preview', upload: 'upload' } as const;
  for (const [suffix, action] of Object.entries(actions)) {
    router.post('/state/:id/' + suffix, async c => c.json(await service!.action(getAuthContext(c),
      { ...await body(c), id: c.req.param('id'), action })));
  }
  return router;
}
