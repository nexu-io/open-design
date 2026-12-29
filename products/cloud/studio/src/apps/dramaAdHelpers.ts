import { commerceSchedule, fitCommerceSchedule } from '../../../shared/drama-ad-template';
import {
  dramaDurationTarget, MAX_DRAMA_TARGET_SEC, MIN_DRAMA_TARGET_SEC, type DramaDurationIssue,
} from '../../../shared/drama-ad-target';
import { dramaDurations, maxDramaClipSeconds } from '../../../shared/drama-ad-video-options';
import { planDramaScript } from '../../../shared/drama-ad-timeline';
import { incompatibleDramaClip, supportsDramaProductReference, supportsDramaSceneReference } from '../../../shared/drama-ad-video';
import {
  isModelRunnableOnProvider,
  type Model,
  type ProviderState,
} from '../../../shared/gateway';
import {
  DRAMA_AD_MODEL_PRESETS,
  estimateDramaAdCost,
  findDramaAdModelPreset,
  type DramaAdModelPreset,
  type WorkflowAppRunInput,
  type WorkflowAppRunRecord,
  type WorkflowAppRunMode,
  type WorkflowAppShotState,
} from '../../../shared/workflow-apps';
import { formatGenerationJobError } from '../motion/jobErrors';
import { isKnownMessage, type Translate } from '../i18n/messages';

export type DraftProductPhoto =
  | { readonly status: 'uploading'; readonly controller: AbortController }
  | { readonly status: 'invalid' }
  | { readonly status: 'failed'; readonly name?: string; readonly unconfirmed?: boolean }
  | {
      readonly status: 'ready';
      readonly name: string;
      readonly mimeType: string;
      readonly sizeBytes: number;
      readonly reference: NonNullable<WorkflowAppRunInput['productReference']>;
    };

export interface DraftScriptItem {
  readonly id: string;
  readonly title: string;
  readonly script: string;
  readonly selected: boolean;
  readonly timingMode?: WorkflowAppRunInput['timingMode'];
  readonly targetDurationSec?: number;
  readonly aspectRatio?: WorkflowAppRunInput['aspectRatio'];
  readonly productPhoto?: DraftProductPhoto;
  readonly scenePhoto?: DraftProductPhoto;
  readonly visualPhotos?: readonly DraftProductPhoto[];
  readonly visualRequirements?: string;
  readonly sceneJob?: { status: 'generating'; controller: AbortController }
    | { status: 'unconfirmed'; requestId: string; jobId?: string };
}

export type DramaAdQueueFilter = 'all' | 'review' | 'running' | 'done' | 'error';
export type DramaAdDeliverMode = 'final' | 'clean' | 'rough_cut' | 'turnaround';

export interface PricingComparisonRow {
  readonly key: string;
  readonly modelId: string;
  readonly label: string;
  readonly translateLabel: boolean;
  readonly preset?: DramaAdModelPreset;
  readonly description?: string;
  readonly isSelected: boolean;
}

export const DEFAULT_SLUG = 'drama-ad';

export const CLONE_SCENE_POOL = [
  'Late-night convenience store',
  'Office pantry',
  'Bustling street market',
  'Warm cozy living room',
  'Subway night food street',
] as const;

export const CLONE_PERSONA_POOL = [
  'Savvy homemaker · crisp voice',
  'Picky foodie · witty tone',
  'Friendly stall boss · warm accent',
] as const;

export const CAST_QUICK_CHIPS = [
  'Switch lead to relatable 38yo everyday shopper',
  'Make hero product packaging larger and sharper',
  'Warm neighborhood market lighting',
] as const;

export const PREFERRED_IMAGE_MODEL_IDS = [
  'seedream-5.0-flash',
  'nano-banana-3',
  'nano-banana-2',
  'nano-banana-2-lite',
  'gpt-image-2.6-sunburst',
  'gpt-image-2.6-flare',
] as const;

export const PREFERRED_VIDEO_MODEL_IDS = [
  'magi-2',
  'doubao-seedance-2-6-261215',
  'doubao-seedance-2-5-260628',
  'happywan',
  'wan-2.7',
  'wan3.0-video',
  'doubao-seedance-2-5-flash-261115',
] as const;

