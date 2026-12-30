import { visualSourceIndices } from '../../shared/drama-ad-visual.ts';
import { incompatibleDramaClip } from '../../shared/drama-ad-video.ts';
import { dramaDurations } from '../../shared/drama-ad-video-options.ts';
import { planDramaScript } from '../../shared/drama-ad-timeline.ts';
import { checkedTargetDurations } from './workflow-app-drama-target.ts';
import { hasDramaReferences, preflightReferences } from './workflow-app-drama-references.ts';
import {
  DRAMA_AD_MODEL_PRESETS,
  findDramaAdModelPreset,
  type WorkflowAppArtifactRecord,
  type WorkflowAppDefinition,
  type WorkflowAppDramaAdConfig,
  type WorkflowAppDramaPlan,
  type WorkflowAppRunInput,
  type WorkflowAppRunRecord,
  type WorkflowAppRunState,
  type WorkflowAppShotState,
} from '../../shared/workflow-apps.ts';
import type { Model } from '../../shared/gateway.ts';
import type { AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { Logger } from '../infra/logger.ts';
import type { MediaJobPort } from '../routes/models.ts';
import {
  DEFAULT_DRAMA_AD_CONFIG,
  pad2,
  runArtifactUrl,
  upsertStep,
  upsertTrace,
  type WorkflowAppAssetByteReader,
  type WorkflowAppLlmPort,
} from './workflow-app-runner-helpers.ts';
import {
  resolveDramaAdVideoTarget,
  resolveDramaPlanSchedule,
  verifyDramaSourceTimeline,
} from './workflow-app-drama-director.ts';
import { advanceDramaImages, needsDramaImageOrder } from './workflow-app-drama-images.ts';
import { checkReviewVersions, reviewedSceneInput } from './workflow-app-drama-review.ts';
import { advanceDramaShots } from './workflow-app-drama-media.ts';
import { WorkflowAppLeaseLostError } from './workflow-app-llm.ts';
import { checkTemplateModel, confirmTemplateEstimate, verifyDramaEstimate } from './workflow-app-drama-template.ts';
import { DramaClipAspectError, DramaClipDurationError, type WorkflowAppStitchPort } from './workflow-app-stitcher.ts';
import type { WorkflowAppsStore } from './workflow-apps-store.ts';

type ProductReference = NonNullable<WorkflowAppRunInput['productReference']>;

export type ResolveDramaProducts = (
  actor: AuthContext, references: readonly ProductReference[],
) => Promise<readonly (ProductReference & { modality: string; mimeType: string; sizeBytes: number })[]>;

export interface DramaAdRunnerContext {
  readonly resolveProducts?: ResolveDramaProducts;
  readonly store: WorkflowAppsStore;
  readonly mediaJobs: Pick<MediaJobPort, 'submitGeneration' | 'getJob' | 'cancelJob'> & Partial<Pick<MediaJobPort, 'resumeJob'>>;
  readonly listModels?: (auth: AuthContext) => Promise<readonly Model[]>;
  readonly readAssetBytes?: WorkflowAppAssetByteReader;
  readonly llm: WorkflowAppLlmPort;
  readonly stitcher: WorkflowAppStitchPort;
  readonly logger?: Logger;
  readonly workerId: string;
  readonly leaseMs: number;
}

// Resuming or rerolling must reproduce the timing used for the paid storyboard.
function savedTimelineMode(plan: WorkflowAppDramaPlan) {
  if (plan.timingMode === 'smart' && !plan.timingVersion) return 'smart-v1';
  return plan.timingMode ?? 'legacy';
}

function stripProviderPrefix(raw?: string): string | undefined {
  if (!raw?.trim()) return undefined;
  const trimmed = raw.trim();
  return trimmed.includes(':') ? trimmed.slice(trimmed.indexOf(':') + 1).trim() || undefined : trimmed;
}

export function dramaAdConfig(app: WorkflowAppDefinition, input: WorkflowAppRunInput): WorkflowAppDramaAdConfig {
  return {
    ...DEFAULT_DRAMA_AD_CONFIG,
    ...app.config.dramaAd,
    aspectRatio: input.aspectRatio ?? app.config.dramaAd?.aspectRatio ?? DEFAULT_DRAMA_AD_CONFIG.aspectRatio,
    imageModel: stripProviderPrefix(input.imageModel) ?? app.config.dramaAd?.imageModel ?? DEFAULT_DRAMA_AD_CONFIG.imageModel,
    videoModel: stripProviderPrefix(input.videoModel) ?? findDramaAdModelPreset(input.modelPresetId).modelId,
  };
}

/** Fail closed for a landscape order even if the catalog changed during approval. */
export function checkDramaLandscape(app: WorkflowAppDefinition, inputs: readonly WorkflowAppRunInput[], models: readonly Model[]) {
  for (const input of inputs) {
    if (input.aspectRatio !== '16:9') continue;
    const cfg = dramaAdConfig(app, input);
    const model = models.find(m => m.modality === 'video' && m.modelId === cfg.videoModel);
    if (!model || incompatibleDramaClip(model, [], cfg.aspectRatio) === 0) {
      throw new CloudError('INVALID_ARGUMENT', 'Select a video model that supports a 16:9 frame with reference images.', { status: 400 });
    }
  }
}

export function preflightDramaProducts(
  deps: Pick<DramaAdRunnerContext, 'resolveProducts' | 'listModels'>,
  actor: AuthContext, app: WorkflowAppDefinition, inputs: readonly WorkflowAppRunInput[],
  videoOnly = false, useSheetOnly?: boolean,
) {
  return preflightReferences(deps, actor, app, inputs, dramaAdConfig, videoOnly, useSheetOnly);
}

async function loadLiveModels(ctx: DramaAdRunnerContext, actor: AuthContext): Promise<readonly Model[]> {
  if (!ctx.listModels) return [];
  try {
    return await ctx.listModels(actor);
  } catch {
    // fail-open: fall back to configured model ID when live catalog lookup is unavailable.
    return [];
  }
}

export async function advanceDramaAdRun(
  ctx: DramaAdRunnerContext,
  app: WorkflowAppDefinition,
  run: WorkflowAppRunRecord,
  actor: AuthContext,
): Promise<void> {
  const preset = findDramaAdModelPreset(run.input.modelPresetId);
  const cfg = dramaAdConfig(app, run.input);
  const product = run.input.productReference;
  const hasProductReference = Boolean(product);
  const hasReferences = hasDramaReferences(run.input);
  const nowIso = new Date().toISOString();
  let state: WorkflowAppRunState = run.state;

  // Stage 1A: Plan every new script through the same director.
  if (!state.plan) {
    if (!(await ctx.store.renewRunLease(run.workspaceId, run.runId, ctx.workerId, ctx.leaseMs))) {
      return;
    }
    const startedAt = state.steps.find(step => step.id === 'plan')?.startedAt ?? nowIso;
    const planning = await ctx.store.updateRunProgress(run.workspaceId, run.runId, {
      currentStep: 'plan',
      state: { ...state, steps: upsertStep(state.steps, 'plan', { status: 'running', startedAt }) },
      expectedLeaseOwner: ctx.workerId,
      releaseLease: false,
    });
    if (!planning) return;
    const script = run.input.script || run.input.title || run.title;
    const models = hasReferences ? await preflightDramaProducts(ctx, actor, app, [run.input]) : undefined;
    const original = run.input.timingMode === 'original' ||
      (!ctx.llm.commerceDirector && planDramaScript(script, cfg.shotCount, run.input.timingMode).timingMode === 'original');
    const liveModels = models ?? (ctx.llm.commerceDirector || !original || cfg.aspectRatio === '16:9'
      ? await loadLiveModels(ctx, actor) : []);
    checkDramaLandscape(app, [run.input], liveModels);
    const targetDurationsSec = checkedTargetDurations(run.input, liveModels);
    const { baseSchedule, schedule: capped, maxClipSec } = resolveDramaPlanSchedule({
      script, shotCount: cfg.shotCount, targetDurationsSec, timingMode: run.input.timingMode, adaptationNote: run.input.adaptationNote,
      commerceDirector: Boolean(ctx.llm.commerceDirector), liveModels,
      preferredModelId: cfg.videoModel, fallbackModelIds: preset.fallbackModelIds, aspectRatio: cfg.aspectRatio,
    });
    const estimate = run.input.adaptedDurationsSec;
    if (estimate && !baseSchedule && !targetDurationsSec) {
      verifyDramaEstimate(estimate, planDramaScript(script, cfg.shotCount, run.input.timingMode, maxClipSec).shots);
    }
    const schedule = baseSchedule && confirmTemplateEstimate(baseSchedule, liveModels, cfg, estimate, capped);
    const requestId = `${run.runId}_llm_plan`;
    let plan: WorkflowAppDramaPlan;
    try {
      plan = await ctx.llm.planDramaAd({
        title: run.input.title || run.title,
        script,
        commerce: schedule,
        ...(targetDurationsSec && { targetDurationsSec }),
        timingMode: run.input.timingMode,
        ...(maxClipSec ? { maxClipSec } : {}),
        hasProductReference,
        hasSceneReference: Boolean(run.input.sceneReference || run.input.generateScene),
        visualRequirements: run.input.visualRequirements,
        visualReferenceCount: run.input.visualReferences?.length,
        visualReferenceTargets: run.input.visualReferenceTargets,
        adaptationNote: run.input.adaptationNote,
        config: cfg,
        requestId,
        actor,
        onHeartbeat: () => ctx.store.renewRunLease(run.workspaceId, run.runId, ctx.workerId, ctx.leaseMs),
      });
    } catch (error) {
      if (error instanceof WorkflowAppLeaseLostError) {
        return;
      }
      throw error;
    }

    if (run.input.visualReferenceTargets) {
      plan = { ...plan, sceneReferenceIndices: visualSourceIndices(run.input, 'scene') };
    }
    if (estimate) verifyDramaEstimate(estimate, plan.beats);
    if (schedule && plan.templateId !== schedule.templateId) {
      throw new Error('The packaged director is unavailable. No images or videos were submitted.');
    }
    if (run.input.timingMode === 'original' && (!plan.sourceTimeline || plan.timingMode !== 'original')) {
      throw new Error('The storyboard did not preserve the requested original timing.');
    }
    if (plan.sourceTimeline) {
      verifyDramaSourceTimeline(script, cfg.shotCount, plan.beats, savedTimelineMode(plan), plan.templateId,
        plan.durationChoicesSec ?? plan.maxClipSec, plan.voiceReadings, undefined, targetDurationsSec);
    }
    const shots: WorkflowAppShotState[] = plan.beats.map((beat) => ({
      index: beat.index,
      slot: `shot_${pad2(beat.index)}`,
      label: `Clip ${pad2(beat.index)}`,
      version: 1,
      durationSec: beat.durationSec,
      camera: beat.camera,
      dialogue: beat.dialogue,
      ...(beat.lines?.length ? { lines: beat.lines } : {}),
      visualPrompt: beat.visualPrompt,
      status: 'pending',
    }));

    const finishedIso = new Date().toISOString();
    const outputs: Record<string, WorkflowAppArtifactRecord> = {
      ...state.outputs,
      storyboard: {
        slot: 'storyboard',
        label: 'Storyboard',
        kind: 'json',
        mimeType: 'application/json; charset=utf-8',
        url: runArtifactUrl(run.appSlug, run.runId, 'storyboard'),
        summary: `${plan.beats.length} shots · ${plan.characters.length} characters`,
      },
      subtitles: {
        slot: 'subtitles',
        label: 'Subtitles',
        kind: 'subtitle',
        mimeType: 'text/plain; charset=utf-8',
        url: runArtifactUrl(run.appSlug, run.runId, 'subtitles'),
        summary: `SRT · ${plan.srt.match(/ --> /g)?.length ?? 0} cues`,
      },
    };

    state = {
      ...state,
      plan,
      shots,
      outputs,
      steps: upsertStep(state.steps, 'plan', {
        status: 'succeeded',
        startedAt,
        finishedAt: finishedIso,
        summary: `${plan.characters.length} characters · ${plan.beats.length} shots`,
      }),
      traces: upsertTrace(state.traces, {
        id: `trace_${requestId}`,
        stepId: 'plan',
        operation: 'atomic_llm',
        model: plan.modelUsed ?? plan.templateId ?? cfg.llmModel,
        requestId,
        status: 'succeeded',
        startedAt,
        finishedAt: finishedIso,
        detail: `${plan.beats.length} beats + SRT`,
      }),
    };

    await ctx.store.updateRunProgress(run.workspaceId, run.runId, {
      status: 'running',
      currentStep: 'turnaround',
      state,
      expectedLeaseOwner: ctx.workerId,
      releaseLease: true,
      nextPollDelayMs: 0,
    });
    return;
  }

  const needsImage = needsDramaImageOrder(run);
  const needsVideo = state.turnaround?.status === 'succeeded' && !run.input.generateScene &&
    (!state.scene || state.scene.status === 'succeeded') &&
    (run.mode === 'auto' || state.turnaround.confirmedAt) &&
    state.shots?.some((shot) => shot.status === 'pending' && !shot.mediaJobId && shot.stage !== 'recovery_only');
  if ((needsImage || needsVideo) && run.input.timingMode === 'original' &&
      (!state.plan.sourceTimeline || state.plan.timingMode !== 'original')) {
    throw new Error('The saved storyboard does not preserve the requested original timing.');
  }
  const targetDurations = run.input.targetDurationSec ? run.input.adaptedDurationsSec : undefined;
  if (targetDurations && (needsImage || needsVideo)) {
    verifyDramaEstimate(targetDurations, state.plan.beats);
    if (!state.plan.sourceTimeline) verifyDramaEstimate(targetDurations, state.shots ?? []);
  }
  if (state.plan.sourceTimeline && (needsImage || needsVideo)) {
    verifyDramaSourceTimeline(
      run.input.script || run.input.title || run.title, cfg.shotCount, state.shots ?? [], savedTimelineMode(state.plan), state.plan.templateId,
      state.plan.durationChoicesSec ?? state.plan.maxClipSec, state.plan.voiceReadings, state.plan.beats,
      targetDurations,
    );
  }

  // Stage 1B: generate missing images only; the pair shares one approval.
  if (state.turnaround?.status !== 'succeeded' || run.input.generateScene ||
      (state.scene && state.scene.status !== 'succeeded')) {
    let liveModels: readonly Model[] = [];
    if (needsImage) {
      if (!(await ctx.store.renewRunLease(run.workspaceId, run.runId, ctx.workerId, ctx.leaseMs))) {
        return;
      }
      // Each image order rechecks its own filtered references in prepareDramaImage.
      // Previously queued redraws can still carry the superseded scene pin.
      const input = state.scene?.status === 'pending' ? reviewedSceneInput(run.input, state.scene) : run.input;
      liveModels = hasReferences
        ? await preflightDramaProducts(ctx, actor, app, [input], true, Boolean(state.plan.templateId))
        : await loadLiveModels(ctx, actor);
      checkDramaLandscape(app, [run.input], liveModels);
      if (state.plan.templateId) checkTemplateModel(liveModels, cfg, state.shots ?? []);
      // Check the whole locked plan before spending on a sheet. Recheck at
      // video submission because the catalog can change during review.
      const { matchedVideoModel } = resolveDramaAdVideoTarget({
        liveModels, preferredModelId: cfg.videoModel, fallbackModelIds: preset.fallbackModelIds,
        aspectRatio: cfg.aspectRatio,
      });
      if (ctx.listModels && run.input.videoModel && matchedVideoModel?.modelId !== cfg.videoModel) {
        throw new Error('Selected video model is unavailable. No substitute was submitted.');
      }
      if (targetDurations && (!matchedVideoModel || !dramaDurations(matchedVideoModel))) {
        throw new Error('Choose a video model that supports a fixed duration.');
      }
      const issue = incompatibleDramaClip(matchedVideoModel, state.plan.sourceTimeline || targetDurations ? state.shots ?? [] : [], cfg.aspectRatio);
      if (issue !== undefined) {
        const detail = issue === 0 ? 'use a turnaround reference for this aspect ratio' : `render ${issue}s clips`;
        throw new Error(`The selected video model cannot ${detail}. Choose another model before generating.`);
      }
    }
    return advanceDramaImages(ctx, actor, run, cfg, liveModels, preset.castUsd, nowIso);
  }

  if (run.mode === 'confirm_turnaround' &&
      (!state.turnaround.confirmedAt || (state.scene && !state.scene.confirmedAt))) {
    await ctx.store.updateRunProgress(run.workspaceId, run.runId, {
      status: 'awaiting_confirmation',
      currentStep: 'confirm_turnaround',
      expectedLeaseOwner: ctx.workerId,
      releaseLease: true,
    });
    return;
  }

  // Stage 2A: Concurrent atomic video generation (`mediaJobs`)
  const existingShots = state.shots ?? [];
  const allShotsDone = existingShots.length > 0 && existingShots.every((s) => s.status === 'succeeded');

  if (!allShotsDone) {
    let liveModels: readonly Model[] = [];
    if (needsVideo) {
      if (state.scene) checkReviewVersions(run, { turnaround: state.turnaround.version, scene: state.scene.version });
      liveModels = hasReferences
        ? await preflightDramaProducts(ctx, actor, app, [run.input], true, Boolean(state.plan.templateId))
        : await loadLiveModels(ctx, actor);
    }
    const target = resolveDramaAdVideoTarget({
      liveModels,
      preferredModelId: cfg.videoModel,
      fallbackModelIds: preset.fallbackModelIds,
      aspectRatio: cfg.aspectRatio,
      turnaroundAssetId: state.turnaround.assetId,
      turnaroundVersionId: state.turnaround.versionId,
    });
    const { matchedVideoModel, turnaroundRef } = target;
    if (needsVideo) {
      if (targetDurations && (!matchedVideoModel || !dramaDurations(matchedVideoModel))) {
        throw new Error('Choose a video model that supports a fixed duration.');
      }
      checkDramaLandscape(app, [run.input], liveModels);
      if (cfg.aspectRatio === '16:9' && target.resolvedRatio !== cfg.aspectRatio) {
        throw new Error('The selected model cannot preserve the requested 16:9 video frame.');
      }
    }
    if (needsVideo && state.plan.templateId) {
      checkTemplateModel(liveModels, cfg, existingShots.filter(s => s.status === 'pending' && !s.mediaJobId));
    }
    if (needsVideo && existingShots.some(s => s.retryPart) &&
        (!matchedVideoModel || matchedVideoModel.modelId !== cfg.videoModel)) {
      throw new Error('Selected video model is unavailable for split retries. No substitute was submitted.');
    }
    if (needsVideo && ctx.listModels && run.input.videoModel && matchedVideoModel?.modelId !== cfg.videoModel) {
      throw new Error('Selected video model is unavailable. No substitute was submitted.');
    }
    if (needsVideo && incompatibleDramaClip(matchedVideoModel, [], cfg.aspectRatio) === 0) {
      throw new Error('The selected video model cannot use a turnaround reference for this aspect ratio.');
    }
    if (needsVideo) {
      // Recheck access once before fan-out: a reviewed sheet can be deleted or revoked before approval.
      const ref = turnaroundRef[0];
      if (!ref) throw new Error('The turnaround image is unavailable. No video was submitted.');
      if (ctx.resolveProducts) {
        const [image] = await ctx.resolveProducts(actor, [ref]);
        if (!image || image.assetId !== ref.assetId || image.versionId !== ref.versionId ||
            image.modality !== 'image' || !Number.isSafeInteger(image.sizeBytes) || image.sizeBytes < 1) {
          throw new Error('The turnaround image is unavailable. No video was submitted.');
        }
      }
    }
    if (needsVideo && (hasReferences || state.plan.templateId)) {
      if (turnaroundRef.length !== 1 || turnaroundRef[0].role !== 'reference') {
        throw new Error('Missing turnaround reference for this shot.');
      }
    }
    return advanceDramaShots(ctx, run, actor, {
      target,
      currentPlan: state.plan,
      aspectRatio: cfg.aspectRatio,
      nowIso,
    });
  }

  // Stage 2B: Atomic FFmpeg stitch (clean + subtitled final) & S3 persistence
  if (!(await ctx.store.renewRunLease(run.workspaceId, run.runId, ctx.workerId, ctx.leaseMs))) {
    return;
  }
  const versionSig = existingShots.map((s) => `v${s.version || 1}`).join('_');
  const stitchRequestId = `${run.runId}:ffmpeg_stitch_${versionSig}`;
  const clips: { index: number; buffer: Buffer }[] = [];
  for (const shot of existingShots) {
    if (!ctx.readAssetBytes || !shot.assetId || !shot.versionId) {
      throw new Error(`Missing clip asset reference or reader for ${shot.label} (${shot.slot})`);
    }
    const buf = await ctx.readAssetBytes({
      auth: actor,
      workspaceId: run.workspaceId,
      assetId: shot.assetId,
      versionId: shot.versionId,
    });
    if (!buf || buf.byteLength === 0) {
      throw new Error(`Missing or unreadable video clip bytes for ${shot.label} (${shot.slot})`);
    }
    clips.push({ index: shot.index, buffer: buf });
  }

  if (!(await ctx.store.renewRunLease(run.workspaceId, run.runId, ctx.workerId, ctx.leaseMs))) {
    return;
  }

  // Periodically renew the lease during long FFmpeg encodes so another replica never steals the run at 90s.
  const renewEveryMs = Math.max(5_000, Math.floor(ctx.leaseMs / 3));
  const renewTimer = setInterval(() => {
    void ctx.store.renewRunLease(run.workspaceId, run.runId, ctx.workerId, ctx.leaseMs).catch((error) => {
      // fail-open: periodic lease heartbeat will retry on the next interval; final updateRunProgress still checks expectedLeaseOwner.
      ctx.logger?.warn('Workflow stitch lease heartbeat failed', {
        runId: run.runId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }, renewEveryMs);
  renewTimer.unref();

  const isLegacyPlan = !state.plan.timingVersion && !state.plan.sourceTimeline && !state.plan.templateId;
  let stitchResult;
  try {
    stitchResult = await ctx.stitcher.stitchDramaAd({
      workspaceId: run.workspaceId,
      runId: run.runId,
      clips,
      srt: state.plan.srt,
      ...(!isLegacyPlan
        ? { finish: { shots: existingShots, keywords: state.plan.lockedKeywords, templateId: state.plan.templateId, aspectRatio: cfg.aspectRatio } }
        : {}),
    });
  } catch (error) {
    if (!(error instanceof DramaClipAspectError || error instanceof DramaClipDurationError)) throw error;
    // A technically successful provider job may deliver unusable footage.
    // Preserve the raw take and its billing receipt, and only reopen the bad slots.
    const wrongAspect = error instanceof DramaClipAspectError ? error.clipIndices : [];
    const wrongLength = error instanceof DramaClipAspectError ? error.durationClipIndices : error.clipIndices;
    const shots = existingShots.map(shot => {
      const issues = [
        ...(wrongAspect.includes(shot.index) ? [`Expected ${cfg.aspectRatio} video.`] : []),
        ...(wrongLength.includes(shot.index) ? [`Expected a ${shot.durationSec}s clip.`] : []),
      ];
      if (!issues.length) return shot;
      return { ...shot, status: 'failed' as const, stage: 'invalid_output', error: issues.join(' ') };
    });
    const failed = shots.filter(s => s.stage === 'invalid_output');
    const errorMessage = failed.map(s => s.label + ': ' + s.error).join(' ');
    await ctx.store.updateRunProgress(run.workspaceId, run.runId, {
      status: 'failed', currentStep: 'shots', errorMessage,
      state: {
        ...state, shots,
        steps: upsertStep(state.steps, 'shots', {
          status: 'failed', error: errorMessage, finishedAt: new Date().toISOString(),
          summary: `${shots.length - failed.length}/${shots.length} clips ready`,
        }),
      },
      expectedLeaseOwner: ctx.workerId, releaseLease: true,
    });
    return;
  } finally {
    clearInterval(renewTimer);
  }

  // Keep downloads and the editor ZIP on the exact cue timings used by libass.
  const srt = stitchResult.alignedSrt ?? state.plan.srt;
  const seconds = stitchResult.durationSec ?? existingShots.reduce((acc, s) => acc + s.durationSec, 0);
  const totalSec = Number(seconds.toFixed(2));
  const finishedMs = Date.now();
  const finishedIso = new Date(finishedMs).toISOString();
  const outputs: Record<string, WorkflowAppArtifactRecord> = {
    ...state.outputs,
    ...(state.outputs.subtitles ? {
      subtitles: { ...state.outputs.subtitles, summary: `SRT · ${srt.match(/ --> /g)?.length ?? 0} cues` },
    } : {}),
    final: {
      slot: 'final',
      label: 'Final Video',
      kind: 'video',
      mimeType: 'video/mp4',
      storageKey: stitchResult.finalStorageKey,
      url: `${runArtifactUrl(run.appSlug, run.runId, 'final')}?v=${finishedMs}`,
      bytes: stitchResult.finalBytes,
      summary: `${totalSec}s · burned subtitles`,
    },
    rough_cut: {
      slot: 'rough_cut',
      label: 'Rough Cut',
      kind: 'video',
      mimeType: 'video/mp4',
      storageKey: stitchResult.roughCut?.storageKey ?? stitchResult.cleanStorageKey,
      url: `${runArtifactUrl(run.appSlug, run.runId, 'rough_cut')}?v=${finishedMs}`,
      bytes: stitchResult.roughCut?.bytes ?? stitchResult.cleanBytes,
      summary: `${totalSec}s · auto assembly`,
    },
    clean: {
      slot: 'clean',
      label: 'Clean Cut',
      kind: 'video',
      mimeType: 'video/mp4',
      storageKey: stitchResult.cleanStorageKey,
      url: `${runArtifactUrl(run.appSlug, run.runId, 'clean')}?v=${finishedMs}`,
      bytes: stitchResult.cleanBytes,
      summary: `${totalSec}s · subtitle-free`,
    },
  };

  // A retry can switch models. Count each submission once at its own rate,
  // leaving the estimate unavailable when the catalog has no matching price.
  const rates = new Map<string, number | undefined>();
  for (const trace of state.traces) {
    if (trace.operation !== 'atomic_video') continue;
    const model = stripProviderPrefix(trace.model);
    rates.set(trace.requestId, DRAMA_AD_MODEL_PRESETS.find(p => p.modelId === model)?.shotUsd);
  }
  const totalVideoUsd = rates.size
    ? [...rates.values()].reduce<number | undefined>((sum, rate) =>
      sum === undefined || rate === undefined ? undefined : sum + rate, 0)
    : existingShots.reduce((sum, shot) => sum + preset.shotUsd * (shot.version || 1), 0);
  // Uploads and restores create review versions without submitting an image job.
  const imageJobs = state.traces.filter(t => t.operation === 'atomic_image');
  const generated = imageJobs.length || state.scene
    ? imageJobs.filter(t => t.status === 'succeeded').length
    : Math.max(1, state.turnaround.versions?.length ?? state.turnaround.version ?? 1);
  const spentUsd = totalVideoUsd === undefined ? undefined : Number((generated * preset.castUsd + totalVideoUsd).toFixed(2));

  state = {
    ...state,
    outputs,
    plan: { ...state.plan, srt },
    spentUsd,
    steps: upsertStep(state.steps, 'stitch', {
      status: 'succeeded',
      startedAt: nowIso,
      finishedAt: finishedIso,
      summary: stitchResult.usedFfmpeg ? `FFmpeg stitched (${totalSec}s with subtitles)` : `Stitched (${totalSec}s)`,
    }),
    traces: upsertTrace(state.traces, {
      id: `trace_${stitchRequestId}`,
      stepId: 'stitch',
      operation: 'atomic_stitch',
      model: stitchResult.roughCut ? 'ffmpeg-drama-finish' : 'ffmpeg-concat-srt',
      requestId: stitchRequestId,
      status: 'succeeded',
      startedAt: nowIso,
      finishedAt: finishedIso,
      detail: `${existingShots.length} clips -> ${stitchResult.roughCut ? 'rough.mp4 + ' : ''}clean.mp4 + final.mp4`,
    }),
  };

  await ctx.store.updateRunProgress(run.workspaceId, run.runId, {
    status: 'succeeded',
    currentStep: 'completed',
    state,
    expectedLeaseOwner: ctx.workerId,
    releaseLease: true,
  });
}
