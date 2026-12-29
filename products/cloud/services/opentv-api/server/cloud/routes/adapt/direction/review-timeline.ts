import type { AdaptedShotSpec } from '../../../../../../../packages/opentv-shared/remake-types.ts';
import type { SceneLine } from '../../../../../../../packages/opentv-shared/scene-dialogue.ts';

interface Action {
  start: number;
  end: number;
  text: string;
}

// Only infer intervals from explicit, ordered ranges. A point cue, prose or an
// ambiguous clock still reaches the reviewer in the original motion prompt.
function localIntervals(text: string, duration: number, hasSetup = false) {
  const marks = [...text.matchAll(/(?:^|(?<=[。！？；;\n]))\s*(?:第\s*)?(\d+(?:\.\d+)?)\s*(?:秒|s)?\s*[-–—~～到至]\s*(\d+(?:\.\d+)?)\s*(?:秒|s)\s*[：:，,]/gu)];
  if (!marks.length || (!hasSetup && marks[0].index !== 0)) return;
  const ranges: Action[] = [];
  for (const [i, mark] of marks.entries()) {
    const start = Number(mark[1]);
    const end = Number(mark[2]);
    const part = text.slice(mark.index, marks[i + 1]?.index);
    if (start < (ranges.at(-1)?.end ?? 0) || start >= end || end > duration ||
        !part.slice(mark[0].length).trim()) return;
    ranges.push({ start, end, text: part.trim() });
  }
  return ranges;
}

// groupSceneTakes resets the action clock at each sub-shot but offsets
// dialogue to the whole take. Only translate this known format.
function intervals(text: string, duration: number) {
  const groups = [...text.matchAll(/^全段第(\d+)–(\d+)秒（以下动作从本小节0秒算起）：/gmu)];
  if (!groups.length) return localIntervals(text, duration);
  if (groups[0].index !== 0) return;
  const ranges: Action[] = [];
  let offset = 0;
  for (const [i, header] of groups.entries()) {
    const end = Number(header[2]);
    if (Number(header[1]) !== offset || end <= offset || end > duration) return;
    const body = text.slice(header.index + header[0].length, groups[i + 1]?.index);
    const local = localIntervals(body, end - offset, i > 0);
    if (!local) return;
    for (const a of local) {
      ranges.push({ start: offset + a.start, end: offset + a.end, text: header[0] + a.text });
    }
    offset = end;
  }
  if (offset === duration) return ranges;
}

function overlap(ranges: Action[], line: Pick<SceneLine, 'startSec' | 'endSec'>) {
  const actions = ranges.filter(a => a.end > line.startSec && line.endSec > a.start);
  // The same utterance can cross a cut. Do not imply full coverage when the
  // written action stops and resumes in the middle of the line.
  let cursor = line.startSec;
  for (const a of actions) {
    if (a.start > cursor) return;
    cursor = a.end;
  }
  if (cursor >= line.endSec) return actions.map(a => a.text);
}

// Pair only in the review payload. Keep lines authoritative for production,
// avoid a second copy of the spoken text and bound repeated long action cues.
export function reviewLines(shot: AdaptedShotSpec, budget: { remaining: number }) {
  const { lines, durationSec, motionPrompt } = shot;
  if (!lines?.length || budget.remaining <= 0) return lines;
  const ranges = intervals(motionPrompt, durationSec);
  if (!ranges) return lines;
  const paired = [];
  let cost = 0;
  for (const line of lines) {
    const actions = overlap(ranges, line);
    if (!actions) return lines;
    cost += JSON.stringify({ concurrentAction: actions }).length;
    if (cost > budget.remaining) return lines;
    paired.push({ ...line, concurrentAction: actions });
  }
  budget.remaining -= cost;
  return paired;
}

// If a timed plan had an actionable window, never let a complete-field
// replacement silently erase it. Free-form legacy prompts remain editable.
export function keepsActionTiming(shot: AdaptedShotSpec, replacement: string) {
  if (!shot.lines) return true;
  const before = intervals(shot.motionPrompt, shot.durationSec);
  if (!before) return true;
  const after = intervals(replacement, shot.durationSec);
  if (!after) return false;
  // Preserve the silent reaction or consequence after the last line, too.
  // Cuts may move inside an interval, provided the action still covers it.
  return before.every(({ start, end }) => overlap(after, { startSec: start, endSec: end }));
}
