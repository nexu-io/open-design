import { dramaCastMembers, dramaLineBreak, splitDialogueRow, unwrapDialogueRow } from '../../shared/drama-ad-cues.ts';
import lexicon from '../../shared/drama-ad-lexicon.json' with { type: 'json' };
import type { DramaScriptPlan } from '../../shared/drama-ad-timeline.ts';
import type { DramaVoiceReading, WorkflowAppDramaPlan } from '../../shared/workflow-apps.ts';

type Readings = WorkflowAppDramaPlan['voiceReadings'];
type Line = DramaScriptPlan['shots'][number]['lines'][number];

function slotId(shot: number, line: number) {
  return String(shot + 1) + '.' + String(line + 1);
}

/** Send the source and timing to the director. Local pacing keys are never casting suggestions. */
export function directorSlots(timeline: DramaScriptPlan) {
  return timeline.shots.map((shot, i) => ({
    index: i + 1, durationSec: shot.durationSec,
    lines: shot.lines.map(({ text, startSec }, j) => ({ id: slotId(i, j), text, startSec })),
  }));
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function label(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 80 &&
    !/[\p{Cc}\p{Zl}\p{Zp}：:"“”]/u.test(value);
}

export function directorCast(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter(label).map(name => name.trim()))] : [];
}

// Accept older ordered responses only when the entire array has no IDs.
// In an identified response a missing or duplicated ID can never shift another voice.
function indexVoices(raw: unknown, shot: number, count: number) {
  const slots = new Map<string, Record<string, unknown> | undefined>();
  if (!Array.isArray(raw)) return slots;
  const voices = raw.map(object);
  const positional = voices.length === count && voices.every(v => v && !('id' in v));
  voices.forEach((voice, j) => {
    const id = positional ? slotId(shot, j) : voice?.id;
    if (typeof id === 'string') slots.set(id, slots.has(id) ? undefined : voice);
  });
  return slots;
}

function fallbackVoice(line: Line, cast: Set<string>, chinese: boolean): DramaVoiceReading {
  const language = chinese ? lexicon.zh : lexicon.en;
  const members = dramaCastMembers(line.speaker);
  if (!line.speaker.startsWith('#') && members.length !== 1 && !line.offscreen) {
    const named = members.length > 1 && members.every(name => cast.has(name));
    return { speaker: named ? line.speaker : language.chorus, delivery: 'group' };
  }
  // A missing reading cannot turn a timing hint (possibly a whole action)
  // into a new actor. Only reuse identities independently in the director's cast.
  const name = cast.has(line.speaker) ? line.speaker : undefined;
  if (line.offscreen) return { speaker: name ?? language.narrator, delivery: 'off' };
  return { speaker: name ?? language.dialogue, delivery: 'on' };
}

/** Bind semantic decisions to immutable speech slots and keep them for approval and resume. */
export function directorReadings(
  script: string, timeline: DramaScriptPlan, shots: unknown[], names: readonly string[], chinese: boolean,
): Readings {
  if (!timeline.shots.some(shot => shot.lines.length)) return;
  const cast = new Set(names);
  const rows = new Set(script.split(dramaLineBreak).map(row => unwrapDialogueRow(row.trim())));
  const result = timeline.shots.map(({ lines }, i) => {
    const voices = indexVoices(object(shots[i])?.voices, i, lines.length);
    return lines.map((line, j): DramaVoiceReading => {
      const voice = voices.get(slotId(i, j));
      const fallback = fallbackVoice(line, cast, chinese);
      if (!voice) return fallback;
      if ('direction' in voice) {
        // A direction must account for the entire unique source row. Protect
        // attributed speech, offscreen lines, collective speech and fragments.
        if ('speaker' in voice || typeof voice.direction !== 'string' || line.offscreen ||
            cast.has(line.speaker) || dramaCastMembers(line.speaker).length !== 1) return fallback;
        const row = unwrapDialogueRow(voice.direction.trim());
        const source = splitDialogueRow(row);
        if (!source || names.some(name => source.cue.includes(name))) return fallback;
        const { text } = source;
        return rows.has(row) && text && text === line.text && script.indexOf(text) === script.lastIndexOf(text)
          ? { direction: text } : fallback;
      }
      const { speaker, delivery } = voice;
      if (!label(speaker)) return fallback;
      const name = speaker.trim();
      if (line.offscreen && delivery !== 'off') return fallback;
      if (delivery === 'off' || delivery === 'group' || (delivery === 'on' && cast.has(name))) {
        return { speaker: name, delivery };
      }
      return fallback;
    });
  });
  if (result.some(lines => lines.some(v => 'speaker' in v))) return result;
  // Never erase a script's entire soundtrack on a metadata-only classification.
  return timeline.shots.map(shot => shot.lines.map(line => fallbackVoice(line, cast, chinese)));
}

/** Reapply the stored reading to the original slots at generation and on resume. */
export function withDirectorVoices(timeline: DramaScriptPlan, readings: Readings): DramaScriptPlan {
  if (!readings) return timeline;
  const shots = timeline.shots.map((shot, i) => {
    const voices = readings[i];
    if (!voices || voices.length !== shot.lines.length) return shot;
    const lines = shot.lines.flatMap((line, j) => {
      const v = voices[j];
      if ('direction' in v) return v.direction === line.text ? [] : [line];
      return [{ speaker: v.speaker, text: line.text, startSec: line.startSec,
        ...(v.delivery === 'off' && { offscreen: true as const }) }];
    });
    return { ...shot, lines };
  });
  return { ...timeline, shots };
}
