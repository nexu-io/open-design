import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  AmrUpstreamError,
  type AmrAttribution,
  type AmrCatalogModel,
  type AmrMediaTaskResult,
  type CloudAmrClient,
} from '@open-design/cloud-amr-kit';
import {
  DEFAULT_DRAMA_AD_CONFIG,
  MAX_DRAMA_VIDEO_PROMPT_LENGTH,
  compileDramaAdVideoPromptWithSkill,
  findDramaAdModelPreset,
  workflowAppsStandaloneApiPath,
  type WorkflowAppArtifactRecord,
  type WorkflowAppDefinition,
  type WorkflowAppRunMode,
  type WorkflowAppRunRecord,
  type WorkflowAppRunState,
  type WorkflowAppRunStepRecord,
  type WorkflowAppShotState,
} from '@open-design/workflow-apps-contracts';
import type { StoredActorSnapshot, WorkflowAppsStore } from '../db/store.ts';
import type { VideoStitchPort } from '../media/stitcher.ts';
import type { WorkflowAppsMetrics } from '../metrics.ts';
import type { WorkflowObjectStorage } from '../storage/s3.ts';
import {
  prepareStandaloneWorkflowUsableMilestone,
  trackStandaloneWorkflowRunUsableReached,
  type WorkflowAppsTrackingSink,
} from '../tracking.ts';
import { loadStandaloneDirectorSkill, planDramaScriptViaAmr } from './planner.ts';

class RunCancelledError extends Error {
  constructor(message = 'Workflow run was cancelled or lease was lost') {
    super(message);
    this.name = 'RunCancelledError';
  }
}

/** AMR reported the task itself as failed or gone, so replacing it cannot lose a finished render. */
class MediaTaskFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaTaskFailedError';
  }
}

function isNotFound(err: unknown): boolean {
  return err instanceof AmrUpstreamError && (err.status === 404 || err.status === 410);
}

/** AMR finished the render, but its file could not be found once. The link may have expired. */
const RENDER_FILE_MISSING = 'render_file_missing';

/** True while AMR may still hold a paid render for this shot. Check that task before submitting another. */
export function hasUnresolvedTask(shot: WorkflowAppShotState): boolean {
  return (
    Boolean(shot.mediaJobId) &&
    (shot.status === 'running' || shot.stage === 'request_state_unknown' || shot.stage === RENDER_FILE_MISSING)
  );
}

