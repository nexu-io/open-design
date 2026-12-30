import {
  detectDramaScriptLanguage,
  estimateNaturalShotDurationSec as estimateNaturalShotDurationSecCore,
  type DramaScriptLanguage,
  type WorkflowAppDramaPlan,
  type WorkflowAppPlanLine,
  type WorkflowAppRunInput,
  type WorkflowAppRunRecord,
  type WorkflowAppShotState,
} from '../packages/workflow-apps-contracts/src/index.ts';
import { speechUnits } from './drama-ad-speech.ts';
import { snapVideoDurationToModel } from './drama-ad-video-options.ts';
import type { Model } from './gateway.ts';

export function speechWindows(lines: readonly string[]) {
  return lines.map((text, i) =>
    speechUnits(i, '', text, true).reduce((total, unit) => total + unit.adSeconds, 0) + (i + 1 < lines.length ? 0.1 : 0),
  );
}

/** Use the same price, punctuation and turn costs for Pilot-authored freeform beats. */
export function estimateDramaSpeechSeconds(lines: readonly string[]): number {
  return speechWindows(lines).reduce((sum, seconds) => sum + seconds, 0);
}

/**
 * Estimates a natural clip duration (4–10s) from spoken dialogue density without imposing
 * any rigid validation or rejection on user scripts.
 */
export function estimateNaturalShotDurationSec(
  input: {
    readonly lines?: readonly WorkflowAppPlanLine[];
    readonly dialogue?: string;
    readonly requestedDurationSec?: number;
  },
  lang: DramaScriptLanguage,
  timingVersion: 1 | 2 = 2,
): number {
  return estimateNaturalShotDurationSecCore(
    input,
    lang,
    timingVersion === 2 ? estimateDramaSpeechSeconds : undefined,
  );
}

export function isDramaDurationLocked(
  input: WorkflowAppRunInput, plan: WorkflowAppDramaPlan | undefined, shot: WorkflowAppShotState,
) {
  return Boolean(input.targetDurationSec !== undefined || plan?.sourceTimeline || plan?.templateId || shot.promptEdited);
}

// A saved clip may have been shortened by its previous model. Use the same
// language, speech timing version and duration grid for quoting and dispatch.
export function dramaShotTiming(
  run: WorkflowAppRunRecord, plan: WorkflowAppDramaPlan | undefined, model: Model | undefined, hasInputs: boolean,
) {
  const lang = detectDramaScriptLanguage(run.input.script?.trim() || plan?.continuityNote || run.input.title || run.title);
  return (shot: WorkflowAppShotState) => {
    const fixedTiming = isDramaDurationLocked(run.input, plan, shot);
    const targetSec = fixedTiming ? shot.durationSec : estimateNaturalShotDurationSec(
      { lines: shot.lines, dialogue: shot.dialogue, requestedDurationSec: shot.durationSec },
      lang,
      plan?.timingVersion ?? 1,
    );
    const snapped = snapVideoDurationToModel(targetSec, model, hasInputs);
    if (!snapped || (fixedTiming && snapped.effectiveSec !== targetSec)) return { fixedTiming, targetSec };
    const paramDuration = snapped.paramDuration ??
      (plan?.templateId || shot.promptEdited || run.input.targetDurationSec ? targetSec : undefined);
    return { fixedTiming, targetSec, duration: { effectiveSec: snapped.effectiveSec, paramDuration } };
  };
}
