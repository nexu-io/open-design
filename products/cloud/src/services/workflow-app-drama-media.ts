import { dramaShotTiming } from '../../shared/drama-ad-shot-timing.ts';
import { dramaVideoResolution } from '../../shared/drama-ad-video.ts';
import { resumableJob, type GenerationJob } from '../../shared/gateway.ts';
import {
  workflowAssetContentPath,
  type WorkflowAppArtifactRecord,
  type WorkflowAppDramaPlan,
  type WorkflowAppRunRecord,
  type WorkflowAppRunState,
  type WorkflowAppShotState,
  type WorkflowAppStepStatus,
} from '../../shared/workflow-apps.ts';
import type { AuthContext } from '../contracts/auth.ts';
import { normalizeGatewayErrorMessage } from './model-gateway.ts';
import type { DramaAdRunnerContext } from './workflow-app-drama-ad.ts';
import {
  compileDramaAdVideoPrompt,
  fitBeatLinesToDuration,
  type resolveDramaAdVideoTarget,
} from './workflow-app-drama-director.ts';
import {
  parseMediaJobPayload,
  runArtifactUrl,
  upsertStep,
  upsertTrace,
  type ParsedMediaJobResult,
} from './workflow-app-runner-helpers.ts';

// Keep the previous two-clip burst as a per-run ceiling across polls. Queued
// jobs already consume their worker busy window, even before provider admission.
const MAX_IN_FLIGHT_CLIPS = 2;

function pendingSubmission(shot: WorkflowAppShotState): boolean {
  return shot.status === 'pending' && !shot.mediaJobId && shot.stage !== 'recovery_only';
}

export function dramaDispatchCapacity(shots: readonly WorkflowAppShotState[]): number {
  if (!shots.some(pendingSubmission)) return 0;
  // Reserve all receipts up front, including later siblings of a rerolled clip
  // and originals being rechecked. The persisted snapshot survives lease handoff.
  const active = shots.filter(s => s.mediaJobId && s.stage !== 'recovery_only' &&
    (s.status === 'running' || s.status === 'pending' ||
      (s.status === 'failed' && s.stage === 'request_state_unknown'))).length;
  return Math.max(0, MAX_IN_FLIGHT_CLIPS - active);
}

export async function cancelOrphanJob(
  ctx: DramaAdRunnerContext,
  actor: AuthContext,
  runId: string,
  jobId: string | undefined,
): Promise<void> {
  if (!jobId) return;
  await ctx.mediaJobs.cancelJob(actor, jobId).catch((error) => {
    // fail-open: best-effort cancellation when a concurrently cancelled/fenced run drops a newly submitted job.
    ctx.logger?.warn('Failed to cancel orphaned workflow media job after lease/cancel fence', {
      runId,
      jobId,
      error: error instanceof Error ? error.message : String(error),
    });
  });
}

