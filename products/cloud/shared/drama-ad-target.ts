import { MAX_DRAMA_CLIPS } from './drama-ad-duration-fit.ts';
import { dramaDurations, snapVideoDurationToModel } from './drama-ad-video-options.ts';
import type { Model } from './gateway.ts';

// The storyboard/renderer contract allows up to 12 clips of 4–10 seconds.
// Model-specific limits come exclusively from the current reference-video catalog.
const MAX_CLIP_SEC = 10;
export const MIN_DRAMA_TARGET_SEC = 4;
export const MAX_DRAMA_TARGET_SEC = MAX_DRAMA_CLIPS * MAX_CLIP_SEC;

export type DramaDurationIssue = 'range' | 'unsupported' | 'dense' | { suggestedSec: number };
type Target = { durations: number[]; issue?: DramaDurationIssue };

export function validDramaTarget(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) &&
    value >= MIN_DRAMA_TARGET_SEC && value <= MAX_DRAMA_TARGET_SEC;
}

/** Quote exact totals, minimizing paid clips first and clip-length variance second.
 * A nearby attainable total is a suggestion, never authorization to buy it. */
export function dramaDurationTarget(seconds: number, model?: Model): Target {
  if (!validDramaTarget(seconds)) return { durations: [], issue: 'range' };
  if (model && !dramaDurations(model)) return { durations: [], issue: 'unsupported' };
  const choices: number[] = [];
  for (let sec = MIN_DRAMA_TARGET_SEC; sec <= MAX_CLIP_SEC; sec++) {
    if (!model || snapVideoDurationToModel(sec, model, true)?.effectiveSec === sec) choices.push(sec);
  }
  if (!choices.length) return { durations: [], issue: 'unsupported' };
  let layer = new Map([[0, { durations: [] as number[], cost: 0 }]]);
  let suggestedSec = choices[0];
  for (let i = 1; i <= MAX_DRAMA_CLIPS; i++) {
    const next: typeof layer = new Map();
    for (const [sum, path] of layer) {
      for (const duration of choices) {
        const total = sum + duration;
        const cost = path.cost + duration ** 2;
        if (cost >= (next.get(total)?.cost ?? Infinity)) continue;
        next.set(total, { durations: [...path.durations, duration], cost });
        if (Math.abs(total - seconds) < Math.abs(suggestedSec - seconds)) suggestedSec = total;
      }
    }
    const exact = next.get(seconds);
    if (exact) return { durations: exact.durations };
    layer = next;
  }
  return { durations: [], issue: { suggestedSec } };
}