export function fmtUsd(value: number): string {
  return `$${value.toFixed(2)}`;
}

type TimedClip = { readonly durationSec: number };
export type DramaAspectRatio = NonNullable<WorkflowAppRunInput['aspectRatio']>;
export const portraitRatios: readonly DramaAspectRatio[] = ['9:16'];

/** A shared video model must handle every selected draft, including mixed orientations. */
export function supportsDramaBatch(
  model: Model, clips: readonly TimedClip[], ratios: readonly DramaAspectRatio[],
) {
  return ratios.every(ratio => incompatibleDramaClip(model, clips, ratio) === undefined);
}

function clipLengths(model: Model): string | undefined {
  const lengths = dramaDurations(model);
  if (!lengths) return undefined;
  if ('choices' in lengths) return lengths.choices.join(', ');
  const { min, max, step } = lengths;
  if (!Number.isFinite(max)) return undefined;
  if (min === max) return String(min);
  if (step === 1) return `${min}–${max}`;
  const count = Math.floor((max - min) / step) + 1;
  return count > 0 && count <= 30 ? Array.from({ length: count }, (_, i) => min + i * step).join(', ') : undefined;
}

export function dramaVideoWarning(
  model: Model | undefined, clips: readonly TimedClip[], t: Translate, alternatives: readonly Model[] = [],
  ratios: readonly DramaAspectRatio[] = portraitRatios,
): string | undefined {
  if (!model) return ratios.includes('16:9') ? t('Video model unavailable. Refresh or choose another model.') : undefined;
  const incompatibleRatio = ratios.find(ratio => incompatibleDramaClip(model, [], ratio) === 0);
  const sec = incompatibleRatio ? 0 : incompatibleDramaClip(model, clips, ratios[0]);
  if (sec === undefined) return undefined;
  const issue = sec === 0
    ? incompatibleRatio === '16:9'
      ? t('{model} cannot use a turnaround for landscape video. Choose a different video model.', { model: model.label })
      : t('{model} cannot use a turnaround for portrait video. Choose a different video model.', { model: model.label })
    : t('{model} cannot render {sec}s clips. Choose a different video model.', { model: model.label, sec });
  const durations = sec ? clipLengths(model) : undefined;
  const alternative = alternatives.find(candidate => candidate.modelId !== model.modelId &&
    dramaDurations(candidate) && supportsDramaBatch(candidate, clips, ratios));
  return [
    issue,
    durations && t('Supported clip lengths: {durations}s.', { durations }),
    alternative && t('Compatible model: {model}.', { model: alternative.label }),
  ].filter(Boolean).join(' ');
}

export function productPhotoWarning(
  selectedDrafts: readonly PlannedDraft[],
  imageModel: Model | undefined,
  videoModel: Model | undefined,
  t: Translate,
): string | undefined {
  for (const { productPhoto, scenePhoto, sceneJob, templateId } of selectedDrafts) {
    if (sceneJob) return sceneJob.status === 'generating'
      ? t('Generating scene image...') : t('Check the scene image or dismiss the pending request.');
    if (scenePhoto) {
      if (scenePhoto.status === 'uploading') return t('Uploading reference...');
      if (scenePhoto.status !== 'ready') return t('Replace or remove the flagged scene image.');
      if (!supportsDramaSceneReference(videoModel, Boolean(!templateId && productPhoto), scenePhoto)) {
        return t('Choose a video model that supports all reference images, including the scene.');
      }
    }
    if (!productPhoto) continue;
    if (productPhoto.status === 'uploading') return t('Uploading reference...');
    if (productPhoto.status !== 'ready') return t('Replace or remove the flagged product photo.');
    if (!supportsDramaProductReference(imageModel, productPhoto)) return t('Choose a turnaround model that supports product photos.');
    // Template videos consume the finished cast sheet, which already contains the product.
    if (!templateId && !supportsDramaProductReference(videoModel, productPhoto)) {
      return t('Choose a video model that accepts both the cast and product photos.');
    }
  }
  return undefined;
}

