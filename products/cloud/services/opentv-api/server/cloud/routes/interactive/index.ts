import type { CloudShutdownRegistry } from '../../shutdown.ts';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Pool } from 'pg';
import { z } from 'zod';
import { applyMediaSwap, fixOutOfBoundsEvents, revertMediaSwap } from '../../../../../../packages/opentv-shared/interactive-engine.ts';
import { getLocalizedInteractiveTemplates, INTERACTIVE_TEMPLATES } from '../../../../../../packages/opentv-shared/interactive-templates.ts';
import { simulateInteractiveStory, validateInteractiveStory } from '../../../../../../packages/opentv-shared/interactive-validator.ts';
import { importExternalStoryManifest } from './importers.ts';
import {
  canvasLinkSchema, canvasSyncSchema, createSchema, importManifestSchema, importSchema, mediaSchema,
  simulationSchema, storySchema, validationSchema,
} from './schema.ts';
import type { DeferredQuoteMedia } from '../../pilot/quotes.ts';
import type { CloudEnv } from '../../auth/session.ts';
import { InvalidGraph } from '../../workers/gen/plan.ts';
import { checkTvProjectAccess, name, transaction } from '../projects/common.ts';
import { trackOpenTvWorkCreated } from '../../tracking-v2.ts';
import { findNode, importCanvas, link, sync } from './canvas.ts';
import { jobs } from './jobs.ts';
import { fail } from './media.ts';
import { releases, revoke } from './releases.ts';
import { collection, create, input, item, list, read, save, view, workspace, type Request } from './stories.ts';

export { preview } from './releases.ts';

const saved = z.union([z.strictObject({ story: storySchema }).transform(v => v.story), storySchema]);
const project = { projectId: name.optional() };
const node = z.strictObject({ nodeId: name });

function createInteractiveBaseApp() {
  const app = new Hono<CloudEnv>();
  app.onError((error, c) => {
    const detail = error as Error & { status?: number; code?: string };
    if (error instanceof z.ZodError || error instanceof SyntaxError || detail.status === 400)
      return c.json({ error: 'invalid_input' }, 400);
    if (detail.status === 403) return c.json({ error: detail.code ?? 'forbidden' }, 403);
    if (detail.status === 404) return c.notFound();
    if (detail.status === 413) return c.json({ error: detail.code }, 413);
    if (detail.status === 422 || error instanceof InvalidGraph) return c.json({ error: detail.code ?? 'invalid_graph' }, 422);
    if (detail.status === 409 || detail.code === '23505' || detail.code === '23503')
      return c.json({ error: detail.status === 409 ? detail.code : 'conflict' }, 409);
    if (detail.status === 503) return c.json({ error: detail.code ?? 'service_unavailable' }, 503);
    throw error;
  });
  app.use('*', bodyLimit({ maxSize: 8 * 1024 * 1024, onError: c => c.body(null, 413) }));
  return app;
}

function createStoryAction(db: Pool) {
  return async (c: Request, action: 'create' | 'manifest' | 'canvas') => {
    const actor = c.get('actor');
    if (!actor.writable) fail(403, 'read_only');
    const ws = actor.workspaceId;
    const body = await input(c, z.looseObject(project));
    const projectId = name.parse(c.req.param('project') ?? body.projectId);
    if (body.projectId && body.projectId !== projectId) return c.json({ error: 'project_mismatch' }, 400);
    const { story, createMode, templateId } = await transaction(db, async tx => {
      const access = await checkTvProjectAccess(tx, actor, projectId);
      if (access === 'hidden') fail(404, 'project_not_found');
      if (access !== 'writable') fail(403, 'forbidden');
      if (action === 'canvas') {
        const options = importSchema.extend(project).strict().parse(body);
        return {
          story: await save(tx, ws, await importCanvas(tx, ws, projectId, options)),
          createMode: 'import' as const,
          templateId: undefined,
        };
      }
      if (action === 'manifest') {
        const options = importManifestSchema.extend(project).strict().parse(body);
        return {
          story: await save(tx, ws, importExternalStoryManifest({ projectId, rawManifest: options.manifest,
            titleOverride: options.title, previewDurationCapMs: options.previewDurationCapMs })),
          createMode: 'import' as const,
          templateId: undefined,
        };
      }
      const parsedCreate = createSchema.extend(project).strict().parse(body);
      const resolvedCreateMode: 'blank' | 'brief' | 'template' = parsedCreate.mode === 'script'
        ? 'brief'
        : parsedCreate.mode === 'template'
          ? 'template'
          : 'blank';
      const resolvedTemplateId = resolvedCreateMode === 'template'
        ? (parsedCreate.templateId ?? INTERACTIVE_TEMPLATES.find(t => t.featured)?.id)
        : undefined;
      return {
        story: await save(tx, ws, create(projectId, parsedCreate)),
        createMode: resolvedCreateMode,
        templateId: resolvedTemplateId,
      };
    });
    trackOpenTvWorkCreated(
      {
        accountId: actor.appUserId || actor.memberId,
        workspaceId: actor.workspaceId,
        workspaceType: actor.workspaceType,
      },
      {
        workId: story.id,
        createMode,
        ...(createMode === 'template' && templateId ? { templateId } : {}),
        caller: 'user',
      },
    );
    return c.json({ ...await view(db, ws, story), importedNodes: action === 'canvas' ? story.nodes.length : undefined }, 201);
  };
}

