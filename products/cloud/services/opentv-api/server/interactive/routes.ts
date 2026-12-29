import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { hostedApiPrefix, standaloneApiPrefix } from '../../../../packages/opentv-shared/api-prefix.ts';
import { NodeValidationError } from '../../../../packages/opentv-shared/node-validation.ts';
import { sanitizeProviderErrorMessage } from '../../../../packages/opentv-shared/provider-errors.ts';
import type { ProjectStore } from '../projects/store.ts';
import type { TemplateStore } from '../projects/templates.ts';
import { MissingProviderCredentialsError } from '../providers/errors.ts';
import { exportInteractiveStory } from './exporter.ts';
import type { AccountStatus } from '../../../../packages/opentv-shared/types.ts';
import type { GetAccountStatusOptions } from '../providers/opendesign.ts';
import type { InteractiveMediaProviders } from './production.ts';
import {
  batchGenerateSchema, canvasLinkSchema, canvasSyncSchema, createSchema, exportSchema, generateNodeSchema,
  importManifestSchema, importSchema, InteractiveStoryService, mediaSchema,
  projectIdSchema, renderVideosSchema, simulationSchema, storyIdSchema, storySchema, validationSchema,
} from './service.ts';
import type { InteractiveShareAccountClient } from './share-account.ts';
import { InteractiveShareService } from './share.ts';

const params = z.object({ projectId: projectIdSchema, storyId: storyIdSchema });
const node = z.strictObject({ nodeId: z.string().min(1) });
const swap = node.extend({ media: mediaSchema });
const saved = z.union([z.strictObject({ story: storySchema }).transform(input => input.story), storySchema]);
const sharePublishSchema = z.strictObject({
  mode: z.enum(['publish', 'resume', 'new_link']).optional(),
  allowPlaceholders: z.boolean().optional(),
  title: z.string().trim().min(1).max(120).optional(),
});

async function body(context: Context) {
  if (!context.req.raw.body) return {};
  if (context.req.header('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new SyntaxError('Expected application/json.');
  }
  return context.req.json();
}

function rewriteHostedUrls<T>(value: T, context: Context): T {
  const prefix = context.req.path.startsWith(`${hostedApiPrefix}/`) ? hostedApiPrefix : standaloneApiPrefix;
  if (prefix === standaloneApiPrefix) return value;
  const rewrite = (raw?: string) =>
    raw && raw.startsWith(`${standaloneApiPrefix}/`) ? `${prefix}${raw.slice(standaloneApiPrefix.length)}` : raw;
  const walk = (item: unknown): unknown => {
    if (!item || typeof item !== 'object') return item;
    if (Array.isArray(item)) return item.map(walk);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(item)) {
      if ((k === 'url' || k === 'posterUrl' || k === 'audioUrl' || k === 'coverUrl' || k === 'referenceUrl' || k === 'previewVideoUrl') && typeof v === 'string') {
        out[k] = rewrite(v);
      } else {
        out[k] = walk(v);
      }
    }
    return out;
  };
  return walk(value) as T;
}

export type InteractiveRouteProviders = InteractiveMediaProviders & {
  getAccountStatus?: (refresh?: boolean) => Promise<AccountStatus>;
  getOpenDesignScopeOptions?: () => Promise<GetAccountStatusOptions>;
};

export type RegisterInteractiveRoutesOptions = {
  store: ProjectStore;
  providers?: InteractiveRouteProviders;
  templateStore?: TemplateStore;
  service?: InteractiveStoryService;
  shareAccount?: InteractiveShareAccountClient;
  env?: NodeJS.ProcessEnv;
  optimizeShareMedia?: boolean;
  canAccessProject?: (c: Context, projectId: string) => boolean;
};