export function dramaMediaLabel(label: string, t: Translate): string {
  const clip = /^Clip (\d+)$/.exec(label);
  if (clip) return t('Clip {index}', { index: clip[1] });
  const cast = /^Turnaround (V\d+)$/.exec(label);
  if (cast) return `${t('Turnaround')} ${cast[1]}`;
  const scene = /^Scene (V\d+)$/.exec(label);
  if (scene) return `${t('Scene image')} ${scene[1]}`;
  return t(label, undefined, 'drama ad');
}

export function dramaJobError(error: string | null | undefined, t: Translate): string | undefined {
  if (!error) return undefined;
  const prefix = /^(Clip \d+):\s*/u.exec(error);
  const raw = error.slice(prefix?.[0].length ?? 0);
  const message = formatGenerationJobError(raw, key => {
    if (key === 'cancelled') return t('Cancelled');
    if (key === 'Selected video model is unavailable. No substitute was submitted.' ||
        key === 'Selected video model is unavailable for split retries. No substitute was submitted.') {
      return t('Video model unavailable. Refresh or choose another model.');
    }
    return isKnownMessage(key) ? t(key) : t('Generation failed');
  }) ?? t('Generation failed');
  return prefix ? `${dramaMediaLabel(prefix[1], t)}: ${message}` : message;
}

function totalSeconds(clips: readonly TimedClip[]): number {
  return Number(clips.reduce((sum, clip) => sum + clip.durationSec, 0).toFixed(2));
}

export function clipSummary(clips: readonly TimedClip[], t: Translate): string {
  return clips.length ? t('Clips: {count} · {sec}s', { count: clips.length, sec: totalSeconds(clips) }) : '';
}

export function analyzeDraft(
  draft: DraftScriptItem,
  maxShots?: number,
  adaptationNote?: string,
  maxClipSec?: number,
  videoModel?: Model,
) {
  // Keep an explicit opt-out. Otherwise revalidate the script's timing after every edit.
  const target = draft.targetDurationSec === undefined ? undefined : dramaDurationTarget(draft.targetDurationSec, videoModel);
  const mode = target || draft.timingMode === 'smart' ? 'smart' : undefined;
  const schedule = commerceSchedule(draft.script, maxShots, mode, adaptationNote, maxClipSec, target?.durations);
  const plan = schedule?.timeline ?? planDramaScript(draft.script, maxShots, mode, maxClipSec, target?.durations);
  const durationIssue: DramaDurationIssue | undefined = target?.issue ??
    (target && plan.warnings.includes('dense') ? 'dense' : undefined);
  // Free-form scripts get the same price and clip count before the director
  // resolves their dialogue. The placeholder slots are for preview only.
  if (target && !durationIssue && !plan.shots.length && draft.script.trim()) {
    plan.shots = target.durations.map(durationSec => ({ durationSec, lines: [] }));
  }
  const { timingMode, canUseOriginal } = plan;
  const sections = new Map<number, number>();
  for (const { sectionIndex, durationSec } of plan.shots) {
    if (sectionIndex !== undefined) sections.set(sectionIndex, (sections.get(sectionIndex) ?? 0) + durationSec);
  }
  return { ...draft, templateId: schedule?.templateId, timingMode, canUseOriginal, plan,
    durationIssue, sec: totalSeconds(plan.shots), sections: [...sections.values()] };
}

export type PlannedDraft = ReturnType<typeof analyzeDraft> & {
  readonly generateScene?: boolean;
  readonly originalShots?: readonly TimedClip[];
};

export function targetDurationWarning(drafts: readonly PlannedDraft[], t: Translate): string | undefined {
  const issue = drafts.find(draft => draft.durationIssue)?.durationIssue;
  if (!issue) return;
  if (issue === 'range') return t('Enter a whole number of seconds from {min} to {max}.',
    { min: MIN_DRAMA_TARGET_SEC, max: MAX_DRAMA_TARGET_SEC });
  if (issue === 'unsupported') return t('Choose a video model that supports a fixed duration.');
  if (issue === 'dense') return t('The dialogue cannot fit the target duration. Increase it or shorten the script.');
  return t('This model cannot match the target duration. Try {sec}s or switch models.', { sec: issue.suggestedSec });
}

