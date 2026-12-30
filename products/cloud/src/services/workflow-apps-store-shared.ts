import { randomUUID } from 'node:crypto';
import type { DramaRetrySplit } from '../../shared/drama-ad-video.ts';
import { dramaShotEditor, type DramaShotEdit } from '../../shared/drama-ad-shot-edit.ts';
import { compileDramaAdVideoPrompt } from './workflow-app-drama-director.ts';
import { verifyDramaTargetPlan } from './workflow-app-drama-target.ts';
import { expandRetryShots } from './workflow-app-retry-split.ts';
import { checkReviewVersions, updateReviewImage } from './workflow-app-drama-review.ts';
import { buildSrtFromBeats } from './workflow-app-runner-helpers.ts';
import type { CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import {
  BUILTIN_WORKFLOW_APPS,
  DRAMA_AD_MODEL_PRESETS,
  MAX_BATCH_ITEMS,
  canRecoverDuringRender,
  failedClipKeys,
  type CreateWorkflowAppInput,
  type DramaReviewImageEdit,
  type DramaReviewVersions,
  type WorkflowAppConfig,
  type WorkflowAppDefinition,
  type WorkflowAppOrchestratorKind,
  type WorkflowAppQueueScope,
  type WorkflowAppRunInput,
  type WorkflowAppRunMode,
  type WorkflowAppRunRecord,
  type WorkflowAppRunState,
  type WorkflowAppRunStatus,
  type WorkflowAppShotState,
  type WorkflowAppUiMode,
  type WorkflowAppVisibility,
} from '../../shared/workflow-apps.ts';
import { CloudError } from '../contracts/errors.ts';
import type {
  WorkflowAppActorSnapshot,
  WorkflowAppRow,
  WorkflowAppRunRow,
} from '../db/schema/workflow-apps.ts';

export const DEFAULT_WORKSPACE_CONCURRENCY_LIMIT = 3;

export const WORKFLOW_APP_LIMITS = {
  maxBatchItems: MAX_BATCH_ITEMS,
  maxTitleChars: 200,
  maxScriptChars: 30_000,
  maxNoteChars: 4_000,
  maxSlugChars: 80,
  maxRunsListed: 100,
  maxCustomSteps: 12,
  maxCustomFields: 20,
  maxCloneVariants: 10,
} as const;

export const WORKFLOW_APP_UI_MODES: readonly WorkflowAppUiMode[] = [
  'drama_ad_workbench',
  'schema_form',
  'design_share',
];

export const WORKFLOW_APP_ORCHESTRATOR_KINDS: readonly WorkflowAppOrchestratorKind[] = [
  'drama_ad',
  'atomic_chain',
];

export const WORKFLOW_APP_VISIBILITIES: readonly WorkflowAppVisibility[] = [
  'unlisted_link',
  'public',
  'workspace',
];

export const WORKFLOW_APP_RUN_MODES: readonly WorkflowAppRunMode[] = ['auto', 'confirm_turnaround'];

export const WORKFLOW_APP_QUEUE_SCOPES: readonly WorkflowAppQueueScope[] = ['team', 'mine'];

const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,79}$/;

export function normalizeWorkflowAppSlug(raw: string): string | null {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, WORKFLOW_APP_LIMITS.maxSlugChars);
  if (!cleaned || !SLUG_REGEX.test(cleaned)) return null;
  return cleaned;
}

export function findBuiltInWorkflowApp(slug: string): WorkflowAppDefinition | undefined {
  return BUILTIN_WORKFLOW_APPS.find((app) => app.slug === slug);
}

export interface ClaimedWorkflowAppRun {
  readonly run: WorkflowAppRunRecord;
  readonly actorSnapshot: WorkflowAppActorSnapshot | null;
}

export interface CreateWorkflowRunParams {
  readonly runId?: string;
  readonly batchId: string;
  readonly appSlug: string;
  readonly title: string;
  readonly mode: WorkflowAppRunMode;
  readonly input: WorkflowAppRunInput;
  readonly state: WorkflowAppRunState;
  readonly actorSnapshot: WorkflowAppActorSnapshot | null;
}

export interface UpdateWorkflowRunParams {
  readonly input?: WorkflowAppRunInput;
  readonly status?: WorkflowAppRunStatus;
  readonly currentStep?: string;
  readonly state?: WorkflowAppRunState;
  readonly errorMessage?: string | null;
  readonly creditsCharged?: number;
  readonly expectedLeaseOwner?: string;
  readonly releaseLease?: boolean;
  readonly nextPollDelayMs?: number;
}