export async function advanceDramaShots(
  ctx: DramaAdRunnerContext,
  run: WorkflowAppRunRecord,
  actor: AuthContext,
  options: {
    readonly target: ReturnType<typeof resolveDramaAdVideoTarget>;
    readonly currentPlan: WorkflowAppDramaPlan;
    readonly dispatchCapacity: number;
    readonly aspectRatio: string;
    readonly nowIso: string;
  },
): Promise<void> {
  const { target, currentPlan, aspectRatio, nowIso } = options;
  const { matchedVideoModel, resolvedVideoModelId, turnaroundRef, resolvedRatio, enableAudioToggle } = target;
  const product = run.input.productReference;
  const hasProductReference = Boolean(product);
  let state: WorkflowAppRunState = run.state;
  const existingShots = state.shots ?? [];
  const timing = dramaShotTiming(run, currentPlan, matchedVideoModel, turnaroundRef.length > 0);

  // Check every new clip before submitting the first one. Never extend a dense
  // locked line a second time or leave a partially submitted, mistimed batch.
  const submissions = existingShots.map((shot) => {
    if (!options.dispatchCapacity || !pendingSubmission(shot)) return undefined;
    const { fixedTiming, targetSec, duration } = timing(shot);
    if (!duration) {
      throw new Error(`The selected model cannot render shot ${shot.index} at ${targetSec}s. Choose a model supporting the script timing.`);
    }
    const scene = run.input.sceneReference;
    const references = [
      ...turnaroundRef,
      ...(product && !currentPlan.templateId ? [{ ...product, role: 'reference' as const }] : []),
      ...(scene ? [{ ...scene, role: 'reference' as const }] : []),
    ];
    const fittedLines =
      !fixedTiming && shot.lines?.length && duration.effectiveSec !== shot.durationSec
        ? fitBeatLinesToDuration(shot.lines, shot.durationSec, duration.effectiveSec)
        : undefined;
    const prompt = compileDramaAdVideoPrompt({
      plan: currentPlan,
      aspectRatio,
      shot: fittedLines ? { ...shot, durationSec: duration.effectiveSec, lines: fittedLines } : shot,
      script: run.input.script,
      images: state, feedback: state.turnaround?.feedback,
      hasProductReference,
      sceneReferenceIndex: scene ? references.length : undefined,
    });
    return { ...duration, fittedLines, prompt, references };
  });
  const updatedShots: WorkflowAppShotState[] = [];
  let traces = state.traces;
  const outputs: Record<string, WorkflowAppArtifactRecord> = { ...state.outputs };

  // A missing receipt cannot prove that generation was never charged. Stop only that
  // clip, keeping its siblings under observation and never automatically submitting it again.
  const missingReceipt: ParsedMediaJobResult = {
    jobId: '', state: 'failed',
    error: 'Clip status cannot be checked without the original job ID. No new request was made.',
  };
  let available = options.dispatchCapacity;
  for (let i = 0; i < existingShots.length; i += 1) {
    const shot = existingShots[i];
    if (shot.status === 'succeeded' || shot.status === 'failed' || shot.stage === 'recovery_only') {
      updatedShots.push(shot);
      continue;
    }
    const shotVersion = shot.version || 1;
    const requestId = `${run.runId}_vid_${shot.slot}_v${shotVersion}`;
    const isNewSubmission = pendingSubmission(shot);
    const reviewOriginal = shot.status === 'pending' && shot.stage === 'checking_original' && Boolean(shot.mediaJobId);
    let result: ParsedMediaJobResult = missingReceipt;
    let effectiveDurationSec = shot.durationSec;
    let effectiveLines = shot.lines;

    if (isNewSubmission) {
      if (available === 0) {
        updatedShots.push(shot);
        continue;
      }
      // Renew lease & verify run has not been cancelled/rerolled before incurring a new video generation.
      const stillOwned = await ctx.store.renewRunLease(run.workspaceId, run.runId, ctx.workerId, ctx.leaseMs);
      if (!stillOwned) {
        return;
      }
      const { paramDuration, effectiveSec, fittedLines, prompt: compiledPrompt, references } = submissions[i]!;
      const resolution = dramaVideoResolution(matchedVideoModel, aspectRatio);
      effectiveDurationSec = effectiveSec;
      if (fittedLines) effectiveLines = fittedLines;
      const videoParams: Record<string, unknown> = {
        ...(resolvedRatio ? { ratio: resolvedRatio } : {}),
        ...(resolution ? { resolution } : {}),
        ...(paramDuration !== undefined ? { duration: paramDuration } : {}),
        ...(enableAudioToggle ? { generate_audio: true } : {}),
      };
      result = parseMediaJobPayload(
        await ctx.mediaJobs.submitGeneration(actor, {
          modality: 'video',
          mode: 'text-to-video',
          model: resolvedVideoModelId,
          prompt: compiledPrompt,
          requestId,
          name: `${run.title} - ${shot.label} v${shotVersion}`,
          parameters: videoParams,
          ...(references.length > 0 ? { references } : {}),
        }, currentPlan.templateId || shot.promptEdited || run.input.targetDurationSec || aspectRatio === '16:9'
          ? { preserveVideoParameters: true } : undefined),
      );
      if (result.state === 'queued' || result.state === 'running' || result.stage === 'request_state_unknown') {
        if (result.jobId) available -= 1;
        else result = missingReceipt;
      }
    } else if (shot.mediaJobId) {
      const originalId = shot.mediaJobId;
      try {
        const raw = await ctx.mediaJobs.getJob(actor, originalId);
        result = parseMediaJobPayload(raw);
        const job = (raw.job ?? raw) as GenerationJob;
        if (reviewOriginal && ctx.mediaJobs.resumeJob && job.id === originalId &&
          job.modality === 'video' && job.model && resumableJob(job)) {
          if (!(await ctx.store.renewRunLease(run.workspaceId, run.runId, ctx.workerId, ctx.leaseMs))) return;
          const resumeId = `${requestId}_resume_${run.updatedAtMs}`;
          try {
            result = parseMediaJobPayload(await ctx.mediaJobs.resumeJob(actor, originalId, resumeId));
          } catch (error) {
            // A concurrent recovery can win. Reconcile with the same job, never submit a replacement.
            ctx.logger?.warn('Rechecking clip after recovery conflict', { originalId, error: String(error) });
            result = parseMediaJobPayload(await ctx.mediaJobs.getJob(actor, originalId));
          }
        }
        if (result.jobId !== originalId) throw new Error('Media job ID does not match the original clip.');
      } catch (error) {
        // An unavailable status read must not interrupt siblings or cause a new submission.
        ctx.logger?.warn('Could not inspect original clip', { originalId, error: String(error) });
        const failures = (shot.statusReadFailures ?? 0) + 1;
        if (!reviewOriginal && failures <= 2) {
          updatedShots.push({ ...shot, statusReadFailures: failures, stage: 'reconnecting' });
          continue;
        }
        result = {
          jobId: originalId, state: 'failed', stage: 'request_state_unknown',
          error: normalizeGatewayErrorMessage('request_state_unknown'),
        };
      }
    }

    const shotStatus: WorkflowAppStepStatus =
      result.state === 'completed'
        ? 'succeeded'
        : result.state === 'failed' || result.state === 'cancelled'
          ? 'failed'
          : 'running';
    const assetId = result.assetId ?? shot.assetId;
    const versionId = result.versionId ?? shot.versionId;
    const url = assetId && versionId ? workflowAssetContentPath(assetId, versionId) : shot.url;
    const nextShotVersions =
      shotStatus === 'succeeded'
        ? [
            ...(shot.versions ?? []).filter((v) => v.version !== shotVersion),
            {
              version: shotVersion,
              mediaJobId: result.jobId || shot.mediaJobId,
              assetId,
              versionId,
              url,
              createdAt: nowIso,
            },
          ]
        : shot.versions;

    const updatedShot: WorkflowAppShotState = {
      ...shot,
      durationSec: effectiveDurationSec,
      ...(effectiveLines ? { lines: effectiveLines } : {}),
      statusReadFailures: undefined,
      version: shotVersion,
      mediaJobId: result.jobId || shot.mediaJobId,
      assetId,
      versionId,
      url,
      status: shotStatus,
      progress:
        shotStatus === 'succeeded'
          ? 100
          : shotStatus === 'failed'
            ? 0
            : result.progress ?? shot.progress,
      stage:
        shotStatus === 'failed'
          ? result.stage === 'request_state_unknown' ? 'request_state_unknown' : 'failed'
          : result.stage ?? shot.stage,
      error: result.error,
      versions: nextShotVersions,
    };
    updatedShots.push(updatedShot);

    const previousTrace = traces.find(t => t.requestId === requestId);
    traces = upsertTrace(traces, {
      id: `trace_${requestId}`,
      stepId: 'shots',
      operation: 'atomic_video',
      model: previousTrace?.model ?? resolvedVideoModelId,
      requestId,
      status:
        result.state === 'completed'
          ? 'succeeded'
          : result.state === 'failed'
            ? 'failed'
            : result.state === 'cancelled'
              ? 'cancelled'
              : 'running',
      startedAt: previousTrace?.startedAt ?? nowIso,
      finishedAt: shotStatus === 'running' ? undefined : nowIso,
      mediaJobId: result.jobId || shot.mediaJobId,
      detail: result.error ?? `${shot.label} (${effectiveDurationSec}s)`,
    });

    if (shotStatus === 'succeeded') {
      outputs[shot.slot] = {
        slot: shot.slot,
        label: shot.label,
        kind: 'video',
        mimeType: 'video/mp4',
        assetId,
        versionId,
        url: url ?? runArtifactUrl(run.appSlug, run.runId, shot.slot),
        summary: `${effectiveDurationSec}s`,
      };
    }

    if (isNewSubmission || reviewOriginal) {
      // Persist the job ID and consume an explicit review request under the lease fence.
      const snapshotShots = [...updatedShots, ...existingShots.slice(i + 1)];
      const snapshotState: WorkflowAppRunState = {
        ...state,
        shots: snapshotShots,
        outputs,
        traces,
        steps: upsertStep(state.steps, 'shots', {
          status: 'running',
          startedAt: state.steps.find((s) => s.id === 'shots')?.startedAt ?? nowIso,
          mediaJobIds: snapshotShots.map((s) => s.mediaJobId).filter((id): id is string => Boolean(id)),
        }),
      };
      const persisted = await ctx.store.updateRunProgress(run.workspaceId, run.runId, {
        status: 'running',
        currentStep: 'shots',
        state: snapshotState,
        expectedLeaseOwner: ctx.workerId,
        releaseLease: false,
      });
      if (!persisted) {
        if (isNewSubmission) await cancelOrphanJob(ctx, actor, run.runId, result.jobId);
        return;
      }
      state = snapshotState;
    }
  }

  const failedShots = updatedShots.filter((s) => s.status === 'failed');
  const failedShot = failedShots[0] ?? updatedShots.find(s => s.stage === 'recovery_only');
  // If unresolved receipts fill both slots after the read budget, stop for explicit recovery.
  // Pending siblings alone cannot advance and must not keep the runner polling forever.
  const capacity = dramaDispatchCapacity(updatedShots);
  const anyActive = capacity > 0 || updatedShots.some(s => s.stage !== 'recovery_only' &&
    (s.status === 'running' || (s.status === 'pending' && s.mediaJobId)));
  const doneCount = updatedShots.filter((s) => s.status === 'succeeded').length;
  const allCompleted = updatedShots.length > 0 && doneCount === updatedShots.length;

  state = {
    ...state,
    shots: updatedShots,
    outputs,
    traces,
    steps: upsertStep(state.steps, 'shots', {
      status: allCompleted ? 'succeeded' : !anyActive && failedShot ? 'failed' : 'running',
      startedAt: state.steps.find((s) => s.id === 'shots')?.startedAt ?? nowIso,
      ...((!anyActive && failedShot) || allCompleted ? { finishedAt: nowIso } : {}),
      mediaJobIds: updatedShots.map((s) => s.mediaJobId).filter((id): id is string => Boolean(id)),
      summary: `${doneCount}/${updatedShots.length} clips ready`,
      ...(failedShot ? { error: failedShot.error || `${failedShot.label} failed` } : {}),
    }),
  };

  if (!anyActive && failedShot) {
    await ctx.store.updateRunProgress(run.workspaceId, run.runId, {
      status: 'failed',
      currentStep: 'shots',
      errorMessage: `${failedShot.label}: ${failedShot.error || 'Video generation failed'}`,
      state,
      expectedLeaseOwner: ctx.workerId,
      releaseLease: true,
    });
    return;
  }

  await ctx.store.updateRunProgress(run.workspaceId, run.runId, {
    status: 'running',
    currentStep: allCompleted ? 'stitch' : 'shots',
    state,
    expectedLeaseOwner: ctx.workerId,
    releaseLease: true,
    // Reclaim immediately for fresh submission preflight when polling freed a slot.
    nextPollDelayMs: allCompleted || capacity > 0 ? 0 : 3_000,
  });
}
