import type { Hono } from 'hono';
import { CloudError } from '../contracts/errors.ts';
import type { Logger } from '../infra/logger.ts';
import type { SocialCatalogMcpPort } from '../mcp/social-template-catalog.ts';
import { createSocialTemplateRoutes } from '../routes/social-templates.ts';
import { PrismSocialCatalog, type PrismEnvironment } from './prism-social-catalog.ts';

export type { PrismSocialCatalog };

export function mountSocialTemplateRoutes(
  app: { route(path: string, subApp: Hono): unknown },
  socialCatalog: PrismSocialCatalog | undefined,
  logger: Logger,
): void {
  const routes = createSocialTemplateRoutes({ socialCatalog, logger, basePath: '' });
  app.route('/api', routes);
  app.route('/motion-api', routes);
}

export function createApiSocialCatalog(options: {
  override?: PrismSocialCatalog;
  contentEnv?: PrismEnvironment;
  publicOrigin?: string;
  logger: Logger;
}): PrismSocialCatalog | undefined {
  const catalog = options.override ?? (options.contentEnv
    ? new PrismSocialCatalog(options.contentEnv, {
        publicOrigin: options.publicOrigin,
        onRefreshError: error => options.logger.warn('Prism social catalog refresh failed', { error }),
      })
    : undefined);
  catalog?.startBackgroundWarmup();
  return catalog;
}

export function createSocialMcpCatalogPorts(socialCatalog?: PrismSocialCatalog): SocialCatalogMcpPort {
  return {
    async listSocialTemplates(_auth, args) {
      if (!socialCatalog) {
        return {
          items: [],
          total: 0,
          catalogTotal: 0,
          catalogVersion: 'disabled',
          catalogReady: true,
          offset: args.offset ?? 0,
          next: null,
          source: 'prism',
        };
      }
      await socialCatalog.getSnapshot({ requirePublication: true }).catch(() => {
        // fail-open: fall back to listTemplates() which surfaces catalogReady: false while warming or degraded.
      });
      return (await socialCatalog.listTemplates(args)) as unknown as Record<string, unknown>;
    },

    async getSocialTemplate(_auth, args) {
      if (!socialCatalog) {
        throw new CloudError('NOT_FOUND', `Social template '${args.templateId}' not found`, {
          status: 404,
          applied: false,
        });
      }
      const record = await socialCatalog.requireRecipeTemplate(args.templateId, {
        locale: args.locale,
      });
      return args.includeRecipe
        ? { ...record.card, catalogVersion: record.catalogVersion, agentSpec: record.agentSpec }
        : { ...record.card, catalogVersion: record.catalogVersion };
    },
  };
}