export interface ListWorkflowRunsOptions {
  readonly limit?: number;
  readonly scope?: WorkflowAppQueueScope;
}

export interface ClaimWorkflowRunOptions {
  readonly onlySteps?: readonly string[];
  readonly excludeSteps?: readonly string[];
  readonly concurrencyLimit?: number;
}

export interface WorkflowAppsStore {
  listApps(workspaceId: string): Promise<WorkflowAppDefinition[]>;
  getApp(slug: string, workspaceId?: string): Promise<WorkflowAppDefinition | null>;
  createApp(owner: CloudDataOwner, input: CreateWorkflowAppInput): Promise<WorkflowAppDefinition>;

  createRuns(owner: CloudDataOwner, runs: readonly CreateWorkflowRunParams[]): Promise<WorkflowAppRunRecord[]>;
  listRuns(owner: CloudDataOwner, appSlug: string, options?: ListWorkflowRunsOptions): Promise<WorkflowAppRunRecord[]>;
  renameRun(owner: CloudDataOwner, appSlug: string, runId: string, title: string): Promise<WorkflowAppRunRecord | null>;
  getRun(owner: CloudDataOwner, appSlug: string, runId: string): Promise<WorkflowAppRunRecord | null>;
  getRunWithActor(workspaceId: string, runId: string): Promise<ClaimedWorkflowAppRun | null>;
  countActiveWorkspaceRuns(workspaceId: string): Promise<number>;

  /**
   * Atomically claims one runnable (`queued` or `running`) persisted run whose lease has expired,
   * respecting per-workspace `concurrencyLimit` for `queued` runs and using `FOR UPDATE SKIP LOCKED`
   * in PostgreSQL so multiple worker replicas never double-advance a run.
   */
  claimNextRunnableRun(
    workerId: string,
    leaseMs?: number,
    options?: ClaimWorkflowRunOptions,
  ): Promise<ClaimedWorkflowAppRun | null>;
  renewRunLease(workspaceId: string, runId: string, leaseOwner: string, leaseMs?: number): Promise<boolean>;
  updateRunProgress(workspaceId: string, runId: string, patch: UpdateWorkflowRunParams): Promise<WorkflowAppRunRecord | null>;
  confirmRunCheckpoint(
    owner: CloudDataOwner,
    appSlug: string,
    runId: string,
    feedback?: string,
    reviewVersions?: DramaReviewVersions,
  ): Promise<WorkflowAppRunRecord | null>;
  confirmRunsBatch(
    owner: CloudDataOwner,
    appSlug: string,
    runIds?: readonly string[],
    feedback?: string,
    preflight?: (runs: readonly WorkflowAppRunRecord[]) => Promise<void>,
    reviewVersions?: Readonly<Record<string, DramaReviewVersions>>,
  ): Promise<WorkflowAppRunRecord[]>;
  reviewImage(
    owner: CloudDataOwner, appSlug: string, runId: string, edit: DramaReviewImageEdit, mimeType?: string,
  ): Promise<WorkflowAppRunRecord | null>;
  rerollTurnaround(
    owner: CloudDataOwner,
    appSlug: string,
    runId: string,
    adjustPrompt?: string,
  ): Promise<WorkflowAppRunRecord | null>;
  rerollShot(
    owner: CloudDataOwner,
    appSlug: string,
    runId: string,
    shotIndex: number,
    adjustPrompt?: string,
    options?: {
      readonly videoModel?: string;
      readonly retryAllFailed?: boolean;
      readonly expectedFailedClips?: readonly string[];
      readonly retrySplits?: readonly DramaRetrySplit[];
      readonly shotEdit?: DramaShotEdit;
    },
  ): Promise<WorkflowAppRunRecord | null>;
  recoverClips(owner: CloudDataOwner, appSlug: string, runId: string): Promise<WorkflowAppRunRecord | null>;
  retryStitch(owner: CloudDataOwner, appSlug: string, runId: string): Promise<WorkflowAppRunRecord | null>;
  cancelRun(owner: CloudDataOwner, appSlug: string, runId: string): Promise<WorkflowAppRunRecord | null>;
}

