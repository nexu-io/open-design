import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { AuthEnv } from '../../auth/index.ts';
import { CloudError } from '../../contracts/errors.ts';
import { pageQuery } from '../../services/game-community-page.ts';
import type { GameCommunityService } from '../../services/game-community.ts';

async function readBody(c: Context<AuthEnv>): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new CloudError('INVALID_ARGUMENT', 'Expected a JSON object', { status: 400, applied: false });
  }
  return body as Record<string, unknown>;
}

export function createCommunityRoutes(
  service: GameCommunityService,
  requireAuth: MiddlewareHandler<AuthEnv>,
  optionalAuth: MiddlewareHandler<AuthEnv> = async (_c, next) => next(),
) {
  const app = new Hono<AuthEnv>();
  const limit = bodyLimit({ maxSize: 4096 });
  app.use('/community-*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    await next();
  });
  app.get('/community-feed', optionalAuth, async c => c.json(await service.snapshot(c.get('auth')?.userId ?? null, pageQuery(new URL(c.req.url).searchParams))));
  app.get('/community-follows', optionalAuth, async c => c.json(await service.follows(c.get('auth')?.userId ?? null)));
  app.put('/community-follows', requireAuth, limit, async c => c.json(await service.setFollows(c.get('auth').userId, await readBody(c))));
  for (const action of ['like', 'reactions'] as const) {
    app.put(`/community-feed/:itemId/${action}`, requireAuth, limit, async c => {
      return c.json(await service.setMark(c.get('auth').userId, c.req.param('itemId'), action, await readBody(c)));
    });
  }
  return app;
}
