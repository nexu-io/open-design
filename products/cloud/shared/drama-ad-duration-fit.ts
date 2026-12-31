import { pauseSeconds, speechUnits, type SpeechUnit } from './drama-ad-speech.ts';
import type { DramaScriptPlan } from './drama-ad-timeline.ts';

type Shot = DramaScriptPlan['shots'][number];
type Line = Shot['lines'][number];
type Cut = { end: number; duration: number };
type Path = { cost: number; cuts: Cut[] };
export const MAX_DRAMA_CLIPS = 12;
export const MAX_DRAMA_SPEED = 1.15;

// Rejoin continuations across the old cuts before tokenizing. A previous
// syllable-based cut may have landed inside a price or a compound word.
function dialogue(plan: DramaScriptPlan): Line[] {
  const lines: Line[] = [];
  let fragments = plan.shots.reduce((count, shot) => count + shot.lines.length, 0) - plan.turns;
  for (const shot of plan.shots) {
    for (const [i, line] of shot.lines.entries()) {
      const prev = lines.at(-1);
      if (!i && fragments > 0 && prev?.speaker === line.speaker && prev.offscreen === line.offscreen) {
        prev.text += line.text;
        fragments--;
      } else {
        lines.push({ ...line });
      }
    }
  }
  return lines;
}

// Speech units already preserve quantities and individual words. Protect
// multi-token names as well, using the same literal boundaries on both hosts.
function protectNames(units: SpeechUnit[], text: string, names: Set<string>): SpeechUnit[] {
  const protectedOffsets = new Set<number>();
  for (const name of names) {
    if (name.length < 2) continue;
    for (let i = text.indexOf(name); i >= 0; i = text.indexOf(name, i + 1)) {
      for (let j = 1; j < name.length; j++) protectedOffsets.add(i + j);
    }
  }
  const result: SpeechUnit[] = [];
  let offset = 0;
  for (const unit of units) {
    const previous = result.at(-1);
    if (previous && (protectedOffsets.has(offset) || /(?:[\p{L}\p{N}][-‐‑]|[$€£¥￥]\s*)$/u.test(previous.text))) {
      previous.text += unit.text;
      previous.adSeconds += unit.adSeconds;
    } else {
      result.push(unit);
    }
    offset += unit.text.length;
  }
  return result;
}

function findCuts(units: SpeechUnit[], durations: number[], totals: Set<number>[], total: number, count: number): Cut[] | undefined {
  const cumulative = [0];
  const turnStart: number[] = [];
  const turnEnd: number[] = [];
  for (const unit of units) {
    turnStart[unit.turn] ??= cumulative.at(-1)!;
    turnEnd[unit.turn] = cumulative.at(-1)! + unit.adSeconds;
    cumulative.push(turnEnd[unit.turn]);
  }
  const speed = cumulative.at(-1)! / total;
  if (speed > MAX_DRAMA_SPEED) return undefined;
  const penalties = units.map((unit, i) => {
    if (unit.turn !== units[i + 1]?.turn) return 0;
    // Keep a short interjection with its own sentence where possible.
    const fragment = Math.min(cumulative[i + 1] - turnStart[unit.turn], turnEnd[unit.turn] - cumulative[i + 1]);
    return fragment < 0.9 ? 5 : pauseSeconds(unit.text) ? 0.6 : 8;
  });
  const cache = new Map<number, Path | null>();
  const visit = (start: number, seconds: number, left: number): Path | null => {
    if (!left) return start === units.length && !seconds ? { cost: 0, cuts: [] } : null;
    if (units.length - start < left) return null;
    const key = (start * (total + 1) + seconds) * (count + 1) + left;
    if (cache.has(key)) return cache.get(key)!;
    let best: Path | null = null;
    for (const duration of durations) {
      const rest = seconds - duration;
      if (!totals[left - 1].has(rest)) continue;
      for (let end = left === 1 ? units.length : start + 1; end <= units.length - left + 1; end++) {
        const spoken = cumulative[end] - cumulative[start];
        const unspoken = cumulative.at(-1)! - cumulative[end];
        if (spoken > duration * MAX_DRAMA_SPEED || spoken > speed * duration * 1.6) break;
        if (spoken < speed * duration * 0.4 || unspoken > rest * MAX_DRAMA_SPEED) continue;
        const cost = (spoken / speed - duration) ** 2 + 6 * Math.max(0, spoken - duration) ** 2 + penalties[end - 1];
        if (best && best.cost <= cost) continue;
        const next = visit(end, rest, left - 1);
        if (next && (!best || best.cost > cost + next.cost)) {
          best = { cost: cost + next.cost, cuts: [{ end, duration }, ...next.cuts] };
        }
      }
    }
    cache.set(key, best);
    return best;
  };
  return visit(0, total, count)?.cuts;
}

function retime(units: SpeechUnit[], cuts: Cut[], source: Line[]): Shot[] | undefined {
  let start = 0;
  const restored = source.map(() => '');
  const shots = cuts.map(({ end, duration }) => {
    const parts = units.slice(start, end);
    start = end;
    const seconds = parts.reduce((sum, unit) => sum + unit.adSeconds, 0);
    let elapsed = 0;
    const lines: Line[] = [];
    for (const [i, unit] of parts.entries()) {
      if (unit.turn !== parts[i - 1]?.turn) {
        const startSec = Number((0.08 + (duration - 0.16) * elapsed / seconds).toFixed(2));
        lines.push({ ...source[unit.turn], text: '', startSec });
      }
      lines.at(-1)!.text += unit.text;
      restored[unit.turn] += unit.text;
      elapsed += unit.adSeconds;
    }
    return { durationSec: duration, lines };
  });
  return source.every((line, i) => line.text === restored[i]) ? shots : undefined;
}

