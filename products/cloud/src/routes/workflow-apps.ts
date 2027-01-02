import { randomUUID } from 'node:crypto';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { MAX_DRAMA_SHOT_EDIT, type DramaShotEdit } from '../../shared/drama-ad-shot-edit.ts';
import type { DramaRetrySplit } from '../../shared/drama-ad-video.ts';
import { planDramaScript, validDramaRetryCut } from '../../shared/drama-ad-timeline.ts';
import {
  DRAMA_AD_MODEL_PRESETS,
  estimateDramaAdCost,
  workflowAppsApiPath,
  type WorkflowAppQueueScope,
  type WorkflowAppRunMode,
} from '../../shared/workflow-apps.ts';
import type { AuthEnv } from '../auth/middleware.ts';
import type { Model } from '../../shared/gateway.ts';
import type { AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { StoragePort } from '../contracts/storage.ts';
import type { Database } from '../db/client.ts';
import type { Logger } from '../infra/logger.ts';
import type { AssetLibraryService } from '../services/asset-library-service.ts';
import { findWorkspaceMediaRequest } from '../services/media-job-lookup.ts';
import { findDramaSceneJobId, type SceneRequestLookup } from '../services/workflow-app-drama-scene.ts';
import type { DramaVideoRetry } from '../services/workflow-app-drama-target.ts';
import { hasDramaReferences } from '../services/workflow-app-drama-references.ts';
import { parseReviewBatch, parseReviewEdit, parseReviewVersions } from './workflow-app-drama-review.ts';
import type { MediaJobPort } from './models.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import type { WorkUsableMilestoneService } from '../services/work-usable-milestones.ts';
import {
  WorkflowAppRunner,
  buildActorSnapshotFromAuth,
  buildInitialWorkflowRunState,
  hasLocalFfmpegBinary,
  resolveWorkflowAppV2Studio,
  type WorkflowAppAssetByteReader,
  type WorkflowAppLlmPort,
  type WorkflowAppRunnerDeps,
  type WorkflowAppStitchPort,
} from '../services/workflow-app-runner.ts';
import {
  DEFAULT_WORKSPACE_CONCURRENCY_LIMIT,
  WORKFLOW_APP_LIMITS,
  WORKFLOW_APP_QUEUE_SCOPES,
  WORKFLOW_APP_RUN_MODES,
  createPgWorkflowAppsStore,
  type WorkflowAppsStore,
} from '../services/workflow-apps-store.ts';
import {
  buildRunExportZipResponse,
  buildStoredZip,
  parseCreateAppInput,
  parseCreateBatchInput,
  readDramaProductPhoto,
  sanitizeZipFolderName,
  serveRunArtifactResponse,
  type WorkflowAppArtifactStorage,
  type WorkflowAppAssetStreamReader,
} from './workflow-apps-helpers.ts';
import {
  authorizeWorkspaceAssetAccess,
  createPrivateWorkspaceRouter,
  payloadTooLargeResponse,
  readJsonBody,
  readOptionalJsonBody,
  workspaceOwner,
  type WorkspaceRouteAuthOptions,
} from './workspace-route-helpers.ts';

export { buildStoredZip, sanitizeZipFolderName };

export interface WorkflowAppRoutesDeps {
  readonly store: WorkflowAppsStore;
  readonly runner: WorkflowAppRunner;
  readonly findSceneRequest?: SceneRequestLookup;
  readonly resolveProducts?: WorkflowAppRunnerDeps['resolveProducts'];
  readonly assets?: Pick<AssetLibraryService, 'createUploadTicket' | 'abortUploadTicket'>;
  readonly storage?: WorkflowAppArtifactStorage & Partial<Pick<StoragePort, 'putObject'>>;
  readonly readAssetBytes?: WorkflowAppAssetByteReader;
  readonly openAssetStream?: WorkflowAppAssetStreamReader;
  readonly concurrencyLimit?: number;
  readonly cloudTracking?: CloudTrackingHandle;
  readonly workUsableMilestones?: WorkUsableMilestoneService;
  readonly getAuth?: (c: Context) => AuthContext | undefined;
}

function emitWorkflowRunsCreated(
  deps: Pick<WorkflowAppRoutesDeps, 'cloudTracking' | 'workUsableMilestones'>,
  auth: AuthContext,
  slug: string,
  batchId: string,
  runs: readonly { runId: string }[],
  createMode: 'brief' | 'remix',
  sourceWorkId?: string,
): void {
  const studio = resolveWorkflowAppV2Studio(slug);
  const accountId = auth.appUserId ?? auth.userId;
  for (const run of runs) {
    try {
      void Promise.resolve(
        deps.workUsableMilestones?.recordWorkCreated({
          workId: run.runId,
          workType: 'motion',
          studio,
          authorAccountId: accountId,
          workspaceId: auth.externalWorkspaceId ?? null,
          createMode,
          ...(sourceWorkId ? { sourceWorkId } : {}),
        }),
      ).catch(() => {});
    } catch {
      // fail-open: milestone persistence must never break persisted run creation
    }
    try {
      deps.cloudTracking?.trackWorkCreated(
        {
          accountId,
          workspaceId: auth.externalWorkspaceId ?? null,
          workspaceType: auth.workspaceType ?? 'personal',
          email: auth.email ?? null,
          studio,
          workType: 'motion',
          surface: 'cloud_web',
          traceId: batchId,
        },
        {
          work_id: run.runId,
          create_mode: createMode,
          ...(createMode === 'remix' && sourceWorkId ? { source_work_id: sourceWorkId } : {}),
          caller: 'user',
        },
      );
    } catch {
      // fail-open: analytics failures must never fail persisted run creation
    }
  }
}

function wrapCompletedExportResponse(
  res: Response,
  signal: AbortSignal,
  onCompleted: () => void,
): Response {
  const invokeSafe = () => {
    if (signal.aborted) return;
    try {
      onCompleted();
    } catch {
      // fail-open: export analytics must never break completed downloads
    }
  };
  if (!res.body) {
    invokeSafe();
    return res;
  }
  const reader = res.body.getReader();
  let cancelled = false;
  let failed = false;
  let finished = false;
  const trackedBody = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          if (!finished && !cancelled && !failed) {
            finished = true;
            invokeSafe();
          }
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        failed = true;
        controller.error(error);
      }
    },
    async cancel(reason) {
      cancelled = true;
      await reader.cancel(reason).catch(() => {});
    },
  });
  return new Response(trackedBody, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

/**
 * Hono routes mounted at `/motion-api/apps`.
 * Every run and batch is persisted in PostgreSQL and driven by `WorkflowAppRunner` on the server,
 * so closing or refreshing the browser never interrupts an active 24h batch.
 */
export function createWorkflowAppRoutes(deps: WorkflowAppRoutesDeps): Hono {
  const app = createPrivateWorkspaceRouter();
  const authorize = (c: Context, options: WorkspaceRouteAuthOptions) =>
    authorizeWorkspaceAssetAccess(c, deps.getAuth, options);
  const readOnly = { write: false } as const;
  const writeMeta = { write: true } as const;
  const writeBillable = { write: true, requireMediaGenerate: true, verifySessionOwner: true } as const;

  // A teammate can act on an existing run. Check their own access, in addition
  // to the runner rechecking the creator's access when submitting generation.
  async function checkRunProduct(auth: AuthContext, slug: string, runId: string, videoOnly: boolean, retry?: DramaVideoRetry) {
    const run = await deps.store.getRun(workspaceOwner(auth), slug, runId);
    if (!run || (!videoOnly && !hasDramaReferences(run.input) && run.input.aspectRatio !== '16:9')) return;
    const found = await deps.store.getApp(slug, auth.workspaceId);
    if (!found) throw new CloudError('NOT_FOUND', 'Workflow app not found', { status: 404 });
    if (videoOnly) {
      if (retry?.retrySplits && found.orchestratorKind !== 'drama_ad') {
        throw new CloudError('INVALID_ARGUMENT', 'Only drama clips can be split.', { status: 400 });
      }
      const videoModel = retry?.videoModel;
      const selected = videoModel ? { ...run, input: { ...run.input, videoModel } } : run;
      await deps.runner.preflightVideos(auth, found, [selected], retry);
    } else {
      await deps.runner.preflightProducts(auth, found, [run.input]);
    }
  }

  app.get('/', async (c) => {
    const auth = authorize(c, readOnly);
    const apps = await deps.store.listApps(auth.workspaceId);
    return c.json({ apps }, 200);
  });

  app.post('/', bodyLimit({ maxSize: 256 * 1024, onError: payloadTooLargeResponse }), async (c) => {
    const auth = authorize(c, writeMeta);
    const input = parseCreateAppInput(await readJsonBody(c));
    const created = await deps.store.createApp(workspaceOwner(auth), input);
    return c.json({ app: created, sharePath: `/apps/${created.slug}` }, 201);
  });

  app.get('/:slug', async (c) => {
    const auth = authorize(c, readOnly);
    const slug = c.req.param('slug');
    const found = await deps.store.getApp(slug, auth.workspaceId);
    if (!found) throw new CloudError('NOT_FOUND', `Workflow app "${slug}" not found`, { status: 404 });
    return c.json({ app: found }, 200);
  });

  app.get('/:slug/bootstrap', async (c) => {
    const auth = authorize(c, readOnly);
    const slug = c.req.param('slug');
    const found = await deps.store.getApp(slug, auth.workspaceId);
    if (!found) throw new CloudError('NOT_FOUND', `Workflow app "${slug}" not found`, { status: 404 });
    const [runs, activeRuns] = await Promise.all([
      deps.store.listRuns(workspaceOwner(auth), slug, { limit: WORKFLOW_APP_LIMITS.maxRunsListed, scope: 'team' }),
      deps.store.countActiveWorkspaceRuns(auth.workspaceId),
    ]);
    const startOfDayMs = new Date().setHours(0, 0, 0, 0);
    const todayCompleted = runs.filter((r) => r.status === 'succeeded' && r.updatedAtMs >= startOfDayMs).length;
    return c.json(
      {
        bootstrap: {
          ...(found.orchestratorKind === 'drama_ad' && { dramaImageReview: true, dramaReferenceTargets: true }),
          workspaceId: auth.workspaceId,
          userId: auth.userId,
          role: auth.role,
          concurrencyLimit: deps.concurrencyLimit ?? DEFAULT_WORKSPACE_CONCURRENCY_LIMIT,
          activeRuns,
          todayCompleted,
          modelPresets: DRAMA_AD_MODEL_PRESETS,
        },
      },
      200,
    );
  });

  app.post('/drama-ad/scene', bodyLimit({ maxSize: 128 * 1024, onError: payloadTooLargeResponse }), async c => {
    const auth = authorize(c, writeBillable);
    const body = await readJsonBody(c);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new CloudError('INVALID_ARGUMENT', 'Expected a scene image request.', { status: 400 });
    }
    const order = body as Record<string, unknown>;
    return c.json(await deps.runner.sceneImage(auth, { order }), 202);
  });

  app.get('/drama-ad/scene/requests/:requestId', async c => {
    const auth = authorize(c, readOnly);
    const jobId = await findDramaSceneJobId(deps.findSceneRequest, auth, c.req.param('requestId'));
    if (!jobId) return c.json({ state: 'unknown', jobId: '' });
    return c.json(await deps.runner.sceneImage(auth, { jobId }));
  });

  app.get('/drama-ad/scene/:jobId', async c => {
    const auth = authorize(c, readOnly);
    return c.json(await deps.runner.sceneImage(auth, { jobId: c.req.param('jobId') }));
  });

  // Same-origin fallback for a failed direct PUT. Only stage a fresh ticket.
  // The normal asset confirmation and media ingestion pipeline still owns validation and commit.
  app.post('/drama-ad/product-photo', async (c) => {
    const auth = authorize(c, writeMeta);
    if (!deps.assets || !deps.storage?.putObject) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Product photo upload unavailable.', { status: 503 });
    }
    const { filename, mimeType, buffer } = await readDramaProductPhoto(c.req.raw);
    const requestId = randomUUID();
    const ticket = await deps.assets.createUploadTicket(auth, {
      purpose: 'library_asset', filename, mimeType, sizeBytes: buffer.byteLength, expectedModality: 'image', requestId,
    });
    try {
      await deps.storage.putObject(ticket.s3StagingKey, buffer, mimeType, buffer.byteLength);
    } catch (error) {
      let cause = error;
      try {
        await deps.assets.abortUploadTicket(auth, ticket.uploadId);
      } catch (abortError) {
        cause = new AggregateError([error, abortError], 'Product photo staging and ticket cleanup failed.');
      }
      throw new CloudError('STORAGE_ERROR', 'Failed to upload product photo.', { status: 503, cause });
    }
    return c.json({ uploadId: ticket.uploadId, requestId }, 201);
  });

  app.post('/:slug/estimate', bodyLimit({ maxSize: 32 * 1024, onError: payloadTooLargeResponse }), async (c) => {
    const auth = authorize(c, readOnly);
    const slug = c.req.param('slug');
    const found = await deps.store.getApp(slug, auth.workspaceId);
    if (!found) throw new CloudError('NOT_FOUND', `Workflow app "${slug}" not found`, { status: 404 });
    const body = await readOptionalJsonBody(c);
    const mode: WorkflowAppRunMode =
      typeof body.mode === 'string' && (WORKFLOW_APP_RUN_MODES as readonly string[]).includes(body.mode)
        ? (body.mode as WorkflowAppRunMode)
        : 'confirm_turnaround';
    const count = typeof body.count === 'number' && Number.isFinite(body.count) ? body.count : 1;
    const modelPresetId = typeof body.modelPresetId === 'string' ? body.modelPresetId : undefined;
    const sceneCount = body.sceneCount === undefined ? 0 : body.sceneCount;
    if (typeof sceneCount !== 'number' || !Number.isSafeInteger(sceneCount) || sceneCount < 0 || sceneCount > count) {
      throw new CloudError('INVALID_ARGUMENT', 'Specify at most one scene per script.', { status: 400 });
    }
    return c.json({ estimate: estimateDramaAdCost({ modelPresetId, mode, count, sceneCount }) }, 200);
  });

  app.get('/:slug/runs', async (c) => {
    const auth = authorize(c, readOnly);
    const slug = c.req.param('slug');
    const found = await deps.store.getApp(slug, auth.workspaceId);
    if (!found) throw new CloudError('NOT_FOUND', `Workflow app "${slug}" not found`, { status: 404 });
    const limitParam = Number(c.req.query('limit') ?? 50);
    const limit = Number.isFinite(limitParam) ? limitParam : 50;
    const rawScope = c.req.query('scope');
    const scope: WorkflowAppQueueScope =
      rawScope && (WORKFLOW_APP_QUEUE_SCOPES as readonly string[]).includes(rawScope)
        ? (rawScope as WorkflowAppQueueScope)
        : 'team';
    const runs = await deps.store.listRuns(workspaceOwner(auth), slug, { limit, scope });
    return c.json({ runs }, 200);
  });

  app.post('/:slug/runs', bodyLimit({ maxSize: 2 * 1024 * 1024, onError: payloadTooLargeResponse }), async (c) => {
    const auth = authorize(c, writeBillable);
    const slug = c.req.param('slug');
    const found = await deps.store.getApp(slug, auth.workspaceId);
    if (!found) throw new CloudError('NOT_FOUND', `Workflow app "${slug}" not found`, { status: 404 });

    const { mode, items: requestedItems } = parseCreateBatchInput(await readJsonBody(c));
    // Resolve the default per script for non-Studio clients too. Reject an impossible
    // explicit lock before creating any billable work in the batch.
    const items = requestedItems.map((item, i) => {
      if (found.orchestratorKind !== 'drama_ad' || !item.script) {
        if (item.aspectRatio) {
          throw new CloudError('INVALID_ARGUMENT', 'Choosing a video aspect ratio requires a drama script.', { status: 400 });
        }
        if (item.visualRequirements || item.visualReferences?.length || item.generateScene) {
          throw new CloudError('INVALID_ARGUMENT', `items[${i}] requires a drama script for visual direction`, { status: 400 });
        }
        if (item.productReference || item.sceneReference) {
          throw new CloudError('INVALID_ARGUMENT', `items[${i}] requires a drama script for a reference image`, { status: 400 });
        }
        if (item.adaptedDurationsSec) {
          throw new CloudError('INVALID_ARGUMENT', 'Clip adaptation requires a drama script.', { status: 400 });
        }
        if (item.timingMode === 'original') {
          throw new CloudError('INVALID_ARGUMENT', `items[${i}] requires a timed drama script`, { status: 400 });
        }
        return item;
      }
      try {
        const { timingMode } = planDramaScript(item.script, found.config.dramaAd?.shotCount, item.timingMode);
        if (item.adaptedDurationsSec && timingMode !== 'smart') {
          throw new Error('Adapted clip estimates require smart timing.');
        }
        return { ...item, timingMode };
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'Invalid section durations';
        throw new CloudError('INVALID_ARGUMENT', `items[${i}].timingMode: ${reason}`, { status: 400 });
      }
    });
    await deps.runner.preflightSubmission(auth, found, items);
    const batchId = `batch_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const actorSnapshot = buildActorSnapshotFromAuth(auth);

    const createdRuns = await deps.store.createRuns(
      workspaceOwner(auth),
      items.map((item) => ({
        batchId,
        appSlug: slug,
        title: item.title,
        mode,
        input: item,
        state: buildInitialWorkflowRunState(found, mode),
        actorSnapshot,
      })),
    );

    emitWorkflowRunsCreated(deps, auth, slug, batchId, createdRuns, 'brief');
    deps.runner.nudge();
    return c.json({ batchId, runs: createdRuns }, 201);
  });

  app.post('/:slug/runs/approve-batch', bodyLimit({ maxSize: 64 * 1024, onError: payloadTooLargeResponse }), async (c) => {
    const auth = authorize(c, writeBillable);
    const slug = c.req.param('slug');
    const found = await deps.store.getApp(slug, auth.workspaceId);
    if (!found) throw new CloudError('NOT_FOUND', `Workflow app "${slug}" not found`, { status: 404 });
    const body = await readOptionalJsonBody(c);
    const runIds = Array.isArray(body.runIds)
      ? body.runIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : undefined;
    const feedback = typeof body.feedback === 'string' ? body.feedback : undefined;
    if (body.runIds !== undefined && (!runIds?.length || runIds.length !== (body.runIds as unknown[]).length)) {
      throw new CloudError('INVALID_ARGUMENT', 'Select the runs to approve.', { status: 400 });
    }
    const runs = await deps.store.confirmRunsBatch(workspaceOwner(auth), slug, runIds, feedback,
      targets => deps.runner.preflightVideos(auth, found, targets), parseReviewBatch(body.reviewVersions));
    if (runs.length > 0) deps.runner.nudge();
    return c.json({ approvedCount: runs.length, runs }, 200);
  });

  app.get('/:slug/runs/:runId', async (c) => {
    const auth = authorize(c, readOnly);
    const run = await deps.store.getRun(workspaceOwner(auth), c.req.param('slug'), c.req.param('runId'));
    if (!run) throw new CloudError('NOT_FOUND', 'Workflow run not found', { status: 404 });
    return c.json({ run }, 200);
  });

  app.post('/drama-ad/runs/:runId/rename', bodyLimit({ maxSize: 4096, onError: payloadTooLargeResponse }), async c => {
    const auth = authorize(c, { ...writeMeta, verifySessionOwner: true });
    const { title } = await readOptionalJsonBody(c);
    if (typeof title !== 'string' || !title.trim() || title.trim().length > WORKFLOW_APP_LIMITS.maxTitleChars) {
      throw new CloudError('INVALID_ARGUMENT', 'Enter a valid task name.', { status: 400 });
    }
    const run = await deps.store.renameRun(workspaceOwner(auth), 'drama-ad', c.req.param('runId'), title.trim());
    if (!run) throw new CloudError('NOT_FOUND', 'Workflow run not found', { status: 404 });
    return c.json({ run });
  });

  app.post('/:slug/runs/:runId/confirm', bodyLimit({ maxSize: 64 * 1024, onError: payloadTooLargeResponse }), async (c) => {
    const auth = authorize(c, writeBillable);
    const body = await readOptionalJsonBody(c);
    const feedback = typeof body.feedback === 'string' ? body.feedback : undefined;
    await checkRunProduct(auth, c.req.param('slug'), c.req.param('runId'), true);
    const updated = await deps.store.confirmRunCheckpoint(
      workspaceOwner(auth),
      c.req.param('slug'),
      c.req.param('runId'),
      feedback,
      parseReviewVersions(body.reviewVersions),
    );
    if (!updated) throw new CloudError('NOT_FOUND', 'Workflow run not found', { status: 404 });
    deps.runner.nudge();
    return c.json({ run: updated }, 200);
  });

  async function reviewImage(
    c: Context, auth: AuthContext, runId: string, body: Record<string, unknown>, legacyNote?: string,
  ) {
    const owner = workspaceOwner(auth);
    const run = await deps.store.getRun(owner, 'drama-ad', runId);
    const found = await deps.store.getApp('drama-ad', auth.workspaceId);
    // Studio exposes versioned image editing only to the creator. The legacy
    // single-cast reroll remains a shared workspace action.
    if (!run || (legacyNote === undefined && run.userId !== owner.userId) || found?.orchestratorKind !== 'drama_ad') {
      throw new CloudError('NOT_FOUND', 'Workflow run not found', { status: 404 });
    }
    // The older UI confirms a single cast reroll in its charge dialog. Treat a
    // supplied change as an edit of this exact revision, including its asset checks.
    if (legacyNote !== undefined && (run.state.scene || run.input.generateScene)) {
      throw new CloudError('VERSION_CONFLICT', 'Use versioned image review for this run.', { status: 409 });
    }
    const edit = parseReviewEdit(legacyNote !== undefined ? {
      action: 'regenerate', target: 'turnaround', version: body.version,
      mode: legacyNote ? 'adjust' : 'regenerate', feedback: legacyNote, confirmed: body.confirmed,
    } : body);
    const mime = await deps.runner.preflightReviewImage(auth, found, run, edit);
    const updated = await deps.store.reviewImage(owner, 'drama-ad', runId, edit, mime);
    if (!updated) throw new CloudError('NOT_FOUND', 'Workflow run not found', { status: 404 });
    if (updated.status === 'running') deps.runner.nudge();
    return c.json({ run: updated }, 200);
  }

  app.post('/drama-ad/runs/:runId/review-image', bodyLimit({ maxSize: 64 * 1024, onError: payloadTooLargeResponse }), async c =>
    reviewImage(c, authorize(c, writeBillable), c.req.param('runId'), await readOptionalJsonBody(c)));

  app.post('/:slug/runs/:runId/reroll-cast', bodyLimit({ maxSize: 64 * 1024, onError: payloadTooLargeResponse }), async (c) => {
    const auth = authorize(c, writeBillable);
    const body = await readOptionalJsonBody(c);
    const adjustPrompt =
      typeof body.adjustPrompt === 'string'
        ? body.adjustPrompt
        : typeof body.feedback === 'string'
          ? body.feedback
          : undefined;
    if (c.req.param('slug') === 'drama-ad' && (adjustPrompt?.trim() || body.version !== undefined)) {
      return reviewImage(c, auth, c.req.param('runId'), body, adjustPrompt?.trim() ?? '');
    }
    await checkRunProduct(auth, c.req.param('slug'), c.req.param('runId'), false);
    const updated = await deps.store.rerollTurnaround(
      workspaceOwner(auth),
      c.req.param('slug'),
      c.req.param('runId'),
      adjustPrompt,
    );
    if (!updated) throw new CloudError('NOT_FOUND', 'Workflow run not found', { status: 404 });
    deps.runner.nudge();
    return c.json({ run: updated }, 200);
  });

  app.post(
    '/:slug/runs/:runId/shots/:shotIndex/reroll',
    bodyLimit({ maxSize: 64 * 1024, onError: payloadTooLargeResponse }),
    async (c) => {
      const auth = authorize(c, writeBillable);
      const shotIndex = Number(c.req.param('shotIndex'));
      if (!Number.isInteger(shotIndex) || shotIndex < 1 || shotIndex > 12) {
        throw new CloudError('INVALID_ARGUMENT', 'shotIndex must be an integer between 1 and 12', { status: 400 });
      }
      const body = await readOptionalJsonBody(c);
      const adjustPrompt = typeof body.adjustPrompt === 'string' ? body.adjustPrompt : undefined;
      const rawVideoModel = typeof body.videoModel === 'string' ? body.videoModel.trim().slice(0, 120) : '';
      const videoModel = rawVideoModel || undefined;
      const retryAllFailed = body.retryAllFailed === true;
      let shotEdit: DramaShotEdit | undefined;
      if (body.shotEdit !== undefined) {
        const edit = body.shotEdit as Partial<DramaShotEdit> | null;
        if (!edit || retryAllFailed || body.adjustPrompt !== undefined || typeof edit.prompt !== 'string' ||
          !edit.prompt.trim() || edit.prompt.length > MAX_DRAMA_SHOT_EDIT || edit.prompt.includes('\0') ||
          typeof edit.slot !== 'string' || !edit.slot || typeof edit.version !== 'number' ||
          !Number.isSafeInteger(edit.version) || edit.version < 1 || typeof edit.turnaroundVersion !== 'number' ||
          !Number.isSafeInteger(edit.turnaroundVersion) || edit.turnaroundVersion < 1) {
          throw new CloudError('INVALID_ARGUMENT', 'Invalid clip prompt or version. Review this clip before retrying.', { status: 400 });
        }
        shotEdit = { prompt: edit.prompt.trim(), slot: edit.slot, version: edit.version, turnaroundVersion: edit.turnaroundVersion };
      }
      let expectedFailedClips: string[] | undefined;
      if (body.expectedFailedClips !== undefined) {
        const keys = body.expectedFailedClips;
        if (!retryAllFailed || !Array.isArray(keys) || !keys.length || keys.length > 12 ||
          !keys.every(key => typeof key === 'string')) {
          throw new CloudError('INVALID_ARGUMENT', 'Invalid failed clip list', { status: 400 });
        }
        expectedFailedClips = keys;
      }
      let retrySplits: DramaRetrySplit[] | undefined;
      if (body.retrySplits !== undefined) {
        const requested = body.retrySplits;
        if (!retryAllFailed || !videoModel || !expectedFailedClips || !Array.isArray(requested) ||
            !requested.length || requested.length > 6 || !requested.every(s =>
              s && Number.isInteger(s.index) && validDramaRetryCut(s.firstSec))) {
          throw new CloudError('INVALID_ARGUMENT', 'Invalid split retry request', { status: 400 });
        }
        retrySplits = requested.map(({ index, firstSec }) => ({ index, firstSec }));
      }
      await checkRunProduct(auth, c.req.param('slug'), c.req.param('runId'), true, {
        videoModel, shotIndex, retryAllFailed, retrySplits, editingPrompt: Boolean(shotEdit),
      });
      const updated = await deps.store.rerollShot(
        workspaceOwner(auth),
        c.req.param('slug'),
        c.req.param('runId'),
        shotIndex,
        adjustPrompt,
        videoModel || retryAllFailed || shotEdit
          ? { videoModel, retryAllFailed, expectedFailedClips, retrySplits, shotEdit }
          : undefined,
      );
      if (!updated) throw new CloudError('NOT_FOUND', 'Workflow run not found', { status: 404 });
      deps.runner.nudge();
      return c.json({ run: updated }, 200);
    },
  );

  app.post('/:slug/runs/:runId/recover-clips', async (c) => {
    const auth = authorize(c, writeBillable);
    const updated = await deps.store.recoverClips(workspaceOwner(auth), c.req.param('slug'), c.req.param('runId'));
    if (!updated) throw new CloudError('NOT_FOUND', 'Workflow run not found', { status: 404 });
    deps.runner.nudge();
    return c.json({ run: updated }, 200);
  });

  app.post('/:slug/runs/:runId/retry-stitch', async (c) => {
    const auth = authorize(c, writeBillable);
    const updated = await deps.store.retryStitch(workspaceOwner(auth), c.req.param('slug'), c.req.param('runId'));
    if (!updated) throw new CloudError('NOT_FOUND', 'Workflow run not found', { status: 404 });
    deps.runner.nudge();
    return c.json({ run: updated }, 200);
  });

  app.post(
    '/:slug/runs/:runId/clone-variants',
    bodyLimit({ maxSize: 64 * 1024, onError: payloadTooLargeResponse }),
    async (c) => {
      const auth = authorize(c, writeBillable);
      const slug = c.req.param('slug');
      const found = await deps.store.getApp(slug, auth.workspaceId);
      if (!found) throw new CloudError('NOT_FOUND', `Workflow app "${slug}" not found`, { status: 404 });
      const source = await deps.store.getRun(workspaceOwner(auth), slug, c.req.param('runId'));
      if (!source) throw new CloudError('NOT_FOUND', 'Source workflow run not found', { status: 404 });

      const body = await readOptionalJsonBody(c);
      const rawCount = typeof body.count === 'number' && Number.isFinite(body.count) ? Math.floor(body.count) : 3;
      const count = Math.max(1, Math.min(WORKFLOW_APP_LIMITS.maxCloneVariants, rawCount));
      const scenes = Array.isArray(body.scenes)
        ? body.scenes.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim())
        : [];
      const personas = Array.isArray(body.personas)
        ? body.personas.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim())
        : [];
      const mode: WorkflowAppRunMode =
        typeof body.mode === 'string' && (WORKFLOW_APP_RUN_MODES as readonly string[]).includes(body.mode)
          ? (body.mode as WorkflowAppRunMode)
          : 'auto';

      await deps.runner.preflightSubmission(auth, found, [source.input]);
      const batchId = `clone_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
      const actorSnapshot = buildActorSnapshotFromAuth(auth);
      const variantParams = Array.from({ length: count }, (_, idx) => {
        const scene = scenes.length ? scenes[idx % scenes.length] : undefined;
        const persona = personas.length ? personas[idx % personas.length] : undefined;
        const variantLabel = `Variant #${idx + 1}${scene ? ' (' + scene + ')' : ''}`;
        const direction = [
          source.input.adaptationNote,
          scene && `Replace setting with "${scene}".`,
          persona && `Replace persona with "${persona}".`,
        ].filter(Boolean).join('\n');
        if (direction.length > WORKFLOW_APP_LIMITS.maxNoteChars) {
          throw new CloudError('INVALID_ARGUMENT', 'Combined adaptation notes exceed the character limit.', { status: 400 });
        }
        const nextTitle = `${source.title} · #${idx + 1}${scene ? ' ' + scene : ''}`.slice(0, WORKFLOW_APP_LIMITS.maxTitleChars);
        return {
          batchId,
          appSlug: slug,
          title: nextTitle,
          mode,
          input: {
            ...source.input,
            title: nextTitle,
            ...(direction && { adaptationNote: direction }),
            clonedFromRunId: source.runId,
            variantLabel,
          },
          state: buildInitialWorkflowRunState(found, mode),
          actorSnapshot,
        };
      });

      const runs = await deps.store.createRuns(workspaceOwner(auth), variantParams);
      emitWorkflowRunsCreated(deps, auth, slug, batchId, runs, 'remix', source.runId);
      deps.runner.nudge();
      return c.json({ batchId, runs }, 201);
    },
  );

  app.post('/:slug/runs/:runId/cancel', async (c) => {
    const auth = authorize(c, writeBillable);
    const slug = c.req.param('slug');
    const runId = c.req.param('runId');
    const existing = await deps.store.getRun(workspaceOwner(auth), slug, runId);
    if (!existing) throw new CloudError('NOT_FOUND', 'Workflow run not found', { status: 404 });
    const cancelled = await deps.store.cancelRun(workspaceOwner(auth), slug, runId);
    if (!cancelled) {
      throw new CloudError('VERSION_CONFLICT', `Run ${runId} is already ${existing.status}`, { status: 409 });
    }
    await deps.runner.cancelInFlightMediaJobs(auth, cancelled);
    return c.json({ run: cancelled }, 200);
  });

  app.on(['GET', 'HEAD'], '/:slug/runs/:runId/export.zip', async (c) => {
    const startedAt = Date.now();
    const auth = authorize(c, readOnly);
    const run = await deps.store.getRun(workspaceOwner(auth), c.req.param('slug'), c.req.param('runId'));
    if (!run) throw new CloudError('NOT_FOUND', 'Workflow run not found', { status: 404 });
    const res = await buildRunExportZipResponse(c, auth, run, deps);
    if (c.req.method === 'GET' && res.status === 200 && deps.cloudTracking) {
      const studio = resolveWorkflowAppV2Studio(run.appSlug);
      const exportId = randomUUID();
      return wrapCompletedExportResponse(res, c.req.raw.signal, () => {
        deps.cloudTracking?.trackExportFinished(
          {
            accountId: auth.appUserId ?? auth.userId,
            workspaceId: auth.externalWorkspaceId ?? null,
            workspaceType: auth.workspaceType ?? 'personal',
            email: auth.email ?? null,
            studio,
            workType: 'motion',
            surface: 'cloud_web',
            traceId: exportId,
          },
          {
            export_id: exportId,
            attempt_no: 1,
            work_id: run.runId,
            format: 'source_zip',
            has_manual_edit: false,
            caller: 'user',
            outcome: 'success',
            duration_ms: Math.max(0, Date.now() - startedAt),
          },
        );
      });
    }
    return res;
  });

  app.on(['GET', 'HEAD'], '/:slug/runs/:runId/artifacts/:slot', async (c) => {
    const startedAt = Date.now();
    const auth = authorize(c, readOnly);
    const slot = c.req.param('slot');
    const download = c.req.query('download') === '1';
    const run = await deps.store.getRun(workspaceOwner(auth), c.req.param('slug'), c.req.param('runId'));
    if (!run) throw new CloudError('NOT_FOUND', 'Workflow run not found', { status: 404 });
    const res = await serveRunArtifactResponse(c, run, slot, download, deps.storage);
    if (
      c.req.method === 'GET' &&
      download &&
      res.status === 200 &&
      deps.cloudTracking &&
      (slot === 'final' || slot === 'clean' || slot === 'rough_cut')
    ) {
      const studio = resolveWorkflowAppV2Studio(run.appSlug);
      const exportId = randomUUID();
      return wrapCompletedExportResponse(res, c.req.raw.signal, () => {
        deps.cloudTracking?.trackExportFinished(
          {
            accountId: auth.appUserId ?? auth.userId,
            workspaceId: auth.externalWorkspaceId ?? null,
            workspaceType: auth.workspaceType ?? 'personal',
            email: auth.email ?? null,
            studio,
            workType: 'motion',
            surface: 'cloud_web',
            traceId: exportId,
          },
          {
            export_id: exportId,
            attempt_no: 1,
            work_id: run.runId,
            format: 'mp4',
            has_manual_edit: false,
            caller: 'user',
            outcome: 'success',
            duration_ms: Math.max(0, Date.now() - startedAt),
          },
        );
      });
    }
    return res;
  });

  return app;
}