function fitSelectedDraft(draft: PlannedDraft, model: Model): PlannedDraft {
  const { plan, templateId } = draft;
  if (!draft.selected || !templateId || model.source === 'builtin' || plan.timingMode !== 'smart' ||
      plan.requestedSec !== undefined || plan.requestedSections || !incompatibleDramaClip(model, plan.shots, draft.aspectRatio)) return draft;
  const original = { templateId, timeline: plan };
  const fitted = fitCommerceSchedule(original, model, draft.aspectRatio);
  if (!fitted || fitted === original) return draft;
  return {
    ...draft, plan: fitted.timeline, templateId: fitted.templateId, originalShots: plan.shots,
    sec: totalSeconds(fitted.timeline.shots),
  };
}

export function fittedClipNotice(drafts: readonly PlannedDraft[], model: Model | undefined, t: Translate) {
  const adapted = drafts.filter(draft => draft.selected && draft.originalShots);
  if (!model || !adapted.length) return undefined;
  const before = adapted.flatMap(draft => draft.originalShots ?? []);
  const after = adapted.flatMap(draft => draft.plan.shots);
  return t('Adjusted for {model} · {before} → {after}', {
    model: model.label, before: clipSummary(before, t), after: clipSummary(after, t),
  });
}

export function draftRunItem(draft: PlannedDraft, title: string, videoModel?: string) {
  return {
    title,
    script: draft.script,
    timingMode: draft.timingMode,
    ...(draft.targetDurationSec !== undefined && { targetDurationSec: draft.targetDurationSec }),
    ...(draft.aspectRatio && { aspectRatio: draft.aspectRatio }),
    ...(videoModel && draft.timingMode === 'smart' && draft.plan.shots.length
      ? { adaptedDurationsSec: draft.plan.shots.map(shot => shot.durationSec) } : {}),
    ...(draft.visualRequirements?.trim() && { visualRequirements: draft.visualRequirements.trim() }),
    ...(draft.visualPhotos?.length && {
      visualReferences: draft.visualPhotos.flatMap(photo => photo.status === 'ready' ? [photo.reference] : []),
    }),
    ...(draft.generateScene && !draft.scenePhoto && { generateScene: true }),
    ...(draft.scenePhoto?.status === 'ready' ? { sceneReference: draft.scenePhoto.reference } : {}),
    ...(draft.productPhoto?.status === 'ready' ? { productReference: draft.productPhoto.reference } : {}),
  };
}

export function analyzeDraftsForVideoModel(
  draftInputs: readonly DraftScriptItem[],
  baseDrafts: readonly PlannedDraft[],
  videoModel: Model | undefined,
  maxShots?: number,
  adaptationNote?: string,
): readonly PlannedDraft[] {
  if (!videoModel || videoModel.source === 'builtin') return baseDrafts;
  const cap = maxDramaClipSeconds(videoModel, true);
  return baseDrafts.map((draft, i) => {
    if (!draft.selected || draft.plan.timingMode !== 'smart') return draft;
    if (draft.targetDurationSec !== undefined) {
      const fitted = analyzeDraft(draftInputs[i], maxShots, adaptationNote, undefined, videoModel);
      if (fitted.durationIssue || !draft.plan.shots.length || (draft.plan.shots.length === fitted.plan.shots.length &&
        draft.plan.shots.every((shot, n) => shot.durationSec === fitted.plan.shots[n].durationSec))) return fitted;
      return { ...fitted, originalShots: draft.plan.shots };
    }
    // Smart mode also covers an explicit opt-out of the script's authored timing.
    if (draft.templateId && incompatibleDramaClip(videoModel, draft.plan.shots, draft.aspectRatio) === undefined) return draft;
    const fitted = fitSelectedDraft(draft, videoModel);
    if (fitted !== draft || cap === undefined || cap >= 10) return fitted;
    const capped = analyzeDraft(draftInputs[i], maxShots, adaptationNote, cap);
    if (draft.plan.shots.length === capped.plan.shots.length &&
          draft.plan.shots.every((shot, index) => shot.durationSec === capped.plan.shots[index].durationSec)) return capped;
    return { ...capped, originalShots: draft.plan.shots };
  });
}

