import {
  extractDramaScriptSpeakers,
  isDramaVoiceOnly,
  type WorkflowAppDramaPlan,
  type WorkflowAppPlanBeat,
  type WorkflowAppPlanLine,
  type WorkflowAppRunState,
  type WorkflowAppShotState,
} from './types.ts';

/** Matches host `MAX_GENERATION_PROMPT_LENGTH` in `shared/asset-limits.ts`. */
export const MAX_DRAMA_VIDEO_PROMPT_LENGTH = 20_000;

export type DramaScriptLanguage = 'zh' | 'en' | 'other';

export interface DramaSoftRoleHint {
  readonly name: string;
  readonly voiceOnly: boolean;
}

type ImageDirection = Readonly<Record<
  'turnaround' | 'scene' | 'reference' | 'editReference' | 'product' | 'previous' |
  'requirements' | 'feedback' | 'preserve' | 'guard' | 'fromReference' | 'approvedCast' | 'approvedScene' | 'approvedOnly', string
>>;

export interface ZhVideoMeta {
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
  readonly offscreenTokens?: readonly string[];
  readonly digits: readonly string[];
  readonly units: readonly string[];
  readonly point: string;
  readonly currencyUnits: readonly string[];
}

export interface EnVideoMeta {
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

function extractMarkdownSection(markdown: string, name: string): string {
  const marker = new RegExp(`<!--\\s*section:\\s*${name}\\s*-->([\\s\\S]*?)<!--\\s*endsection\\s*-->`);
  const match = marker.exec(markdown);
  if (!match?.[1]) {
    throw new Error(`Missing required section "${name}" in drama-director.md`);
  }
  return match[1].trim();
}

export function parseDramaDirectorSkillMarkdown(markdown: string): DramaDirectorSkillBundle {
  return {
    directorSkill: extractMarkdownSection(markdown, 'director_skill'),
    videoGuideZh: extractMarkdownSection(markdown, 'video_guide_zh'),
    videoGuideZhSilent: extractMarkdownSection(markdown, 'video_guide_zh_silent'),
    videoGuideEn: extractMarkdownSection(markdown, 'video_guide_en'),
    videoGuideEnSilent: extractMarkdownSection(markdown, 'video_guide_en_silent'),
    videoGuideOther: extractMarkdownSection(markdown, 'video_guide_other'),
    meta: JSON.parse(extractMarkdownSection(markdown, 'video_meta_json')) as DramaDirectorSkillBundle['meta'],
  };
}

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

export function detectDramaScriptLanguage(text: string): DramaScriptLanguage {
  const cjkHanCount = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const kanaOrHangulCount = (text.match(/[\u3040-\u30ff\uac00-\ud7af]/g) ?? []).length;
  if (kanaOrHangulCount >= 4 && kanaOrHangulCount >= cjkHanCount * 0.25) return 'other';
  if (cjkHanCount >= 4) return 'zh';
  const latinCount = (text.match(/[A-Za-z]/g) ?? []).length;
  const nonAsciiLetterCount = (text.match(/[^\x00-\x7f]/g) ?? []).length;
  if (nonAsciiLetterCount >= 6 && nonAsciiLetterCount > latinCount) return 'other';
  return 'en';
}

const DEFAULT_TIMING_HEADER_RE = /^(?:(?:[（(]\s*\d+\s*[)）]|第\s*\d+\s*段)\s*[:：]?\s*\d+(?:\.\d+)?\s*(?:秒|s|sec)|(?:(?:预估|预计|建议)?(?:总|视频|成片|脚本)?时长|(?:total\s+)?duration)\s*[:：]?\s*约?\s*\d+(?:\.\d+)?\s*(?:秒|s|sec(?:onds?)?))$/iu;

export function extractSoftRoleRosterFromSkill(
  script: string,
  skill: DramaDirectorSkillBundle,
): DramaSoftRoleHint[] {
  const extraTokens = skill.meta.zh.offscreenTokens ?? [];
  const extraTokenRe = extraTokens.length > 0 ? new RegExp(`^(?:${extraTokens.join('|')})$`, 'iu') : null;

  const roster = new Map<string, { voiceOnly: boolean }>();
  for (const rawLine of script.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || DEFAULT_TIMING_HEADER_RE.test(line) || /^[(\uff08[].+[)\uff09\]]$/.test(line)) continue;
    const match = /^([^:\uff1a]{1,64})[:\uff1a]\s*(.+)$/.exec(line);
    if (!match) continue;
    const rawPrefix = match[1].trim();
    const isOffscreen = isDramaVoiceOnly(rawPrefix) || Boolean(extraTokenRe?.test(rawPrefix));
    const speakers = extractDramaScriptSpeakers(rawPrefix);
    for (const speaker of speakers) {
      if (!speaker) continue;
      const pureVoiceName = isDramaVoiceOnly(speaker) || Boolean(extraTokenRe?.test(speaker));
      const existing = roster.get(speaker);
      if (!existing) {
        roster.set(speaker, { voiceOnly: isOffscreen || pureVoiceName });
      } else if (!isOffscreen && !pureVoiceName) {
        existing.voiceOnly = false;
      }
    }
  }
  return [...roster.entries()].slice(0, 10).map(([name, info]) => ({ name, voiceOnly: info.voiceOnly }));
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

export function expandChineseSpokenNumbersWithSkill(text: string, skill: DramaDirectorSkillBundle): string {
  const { digits, units, point, currencyUnits } = skill.meta.zh;
  const unitGroup = currencyUnits.join('|');
  const priceUnit = currencyUnits[0];
  // Match a whole amount first. Converting just the final digits of a large
  // number or a malformed decimal could turn a price into a different claim.
  const amount = new RegExp(
    `(?<!\\d)(\\d+(?:[,.]\\d+)*)(?:${priceUnit}(\\d+)|(${unitGroup}))`,
    'gu',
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

export function estimateNaturalShotDurationSec(
  input: {
    readonly lines?: readonly WorkflowAppPlanLine[];
    readonly dialogue?: string;
    readonly requestedDurationSec?: number;
  },
  lang: DramaScriptLanguage,
  estimateSpeechSeconds?: (lines: readonly string[]) => number,
): number {
  const spokenText =
    input.lines && input.lines.length > 0
      ? input.lines.map((l) => l.text).join(' ')
      : (input.dialogue ?? '');
  const trimmed = spokenText.trim();
  const baseRequested =
    typeof input.requestedDurationSec === 'number' &&
    Number.isFinite(input.requestedDurationSec) &&
    input.requestedDurationSec > 0
      ? Math.round(input.requestedDurationSec)
      : 5;
  if (!trimmed) {
    return Math.max(4, Math.min(10, baseRequested));
  }
  if (estimateSpeechSeconds) {
    const spoken = input.lines?.length ? input.lines.map((l) => l.text) : [trimmed];
    const estimated = Math.ceil(estimateSpeechSeconds(spoken) + 0.25);
    return Math.max(4, Math.min(10, Math.max(baseRequested, estimated)));
  }
  const cjkCount = (trimmed.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) ?? []).length;
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  const estimated =
    lang === 'zh' || cjkCount >= 4
      ? Math.ceil(cjkCount / 4.2 + 1.4)
      : Math.ceil(wordCount / 2.4 + 1.4);
  return Math.max(4, Math.min(10, Math.max(baseRequested, estimated)));
}

function buildFallbackLinesFromDialogue(dialogue: string, durationSec: number): WorkflowAppPlanLine[] {
  const trimmed = dialogue.trim();
  if (!trimmed) return [];
  const rawSegments = trimmed
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const count = Math.max(1, rawSegments.length);
  const span = Math.max(1, durationSec - 0.3);
  return rawSegments.map((seg, idx) => {
    const match = /^([^:\uff1a]{1,24})[:\uff1a]\s*(.+)$/.exec(seg);
    const speaker = match ? (extractDramaScriptSpeakers(match[1])[0] ?? match[1].trim()) : '';
    const text = match ? match[2].trim() : seg;
    const startSec = Number((0.1 + (span * idx) / count).toFixed(2));
    return { speaker, text, startSec };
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

export function compileDramaAdVideoPromptWithSkill(
  input: {
    readonly plan: WorkflowAppDramaPlan;
    readonly shot: Pick<WorkflowAppShotState, 'camera' | 'dialogue' | 'visualPrompt' | 'durationSec' | 'lines' | 'promptEdited'> & {
      readonly index?: number;
    };
    readonly script?: string;
    readonly feedback?: string;
    readonly images?: RenderImages;
    readonly aspectRatio?: string;
    readonly hasProductReference?: boolean;
    readonly sceneReferenceIndex?: number;
    readonly maxLength?: number;
    readonly isVoiceOnly?: (name: string) => boolean;
    readonly fallbackLineBuilder?: (dialogue: string, durationSec: number, names: readonly string[]) => WorkflowAppPlanLine[];
  },
  skill: DramaDirectorSkillBundle,
): string {
  const maxLength = input.maxLength ?? MAX_DRAMA_VIDEO_PROMPT_LENGTH;
  // Keep the template prompt intact. New plans store one delivery guide per
  // original shot index so retrying a subset uses exactly the same directions.
  if (input.plan.templateId) {
    const guide = input.plan.beats.find((beat) => beat.index === input.shot.index)?.deliveryGuide;
    const scene =
      input.sceneReferenceIndex &&
      skill.meta.zh.sceneReference.replace('{index}', String(input.sceneReferenceIndex));
    const meta = skill.meta.zh;
    const prompt = [
      input.shot.visualPrompt, guide, scene,
      ...approvedVisuals(meta, input.images, input.sceneReferenceIndex),
      input.feedback?.trim() && meta.refinementLabel + input.feedback.trim(),
    ].filter(Boolean).join('\n');
    if (prompt.length > maxLength) {
      throw new Error('Shot prompt exceeds the model limit. Shorten the script or visual notes before generating.');
    }
    return prompt;
  }

  // Translated art direction must not change the spoken language.
  const source = [input.script, input.shot.dialogue, ...(input.shot.lines ?? []).map((l) => l.text)].join('\n').trim();
  const lang = detectDramaScriptLanguage(
    source || [input.plan.continuityNote, input.shot.promptEdited ? '' : input.shot.visualPrompt].join('\n'),
  );

  const rawLines: readonly WorkflowAppPlanLine[] =
    input.shot.lines && input.shot.lines.length > 0
      ? input.shot.lines.filter((l) => l.text.trim().length > 0)
      : input.fallbackLineBuilder
        ? input.fallbackLineBuilder(
            input.shot.dialogue ?? '',
            input.shot.durationSec || 5,
            input.plan.characters.map((c) => c.name),
          )
        : buildFallbackLinesFromDialogue(input.shot.dialogue ?? '', input.shot.durationSec || 5);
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
  if (continuity) parts.push(continuity);

  const camera = input.shot.camera?.trim();
  const visual = input.shot.visualPrompt?.trim();
  if (visual) {
    parts.push(camera && !visual.includes(camera) ? `${camera} ${visual}` : visual);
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
    const voiceOnlyCheck = input.isVoiceOnly ?? isDramaVoiceOnly;
    const formattedLines = rawLines.map((line) => {
      const spoken = lang === 'zh' ? expandChineseSpokenNumbersWithSkill(line.text.trim(), skill) : line.text.trim();
      const who = line.speaker.trim();
      const name =
        line.offscreen && !voiceOnlyCheck(who)
          ? lang === 'zh'
            ? `${skill.meta.zh.offscreenPrefix}${who}`
            : `${who} (V.O.)`
          : who;
      const speakerPrefix = name ? `${name}${m.colon}` : '';
      return `${formatStartSec(line.startSec)}${m.secondUnit} ${speakerPrefix}${m.openQuote}${spoken}${m.closeQuote}`;
    });
    parts.push(`${m.dialogueLabel}${formattedLines.join(' ')}`);
  }

  const prompt = parts.join('\n');
  if (prompt.length > maxLength) {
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

export function normalizeBeatLines(
  rawLines: unknown,
  durationSec: number,
  fallbackDialogue: string,
  fallbackBuilder?: (dialogue: string, durationSec: number) => WorkflowAppPlanLine[],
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
  return fallbackBuilder
    ? fallbackBuilder(fallbackDialogue, durationSec)
    : buildFallbackLinesFromDialogue(fallbackDialogue, durationSec);
}

export function dialogueFromBeatLines(lines: readonly WorkflowAppPlanLine[]): string {
  return lines
    .map((l) => (l.speaker ? `${l.speaker}: ${l.text}` : l.text))
    .join('\n')
    .trim();
}

export function formatSrtTimestamp(totalSeconds: number): string {
  const safe = Math.max(0, Number.isFinite(totalSeconds) ? totalSeconds : 0);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = Math.floor(safe % 60);
  const millis = Math.round((safe - Math.floor(safe)) * 1000);
  const p2 = (n: number) => String(n).padStart(2, '0');
  const p3 = (n: number) => String(n).padStart(3, '0');
  return `${p2(hours)}:${p2(minutes)}:${p2(seconds)},${p3(Math.min(999, millis))}`;
}

function wrapSubtitleText(raw: string): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const hasCjk = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(clean);
  if (!hasCjk) {
    if (clean.length <= 34) return clean;
    const words = clean.split(' ');
    const lines: string[] = [];
    let current = '';
    for (const w of words) {
      if (current && current.length + 1 + w.length > 34) {
        lines.push(current);
        current = w;
      } else {
        current = current ? `${current} ${w}` : w;
      }
    }
    if (current) lines.push(current);
    return lines.join('\n');
  }
  const maxUnits = 11;
  if (clean.length <= maxUnits) return clean;
  const lines: string[] = [];
  let remaining = clean;
  while (remaining.length > maxUnits) {
    let splitAt = -1;
    const window = remaining.slice(0, maxUnits + 1);
    for (let i = window.length - 1; i >= 5; i -= 1) {
      if (/[\uFF0C\u3002\uFF01\uFF1F\u3001\uFF1B\uFF1A,!?;:\s]/.test(window[i])) {
        splitAt = i + 1;
        break;
      }
    }
    if (splitAt <= 0) splitAt = maxUnits;
    lines.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining) lines.push(remaining);
  return lines.join('\n');
}

export function buildSrtFromBeats(beats: readonly Pick<WorkflowAppPlanBeat, 'durationSec' | 'dialogue' | 'lines'>[]): string {
  const cues: string[] = [];
  let cursor = 0;
  let seq = 1;
  for (const beat of beats) {
    const dur = Math.max(1, Number.isFinite(beat.durationSec) ? beat.durationSec : 5);
    const text = wrapSubtitleText(beat.dialogue ?? '');
    if (text) {
      const start = cursor;
      const end = cursor + dur - 0.08;
      cues.push(`${seq}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(Math.max(start + 0.5, end))}\n${text}`);
      seq += 1;
    }
    cursor += dur;
  }
  return `${cues.join('\n\n')}\n`;
}

export function extractJsonObjectFromText(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const tryParse = (candidate: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      // fail-open: candidate slice is not valid JSON; try fenced or brace-delimited fallback.
      return null;
    }
  };

  const direct = tryParse(trimmed);
  if (direct) return direct;

  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]) {
    const fromFence = tryParse(fenced[1].trim());
    if (fromFence) return fromFence;
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return tryParse(trimmed.slice(firstBrace, lastBrace + 1));
  }
  return null;
}
