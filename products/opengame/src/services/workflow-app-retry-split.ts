import { splitDramaDialogue, validDramaRetryCut } from '../../shared/drama-ad-timeline.ts';
import type { WorkflowAppShotState } from '../../shared/workflow-apps.ts';
import { CloudError } from '../contracts/errors.ts';
import { detectDramaScriptLanguage, dialogueFromBeatLines, loadDramaAdDirectorSkill } from './workflow-app-drama-director.ts';

// The director normally gives local ranges like "[0–2s]" or "2.5秒至6秒".
// Require a time unit or a range label so that a price, weight or ratio stays intact.
const CUE = /(?<![\d.])(?:[【[(（]\s*)?(\d+(?:\.\d+)?)\s*(?:秒|s(?:ec(?:onds?)?)?)?\s*(?:[-–—~～至到]|\bto\b)\s*(\d+(?:\.\d+)?)\s*(?:秒|s(?:ec(?:onds?)?)?\b|(?=\s*[:：\]】)）]))\s*[\]】)）]?\s*[:：]?\s*/giu;
const CONTINUITY = /^(?:全程|始终|保持|道具[:：]|(?:商品|产品|包装)(?:外观)?[:：]|throughout\b|keep\b|(?:product|props?|continuity)\s*:)/iu;

// For an untimed sequence or a direction spanning the cut, use whole actions
// wherever possible. A single static framing or prop description can span both.
function splitActions(text: string, fraction: number): [string, string] {
  const clauses = text.split(/(?<=[。！？；;\n])|(?<=[.!?])\s+|(?=随后|然后|接着|最后|\b(?:then|finally|next)\b)/iu)
    .map(s => s.trim()).filter(Boolean);
  const actions = clauses.filter(c => !CONTINUITY.test(c));
  if (actions.length < 2) return [text, text];
  const cut = Math.max(1, Math.min(actions.length - 1, Math.round(actions.length * fraction)));
  let index = 0;
  const front: string[] = [];
  const back: string[] = [];
  for (const clause of clauses) {
    if (CONTINUITY.test(clause)) {
      front.push(clause);
      back.push(clause);
    } else {
      (index++ < cut ? front : back).push(clause);
    }
  }
  return [front.join(' '), back.join(' ')];
}

function splitDirections(text: string, total: number, cut: number, unit: string): [string, string] {
  const markers = [...text.matchAll(CUE)];
  if (!markers.length) return splitActions(text.trim(), cut / total);
  const prefix = text.slice(0, markers[0].index).trim();
  const parts: [string[], string[]] = [[prefix], [prefix]];
  const time = (sec: number) => Number(sec.toFixed(3));
  for (const [i, marker] of markers.entries()) {
    const start = Number(marker[1]);
    const end = Math.min(total, Number(marker[2]));
    const body = text.slice(marker.index + marker[0].length, markers[i + 1]?.index).trim();
    if (!body || end <= start) continue;
    const actions = start < cut && end > cut ? splitActions(body, (cut - start) / (end - start)) : [body, body];
    for (const part of [0, 1] as const) {
      const offset = part ? cut : 0;
      const from = Math.max(start, offset) - offset;
      const to = Math.min(end, part ? total : cut) - offset;
      if (to > from) parts[part].push(time(from) + '–' + time(to) + unit + ' ' + actions[part]);
    }
  }
  return [parts[0].join(' ').trim(), parts[1].join(' ').trim()];
}

/** Expand only reset clips. Stable slots, not the new display indices, identify paid jobs. */
export function expandRetryShots(
  shots: readonly WorkflowAppShotState[],
  splits: readonly { index: number; firstSec: number }[],
): WorkflowAppShotState[] {
  const cuts = new Map(splits.map(split => [split.index, split.firstSec]));
  const slots = new Set(shots.map(s => s.slot));
  const indices = new Set(shots.map(s => s.index));
  if (shots.length + splits.length > 12 || slots.size !== shots.length || indices.size !== shots.length ||
      cuts.size !== splits.length || splits.some(s => !Number.isInteger(s.index) || s.index < 1 || !indices.has(s.index))) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid retry clip list. Check clip numbers and the 12-clip limit.', { status: 400 });
  }

  const result: WorkflowAppShotState[] = [];
  let sourceIndex = 0;
  for (const shot of shots) {
    if (shot.retryPart?.part !== 2) sourceIndex++;
    if (!cuts.has(shot.index)) {
      result.push({ ...shot, index: result.length + 1 });
      continue;
    }
    const firstSec = cuts.get(shot.index)!;
    const durations = [firstSec, shot.durationSec - firstSec];
    if (!validDramaRetryCut(firstSec, shot.durationSec)) {
      throw new CloudError('INVALID_ARGUMENT', 'Invalid retry clip durations.', { status: 400 });
    }
    if (shot.retryPart || shot.status !== 'pending' || shot.stage === 'recovery_only' || shot.mediaJobId ||
        shot.assetId || shot.versionId || shot.url || slots.has(shot.slot + '_a') || slots.has(shot.slot + '_b')) {
      throw new CloudError('VERSION_CONFLICT', 'Only a reset, unsplit clip can be divided.', { status: 409 });
    }
    if (!shot.lines?.length && shot.dialogue.trim()) {
      throw new CloudError('VERSION_CONFLICT', 'Cannot split a clip with untimed dialogue.', { status: 409 });
    }
    const dialogue = splitDramaDialogue(shot.lines ?? [], shot.durationSec, firstSec);
    const zh = detectDramaScriptLanguage([shot.camera, shot.visualPrompt, shot.dialogue].join(' ')) === 'zh';
    const meta = loadDramaAdDirectorSkill().meta[zh ? 'zh' : 'en'];
    const cameras = splitDirections(shot.camera ?? '', shot.durationSec, firstSec, meta.secondUnit);
    const visuals = splitDirections(shot.visualPrompt, shot.durationSec, firstSec, meta.secondUnit);
    for (const i of [0, 1] as const) {
      result.push({
        ...shot,
        index: result.length + 1,
        slot: shot.slot + (i ? '_b' : '_a'),
        label: shot.label + (i ? 'B' : 'A'),
        retryPart: { sourceIndex, part: i ? 2 : 1, firstSec },
        durationSec: durations[i],
        camera: cameras[i] || undefined,
        visualPrompt: [meta.retryParts[i], visuals[i]].filter(Boolean).join(' '),
        lines: dialogue[i],
        dialogue: dialogueFromBeatLines(dialogue[i]),
        versions: [],
      });
    }
  }
  return result;
}