export interface MountWorkflowAppRoutesDeps {
  readonly authenticate: MiddlewareHandler<AuthEnv>;
  readonly db: Database;
  readonly mediaJobs: Pick<MediaJobPort, 'submitGeneration' | 'getJob' | 'cancelJob'>;
  readonly assets?: WorkflowAppRoutesDeps['assets'];
  readonly resolveProducts?: WorkflowAppRunnerDeps['resolveProducts'];
  readonly listModels?: (auth: AuthContext) => Promise<readonly Model[]>;
  readonly storage?: Pick<StoragePort, 'putObject'> & WorkflowAppArtifactStorage;
  readonly readAssetBytes?: WorkflowAppAssetByteReader;
  readonly openAssetStream?: WorkflowAppAssetStreamReader;
  readonly concurrencyLimit?: number;
  readonly logger?: Logger;
  readonly cloudTracking?: CloudTrackingHandle;
  readonly workUsableMilestones?: WorkUsableMilestoneService;
  readonly store?: WorkflowAppsStore;
  readonly llm?: WorkflowAppLlmPort;
  readonly stitcher?: WorkflowAppStitchPort;
  readonly startBackgroundLoop?: boolean;
}

export function mountWorkflowAppRoutes(
  app: Hono<AuthEnv>,
  deps: MountWorkflowAppRoutesDeps,
): { readonly store: WorkflowAppsStore; readonly runner: WorkflowAppRunner; readonly stopRunner: () => Promise<void> } {
  const store = deps.store ?? createPgWorkflowAppsStore(deps.db);
  const concurrencyLimit = deps.concurrencyLimit ?? DEFAULT_WORKSPACE_CONCURRENCY_LIMIT;
  // Stateless `api` containers omit ffmpeg; hand off Stage 2B (`stitch`) to `worker-media` when unavailable locally.
  const canStitchLocally = Boolean(deps.stitcher) || hasLocalFfmpegBinary();
  const runner = new WorkflowAppRunner({
    store,
    mediaJobs: deps.mediaJobs,
    listModels: deps.listModels,
    resolveProducts: deps.resolveProducts,
    storage: deps.storage,
    readAssetBytes: deps.readAssetBytes,
    llm: deps.llm,
    stitcher: deps.stitcher,
    logger: deps.logger,
    cloudTracking: deps.cloudTracking,
    workUsableMilestones: deps.workUsableMilestones,
    concurrencyLimit,
    ...(canStitchLocally ? {} : { excludeSteps: ['stitch'] }),
  });

  const root = workflowAppsApiPath();
  app.use(root, deps.authenticate);
  app.use(`${root}/*`, deps.authenticate);
  app.route(
    root,
    createWorkflowAppRoutes({
      store,
      runner,
      findSceneRequest: (workspaceId, key) => findWorkspaceMediaRequest(deps.db, workspaceId, key),
      assets: deps.assets,
      resolveProducts: deps.resolveProducts,
      storage: deps.storage,
      readAssetBytes: deps.readAssetBytes,
      openAssetStream: deps.openAssetStream,
      concurrencyLimit,
      cloudTracking: deps.cloudTracking,
      workUsableMilestones: deps.workUsableMilestones,
    }),
  );

  const stopRunner = deps.startBackgroundLoop ? runner.startLoop() : async () => {};
  return { store, runner, stopRunner };
}
