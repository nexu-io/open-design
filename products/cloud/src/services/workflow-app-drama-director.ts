import { withDirectorVoices } from './workflow-app-drama-casting.ts';
import { dramaLineBreak, isDramaDirection, splitDialogueRow } from '../../shared/drama-ad-cues.ts';
import { speechUnits } from '../../shared/drama-ad-speech.ts';
import { fitDramaTimeline } from '../../shared/drama-ad-duration-fit.ts';
import { commerceSampleScript, commerceSchedule, templateTimeline } from '../../shared/drama-ad-template.ts';
import { replayCommerceTimeline } from './workflow-app-drama-legacy-timeline.ts';
import legacyCommerce from '../../shared/drama-ad-example.json' with { type: 'json' };
import { maxDramaClipSeconds, supportsDramaReference } from '../../shared/drama-ad-video-options.ts';
export { snapVideoDurationToModel } from '../../shared/drama-ad-video-options.ts';
import {
  dramaSpeakerName, splitDramaDialogue, validDramaRetryCut, isDramaTimingHeader, isDramaVoiceOnly, planDramaScript,
  type DramaScriptPlan, type DramaTimelineMode,
} from '../../shared/drama-ad-timeline.ts';
import { readFileSync } from 'node:fs';
import {
  type WorkflowAppDramaPlan,
  type WorkflowAppPlanLine,
  type WorkflowAppRunState,
  type WorkflowAppShotState,
} from '../../shared/workflow-apps.ts';
import type { Model } from '../../shared/gateway.ts';
import { generationOptions, usesInputImageRatio } from '../../shared/generation-options.ts';
import { MAX_GENERATION_PROMPT_LENGTH } from '../../shared/asset-limits.ts';

/** Both director routes receive text and a reference count. Never infer a photo's purpose from its position. */
export function directorScene(
  answer: Record<string, unknown>,
  input: { visualRequirements?: string; visualReferenceCount?: number },
): Pick<WorkflowAppDramaPlan, 'scenePrompt' | 'sceneReferenceIndices'> {
  const scenePrompt = typeof answer.scenePrompt === 'string' ? answer.scenePrompt.trim().slice(0, 1200) : '';
  if (!scenePrompt) return {};
  const count = input.visualRequirements?.trim() ? input.visualReferenceCount ?? 0 : 0;
  const selected = Array.isArray(answer.sceneReferenceIndices) ? answer.sceneReferenceIndices : [];
  const indices = selected.filter((i): i is number => Number.isInteger(i) && i >= 1 && i <= count);
  return { scenePrompt, sceneReferenceIndices: [...new Set(indices)].sort((a, b) => a - b) };
}

/** Use the same price, punctuation and turn costs for Pilot-authored freeform beats. */
export function estimateDramaSpeechSeconds(lines: readonly string[]): number {
  return lines.reduce((sum, text, i) => sum + (i ? 0.1 : 0) +
    speechUnits(i, '', text, true).reduce((total, unit) => total + unit.adSeconds, 0), 0);
}

export type DramaScriptLanguage = 'zh' | 'en' | 'other';

type ImageDirection = Readonly<Record<
  'turnaround' | 'scene' | 'reference' | 'editReference' | 'product' | 'previous' |
  'requirements' | 'feedback' | 'preserve' | 'guard' | 'fromReference' | 'approvedCast' | 'approvedScene' | 'approvedOnly', string
>>;

interface ZhVideoMeta {
  readonly imageDirection: ImageDirection;
  readonly framing: Readonly<Record<'9:16' | '16:9', string>>;
  readonly offscreenPrefix: string;
  readonly pacing: {
    readonly camera: string;
    readonly performance: string;
    readonly sparse: string;
    readonly steady: string;
    readonly dense: string;
    readonly carryIn: string;
    readonly carryOut: string;
    readonly line: string;
  };
  readonly sheetProductReference: string;
  readonly retryParts: readonly [string, string];
  readonly productReference: string;
  readonly sceneReference: string;
  readonly smartTiming: string;
  readonly originalTiming: string;
  readonly propContinuity: string;
  readonly castLabel: string;
  readonly dialogueLabel: string;
  readonly secondUnit: string;
  readonly openQuote: string;
  readonly closeQuote: string;
  readonly colon: string;
  readonly refinementLabel: string;
  readonly digits: readonly string[];
  readonly units: readonly string[];
  readonly point: string;
  readonly currencyUnits: readonly string[];
}

