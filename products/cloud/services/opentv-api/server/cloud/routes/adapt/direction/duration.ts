import { z } from 'zod';
import { MAX_EPISODE_SEC } from '../../../../../../../packages/opentv-shared/adapt-timing.ts';

export const durationTarget = z.int().positive().max(MAX_EPISODE_SEC);
export const durationMismatch = 'ADAPT_TARGET_DURATION_MISMATCH';
export const durationUnsupported = 'ADAPT_TARGET_DURATION_UNSUPPORTED';

// Get a feasible shot budget before paying for a script. Prefer roughly ten
// seconds per take, then the most even distribution for that take count.
// The writer may choose any other exact combination supported by the model.
export function durationPlan(times: number[], target: number, count?: number) {
  const allowed = times.filter(n => Number.isInteger(n) && n > 0 && n <= target);
  if (!allowed.length || (count && count > target)) return;
  const preferred = count ?? Math.max(1, Math.round(target / 10));
  type Plan = { seconds: number[]; cost: number };
  let prior = new Map<number, Plan>([[0, { seconds: [], cost: 0 }]]);
  let best: number[] | undefined;
  for (let n = 1; n <= (count ?? target) && prior.size; n++) {
    const next = new Map<number, Plan>();
    for (const [total, plan] of prior) {
      for (const seconds of allowed) {
        const sum = total + seconds;
        const cost = plan.cost + seconds ** 2;
        if (sum > target || (next.get(sum)?.cost ?? Infinity) <= cost) continue;
        next.set(sum, { seconds: [...plan.seconds, seconds], cost });
      }
    }
    const exact = next.get(target);
    if (exact && (!count || count === n) && (!best || Math.abs(n - preferred) < Math.abs(best.length - preferred))) {
      best = exact.seconds;
      if (n >= preferred) break;
    }
    prior = next;
  }
  return best;
}

type Timed = {
  durationSec?: number;
  joinedDurations?: number[];
  lines?: { startSec: number; endSec: number }[];
};

// Do not round, pad, truncate or accelerate a model result to hit the target.
export function fitsDuration(shots: Timed[] | undefined, target?: number, allowed?: number[]) {
  if (target === undefined) return true;
  if (!shots?.length) return false;
  let total = 0;
  for (const { durationSec, joinedDurations, lines } of shots) {
    if (!durationSec || !Number.isInteger(durationSec) || durationSec < 1 || (allowed && !allowed.includes(durationSec))) return false;
    if (joinedDurations && joinedDurations.reduce((sum, sec) => sum + sec, 0) !== durationSec) return false;
    if (lines?.some(l => l.startSec < 0 || l.endSec <= l.startSec || l.endSec > durationSec)) return false;
    total += durationSec;
  }
  return total === target;
}
