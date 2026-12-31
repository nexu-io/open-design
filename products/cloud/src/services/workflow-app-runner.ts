import { templateTimeline } from '../../shared/drama-ad-template.ts';
import { checkUnquotedFeed } from './workflow-app-drama-template.ts';
import { dramaScene } from './workflow-app-drama-scene.ts';
import { checkedTargetDurations, preflightVideoTiming, type DramaVideoRetry } from './workflow-app-drama-target.ts';
import { createHash, randomUUID } from 'node:crypto';
import {
  workflowAssetContentPath,
  type DramaReviewImageEdit,
  type WorkflowAppArtifactRecord,
  type WorkflowAppAtomicStepSpec,
  type WorkflowAppDefinition,
  type WorkflowAppRunInput,
  type WorkflowAppRunRecord,
  type WorkflowAppStepStatus,
} from '../../shared/workflow-apps.ts';
import type { Model } from '../../shared/gateway.ts';
import type { AuthContext } from '../contracts/auth.ts';
import type { StoragePort } from '../contracts/storage.ts';
import type { Logger } from '../infra/logger.ts';
import type { MediaJobPort } from '../routes/models.ts';
import { prepareDramaImage } from './workflow-app-drama-images.ts';
import { hasDramaReferences, preflightReferences, resolveImages, validateDramaCasts } from './workflow-app-drama-references.ts';
import { failUnsubmittedImageEdit, reviewReplacement, updateReviewImage } from './workflow-app-drama-review.ts';
import { advanceDramaAdRun, dramaAdConfig, checkDramaLandscape, preflightDramaProducts, type ResolveDramaProducts } from './workflow-app-drama-ad.ts';
import {
  DEFAULT_DRAMA_AD_CONFIG,
  authFromSnapshot,
  buildActorSnapshotFromAuth,
  buildInitialWorkflowRunState,
  buildSrtFromBeats,
  compileDramaAdPlanFallback,
  createDefaultWorkflowAppLlmPort,
  parseMediaJobPayload,
  renderPromptTemplate,
  resolveLiveImageModel,
  runArtifactUrl,
  upsertStep,
  upsertTrace,
  type WorkflowAppAssetByteReader,
  type WorkflowAppLlmPort,
} from './workflow-app-runner-helpers.ts';
import {
  createFfmpegWorkflowAppStitcher,
  hasLocalFfmpegBinary,
  type WorkflowAppStitchPort,
  type WorkflowAppStitchResult,
} from './workflow-app-stitcher.ts';
import {
  DEFAULT_WORKSPACE_CONCURRENCY_LIMIT,
  type ClaimWorkflowRunOptions,
  type ClaimedWorkflowAppRun,
  type WorkflowAppsStore,
} from './workflow-apps-store.ts';

export {
  buildActorSnapshotFromAuth,
  buildInitialWorkflowRunState,
  buildSrtFromBeats,
  compileDramaAdPlanFallback,
  createDefaultWorkflowAppLlmPort,
  createFfmpegWorkflowAppStitcher,
  hasLocalFfmpegBinary,
  type WorkflowAppAssetByteReader,
  type WorkflowAppLlmPort,
  type WorkflowAppStitchPort,
  type WorkflowAppStitchResult,
};

import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import type { WorkUsableMilestoneService } from './work-usable-milestones.ts';
import type { V2Studio } from '../../tracking/v2/enums.ts';

export function resolveWorkflowAppV2Studio(appSlug: string): V2Studio {
  return appSlug === 'drama-ad' ? 'tv' : 'marketing';
}

function hasUsableArtifactBacking(artifact: WorkflowAppArtifactRecord | undefined): boolean {
  if (!artifact) return false;
  return Boolean(
    (typeof artifact.storageKey === 'string' && artifact.storageKey.trim()) ||
    (typeof artifact.assetId === 'string' && artifact.assetId.trim()) ||
    (typeof artifact.url === 'string' && artifact.url.trim()),
  );
}