interface EnVideoMeta {
  readonly imageDirection: ImageDirection;
  readonly framing: Readonly<Record<'9:16' | '16:9', string>>;
  readonly retryParts: readonly [string, string];
  readonly productReference: string;
  readonly sceneReference: string;
  readonly smartTiming: string;
  readonly originalTiming: string;
  readonly propContinuity: string;
  readonly castLabel: string;
  readonly dialogueLabel: string;
  readonly secondUnit: string;
  readonly openQuote: string;
  readonly closeQuote: string;
  readonly colon: string;
  readonly refinementLabel: string;
}

export interface DramaDirectorSkillBundle {
  readonly directorSkill: string;
  readonly videoGuideZh: string;
  readonly videoGuideZhSilent: string;
  readonly videoGuideEn: string;
  readonly videoGuideEnSilent: string;
  readonly videoGuideOther: string;
  readonly meta: {
    readonly zh: ZhVideoMeta;
    readonly en: EnVideoMeta;
  };
}

let cachedSkillBundle: DramaDirectorSkillBundle | null = null;

function extractSection(markdown: string, name: string): string {
  const marker = new RegExp(`<!--\\s*section:\\s*${name}\\s*-->([\\s\\S]*?)<!--\\s*endsection\\s*-->`);
  const match = marker.exec(markdown);
  if (!match?.[1]) {
    throw new Error(`Missing required section "${name}" in workflow-app-drama-director.md`);
  }
  return match[1].trim();
}

export function loadDramaAdDirectorSkill(): DramaDirectorSkillBundle {
  if (cachedSkillBundle) return cachedSkillBundle;
  const raw = readFileSync(new URL('./workflow-app-drama-director.md', import.meta.url), 'utf8');
  cachedSkillBundle = {
    directorSkill: extractSection(raw, 'director_skill'),
    videoGuideZh: extractSection(raw, 'video_guide_zh'),
    videoGuideZhSilent: extractSection(raw, 'video_guide_zh_silent'),
    videoGuideEn: extractSection(raw, 'video_guide_en'),
    videoGuideEnSilent: extractSection(raw, 'video_guide_en_silent'),
    videoGuideOther: extractSection(raw, 'video_guide_other'),
    meta: JSON.parse(extractSection(raw, 'video_meta_json')) as DramaDirectorSkillBundle['meta'],
  };
  return cachedSkillBundle;
}

/**
 * Detects dominant script language (`zh` for CJK-heavy scripts, `en` for Latin scripts,
 * `other` for Japanese Kana / Korean Hangul / Cyrillic / Arabic / etc.).
 */
export function detectDramaScriptLanguage(text: string): DramaScriptLanguage {
  const cjkHanCount = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const kanaOrHangulCount = (text.match(/[\u3040-\u30ff\uac00-\ud7af]/g) ?? []).length;
  if (kanaOrHangulCount >= 4 && kanaOrHangulCount >= cjkHanCount * 0.25) {
    return 'other';
  }
  if (cjkHanCount >= 4) {
    return 'zh';
  }
  const latinCount = (text.match(/[A-Za-z]/g) ?? []).length;
  const nonAsciiLetterCount = (text.match(/[^\x00-\x7f]/g) ?? []).length;
  if (nonAsciiLetterCount >= 6 && nonAsciiLetterCount > latinCount) {
    return 'other';
  }
  return 'en';
}

function integerToChineseSpoken(num: number, digits: readonly string[], units: readonly string[]): string {
  if (!Number.isInteger(num) || num < 0 || num > 99_999) return String(num);
  if (num === 0) return digits[0];
  if (num < 10) return digits[num];
  if (num < 20) return `${units[1]}${num % 10 === 0 ? '' : digits[num % 10]}`;

  const chars = String(num).split('').map((d) => Number(d));
  let out = '';
  let zeroPending = false;
  for (let i = 0; i < chars.length; i += 1) {
    const d = chars[i];
    const unitPos = chars.length - 1 - i;
    if (d === 0) {
      zeroPending = out.length > 0;
    } else {
      if (zeroPending) {
        out += digits[0];
        zeroPending = false;
      }
      out += digits[d] + (units[unitPos] ?? '');
    }
  }
  return out;
}