export function registerInteractiveRoutes(app: Hono, opts: RegisterInteractiveRoutesOptions): InteractiveStoryService {
  const service = opts.service ?? new InteractiveStoryService(opts.store, opts.providers, opts.templateStore);
  const shareService = new InteractiveShareService(opts.store, service, {
    account: opts.shareAccount,
    accountOptions: {
      ...(opts.providers?.getAccountStatus ? { getAccountStatus: (refresh?: boolean) => opts.providers!.getAccountStatus!(refresh) } : {}),
      ...(opts.providers?.getOpenDesignScopeOptions ? { getScopeOptions: () => opts.providers!.getOpenDesignScopeOptions!() } : {}),
    },
    env: opts.env,
    optimizeMedia: opts.optimizeShareMedia,
  });
  const api = new Hono();
  const collection = '/projects/:projectId/interactive';
  const item = `${collection}/:storyId`;
  if (opts.canAccessProject) {
    const check = opts.canAccessProject;
    const scope = (context: Context, next: () => Promise<void>) =>
      opts.store.withProjectAccess(id => check(context, id), next);
    api.use('/interactive/*', scope);
    api.use('/projects/:projectId/interactive', async (context, next) => {
      if (!check(context, context.req.param('projectId'))) return context.notFound();
      await scope(context, next);
    });
    api.use('/projects/:projectId/interactive/*', async (context, next) => {
      if (!check(context, context.req.param('projectId'))) return context.notFound();
      await scope(context, next);
    });
  }
  api.onError((error, context) => {
    const detail = error as Error & { status?: number; code?: string; validation?: unknown };
    if (detail.code === 'EXPORT_BLOCKED') {
      return context.json({ error: error.message, code: detail.code, validation: detail.validation }, 422);
    }
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      return context.json({ error: 'Invalid interactive story request.', code: 'INVALID_INPUT' }, 400);
    }
    if (detail.code === 'ENOENT' || detail.status === 404) {
      return context.json({ error: 'Project, canvas, story or node not found.', code: 'NOT_FOUND' }, 404);
    }
    if (error instanceof MissingProviderCredentialsError) {
      return context.json({ error: sanitizeProviderErrorMessage(error.message), code: 'MISSING_CREDENTIALS' }, 400);
    }
    if (error instanceof NodeValidationError || detail.status === 400) {
      return context.json({
        error: sanitizeProviderErrorMessage(error.message) || 'Invalid interactive story request.',
        code: detail.code || 'INVALID_INPUT',
      }, 400);
    }
    if (detail.status === 409) {
      return context.json({ error: sanitizeProviderErrorMessage(error.message), code: detail.code || 'CONFLICT' }, 409);
    }
    if (detail.status === 422) return context.json({ error: error.message, code: 'INVALID_STORY' }, 422);
    if (detail.status === 502) {
      return context.json({ error: sanitizeProviderErrorMessage(error.message), code: detail.code || 'SHARE_FAILED' }, 502);
    }
    if (detail.status === 503) return context.json({ error: error.message, code: detail.code || 'PROVIDER_UNAVAILABLE' }, 503);
    if (detail.status === 401 || detail.status === 402 || detail.status === 403 || detail.status === 429) {
      return context.json({
        error: sanitizeProviderErrorMessage(error.message),
        code: detail.code || 'PROVIDER_REJECTED',
      }, detail.status);
    }
    const safeMsg = error instanceof Error ? sanitizeProviderErrorMessage(error.message) : '';
    return context.json({
      error: safeMsg || 'Could not complete the interactive story operation.',
      code: 'INTERACTIVE_FAILED',
    }, 500);
  });
  api.get('/interactive/templates', async context => {
    const locale = context.req.query('locale') || undefined;
    const refresh = context.req.query('refresh') === '1' || context.req.query('refresh') === 'true';
    const { templates, syncError } = await service.listTemplatesWithStatus({ locale, refresh });
    if (refresh) context.header('Cache-Control', 'no-store');
    return context.json(rewriteHostedUrls({
      templates,
      ...(syncError ? { syncError } : {}),
    }, context));
  });
  const attachShares = async <T extends { id: string; projectId: string }>(stories: T[]) => {
    const shares = await shareService.listShareSummaries();
    return stories.map(story => {
      const share = shares.get(`${story.projectId}:${story.id}`);
      return share ? { ...story, share } : story;
    });
  };
  api.get('/interactive/stories', async context => context.json(rewriteHostedUrls({
    stories: await attachShares(await service.listAllStories()),
  }, context)));
  api.get(collection, async context => context.json(rewriteHostedUrls({
    stories: await attachShares(await service.listProjectStories(projectIdSchema.parse(context.req.param('projectId')))),
  }, context)));
  api.post(collection, async context => context.json(rewriteHostedUrls(await service.createStory(
    projectIdSchema.parse(context.req.param('projectId')),
    createSchema.strict().parse(await body(context)),
    context.req.raw.signal,
  ), context), 201));
  api.post(`${collection}/import-canvas`, async context => context.json(rewriteHostedUrls(await service.importFromCanvas(
    projectIdSchema.parse(context.req.param('projectId')), importSchema.strict().parse(await body(context)),
  ), context), 201));
  api.post(`${collection}/import-manifest`, async context => context.json(rewriteHostedUrls(await service.importManifest(
    projectIdSchema.parse(context.req.param('projectId')), importManifestSchema.strict().parse(await body(context)),
  ), context), 201));
  api.get(item, async context => {
    const { projectId, storyId } = params.parse(context.req.param());
    return context.json(rewriteHostedUrls(await service.getStory(projectId, storyId), context));
  });
  api.put(item, async context => {
    const { projectId, storyId } = params.parse(context.req.param());
    const story = saved.parse(await body(context));
    if (story.id !== storyId) return context.json({ error: 'Story ID mismatch.', code: 'INVALID_INPUT' }, 400);
    return context.json(rewriteHostedUrls(await service.saveStory(projectId, story), context));
  });
  api.delete(item, async context => {
    const { projectId, storyId } = params.parse(context.req.param());
    await service.deleteStory(projectId, storyId);
    await shareService.deleteShareState(projectId, storyId);
    return context.json({ ok: true });
  });
  api.post(`${item}/swap-media`, async context => {
    const { projectId, storyId } = params.parse(context.req.param());
    const { nodeId, media } = swap.parse(await body(context));
    return context.json(rewriteHostedUrls(await service.swapNodeMedia(projectId, storyId, nodeId, media), context));
  });
  api.post(`${item}/revert-media`, async context => {
    const { projectId, storyId } = params.parse(context.req.param());
    const { nodeId } = node.parse(await body(context));
    return context.json(rewriteHostedUrls(await service.revertNodeMedia(projectId, storyId, nodeId), context));
  });
  api.post(`${item}/fix-timing`, async context => {
    const { projectId, storyId } = params.parse(context.req.param());
    const { nodeId } = node.parse(await body(context));
    return context.json(rewriteHostedUrls(await service.fixNodeTiming(projectId, storyId, nodeId), context));
  });
  api.post(`${item}/render-videos`, async context => {
    const { projectId, storyId } = params.parse(context.req.param());
    const options = renderVideosSchema.strict().parse(await body(context));
    return context.json(rewriteHostedUrls(await service.renderStoryVideos(projectId, storyId, options), context));
  });
  api.post(`${item}/generate-node`, async context => {
    const { projectId, storyId } = params.parse(context.req.param());
    const input = generateNodeSchema.strict().parse(await body(context));
    return context.json(rewriteHostedUrls(
      await service.generateNodeMedia(projectId, storyId, input, context.req.raw.signal),
      context,
    ));
  });
  api.post(`${item}/generate-batch`, async context => {
    const { projectId, storyId } = params.parse(context.req.param());
    const input = batchGenerateSchema.strict().parse(await body(context));
    return context.json(rewriteHostedUrls(
      await service.batchGenerateMedia(projectId, storyId, input, context.req.raw.signal),
      context,
    ));
  });
  api.post(`${item}/canvas-link`, async context => {
    const { projectId, storyId } = params.parse(context.req.param());
    const input = canvasLinkSchema.strict().parse(await body(context));
    return context.json(rewriteHostedUrls(await service.linkNodeToCanvas(projectId, storyId, input), context));
  });
  api.post(`${item}/canvas-sync`, async context => {
    const { projectId, storyId } = params.parse(context.req.param());
    const input = canvasSyncSchema.strict().parse(await body(context));
    return context.json(rewriteHostedUrls(await service.syncNodeFromCanvas(projectId, storyId, input), context));
  });
  api.post(`${item}/validate`, async context => {
    const { projectId, storyId } = params.parse(context.req.param());
    const options = validationSchema.strict().parse(await body(context));
    return context.json({ validation: await service.validateStory(projectId, storyId, options) });
  });
  api.post(`${item}/simulate`, async context => {
    const { projectId, storyId } = params.parse(context.req.param());
    const request = simulationSchema.strict().parse(await body(context));
    return context.json({ simulation: await service.simulateStory(projectId, storyId, request) });
  });
  api.post(`${item}/export`, async context => {
    const { projectId, storyId } = params.parse(context.req.param());
    const options = exportSchema.strict().parse(await body(context));
    const { story } = await service.getStory(projectId, storyId);
    const { buffer, contentType, summary } = await exportInteractiveStory(opts.store, story, options);
    const counts = { ...summary, validation: undefined };
    const full = Buffer.from(JSON.stringify(summary)).toString('base64');
    return context.body(new Uint8Array(buffer), 200, {
      'Content-Type': contentType,
      'Content-Disposition': `attachment; filename="${summary.filename}"`,
      'X-Interactive-Export-Summary': full.length <= 8192 ? full : JSON.stringify(counts),
      'Cache-Control': 'no-store',
    });
  });
  api.get(`${item}/share`, async context => {
    const { projectId, storyId } = params.parse(context.req.param());
    const refresh = context.req.query('refresh') === '1' || context.req.query('refresh') === 'true';
    context.header('Cache-Control', 'no-store');
    return context.json(await shareService.getShareStatus(projectId, storyId, { refresh }));
  });
  api.post(`${item}/share`, async context => {
    const { projectId, storyId } = params.parse(context.req.param());
    const input = sharePublishSchema.parse(await body(context));
    context.header('Cache-Control', 'no-store');
    return context.json(await shareService.publishShare(projectId, storyId, input));
  });
  api.delete(`${item}/share`, async context => {
    const { projectId, storyId } = params.parse(context.req.param());
    context.header('Cache-Control', 'no-store');
    return context.json(await shareService.unpublishShare(projectId, storyId));
  });
  app.route(standaloneApiPrefix, api);
  app.route(hostedApiPrefix, api);
  return service;
}
