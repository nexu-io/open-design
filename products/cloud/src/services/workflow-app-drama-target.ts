import { dramaDurationTarget } from '../../shared/drama-ad-target.ts';
import { planDramaScript } from '../../shared/drama-ad-timeline.ts';
import { dramaDurations } from '../../shared/drama-ad-video-options.ts';
import { incompatibleDramaClip, retryDramaSplits, supportsDramaFrame, type DramaRetrySplit } from '../../shared/drama-ad-video.ts';
import type { Model } from '../../shared/gateway.ts';
import type { WorkflowAppDramaPlan, WorkflowAppRunInput, WorkflowAppRunRecord, WorkflowAppShotState } from '../../shared/workflow-apps.ts';
import { CloudError } from '../contracts/errors.ts';
import { dramaRetryCut } from './workflow-app-drama-director.ts';
import { verifyDramaEstimate } from './workflow-app-drama-template.ts';

/** Recompute the quote before enqueue and before planning. A catalog change
 * cannot silently authorize additional paid clips or a different runtime. */
export function checkedTargetDurations(input: WorkflowAppRunInput, models: readonly Model[]) {
  const { targetDurationSec: seconds, adaptedDurationsSec: estimate } = input;
  if (seconds === undefined) return;
  const model = models.find(m => m.modality === 'video' &&
    (m.id === input.videoModel || m.modelId === input.videoModel));
  if (!model || model.source === 'builtin' || !supportsDramaFrame(model, input.aspectRatio)) {
    throw new CloudError('INVALID_ARGUMENT', 'Choose a video model that supports a fixed duration.', { status: 400 });
  }
  const target = dramaDurationTarget(seconds, model);
  if (target.issue || !estimate || target.durations.length !== estimate.length ||
      estimate.some((duration, i) => duration !== target.durations[i])) {
    throw new CloudError('INVALID_ARGUMENT', 'The video estimate changed. Review the new clip count and price before generating.', { status: 400 });
  }
  const timeline = planDramaScript(input.script || input.title, undefined, 'smart', undefined, estimate);
  if (timeline.warnings.includes('dense')) {
    throw new CloudError('INVALID_ARGUMENT', 'The dialogue cannot fit the target duration. Increase it or shorten the script.', { status: 400 });
  }
  return estimate;
}

/** Preserve the original quote. An approved split subdivides one quoted slot,
 * never borrowing from adjacent slots or changing the target runtime. */
export function verifyDramaTargetPlan(
  input: WorkflowAppRunInput, plan: WorkflowAppDramaPlan, shots: readonly WorkflowAppShotState[],
): void {
  const { targetDurationSec, adaptedDurationsSec } = input;
  if (targetDurationSec === undefined) return;
  if (!adaptedDurationsSec || adaptedDurationsSec.reduce((sum, sec) => sum + sec, 0) !== targetDurationSec) {
    throw new Error('The storyboard no longer matches the target duration.');
  }
  const expected: number[] = [];
  for (const [i, sec] of adaptedDurationsSec.entries()) {
    const cut = plan.sourceTimeline && !plan.templateId && dramaRetryCut(shots, expected.length, i + 1, sec);
    if (cut) expected.push(cut, sec - cut);
    else expected.push(sec);
  }
  verifyDramaEstimate(expected, plan.beats);
  verifyDramaEstimate(expected, shots);
}

export type DramaVideoRetry = {
  videoModel?: string;
  shotIndex: number;
  retryAllFailed: boolean;
  retrySplits?: readonly DramaRetrySplit[];
};

/** Check the live model against only the clips about to be submitted. Existing
 * successful clips may have been rendered with different model capabilities. */
export function preflightVideoTiming(run: WorkflowAppRunRecord, models: readonly Model[], retry?: DramaVideoRetry) {
  const model = models.find(m => m.modality === 'video' &&
    (m.id === run.input.videoModel || m.modelId === run.input.videoModel));
  const fixed = run.input.targetDurationSec !== undefined;
  if (fixed && (!model || model.source === 'builtin' || !dramaDurations(model))) {
    throw new CloudError('INVALID_ARGUMENT', 'Choose a video model that supports a fixed duration.', { status: 400 });
  }
  if (retry?.retrySplits) {
    const requested = retry.retrySplits;
    const splits = retryDramaSplits(run, model);
    if (!splits || splits.length !== requested.length || splits.some((split, i) =>
      split.index !== requested[i].index || split.firstSec !== requested[i].firstSec)) {
      throw new CloudError('VERSION_CONFLICT', 'Clip timing or model changed. Review the retry estimate.', { status: 409 });
    }
    return;
  }
  if (!fixed) return;
  const shots = (run.state.shots ?? []).filter(shot => !retry || (retry.retryAllFailed
    ? shot.status === 'failed' || (shot.status === 'pending' && !shot.mediaJobId)
    : shot.index === retry.shotIndex));
  const issue = incompatibleDramaClip(model, shots, run.input.aspectRatio);
  if (issue !== undefined) {
    const detail = issue === 0 ? 'preserve this aspect ratio' : `render ${issue}s clips`;
    throw new CloudError('INVALID_ARGUMENT', `The selected video model cannot ${detail}. Choose another model.`, { status: 400 });
  }
}