function stripCacheBustQuery(rawUrl: string | undefined): string {
  if (!rawUrl) return '';
  const idx = rawUrl.indexOf('?');
  return idx >= 0 ? rawUrl.slice(0, idx) : rawUrl;
}

/**
 * Computes a deterministic revision key for a completed workflow run's usable deliverables.
 * Returns `null` when the run has no concrete usable deliverable (e.g. an empty custom workflow),
 * changes when a revised deliverable or rerolled shot produces a new cut, and stays identical
 * when the exact same completion result is replayed.
 */
export function resolveWorkflowRunUsableOutputRevision(run: WorkflowAppRunRecord): string | null {
  const outputs = run.state?.outputs ?? {};
  const isDramaAd = run.appSlug === 'drama-ad';
  const deliverableSlots = isDramaAd
    ? (['final', 'clean', 'rough_cut'] as const).filter((slot) => hasUsableArtifactBacking(outputs[slot]))
    : Object.keys(outputs)
        .filter((slot) => hasUsableArtifactBacking(outputs[slot]))
        .sort();
  if (deliverableSlots.length === 0) return null;

  const deliverableFingerprint = deliverableSlots.map((slot) => {
    const item = outputs[slot]!;
    return {
      slot,
      storageKey: item.storageKey ?? '',
      assetId: item.assetId ?? '',
      versionId: item.versionId ?? '',
      bytes: item.bytes ?? null,
      // Exclude volatile `?v=<timestamp>` cache-busters so replaying the same stitch deduplicates cleanly.
      url: item.storageKey || item.assetId ? '' : stripCacheBustQuery(item.url),
    };
  });

  const shotFingerprint = isDramaAd
    ? (run.state?.shots ?? []).map((shot) => {
        const shotOutput = outputs[shot.slot];
        return {
          slot: shot.slot,
          version: shot.version ?? 1,
          mediaJobId: shot.mediaJobId ?? '',
          assetId: shotOutput?.assetId ?? '',
          versionId: shotOutput?.versionId ?? '',
          storageKey: shotOutput?.storageKey ?? '',
        };
      })
    : [];

  return createHash('sha256')
    .update(JSON.stringify({ outputs: deliverableFingerprint, shots: shotFingerprint }))
    .digest('hex')
    .slice(0, 24);
}

export async function emitWorkflowRunUsableReached(
  deps: {
    readonly cloudTracking?: CloudTrackingHandle;
    readonly workUsableMilestones?: WorkUsableMilestoneService;
  },
  run: WorkflowAppRunRecord,
  actor: AuthContext,
): Promise<void> {
  try {
    const outputRevision = resolveWorkflowRunUsableOutputRevision(run);
    if (!outputRevision) return;
    const studio = resolveWorkflowAppV2Studio(run.appSlug);
    const milestone = await deps.workUsableMilestones
      ?.recordUsableReached({
        workId: run.runId,
        workType: 'motion',
        dedupKey: `${run.appSlug}:${run.runId}:${outputRevision}`.slice(0, 200),
        verification: 'preview_verified',
        hasManualEdit: false,
        workCreatedAt: run.createdAt ? new Date(run.createdAt) : null,
      })
      .catch(() => null);
    if (deps.workUsableMilestones && !milestone?.inserted) return;
    const createdMs = Date.parse(run.createdAt || '');
    const fallbackSinceCreatedMs = Number.isFinite(createdMs) ? Math.max(0, Date.now() - createdMs) : 0;
    deps.cloudTracking?.trackWorkUsableReached(
      {
        accountId: actor.appUserId ?? actor.userId,
        workspaceId: actor.externalWorkspaceId ?? null,
        workspaceType: actor.workspaceType ?? 'personal',
        email: actor.email ?? null,
        studio,
        workType: 'motion',
        surface: 'cloud_web',
        traceId: run.runId,
      },
      {
        work_id: run.runId,
        usable_seq: milestone?.usableSeq ?? 1,
        verification: 'preview_verified',
        has_manual_edit: false,
        since_created_ms: milestone?.sinceCreatedMs ?? fallbackSinceCreatedMs,
      },
    );
  } catch {
    // fail-open: tracking or milestone write failures must never disrupt workflow execution
  }
}