/**
 * Expands Chinese shorthand prices/quantities (e.g. "39块9", "9.9元", "380克") into natural
 * spoken Chinese inside the video audio prompt ONLY so native-audio video models pronounce
 * numbers accurately without altering verbatim subtitles.
 */
export function expandChineseSpokenNumbers(text: string): string {
  const { digits, units, point, currencyUnits } = loadDramaAdDirectorSkill().meta.zh;
  const unitGroup = currencyUnits.join('|');
  const priceUnit = currencyUnits[0];
  // Match a whole amount first. Converting just the final digits of a large
  // number or a malformed decimal could turn a price into a different claim.
  const amount = new RegExp(
    `(?<!\\d)(\\d+(?:[,.]\\d+)*)(?:${priceUnit}(\\d+)|(${unitGroup}))`, 'gu',
  );
  return text.replace(amount, (original: string, number: string, cents?: string, unit?: string) => {
    if (!/^(?:\d{1,5}|\d{1,2},\d{3})(?:\.\d{1,2})?$/u.test(number)) return original;
    const [whole, decimal] = number.replace(',', '').split('.');
    if (cents && (cents.length > 2 || decimal)) return original;
    const spoken = integerToChineseSpoken(Number(whole), digits, units);
    const fraction = Array.from(decimal ?? cents ?? '', (digit) => digits[Number(digit)]).join('');
    return cents ? `${spoken}${priceUnit}${fraction}` : `${spoken}${decimal ? point : ''}${fraction}${unit}`;
  });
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
  const spokenText =
    input.lines && input.lines.length > 0
      ? input.lines.map((l) => l.text).join(' ')
      : (input.dialogue ?? '');
  const trimmed = spokenText.trim();
  const baseRequested =
    typeof input.requestedDurationSec === 'number' && Number.isFinite(input.requestedDurationSec) && input.requestedDurationSec > 0
      ? Math.round(input.requestedDurationSec)
      : 5;
  if (!trimmed) {
    return Math.max(4, Math.min(10, baseRequested));
  }
  if (timingVersion === 2) {
    const spoken = input.lines?.length ? input.lines.map(l => l.text) : [trimmed];
    const estimated = Math.ceil(estimateDramaSpeechSeconds(spoken) + 0.25);
    return Math.max(4, Math.min(10, Math.max(baseRequested, estimated)));
  }
  const cjkCount = (trimmed.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) ?? []).length;
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  const estimated =
    lang === 'zh' || cjkCount >= 4
      ? Math.ceil(cjkCount / 4.2 + 1.4)
      : Math.ceil(wordCount / 2.4 + 1.4);
  const blended = Math.max(baseRequested, estimated);
  return Math.max(4, Math.min(10, blended));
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