export function toAppDefinition(row: WorkflowAppRow): WorkflowAppDefinition {
  return {
    slug: row.slug,
    name: row.name,
    headline: row.headline,
    subtitle: row.subtitle,
    category: row.category,
    uiMode: row.uiMode,
    orchestratorKind: row.orchestratorKind,
    designShareSlug: row.designShareSlug ?? null,
    visibility: row.visibility,
    published: row.published,
    builtIn: false,
    workspaceId: row.workspaceId ?? null,
    createdByUserId: row.createdByUserId ?? null,
    config: (row.config ?? {}) as WorkflowAppConfig,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toRunRecord(row: WorkflowAppRunRow): WorkflowAppRunRecord {
  return {
    runId: row.runId,
    batchId: row.batchId,
    appSlug: row.appSlug,
    workspaceId: row.workspaceId,
    userId: row.userId,
    title: row.title,
    mode: row.mode,
    status: row.status,
    currentStep: row.currentStep,
    input: row.input,
    state: row.state,
    errorMessage: row.errorMessage ?? null,
    creditsCharged: row.creditsCharged,
    createdAtMs: Number(row.createdAtMs),
    updatedAtMs: Number(row.updatedAtMs),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function resolveSlugForCreate(input: CreateWorkflowAppInput): string {
  const candidate = input.slug?.trim() || `${input.name}-${randomUUID().slice(0, 6)}`;
  const normalized = normalizeWorkflowAppSlug(candidate) ?? `app-${randomUUID().slice(0, 8)}`;
  if (findBuiltInWorkflowApp(normalized)) {
    throw new CloudError('VERSION_CONFLICT', `Workflow app slug "${normalized}" is reserved by a built-in app`, {
      status: 409,
    });
  }
  return normalized;
}

export function buildConfirmedState(
  existing: WorkflowAppRunRecord,
  feedback: string | undefined,
  nowIso: string,
  expected?: DramaReviewVersions,
): WorkflowAppRunState {
  checkReviewVersions(existing, expected);
  return {
    ...existing.state,
    ...(existing.state.scene && { scene: { ...existing.state.scene, confirmedAt: nowIso } }),
    steps: existing.state.steps.map((step) =>
      step.status === 'awaiting_confirmation'
        ? { ...step, status: 'succeeded', finishedAt: nowIso, summary: feedback?.trim() || 'Confirmed by user' }
        : step,
    ),
    ...(existing.state.turnaround
      ? {
          turnaround: {
            ...existing.state.turnaround,
            confirmedAt: nowIso,
            // Edits describe photos in the image order, not the later video order.
            // Keep image-specific notes on their versions, independent of approval.
            ...(existing.state.scene || existing.state.turnaround.editReferences || feedback?.trim()
              ? { feedback: feedback?.trim() || undefined } : {}),
          },
        }
      : {}),
  };
}

export function buildRerollTurnaroundState(
  existing: WorkflowAppRunRecord,
  adjustPrompt: string | undefined,
  nowIso: string,
): WorkflowAppRunState {
  if (existing.state.scene || existing.input.generateScene) {
    throw new CloudError('VERSION_CONFLICT', 'Use the versioned review image action for this run.', { status: 409 });
  }
  const prev = existing.state.turnaround;
  const currentVersion = prev?.version ?? 1;
  const existingVersions = prev?.versions ?? [];
  const archived =
    (prev?.url || prev?.assetId) && !existingVersions.some((v) => v.version === currentVersion)
      ? [
          ...existingVersions,
          {
            version: currentVersion,
            prompt: prev.prompt,
            note: prev.feedback,
            mediaJobId: prev.mediaJobId,
            assetId: prev.assetId,
            versionId: prev.versionId,
            url: prev.url,
            createdAt: nowIso,
          },
        ]
      : [...existingVersions];

  const note = adjustPrompt?.trim();
  return {
    ...existing.state,
    steps: existing.state.steps.map((step) => {
      if (step.id === 'turnaround') {
        return {
          ...step,
          status: 'pending',
          finishedAt: undefined,
          error: undefined,
          summary: `Regenerating V${currentVersion + 1}`,
        };
      }
      if (step.id === 'confirm_turnaround' && existing.mode === 'confirm_turnaround') {
        return { ...step, status: 'pending', finishedAt: undefined };
      }
      return step;
    }),
    turnaround: {
      version: currentVersion + 1,
      prompt: prev?.prompt ?? '',
      status: 'pending',
      confirmedAt: existing.mode === 'confirm_turnaround' ? undefined : prev?.confirmedAt,
      ...(note ? { feedback: note } : {}),
      versions: archived,
    },
  };
}

function assertFailedVideoStep(existing: WorkflowAppRunRecord): void {
  if (canRecoverDuringRender(existing)) return;
  if (existing.status !== 'failed' || existing.currentStep !== 'shots' ||
    !existing.state.plan || existing.state.turnaround?.status !== 'succeeded' ||
    (existing.mode === 'confirm_turnaround' && !existing.state.turnaround.confirmedAt)) {
    throw new CloudError('VERSION_CONFLICT', 'Only a failed video step with a ready cast can resume', { status: 409 });
  }
}

export function buildRerollShotState(
  existing: WorkflowAppRunRecord,
  shotIndex: number,
  adjustPrompt: string | undefined,
  nowIso: string,
  retryAllFailed = false,
  expectedFailedClips?: readonly string[],
  retrySplits?: readonly DramaRetrySplit[],
  shotEdit?: DramaShotEdit,
): WorkflowAppRunState {
  const shots = existing.state.shots ?? [];
  const target = shots.find((s) => s.index === shotIndex);
  if (!target) {
    throw new CloudError('NOT_FOUND', `Shot #${shotIndex} not found on run ${existing.runId}`, { status: 404 });
  }
  if (retryAllFailed) {
    assertFailedVideoStep(existing);
    if (existing.status === 'running' || expectedFailedClips) {
      const current = failedClipKeys(existing);
      if (!expectedFailedClips || !current.length || current.length !== expectedFailedClips.length ||
        current.some((key, i) => key !== expectedFailedClips[i]) ||
        shots.some(s => s.status === 'pending' && !s.mediaJobId)) {
        throw new CloudError('VERSION_CONFLICT', 'Failed clips changed. Review the latest clips before retrying.', { status: 409 });
      }
    }
  } else if (existing.status === 'running' || existing.status === 'queued') {
    throw new CloudError('VERSION_CONFLICT', 'Cannot reroll an active clip individually', { status: 409 });
  }

  if (retrySplits && (!retryAllFailed || !expectedFailedClips?.length || existing.status !== 'failed' ||
    !existing.state.plan?.sourceTimeline || !retrySplits.length || target.status !== 'failed' ||
    shots.some(s => s.status !== 'succeeded' && s.status !== 'failed') ||
    retrySplits.some(split => !shots.some(s => s.index === split.index && s.status === 'failed' && !s.retryPart)))) {
    throw new CloudError('VERSION_CONFLICT', 'Only failed clips with a saved timeline can be split.', { status: 409 });
  }

  let edited: { camera: string; visualPrompt: string } | undefined;
  if (shotEdit) {
    const { plan, turnaround } = existing.state;
    const editor = plan && dramaShotEditor(target, plan);
    if (!editor || !plan || retryAllFailed || adjustPrompt !== undefined ||
      (existing.status !== 'succeeded' && existing.status !== 'failed') ||
      (target.status !== 'succeeded' && target.status !== 'failed') ||
      turnaround?.status !== 'succeeded' || (existing.mode === 'confirm_turnaround' && !turnaround.confirmedAt) ||
      turnaround.version !== shotEdit.turnaroundVersion || target.slot !== shotEdit.slot || target.version !== shotEdit.version) {
      throw new CloudError('VERSION_CONFLICT', 'Clip changed. Review its latest prompt before retrying.', { status: 409 });
    }
    edited = editor.apply(shotEdit.prompt);
    // Reject oversized prompts before resetting the user's finished video and clips.
    try {
      compileDramaAdVideoPrompt({
        plan, shot: { ...target, ...edited, promptEdited: true }, script: existing.input.script,
        images: existing.state, feedback: turnaround.feedback, hasProductReference: Boolean(existing.input.productReference),
        aspectRatio: existing.input.aspectRatio,
        sceneReferenceIndex: existing.input.sceneReference ? (existing.input.productReference && !plan.templateId ? 3 : 2) : undefined,
      });
    } catch {
      throw new CloudError('INVALID_ARGUMENT', 'Shorten the clip prompt and try again.', { status: 400 });
    }
  }

  const shouldResetShot = (shot: WorkflowAppShotState): boolean =>
    retryAllFailed
      ? shot.status === 'failed' || (shot.status === 'pending' && !shot.mediaJobId)
      : shot.index === shotIndex;

  let resetCount = 0;
  let lastVersion = 2;
  const updatedShots = shots.map((shot) => {
    if (!shouldResetShot(shot)) {
      // A single-clip retry must not submit siblings left pending by an interrupted batch.
      // Keep polling existing jobs. Only an explicit batch continuation releases unsubmitted clips.
      return !retryAllFailed && shot.status === 'pending' && !shot.mediaJobId
        ? { ...shot, stage: 'recovery_only' }
        : shot;
    }
    resetCount += 1;
    // No generation was recorded. Keep the same request ID across transport retries.
    if (retryAllFailed && shot.status === 'pending') return { ...shot, stage: undefined };
    const nextVersion = (shot.version || 1) + 1;
    lastVersion = nextVersion;
    const existingShotVersions = shot.versions ?? [];
    const currentShotVersion = shot.version || 1;
    const archived =
      (shot.url || shot.assetId) && !existingShotVersions.some((v) => v.version === currentShotVersion)
        ? [
            ...existingShotVersions,
            {
              version: currentShotVersion,
              mediaJobId: shot.mediaJobId,
              assetId: shot.assetId,
              versionId: shot.versionId,
              url: shot.url,
              createdAt: nowIso,
            },
          ]
        : [...existingShotVersions];
    const nextVisualPrompt =
      shot.index === shotIndex && adjustPrompt?.trim()
        ? `${shot.visualPrompt} Reroll refinement: ${adjustPrompt.trim()}.`
        : shot.visualPrompt;
    return {
      ...shot,
      version: nextVersion,
      visualPrompt: nextVisualPrompt,
      ...(edited && { ...edited, promptEdited: true as const }),
      mediaJobId: undefined,
      assetId: undefined,
      versionId: undefined,
      url: undefined,
      status: 'pending' as const,
      progress: undefined,
      stage: undefined,
      error: undefined,
      versions: archived,
    };
  });

  if (resetCount === 0) {
    throw new CloudError('VERSION_CONFLICT', 'No failed or pending clips to resume', { status: 409 });
  }

  const nextOutputs = { ...existing.state.outputs };
  delete nextOutputs.final;
  delete nextOutputs.rough_cut;
  delete nextOutputs.clean;

  let plan = existing.state.plan;
  if (edited && plan) {
    plan = { ...plan, beats: plan.beats.map(beat => beat.index === shotIndex ? { ...beat, ...edited } : beat) };
  }
  let nextShots: readonly WorkflowAppShotState[] = updatedShots;
  if (retrySplits && plan?.templateId) {
    throw new CloudError('INVALID_ARGUMENT', 'Select a model supporting the original scene durations.', { status: 400 });
  }
  if (retrySplits && plan) {
    nextShots = expandRetryShots(updatedShots, retrySplits);
    resetCount += retrySplits.length;
    const beats = nextShots.map(s => ({
      index: s.index, durationSec: s.durationSec, dialogue: s.dialogue, lines: s.lines,
      camera: s.camera ?? '', action: s.camera ?? s.visualPrompt, visualPrompt: s.visualPrompt,
    }));
    plan = { ...plan, beats, srt: buildSrtFromBeats(beats, plan.lockedKeywords) };
    if (nextOutputs.storyboard) nextOutputs.storyboard = {
      ...nextOutputs.storyboard, summary: `${beats.length} shots · ${plan.characters.length} characters`,
    };
    for (const split of retrySplits) {
      const source = shots.find(s => s.index === split.index);
      if (source) delete nextOutputs[source.slot];
    }
  }
  if (plan && existing.input.targetDurationSec !== undefined) {
    try {
      verifyDramaTargetPlan(existing.input, plan, nextShots);
    } catch (cause) {
      throw new CloudError('VERSION_CONFLICT', 'Clip timing changed. Review the retry estimate.', { status: 409, cause });
    }
  }
  return {
    ...existing.state,
    plan,
    shots: nextShots,
    outputs: nextOutputs,
    steps: existing.state.steps.map((step) => {
      if (step.id === 'shots') {
        return {
          ...step,
          status: 'running',
          finishedAt: undefined,
          error: undefined,
          summary:
            retryAllFailed
              ? `Retrying ${resetCount} clips`
              : `Rerolling clip ${String(shotIndex).padStart(2, '0')} (v${lastVersion})`,
        };
      }
      if (step.id === 'stitch') {
        return { ...step, status: 'pending', finishedAt: undefined, error: undefined, summary: 'Pending auto re-stitch' };
      }
      return step;
    }),
  };
}

export type WorkflowRunStepResetter = (
  owner: CloudDataOwner,
  appSlug: string,
  runId: string,
  actionLabel: string,
  currentStep: string,
  compute: (
    existing: WorkflowAppRunRecord,
    nowIso: string,
  ) => { state: WorkflowAppRunState; input?: WorkflowAppRunInput; review?: 'ready' | 'pending' },
) => Promise<WorkflowAppRunRecord | null>;

export function createWorkflowRunResetMethods(
  resetRunForStep: WorkflowRunStepResetter,
): Pick<WorkflowAppsStore, 'reviewImage' | 'rerollTurnaround' | 'rerollShot' | 'recoverClips' | 'retryStitch'> {
  return {
    reviewImage(owner, appSlug, runId, edit, mimeType) {
      return resetRunForStep(owner, appSlug, runId, 'edit review image', 'turnaround', (existing, nowIso) =>
        updateReviewImage(existing, edit, nowIso, mimeType));
    },
    rerollTurnaround(owner, appSlug, runId, adjustPrompt) {
      return resetRunForStep(owner, appSlug, runId, 'reroll turnaround', 'turnaround', (existing, nowIso) => ({
        state: buildRerollTurnaroundState(existing, adjustPrompt, nowIso),
      }));
    },
    rerollShot(owner, appSlug, runId, shotIndex, adjustPrompt, options) {
      return resetRunForStep(owner, appSlug, runId, 'reroll shot', 'shots', (existing, nowIso) => {
        const nextVideoModel = options?.videoModel?.trim() || undefined;
        const modelId = nextVideoModel?.replace(/^[^:]+:/, '');
        const modelPresetId = DRAMA_AD_MODEL_PRESETS.find((preset) => preset.modelId === modelId)?.id;
        return {
          ...(nextVideoModel ? { input: { ...existing.input, videoModel: nextVideoModel, modelPresetId } } : {}),
          state: buildRerollShotState(
            existing,
            shotIndex,
            adjustPrompt,
            nowIso,
            Boolean(options?.retryAllFailed),
            options?.expectedFailedClips,
            options?.retrySplits,
            options?.shotEdit,
          ),
        };
      });
    },
    recoverClips(owner, appSlug, runId) {
      return resetRunForStep(owner, appSlug, runId, 'recover clips', 'shots', (existing) => {
        assertFailedVideoStep(existing);
        const { state } = existing;
        if (!state.shots?.some(s => s.mediaJobId && s.status !== 'succeeded' && s.stage !== 'invalid_output')) {
          throw new CloudError('VERSION_CONFLICT', 'No original video jobs to inspect', { status: 409 });
        }
        return { state: {
          ...state,
          shots: state.shots.map(shot => {
            if (shot.status === 'succeeded' || shot.status === 'running' || shot.stage === 'invalid_output') return shot;
            if (!shot.mediaJobId) return { ...shot, stage: 'recovery_only' };
            return { ...shot, status: 'pending', stage: 'checking_original', error: undefined };
          }),
          steps: state.steps.map(step => step.id === 'shots'
            ? { ...step, status: 'running', finishedAt: undefined, error: undefined, summary: 'Checking original jobs' }
            : step),
        } };
      });
    },
    retryStitch(owner, appSlug, runId) {
      return resetRunForStep(owner, appSlug, runId, 'retry stitch', 'stitch', (existing) => ({
        state: buildRetryStitchState(existing),
      }));
    },
  };
}

export function buildRetryStitchState(existing: WorkflowAppRunRecord): WorkflowAppRunState {
  const shots = existing.state.shots ?? [];
  if (shots.length === 0 || !shots.every((s) => s.status === 'succeeded')) {
    throw new CloudError(
      'VERSION_CONFLICT',
      `Cannot retry stitch until all video clips have completed on run ${existing.runId}`,
      { status: 409 },
    );
  }
  const nextOutputs = { ...existing.state.outputs };
  delete nextOutputs.final;
  delete nextOutputs.rough_cut;
  delete nextOutputs.clean;
  return {
    ...existing.state,
    outputs: nextOutputs,
    steps: existing.state.steps.map((step) =>
      step.id === 'stitch'
        ? { ...step, status: 'pending', finishedAt: undefined, error: undefined, summary: 'Retrying FFmpeg stitch' }
        : step,
    ),
  };
}