function artifactUrl(slug: string, runId: string, slot: string): string {
  return workflowAppsStandaloneApiPath(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(slot)}`,
  );
}

/**
 * Only switch from `reference` + `ratio` to `first_frame` (and a new idempotency key)
 * when AMR returns a definitive 400/422 rejection of reference or ratio parameters.
 * Never change payload or idempotency key on timeouts, network drops, or 5xx responses
 * where upstream may already have accepted and billed the original submission.
 */
export function isDefinitiveReferenceOrRatioRejection(err: unknown): boolean {
  if (!(err instanceof AmrUpstreamError)) return false;
  if (err.status !== 400 && err.status !== 422) return false;
  const detail = `${err.code} ${err.message}`;
  return /(?:reference|first_frame|role|ratio|aspect_ratio|images|unsupported|invalid_parameter|invalid_request|validation)/i.test(
    detail,
  );
}

/** Best-effort cancellation of all non-terminal AMR media tasks tracked on a run. */
export async function cancelInFlightAmrJobs(
  amr: Pick<CloudAmrClient, 'cancelTask'>,
  actor: AmrAttribution,
  run: WorkflowAppRunRecord,
): Promise<void> {
  const jobs = new Map<string, 'image' | 'video'>();
  const turnaround = run.state.turnaround;
  if (turnaround?.mediaJobId && turnaround.status !== 'succeeded' && turnaround.status !== 'failed') {
    jobs.set(turnaround.mediaJobId, 'image');
  }
  for (const shot of run.state.shots ?? []) {
    if (shot.mediaJobId && hasUnresolvedTask(shot)) {
      jobs.set(shot.mediaJobId, 'video');
    }
  }
  for (const trace of run.state.traces) {
    if (trace.mediaJobId && (trace.status === 'queued' || trace.status === 'running')) {
      const kind = trace.operation === 'atomic_image' ? 'image' : 'video';
      if (!jobs.has(trace.mediaJobId)) jobs.set(trace.mediaJobId, kind);
    }
  }
  await Promise.all(
    [...jobs.entries()].map(([taskId, kind]) =>
      amr.cancelTask(actor, kind, taskId).catch(() => {
        // fail-open: cancellation of already-terminal upstream jobs should not fail run cancel.
      }),
    ),
  );
}

export function buildInitialRunState(app: WorkflowAppDefinition, mode: WorkflowAppRunMode): WorkflowAppRunState {
  if (app.orchestratorKind === 'drama_ad') {
    const steps: WorkflowAppRunStepRecord[] = [
      { id: 'plan', label: 'Script breakdown & storyboard', kind: 'llm', status: 'pending' },
      { id: 'turnaround', label: 'Character turnaround sheet', kind: 'image', status: 'pending' },
      {
        id: 'confirm_turnaround',
        label: 'Confirm turnaround sheet',
        kind: 'checkpoint',
        status: mode === 'confirm_turnaround' ? 'pending' : 'skipped',
      },
      { id: 'shots', label: 'Generate vertical video clips', kind: 'video', status: 'pending' },
      { id: 'stitch', label: 'Stitch clean & subtitled cuts', kind: 'stitch', status: 'pending' },
    ];
    return { steps, outputs: {}, traces: [] };
  }
  const steps: WorkflowAppRunStepRecord[] = (app.config.steps ?? []).map((spec) => ({
    id: spec.id,
    label: spec.label,
    kind: spec.kind,
    status: 'pending',
  }));
  return { steps, outputs: {}, traces: [] };
}

function snapDuration(targetSec: number, model: AmrCatalogModel | undefined): number {
  const clamped = Math.max(4, Math.min(12, Math.round(targetSec || 5)));
  const choices = model?.supportedDurations;
  if (!choices || choices.length === 0) return clamped;
  const sorted = [...choices].sort((a, b) => a - b);
  return sorted.find((v) => v >= clamped) ?? sorted[sorted.length - 1];
}

function interpolateTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_m, key: string) => values[key]?.trim() ?? '');
}

async function resolveTaskBinary(
  amr: CloudAmrClient,
  actor: AmrAttribution,
  kind: 'image' | 'video',
  task: { taskId?: string; status: string; b64Json?: string; assetUrl?: string; mimeType?: string },
  fallbackMime: string,
): Promise<{ bytes: Buffer; mimeType: string }> {
  if (task.b64Json) {
    return { bytes: Buffer.from(task.b64Json, 'base64'), mimeType: task.mimeType || fallbackMime };
  }
  if (task.assetUrl) {
    return amr.downloadBinary(task.assetUrl);
  }
  if (kind === 'video' && task.taskId) {
    return amr.downloadVideoContent(actor, task.taskId);
  }
  throw new Error('Generation succeeded without media URL or base64 payload');
}

export interface StandaloneRunnerDeps {
  readonly store: WorkflowAppsStore;
  readonly storage: WorkflowObjectStorage;
  readonly amr: CloudAmrClient;
  readonly stitcher: VideoStitchPort;
  readonly defaultLlmModel?: string;
  readonly concurrencyLimit?: number;
  readonly metrics?: WorkflowAppsMetrics;
  readonly trackingSink?: WorkflowAppsTrackingSink;
  readonly workerId?: string;
  readonly leaseMs?: number;
  readonly pollIntervalMs?: number;
  readonly idleIntervalMs?: number;
  readonly mediaPollDelayMs?: number;
}

export class StandaloneWorkflowRunner {
  readonly #deps: StandaloneRunnerDeps;
  readonly #workerId: string;
  readonly #leaseMs: number;
  readonly #activeControllers = new Map<string, AbortController>();
  #stopped = false;
  #loopPromise: Promise<void> | null = null;

  constructor(deps: StandaloneRunnerDeps) {
    this.#deps = deps;
    this.#workerId = deps.workerId ?? `wf-worker-${randomUUID().slice(0, 8)}`;
    this.#leaseMs = deps.leaseMs ?? 180_000;
  }

  /** Immediately wake/abort an in-process worker execution when a run is cancelled. */
  abortRun(workspaceId: string, runId: string): void {
    this.#activeControllers.get(`${workspaceId}:${runId}`)?.abort();
  }

  startLoop(): () => Promise<void> {
    this.#stopped = false;
    const pollMs = this.#deps.pollIntervalMs ?? 1_500;
    const idleMs = this.#deps.idleIntervalMs ?? 3_000;

    this.#loopPromise = (async () => {
      while (!this.#stopped) {
        let processed = false;
        try {
          processed = await this.tickOnce();
        } catch (err) {
          console.error('[workflow-apps-worker] tick error:', err);
        }
        if (this.#stopped) break;
        await delay(processed ? pollMs : idleMs);
      }
    })();

    return async () => {
      this.#stopped = true;
      await this.#loopPromise;
    };
  }

  async tickOnce(): Promise<boolean> {
    const claimed = await this.#deps.store.claimNextQueuedRun(
      this.#workerId,
      this.#leaseMs,
      this.#deps.concurrencyLimit,
    );
    if (!claimed) return false;
    const { run, actorSnapshot } = claimed;
    const runKey = `${run.workspaceId}:${run.runId}`;
    const controller = new AbortController();
    this.#activeControllers.set(runKey, controller);

    const heartbeat = setInterval(() => {
      void this.#deps.store
        .renewRunLease(run.workspaceId, run.runId, this.#workerId, this.#leaseMs)
        .then((renewed) => {
          if (!renewed) controller.abort();
        })
        .catch(() => {
          // fail-open: lease expiration is enforced on the next state write.
        });
    }, Math.max(15_000, Math.floor(this.#leaseMs / 3)));
    heartbeat.unref?.();

    try {
      const app = await this.#deps.store.getApp(run.workspaceId, run.appSlug);
      if (!app) {
        throw new Error(`Workflow app "${run.appSlug}" not found`);
      }
      const actor = this.toAttribution(run, actorSnapshot);
      if (app.orchestratorKind === 'drama_ad') {
        await this.executeDramaAdRun(app, run, actor, actorSnapshot, controller.signal);
      } else {
        await this.executeAtomicChainRun(app, run, actor, actorSnapshot, controller.signal);
      }
    } catch (err) {
      if (err instanceof RunCancelledError || controller.signal.aborted) {
        return true;
      }
      const message = err instanceof Error ? err.message : String(err);
      const updated = await this.#deps.store.updateRunProgress(run.workspaceId, run.runId, {
        status: 'failed',
        errorMessage: message.slice(0, 1000),
        expectedLeaseOwner: this.#workerId,
        releaseLease: true,
      });
      if (updated) {
        this.#deps.metrics?.runsCompletedTotal.inc({ slug: run.appSlug, status: 'failed' });
      }
    } finally {
      clearInterval(heartbeat);
      this.#activeControllers.delete(runKey);
    }
    return true;
  }

  private toAttribution(run: WorkflowAppRunRecord, snap: StoredActorSnapshot | null): AmrAttribution {
    return {
      workspaceId: snap?.workspaceId || run.workspaceId,
      memberId: snap?.memberId || run.userId,
      role: snap?.role || 'owner',
      appUserId: snap?.appUserId || run.userId,
    };
  }

  private async isRunActive(run: WorkflowAppRunRecord, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return false;
    const latest = await this.#deps.store.getRun(
      { workspaceId: run.workspaceId, userId: run.userId },
      run.appSlug,
      run.runId,
    );
    return Boolean(latest && latest.status === 'running');
  }

  private async assertRunActive(run: WorkflowAppRunRecord, signal?: AbortSignal): Promise<void> {
    if (!(await this.isRunActive(run, signal))) {
      throw new RunCancelledError();
    }
  }

  private async saveProgress(
    run: WorkflowAppRunRecord,
    patch: {
      status?: WorkflowAppRunRecord['status'];
      currentStep?: string;
      state: WorkflowAppRunState;
      releaseLease?: boolean;
      errorMessage?: string | null;
    },
  ): Promise<void> {
    const updated = await this.#deps.store.updateRunProgress(run.workspaceId, run.runId, {
      ...patch,
      expectedLeaseOwner: this.#workerId,
    });
    if (!updated) {
      throw new RunCancelledError();
    }
  }

  private async sleepInterruptible(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw new RunCancelledError();
    try {
      await delay(ms, undefined, signal ? { signal } : undefined);
    } catch {
      throw new RunCancelledError();
    }
  }

  private async pollUntilSettled(
    run: WorkflowAppRunRecord,
    actor: AmrAttribution,
    kind: 'image' | 'video',
    initial: Awaited<ReturnType<CloudAmrClient['submitImage']>>,
    signal?: AbortSignal,
    maxWaitMs = 600_000,
  ) {
    let current = initial;
    const deadline = Date.now() + maxWaitMs;
    const sleepMs = this.#deps.mediaPollDelayMs ?? 3_000;
    while (current.status === 'queued' || current.status === 'running') {
      if (!current.taskId) throw new Error(`AMR ${kind} task did not return a task_id`);
      if (!(await this.isRunActive(run, signal))) {
        await this.#deps.amr.cancelTask(actor, kind, current.taskId).catch(() => {
          // fail-open: best-effort upstream cancel when run is cancelled mid-poll.
        });
        throw new RunCancelledError();
      }
      if (Date.now() > deadline) throw new Error(`Timed out waiting for AMR ${kind} task ${current.taskId}`);
      await this.sleepInterruptible(sleepMs, signal);
      if (!(await this.isRunActive(run, signal))) {
        await this.#deps.amr.cancelTask(actor, kind, current.taskId).catch(() => {
          // fail-open: best-effort upstream cancel after sleep when run is cancelled.
        });
        throw new RunCancelledError();
      }
      try {
        current =
          kind === 'image'
            ? await this.#deps.amr.inspectImageTask(actor, current.taskId)
            : await this.#deps.amr.inspectVideoTask(actor, current.taskId);
      } catch (err) {
        // The task was accepted, so keep reading it through timeouts, 429s and 5xx until the deadline.
        if (isNotFound(err)) throw new MediaTaskFailedError((err as AmrUpstreamError).message);
        if (err instanceof AmrUpstreamError && !err.retryable) throw err;
      }
    }
    if (current.status === 'failed') {
      throw new MediaTaskFailedError(current.errorMessage || `AMR ${kind} generation failed`);
    }
    return current;
  }

  private async executeDramaAdRun(
    app: WorkflowAppDefinition,
    run: WorkflowAppRunRecord,
    actor: AmrAttribution,
    actorSnapshot: StoredActorSnapshot | null,
    signal: AbortSignal,
  ): Promise<void> {
    const cfg = app.config.dramaAd ?? DEFAULT_DRAMA_AD_CONFIG;
    const preset = findDramaAdModelPreset(run.input.modelPresetId);
    let state: WorkflowAppRunState = {
      steps: [...run.state.steps],
      plan: run.state.plan,
      turnaround: run.state.turnaround,
      shots: run.state.shots ? [...run.state.shots] : undefined,
      outputs: { ...run.state.outputs },
      traces: [...run.state.traces],
      spentUsd: run.state.spentUsd ?? 0,
      ...(run.state.trackingUsable ? { trackingUsable: run.state.trackingUsable } : {}),
    };

    const setStep = (id: string, status: WorkflowAppRunStepRecord['status'], extra?: Partial<WorkflowAppRunStepRecord>) => {
      state = {
        ...state,
        steps: state.steps.map((s) => (s.id === id ? { ...s, status, ...extra } : s)),
      };
    };

    let liveModels: readonly AmrCatalogModel[] = [];
    try {
      liveModels = await this.#deps.amr.listMediaModels(actor);
    } catch {
      // fail-open: fall back to configured preset model IDs when catalog lookup is unavailable.
      liveModels = [];
    }

    // 1. Plan via AMR Chat Completions + AI Director Skill
    if (!state.plan) {
      await this.assertRunActive(run, signal);
      const startedAt = new Date().toISOString();
      setStep('plan', 'running', { startedAt });
      await this.saveProgress(run, { currentStep: 'plan', state });

      const plan = await planDramaScriptViaAmr(this.#deps.amr, actor, {
        title: run.title,
        script: run.input.script?.trim() || run.title,
        adaptationNote: run.input.adaptationNote,
        config: cfg,
        modelOverride: this.#deps.defaultLlmModel || cfg.llmModel,
        idempotencyKey: `${run.runId}:plan`,
      });
      await this.assertRunActive(run, signal);

      const srtKey = `workflow-apps/${run.workspaceId}/${run.runId}/subtitles.srt`;
      await this.#deps.storage.putObject(srtKey, Buffer.from(plan.srt, 'utf8'), 'text/plain; charset=utf-8');

      const outputs: Record<string, WorkflowAppArtifactRecord> = {
        ...state.outputs,
        subtitles: {
          slot: 'subtitles',
          label: 'Subtitles (SRT)',
          kind: 'subtitle',
          mimeType: 'text/plain; charset=utf-8',
          storageKey: srtKey,
          url: artifactUrl(run.appSlug, run.runId, 'subtitles'),
          bytes: Buffer.byteLength(plan.srt, 'utf8'),
        },
      };
      state = {
        ...state,
        plan,
        outputs,
        traces: [
          ...state.traces,
          {
            id: `trace_plan_${Date.now()}`,
            stepId: 'plan',
            operation: 'atomic_llm',
            model: plan.modelUsed ?? cfg.llmModel,
            requestId: `${run.runId}:plan`,
            status: 'succeeded',
            startedAt,
            finishedAt: new Date().toISOString(),
            detail: `${plan.characters.length} characters · ${plan.beats.length} shots`,
          },
        ],
      };
      setStep('plan', 'succeeded', {
        finishedAt: new Date().toISOString(),
        summary: `${plan.characters.length} characters · ${plan.beats.length} shots`,
      });
      await this.saveProgress(run, { currentStep: 'turnaround', state });
    }

    // 2. Character Turnaround Reference Sheet
    const needsTurnaround = !state.turnaround || state.turnaround.status !== 'succeeded';
    if (needsTurnaround) {
      await this.assertRunActive(run, signal);
      const version = state.turnaround?.version ?? 1;
      const startedAt = new Date().toISOString();
      const basePrompt = state.plan!.turnaroundPrompt || cfg.turnaroundPromptPrefix;
      const prompt = state.turnaround?.feedback
        ? `${basePrompt}. Adjustments: ${state.turnaround.feedback}`
        : basePrompt;
      const imageModel = run.input.imageModel?.trim() || cfg.imageModel;

      setStep('turnaround', 'running', { startedAt });
      state = {
        ...state,
        turnaround: {
          ...state.turnaround,
          version,
          prompt,
          status: 'running',
        },
      };
      await this.saveProgress(run, { currentStep: 'turnaround', state });

      const submitted = await this.#deps.amr.submitImage(actor, `${run.runId}:turnaround:v${version}`, {
        model: imageModel,
        prompt,
        aspect_ratio: '3:2',
      });
      if (submitted.taskId && (submitted.status === 'queued' || submitted.status === 'running')) {
        state = {
          ...state,
          turnaround: { ...state.turnaround!, mediaJobId: submitted.taskId },
        };
        try {
          await this.saveProgress(run, { currentStep: 'turnaround', state });
        } catch (err) {
          if (err instanceof RunCancelledError) {
            await this.#deps.amr.cancelTask(actor, 'image', submitted.taskId).catch(() => {});
          }
          throw err;
        }
      }
      const settled = await this.pollUntilSettled(run, actor, 'image', submitted, signal);
      await this.assertRunActive(run, signal);
      const { bytes, mimeType } = await resolveTaskBinary(this.#deps.amr, actor, 'image', settled, 'image/png');
      const turnaroundKey = `workflow-apps/${run.workspaceId}/${run.runId}/turnaround_v${version}.png`;
      await this.#deps.storage.putObject(turnaroundKey, bytes, mimeType);
      const tUrl = artifactUrl(run.appSlug, run.runId, 'turnaround');
      const nowIso = new Date().toISOString();
      const prevVersions = state.turnaround?.versions ?? [];

      state = {
        ...state,
        spentUsd: Number(((state.spentUsd ?? 0) + preset.castUsd).toFixed(2)),
        turnaround: {
          ...state.turnaround,
          version,
          prompt,
          mediaJobId: settled.taskId,
          url: tUrl,
          status: 'succeeded',
          progress: 100,
          versions: [...prevVersions, { version, prompt, url: tUrl, createdAt: nowIso }],
        },
        outputs: {
          ...state.outputs,
          turnaround: {
            slot: 'turnaround',
            label: `Turnaround V${version}`,
            kind: 'image',
            mimeType,
            storageKey: turnaroundKey,
            url: tUrl,
            bytes: bytes.byteLength,
          },
        },
        traces: [
          ...state.traces,
          {
            id: `trace_turn_${version}_${Date.now()}`,
            stepId: 'turnaround',
            operation: 'atomic_image',
            model: imageModel,
            requestId: `${run.runId}:turnaround:v${version}`,
            status: 'succeeded',
            startedAt,
            finishedAt: nowIso,
            mediaJobId: settled.taskId,
          },
        ],
      };
      setStep('turnaround', 'succeeded', { finishedAt: nowIso, summary: `Turnaround V${version} ready` });
    }

    // Independent worker-side approval gate: never enter video generation or stitch
    // for a confirm_turnaround run until the turnaround has been explicitly confirmed.
    if (run.mode === 'confirm_turnaround' && !state.turnaround?.confirmedAt) {
      const nowIso = new Date().toISOString();
      setStep('confirm_turnaround', 'awaiting_confirmation', { startedAt: nowIso });
      await this.saveProgress(run, {
        status: 'awaiting_confirmation',
        currentStep: 'confirm_turnaround',
        state,
        releaseLease: true,
      });
      return;
    }

    // 3. Concurrent Video Shots with Reference Sheet + Native Audio
    const plan = state.plan!;
    const skill = loadStandaloneDirectorSkill();
    const aspectRatio = run.input.aspectRatio || cfg.aspectRatio || '9:16';
    const preferredVideoModelId = run.input.videoModel?.trim() || preset.modelId || cfg.videoModel;
    const liveVideoModels = liveModels.filter((m) => m.modality === 'video');
    const matchedVideo =
      [preferredVideoModelId, ...(preset.fallbackModelIds ?? [])]
        .map((id) => liveVideoModels.find((m) => m.modelId === id))
        .find((m): m is AmrCatalogModel => Boolean(m)) ?? liveVideoModels[0];
    const resolvedVideoModelId = matchedVideo?.modelId ?? preferredVideoModelId;

    // Restitch must never trigger paid video clip generation for missing/failed clips.
    if (run.currentStep === 'stitch') {
      const existingShots = state.shots ?? [];
      if (
        existingShots.length === 0 ||
        existingShots.some((s) => s.status !== 'succeeded' || !state.outputs[s.slot]?.storageKey)
      ) {
        throw new Error('Cannot restitch: all video clips must be completed before stitching');
      }
    }

    let shots: WorkflowAppShotState[] =
      state.shots && state.shots.length > 0
        ? [...state.shots]
        : plan.beats.map((beat) => ({
            index: beat.index,
            slot: `shot_${String(beat.index).padStart(2, '0')}`,
            label: `Clip ${String(beat.index).padStart(2, '0')}`,
            version: 1,
            durationSec: snapDuration(beat.durationSec, matchedVideo),
            camera: beat.camera,
            dialogue: beat.dialogue,
            lines: beat.lines,
            visualPrompt: beat.visualPrompt,
            status: 'pending',
          }));

    if (shots.some((s) => s.status !== 'succeeded')) {
      await this.assertRunActive(run, signal);
      const startedAt = new Date().toISOString();
      setStep('shots', 'running', { startedAt });

      // Upload the turnaround sheet once so every new shot locks character consistency. Accepted tasks do not need it.
      const turnaround = state.outputs.turnaround;
      const turnaroundVersion = state.turnaround?.version ?? 1;
      const uploadReference = async (): Promise<string | undefined> => {
        const refBytes = turnaround?.storageKey ? await this.#deps.storage.getObjectBuffer(turnaround.storageKey) : null;
        if (!refBytes || refBytes.byteLength === 0) return undefined;
        return this.#deps.amr.uploadMedia(
          actor,
          refBytes,
          turnaround?.mimeType || 'image/png',
          `${run.runId}:turnaround:${turnaroundVersion}`,
        );
      };
      let reference: Promise<string | undefined> | undefined;

      const prefersReferenceRole =
        matchedVideo === undefined || matchedVideo.maxInputImages === undefined || matchedVideo.maxInputImages > 1;
      const refRole = prefersReferenceRole ? 'reference' : 'first_frame';

      await this.saveProgress(run, { currentStep: 'shots', state: { ...state, shots } });

      // Persist submitted shot task IDs serially so a concurrent POST /cancel always finds in-flight AMR tasks.
      let persistChain: Promise<void> = Promise.resolve();
      const recordSubmittedShotTask = (shotIndex: number, taskId: string, durationSec: number): Promise<void> => {
        persistChain = persistChain.then(async () => {
          shots = shots.map((s) => (s.index === shotIndex ? { ...s, status: 'running', mediaJobId: taskId, durationSec } : s));
          state = { ...state, shots };
          await this.saveProgress(run, { currentStep: 'shots', state });
        });
        return persistChain;
      };

      const shotResults = await Promise.all(
        shots.map(async (shot): Promise<{ shot: WorkflowAppShotState; artifact?: WorkflowAppArtifactRecord; cancelled?: boolean }> => {
          // A failed shot waits for its own reroll. Rerolling a sibling must not bill it again.
          if (shot.status === 'succeeded' || shot.status === 'failed') return { shot };
          let taskId = shot.mediaJobId;
          // An accepted task keeps the duration it was submitted with, whatever model is selected now.
          const duration = taskId ? shot.durationSec : snapDuration(shot.durationSec, matchedVideo);
          try {
            const amrRefAssetId = taskId ? undefined : await (reference ??= uploadReference());
            // After the upload, so a run cancelled meanwhile submits nothing.
            await this.assertRunActive(run, signal);
            const compiledPrompt = compileDramaAdVideoPromptWithSkill(
              { plan, shot, script: run.input.script, aspectRatio, maxLength: MAX_DRAMA_VIDEO_PROMPT_LENGTH },
              skill,
            );
            const buildPayload = (role: 'reference' | 'first_frame', includeRatio: boolean) => ({
              model: resolvedVideoModelId,
              prompt: compiledPrompt,
              duration,
              ...(includeRatio ? { ratio: aspectRatio } : {}),
              ...(matchedVideo?.supportsAudioToggle ? { generate_audio: true } : {}),
              ...(amrRefAssetId ? { images: [{ asset_id: amrRefAssetId, role }] } : {}),
            });

            let submitted: AmrMediaTaskResult;
            if (taskId) {
              submitted = { taskId, status: 'running' };
            } else {
              try {
                submitted = await this.#deps.amr.submitVideo(
                  actor,
                  `${run.runId}:${shot.slot}:v${shot.version}`,
                  buildPayload(refRole, refRole === 'reference'),
                );
              } catch (firstErr) {
                // Retry with first_frame without ratio ONLY after a definitive 400/422 rejection of
                // reference/ratio parameters — never after a timeout or 5xx where AMR may have billed.
                if (amrRefAssetId && refRole === 'reference' && isDefinitiveReferenceOrRatioRejection(firstErr)) {
                  await this.assertRunActive(run, signal);
                  submitted = await this.#deps.amr.submitVideo(
                    actor,
                    `${run.runId}:${shot.slot}:v${shot.version}:fb`,
                    buildPayload('first_frame', false),
                  );
                } else {
                  throw firstErr;
                }
              }
              taskId = submitted.taskId;
              if (taskId && (submitted.status === 'queued' || submitted.status === 'running')) {
                try {
                  await recordSubmittedShotTask(shot.index, taskId, duration);
                } catch (persistErr) {
                  if (persistErr instanceof RunCancelledError) {
                    await this.#deps.amr.cancelTask(actor, 'video', taskId).catch(() => {});
                  }
                  throw persistErr;
                }
              }
            }
            const settled = await this.pollUntilSettled(run, actor, 'video', submitted, signal);
            await this.assertRunActive(run, signal);
            const { bytes, mimeType } = await resolveTaskBinary(this.#deps.amr, actor, 'video', settled, 'video/mp4');
            const clipKey = `workflow-apps/${run.workspaceId}/${run.runId}/${shot.slot}_v${shot.version}.mp4`;
            await this.#deps.storage.putObject(clipKey, bytes, mimeType);
            const url = artifactUrl(run.appSlug, run.runId, shot.slot);
            const nextShot: WorkflowAppShotState = {
              ...shot,
              durationSec: duration,
              mediaJobId: settled.taskId,
              url,
              status: 'succeeded',
              progress: 100,
              stage: undefined,
              error: undefined,
            };
            const artifact: WorkflowAppArtifactRecord = {
              slot: shot.slot,
              label: shot.label,
              kind: 'video',
              mimeType,
              storageKey: clipKey,
              url,
              bytes: bytes.byteLength,
            };
            return { shot: nextShot, artifact };
          } catch (shotErr) {
            if (shotErr instanceof RunCancelledError || signal.aborted) {
              return { shot, cancelled: true };
            }
            const msg = shotErr instanceof Error ? shotErr.message : String(shotErr);
            // Only a file that is missing twice in a row counts as lost.
            const fileMissing = isNotFound(shotErr);
            const replaceable =
              !taskId || shotErr instanceof MediaTaskFailedError || (fileMissing && shot.stage === RENDER_FILE_MISSING);
            return {
              shot: {
                ...shot,
                durationSec: duration,
                mediaJobId: taskId,
                status: 'failed',
                stage: replaceable ? 'failed' : fileMissing ? RENDER_FILE_MISSING : 'request_state_unknown',
                error: msg.slice(0, 500),
              },
            };
          }
        }),
      );

      if (shotResults.some((r) => r.cancelled) || !(await this.isRunActive(run, signal))) {
        throw new RunCancelledError();
      }

      shots = shotResults.map((r) => r.shot);
      const outputs: Record<string, WorkflowAppArtifactRecord> = { ...state.outputs };
      for (const r of shotResults) {
        if (r.artifact) outputs[r.artifact.slot] = r.artifact;
      }
      const failed = shots.filter((s) => s.status === 'failed');
      state = { ...state, shots, outputs };
      if (failed.length > 0) {
        const errorMessage = `${failed[0].label}: ${failed[0].error ?? 'Generation failed'}`;
        setStep('shots', 'failed', { error: errorMessage });
        await this.saveProgress(run, {
          status: 'failed',
          currentStep: 'shots',
          state,
          errorMessage,
          releaseLease: true,
        });
        this.#deps.metrics?.runsCompletedTotal.inc({ slug: run.appSlug, status: 'failed' });
        return;
      }
      state = {
        ...state,
        spentUsd: Number(((state.spentUsd ?? 0) + preset.videoUsd).toFixed(2)),
      };
      setStep('shots', 'succeeded', {
        finishedAt: new Date().toISOString(),
        summary: `${shots.length}/${shots.length} clips rendered`,
      });
      await this.saveProgress(run, { currentStep: 'stitch', state });
    }

    // 4. FFmpeg Concat + Burned-in CJK Subtitles
    await this.assertRunActive(run, signal);
    const stitchStarted = new Date().toISOString();
    setStep('stitch', 'running', { startedAt: stitchStarted });
    await this.saveProgress(run, { currentStep: 'stitch', state });

    const clipBuffers: Array<{ index: number; buffer: Buffer }> = [];
    for (const shot of shots) {
      const storageKey = state.outputs[shot.slot]?.storageKey;
      if (!storageKey) throw new Error(`Missing stitched clip artifact for ${shot.slot}`);
      const buf = await this.#deps.storage.getObjectBuffer(storageKey);
      if (!buf) throw new Error(`Clip bytes not found in storage for ${shot.slot}`);
      clipBuffers.push({ index: shot.index, buffer: buf });
    }

    const stitched = await this.#deps.stitcher.stitch({
      workspaceId: run.workspaceId,
      runId: run.runId,
      clips: clipBuffers,
      srt: plan.srt,
    });
    await this.assertRunActive(run, signal);
    this.#deps.metrics?.subtitleBurnTotal.inc({ outcome: stitched.burnedSubtitles ? 'burned' : 'clean_fallback' });

    const finishedAt = new Date().toISOString();
    const outputs: Record<string, WorkflowAppArtifactRecord> = {
      ...state.outputs,
      clean: {
        slot: 'clean',
        label: 'Clean Cut (No Subtitles)',
        kind: 'video',
        mimeType: 'video/mp4',
        storageKey: stitched.cleanStorageKey,
        url: artifactUrl(run.appSlug, run.runId, 'clean'),
        bytes: stitched.cleanBytes,
      },
      final: {
        slot: 'final',
        label: 'Final Film',
        kind: 'video',
        mimeType: 'video/mp4',
        storageKey: stitched.finalStorageKey,
        url: artifactUrl(run.appSlug, run.runId, 'final'),
        bytes: stitched.finalBytes,
      },
    };
    state = { ...state, outputs };
    setStep('stitch', 'succeeded', {
      finishedAt,
      summary: stitched.burnedSubtitles ? 'Stitched with burned subtitles' : 'Stitched clean cut',
    });

    const milestone = prepareStandaloneWorkflowUsableMilestone({
      ...run,
      status: 'succeeded',
      currentStep: 'completed',
      state,
    });
    if (milestone) {
      state = { ...state, trackingUsable: milestone.nextTrackingUsable };
    }

    await this.saveProgress(run, {
      status: 'succeeded',
      currentStep: 'completed',
      state,
      errorMessage: null,
      releaseLease: true,
    });
    this.#deps.metrics?.runsCompletedTotal.inc({ slug: run.appSlug, status: 'succeeded' });
    if (milestone) {
      trackStandaloneWorkflowRunUsableReached(
        this.#deps.trackingSink,
        { ...run, status: 'succeeded', currentStep: 'completed', state },
        milestone.emitSeq,
        actorSnapshot,
      );
    }
  }

  private async executeAtomicChainRun(
    app: WorkflowAppDefinition,
    run: WorkflowAppRunRecord,
    actor: AmrAttribution,
    actorSnapshot: StoredActorSnapshot | null,
    signal: AbortSignal,
  ): Promise<void> {
    const specs = app.config.steps ?? [];
    if (specs.length === 0) throw new Error(`Workflow app "${app.slug}" has no steps`);
    const values = run.input.values ?? {};
    let state: WorkflowAppRunState = {
      steps: [...run.state.steps],
      outputs: { ...run.state.outputs },
      traces: [...run.state.traces],
      ...(run.state.trackingUsable ? { trackingUsable: run.state.trackingUsable } : {}),
    };
    let prevStorageKey: string | undefined;
    let prevMime: string | undefined;

    for (const spec of specs) {
      if (spec.kind !== 'image' && spec.kind !== 'video') {
        throw new Error(`Unsupported atomic_chain step kind "${spec.kind}"`);
      }
      await this.assertRunActive(run, signal);
      const startedAt = new Date().toISOString();
      state = {
        ...state,
        steps: state.steps.map((s) => (s.id === spec.id ? { ...s, status: 'running', startedAt } : s)),
      };
      await this.saveProgress(run, { currentStep: spec.id, state });

      const prompt = interpolateTemplate(spec.promptTemplate, values);
      let refAssetId: string | undefined;
      if (spec.usePreviousAssetRef && prevStorageKey) {
        const bytes = await this.#deps.storage.getObjectBuffer(prevStorageKey);
        if (bytes) {
          refAssetId = await this.#deps.amr.uploadMedia(actor, bytes, prevMime || 'image/png', `${run.runId}:${spec.id}:ref`);
        }
      }

      const submitted =
        spec.kind === 'image'
          ? await this.#deps.amr.submitImage(actor, `${run.runId}:${spec.id}`, {
              model: spec.model || 'seedream-5.0-flash',
              prompt,
              ...(spec.aspectRatio ? { aspect_ratio: spec.aspectRatio } : {}),
            })
          : await this.#deps.amr.submitVideo(actor, `${run.runId}:${spec.id}`, {
              model: spec.model || 'doubao-seedance-2-6-261215',
              prompt,
              duration: spec.durationSec ?? 5,
              ...(spec.aspectRatio ? { ratio: spec.aspectRatio } : {}),
              ...(refAssetId ? { images: [{ asset_id: refAssetId, role: 'reference' }] } : {}),
            });
      if (submitted.taskId && (submitted.status === 'queued' || submitted.status === 'running')) {
        state = {
          ...state,
          traces: [
            ...state.traces,
            {
              id: `trace_${spec.id}_${Date.now()}`,
              stepId: spec.id,
              operation: spec.kind === 'image' ? 'atomic_image' : 'atomic_video',
              model: spec.model || (spec.kind === 'image' ? 'seedream-5.0-flash' : 'doubao-seedance-2-6-261215'),
              requestId: `${run.runId}:${spec.id}`,
              status: 'running',
              startedAt,
              mediaJobId: submitted.taskId,
            },
          ],
        };
        try {
          await this.saveProgress(run, { currentStep: spec.id, state });
        } catch (err) {
          if (err instanceof RunCancelledError) {
            await this.#deps.amr.cancelTask(actor, spec.kind, submitted.taskId).catch(() => {});
          }
          throw err;
        }
      }
      const settled = await this.pollUntilSettled(run, actor, spec.kind, submitted, signal);
      await this.assertRunActive(run, signal);
      const { bytes, mimeType } = await resolveTaskBinary(
        this.#deps.amr,
        actor,
        spec.kind,
        settled,
        spec.kind === 'image' ? 'image/png' : 'video/mp4',
      );
      const ext = spec.kind === 'image' ? 'png' : 'mp4';
      const storageKey = `workflow-apps/${run.workspaceId}/${run.runId}/${spec.id}.${ext}`;
      await this.#deps.storage.putObject(storageKey, bytes, mimeType);
      prevStorageKey = storageKey;
      prevMime = mimeType;

      const finishedAt = new Date().toISOString();
      const url = artifactUrl(run.appSlug, run.runId, spec.id);
      state = {
        ...state,
        outputs: {
          ...state.outputs,
          [spec.id]: {
            slot: spec.id,
            label: spec.label,
            kind: spec.kind,
            mimeType,
            storageKey,
            url,
            bytes: bytes.byteLength,
          },
        },
        steps: state.steps.map((s) => (s.id === spec.id ? { ...s, status: 'succeeded', finishedAt } : s)),
        traces: state.traces.map((t) =>
          t.stepId === spec.id && t.mediaJobId === settled.taskId ? { ...t, status: 'succeeded', finishedAt } : t,
        ),
      };
      await this.saveProgress(run, { currentStep: spec.id, state });
    }

    const milestone = prepareStandaloneWorkflowUsableMilestone({
      ...run,
      status: 'succeeded',
      currentStep: 'completed',
      state,
    });
    if (milestone) {
      state = { ...state, trackingUsable: milestone.nextTrackingUsable };
    }

    await this.saveProgress(run, {
      status: 'succeeded',
      currentStep: 'completed',
      state,
      errorMessage: null,
      releaseLease: true,
    });
    this.#deps.metrics?.runsCompletedTotal.inc({ slug: run.appSlug, status: 'succeeded' });
    if (milestone) {
      trackStandaloneWorkflowRunUsableReached(
        this.#deps.trackingSink,
        { ...run, status: 'succeeded', currentStep: 'completed', state },
        milestone.emitSeq,
        actorSnapshot,
      );
    }
  }
}