/** An explicit runtime supersedes the script's time hints. Partition the original
 * turns directly, without joining same-speaker turns across old section cuts.
 * Sparse scripts can leave a beat silent rather than forcing a mid-word cut. */
export function fitRequestedDialogue(
  original: SpeechUnit[], roles: readonly string[], durations: readonly number[],
): Shot[] | undefined {
  const total = durations.reduce((sum, sec) => sum + sec, 0);
  const speech = original.reduce((sum, unit) => sum + unit.adSeconds, 0);
  if (speech > total * MAX_DRAMA_SPEED) return;
  const source: Line[] = [];
  const turns: SpeechUnit[][] = [];
  for (const unit of original) {
    const { turn, speaker, offscreen } = unit;
    source[turn] ??= { speaker, text: '', startSec: 0, ...(offscreen && { offscreen }) };
    source[turn].text += unit.text;
    (turns[turn] ??= []).push(unit);
  }
  const names = new Set([...roles, ...source.map(line => line.speaker)]);
  const units = turns.flatMap((words, i) => protectNames(words, source[i].text, names));
  const spoken = [0];
  for (const unit of units) spoken.push(spoken.at(-1)! + unit.adSeconds);
  let paths = new Map<number, Path>([[0, { cost: 0, cuts: [] }]]);
  let through = 0;
  for (const duration of durations) {
    through += duration;
    const next = new Map<number, Path>();
    for (const [start, path] of paths) {
      let elapsed = 0;
      for (let end = start; end <= units.length; end++) {
        if (end > start) elapsed += units[end - 1].adSeconds;
        if (elapsed > duration * MAX_DRAMA_SPEED) break;
        // Spread reaction shots around the dialogue instead of leaving the
        // opening silent when several cuts have the same cost.
        const split = end === start ? (start === 0 ? 5 : 1) : units[end - 1].turn !== units[end]?.turn ? 0
          : pauseSeconds(units[end - 1].text) ? 0.5 : 8;
        const cost = path.cost + (elapsed - speech * duration / total) ** 2 + split +
          0.2 * (spoken[end] - speech * through / total) ** 2 + 6 * Math.max(0, elapsed - duration) ** 2;
        if (cost >= (next.get(end)?.cost ?? Infinity)) continue;
        next.set(end, { cost, cuts: [...path.cuts, { end, duration }] });
      }
    }
    paths = next;
  }
  const path = paths.get(units.length);
  if (path) return retime(units, path.cuts, source);
}

/** Reflow untimed dialogue before quoting. Keep the nearest runtime, then
 * minimize paid clips and optimize turn boundaries at the original pace. */
export function fitDramaTimeline(plan: DramaScriptPlan, durations: readonly number[]): DramaScriptPlan | undefined {
  if (!plan.shots.length || plan.shots.length > MAX_DRAMA_CLIPS) return undefined;
  if (plan.shots.every(shot => durations.includes(shot.durationSec))) return plan;
  if (plan.timingMode !== 'smart' || plan.canUseOriginal || plan.requestedSec !== undefined || plan.requestedSections ||
      plan.warnings.length || plan.shots.some(s => !s.lines.length || s.sectionIndex !== undefined)) return undefined;
  const choices = [...new Set(durations.filter(d => Number.isInteger(d) && d >= 4 && d <= 10))].sort((a, b) => a - b);
  if (!choices.length) return undefined;
  const source = dialogue(plan);
  const target = plan.shots.reduce((sum, shot) => sum + shot.durationSec, 0);
  const capacity = Math.min(target + 2, MAX_DRAMA_CLIPS * choices.at(-1)!) * MAX_DRAMA_SPEED;
  // Each word costs at least one syllable at the shared ad speaking rate.
  if (source.length > capacity * 5.6) return undefined;
  const names = new Set([...plan.roles, ...source.map(line => line.speaker)]);
  const units: SpeechUnit[] = [];
  let spoken = 0;
  for (const [turn, line] of source.entries()) {
    const words = speechUnits(turn, line.speaker, line.text, true);
    if (!words.length) return undefined;
    for (const word of words) spoken += word.adSeconds;
    if (spoken > capacity) return undefined;
    const previous = units.at(-1);
    if (previous && previous.speaker !== line.speaker) previous.adSeconds += 0.1;
    units.push(...protectNames(words, line.text, names));
  }
  // A sparse duration grid can leave holes even between the min and max.
  const totals = [new Set([0])];
  for (let count = 1; count <= MAX_DRAMA_CLIPS && count <= units.length; count++) {
    const sums = new Set<number>();
    for (const prev of totals[count - 1]) for (const duration of choices) sums.add(prev + duration);
    totals.push(sums);
  }
  for (const total of [target, target + 1, target - 1, target + 2, target - 2]) {
    for (let count = 1; count < totals.length; count++) {
      if (!totals[count].has(total)) continue;
      const cuts = findCuts(units, choices, totals, total, count);
      if (!cuts) continue;
      const shots = retime(units, cuts, source);
      if (shots) return { ...plan, shots };
    }
  }
  return undefined;
}
