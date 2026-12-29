import sample from './drama-ad-example.json' with { type: 'json' };
import { fitDramaTimeline, MAX_DRAMA_CLIPS } from './drama-ad-duration-fit.ts';
import { planDramaScript, type DramaScriptPlan } from './drama-ad-timeline.ts';
import { incompatibleDramaClip } from './drama-ad-video.ts';
import { snapVideoDurationToModel } from './drama-ad-video-options.ts';
import type { Model } from './gateway.ts';

// Example text for previews and historical jobs. Join cues belonging to one turn.
export const commerceSampleScript = sample.turns
  .map(({ speaker, cues }) => speaker + '：' + cues.map(cue => cue.text).join('')).join('\n');

export function hasChineseDialogue(dialogue: string): boolean {
  const han = dialogue.match(/[\u4e00-\u9fff]/gu)?.length ?? 0;
  const kanaOrHangul = dialogue.match(/[\u3040-\u30ff\uac00-\ud7af]/gu)?.length ?? 0;
  return han >= 4 && !(kanaOrHangul >= 4 && kanaOrHangul >= han * 0.25);
}

const CLIP_SECONDS = [4, 5, 6, 7, 8, 9, 10];

type CommerceSchedule = {
  templateId: 'commerce-dialogue/feed' | 'commerce-dialogue/locked';
  timeline: DramaScriptPlan;
  durationChoicesSec?: readonly number[];
  maxClipSec?: number;
};

/** Offer a new estimate only when the live model constrains otherwise untimed dialogue. */
export function fitCommerceSchedule(schedule: CommerceSchedule, model: Model, aspectRatio = '9:16'): CommerceSchedule | undefined {
  const { timeline } = schedule;
  const issue = incompatibleDramaClip(model, timeline.shots, aspectRatio);
  if (issue === undefined) return schedule;
  if (issue === 0 || timeline.timingMode !== 'smart' || timeline.requestedSec !== undefined || timeline.canUseOriginal) return;
  const durationChoicesSec = CLIP_SECONDS.filter(sec =>
    snapVideoDurationToModel(sec, model, true)?.effectiveSec === sec);
  const fitted = fitDramaTimeline(timeline, durationChoicesSec);
  if (fitted && fitted !== timeline) return { ...schedule, timeline: fitted, durationChoicesSec };
}

function hasCommerceDialogue(plan: DramaScriptPlan): boolean {
  return hasChineseDialogue(plan.shots.flatMap(shot => shot.lines.map(line => line.text)).join(''));
}

/** Use the shared ad speech clock for all untimed dialogue, irrespective of
 * script length. Fit shorter tiers only after estimating the full runtime.
 * Leave an impossible grid incompatible instead of squeezing a long script
 * into the tier's capacity. The same function replays approved feed jobs. */
export function templateTimeline(script: string, maxClipSec?: number): DramaScriptPlan | undefined {
  const plan = planDramaScript(script, MAX_DRAMA_CLIPS, 'feed');
  if (plan.requestedSec !== undefined || plan.warnings.includes('timing') || !hasCommerceDialogue(plan)) return;
  if (!maxClipSec || maxClipSec >= 10) return plan;
  return fitDramaTimeline(plan, CLIP_SECONDS.filter(sec => sec <= maxClipSec)) ?? plan;
}

/** Pick the same cue sheet for the estimate, model checks and the paid run. */
export function commerceSchedule(
  script: string,
  maxShots?: number,
  timingMode?: 'smart' | 'original',
  _adaptationNote?: string,
  maxClipSec?: number,
  targetDurationsSec?: readonly number[],
): CommerceSchedule | undefined {
  const clipCap = typeof maxClipSec === 'number' && Number.isFinite(maxClipSec) && maxClipSec >= 4 && maxClipSec < 10
    ? Math.floor(maxClipSec)
    : undefined;
  const preview = targetDurationsSec || timingMode === 'original' ? undefined : templateTimeline(script, clipCap);
  const timeline = preview ?? planDramaScript(script, maxShots, timingMode, clipCap, targetDurationsSec);
  if (!preview && !hasCommerceDialogue(timeline)) return;
  return {
    templateId: preview ? 'commerce-dialogue/feed' : 'commerce-dialogue/locked',
    timeline,
    ...(clipCap && timeline.timingMode === 'smart' ? { maxClipSec: clipCap } : {}),
  };
}
