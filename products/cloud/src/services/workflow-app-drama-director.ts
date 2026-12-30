import { readFileSync } from 'node:fs';
import {
  compileDramaAdVideoPromptWithSkill,
  detectDramaScriptLanguage,
  dialogueFromBeatLines,
  estimateNaturalShotDurationSec as estimateNaturalShotDurationSecCore,
  expandChineseSpokenNumbersWithSkill,
  fitBeatLinesToDuration,
  normalizeBeatLines as normalizeBeatLinesCore,
  parseDramaDirectorSkillMarkdown,
  type DramaDirectorSkillBundle,
  type DramaScriptLanguage,
  type DramaSoftRoleHint,
  type WorkflowAppDramaPlan,
  type WorkflowAppPlanLine,
  type WorkflowAppRunState,
  type WorkflowAppShotState,
} from '../../packages/workflow-apps-contracts/src/index.ts';
import { MAX_GENERATION_PROMPT_LENGTH } from '../../shared/asset-limits.ts';
import { dramaLineBreak, isDramaDirection, splitDialogueRow } from '../../shared/drama-ad-cues.ts';
import { fitDramaTimeline, MAX_DRAMA_SPEED } from '../../shared/drama-ad-duration-fit.ts';
import legacyCommerce from '../../shared/drama-ad-example.json' with { type: 'json' };
import { speechUnits } from '../../shared/drama-ad-speech.ts';
import { commerceSampleScript, commerceSchedule, templateTimeline } from '../../shared/drama-ad-template.ts';
import {
  dramaSpeakerName,
  isDramaTimingHeader,
  isDramaVoiceOnly,
  planDramaScript,
  splitDramaDialogue,
  validDramaRetryCut,
  type DramaScriptPlan,
  type DramaTimelineMode,
} from '../../shared/drama-ad-timeline.ts';
import { maxDramaClipSeconds, supportsDramaReference } from '../../shared/drama-ad-video-options.ts';
import type { Model } from '../../shared/gateway.ts';
import { generationOptions, usesInputImageRatio } from '../../shared/generation-options.ts';
import { extractDramaScriptSpeakers } from '../../shared/workflow-apps.ts';
import { withDirectorVoices } from './workflow-app-drama-casting.ts';
import { replayCommerceTimeline } from './workflow-app-drama-legacy-timeline.ts';

export { directorScene } from '../../packages/workflow-apps-contracts/src/index.ts';
export { snapVideoDurationToModel } from '../../shared/drama-ad-video-options.ts';
export {
  detectDramaScriptLanguage,
  dialogueFromBeatLines,
  fitBeatLinesToDuration,
  type DramaDirectorSkillBundle,
  type DramaScriptLanguage,
  type DramaSoftRoleHint,
};

function speechWindows(lines: readonly string[]) {
  return lines.map((text, i) =>
    speechUnits(i, '', text, true).reduce((total, unit) => total + unit.adSeconds, 0) + (i + 1 < lines.length ? 0.1 : 0),
  );
}

/** Use the same price, punctuation and turn costs for Pilot-authored freeform beats. */
export function estimateDramaSpeechSeconds(lines: readonly string[]): number {
  return speechWindows(lines).reduce((sum, seconds) => sum + seconds, 0);
}

/** Only for free-form Pilot cues inside a user-selected slot. Never move a script-owned cue. */
export function fitDirectorSpeech(lines: readonly WorkflowAppPlanLine[], duration: number): WorkflowAppPlanLine[] {
  const windows = speechWindows(lines.map((line) => line.text));
  const total = windows.reduce((sum, seconds) => sum + seconds, 0);
  if (total > duration * MAX_DRAMA_SPEED) {
    throw new Error('The dialogue cannot fit the target duration. Increase it or shorten the script.');
  }
  if (lines.every((line, i) => windows[i] <= ((lines[i + 1]?.startSec ?? duration) - line.startSec) * MAX_DRAMA_SPEED)) {
    return [...lines];
  }
  // Reserve the remaining speech before honoring each proposed pause. Keep valid leading cues and silence.
  const speed = Math.max(1, total / duration);
  let remaining = total;
  let earliest = 0;
  return lines.map((line, i) => {
    const start = Math.max(earliest, Math.min(line.startSec, duration - remaining / speed));
    remaining -= windows[i];
    earliest = start + windows[i] / speed;
    return { ...line, startSec: Number(start.toFixed(2)) };
  });
}

