import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { CloudError, isCloudError } from '../contracts/errors.ts';
import type { Logger } from '../infra/logger.ts';
import type { PrismSocialCatalog } from '../services/prism-social-catalog.ts';
import {
  buildPublicJsonResponse,
  CATALOG_PUBLIC_VARY,
  normalizeBasePath,
  parseOptionalInt,
} from './catalog-http.ts';

export interface SocialTemplateRoutesDeps {
  socialCatalog?: PrismSocialCatalog;
  logger?: Logger;
  basePath?: string;
}

function handleError(c: Context, err: unknown, logger?: Logger): Response {
  if (isCloudError(err)) {
    return c.json(err.toJSON(), err.status as ContentfulStatusCode);
  }
  logger?.error('Unhandled error in social templates route', {
    error: err instanceof Error ? err.message : String(err),
  });
  return c.json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error', applied: false } }, 500);
}

/**
 * Public read-only routes for social-viral templates sourced from Prism `ops-skills`.
 * Returns only `SocialTemplateCard` public fields and never exposes controlled execution recipes.
 */
export function createSocialTemplateRoutes(deps: SocialTemplateRoutesDeps): Hono {
  const app = new Hono();
  const basePath = normalizeBasePath(deps.basePath);

  app.get(`${basePath}/social-templates`, async (c) => {
    try {
      const query = c.req.query('query') ?? c.req.query('q') ?? '';
      const offset = parseOptionalInt(c.req.query('offset'), 0, 'offset');
      const limit = parseOptionalInt(c.req.query('limit'), 24, 'limit');
      const locale = c.req.query('locale') ?? undefined;
      if (query.length > 200 || offset < 0 || limit < 1 || limit > 60) {
        throw new CloudError('INVALID_ARGUMENT', 'Invalid social template pagination parameters', {
          status: 400,
          applied: false,
        });
      }

      if (!deps.socialCatalog) {
        return buildPublicJsonResponse(
          {
            items: [],
            total: 0,
            catalogTotal: 0,
            catalogVersion: 'prism-social:disabled',
            catalogReady: true,
            offset,
            next: null,
          },
          c.req.header('if-none-match'),
        );
      }

      const page = await deps.socialCatalog.listTemplates({ query, offset, limit, locale });
      if (page.catalogReady === false) {
        return Response.json(page, {
          headers: { 'Cache-Control': 'no-store', Vary: CATALOG_PUBLIC_VARY },
        });
      }
      return buildPublicJsonResponse(page, c.req.header('if-none-match'));
    } catch (err) {
      return handleError(c, err, deps.logger);
    }
  });

  app.get(`${basePath}/social-templates/:id`, async (c) => {
    try {
      const id = c.req.param('id');
      const locale = c.req.query('locale') ?? undefined;
      if (!deps.socialCatalog) {
        throw new CloudError('NOT_FOUND', `Social template '${id}' not found`, {
          status: 404,
          applied: false,
        });
      }
      const { card, catalogVersion } = await deps.socialCatalog.getPublicTemplate(id, { locale });
      return buildPublicJsonResponse({ ...card, catalogVersion }, c.req.header('if-none-match'));
    } catch (err) {
      return handleError(c, err, deps.logger);
    }
  });

  return app;
}
