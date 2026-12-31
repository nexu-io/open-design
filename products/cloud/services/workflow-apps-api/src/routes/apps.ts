import { randomUUID } from 'node:crypto';
import { zipSync } from 'fflate';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { Readable } from 'node:stream';
import {
  CloudAuthError,
  hasActorScope,
  verifySameOriginCsrf,
  type CloudAmrClient,
  type CloudSessionResolver,
  type CloudWorkspaceActor,
} from '@open-design/cloud-amr-kit';
import {
  DRAMA_AD_MODEL_PRESETS,
  WORKFLOW_APPS_API_PREFIX,
  estimateDramaAdCost,
  type CloneVariantsInput,
  type CreateWorkflowAppBatchInput,
  type CreateWorkflowAppInput,
  type WorkflowAppQueueScope,
  type WorkflowAppRunMode,
} from '@open-design/workflow-apps-contracts';
import { actorToSnapshot, WorkflowRunConflictError, type WorkflowAppsStore } from '../db/store.ts';
import type { WorkflowAppsMetrics } from '../metrics.ts';
import { buildInitialRunState, cancelInFlightAmrJobs, hasUnresolvedTask } from '../orchestrator/runner.ts';
import type { WorkflowObjectStorage } from '../storage/s3.ts';
import {
  trackStandaloneWorkflowRunExportFinished,
  trackStandaloneWorkflowRunsCreated,
  wrapStandaloneCompletedExportResponse,
  type WorkflowAppsTrackingSink,
} from '../tracking.ts';

export interface AppsEnv {
  Variables: {
    actor: CloudWorkspaceActor;
  };
}

async function readJsonBody<T>(c: Context<AppsEnv>): Promise<T | null> {
  try {
    return (await c.req.json()) as T;
  } catch {
    // fail-open: invalid or empty JSON request body falls back to null for 400 validation.
    return null;
  }
}

export function sanitizeArchiveSegment(raw: string): string {
  const cleaned = raw
    .replace(/[/\\]+/g, '-')
    .replace(/\.\.+/g, '-')
    .replace(/[^A-Za-z0-9_\u4e00-\u9fff-]+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 64);
  return cleaned || 'workflow-export';
}

