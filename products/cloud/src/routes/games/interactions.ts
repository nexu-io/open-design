import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AuthEnv } from '../../auth/index.ts';
import type { AuthContext } from '../../contracts/auth.ts';
import { CloudError, isCloudError } from '../../contracts/errors.ts';
import { resolveTrustedClientIp } from '../../infra/request-rate-limit.ts';
import type { GameInteractionService } from '../../services/game-interaction-service.ts';
import type { GamePlayRoutesLogger } from './play.ts';

const MAX_INTERACTION_BODY_BYTES = 8 * 1024;

export interface GameInteractionRoutesDeps {
  readonly interactions: GameInteractionService;
  readonly requireAuth: MiddlewareHandler<AuthEnv>;
  readonly optionalAuth?: MiddlewareHandler<AuthEnv>;
  readonly trustProxyHops?: number;
  readonly checkGuestPlayRateLimit?: (clientKey: string) => Promise<boolean>;
  readonly logger?: GamePlayRoutesLogger;
}

const enforceInteractionBodyLimit = bodyLimit({
  maxSize: MAX_INTERACTION_BODY_BYTES,
  onError: (c) =>
    c.json(
      {
        code: 'INVALID_ARGUMENT',
        error: 'Request body exceeds interaction payload limit',
        applied: false,
      },
      413,
    ),
});

async function readOptionalJsonBody(c: Context<AuthEnv>): Promise<Record<string, unknown>> {
  const contentType = c.req.header('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return {};
  }
  const raw = await c.req.text();
  if (Buffer.byteLength(raw, 'utf8') > MAX_INTERACTION_BODY_BYTES) {
    throw new CloudError('INVALID_ARGUMENT', 'Request body exceeds interaction payload limit', {
      status: 413,
      applied: false,
    });
  }
  if (!raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new CloudError('INVALID_ARGUMENT', 'Request body must be a JSON object', {
        status: 400,
        applied: false,
      });
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof CloudError) throw error;
    throw new CloudError('INVALID_ARGUMENT', 'Malformed JSON request body', {
      status: 400,
      applied: false,
    });
  }
}

function getOptionalAuth(c: Context<AuthEnv>): AuthContext | null {
  return (c.get('auth') as AuthContext | undefined) ?? null;
}

function derivePlayActorKey(
  c: Context<AuthEnv>,
  auth: AuthContext | null,
  trustProxyHops: number,
): string {
  if (auth) return `user:${auth.userId}`;
  // Same trusted-proxy resolution as tracking ingestion: right-to-left `X-Forwarded-For` hops
  // with an `X-Real-IP` fallback, so a proxy that only sets `X-Real-IP` still yields one bucket
  // per guest instead of putting everybody behind it into a single shared bucket.
  const ip = resolveTrustedClientIp(c.req.raw.headers, { trustProxyHops, fallback: 'direct' });
  const ua = (c.req.header('user-agent') ?? '').slice(0, 64);
  return `guest:${ip}:${ua}`;
}

/**
 * Account-scoped game interaction routes mounted under `/motion-api/games` and `/cloud-api/games`.
 * - `GET  /interactions?ids=a,b,c`
 * - `POST /:id/reaction`  (requires auth)
 * - `POST /:id/favorite`  (requires auth)
 * - `POST /:id/play`      (optional auth; short dedup window + guest rate limit)
 */
export function createGameInteractionRoutes(deps: GameInteractionRoutesDeps): Hono<AuthEnv> {
  const router = new Hono<AuthEnv>();
  const trustProxyHops = deps.trustProxyHops ?? 0;

  router.onError((error, c) => {
    if (isCloudError(error)) {
      return c.json(error.toJSON(), error.status as ContentfulStatusCode);
    }
    deps.logger?.error('Unhandled game interaction route error', {
      error,
      method: c.req.method,
      path: c.req.path,
    });
    return c.json({ code: 'INTERNAL_ERROR', error: 'Internal server error' }, 500);
  });

  const maybeAuth: MiddlewareHandler<AuthEnv> =
    deps.optionalAuth ?? (async (_c, next) => next());

  router.get('/interactions', maybeAuth, async (c) => {
    const auth = getOptionalAuth(c);
    const rawIds = c.req.query('ids') ?? '';
    const ids = rawIds
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    const result = await deps.interactions.batchGet(auth, ids);
    c.header('Cache-Control', 'no-store');
    return c.json(result, 200);
  });

  router.post('/:id/reaction', enforceInteractionBodyLimit, deps.requireAuth, async (c) => {
    const auth = getOptionalAuth(c);
    if (!auth) {
      throw new CloudError('UNAUTHORIZED', 'Authentication required', {
        status: 401,
        applied: false,
      });
    }
    const id = c.req.param('id') ?? '';
    const body = await readOptionalJsonBody(c);
    const result = await deps.interactions.setReaction(auth, id, body.value, body.source);
    c.header('Cache-Control', 'no-store');
    return c.json(result, 200);
  });

  router.post('/:id/favorite', enforceInteractionBodyLimit, deps.requireAuth, async (c) => {
    const auth = getOptionalAuth(c);
    if (!auth) {
      throw new CloudError('UNAUTHORIZED', 'Authentication required', {
        status: 401,
        applied: false,
      });
    }
    const id = c.req.param('id') ?? '';
    const body = await readOptionalJsonBody(c);
    const result = await deps.interactions.setFavorite(auth, id, body.favorite, body.source);
    c.header('Cache-Control', 'no-store');
    return c.json(result, 200);
  });

  router.post('/:id/play', enforceInteractionBodyLimit, maybeAuth, async (c) => {
    const auth = getOptionalAuth(c);
    const actorKey = derivePlayActorKey(c, auth, trustProxyHops);
    if (!auth && deps.checkGuestPlayRateLimit) {
      const allowed = await deps.checkGuestPlayRateLimit(actorKey);
      if (!allowed) {
        throw new CloudError('RATE_LIMITED', 'Too many play requests; please try again shortly.', {
          status: 429,
          applied: false,
        });
      }
    }
    const id = c.req.param('id') ?? '';
    const body = await readOptionalJsonBody(c);
    const result = await deps.interactions.recordPlay({
      auth,
      actorKey,
      gameId: id,
      source: body.source,
    });
    c.header('Cache-Control', 'no-store');
    return c.json(result, 200);
  });

  return router;
}
