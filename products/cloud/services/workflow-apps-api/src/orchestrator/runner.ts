import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { AmrAttribution, AmrCatalogModel, CloudAmrClient } from '@open-design/cloud-amr-kit';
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
import { loadStandaloneDirectorSkill, planDramaScriptViaAmr } from './planner.ts';

function artifactUrl(slug: string, runId: string, slot: string): string {
  return workflowAppsStandaloneApiPath(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(slot)}`,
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
  #stopped = false;
  #loopPromise: Promise<void> | null = null;

  constructor(deps: StandaloneRunnerDeps) {
    this.#deps = deps;
    this.#workerId = deps.workerId ?? `wf-worker-${randomUUID().slice(0, 8)}`;
    this.#leaseMs = deps.leaseMs ?? 180_000;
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

    const heartbeat = setInterval(() => {
      void this.#deps.store
        .renewRunLease(run.workspaceId, run.runId, this.#workerId, this.#leaseMs)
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
        await this.executeDramaAdRun(app, run, actor);
      } else {
        await this.executeAtomicChainRun(app, run, actor);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.#deps.store.updateRunProgress(run.workspaceId, run.runId, {
        status: 'failed',
        errorMessage: message.slice(0, 1000),
        expectedLeaseOwner: this.#workerId,
        releaseLease: true,
      });
      this.#deps.metrics?.runsCompletedTotal.inc({ slug: run.appSlug, status: 'failed' });
    } finally {
      clearInterval(heartbeat);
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
      throw new Error('Workflow run lease lost or run was cancelled');
    }
  }

  private async pollUntilSettled(
    actor: AmrAttribution,
    kind: 'image' | 'video',
    initial: Awaited<ReturnType<CloudAmrClient['submitImage']>>,
    maxWaitMs = 600_000,
  ) {
    let current = initial;
    const deadline = Date.now() + maxWaitMs;
    const sleepMs = this.#deps.mediaPollDelayMs ?? 3_000;
    while (current.status === 'queued' || current.status === 'running') {
      if (!current.taskId) throw new Error(`AMR ${kind} task did not return a task_id`);
      if (Date.now() > deadline) throw new Error(`Timed out waiting for AMR ${kind} task ${current.taskId}`);
      await delay(sleepMs);
      current =
        kind === 'image'
          ? await this.#deps.amr.inspectImageTask(actor, current.taskId)
          : await this.#deps.amr.inspectVideoTask(actor, current.taskId);
    }
    if (current.status === 'failed') {
      throw new Error(current.errorMessage || `AMR ${kind} generation failed`);
    }
    return current;
  }

  private async executeDramaAdRun(
    app: WorkflowAppDefinition,
    run: WorkflowAppRunRecord,
    actor: AmrAttribution,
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
      const settled = await this.pollUntilSettled(actor, 'image', submitted);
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

      if (run.mode === 'confirm_turnaround' && !state.turnaround?.confirmedAt) {
        setStep('confirm_turnaround', 'awaiting_confirmation', { startedAt: nowIso });
        await this.saveProgress(run, {
          status: 'awaiting_confirmation',
          currentStep: 'confirm_turnaround',
          state,
          releaseLease: true,
        });
        return;
      }
      await this.saveProgress(run, { currentStep: 'shots', state });
    }

    // 3. Concurrent 9:16 Video Shots with Reference Sheet + Native Audio
    const plan = state.plan!;
    const skill = loadStandaloneDirectorSkill();
    const preferredVideoModelId = run.input.videoModel?.trim() || preset.modelId || cfg.videoModel;
    const liveVideoModels = liveModels.filter((m) => m.modality === 'video');
    const matchedVideo =
      [preferredVideoModelId, ...(preset.fallbackModelIds ?? [])]
        .map((id) => liveVideoModels.find((m) => m.modelId === id))
        .find((m): m is AmrCatalogModel => Boolean(m)) ?? liveVideoModels[0];
    const resolvedVideoModelId = matchedVideo?.modelId ?? preferredVideoModelId;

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

    const pendingShots = shots.filter((s) => s.status !== 'succeeded');
    if (pendingShots.length > 0) {
      const startedAt = new Date().toISOString();
      setStep('shots', 'running', { startedAt });

      // Upload turnaround reference sheet once to AMR media uploads so every shot locks character consistency
      let amrRefAssetId: string | undefined;
      const turnaroundKey = state.outputs.turnaround?.storageKey;
      if (turnaroundKey) {
        const refBytes = await this.#deps.storage.getObjectBuffer(turnaroundKey);
        if (refBytes && refBytes.byteLength > 0) {
          amrRefAssetId = await this.#deps.amr.uploadMedia(
            actor,
            refBytes,
            state.outputs.turnaround?.mimeType || 'image/png',
            `${run.runId}:turnaround:${state.turnaround?.version ?? 1}`,
          );
        }
      }

      const prefersReferenceRole =
        matchedVideo === undefined || matchedVideo.maxInputImages === undefined || matchedVideo.maxInputImages > 1;
      const refRole = prefersReferenceRole ? 'reference' : 'first_frame';

      await this.saveProgress(run, { currentStep: 'shots', state: { ...state, shots } });

      const shotResults = await Promise.all(
        shots.map(async (shot): Promise<{ shot: WorkflowAppShotState; artifact?: WorkflowAppArtifactRecord; error?: string }> => {
          if (shot.status === 'succeeded') return { shot };
          const compiledPrompt = compileDramaAdVideoPromptWithSkill(
            { plan, shot, script: run.input.script, maxLength: MAX_DRAMA_VIDEO_PROMPT_LENGTH },
            skill,
          );
          const duration = snapDuration(shot.durationSec, matchedVideo);
          const buildPayload = (role: 'reference' | 'first_frame', includeRatio: boolean) => ({
            model: resolvedVideoModelId,
            prompt: compiledPrompt,
            duration,
            ...(includeRatio ? { ratio: cfg.aspectRatio || '9:16' } : {}),
            ...(matchedVideo?.supportsAudioToggle ? { generate_audio: true } : {}),
            ...(amrRefAssetId ? { images: [{ asset_id: amrRefAssetId, role }] } : {}),
          });

          try {
            let submitted;
            try {
              submitted = await this.#deps.amr.submitVideo(
                actor,
                `${run.runId}:${shot.slot}:v${shot.version}`,
                buildPayload(refRole, refRole === 'reference'),
              );
            } catch (firstErr) {
              // Retry once with first_frame without ratio if upstream rejected reference+ratio
              if (amrRefAssetId && refRole === 'reference') {
                submitted = await this.#deps.amr.submitVideo(
                  actor,
                  `${run.runId}:${shot.slot}:v${shot.version}:fb`,
                  buildPayload('first_frame', false),
                );
              } else {
                throw firstErr;
              }
            }
            const settled = await this.pollUntilSettled(actor, 'video', submitted);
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
            const msg = shotErr instanceof Error ? shotErr.message : String(shotErr);
            return {
              shot: { ...shot, status: 'failed', error: msg.slice(0, 500) },
              error: `${shot.label}: ${msg}`,
            };
          }
        }),
      );

      shots = shotResults.map((r) => r.shot);
      const outputs: Record<string, WorkflowAppArtifactRecord> = { ...state.outputs };
      for (const r of shotResults) {
        if (r.artifact) outputs[r.artifact.slot] = r.artifact;
      }
      const failed = shotResults.filter((r) => r.error);
      state = { ...state, shots, outputs };
      if (failed.length > 0) {
        setStep('shots', 'failed', { error: failed[0].error });
        await this.saveProgress(run, {
          status: 'failed',
          currentStep: 'shots',
          state,
          errorMessage: failed[0].error,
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

    await this.saveProgress(run, {
      status: 'succeeded',
      currentStep: 'completed',
      state,
      errorMessage: null,
      releaseLease: true,
    });
    this.#deps.metrics?.runsCompletedTotal.inc({ slug: run.appSlug, status: 'succeeded' });
  }

  private async executeAtomicChainRun(
    app: WorkflowAppDefinition,
    run: WorkflowAppRunRecord,
    actor: AmrAttribution,
  ): Promise<void> {
    const specs = app.config.steps ?? [];
    if (specs.length === 0) throw new Error(`Workflow app "${app.slug}" has no steps`);
    const values = run.input.values ?? {};
    let state: WorkflowAppRunState = {
      steps: [...run.state.steps],
      outputs: { ...run.state.outputs },
      traces: [...run.state.traces],
    };
    let prevStorageKey: string | undefined;
    let prevMime: string | undefined;

    for (const spec of specs) {
      if (spec.kind !== 'image' && spec.kind !== 'video') {
        throw new Error(`Unsupported atomic_chain step kind "${spec.kind}"`);
      }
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
      const settled = await this.pollUntilSettled(actor, spec.kind, submitted);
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
      };
      await this.saveProgress(run, { currentStep: spec.id, state });
    }

    await this.saveProgress(run, {
      status: 'succeeded',
      currentStep: 'completed',
      state,
      errorMessage: null,
      releaseLease: true,
    });
    this.#deps.metrics?.runsCompletedTotal.inc({ slug: run.appSlug, status: 'succeeded' });
  }
}