let cachedSkillBundle: DramaDirectorSkillBundle | null = null;

export function loadDramaAdDirectorSkill(): DramaDirectorSkillBundle {
  if (cachedSkillBundle) return cachedSkillBundle;
  const raw = readFileSync(
    new URL('../../packages/workflow-apps-contracts/src/drama-director.md', import.meta.url),
    'utf8',
  );
  cachedSkillBundle = parseDramaDirectorSkillMarkdown(raw);
  return cachedSkillBundle;
}

export function extractSoftRoleRoster(script: string): DramaSoftRoleHint[] {
  const roster = new Map<string, { voiceOnly: boolean }>();
  for (const rawLine of script.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || isDramaTimingHeader(line) || /^[(\uff08[].+[)\uff09\]]$/.test(line)) continue;
    const match = /^([^:\uff1a]{1,64})[:\uff1a]\s*(.+)$/.exec(line);
    if (!match) continue;
    const rawPrefix = match[1].trim();
    const speakers = extractDramaScriptSpeakers(rawPrefix);
    for (const speaker of speakers) {
      const isOffscreen = isDramaVoiceOnly(rawPrefix) || isDramaVoiceOnly(speaker);
      const existing = roster.get(speaker);
      if (!existing) {
        roster.set(speaker, { voiceOnly: isOffscreen });
      } else if (!isOffscreen) {
        existing.voiceOnly = false;
      }
    }
  }
  return [...roster.entries()].slice(0, 10).map(([name, info]) => ({ name, voiceOnly: info.voiceOnly }));
}

