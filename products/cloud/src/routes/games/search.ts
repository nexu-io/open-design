import { Hono, type MiddlewareHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AuthEnv } from '../../auth/index.ts';
import type { AuthContext } from '../../contracts/auth.ts';
import { CloudError, isCloudError } from '../../contracts/errors.ts';
import type { GameSearchService } from '../../services/game-search-service.ts';
import type { GamePlayRoutesLogger } from './play.ts';

export interface GameSearchRoutesDeps {
  readonly search: GameSearchService;
  readonly optionalAuth?: MiddlewareHandler<AuthEnv>;
  readonly logger?: GamePlayRoutesLogger;
}

function parseLimitParam(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (!/^\d+$/.test(raw)) {
    throw new CloudError('INVALID_ARGUMENT', `Invalid game search limit '${raw}'`, {
      status: 400,
      applied: false,
    });
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new CloudError('INVALID_ARGUMENT', `Invalid game search limit '${raw}'`, {
      status: 400,
      applied: false,
    });
  }
  return parsed;
}

/**
 * Cloud game search routes mounted under `/motion-api/games` and `/cloud-api/games`:
 * - `GET /search?q=&scope=all|templates|projects&limit=12`
 */
export function createGameSearchRoutes(deps: GameSearchRoutesDeps): Hono<AuthEnv> {
  const router = new Hono<AuthEnv>();

  router.onError((error, c) => {
    if (isCloudError(error)) {
      return c.json(error.toJSON(), error.status as ContentfulStatusCode);
    }
    deps.logger?.error('Unhandled game search route error', {
      error,
      method: c.req.method,
      path: c.req.path,
    });
    return c.json({ code: 'INTERNAL_ERROR', error: 'Internal server error' }, 500);
  });

  const maybeAuth: MiddlewareHandler<AuthEnv> =
    deps.optionalAuth ?? (async (_c, next) => next());

  router.get('/search', maybeAuth, async (c) => {
    const auth = (c.get('auth') as AuthContext | undefined) ?? null;
    const query = c.req.query('q') ?? '';
    const scope = c.req.query('scope');
    const limit = parseLimitParam(c.req.query('limit'));
    const result = await deps.search.search({ auth, query, scope, limit });
    c.header('Cache-Control', 'private, no-store');
    return c.json(result, 200);
  });

  return router;
}