/** The cast step is billable before any video. Without an exact video preset,
 * use the workspace cast rate only if it is shared by every preset. */
export function turnaroundUnitUsd(
  preset: DramaAdModelPreset | undefined,
  presets: readonly DramaAdModelPreset[] = DRAMA_AD_MODEL_PRESETS,
): number | undefined {
  const usd = preset?.castUsd ?? presets[0]?.castUsd;
  if (!Number.isFinite(usd) || usd < 0) return undefined;
  return preset || presets.every(row => row.castUsd === usd) ? usd : undefined;
}

export function runPricingPreset(
  run: WorkflowAppRunRecord | null,
  presets: readonly DramaAdModelPreset[] = DRAMA_AD_MODEL_PRESETS,
): DramaAdModelPreset | undefined {
  if (!run) return undefined;
  const { videoModel, modelPresetId } = run.input;
  // Never borrow a price from a routing fallback or from the current draft's model.
  if (videoModel) {
    const modelId = videoModel.replace(/^opendesign:/u, '');
    return presets.find((preset) => preset.modelId === modelId);
  }
  const id = modelPresetId === 'seedance25' || modelPresetId === 'minimax_h3' || !modelPresetId
    ? findDramaAdModelPreset(modelPresetId).id
    : modelPresetId;
  return presets.find((preset) => preset.id === id);
}

export function estimateDraftBatch(
  preset: DramaAdModelPreset,
  shotCounts: readonly number[],
  mode: WorkflowAppRunMode,
  sceneCount = 0,
) {
  return estimateDramaAdCost({ preset, shotCounts, mode, sceneCount });
}