export function expandChineseSpokenNumbers(text: string): string {
  return expandChineseSpokenNumbersWithSkill(text, loadDramaAdDirectorSkill());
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

function buildFallbackLinesFromDialogue(
  dialogue: string,
  durationSec: number,
  names: readonly string[],
): WorkflowAppPlanLine[] {
  const trimmed = dialogue.trim();
  if (!trimmed) return [];
  const rawSegments = trimmed
    .split(dramaLineBreak)
    .map((s) => s.trim())
    .filter(Boolean);
  const count = Math.max(1, rawSegments.length);
  const span = Math.max(1, durationSec - 0.3);
  return rawSegments.map((seg, idx) => {
    const row = splitDialogueRow(seg);
    const speaker = row && names.includes(row.cue) ? row.cue : '';
    const text = row?.text ?? seg;
    const startSec = Number((0.1 + (span * idx) / count).toFixed(2));
    return { speaker, text, startSec, ...(row && isDramaVoiceOnly(row.cue) && { offscreen: true as const }) };
  });
}

/**
 * Normalizes optional `lines[]` from LLM JSON into sorted, bounded `WorkflowAppPlanLine[]`.
 */
export function normalizeBeatLines(
  rawLines: unknown,
  durationSec: number,
  fallbackDialogue: string,
  names: readonly string[] = [],
): WorkflowAppPlanLine[] {
  return normalizeBeatLinesCore(rawLines, durationSec, fallbackDialogue, (dialogue, dur) =>
    buildFallbackLinesFromDialogue(dialogue, dur, names),
  );
}

/**
 * Compiles a director-grade per-shot video prompt combining language-matched guide,
 * shared continuity note, camera choreography, product/scene staging rules, and timed speech.
 */
export function compileDramaAdVideoPrompt(input: {
  readonly plan: WorkflowAppDramaPlan;
  readonly shot: Pick<WorkflowAppShotState, 'camera' | 'dialogue' | 'visualPrompt' | 'durationSec' | 'lines' | 'promptEdited'> & {
    readonly index?: number;
  };
  readonly script?: string;
  readonly feedback?: string;
  readonly images?: Pick<WorkflowAppRunState, 'turnaround' | 'scene'>;
  readonly aspectRatio?: string;
  readonly hasProductReference?: boolean;
  readonly sceneReferenceIndex?: number;
}): string {
  return compileDramaAdVideoPromptWithSkill(
    {
      ...input,
      maxLength: MAX_GENERATION_PROMPT_LENGTH,
      isVoiceOnly: isDramaVoiceOnly,
      fallbackLineBuilder: buildFallbackLinesFromDialogue,
    },
    loadDramaAdDirectorSkill(),
  );
}

/**
 * Returns `true` when the selected video model exposes an explicit `generate_audio` toggle
 * (e.g., Seedance 2.5 / 2.6). Models with permanently locked-on audio (`magi-2`, `wan-2.7`)
 * omit the toggle field and generate native audio automatically.
 */
export function shouldSendGenerateAudioTrue(model: Model | undefined, hasInputs: boolean): boolean {
  if (!model) return false;
  const opts = generationOptions(model, hasInputs);
  return Boolean(opts?.fields.some((f) => f.key === 'generate_audio' && f.kind === 'boolean'));
}

export function resolveDramaAdVideoTarget(input: {
  readonly liveModels: readonly Model[];
  readonly preferredModelId: string;
  readonly fallbackModelIds?: readonly string[];
  readonly aspectRatio: string;
  readonly turnaroundAssetId?: string;
  readonly turnaroundVersionId?: string;
}): {
  readonly matchedVideoModel?: Model;
  readonly resolvedVideoModelId: string;
  readonly turnaroundRef: Array<{ assetId: string; versionId: string; role: 'reference' | 'first_frame' }>;
  readonly resolvedRatio?: string;
  readonly enableAudioToggle: boolean;
} {
  const videoCandidates = [input.preferredModelId, ...(input.fallbackModelIds ?? [])];
  const liveVideoModels = input.liveModels.filter((m) => m.modality === 'video');
  const matchedVideoModel =
    videoCandidates
      .map((candidate) => liveVideoModels.find((m) => m.modelId === candidate))
      .find((m): m is Model => Boolean(m)) ?? liveVideoModels[0];
  const resolvedVideoModelId = matchedVideoModel?.modelId ?? input.preferredModelId;
  const prefersReferenceRole =
    matchedVideoModel === undefined || supportsDramaReference(matchedVideoModel);
  const turnaroundRefRole = prefersReferenceRole ? ('reference' as const) : ('first_frame' as const);
  const turnaroundRef =
    input.turnaroundAssetId && input.turnaroundVersionId
      ? [{ assetId: input.turnaroundAssetId, versionId: input.turnaroundVersionId, role: turnaroundRefRole }]
      : [];
  const hasInputs = turnaroundRef.length > 0;
  const videoGenOpts = matchedVideoModel ? generationOptions(matchedVideoModel, hasInputs) : undefined;
  const ratioField = videoGenOpts?.fields.find((f) => f.key === 'ratio');
  const enableAudioToggle = shouldSendGenerateAudioTrue(matchedVideoModel, hasInputs);
  const omitVideoRatio =
    (hasInputs && turnaroundRefRole === 'first_frame') ||
    (matchedVideoModel ? usesInputImageRatio(matchedVideoModel, turnaroundRef, {}) : false);

  let resolvedRatio: string | undefined;
  if (!omitVideoRatio) {
    if (!matchedVideoModel || !ratioField) {
      resolvedRatio = input.aspectRatio;
    } else {
      const choices = (ratioField.choices ?? []).map((c) => String(c.value));
      if (choices.length === 0 || choices.includes(input.aspectRatio)) {
        resolvedRatio = input.aspectRatio;
      }
    }
  }
  return { matchedVideoModel, resolvedVideoModelId, turnaroundRef, resolvedRatio, enableAudioToggle };
}

export function resolveDramaPlanSchedule(input: {
  readonly script: string;
  readonly targetDurationsSec?: readonly number[];
  readonly shotCount: number;
  readonly timingMode?: 'smart' | 'original';
  readonly adaptationNote?: string;
  readonly commerceDirector: boolean;
  readonly liveModels: readonly Model[];
  readonly preferredModelId: string;
  readonly fallbackModelIds?: readonly string[];
  readonly aspectRatio: string;
}) {
  const baseSchedule = input.commerceDirector
    ? commerceSchedule(input.script, input.shotCount, input.timingMode, input.adaptationNote, undefined, input.targetDurationsSec)
    : undefined;
  if (input.targetDurationsSec) return { baseSchedule, schedule: baseSchedule, maxClipSec: undefined };
  const usesOriginal = input.timingMode === 'original' ||
    (baseSchedule?.timeline ?? planDramaScript(input.script, input.shotCount, input.timingMode)).timingMode === 'original';
  const { matchedVideoModel } = resolveDramaAdVideoTarget({
    liveModels: input.liveModels,
    preferredModelId: input.preferredModelId,
    fallbackModelIds: input.fallbackModelIds,
    aspectRatio: input.aspectRatio,
  });
  const cap = !usesOriginal ? maxDramaClipSeconds(matchedVideoModel, true) : undefined;
  const maxClipSec = cap && cap < 10 ? cap : undefined;
  const schedule = input.commerceDirector
    ? maxClipSec
      ? commerceSchedule(input.script, input.shotCount, input.timingMode, input.adaptationNote, maxClipSec)
      : baseSchedule
    : undefined;
  return { baseSchedule, schedule, maxClipSec };
}

type TimelineShot = Pick<WorkflowAppShotState, 'index' | 'dialogue' | 'lines' | 'durationSec' | 'retryPart'>;

/** The quote and dialogue replay must interpret the same adjacent retry pair. */
export function dramaRetryCut(
  shots: readonly Pick<WorkflowAppShotState, 'retryPart'>[], offset: number, sourceIndex: number, durationSec: number,
): number | undefined {
  const first = shots[offset]?.retryPart;
  if (!first) return;
  const second = shots[offset + 1]?.retryPart;
  if (first.sourceIndex !== sourceIndex || first.part !== 1 ||
      second?.sourceIndex !== sourceIndex || second.part !== 2 || second.firstSec !== first.firstSec ||
      !validDramaRetryCut(first.firstSec, durationSec)) {
    throw new Error('Invalid retry clip pair. Please recheck the storyboard.');
  }
  return first.firstSec;
}

function matchesTimelineShot(
  shot: TimelineShot,
  index: number,
  duration: number,
  lines: readonly WorkflowAppPlanLine[],
  checkVoice = true,
): boolean {
  const actual = shot.lines ?? [];
  return (
    shot.index === index &&
    shot.durationSec === duration &&
    shot.dialogue === dialogueFromBeatLines(lines) &&
    actual.length === lines.length &&
    actual.every(
      (line, j) =>
        line.speaker === lines[j].speaker &&
        (!checkVoice || line.offscreen === lines[j].offscreen) &&
        line.text === lines[j].text &&
        line.startSec === lines[j].startSec,
    )
  );
}

// Before director readings, a standalone parenthesis was a stage direction.
// Rebuild only speaker equality for pauses. Recompute every word, cut and time
// from source, including when one turn spanned multiple clips.
function replaySpeakerChanges(script: string, beats: WorkflowAppDramaPlan['beats']): string {
  const lines = beats.flatMap((beat) => beat.lines ?? []);
  const labels = new Map<string, number>();
  const rows = script.split(/\r\n?|\n/u);
  let cursor = 0;
  for (const [i, raw] of rows.entries()) {
    const row = raw.trim();
    if (/^[（(][^（）()]*[）)]$/u.test(row)) {
      rows[i] = '()';
      continue;
    }
    const match = /^([^：:]{1,64})[:：]\s*(.+)$/u.exec(row);
    if (!match || isDramaTimingHeader(row) || isDramaDirection(match[1])) continue;
    const speaker = lines[cursor]?.speaker;
    let rest = match[2];
    while (rest) {
      const line = lines[cursor++];
      if (!line?.text || line.speaker !== speaker || !rest.startsWith(line.text)) return script;
      rest = rest.slice(line.text.length);
    }
    if (!labels.has(speaker)) labels.set(speaker, labels.size);
    rows[i] = `P${labels.get(speaker)}: ${match[2]}`;
  }
  return cursor === lines.length ? rows.join('\n') : script;
}

/** Check the persisted payload again before paying for media, including after a pause or a reroll. */
export function verifyDramaSourceTimeline(
  script: string,
  maxShots: number,
  shots: readonly TimelineShot[],
  mode?: DramaTimelineMode,
  templateId?: WorkflowAppDramaPlan['templateId'],
  savedDurations?: number | readonly number[],
  voiceReadings?: WorkflowAppDramaPlan['voiceReadings'],
  savedBeats?: WorkflowAppDramaPlan['beats'],
  targetDurationsSec?: readonly number[],
): void {
  let sources: DramaScriptPlan['shots'];
  if (templateId === 'commerce-dialogue/yam-v1') {
    // Only persisted v1 jobs have these authored cue times. Never infer this ID from script text.
    const normalized = script
      .split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/u)
      .map((line) => line.trim())
      .filter(Boolean)
      .join('\n');
    if (normalized !== commerceSampleScript) {
      throw new Error('Storyboard no longer matches the script. Please replan before generating.');
    }
    const lines = legacyCommerce.turns.flatMap(({ speaker, cues }) =>
      cues.map((cue) => ({
        ...cue,
        speaker: dramaSpeakerName(speaker),
        ...(isDramaVoiceOnly(speaker) && { offscreen: true as const }),
      })),
    );
    sources = legacyCommerce.scenes.map(({ durationSec, lineCount }) => ({ durationSec, lines: lines.splice(0, lineCount) }));
  } else {
    // Existing capped schedules and exact discrete schedules are alternative
    // ways to fit the source. Never apply one on top of the other.
    const maxClipSec = typeof savedDurations === 'number' ? savedDurations : undefined;
    if (
      !targetDurationsSec &&
      templateId === 'commerce-dialogue/locked' &&
      savedBeats &&
      !voiceReadings &&
      !Array.isArray(savedDurations) &&
      (mode === 'smart' || mode === 'original') &&
      !shots.some((shot) => shot.retryPart)
    ) {
      if (
        shots.length !== savedBeats.length ||
        savedBeats.some(
          (beat, i) =>
            beat.index !== i + 1 ||
            beat.dialogue !== shots[i].dialogue ||
            !matchesTimelineShot(shots[i], i + 1, beat.durationSec, beat.lines ?? []),
        )
      ) {
        throw new Error('Dialogue or timing mismatch with the saved storyboard. Please replan before generating.');
      }
      script = replaySpeakerChanges(script, savedBeats);
    }
    const original = templateId === 'commerce-dialogue' ? replayCommerceTimeline(script)
      : templateId === 'commerce-dialogue/feed' ? templateTimeline(script, maxClipSec)
      : planDramaScript(script, maxShots, mode, maxClipSec, targetDurationsSec);
    const timeline = Array.isArray(savedDurations) && original ? fitDramaTimeline(original, savedDurations) : original;
    sources = timeline ? withDirectorVoices(timeline, voiceReadings).shots : [];
  }
  const expected: { durationSec: number; lines: readonly WorkflowAppPlanLine[] }[] = [];
  for (const [i, source] of sources.entries()) {
    const cut = !templateId && dramaRetryCut(shots, expected.length, i + 1, source.durationSec);
    if (!cut) {
      expected.push(source);
      continue;
    }
    const [a, b] = splitDramaDialogue(source.lines, source.durationSec, cut);
    expected.push({ durationSec: cut, lines: a }, { durationSec: source.durationSec - cut, lines: b });
  }
  if (!expected.length || expected.length !== shots.length) {
    throw new Error('Storyboard no longer matches the script. Please replan before generating.');
  }
  for (const [i, shot] of shots.entries()) {
    const source = expected[i];
    // When a pre-reading job resumes, take labels only from its server-owned
    // storyboard. Always reconstruct the actual words and times from source.
    const previous = !voiceReadings && savedBeats?.[i]?.lines;
    if (previous && previous.length === source.lines.length) {
      source.lines = source.lines.map((line, j) => ({
        ...line,
        speaker: previous[j].speaker,
        offscreen: previous[j].offscreen,
      }));
    }
    if (!matchesTimelineShot(shot, i + 1, source.durationSec, source.lines, Boolean(templateId || voiceReadings || previous))) {
      throw new Error(`Dialogue or timing mismatch at shot ${i + 1}. Please replan before generating.`);
    }
  }
}