export interface WorkflowAppRunnerDeps {
  readonly store: WorkflowAppsStore;
  readonly mediaJobs: Pick<MediaJobPort, 'submitGeneration' | 'getJob' | 'cancelJob'> & Partial<Pick<MediaJobPort, 'resumeJob'>>;
  readonly resolveProducts?: ResolveDramaProducts;
  readonly listModels?: (auth: AuthContext) => Promise<readonly Model[]>;
  readonly storage?: Pick<StoragePort, 'putObject' | 'getObjectBuffer'>;
  readonly readAssetBytes?: WorkflowAppAssetByteReader;
  readonly llm?: WorkflowAppLlmPort;
  readonly stitcher?: WorkflowAppStitchPort;
  readonly logger?: Logger;
  readonly cloudTracking?: CloudTrackingHandle;
  readonly workUsableMilestones?: WorkUsableMilestoneService;
  readonly workerId?: string;
  readonly pollIntervalMs?: number;
  readonly idleIntervalMs?: number;
  readonly leaseMs?: number;
  readonly concurrencyLimit?: number;
  readonly onlySteps?: readonly string[];
  readonly excludeSteps?: readonly string[];
}

function dramaMediaJobs(port: WorkflowAppRunnerDeps['mediaJobs']): WorkflowAppRunnerDeps['mediaJobs'] {
  return {
    submitGeneration: (actor, input, context) =>
      port.submitGeneration(actor, input, { ...context, workflowApp: 'drama-ad' }),
    getJob: (actor, jobId) => port.getJob(actor, jobId),
    cancelJob: (actor, jobId) => port.cancelJob(actor, jobId),
    resumeJob: port.resumeJob?.bind(port),
  };
}

export class WorkflowAppRunner {
  private readonly store: WorkflowAppsStore;
  private readonly mediaJobs: WorkflowAppRunnerDeps['mediaJobs'];
  private readonly resolveProducts?: ResolveDramaProducts;
  private readonly listModels?: (auth: AuthContext) => Promise<readonly Model[]>;
  private readonly readAssetBytes?: WorkflowAppAssetByteReader;
  private readonly llm: WorkflowAppLlmPort;
  private readonly stitcher: WorkflowAppStitchPort;
  private readonly logger?: Logger;
  private readonly cloudTracking?: CloudTrackingHandle;
  private readonly workUsableMilestones?: WorkUsableMilestoneService;
  private readonly workerId: string;
  private readonly pollIntervalMs: number;
  private readonly idleIntervalMs: number;
  private readonly leaseMs: number;
  private readonly claimOptions: ClaimWorkflowRunOptions;

  private stopped = false;
  private timer: NodeJS.Timeout | undefined;
  private inFlight: Promise<void> | null = null;

  constructor(deps: WorkflowAppRunnerDeps) {
    this.store = deps.store;
    this.mediaJobs = deps.mediaJobs;
    this.listModels = deps.listModels;
    this.resolveProducts = deps.resolveProducts;
    this.readAssetBytes = deps.readAssetBytes;
    this.llm = deps.llm ?? createDefaultWorkflowAppLlmPort({ logger: deps.logger });
    this.stitcher = deps.stitcher ?? createFfmpegWorkflowAppStitcher(deps.storage, deps.logger);
    this.logger = deps.logger;
    this.cloudTracking = deps.cloudTracking;
    this.workUsableMilestones = deps.workUsableMilestones;
    this.workerId = deps.workerId ?? `wf-runner-${randomUUID().slice(0, 8)}`;
    this.pollIntervalMs = deps.pollIntervalMs ?? 500;
    this.idleIntervalMs = deps.idleIntervalMs ?? 2_000;
    this.leaseMs = deps.leaseMs ?? 90_000;
    this.claimOptions = {
      concurrencyLimit: deps.concurrencyLimit ?? DEFAULT_WORKSPACE_CONCURRENCY_LIMIT,
      ...(deps.onlySteps?.length ? { onlySteps: deps.onlySteps } : {}),
      ...(deps.excludeSteps?.length ? { excludeSteps: deps.excludeSteps } : {}),
    };
  }

