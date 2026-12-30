import type { CloudShutdownRegistry } from '../shutdown.ts';
import { publicSite } from '../public-site.ts';
import { production } from './adapt/production.ts';
import { directorAvailable } from './adapt/worker.ts';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono, type MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type * as oidc from 'openid-client';
import type { Pool } from 'pg';
import { OPENTV_INTERNAL_PREFIX, OPENTV_PREVIEW_PREFIX } from '../../../../../packages/opentv-contracts/index.ts';
import { standaloneApiPrefix } from '../../../../../packages/opentv-shared/api-prefix.ts';
import { cloudPrefix } from '../../../../../packages/opentv-shared/cloud-contracts.ts';
import { cloudFeatures } from '../../../../../packages/opentv-shared/cloud-features.ts';
import { getLocalizedInteractiveTemplates } from '../../../../../packages/opentv-shared/interactive-templates.ts';
import { guardApiRequests } from '../../request-guard.ts';
import { Denied } from '../pilot/access.ts';
import type { Amr } from '../auth/amr.ts';
import { createOpengameSessionResolver, type IdentityResolver } from '../auth/identityResolver.ts';
import {
  coalesceIdentityResolver,
  resolveSessionCacheTtlMs,
  resolveSessionTimeoutMs,
  wrapCachedCatalogMedia,
} from '../auth/sessionCoalesce.ts';
import { registerOidc } from '../auth/oidc.ts';
import { requireWorkspace, type CloudEnv } from '../auth/session.ts';
import { mapStatusToFailureCode, metrics, type CloudMonitor, type OpenTvMcpCallerSource } from '../metrics.ts';
import { pilot } from '../pilot/index.ts';
import { media, normalizeCloudMediaModel } from '../pilot/media.ts';
import { findCatalogModel } from '../pilot/model-capabilities.ts';
import { createCachedCatalogLoader } from '../pilot/catalog-guard.ts';
import type { Storage } from '../storage/index.ts';
import { publishJobSnapshots, transport, type Transport } from '../workers/gen/queue.ts';
import { projects } from './projects/index.ts';
import { publicTemplates } from './projects/templates.ts';
import { createOpenTvPresenceStore } from '../collab/presence.ts';
import { assets } from './assets/index.ts';
import { classifyCloudRouteError, handleCloudRouteError } from './error-handler.ts';
import { generation } from './generation/index.ts';
import { materials } from './materials/index.ts';
import { modelEstimateRoutes } from './models-estimate.ts';
import { adapt } from './adapt/index.ts';
import { interactive, preview, projectInteractive } from './interactive/index.ts';
import { internalSuperAgentRoutes } from './internal.ts';
import { mcp } from './mcp/index.ts';
import { quotes as quoteStatus } from './pilot/index.ts';
import { promptRoutes } from './prompt/index.ts';
import { sculta } from './sculta/index.ts';
import { customTemplates } from './templates/index.ts';

// Cookies are scoped to hostnames, independent of the port.
const hostname = (url: URL) => url.hostname.replace(/\.$/, '');
const assetsRoot = fileURLToPath(new URL('../../../assets', import.meta.url));
const staticMime: Record<string, string> = {
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm',
};

export function resolveSessionResolveToken(env: NodeJS.ProcessEnv): string | undefined {
  return env.OPENGAME_SESSION_RESOLVE_TOKEN?.trim() || env.APP_SESSION_RESOLVE_TOKEN?.trim() || undefined;
}