export function buildAttachmentDisposition(filename: string): string {
  const safeName = filename.replace(/[\r\n]/g, '').trim() || 'download';
  const asciiFallback = safeName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_') || 'download';
  const encoded = encodeURIComponent(safeName).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

function parseByteRange(header: string | undefined, totalLength: number): { start: number; end: number } | null {
  if (!header || totalLength <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match) return null;
  const startStr = match[1];
  const endStr = match[2];
  let start: number;
  let end: number;
  if (!startStr && endStr) {
    const suffix = Number.parseInt(endStr, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, totalLength - suffix);
    end = totalLength - 1;
  } else {
    start = Number.parseInt(startStr, 10);
    end = endStr ? Number.parseInt(endStr, 10) : totalLength - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalLength) {
    return null;
  }
  return { start, end: Math.min(end, totalLength - 1) };
}

export function mountWorkflowAppsRoutes(
  app: Hono<AppsEnv>,
  deps: {
    readonly store: WorkflowAppsStore;
    readonly storage: WorkflowObjectStorage;
    readonly amr: CloudAmrClient;
    readonly sessionResolver: CloudSessionResolver;
    readonly allowedOrigins: readonly string[];
    readonly concurrencyLimit: number;
    readonly metrics?: WorkflowAppsMetrics;
    readonly trackingSink?: WorkflowAppsTrackingSink;
    readonly onRunCancelled?: (workspaceId: string, runId: string) => void;
  },
): void {
  const authMiddleware: MiddlewareHandler<AppsEnv> = async (c, next) => {
    const hasBearerOnly = Boolean(c.req.header('authorization')?.trim()) && !c.req.header('cookie')?.trim();
    const devNoOriginBypass = deps.sessionResolver.mode === 'dev' && deps.allowedOrigins.length === 0;
    if (
      !hasBearerOnly &&
      !devNoOriginBypass &&
      !verifySameOriginCsrf(
        c.req.method,
        { origin: c.req.header('origin'), referer: c.req.header('referer') },
        deps.allowedOrigins,
      )
    ) {
      return c.json({ code: 'CSRF_FORBIDDEN', error: 'Cross-origin mutating request blocked' }, 403);
    }
    try {
      const actor = await deps.sessionResolver.resolve({
        cookie: c.req.header('cookie'),
        authorization: c.req.header('authorization'),
        workspaceId: c.req.header('x-workspace-id') || c.req.query('workspaceId'),
      });
      if (!actor) {
        return c.json({ code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Authentication required' }, 401);
      }
      c.set('actor', actor);
      await next();
    } catch (err) {
      if (err instanceof CloudAuthError) {
        return c.json({ code: err.code, error: err.message }, err.status);
      }
      return c.json({ code: 'AUTH_UNAVAILABLE', error: 'Authentication service unavailable' }, 503);
    }
  };

  const authorize = (
    c: Context<AppsEnv>,
    options: { readonly write: boolean; readonly requireMediaGenerate?: boolean; readonly verifySessionOwner?: boolean },
  ) => {
    const actor = c.get('actor');
    if (options.write && !actor.writable) {
      return c.json({ code: 'WORKSPACE_READ_ONLY', error: 'Workspace is currently read-only' }, 403);
    }
    const baseScope = options.write ? 'assets:write' : 'assets:read';
    if (!hasActorScope(actor, baseScope)) {
      return c.json({ code: 'INSUFFICIENT_SCOPE', error: `Missing required scope: ${baseScope}` }, 403);
    }
    if (options.requireMediaGenerate && !hasActorScope(actor, 'media:generate')) {
      return c.json({ code: 'INSUFFICIENT_SCOPE', error: 'Missing required scope: media:generate' }, 403);
    }
    if (options.verifySessionOwner) {
      const expectedState = c.req.header('x-studio-draft-state');
      const expectedUserId = c.req.header('x-studio-draft-user-id');
      const expectedWorkspaceId = c.req.header('x-studio-draft-workspace-id');
      if (expectedState !== undefined || expectedUserId !== undefined || expectedWorkspaceId !== undefined) {
        const userOnly = expectedState === 'user-only' && expectedWorkspaceId === undefined;
        const invalidState =
          !userOnly && expectedState !== undefined && expectedState !== 'owned' && expectedState !== 'confirmed';
        const userMismatch = expectedUserId !== actor.userId;
        const workspaceMismatch = !userOnly && expectedWorkspaceId !== actor.workspaceId;
        if (userMismatch || workspaceMismatch || invalidState) {
          const code = userMismatch ? 'DRAFT_OWNER_MISMATCH' : 'DRAFT_WORKSPACE_MISMATCH';
          return c.json(
            {
              code,
              error: userMismatch
                ? 'The signed-in account changed. Refresh the page and submit again.'
                : 'Your workspace changed. Refresh the page and submit again.',
              current: {
                user: actor.userId,
                workspace: actor.workspaceId,
                label: actor.email || actor.displayName || actor.userId,
              },
            },
            409,
          );
        }
      }
    }
    return null;
  };
  const readOnly = { write: false } as const;
  const writeMeta = { write: true } as const;
  const writeBillable = { write: true, requireMediaGenerate: true, verifySessionOwner: true } as const;

  const sub = app.basePath(WORKFLOW_APPS_API_PREFIX);
  sub.use('*', authMiddleware);

  const tooLarge = (c: Context) => c.json({ code: 'PAYLOAD_TOO_LARGE', error: 'Request payload too large' }, 413);

  sub.get('/', async (c) => {
    const blocked = authorize(c, readOnly);
    if (blocked) return blocked;
    const actor = c.get('actor');
    const apps = await deps.store.listApps(actor.workspaceId);
    return c.json({ apps });
  });

  sub.post('/', bodyLimit({ maxSize: 256 * 1024, onError: tooLarge }), async (c) => {
    const blocked = authorize(c, writeMeta);
    if (blocked) return blocked;
    const actor = c.get('actor');
    const body = await readJsonBody<CreateWorkflowAppInput>(c);
    if (!body || typeof body.name !== 'string' || !body.name.trim()) {
      return c.json({ code: 'BAD_REQUEST', error: 'App name is required' }, 400);
    }
    const steps = body.config?.steps ?? [];
    for (const s of steps) {
      if (s.kind !== 'image' && s.kind !== 'video') {
        return c.json({ code: 'BAD_REQUEST', error: `Unsupported step kind "${s.kind}"` }, 400);
      }
    }
    try {
      const created = await deps.store.createApp(actor, body);
      return c.json({ app: created }, 201);
    } catch (err) {
      return c.json({ code: 'CONFLICT', error: err instanceof Error ? err.message : String(err) }, 409);
    }
  });

  sub.get('/:slug', async (c) => {
    const blocked = authorize(c, readOnly);
    if (blocked) return blocked;
    const actor = c.get('actor');
    const def = await deps.store.getApp(actor.workspaceId, c.req.param('slug'));
    if (!def) return c.json({ code: 'NOT_FOUND', error: 'Workflow app not found' }, 404);
    return c.json({ app: def });
  });

  sub.get('/:slug/bootstrap', async (c) => {
    const blocked = authorize(c, readOnly);
    if (blocked) return blocked;
    const actor = c.get('actor');
    const slug = c.req.param('slug');
    const def = await deps.store.getApp(actor.workspaceId, slug);
    if (!def) return c.json({ code: 'NOT_FOUND', error: 'Workflow app not found' }, 404);
    const [activeRuns, todayCompleted] = await Promise.all([
      deps.store.countActiveRuns(actor.workspaceId, slug),
      deps.store.countTodayCompleted(actor.workspaceId, slug),
    ]);
    return c.json({
      bootstrap: {
        workspaceId: actor.workspaceId,
        userId: actor.userId,
        role: actor.role,
        concurrencyLimit: deps.concurrencyLimit,
        activeRuns,
        todayCompleted,
        modelPresets: DRAMA_AD_MODEL_PRESETS,
      },
    });
  });

  sub.get('/:slug/models', async (c) => {
    const blocked = authorize(c, readOnly);
    if (blocked) return blocked;
    const actor = c.get('actor');
    try {
      const models = await deps.amr.listMediaModels(actor);
      return c.json({
        models: models.filter((m) => m.modality === 'image' || m.modality === 'video'),
      });
    } catch (err) {
      return c.json(
        { code: 'MODELS_UNAVAILABLE', error: err instanceof Error ? err.message : 'Unable to load models', models: [] },
        502,
      );
    }
  });

  sub.post('/:slug/estimate', bodyLimit({ maxSize: 32 * 1024, onError: tooLarge }), async (c) => {
    const blocked = authorize(c, readOnly);
    if (blocked) return blocked;
    const body = await readJsonBody<{
      modelPresetId?: string;
      mode?: WorkflowAppRunMode;
      count?: number;
    }>(c);
    const estimate = estimateDramaAdCost({
      modelPresetId: body?.modelPresetId,
      mode: body?.mode === 'auto' ? 'auto' : 'confirm_turnaround',
      count: typeof body?.count === 'number' ? body.count : 1,
    });
    return c.json({ estimate });
  });

  sub.get('/:slug/runs', async (c) => {
    const blocked = authorize(c, readOnly);
    if (blocked) return blocked;
    const actor = c.get('actor');
    const limit = Number.parseInt(c.req.query('limit') ?? '50', 10) || 50;
    const scope: WorkflowAppQueueScope = c.req.query('scope') === 'mine' ? 'mine' : 'team';
    const runs = await deps.store.listRuns(actor, c.req.param('slug'), { limit, scope });
    return c.json({ runs });
  });

  sub.post('/:slug/runs', bodyLimit({ maxSize: 2 * 1024 * 1024, onError: tooLarge }), async (c) => {
    const blocked = authorize(c, writeBillable);
    if (blocked) return blocked;
    const actor = c.get('actor');
    const slug = c.req.param('slug');
    const def = await deps.store.getApp(actor.workspaceId, slug);
    if (!def) return c.json({ code: 'NOT_FOUND', error: 'Workflow app not found' }, 404);

    const body = await readJsonBody<CreateWorkflowAppBatchInput>(c);
    if (!body || !Array.isArray(body.items) || body.items.length === 0) {
      return c.json({ code: 'BAD_REQUEST', error: 'At least one run item is required' }, 400);
    }
    if (body.items.length > 60) {
      return c.json({ code: 'BAD_REQUEST', error: 'Maximum 60 items per batch' }, 400);
    }

    const mode: WorkflowAppRunMode = body.mode === 'auto' ? 'auto' : 'confirm_turnaround';
    const batchId = `batch_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const snapshot = actorToSnapshot(actor);
    const created = await deps.store.createRuns(
      actor,
      body.items.map((item, idx) => ({
        batchId,
        appSlug: slug,
        title: item.title?.trim() || `${def.name} #${idx + 1}`,
        mode,
        input: {
          ...item,
          modelPresetId: item.modelPresetId ?? body.modelPresetId,
          imageModel: item.imageModel ?? body.imageModel,
          videoModel: item.videoModel ?? body.videoModel,
          adaptationNote: item.adaptationNote ?? body.adaptationNote,
        },
        state: buildInitialRunState(def, mode),
        actorSnapshot: snapshot,
      })),
    );
    deps.metrics?.runsSubmittedTotal.inc({ slug, mode }, created.length);
    trackStandaloneWorkflowRunsCreated(deps.trackingSink, actor, slug, batchId, created, 'brief');
    return c.json({ batchId, runs: created }, 201);
  });

  sub.post('/:slug/runs/approve-batch', bodyLimit({ maxSize: 64 * 1024, onError: tooLarge }), async (c) => {
    const blocked = authorize(c, writeBillable);
    if (blocked) return blocked;
    const actor = c.get('actor');
    const slug = c.req.param('slug');
    const body = await readJsonBody<{ runIds?: string[] }>(c);
    const targetIds = Array.isArray(body?.runIds) ? body.runIds : [];
    const approved = [];
    for (const runId of targetIds.slice(0, 60)) {
      const updated = await deps.store.confirmRun(actor, slug, runId);
      if (updated) approved.push(updated);
    }
    return c.json({ runs: approved });
  });

  sub.get('/:slug/runs/:runId', async (c) => {
    const blocked = authorize(c, readOnly);
    if (blocked) return blocked;
    const actor = c.get('actor');
    const run = await deps.store.getRun(actor, c.req.param('slug'), c.req.param('runId'));
    if (!run) return c.json({ code: 'NOT_FOUND', error: 'Run not found' }, 404);
    return c.json({ run });
  });

  sub.post('/:slug/runs/:runId/confirm', bodyLimit({ maxSize: 64 * 1024, onError: tooLarge }), async (c) => {
    const blocked = authorize(c, writeBillable);
    if (blocked) return blocked;
    const actor = c.get('actor');
    const body = await readJsonBody<{ feedback?: string }>(c);
    const updated = await deps.store.confirmRun(actor, c.req.param('slug'), c.req.param('runId'), body?.feedback);
    if (!updated) return c.json({ code: 'NOT_FOUND', error: 'Run not awaiting confirmation' }, 404);
    return c.json({ run: updated });
  });

  sub.post('/:slug/runs/:runId/reroll-cast', bodyLimit({ maxSize: 64 * 1024, onError: tooLarge }), async (c) => {
    const blocked = authorize(c, writeBillable);
    if (blocked) return blocked;
    const actor = c.get('actor');
    const body = await readJsonBody<{ feedback?: string }>(c);
    try {
      const updated = await deps.store.mutateRunForRequeue(
        actor,
        c.req.param('slug'),
        c.req.param('runId'),
        'turnaround',
        (run) => {
          if (!run.state.plan) {
            throw new WorkflowRunConflictError('Storyboard plan is not ready for cast reroll');
          }
          const preservedOutputs = Object.fromEntries(
            Object.entries(run.state.outputs).filter(
              ([slot]) => slot !== 'turnaround' && slot !== 'clean' && slot !== 'final' && !slot.startsWith('shot_'),
            ),
          );
          return {
            ...run.state,
            shots: undefined,
            outputs: preservedOutputs,
            steps: run.state.steps.map((s) => {
              if (s.id === 'turnaround' || s.id === 'shots' || s.id === 'stitch') {
                return { ...s, status: 'pending', error: undefined, finishedAt: undefined };
              }
              if (s.id === 'confirm_turnaround') {
                return {
                  ...s,
                  status: run.mode === 'confirm_turnaround' ? 'pending' : 'skipped',
                  error: undefined,
                  finishedAt: undefined,
                };
              }
              return s;
            }),
            turnaround: {
              version: (run.state.turnaround?.version ?? 0) + 1,
              prompt: run.state.turnaround?.prompt ?? '',
              status: 'pending',
              feedback: body?.feedback?.trim() || undefined,
              versions: run.state.turnaround?.versions ?? [],
            },
          };
        },
      );
      if (!updated) return c.json({ code: 'NOT_FOUND', error: 'Run not found' }, 404);
      return c.json({ run: updated });
    } catch (err) {
      if (err instanceof WorkflowRunConflictError) {
        return c.json({ code: err.code, error: err.message }, 409);
      }
      throw err;
    }
  });

  sub.post('/:slug/runs/:runId/shots/:index/reroll', bodyLimit({ maxSize: 64 * 1024, onError: tooLarge }), async (c) => {
    const blocked = authorize(c, writeBillable);
    if (blocked) return blocked;
    const actor = c.get('actor');
    const shotIndex = Number.parseInt(c.req.param('index'), 10);
    const body = await readJsonBody<{ retryAllFailed?: boolean; videoModel?: string }>(c);
    const retryAllFailed = body?.retryAllFailed === true;
    if (!retryAllFailed && (!Number.isInteger(shotIndex) || shotIndex < 1 || shotIndex > 12)) {
      return c.json({ code: 'BAD_REQUEST', error: 'shot index must be an integer between 1 and 12' }, 400);
    }
    const nextVideoModel = typeof body?.videoModel === 'string' && body.videoModel.trim() ? body.videoModel.trim() : undefined;
    try {
      const updated = await deps.store.mutateRunForRequeue(
        actor,
        c.req.param('slug'),
        c.req.param('runId'),
        'shots',
        (run) => {
          if (run.status === 'awaiting_confirmation' || (run.mode === 'confirm_turnaround' && !run.state.turnaround?.confirmedAt)) {
            throw new WorkflowRunConflictError('Turnaround sheet must be confirmed before rerolling shots');
          }
          const existingShots = run.state.shots ?? [];
          if (existingShots.length === 0) {
            throw new WorkflowRunConflictError('No video shots exist yet for this run');
          }
          const targets = existingShots.filter((shot) =>
            retryAllFailed ? shot.status === 'failed' || hasUnresolvedTask(shot) : shot.index === shotIndex,
          );
          if (targets.length === 0) {
            throw new WorkflowRunConflictError(
              retryAllFailed ? 'No failed shots available to retry' : `Shot ${shotIndex} not found in this run`,
            );
          }
          const rerolledSlots = new Set(targets.map((s) => s.slot));
          const preservedOutputs = Object.fromEntries(
            Object.entries(run.state.outputs).filter(
              ([slot]) => slot !== 'clean' && slot !== 'final' && !rerolledSlots.has(slot),
            ),
          );
          return {
            ...run.state,
            outputs: preservedOutputs,
            steps: run.state.steps.map((s) =>
              s.id === 'shots' || s.id === 'stitch' ? { ...s, status: 'pending', error: undefined, finishedAt: undefined } : s,
            ),
            shots: existingShots.map((shot) => {
              if (!rerolledSlots.has(shot.slot)) return shot;
              const reset = { ...shot, error: undefined, progress: 0 };
              // Read the accepted task again first. A replacement needs AMR to report that task as failed.
              return hasUnresolvedTask(shot)
                ? { ...reset, status: 'running' }
                : { ...reset, version: shot.version + 1, status: 'pending', stage: undefined, mediaJobId: undefined };
            }),
          };
        },
        nextVideoModel ? (run) => ({ ...run.input, videoModel: nextVideoModel }) : undefined,
      );
      if (!updated) return c.json({ code: 'NOT_FOUND', error: 'Run not found' }, 404);
      return c.json({ run: updated });
    } catch (err) {
      if (err instanceof WorkflowRunConflictError) {
        return c.json({ code: err.code, error: err.message }, 409);
      }
      throw err;
    }
  });

  sub.post('/:slug/runs/:runId/retry-stitch', bodyLimit({ maxSize: 16 * 1024, onError: tooLarge }), async (c) => {
    const blocked = authorize(c, writeBillable);
    if (blocked) return blocked;
    const actor = c.get('actor');
    try {
      const updated = await deps.store.mutateRunForRequeue(
        actor,
        c.req.param('slug'),
        c.req.param('runId'),
        'stitch',
        (run) => {
          if (run.status === 'awaiting_confirmation' || (run.mode === 'confirm_turnaround' && !run.state.turnaround?.confirmedAt)) {
            throw new WorkflowRunConflictError('Turnaround sheet must be confirmed before restitching');
          }
          const shots = run.state.shots ?? [];
          if (
            shots.length === 0 ||
            shots.some((s) => s.status !== 'succeeded' || !run.state.outputs[s.slot]?.storageKey)
          ) {
            throw new WorkflowRunConflictError('All video clips must be completed before restitching');
          }
          const preservedOutputs = Object.fromEntries(
            Object.entries(run.state.outputs).filter(([slot]) => slot !== 'clean' && slot !== 'final'),
          );
          return {
            ...run.state,
            outputs: preservedOutputs,
            steps: run.state.steps.map((s) =>
              s.id === 'stitch' ? { ...s, status: 'pending', error: undefined, finishedAt: undefined } : s,
            ),
          };
        },
      );
      if (!updated) return c.json({ code: 'NOT_FOUND', error: 'Run not found' }, 404);
      return c.json({ run: updated });
    } catch (err) {
      if (err instanceof WorkflowRunConflictError) {
        return c.json({ code: err.code, error: err.message }, 409);
      }
      throw err;
    }
  });

  sub.post('/:slug/runs/:runId/clone', bodyLimit({ maxSize: 64 * 1024, onError: tooLarge }), async (c) => {
    const blocked = authorize(c, writeBillable);
    if (blocked) return blocked;
    const actor = c.get('actor');
    const slug = c.req.param('slug');
    const [def, source] = await Promise.all([
      deps.store.getApp(actor.workspaceId, slug),
      deps.store.getRun(actor, slug, c.req.param('runId')),
    ]);
    if (!def || !source) return c.json({ code: 'NOT_FOUND', error: 'Source run not found' }, 404);
    const body = await readJsonBody<CloneVariantsInput>(c);
    const count = Math.max(1, Math.min(20, Math.floor(body?.count ?? 3)));
    const scenes = body?.scenes?.length ? body.scenes : ['Studio'];
    const personas = body?.personas?.length ? body.personas : ['Host'];
    const mode: WorkflowAppRunMode = body?.mode === 'auto' ? 'auto' : 'confirm_turnaround';
    const batchId = `clone_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const snapshot = actorToSnapshot(actor);
    const created = await deps.store.createRuns(
      actor,
      Array.from({ length: count }, (_, idx) => {
        const scene = scenes[idx % scenes.length];
        const persona = personas[idx % personas.length];
        const variantLabel = `${scene} · ${persona}`;
        return {
          batchId,
          appSlug: slug,
          title: `${source.title} (${variantLabel})`,
          mode,
          input: {
            ...source.input,
            clonedFromRunId: source.runId,
            variantLabel,
            adaptationNote: [source.input.adaptationNote, `Scene: ${scene}; Persona: ${persona}`]
              .filter(Boolean)
              .join(' | '),
          },
          state: buildInitialRunState(def, mode),
          actorSnapshot: snapshot,
        };
      }),
    );
    trackStandaloneWorkflowRunsCreated(deps.trackingSink, actor, slug, batchId, created, 'remix', source.runId);
    return c.json({ batchId, runs: created }, 201);
  });

  sub.post('/:slug/runs/:runId/cancel', async (c) => {
    const blocked = authorize(c, writeMeta);
    if (blocked) return blocked;
    const actor = c.get('actor');
    const slug = c.req.param('slug');
    const runId = c.req.param('runId');
    const cancelled = await deps.store.cancelRun(actor, slug, runId);
    if (!cancelled) return c.json({ code: 'NOT_FOUND', error: 'Run not found or already finished' }, 404);
    deps.onRunCancelled?.(actor.workspaceId, runId);
    await cancelInFlightAmrJobs(deps.amr, actor, cancelled);
    return c.json({ run: cancelled });
  });

  sub.get('/:slug/runs/:runId/artifacts/:slot', async (c) => {
    const blocked = authorize(c, readOnly);
    if (blocked) return blocked;
    const actor = c.get('actor');
    const run = await deps.store.getRun(actor, c.req.param('slug'), c.req.param('runId'));
    if (!run) return c.json({ code: 'NOT_FOUND', error: 'Run not found' }, 404);
    const slot = c.req.param('slot');
    const artifact = run.state.outputs[slot];
    if (!artifact?.storageKey) return c.json({ code: 'NOT_FOUND', error: 'Artifact not ready' }, 404);

    const head = await deps.storage.headObject(artifact.storageKey);
    if (!head) return c.json({ code: 'NOT_FOUND', error: 'Artifact object missing in storage' }, 404);

    const rangeHeader = c.req.header('range');
    const parsedRange = parseByteRange(rangeHeader, head.contentLength);
    if (rangeHeader && !parsedRange) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${head.contentLength}` },
      });
    }

    const opened = await deps.storage.getObjectStream(artifact.storageKey, parsedRange ?? undefined);
    if (!opened) return c.json({ code: 'NOT_FOUND', error: 'Artifact stream unavailable' }, 404);

    const download = c.req.query('download') === '1';
    const exportStartedAtMs = Date.now();
    const ext =
      artifact.mimeType.includes('mp4') ? 'mp4' : artifact.mimeType.includes('png') ? 'png' : artifact.mimeType.includes('jpeg') ? 'jpg' : 'txt';
    const filename = `${sanitizeArchiveSegment(run.title)}_${sanitizeArchiveSegment(slot)}.${ext}`;
    const headers: Record<string, string> = {
      'Content-Type': artifact.mimeType || opened.contentType || 'application/octet-stream',
      'Content-Length': String(opened.contentLength),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=300',
      ...(download ? { 'Content-Disposition': buildAttachmentDisposition(filename) } : {}),
    };
    if (parsedRange) {
      headers['Content-Range'] = `bytes ${parsedRange.start}-${parsedRange.end}/${opened.totalLength}`;
    }

    const webStream = Readable.toWeb(opened.stream) as ReadableStream;
    const response = new Response(webStream, { status: parsedRange ? 206 : 200, headers });
    const isDeliverableExport =
      c.req.method === 'GET' &&
      download &&
      !parsedRange &&
      (slot === 'final' || slot === 'clean' || slot === 'rough_cut');
    if (isDeliverableExport) {
      return wrapStandaloneCompletedExportResponse(response, c.req.raw.signal, () => {
        trackStandaloneWorkflowRunExportFinished(deps.trackingSink, actor, run, 'mp4', exportStartedAtMs, 'success');
      });
    }
    return response;
  });

  sub.get('/:slug/runs/:runId/export.zip', async (c) => {
    const blocked = authorize(c, readOnly);
    if (blocked) return blocked;
    const actor = c.get('actor');
    const run = await deps.store.getRun(actor, c.req.param('slug'), c.req.param('runId'));
    if (!run) return c.json({ code: 'NOT_FOUND', error: 'Run not found' }, 404);
    const exportStartedAtMs = Date.now();

    const includeParam = c.req.query('include') ?? 'final,clean,raw_clips,subs,cast';
    const includes = new Set(includeParam.split(',').map((s) => s.trim()).filter(Boolean));
    const folder = sanitizeArchiveSegment(run.title);
    const files: Record<string, Uint8Array> = {};

    const addArtifact = async (slot: string, name: string) => {
      const key = run.state.outputs[slot]?.storageKey;
      if (!key) return;
      const buf = await deps.storage.getObjectBuffer(key);
      if (buf) files[`${folder}/${name}`] = new Uint8Array(buf);
    };

    if (includes.has('final') || includes.has('film')) await addArtifact('final', 'final.mp4');
    if (includes.has('clean')) await addArtifact('clean', 'clean.mp4');
    if (includes.has('subs')) await addArtifact('subtitles', 'subtitles.srt');
    if (includes.has('cast')) await addArtifact('turnaround', 'turnaround.png');
    if (includes.has('raw_clips')) {
      for (const shot of run.state.shots ?? []) {
        await addArtifact(shot.slot, `clips/${shot.slot}.mp4`);
      }
    }
    if (run.state.plan) {
      files[`${folder}/storyboard.json`] = new TextEncoder().encode(JSON.stringify(run.state.plan, null, 2));
    }

    const zipped = zipSync(files, { level: 0 });
    const response = new Response(Buffer.from(zipped), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': buildAttachmentDisposition(`${folder}.zip`),
        'Content-Length': String(zipped.byteLength),
      },
    });
    if (c.req.method === 'GET') {
      return wrapStandaloneCompletedExportResponse(response, c.req.raw.signal, () => {
        trackStandaloneWorkflowRunExportFinished(
          deps.trackingSink,
          actor,
          run,
          'source_zip',
          exportStartedAtMs,
          'success',
        );
      });
    }
    return response;
  });
}