  sceneImage(actor: AuthContext, request: Parameters<typeof dramaScene>[2]) {
    return dramaScene({ mediaJobs: dramaMediaJobs(this.mediaJobs), resolveProducts: this.resolveProducts, listModels: this.listModels },
      actor, request);
  }

  // Only a new plan can incur extra clips. Reviews and retries already own
  // an approved storyboard and must never be re-quoted against a new planner.
  async preflightSubmission(actor: AuthContext, app: WorkflowAppDefinition, items: readonly WorkflowAppRunInput[]) {
    if (app.orchestratorKind === 'drama_ad' && this.llm.commerceDirector) {
      for (const input of items) {
        if (input.adaptedDurationsSec || input.timingMode === 'original') continue;
        checkUnquotedFeed(dramaAdConfig(app, input), templateTimeline(input.script || input.title));
      }
    }
    return this.preflightProducts(actor, app, items);
  }

  async preflightProducts(
    actor: AuthContext,
    app: WorkflowAppDefinition,
    items: readonly WorkflowAppRunInput[],
  ): Promise<void> {
    const models = await preflightDramaProducts(
      { resolveProducts: this.resolveProducts, listModels: this.listModels }, actor, app, items,
    );
    if (items.some(item => item.aspectRatio === '16:9' || item.targetDurationSec !== undefined)) {
      const catalog = models.length ? models : await this.listModels?.(actor) ?? [];
      checkDramaLandscape(app, items, catalog);
      for (const item of items) checkedTargetDurations(item, catalog);
    }
  }

  async preflightVideos(
    actor: AuthContext, app: WorkflowAppDefinition, runs: readonly WorkflowAppRunRecord[], retry?: DramaVideoRetry,
  ) {
    const deps = { resolveProducts: this.resolveProducts, listModels: this.listModels };
    if (app.orchestratorKind === 'drama_ad') {
      const casts = runs.flatMap(run => run.state.turnaround?.status === 'succeeded' ? [run.state.turnaround] : []);
      await validateDramaCasts(deps, actor, casts);
    }
    // Approval batches can mix template and free-form plans. Use the same saved
    // plan as the video worker, even when a newer planner would route differently.
    const plans = new Map(runs.map(run => [run.input, Boolean(run.state.plan?.templateId)]));
    const items = runs.map(run => run.input);
    const models = await preflightReferences(deps, actor, app, items, dramaAdConfig, 'video', plans);
    if ((retry && app.orchestratorKind === 'drama_ad') ||
        items.some(item => item.aspectRatio === '16:9' || item.targetDurationSec !== undefined)) {
      const catalog = models.length ? models : await this.listModels?.(actor);
      checkDramaLandscape(app, items, catalog ?? []);
      for (const run of runs) preflightVideoTiming(run, catalog, dramaAdConfig(app, run.input), retry);
    }
  }