export function cloudApp(
  db: Pool,
  amr: Amr,
  storage: Storage,
  env: NodeJS.ProcessEnv,
  oidcOptions?: oidc.DiscoveryRequestOptions,
  redisProbe?: { ping(): Promise<string> },
  monitor?: CloudMonitor,
  upstreamFetch?: typeof fetch,
  shutdownSignal?: AbortSignal,
  registry?: CloudShutdownRegistry,
) {
  const app = new Hono<CloudEnv>();
  const activeMonitor =
    monitor ?? metrics(env, { role: 'api', listen: false, collectDefaultMetrics: false });
  const tracedFetch = activeMonitor.createFetch({
    spanNamePrefix: 'opentv-upstream',
    ...(upstreamFetch ? { fetchImpl: upstreamFetch } : {}),
  });
  const publicUrl = new URL(env.APP_PUBLIC_ORIGIN!);
  const site = publicSite(env);
  const previewUrl = new URL(env.INTERACTIVE_PREVIEW_PUBLIC_ORIGIN!);
  const previewHost = hostname(previewUrl);
  if (hostname(publicUrl) === previewHost || previewUrl.protocol !== 'https:') {
    throw new Error('Separate preview origin required');
  }

  const resolvers: IdentityResolver[] = [];
  const opengameInternalBaseUrl = env.OPENGAME_INTERNAL_BASE_URL?.trim();
  const sessionResolveToken = resolveSessionResolveToken(env);
  if (Boolean(opengameInternalBaseUrl) !== Boolean(sessionResolveToken)) {
    throw new Error('OPENGAME_INTERNAL_BASE_URL and OPENGAME_SESSION_RESOLVE_TOKEN must be configured together');
  }
  if (opengameInternalBaseUrl && sessionResolveToken) {
    resolvers.push(
      coalesceIdentityResolver(
        createOpengameSessionResolver({
          baseUrl: opengameInternalBaseUrl,
          serviceToken: sessionResolveToken,
          allowedOrigins: site.allowedOrigins,
          sessionSecretKey: env.SESSION_SECRET,
          amr,
          fetchImpl: tracedFetch,
          timeoutMs: resolveSessionTimeoutMs(env),
        }),
        {
          cacheTtlMs: resolveSessionCacheTtlMs(env),
          secretKey: env.SESSION_SECRET,
        },
      ),
    );
  }

  app.use('*', activeMonitor.honoMiddleware());
  const silentErrorLogger = { warn() {}, error() {} };
  app.onError((error, c) => {
    const classified = classifyCloudRouteError(error);
    const failureCode = mapStatusToFailureCode(classified.status, classified.body.code);
    c.set('failureCode', failureCode);
    if (classified.status >= 500) {
      const rootError = error instanceof HTTPException && error.cause !== undefined ? error.cause : error;
      activeMonitor.captureError(rootError, {
        area: 'cloud_api',
        method: c.req.method,
        route: c.req.path,
        callerSource: c.get('callerSource'),
        failureCode,
      });
    }
    return handleCloudRouteError(error, c, silentErrorLogger);
  });
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    const host = c.req.header('host');
    if (!host || !/^(?:[\w.-]+|\[[\da-f:.]+\])(?::\d+)?$/i.test(host)) return c.body(null, 400);
    const incoming = URL.parse('https://' + host);
    if (!incoming) return c.body(null, 400);
    if (hostname(incoming) === previewHost) {
      if (incoming.port !== previewUrl.port) return c.notFound();
      if (!c.req.path.startsWith(`${OPENTV_PREVIEW_PREFIX}/`)) {
        c.header('Set-Cookie', undefined);
        return c.json({ code: 'PREVIEW_ORIGIN_ISOLATED', error: 'Preview origin only serves published releases' }, 403);
      }
      return preview(c, db);
    }
    await next();
  });

  // Handshake-aligned probes (`/api/health/live`, `/api/health/ready`) + legacy `/api/opentv/health/*`.
  const liveHandler = (c: { text: (s: string) => Response }) => c.text('ok');
  const readyHandler = async (c: { text: (s: string) => Response; json: (body: unknown, status: 503) => Response }) => {
    if (shutdownSignal?.aborted) {
      return c.json({ error: 'Shutting down' }, 503);
    }
    try {
      await db.query('SELECT 1 FROM tv_auth_sessions LIMIT 0');
      if ((env.REDIS_URL || redisProbe) && await redisProbe?.ping() !== 'PONG') {
        throw new Error('Redis not ready');
      }
      return c.text('ok');
    } catch (error) {
      throw new HTTPException(503, {
        res: c.json({ error: 'Service unavailable' }, 503),
        cause: error,
      });
    }
  };
  app.get('/api/health/live', liveHandler);
  app.get('/api/health/ready', readyHandler);
  app.get('/api/health', readyHandler);

  const accountMcp = (
    callerSource: OpenTvMcpCallerSource,
    shouldAccount: (c: { req: { method: string; path: string } }) => boolean,
  ): MiddlewareHandler<CloudEnv> => async (c, next) => {
    if (!shouldAccount(c)) {
      await next();
      return;
    }
    c.set('callerSource', callerSource);
    c.set('mcpAccounted', true);
    try {
      await next();
    } finally {
      const override = c.get('mcpOutcome');
      const status = c.res?.status ?? 500;
      const explicitFailure = c.get('failureCode');
      const outcome = override?.outcome ?? (status < 400 ? 'ok' : 'error');
      const failureCode = override?.failureCode ??
        (outcome === 'ok'
          ? 'none'
          : explicitFailure && explicitFailure !== 'none'
            ? explicitFailure
            : mapStatusToFailureCode(status));
      activeMonitor.recordMcpRequest({ callerSource, outcome, failureCode });
    }
  };

  const hasAdaptDirector = directorAvailable(env);
  const recovery = { env, publish: async ({ workspaceId, jobId }: { workspaceId: string; jobId: string }) => {
    const bus = getGenBus();
    if (bus) await publishJobSnapshots(db, bus.client, workspaceId, [jobId]);
  } };
  const adaptRoutes = adapt(db, undefined, production(db, amr, env, undefined, registry), hasAdaptDirector,
    'uploads', recovery.publish, registry, { env });

  // Contract ②: Internal SuperAgent -> opentv-api routes (isolated from browser CSRF/session middleware).
  if (env.OPENTV_SUPERAGENT_SERVICE_TOKEN) {
    const pricing = env.AMR_API_INTERNAL_URL && env.AMR_INTERNAL_TOKEN
      ? wrapCachedCatalogMedia(media(env, tracedFetch, activeMonitor, 'internal_pilot'))
      : undefined;
    const cachedCatalogLoader = pricing
      ? createCachedCatalogLoader((actor) =>
          pricing.catalog({
            workspaceId: actor.workspaceId,
            memberId: actor.memberId,
            role: actor.role,
            appUserId: actor.appUserId ?? '',
            writable: true,
          }),
        )
      : undefined;
    app.use(
      `${OPENTV_INTERNAL_PREFIX}/*`,
      accountMcp('internal_pilot', (c) => c.req.path !== `${OPENTV_INTERNAL_PREFIX}/health`),
    );
    app.route(
      OPENTV_INTERNAL_PREFIX,
      internalSuperAgentRoutes(db, env.OPENTV_SUPERAGENT_SERVICE_TOKEN, {
        registry,
        quoteSecret: env.SESSION_SECRET,
        adaptation: {
          routes: adaptRoutes, recovery, directorAvailable: hasAdaptDirector,
          membership: (auth, workspace) => amr.membership(auth, workspace),
        },
        storage,
        ...(pricing
          ? {
              media: pricing,
              estimateNodeCredits: async (node, actor) => {
                const liveCatalog = cachedCatalogLoader
                  ? await cachedCatalogLoader(actor).catch(() => undefined)
                  : undefined;
                const rawModel = typeof node.data?.model === 'string' ? node.data.model : '';
                const mod = node.type === 'image' || node.type === 'video' || node.type === 'audio' ? node.type : undefined;
                const catalogEntry = rawModel && liveCatalog?.length
                  ? findCatalogModel(liveCatalog, normalizeCloudMediaModel(rawModel), mod)
                  : undefined;
                return pricing.estimate(
                  {
                    workspaceId: actor.workspaceId,
                    memberId: actor.memberId,
                    role: actor.role,
                    appUserId: actor.appUserId ?? '',
                    writable: true,
                  },
                  {
                    ...node.data,
                    ...(node.type ? { nodeType: node.type } : {}),
                  },
                  catalogEntry,
                );
              },
              listCloudModels: cachedCatalogLoader,
            }
          : {}),
      }),
    );
  }

  app.use(`${cloudPrefix}/mcp`, accountMcp('external_mcp', (c) => c.req.method === 'POST'));
  app.use(`${cloudPrefix}/pilot/sessions/:session/turns`, accountMcp('internal_pilot', (c) => c.req.method === 'POST'));
  app.use(standaloneApiPrefix + '/*', guardApiRequests(true, site.allowedOrigins));
  app.use(cloudPrefix + '/*', site.project);
  app.get(cloudPrefix + '/health/live', liveHandler);
  app.get(cloudPrefix + '/health/ready', readyHandler);
  app.get(cloudPrefix + '/health', readyHandler);
  const standaloneOidcConfigured = Boolean(env.OIDC_ISSUER || env.OIDC_CLIENT_ID || env.OIDC_CALLBACK_URL);
  if (standaloneOidcConfigured || resolvers.length === 0) {
    registerOidc(app, db, amr, env, publicUrl.origin, oidcOptions);
  }
  app.get(cloudPrefix + '/:dir{stills|covers}/:file', async c => {
    const dir = c.req.param('dir');
    const file = c.req.param('file');
    if (!dir || !file || !/^[a-zA-Z0-9._-]+$/.test(file) || file.includes('..')) return c.notFound();
    const mime = staticMime[extname(file).toLowerCase()];
    if (!mime) return c.notFound();
    try {
      const bytes = await readFile(join(assetsRoot, dir, file));
      c.header('Cache-Control', 'public, max-age=86400');
      c.header('Content-Type', mime);
      return c.body(new Uint8Array(bytes), 200);
    } catch {
      return c.notFound();
    }
  });
  app.get(cloudPrefix + '/public/features', c => {
    c.header('Cache-Control', 'public, max-age=60');
    return c.json(cloudFeatures);
  });
  app.get(cloudPrefix + '/interactive/templates', c => {
    c.header('Cache-Control', 'public, max-age=60');
    return c.json({ templates: getLocalizedInteractiveTemplates(c.req.query('locale')) });
  });
  app.route(cloudPrefix + '/public/templates', publicTemplates(db, tracedFetch));
  app.use(cloudPrefix + '/*', requireWorkspace(db, amr, resolvers));
  app.get(cloudPrefix + '/features', c => c.json(cloudFeatures));
  app.get(cloudPrefix + '/pilot/status', c =>
    c.json({ ok: true, workspaceId: c.get('actor').workspaceId, issuer: 'opentv' }));

  const cloudMedia = env.AMR_API_INTERNAL_URL && env.AMR_INTERNAL_TOKEN
    ? wrapCachedCatalogMedia(media(env, tracedFetch, activeMonitor, 'web'))
    : undefined;
  let sharedGenBus: Transport | undefined;
  const getGenBus = (): Transport | null => {
    if (sharedGenBus) return sharedGenBus;
    if (!env.REDIS_URL) return null;
    try {
      sharedGenBus = transport(env, 'bull', () => activeMonitor.exportContext());
      const opened = sharedGenBus;
      registry?.register('resources', () => opened.close());
      return sharedGenBus;
    } catch {
      return null;
    }
  };

  app.get(cloudPrefix + '/models', async c => {
    const actor = c.get('actor');
    if (!cloudMedia) return c.json({ models: [], warnings: [] });
    try {
      const models = await cloudMedia.catalog(actor);
      const modality = c.req.query('modality')?.trim().toLowerCase();
      const q = c.req.query('q')?.trim().toLowerCase();
      const filtered = models.filter(m => {
        if (modality && m.modality !== modality) return false;
        if (q && !`${m.id} ${m.name} ${m.description}`.toLowerCase().includes(q)) return false;
        return true;
      });
      return c.json({ models: filtered, warnings: [] });
    } catch (error) {
      // Denied.message may contain an upstream code. Only emit known catalog codes.
      const denied = error instanceof Denied;
      const code = denied && ['MEDIA_UNAVAILABLE', 'MEDIA_UPSTREAM_INVALID', 'INVALID_AMR'].includes(error.message)
        ? error.message : 'MEDIA_CATALOG_FAILED';
      console.warn('media_catalog_failed', {
        name: denied ? 'Denied' : error instanceof Error ? 'Error' : 'Unknown',
        status: denied ? error.status : undefined, code, message: 'AMR model catalog temporarily unavailable',
      });
      return c.json({ models: [], warnings: [{ providerId: 'opendesign-account', code: 'media_catalog_failed', message: 'AMR model catalog temporarily unavailable' }] });
    }
  });
  app.route(cloudPrefix + '/models', modelEstimateRoutes(cloudMedia));

  app.get(cloudPrefix + '/account/status', c => {
    const actor = c.get('actor');
    return c.json({
      authenticated: true,
      signedIn: true,
      workspaceId: actor.workspaceId,
      accountScope: actor.workspaceId,
      workspaceType: actor.workspaceType ?? 'personal',
      workspaceRole: actor.role,
      writable: actor.writable,
      effectiveWriteAccess: actor.writable ? 'writable' : 'read_only',
      userId: actor.memberId,
      ...(actor.displayName ? { displayName: actor.displayName } : {}),
      ...(actor.avatarUrl ? { avatarUrl: actor.avatarUrl } : {}),
    });
  });

  const presence = createOpenTvPresenceStore(env);
  registry?.register('resources', () => presence.close());
  app.route(cloudPrefix + '/projects/:project/interactive', projectInteractive(db, previewUrl.origin, cloudMedia, registry));
  app.route(cloudPrefix + '/projects', projects(db, tracedFetch, cloudMedia, { storage, env, amr, presence, registry }));
  app.route(cloudPrefix + '/assets', assets(db, storage, { env }));
  app.route(cloudPrefix + '/generation', generation(db, undefined, { media: cloudMedia, shutdownSignal, registry, recovery }));
  app.route(cloudPrefix + '/materials', materials(db));
  app.route(cloudPrefix + '/adapt', adaptRoutes);
  app.route(cloudPrefix + '/remake', adaptRoutes);
  app.route(cloudPrefix + '/3d/sculta', sculta(db));
  app.route(cloudPrefix + '/templates', customTemplates(db));
  app.route(cloudPrefix + '/prompt', promptRoutes(amr, env));
  app.route(cloudPrefix + '/quotes', quoteStatus(db));
  app.route(cloudPrefix + '/interactive', interactive(db, previewUrl.origin, cloudMedia, registry));
  app.route(cloudPrefix, mcp(db, env, activeMonitor, tracedFetch));
  app.route(cloudPrefix, pilot(db, amr, env, getGenBus, activeMonitor, tracedFetch, cloudMedia));
  return app;
}
