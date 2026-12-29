import { Hono, type MiddlewareHandler } from 'hono';
import { detectRequestCountry } from '../../../shared/runtime-country.ts';
import type { AuthEnv } from '../../auth/index.ts';
import { apiErrorResponse } from '../../entrypoints/api-error-response.ts';
import { CloudError } from '../../contracts/errors.ts';
import type { GameInteractionService } from '../../services/game-interaction-service.ts';
import type { GamePlayService } from '../../services/game-play-service.ts';
import type { GameSearchService } from '../../services/game-search-service.ts';
import { createGameExternalRoutes } from './external.ts';
import { createGameInteractionRoutes } from './interactions.ts';
import { createGamePlayRoutes, type GamePlayRoutesLogger } from './play.ts';
import { createGameSearchRoutes } from './search.ts';

import type { GameExportStorage } from '../../services/game-export-download.ts';
import { gameFileRoutes, gameRequestContext } from './publication.ts';
import type { CloudTrackingHandle } from '../../cloud-tracking.ts';
import type { GameWebPublishService } from '../../services/game-web-publish.ts';

import { createCommunityRoutes } from './community.ts';
import type { GameCommunityService } from '../../services/game-community.ts';

export interface GamesRouterDeps {
  readonly community?: GameCommunityService;
  readonly publication?: GameWebPublishService;
  readonly exportStorage?: GameExportStorage;
  readonly play: GamePlayService;
  readonly interactions?: GameInteractionService;
  readonly search?: GameSearchService;
  readonly requireAuth?: MiddlewareHandler<AuthEnv>;
  readonly optionalAuth?: MiddlewareHandler<AuthEnv>;
  readonly isIsolatedPreviewRequest?: (request: Request) => boolean;
  readonly fallbackToNextOnNotFound?: boolean;
  readonly trustProxyHops?: number;
  readonly checkGuestPlayRateLimit?: (clientKey: string) => Promise<boolean>;
  readonly cloudTracking?: CloudTrackingHandle;
  readonly logger?: GamePlayRoutesLogger;
}

const FAIL_CLOSED_AUTH: MiddlewareHandler<AuthEnv> = async () => {
  throw new CloudError('UNAUTHORIZED', 'Authentication required', {
    status: 401,
    applied: false,
  });
};

/**
 * Modular `/motion-api/games` & `/cloud-api/games` sub-router for self-contained cloud game routes:
 * - Interactions (`GET /interactions`, `POST /:id/reaction`, `POST /:id/favorite`, `POST /:id/play`)
 * - Play & isolated preview (`GET /:id/preview-url`, `GET /:id/play[/*]`, `GET /:id/load-status`, `POST /:id/load-reset`)
 *
 * Unhandled catalog/project routes (`GET /motion-api/games`, etc.) intentionally fall through
 * to downstream routes or cloud-bridge handlers so other team domains can plug in cleanly.
 */
export function createGamesRouter(deps: GamesRouterDeps): Hono<AuthEnv> {
  const router = new Hono<AuthEnv>();
  router.onError((error, c) => {
    const response = apiErrorResponse(error, c);
    if (response) return response;
    deps.logger?.error('Unhandled games router error', {
      error,
      method: c.req.method,
      path: c.req.path,
    });
    return c.json({ code: 'INTERNAL_ERROR', error: 'Internal server error' }, 500);
  });

  router.use('*', gameRequestContext);
  router.get('/runtime-config', c => {
    // Only expose the presentation choice, never the visitor's location.
    const country = detectRequestCountry(c.req.raw);
    c.header('Cache-Control', 'private, no-store');
    return c.json({ publishMarket: country === 'CN' ? 'cn' : 'global', previewOrigin: deps.play.hasIsolatedPreviewOrigin ? deps.play.previewOrigin : null });
  });
  router.route('/', createGameExternalRoutes());
  if (deps.community) router.route('/', createCommunityRoutes(deps.community, deps.requireAuth ?? FAIL_CLOSED_AUTH, deps.optionalAuth));
  if (deps.publication) router.route('/', gameFileRoutes(deps.publication, deps.requireAuth, deps));
  if (deps.search) {
    router.route(
      '/',
      createGameSearchRoutes({
        search: deps.search,
        optionalAuth: deps.optionalAuth,
        logger: deps.logger,
      }),
    );
  }

  if (deps.interactions) {
    router.route(
      '/',
      createGameInteractionRoutes({
        interactions: deps.interactions,
        requireAuth: deps.requireAuth ?? FAIL_CLOSED_AUTH,
        optionalAuth: deps.optionalAuth,
        trustProxyHops: deps.trustProxyHops,
        checkGuestPlayRateLimit: deps.checkGuestPlayRateLimit,
        logger: deps.logger,
      }),
    );
  }

  router.route(
    '/',
    createGamePlayRoutes({
      play: deps.play,
      requireAuth: deps.requireAuth,
      optionalAuth: deps.optionalAuth,
      isIsolatedPreviewRequest: deps.isIsolatedPreviewRequest,
      fallbackToNextOnNotFound: deps.fallbackToNextOnNotFound,
      logger: deps.logger,
    }),
  );

  return router;
}