  async preflightReviewImage(
    actor: AuthContext, app: WorkflowAppDefinition, run: WorkflowAppRunRecord, edit: DramaReviewImageEdit,
  ): Promise<string | undefined> {
    const deps = { resolveProducts: this.resolveProducts, listModels: this.listModels };
    const reference = reviewReplacement(run, edit);
    if (reference) {
      const resolved = await resolveImages(deps, actor, [reference]);
      return resolved(reference).mimeType;
    }
    const { input, state } = updateReviewImage(run, edit, new Date().toISOString());
    // prepareDramaImage validates the actual inputs for this revision, which can
    // be much smaller than the original sheet's reference list.
    const models = await preflightDramaProducts(deps, actor, app, [input], 'imageOrder', Boolean(state.plan?.templateId));
    await prepareDramaImage(
      deps, actor, { ...run, input, state }, dramaAdConfig(app, input),
      models.length ? models : await this.listModels?.(actor) ?? [], edit.target,
    );
    return undefined;
  }

  /** Trigger a prompt background tick after creating or confirming a run. */
  nudge(): void {
    if (this.stopped) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (!this.inFlight) {
      this.scheduleNext(20);
    }
  }

  startLoop(): () => Promise<void> {
    this.stopped = false;
    this.scheduleNext(100);
    return async () => {
      this.stopped = true;
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = undefined;
      }
      if (this.inFlight) {
        await this.inFlight;
      }
    };
  }

  private scheduleNext(delayMs: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.inFlight = this.runLoopTick()
        .catch((error) => {
          this.logger?.error('Workflow app runner loop tick failed', {
            workerId: this.workerId,
            error: error instanceof Error ? error.message : String(error),
          });
        })
        .finally(() => {
          this.inFlight = null;
        });
    }, delayMs);
    this.timer.unref();
  }

  private async runLoopTick(): Promise<void> {
    let processed = false;
    try {
      processed = await this.tickOnce();
    } finally {
      if (!this.stopped) {
        this.scheduleNext(processed ? this.pollIntervalMs : this.idleIntervalMs);
      }
    }
  }

  /** Claims at most one runnable persisted run and advances it by one state transition. */
  async tickOnce(): Promise<boolean> {
    const claimed = await this.store.claimNextRunnableRun(this.workerId, this.leaseMs, this.claimOptions);
    if (!claimed) return false;
    try {
      await this.advanceClaimedRun(claimed);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Keep the planning checkpoint and any paid clip receipts persisted after the claim.
      const latest = ['queued', 'plan', 'shots'].includes(claimed.run.currentStep)
        ? await this.store.getRun(claimed.run, claimed.run.appSlug, claimed.run.runId)
        : claimed.run;
      if (latest?.status !== 'running') return true;
      const { runId, appSlug, currentStep, state } = latest;
      this.logger?.error('Workflow app run failed during advancement', { runId, appSlug, step: currentStep, error: message });
      await this.store.updateRunProgress(latest.workspaceId, runId, {
        status: 'failed',
        errorMessage: message.slice(0, 1000),
        state: {
          ...(currentStep === 'turnaround' ? failUnsubmittedImageEdit(state, message.slice(0, 500)) : state),
          steps: upsertStep(state.steps, currentStep, {
            status: 'failed',
            finishedAt: new Date().toISOString(),
            error: message.slice(0, 500),
          }),
        },
        expectedLeaseOwner: this.workerId,
        releaseLease: true,
      });
    }
    return true;
  }

  /** Cancels any in-flight `mediaJobs` owned by the run when user cancels the batch item. */
  async cancelInFlightMediaJobs(auth: AuthContext, run: WorkflowAppRunRecord): Promise<void> {
    const jobIds = new Set<string>();
    for (const image of [run.state.turnaround, run.state.scene]) {
      if (image?.mediaJobId && image.status !== 'succeeded' && image.status !== 'failed') {
        jobIds.add(image.mediaJobId);
      }
    }
    for (const shot of run.state.shots ?? []) {
      if (shot.mediaJobId && shot.status !== 'succeeded' && shot.status !== 'failed') {
        jobIds.add(shot.mediaJobId);
      }
    }
    for (const step of run.state.steps) {
      if (step.status !== 'succeeded' && step.status !== 'failed' && step.mediaJobIds) {
        for (const id of step.mediaJobIds) {
          if (id) jobIds.add(id);
        }
      }
    }
    for (const trace of run.state.traces) {
      if (trace.mediaJobId && (trace.status === 'queued' || trace.status === 'running')) {
        jobIds.add(trace.mediaJobId);
      }
    }
    await Promise.all(
      [...jobIds].map((jobId) =>
        this.mediaJobs.cancelJob(auth, jobId).catch((error) => {
          // fail-open: cancellation of already-terminal upstream jobs should not fail run cancellation.
          this.logger?.warn('Failed to cancel in-flight workflow media job', {
            runId: run.runId,
            jobId,
            error: error instanceof Error ? error.message : String(error),
          });
        }),
      ),
    );
  }

  private async advanceClaimedRun(claimed: ClaimedWorkflowAppRun): Promise<void> {
    const { run, actorSnapshot } = claimed;
    const app = await this.store.getApp(run.appSlug, run.workspaceId);
    if (!app) {
      await this.store.updateRunProgress(run.workspaceId, run.runId, {
        status: 'failed',
        errorMessage: `Workflow app "${run.appSlug}" no longer exists`,
        expectedLeaseOwner: this.workerId,
        releaseLease: true,
      });
      return;
    }

    if ((hasDramaReferences(run.input) || run.state.turnaround?.editReferences) && (!actorSnapshot?.scopes?.length ||
      actorSnapshot.workspaceId !== run.workspaceId || actorSnapshot.userId !== run.userId)) {
      throw new Error('Missing or inconsistent product photo authorization.');
    }
    const actor = authFromSnapshot(run, actorSnapshot);
    if (app.orchestratorKind === 'drama_ad') {
      await advanceDramaAdRun(
        {
          store: this.store,
          mediaJobs: dramaMediaJobs(this.mediaJobs),
          listModels: this.listModels,
          resolveProducts: this.resolveProducts,
          readAssetBytes: this.readAssetBytes,
          llm: this.llm,
          stitcher: this.stitcher,
          logger: this.logger,
          cloudTracking: this.cloudTracking,
          workUsableMilestones: this.workUsableMilestones,
          onRunSucceeded: (completedRun, completedActor) => {
            void emitWorkflowRunUsableReached(
              { cloudTracking: this.cloudTracking, workUsableMilestones: this.workUsableMilestones },
              completedRun,
              completedActor,
            );
          },
          workerId: this.workerId,
          leaseMs: this.leaseMs,
        },
        app,
        run,
        actor,
      );
      return;
    }
    await this.advanceAtomicChainRun(app, run, actor);
  }

  private async advanceAtomicChainRun(
    app: WorkflowAppDefinition,
    run: WorkflowAppRunRecord,
    actor: AuthContext,
  ): Promise<void> {
    const specs: readonly WorkflowAppAtomicStepSpec[] = app.config.steps ?? [];
    if (specs.length === 0) {
      await this.store.updateRunProgress(run.workspaceId, run.runId, {
        status: 'succeeded',
        currentStep: 'completed',
        expectedLeaseOwner: this.workerId,
        releaseLease: true,
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const values: Record<string, string | undefined> = {
      title: run.title,
      script: run.input.script,
      adaptationNote: run.input.adaptationNote,
      ...run.input.values,
    };

    let state = run.state;
    let lastAsset: { assetId: string; versionId: string } | null = null;

    for (const spec of specs) {
      const existingStep = state.steps.find((s) => s.id === spec.id);
      const existingOutput = state.outputs[spec.id];
      if (existingStep?.status === 'succeeded') {
        if (existingOutput?.assetId && existingOutput.versionId) {
          lastAsset = { assetId: existingOutput.assetId, versionId: existingOutput.versionId };
        }
        continue;
      }

      const requestId = `${run.runId}_step_${spec.id}`;
      const prompt = renderPromptTemplate(spec.promptTemplate, values) || run.title;

      if (spec.kind === 'image' || spec.kind === 'video') {
        const modality = spec.kind;
        const requestedModel =
          spec.model ||
          (modality === 'image' ? DEFAULT_DRAMA_AD_CONFIG.imageModel : DEFAULT_DRAMA_AD_CONFIG.videoModel);
        const existingJobId = existingStep?.mediaJobIds?.[0];
        if (!existingJobId) {
          if (!(await this.store.renewRunLease(run.workspaceId, run.runId, this.workerId, this.leaseMs))) {
            return;
          }
        }
        let liveModels: readonly Model[] = [];
        if (!existingJobId && this.listModels) {
          try {
            liveModels = await this.listModels(actor);
          } catch {
            // fail-open: fall back to step model ID when live catalog lookup is unavailable.
            liveModels = [];
          }
        }
        const resolvedImage =
          modality === 'image' ? resolveLiveImageModel(requestedModel, liveModels, spec.aspectRatio) : null;
        const liveVideoModels = modality === 'video' ? liveModels.filter((m) => m.modality === 'video') : [];
        const matchedVideo =
          modality === 'video'
            ? (liveVideoModels.find((m) => m.modelId === requestedModel) ?? liveVideoModels[0])
            : undefined;
        const model =
          modality === 'image' ? (resolvedImage?.modelId ?? requestedModel) : (matchedVideo?.modelId ?? requestedModel);
        const refList =
          spec.usePreviousAssetRef && lastAsset
            ? [
                {
                  assetId: lastAsset.assetId,
                  versionId: lastAsset.versionId,
                  role: modality === 'video' ? ('first_frame' as const) : ('reference' as const),
                },
              ]
            : [];

        const hasChainFrameRef = modality === 'video' && refList.length > 0;
        const result = parseMediaJobPayload(
          existingJobId
            ? await this.mediaJobs.getJob(actor, existingJobId)
            : await this.mediaJobs.submitGeneration(actor, {
                modality,
                mode: modality === 'video' ? 'text-to-video' : 'text-to-image',
                model,
                prompt,
                requestId,
                name: `${run.title} - ${spec.label}`,
                parameters:
                  modality === 'image'
                    ? (resolvedImage?.parameters ?? {})
                    : !hasChainFrameRef && spec.aspectRatio
                      ? { ratio: spec.aspectRatio }
                      : {},
                ...(refList.length > 0 ? { references: refList } : {}),
              }),
        );

        const stepStatus: WorkflowAppStepStatus =
          result.state === 'completed'
            ? 'succeeded'
            : result.state === 'failed' || result.state === 'cancelled'
              ? 'failed'
              : 'running';

        const outputs: Record<string, WorkflowAppArtifactRecord> = { ...state.outputs };
        if (stepStatus === 'succeeded') {
          const url =
            result.assetId && result.versionId
              ? workflowAssetContentPath(result.assetId, result.versionId)
              : runArtifactUrl(run.appSlug, run.runId, spec.id);
          outputs[spec.id] = {
            slot: spec.id,
            label: spec.label,
            kind: modality,
            mimeType: modality === 'image' ? 'image/png' : 'video/mp4',
            assetId: result.assetId,
            versionId: result.versionId,
            url,
            summary: spec.label,
          };
        }

        state = {
          ...state,
          outputs,
          steps: upsertStep(state.steps, spec.id, {
            status: stepStatus,
            startedAt: existingStep?.startedAt ?? nowIso,
            ...(stepStatus === 'succeeded' || stepStatus === 'failed' ? { finishedAt: nowIso } : {}),
            mediaJobIds: result.jobId ? [result.jobId] : existingStep?.mediaJobIds,
            ...(result.error ? { error: result.error } : {}),
          }),
          traces: upsertTrace(state.traces, {
            id: `trace_${requestId}`,
            stepId: spec.id,
            operation: modality === 'image' ? 'atomic_image' : 'atomic_video',
            model,
            requestId,
            status:
              result.state === 'completed'
                ? 'succeeded'
                : result.state === 'failed'
                  ? 'failed'
                  : result.state === 'cancelled'
                    ? 'cancelled'
                    : 'running',
            startedAt: existingStep?.startedAt ?? nowIso,
            ...(result.state === 'completed' || result.state === 'failed' ? { finishedAt: nowIso } : {}),
            mediaJobId: result.jobId || existingJobId,
            detail: result.error ?? spec.label,
          }),
        };

        if (stepStatus === 'failed') {
          await this.store.updateRunProgress(run.workspaceId, run.runId, {
            status: 'failed',
            currentStep: spec.id,
            errorMessage: result.error || `${spec.label} failed`,
            state,
            expectedLeaseOwner: this.workerId,
            releaseLease: true,
          });
          return;
        }

        const isStepDone = stepStatus === 'succeeded';
        const hasMore =
          !isStepDone ||
          specs.some((s) => {
            const rec = state.steps.find((st) => st.id === s.id);
            return !rec || rec.status !== 'succeeded';
          });
        const updated = await this.store.updateRunProgress(run.workspaceId, run.runId, {
          status: hasMore ? 'running' : 'succeeded',
          currentStep: hasMore ? spec.id : 'completed',
          state,
          expectedLeaseOwner: this.workerId,
          releaseLease: true,
          nextPollDelayMs: isStepDone ? 0 : 2_500,
        });
        if (!updated && !existingJobId && result.jobId) {
          await this.mediaJobs.cancelJob(actor, result.jobId).catch((error) => {
            // fail-open: best-effort cleanup when an orphaned atomic-chain job loses its lease fence.
            this.logger?.warn('Failed to cancel orphaned atomic-chain media job', {
              runId: run.runId,
              jobId: result.jobId,
              error: error instanceof Error ? error.message : String(error),
            });
          });
        } else if (updated && !hasMore) {
          void emitWorkflowRunUsableReached(
            { cloudTracking: this.cloudTracking, workUsableMilestones: this.workUsableMilestones },
            { ...run, state },
            actor,
          );
        }
        return;
      }

      // Explicitly fail unsupported `llm` / `stitch` step kinds instead of silently marking them succeeded.
      const errorMessage = `Unsupported atomic_chain step kind "${spec.kind}" on step "${spec.id}"`;
      state = {
        ...state,
        steps: upsertStep(state.steps, spec.id, {
          status: 'failed',
          startedAt: existingStep?.startedAt ?? nowIso,
          finishedAt: nowIso,
          error: errorMessage,
        }),
        traces: upsertTrace(state.traces, {
          id: `trace_${requestId}`,
          stepId: spec.id,
          operation: spec.kind === 'stitch' ? 'atomic_stitch' : 'atomic_llm',
          model: spec.model ?? DEFAULT_DRAMA_AD_CONFIG.llmModel,
          requestId,
          status: 'failed',
          startedAt: existingStep?.startedAt ?? nowIso,
          finishedAt: nowIso,
          detail: errorMessage,
        }),
      };
      await this.store.updateRunProgress(run.workspaceId, run.runId, {
        status: 'failed',
        currentStep: spec.id,
        errorMessage,
        state,
        expectedLeaseOwner: this.workerId,
        releaseLease: true,
      });
      return;
    }

    const updated = await this.store.updateRunProgress(run.workspaceId, run.runId, {
      status: 'succeeded',
      currentStep: 'completed',
      state,
      expectedLeaseOwner: this.workerId,
      releaseLease: true,
    });
    if (updated) {
      void emitWorkflowRunUsableReached(
        { cloudTracking: this.cloudTracking, workUsableMilestones: this.workUsableMilestones },
        { ...run, state },
        actor,
      );
    }
  }
}
