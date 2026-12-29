import { dramaDurationTarget } from '../../shared/drama-ad-target.ts';
import { planDramaScript } from '../../shared/drama-ad-timeline.ts';
import { supportsDramaFrame } from '../../shared/drama-ad-video.ts';
import type { Model } from '../../shared/gateway.ts';
import type { WorkflowAppRunInput } from '../../shared/workflow-apps.ts';
import { CloudError } from '../contracts/errors.ts';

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