export function clampPercent(value: number | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function shotsAggregatePercent(shots: NonNullable<WorkflowAppRunRecord['state']['shots']>): number {
  if (shots.length === 0) return 0;
  const total = shots.reduce((sum, shot) => {
    if (shot.status === 'succeeded') return sum + 100;
    if (shot.status === 'running') {
      if (shot.stage === 'awaiting_confirmation') return sum;
      const p = clampPercent(shot.progress);
      return sum + (p !== null && p > 0 ? Math.min(99, p) : 10);
    }
    return sum;
  }, 0);
  return Math.round(total / shots.length);
}

export function runProgressPercent(run: WorkflowAppRunRecord): number {
  if (run.status === 'succeeded') return 100;
  if (run.status === 'queued') return 6;
  if (run.status === 'awaiting_confirmation') return 42;
  if (run.currentStep === 'turnaround') {
    const p = clampPercent(run.state.turnaround?.progress);
    return p !== null && p > 0 ? 14 + Math.round((p / 100) * 28) : 24;
  }
  if (run.currentStep === 'shots') {
    const shots = run.state.shots ?? [];
    if (shots.length === 0) return 48;
    const agg = shotsAggregatePercent(shots);
    return 45 + Math.round((agg / 100) * 45);
  }
  if (run.currentStep === 'stitch') return 94;
  return 18;
}

export function mediaStageLabel(
  stage: string | undefined,
  modality: 'image' | 'video',
  t: Translate,
): string {
  switch (stage) {
    case 'awaiting_confirmation':
      return t('Checking the original job without resubmitting');
    case 'queued_concurrency':
      return t('Queued · waiting for concurrency slot...');
    case 'queued_busy':
      return t('Cloud busy · retrying automatically...');
    case 'queued':
      return t('Queued in cloud...');
    case 'uploading':
      return t('Uploading reference...');
    case 'submitting':
      return t('Submitting task...');
    case 'submitted':
      return t('Waiting for cloud GPU...');
    case 'reconnecting':
      return t('Reconnecting to cloud task...');
    case 'generating':
      return modality === 'image' ? t('Generating turnaround...') : t('Rendering video...');
    case 'downloading':
      return t('Downloading output...');
    case 'saving':
      return t('Saving to asset library...');
    default:
      return t('Rendering in cloud...');
  }
}

export function statusTagClass(status: WorkflowAppRunRecord['status']): string {
  if (status === 'succeeded') return 'od-wa-tag od-wa-tag-done';
  if (status === 'awaiting_confirmation') return 'od-wa-tag od-wa-tag-review';
  if (status === 'failed' || status === 'cancelled') return 'od-wa-tag od-wa-tag-err';
  if (status === 'queued') return 'od-wa-tag od-wa-tag-queue';
  return 'od-wa-tag od-wa-tag-run';
}

export function getRunStatusLabel(status: WorkflowAppRunRecord['status'], t: Translate): string {
  switch (status) {
    case 'queued':
      return t('Queued');
    case 'running':
      return t('Running');
    case 'awaiting_confirmation':
      return t('Review cast');
    case 'succeeded':
      return t('Completed');
    case 'failed':
      return t('Failed');
    case 'cancelled':
      return t('Cancelled');
  }
}

export function isUnconfirmed(shot: WorkflowAppShotState) {
  // Older runs only stored the gateway message. New runs carry a structured stage.
  return shot.stage === 'request_state_unknown' ||
    shot.error?.startsWith('OpenDesign could not confirm whether this request ran') === true;
}

export function dramaRunLabel(run: WorkflowAppRunRecord, t: Translate): string {
  if (run.status === 'awaiting_confirmation' && run.state.scene) return t('Review images');
  if (run.status === 'running' && run.currentStep === 'shots' &&
      run.state.shots?.some(s => s.status === 'running' && s.stage === 'awaiting_confirmation')) {
    return t('Awaiting confirmation');
  }
  if (run.status === 'failed' && run.currentStep === 'shots') {
    const failed = run.state.shots?.filter(s => s.status === 'failed');
    if (failed?.length && failed.every(isUnconfirmed)) return t('Awaiting confirmation');
  }
  return getRunStatusLabel(run.status, t);
}

export function getRunStepLabel(run: Pick<WorkflowAppRunRecord, 'currentStep' | 'status'> & Partial<Pick<WorkflowAppRunRecord, 'state'>>, t: Translate): string {
  switch (run.currentStep) {
    case 'queued':
      return t('Step: Queued');
    case 'plan':
      return t('Step: Plan');
    case 'turnaround':
      return t('Step: Turnaround');
    case 'confirm_turnaround':
      return run.state?.scene ? t('Review images') : t('Step: Review Cast');
    case 'shots':
      return t('Step: Video Shots');
    case 'stitch':
      return t('Step: Stitch');
    case 'completed':
      return t('Step: Completed');
    case 'cancelled':
      return t('Cancelled');
    default:
      // Cancellation and unrecognized steps must never expose the server's step ID.
      return getRunStatusLabel(run.status, t);
  }
}

export function pickPreferredCatalogModel(
  models: readonly Model[],
  providers: readonly ProviderState[],
  preferredOrder: readonly string[],
  selectedId: string | null,
  clips?: readonly TimedClip[],
  ratios: readonly DramaAspectRatio[] = portraitRatios,
): Model | undefined {
  if (models.length === 0) return undefined;
  if (selectedId) {
    const exact = models.find((m) => m.id === selectedId || m.modelId === selectedId);
    if (exact) return exact;
  }
  const runnable = models.filter((m) => isModelRunnableOnProvider(m, providers));
  const available = runnable.length > 0 ? runnable : models;
  const compatible = clips && available.filter((m) => supportsDramaBatch(m, clips, ratios));
  const pool = compatible?.length ? compatible : available;
  for (const modelId of preferredOrder) {
    const hit = pool.find((m) => m.modelId === modelId);
    if (hit) return hit;
  }
  return pool[0];
}

export function buildPricingComparisonRows(
  liveVideoModels: readonly Model[],
  bootstrapPresets: readonly DramaAdModelPreset[] | undefined,
  selectedVideoModelId: string | undefined,
  selectedPresetId: string,
): PricingComparisonRow[] {
  const presets = bootstrapPresets && bootstrapPresets.length > 0 ? bootstrapPresets : DRAMA_AD_MODEL_PRESETS;
  if (liveVideoModels.length > 0) {
    const seen = new Set<string>();
    const rows: PricingComparisonRow[] = [];
    for (const model of liveVideoModels) {
      if (seen.has(model.modelId)) continue;
      seen.add(model.modelId);
      // Fallback IDs describe routing, not a quote for that model.
      const preset = presets.find(item => item.modelId === model.modelId);
      rows.push({
        key: model.id,
        modelId: model.modelId,
        label: model.label,
        translateLabel: false,
        preset,
        description: model.description?.trim(),
        isSelected: Boolean(selectedVideoModelId && model.modelId === selectedVideoModelId),
      });
    }
    return rows;
  }

  return presets.map((preset) => ({
    key: preset.id,
    modelId: preset.modelId,
    label: preset.label,
    translateLabel: true,
    preset,
    isSelected: preset.id === selectedPresetId,
  }));
}

/** Legacy runs can expose the same file as both the rough and the clean cut. */
export function distinctRoughCut(run: WorkflowAppRunRecord) {
  const { rough_cut: rough, clean } = run.state.outputs ?? {};
  if (!rough?.url || rough.url === clean?.url || (rough.storageKey && rough.storageKey === clean?.storageKey)) return;
  return rough.url;
}

export function buildExportTreePreview(
  selectedRun: WorkflowAppRunRecord | null,
  exportIncludes: readonly string[],
  t: Translate,
): string {
  if (!selectedRun) return '';
  const folder = `${selectedRun.title.replace(/[\s/]+/g, '_')}/`;
  const lines = [folder];
  if (exportIncludes.includes('clean')) lines.push(`  |-- clean.mp4     (${t('Subtitle-free clean cut for editors')})`);
  if (exportIncludes.includes('film')) lines.push(`  |-- film.mp4      (${t('Subtitled final reference')})`);
  if (exportIncludes.includes('subs')) lines.push(`  |-- subs.srt      (${t('Timecoded subtitles')})`);
  if (exportIncludes.includes('cast')) lines.push(`  |-- cast.*        (${t('Character turnaround')})`);
  if (exportIncludes.includes('scene')) lines.push(`  |-- scene.*       (${t('Scene image')})`);
  if (exportIncludes.includes('script')) lines.push(`  |-- script.txt    (${t('Original script')})`);
  if (exportIncludes.includes('rough_cut')) lines.push(`  |-- rough_cut.mp4 (${t('Rough Cut')})`);
  if (exportIncludes.includes('plan')) lines.push(`  |-- plan.json     (${t('Director storyboard & prompts')})`);
  if (exportIncludes.includes('raw_clips')) {
    const n = selectedRun.state.shots?.length;
    const range = n && n > 1 ? `01.mp4 .. ${String(n).padStart(2, '0')}.mp4` : n === 1 ? '01.mp4' : '*.mp4';
    lines.push(`  +-- raw_clips/    (${range})`);
  }
  return lines.join('\n');
}

export const INITIAL_WORKFLOW_RUNS_LIMIT = 30;

/**
 * Decides whether a signed-in account transition should force-reload `/apps`, `/bootstrap`, and `/runs`.
 * Skips redundant double-fetches when initial cookie-authenticated mount requests already succeeded
 * while `useAccountSummary` was still in its initial `'loading'` state.
 */
export function shouldReloadWorkbenchOnAuth(input: {
  readonly prevIdentity: string | null;
  readonly nextIdentity: string | null;
  readonly prevAccountState?: string;
  readonly authRequired: boolean;
  readonly lastRecoveryIdentity: string | null;
  readonly bootstrapIdentity: string | null;
}): { readonly reload: boolean; readonly force: boolean } {
  const { prevIdentity, nextIdentity, prevAccountState, authRequired, lastRecoveryIdentity, bootstrapIdentity } = input;
  if (!nextIdentity) return { reload: false, force: false };
  const hydratedFromInitialLoad =
    prevIdentity === null &&
    (prevAccountState === undefined || prevAccountState === 'loading') &&
    !authRequired &&
    (!bootstrapIdentity || bootstrapIdentity === nextIdentity);
  const newlySignedIn = prevIdentity !== nextIdentity && !hydratedFromInitialLoad;
  const recoveringBanner = authRequired && lastRecoveryIdentity !== nextIdentity;
  return { reload: newlySignedIn || recoveringBanner, force: newlySignedIn };
}