function buildStoryItemsRouter(db: Pool, origin: string, cloudMedia?: DeferredQuoteMedia, registry?: CloudShutdownRegistry) {
  const items = new Hono<CloudEnv>();
  items.get(item, async c => c.json(await view(db, workspace(c), await read(db, c))));
  items.put(item, async c => {
    const draft = await input(c, saved);
    const story = await transaction(db, async tx => save(tx, workspace(c), draft, await read(tx, c, true)));
    return c.json(await view(db, workspace(c), story));
  });
  items.delete(item, async c => transaction(db, async tx => {
    const story = await read(tx, c, true);
    await revoke(tx, workspace(c), story);
    await tx.query('DELETE FROM tv_interactive_stories WHERE workspace_id=$1 AND story_id=$2', [workspace(c), story.id]);
    return c.json({ ok: true });
  }));

  const edit = (action: 'swap-media' | 'revert-media' | 'fix-timing' | 'canvas-link' | 'canvas-sync') =>
    items.post(item + '/' + action, async c => {
      const ws = workspace(c);
      const body = await input(c, z.looseObject({ nodeId: name }));
      const result = await transaction(db, async tx => {
        const story = await read(tx, c, true);
        const { nodeId } = body;
        findNode(story, nodeId);
        async function apply() {
          switch (action) {
            case 'canvas-link': return link(tx, ws, story, canvasLinkSchema.strict().parse(body));
            case 'canvas-sync': return sync(tx, ws, story, canvasSyncSchema.strict().parse(body).nodeId);
            case 'swap-media': return applyMediaSwap(story, nodeId, node.extend({ media: mediaSchema }).parse(body).media);
            case 'revert-media': return revertMediaSwap(story, node.parse(body).nodeId);
            case 'fix-timing': return fixOutOfBoundsEvents(story, node.parse(body).nodeId);
          }
        }
        const change = await apply();
        return { ...change, story: await save(tx, ws, change.story, story) };
      });
      return c.json({ ...result, ...await view(db, ws, result.story) });
    });
  edit('swap-media');
  edit('revert-media');
  edit('fix-timing');
  edit('canvas-link');
  edit('canvas-sync');
  items.post(item + '/validate', async c => c.json({
    validation: validateInteractiveStory(await read(db, c), await input(c, validationSchema.strict())),
  }));
  items.post(item + '/simulate', async c => c.json({
    simulation: simulateInteractiveStory(await read(db, c), await input(c, simulationSchema.strict())),
  }));
  releases(items, db, origin);
  jobs(items, db, undefined, undefined, cloudMedia, registry);
  return items;
}

/**
 * Project-scoped interactive story router mounted at `/projects/:project/interactive`.
 * Excludes global `/templates`, `/stories`, and top-level story wildcards so project routes
 * such as `GET/DELETE /projects/:project` and `/projects/templates` are never hijacked.
 */
export function projectInteractive(db: Pool, origin: string, cloudMedia?: DeferredQuoteMedia, registry?: CloudShutdownRegistry) {
  const app = createInteractiveBaseApp();
  const createStory = createStoryAction(db);
  app.use('*', async (c, next) => {
    if (c.req.param('project') === 'adapt-studio') return c.notFound();
    await next();
  });
  app.get('/', c => list(db, c));
  app.post('/', c => createStory(c, 'create'));
  app.post('/import-canvas', c => createStory(c, 'canvas'));
  app.post('/import-manifest', c => createStory(c, 'manifest'));
  app.route('/', buildStoryItemsRouter(db, origin, cloudMedia, registry));
  return app;
}

export function interactive(db: Pool, origin: string, cloudMedia?: DeferredQuoteMedia, registry?: CloudShutdownRegistry) {
  const app = createInteractiveBaseApp();
  const createStory = createStoryAction(db);
  app.get('/templates', c => c.json({ templates: getLocalizedInteractiveTemplates(c.req.query('locale')) }));
  app.on('GET', ['/stories', collection], c => list(db, c));
  app.on('POST', ['/stories', collection], c => createStory(c, 'create'));
  app.on('POST', ['/stories/import-canvas', collection + '/import-canvas'], c => createStory(c, 'canvas'));
  app.on('POST', ['/stories/import-manifest', collection + '/import-manifest'], c => createStory(c, 'manifest'));

  const items = buildStoryItemsRouter(db, origin, cloudMedia, registry);
  // The registry mounts this module at /interactive. Keep the original
  // /:story/releases route alongside the collection and scoped project URLs.
  app.route(collection, items);
  app.route('/stories', items);
  app.route('/', items);
  return app;
}