function buildFallbackLinesFromDialogue(dialogue: string, durationSec: number, names: readonly string[]): WorkflowAppPlanLine[] {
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

function formatStartSec(startSec: number): string {
  const clamped = Math.max(0, Number.isFinite(startSec) ? startSec : 0.1);
  return Number(clamped.toFixed(2)).toString();
}

type RenderImages = Pick<WorkflowAppRunState, 'turnaround' | 'scene'>;

function approvedVisuals(m: ZhVideoMeta | EnVideoMeta, images?: RenderImages, sceneIndex?: number) {
  const { approvedCast, approvedScene, approvedOnly } = m.imageDirection;
  const { turnaround, scene } = images ?? {};
  const context: string[] = [];
  if (turnaround?.status === 'succeeded' && turnaround.version > 1) {
    context.push(approvedCast);
    if (turnaround.videoDirection) context.push(JSON.stringify(turnaround.videoDirection));
  }
  if (sceneIndex && scene?.status === 'succeeded' && scene.version > 1) {
    context.push(approvedScene.replace('{index}', String(sceneIndex)));
    if (scene.videoDirection) context.push(JSON.stringify(scene.videoDirection));
  }
  if (context.length) context.push(approvedOnly);
  return context;
}

/**
 * Compiles a director-grade per-shot video prompt combining:
 * 1. Language-matched video guide (lip-sync, spoken language, anti-reference-sheet-leak, SFX, no BGM/subtitles),
 * 2. Shared `plan.continuityNote` (scene, blocking, lighting, per-character fixed voice profile),
 * 3. Per-shot timed camera/action choreography, and
 * 4. Exact timed spoken dialogue schedule so native-audio video models speak the right language verbatim.
 */
export function compileDramaAdVideoPrompt(input: {
  readonly plan: WorkflowAppDramaPlan;
  readonly shot: Pick<WorkflowAppShotState, 'camera' | 'dialogue' | 'visualPrompt' | 'durationSec' | 'lines' | 'promptEdited'> & { readonly index?: number };
  readonly script?: string;
  readonly feedback?: string;
  readonly images?: RenderImages;
  readonly aspectRatio?: string;
  readonly hasProductReference?: boolean;
  readonly sceneReferenceIndex?: number;
}): string {
  // Keep the template prompt intact. New plans store one delivery guide per
  // original shot index so retrying a subset uses exactly the same directions.
  if (input.plan.templateId) {
    const guide = input.plan.beats.find(beat => beat.index === input.shot.index)?.deliveryGuide;
    const scene = input.sceneReferenceIndex && loadDramaAdDirectorSkill().meta.zh.sceneReference
      .replace('{index}', String(input.sceneReferenceIndex));
    const meta = loadDramaAdDirectorSkill().meta.zh;
    const prompt = [input.shot.visualPrompt, guide, scene,
      ...approvedVisuals(meta, input.images, input.sceneReferenceIndex),
      input.feedback?.trim() && meta.refinementLabel + input.feedback.trim(),
    ].filter(Boolean).join('\n');
    if (prompt.length > MAX_GENERATION_PROMPT_LENGTH) {
      throw new Error('Shot prompt exceeds the model limit. Shorten the script or visual notes before generating.');
    }
    return prompt;
  }
  const skill = loadDramaAdDirectorSkill();
  // A translated location or wardrobe note can appear in both continuity and camera
  // prompts. Only use those as language hints for silent shots without a script.
  const source = [input.script, input.shot.dialogue, ...input.shot.lines?.map(l => l.text) ?? []].join('\n').trim();
  const lang = detectDramaScriptLanguage(source ||
    [input.plan.continuityNote, input.shot.promptEdited ? '' : input.shot.visualPrompt].join('\n'));

  const rawLines: readonly WorkflowAppPlanLine[] =
    input.shot.lines && input.shot.lines.length > 0
      ? input.shot.lines.filter((l) => l.text.trim().length > 0)
      : buildFallbackLinesFromDialogue(input.shot.dialogue ?? '', input.shot.durationSec || 5, input.plan.characters.map(c => c.name));
  const hasDialogue = rawLines.length > 0;

  const guide =
    lang === 'zh'
      ? hasDialogue
        ? skill.videoGuideZh
        : skill.videoGuideZhSilent
      : lang === 'en'
        ? hasDialogue
          ? skill.videoGuideEn
          : skill.videoGuideEnSilent
        : hasDialogue
          ? skill.videoGuideOther
          : skill.videoGuideEnSilent;

  const m = lang === 'zh' ? skill.meta.zh : skill.meta.en;
  const framing = m.framing[input.aspectRatio === '16:9' ? '16:9' : '9:16'];
  const parts: string[] = [guide.replace('{{framing}}', framing)];
  const continuity = input.plan.continuityNote?.trim();
  if (continuity) {
    parts.push(continuity);
  }

  const camera = input.shot.camera?.trim();
  const visual = input.shot.visualPrompt?.trim();
  if (visual) {
    if (camera && !visual.includes(camera)) {
      parts.push(`${camera} ${visual}`);
    } else {
      parts.push(visual);
    }
  } else if (camera) {
    parts.push(camera);
  }

  const feedback = input.feedback?.trim();
  if (feedback) {
    const label = lang === 'zh' ? skill.meta.zh.refinementLabel : skill.meta.en.refinementLabel;
    parts.push(`${label}${feedback}`);
  }

  if (input.hasProductReference) parts.push(m.productReference);
  if (input.sceneReferenceIndex) parts.push(m.sceneReference.replace('{index}', String(input.sceneReferenceIndex)));
  if (input.hasProductReference || input.plan.productProp?.trim()) parts.push(m.propContinuity);
  parts.push(...approvedVisuals(m, input.images, input.sceneReferenceIndex));
  if (hasDialogue) {
    if (input.plan.timingMode === 'original') parts.push(m.originalTiming);
    else if (input.plan.timingVersion === 2) parts.push(m.smartTiming);
    const formattedLines = rawLines.map((line) => {
      const spoken = lang === 'zh' ? expandChineseSpokenNumbers(line.text.trim()) : line.text.trim();
      const who = line.speaker.trim();
      const name = line.offscreen && !isDramaVoiceOnly(who) ? (lang === 'zh' ? skill.meta.zh.offscreenPrefix + who : who + ' (V.O.)') : who;
      const speakerPrefix = name ? `${name}${m.colon}` : '';
      return `${formatStartSec(line.startSec)}${m.secondUnit} ${speakerPrefix}${m.openQuote}${spoken}${m.closeQuote}`;
    });
    parts.push(`${m.dialogueLabel}${formattedLines.join(' ')}`);
  }

  const prompt = parts.join('\n');
  if (prompt.length > MAX_GENERATION_PROMPT_LENGTH) {
    throw new Error('Shot prompt exceeds the model limit. Shorten the script or visual notes before generating.');
  }
  return prompt;
}

function enforceMonotonicBeatLines(lines: readonly WorkflowAppPlanLine[], durationSec: number): WorkflowAppPlanLine[] {
  if (lines.length === 0) return [];
  const dur = Math.max(0.5, Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 5);
  const maxStart = Number(Math.max(0, dur - 0.05).toFixed(2));
  const sorted = [...lines]
    .map((line, idx) => ({
      line,
      idx,
      startSec: Number(Math.max(0, Math.min(maxStart, Number.isFinite(line.startSec) ? line.startSec : 0)).toFixed(2)),
    }))
    .sort((a, b) => a.startSec - b.startSec || a.idx - b.idx);
  const needsRepair = sorted.some((entry, i) => i > 0 && entry.startSec <= sorted[i - 1].startSec);
  if (!needsRepair) {
    return sorted.map(({ line, startSec }) => (line.startSec === startSec ? line : { ...line, startSec }));
  }
  const minGap = Math.max(0.01, Math.min(0.1, Number(((dur - 0.05) / Math.max(1, sorted.length)).toFixed(2))));
  const starts = sorted.map((entry) => entry.startSec);
  for (let i = 1; i < starts.length; i += 1) {
    if (starts[i] <= starts[i - 1]) {
      starts[i] = Number((starts[i - 1] + minGap).toFixed(2));
    }
  }
  if (starts[starts.length - 1] >= dur) {
    const span = Math.max(0.1, dur - 0.1);
    return sorted.map(({ line }, i) => ({
      ...line,
      startSec: Number(((span * i) / sorted.length).toFixed(2)),
    }));
  }
  return sorted.map(({ line }, i) => ({ ...line, startSec: starts[i] }));
}

export function fitBeatLinesToDuration(
  lines: readonly WorkflowAppPlanLine[],
  fromDurationSec: number,
  toDurationSec: number,
): WorkflowAppPlanLine[] {
  if (lines.length === 0) return [];
  const scale = fromDurationSec > 0 && toDurationSec > 0 ? toDurationSec / fromDurationSec : 1;
  const scaled = lines.map((line) => ({
    ...line,
    startSec: Number((Math.max(0, Number.isFinite(line.startSec) ? line.startSec : 0) * scale).toFixed(2)),
  }));
  return enforceMonotonicBeatLines(scaled, toDurationSec);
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
  if (Array.isArray(rawLines) && rawLines.length > 0) {
    const parsed: WorkflowAppPlanLine[] = [];
    for (let i = 0; i < rawLines.length && i < 12; i += 1) {
      const item = rawLines[i];
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const text = typeof rec.text === 'string' ? rec.text.trim().slice(0, 400) : '';
      if (!text) continue;
      const speaker = typeof rec.speaker === 'string' ? rec.speaker.trim().slice(0, 60) : '';
      const rawStart =
        typeof rec.startSec === 'number'
          ? rec.startSec
          : typeof rec.start === 'number'
            ? rec.start
            : 0.1 + i * Math.max(0.5, (durationSec - 0.3) / rawLines.length);
      const startSec = Number(
        Math.max(0, Math.min(Math.max(0.1, durationSec - 0.1), Number.isFinite(rawStart) ? rawStart : 0.1)).toFixed(2),
      );
      parsed.push({ speaker, text, startSec, ...(rec.offscreen === true && { offscreen: true as const }) });
    }
    if (parsed.length > 0) return enforceMonotonicBeatLines(parsed, durationSec);
  }
  return buildFallbackLinesFromDialogue(fallbackDialogue, durationSec, names);
}

/**
 * Formats dialogue string from structured `lines[]` when a beat omitted the flat `dialogue` field.
 */
export function dialogueFromBeatLines(lines: readonly WorkflowAppPlanLine[]): string {
  return lines
    .map((l) => (l.speaker ? `${l.speaker}: ${l.text}` : l.text))
    .join('\n')
    .trim();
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

function matchesTimelineShot(shot: TimelineShot, index: number, duration: number,
  lines: readonly WorkflowAppPlanLine[], checkVoice = true): boolean {
  const actual = shot.lines ?? [];
  return shot.index === index && shot.durationSec === duration && shot.dialogue === dialogueFromBeatLines(lines) &&
    actual.length === lines.length && actual.every((line, j) => line.speaker === lines[j].speaker &&
      (!checkVoice || line.offscreen === lines[j].offscreen) && line.text === lines[j].text &&
      line.startSec === lines[j].startSec);
}

// Before director readings, a standalone parenthesis was a stage direction.
// Rebuild only speaker equality for pauses. Recompute every word, cut and time
// from source, including when one turn spanned multiple clips.
function replaySpeakerChanges(script: string, beats: WorkflowAppDramaPlan['beats']): string {
  const lines = beats.flatMap(beat => beat.lines ?? []);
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
    const normalized = script.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/u)
      .map(line => line.trim()).filter(Boolean).join('\n');
    if (normalized !== commerceSampleScript) {
      throw new Error('Storyboard no longer matches the script. Please replan before generating.');
    }
    const lines = legacyCommerce.turns.flatMap(({ speaker, cues }) => cues.map(cue => ({
      ...cue, speaker: dramaSpeakerName(speaker), ...(isDramaVoiceOnly(speaker) && { offscreen: true as const }),
    })));
    sources = legacyCommerce.scenes.map(({ durationSec, lineCount }) => ({ durationSec, lines: lines.splice(0, lineCount) }));
  } else {
    // Existing capped schedules and exact discrete schedules are alternative
    // ways to fit the source. Never apply one on top of the other.
    const maxClipSec = typeof savedDurations === 'number' ? savedDurations : undefined;
    if (!targetDurationsSec && templateId === 'commerce-dialogue/locked' && savedBeats && !voiceReadings && !Array.isArray(savedDurations) &&
        (mode === 'smart' || mode === 'original') && !shots.some(shot => shot.retryPart)) {
      if (shots.length !== savedBeats.length || savedBeats.some((beat, i) => beat.index !== i + 1 ||
          beat.dialogue !== shots[i].dialogue || !matchesTimelineShot(shots[i], i + 1, beat.durationSec, beat.lines ?? []))) {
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
    const next = shots[expected.length]?.retryPart;
    if (!next || templateId) {
      expected.push(source);
      continue;
    }
    const second = shots[expected.length + 1]?.retryPart;
    const restSec = source.durationSec - next.firstSec;
    if (next.sourceIndex !== i + 1 || next.part !== 1 || second?.sourceIndex !== i + 1 ||
        second.part !== 2 || next.firstSec !== second.firstSec || !validDramaRetryCut(next.firstSec, source.durationSec)) {
      throw new Error('Invalid retry clip pair. Please recheck the storyboard.');
    }
    const [a, b] = splitDramaDialogue(source.lines, source.durationSec, next.firstSec);
    expected.push({ durationSec: next.firstSec, lines: a }, { durationSec: restSec, lines: b });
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
        ...line, speaker: previous[j].speaker, offscreen: previous[j].offscreen,
      }));
    }
    if (!matchesTimelineShot(shot, i + 1, source.durationSec, source.lines, Boolean(templateId || voiceReadings || previous))) {
      throw new Error(`Dialogue or timing mismatch at shot ${i + 1}. Please replan before generating.`);
    }
  }
}
