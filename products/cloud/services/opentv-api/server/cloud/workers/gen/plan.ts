import type { Pool, PoolClient } from 'pg';
import { isRenderableEditorNode } from '../../../../../../packages/opentv-shared/canvas-graph.ts';
import {
  reconcileSpeechVoiceForCatalog,
  SEMANTIC_VOICE_KEYWORDS,
  voiceOptionId,
} from '../../../../../../packages/opentv-shared/speech-voices.ts';
import type { CanvasNode, CanvasEdge } from '../../../../../../packages/opentv-shared/types.ts';
import { TV_MAX_BATCH_COUNT } from '../../../../../../packages/opentv-contracts/quote-scope.ts';
import { digest, type AmrMediaModality } from '../../auth/amr.ts';
import { normalizeCloudMediaModel, type CloudCatalogModelEntry } from '../../pilot/media.ts';
import {
  findCatalogModel,
  reconcileCloudVideoMediaInputs,
  resolveCloudImageOutput,
  resolveCloudVideoAudioParam,
  resolveCloudVideoDuration,
  resolveCloudVideoResolution,
  type CloudModelCapabilities,
} from '../../pilot/model-capabilities.ts';
import { resolveKnownLegacyTemplateModelSlug } from '../../pilot/template-models.ts';
import { compareStitchSourceNodes } from '../../routes/projects/stitch-plan.ts';

export type StepModality = AmrMediaModality | 'editor';
export type StepMediaRole = 'first_frame' | 'last_frame' | 'reference' | 'video_ref';

export interface StepMediaInput {
  sourceNodeId: string;
  role: StepMediaRole;
  targetHandle?: string;
  /** When bound at quote confirmation time, the upstream node must still point to this exact asset ID. */
  expectedAssetId?: string;
  /** When bound at quote confirmation time, the upstream asset bytes must still match this SHA-256. */
  expectedSha256?: string;
}

export interface StepStaticAsset {
  assetId: string;
  role: StepMediaRole;
  /** An explicitly quoted asset must still match at upload time. */
  expectedSha256?: string;
}

export interface StepSubtitleCue {
  start: number;
  end: number;
  text: string;
}

export interface StepEditorInputs {
  videoNodeIds: string[];
  audioNodeIds: string[];
  subtitles?: StepSubtitleCue[];
}

export interface StepPromptSourceRef {
  sourceNodeId: string;
  fallbackText: string;
}

export interface StepPromptSources {
  sources: StepPromptSourceRef[];
  ownPrompt: string;
  targetField: 'prompt' | 'audio_text' | 'audio_prompt' | 'chat_user';
}

export interface Step {
  nodeId: string;
  parents: string[];
  body: string;
  modality?: StepModality;
  // Display-only model snapshot. Never include it in the submission body.
  quoteCapabilities?: CloudModelCapabilities;
  mode?: string;
  maxInputImages?: number;
  batchCount?: number;
  mediaInputs?: StepMediaInput[];
  staticAssets?: StepStaticAsset[];
  promptSources?: StepPromptSources;
  editorInputs?: StepEditorInputs;
}

export interface Plan {
  sessionHash: string;
  steps: Step[];
}

export class InvalidGraph extends Error {}

export async function transaction<T>(db: Pool, work: (cx: PoolClient) => Promise<T>) {
  const cx = await db.connect();
  try {
    await cx.query('BEGIN');
    const result = await work(cx);
    await cx.query('COMMIT');
    return result;
  } catch (error) {
    await cx.query('ROLLBACK');
    throw error;
  } finally {
    cx.release();
  }
}

export function orderKey(workspace: string, job: string, seq: string) {
  return digest(JSON.stringify([workspace, job, seq]));
}

const IMAGE_SOURCE_KINDS = new Set(['image', 'character', 'scene', 'prop', 'media']);
const VIDEO_SOURCE_KINDS = new Set(['video', 'editor']);
const AUDIO_SOURCE_KINDS = new Set(['audio']);
const TEXT_SOURCE_KINDS = new Set(['text', 'script', 'director']);
const NON_EXECUTABLE_STRUCTURAL_KINDS = new Set(['director', 'stage3d', 'note', 'comment', 'group']);

export function extractUpstreamPromptText(srcData: Record<string, unknown>): string {
  if (typeof srcData.outputText === 'string' && srcData.outputText.trim().length > 0) {
    return srcData.outputText.trim();
  }
  if (typeof srcData.prompt === 'string' && srcData.prompt.trim().length > 0) {
    return srcData.prompt.trim();
  }
  if (Array.isArray(srcData.scriptShots) && srcData.scriptShots.length > 0) {
    const lines: string[] = [];
    for (const rawShot of srcData.scriptShots) {
      if (!rawShot || typeof rawShot !== 'object') continue;
      const shot = rawShot as Record<string, unknown>;
      const parts = [
        typeof shot.title === 'string' ? shot.title.trim() : '',
        typeof shot.visualPrompt === 'string' && shot.visualPrompt.trim()
          ? shot.visualPrompt.trim()
          : typeof shot.scene === 'string' ? shot.scene.trim() : '',
        typeof shot.dialogue === 'string' && shot.dialogue.trim() ? `"${shot.dialogue.trim()}"` : '',
      ].filter(Boolean);
      if (parts.length > 0) lines.push(parts.join(': '));
    }
    if (lines.length > 0) return lines.join('\n');
  }
  return '';
}

function hasStaticMediaPayload(data: Record<string, unknown>): boolean {
  return (Array.isArray(data.outputAssets) && data.outputAssets.length > 0)
    || (Array.isArray(data.inputAssets) && data.inputAssets.length > 0)
    || (Array.isArray(data.referenceImages) && data.referenceImages.length > 0);
}

/**
 * In AMR `/v1/media/videos/tasks`, frame-anchored video generation (`first_frame` / `last_frame`)
 * follows the input frame's geometry; sending an explicit `ratio` causes HTTP 400 `invalid_request`
 * on multiple families (Kling, Seedance, Wan, etc.). Omitting `ratio` whenever frame inputs are
 * attached works uniformly across current and future dynamic AMR models without a hardcoded list.
 */
export function followsFirstFrameRatio(_bareModel?: string): boolean {
  return true;
}

function coercePositivePlanDuration(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.max(1, Math.round(raw));
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.max(1, Math.round(parsed));
      }
    }
  }
  return undefined;
}

function sanitizePlanNodeData(rawData: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = { ...rawData };
  for (const [key, val] of Object.entries(cleaned)) {
    if (val === null) {
      delete cleaned[key];
    }
  }
  const durSec = coercePositivePlanDuration(cleaned.durationSec);
  if (durSec !== undefined) {
    cleaned.durationSec = durSec;
  }
  const dur = coercePositivePlanDuration(cleaned.duration);
  if (dur !== undefined) {
    cleaned.duration = dur;
    if (cleaned.durationSec === undefined) {
      cleaned.durationSec = dur;
    }
  }
  return cleaned;
}

export function buildCloudVideoBody(
  bareModel: string,
  prompt: string,
  rawData: Record<string, unknown>,
  hasFrameInput: boolean,
  capabilities?: CloudModelCapabilities,
  canvasAspectRatio?: string,
): Record<string, unknown> {
  const data = sanitizePlanNodeData(rawData);
  const rawDuration =
    typeof data.durationSec === 'number' && Number.isFinite(data.durationSec)
      ? data.durationSec
      : typeof data.duration === 'number' && Number.isFinite(data.duration)
        ? data.duration
        : undefined;
  const duration = resolveCloudVideoDuration(rawDuration, capabilities);
  const rawRatio =
    typeof data.aspectRatio === 'string' && data.aspectRatio.trim()
      ? data.aspectRatio.trim()
      : typeof data.ratio === 'string' && data.ratio.trim()
        ? data.ratio.trim()
        : typeof canvasAspectRatio === 'string' && canvasAspectRatio.trim()
          ? canvasAspectRatio.trim()
          : undefined;
  const ratio = hasFrameInput || rawRatio === 'auto' || rawRatio === 'adaptive' ? undefined : rawRatio;
  const rawResolution = typeof data.resolution === 'string' && data.resolution.trim() ? data.resolution.trim() : undefined;
  const resolution = rawResolution !== undefined
    ? resolveCloudVideoResolution(rawResolution, capabilities)
    : undefined;
  const requestedAudio = typeof data.generateAudio === 'boolean' ? data.generateAudio : undefined;
  const dynamicAudio = resolveCloudVideoAudioParam(requestedAudio, capabilities, bareModel);
  const generateAudio = dynamicAudio.value;
  return {
    model: bareModel,
    prompt,
    ...(duration !== undefined ? { duration } : {}),
    ...(ratio !== undefined ? { ratio } : {}),
    ...(resolution !== undefined ? { resolution } : {}),
    ...(generateAudio !== undefined ? { generate_audio: generateAudio } : {}),
  };
}

function normalizeHandle(handle: unknown): string {
  return typeof handle === 'string' ? handle.trim().toLowerCase() : '';
}

function classifyMediaRole(
  targetKind: string,
  targetMode: string,
  sourceKind: string,
  rawHandle: unknown,
  assignedFirstFrame: boolean,
  imageEdgeCount: number,
): StepMediaRole | null {
  const handle = normalizeHandle(rawHandle);
  const isTextTarget = targetKind === 'text' || targetKind === 'script';
  if (VIDEO_SOURCE_KINDS.has(sourceKind)) {
    // Adapt cuts preserve DAG order without importing a different scene.
    if (targetKind === 'video' && handle === 'adapt_sequence') return null;
    return targetKind === 'video' || isTextTarget ? 'video_ref' : null;
  }
  if (!IMAGE_SOURCE_KINDS.has(sourceKind)) return null;
  if (targetKind === 'image' || isTextTarget) return 'reference';
  if (targetKind !== 'video') return null;

  if (handle === 'first_frame' || handle === 'start_frame' || handle === 'firstframe' || handle === 'startframe' || handle === 'image') {
    return 'first_frame';
  }
  if (handle === 'last_frame' || handle === 'end_frame' || handle === 'lastframe' || handle === 'endframe') {
    return 'last_frame';
  }
  if (
    handle === 'ref_image'
    || handle === 'reference'
    || handle === 'reference_image'
    || handle === 'character'
    || handle === 'scene'
    || handle === 'prop'
    || handle === 'style'
  ) {
    return 'reference';
  }

  // Fallback for generic/unlabelled image -> video edges
  if (targetMode === 'reference-to-video' || targetMode === 'omni-reference') {
    return 'reference';
  }
  if (!assignedFirstFrame) return 'first_frame';
  if (targetMode === 'first-last-frame' && imageEdgeCount === 2) return 'last_frame';
  return 'reference';
}

function extractStaticAssetId(entry: unknown): string | null {
  if (typeof entry === 'string') {
    const trimmed = entry.trim().replace(/\\/g, '/');
    if (!trimmed || /^https?:\/\//i.test(trimmed) || /^data:/i.test(trimmed)) return null;
    if (trimmed.startsWith('/') || trimmed.includes('..') || trimmed.length > 256) return null;
    // Preserve relative paths (e.g. "assets/hero.png") stored in tv_project_assets, while
    // keeping bare generated UUIDs normalized when no directory prefix is present.
    if (trimmed.includes('/')) {
      return /^[A-Za-z0-9_./-]+$/.test(trimmed) ? trimmed : null;
    }
    const stripped = trimmed.replace(/\.(png|jpe?g|webp|gif|mp4|webm|mov|mp3|wav|m4a|aac|ogg)$/i, '');
    return /^[A-Za-z0-9_-]{4,128}$/.test(stripped) ? stripped : null;
  }
  if (entry && typeof entry === 'object') {
    const rec = entry as Record<string, unknown>;
    const candidate = rec.relativePath ?? rec.assetId ?? rec.id ?? rec.path;
    return extractStaticAssetId(candidate);
  }
  return null;
}

function extractStaticAssets(targetKind: string, data: Record<string, unknown>): StepStaticAsset[] {
  if (targetKind !== 'image' && targetKind !== 'video') return [];
  const out: StepStaticAsset[] = [];
  const seen = new Set<string>();
  const push = (assetId: string | null, role: StepMediaRole) => {
    if (!assetId) return;
    const key = `${role}:${assetId}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ assetId, role });
  };
  if (Array.isArray(data.inputAssets)) {
    for (const item of data.inputAssets) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const kind = String(rec.kind ?? '').toLowerCase();
      const assetId = extractStaticAssetId(rec);
      if (!assetId) continue;
      if (kind === 'video' && targetKind === 'video') {
        push(assetId, 'video_ref');
        continue;
      }
      if (kind && kind !== 'image') continue;
      const rawRole = String(rec.role ?? '').trim().toLowerCase();
      const role: StepMediaRole = targetKind === 'image'
        ? 'reference'
        : rawRole === 'end_frame' || rawRole === 'last_frame'
          ? 'last_frame'
          : rawRole === 'reference'
            ? 'reference'
            : 'first_frame';
      push(assetId, role);
    }
  }
  if (Array.isArray(data.referenceImages)) {
    for (const item of data.referenceImages) {
      push(extractStaticAssetId(item), 'reference');
    }
  }
  return out;
}

function extractEditorSubtitles(data: Record<string, unknown>): StepSubtitleCue[] | undefined {
  const timeline = data.editorTimeline && typeof data.editorTimeline === 'object'
    ? (data.editorTimeline as Record<string, unknown>)
    : undefined;
  if (timeline && timeline.burnSubtitles === false) {
    return undefined;
  }
  const raw = Array.isArray(timeline?.subtitles)
    ? timeline.subtitles
    : Array.isArray(data.subtitles)
      ? data.subtitles
      : Array.isArray(data.cues)
        ? data.cues
        : [];
  const cues: StepSubtitleCue[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const hasSeconds = typeof rec.startSec === 'number' || typeof rec.endSec === 'number';
    const start = hasSeconds
      ? Math.round(Number(rec.startSec) * 1000)
      : Math.round(Number(rec.start ?? rec.startMs));
    const end = hasSeconds
      ? Math.round(Number(rec.endSec) * 1000)
      : Math.round(Number(rec.end ?? rec.endMs));
    const text = typeof rec.text === 'string' ? rec.text.trim() : '';
    if (Number.isInteger(start) && start >= 0 && Number.isInteger(end) && end > start && text) {
      cues.push({ start, end, text: text.slice(0, 4096) });
    }
  }
  return cues.length > 0 ? cues : undefined;
}

function sortEditorSources(sources: string[], nodes: Map<string, CanvasNode>): string[] {
  return [...sources].sort((a, b) => {
    const na = nodes.get(a);
    const nb = nodes.get(b);
    if (!na || !nb) return 0;
    return compareStitchSourceNodes(
      { id: a, type: na.type, position: na.position, data: na.data as Record<string, unknown> | undefined },
      { id: b, type: nb.type, position: nb.position, data: nb.data as Record<string, unknown> | undefined },
    );
  });
}

export { isRenderableEditorNode };

function audioKind(mode: string, model: string, data?: Record<string, unknown>) {
  const explicitTrackKind = String(
    data?.audioTrackKind ?? data?.trackKind ?? data?.kind ?? data?.role ?? '',
  ).trim().toLowerCase();
  if (explicitTrackKind === 'sfx' || explicitTrackKind === 'sound-effect' || explicitTrackKind === 'sound-effects' || explicitTrackKind === 'sound_effect' || explicitTrackKind === 'sound_effects') {
    return 'sfx';
  }
  if (explicitTrackKind === 'bgm' || explicitTrackKind === 'music' || explicitTrackKind === 'score') {
    return 'music';
  }
  if (explicitTrackKind === 'vo' || explicitTrackKind === 'voiceover' || explicitTrackKind === 'tts' || explicitTrackKind === 'dialogue' || explicitTrackKind === 'narration' || explicitTrackKind === 'speech') {
    return 'tts';
  }
  if (mode === 'text-to-sfx' || mode === 'sfx' || /sfx|sound[-_]?effect/i.test(model)) return 'sfx';
  if (mode === 'text-to-music' || /music|suno|(?:^|[-_/])udio(?:[-_/]|$)/i.test(model)) return 'music';
  return 'tts';
}

export function isSpeechNode(node: CanvasNode): boolean {
  if (!node?.data) return false;
  const data = node.data as Record<string, unknown>;
  return String(node.type ?? data.nodeType).trim().toLowerCase() === 'audio'
    && audioKind(String(data.mode ?? '').trim().toLowerCase(), normalizeCloudMediaModel(String(data.model)), data) === 'tts';
}

const STAGE_DIRECTION_HINT_RE =
  /(?:男声|女声|老者|少年|少女|反派|低沉|苍老|沙哑|温柔|冷静|悲伤|愤怒|激动|颤抖|耳语|低语|说书|旁白|播音|语速|气口|停顿|语气|情绪|古韵|声线|音色|voice|tone|whisper|narrator|slow|fast|calm|angry|sad|elder|deep|warm|dramatic)/i;

/**
 * Strips leading stage/voice acting directions from TTS text so speech models never read
 * prompt instructions out loud (OPEND-8742). Leaves pure dialogue untouched.
 */
export function sanitizeSpokenTtsText(rawText: string): string {
  let text = rawText.trim();
  if (!text) return '';

  // 1. Strip explicit metadata header lines like "音色：苍老男声\n情绪：悲壮\n台词：..."
  const lines = text.split(/\r?\n/);
  const keptLines: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const labelMatch = /^(?:音色|声线|声音|语气|情绪|语速|风格|指导|舞台指导|voice|style|tone|emotion|delivery|direction|instructions?)\s*[:：]\s*(.+)$/i.exec(line);
    if (labelMatch) continue;
    const dialogueMatch = /^(?:台词|旁白|正文|念白|口播|对白|dialogue|text|spoken)\s*[:：]\s*(.+)$/i.exec(line);
    if (dialogueMatch) {
      keptLines.push(dialogueMatch[1].trim());
      continue;
    }
    keptLines.push(line);
  }
  if (keptLines.length > 0) {
    text = keptLines.join('\n').trim();
  }

  // 2. Strip repeated leading bracketed stage directions: 【...】 / [...] / （...） / (...)
  for (let pass = 0; pass < 4; pass++) {
    const bracketMatch = /^(?:【([^】]{1,120})】|\[([^\]]{1,120})\]|（([^）]{1,120})）|\(([^)]{1,120})\))\s*[:：—–-]?\s*/.exec(text);
    if (!bracketMatch) break;
    const inside = (bracketMatch[1] ?? bracketMatch[2] ?? bracketMatch[3] ?? bracketMatch[4] ?? '').trim();
    const rest = text.slice(bracketMatch[0].length).trim();
    if (!rest) break;
    if (STAGE_DIRECTION_HINT_RE.test(inside) || bracketMatch[1] !== undefined || bracketMatch[2] !== undefined) {
      text = rest;
      continue;
    }
    break;
  }

  // 3. Strip leading "角色（声音指导）：台词" or "苍老男声说书，语速缓慢：台词" prefixes when followed by spoken text.
  const speakerPrefix = /^([^。！？!?\n]{2,64})\s*[:：]\s*([\s\S]+)$/.exec(text);
  if (speakerPrefix) {
    const head = speakerPrefix[1].trim();
    const body = speakerPrefix[2].trim();
    if (body.length > 0 && STAGE_DIRECTION_HINT_RE.test(head)) {
      text = body;
    }
  }

  // Strip wrapping quotes if the remaining text is a single quoted line.
  const quoted = /^[“"「『]([\s\S]+)[”"」』]$/.exec(text);
  if (quoted && quoted[1].trim().length > 0) {
    text = quoted[1].trim();
  }
  return text.trim() || rawText.trim();
}

const HAN_TEXT_RE = /\p{Script=Han}/u;

function speechVoice(
  model: string,
  voiceId: unknown,
  catalog: readonly CloudCatalogModelEntry[],
  spokenText?: string,
): string {
  const requested = typeof voiceId === 'string' ? voiceId.trim() : '';
  const preferredLanguage = spokenText && HAN_TEXT_RE.test(spokenText) ? 'zh' : undefined;
  const entry = catalog.find(item => item.modality === 'audio' && item.id.replace(/^opendesign:/, '') === model);
  const voices = entry?.voices;
  const declaredDefault = entry?.defaultVoice?.trim() || undefined;
  if (voices?.length) {
    const resolved = reconcileSpeechVoiceForCatalog(requested, voices, declaredDefault, preferredLanguage)
      ?? declaredDefault
      ?? voiceOptionId(voices[0]);
    if (resolved) return resolved;
  }
  if (declaredDefault && (!requested || (/^elevenlabs[-/]/i.test(model) && /_bigtts$/i.test(requested)))) {
    return declaredDefault;
  }

  if (/^elevenlabs[-/]/i.test(model)) {
    // Rachel is the standard ElevenLabs fallback when AMR has no resolved voice list.
    return requested && !/_bigtts$/i.test(requested) && !SEMANTIC_VOICE_KEYWORDS[requested.toLowerCase()]
      ? requested
      : '21m00Tcm4TlvDq8ikWAM';
  }
  if (requested && !SEMANTIC_VOICE_KEYWORDS[requested.toLowerCase()]) return requested;
  if (/^(?:byteplus|doubao)[-/]/i.test(model)) return 'zh_female_vv_uranus_bigtts';
  throw new InvalidGraph('A supported speech voice is required for this model.');
}

// Freeze only provider inputs and dependency IDs. Never enqueue a cookie or arbitrary node metadata.
export function planSteps(
  graph: { nodes: CanvasNode[]; edges?: CanvasEdge[]; aspectRatio?: string },
  target?: string,
  catalog: readonly CloudCatalogModelEntry[] = [],
): Step[] {
  if (!Array.isArray(graph?.nodes) || !Array.isArray(graph.edges ?? [])) throw new InvalidGraph();
  const canvasAspectRatio =
    typeof graph.aspectRatio === 'string' && graph.aspectRatio.trim()
      ? graph.aspectRatio.trim()
      : undefined;
  const nodes = new Map<string, CanvasNode>();
  const incomingEdges = new Map<string, CanvasEdge[]>();
  for (const node of graph.nodes) {
    if (typeof node?.id !== 'string' || !node.id || nodes.has(node.id) || !node.data) throw new InvalidGraph();
    nodes.set(node.id, node);
    incomingEdges.set(node.id, []);
  }
  for (const edge of graph.edges ?? []) {
    if (!nodes.has(edge?.source) || !nodes.has(edge.target)) throw new InvalidGraph();
    incomingEdges.get(edge.target)!.push(edge);
  }

  const steps: Step[] = [];
  const visited = new Set<string>();
  const pending = new Set<string>();
  function visit(id: string) {
    if (visited.has(id)) return;
    const node = nodes.get(id);
    if (!node || pending.has(id)) throw new InvalidGraph();
    pending.add(id);
    const edges = incomingEdges.get(id)!;
    const uniqueSources = [...new Set(edges.map(e => e.source))];
    if (!target) uniqueSources.forEach(visit);
    pending.delete(id);
    visited.add(id);
    const data = sanitizePlanNodeData(node.data as Record<string, unknown>);
    const rawKind = String(node.type ?? data.nodeType ?? '').trim().toLowerCase();
    const isTextLike = rawKind === 'text' || rawKind === 'script';
    const hasModel = typeof data.model === 'string' && data.model.trim().length > 0;

    // First-class cloud editor stitch step (0-credit FFmpeg stitch via tv-worker-media, OPEND-8355).
    if (rawKind === 'editor') {
      const videoSources: string[] = [];
      const audioSources: string[] = [];
      const parents: string[] = [];
      for (const source of uniqueSources) {
        const input = nodes.get(source)!;
        const srcKind = String(input.type ?? (input.data as Record<string, unknown>)?.nodeType ?? '').trim().toLowerCase();
        if (VIDEO_SOURCE_KINDS.has(srcKind) || IMAGE_SOURCE_KINDS.has(srcKind)) {
          videoSources.push(source);
        } else if (AUDIO_SOURCE_KINDS.has(srcKind)) {
          audioSources.push(source);
        }
        if (!target && steps.some(s => s.nodeId === source)) {
          parents.push(source);
        }
      }
      const orderedVideos = sortEditorSources(videoSources, nodes);
      const orderedAudio = sortEditorSources(audioSources, nodes);
      if (orderedVideos.length === 0) {
        // Disconnected editor placeholder in whole-canvas runs is skipped; explicit target requires video clips.
        if (target) throw new InvalidGraph();
        return;
      }
      const subtitles = extractEditorSubtitles(data);
      const editorInputs: StepEditorInputs = {
        videoNodeIds: orderedVideos,
        audioNodeIds: orderedAudio,
        ...(subtitles ? { subtitles } : {}),
      };
      const body = JSON.stringify({
        kind: 'editor-stitch',
        videoNodeIds: orderedVideos,
        audioNodeIds: orderedAudio,
        ...(subtitles ? { subtitles } : {}),
      });
      steps.push({ nodeId: id, parents, body, modality: 'editor', editorInputs });
      return;
    }

    // Unpriced text/script/director/stage3d/note/comment/group nodes and uploaded/bound static media nodes
    // act as prompt/structure/asset sources only in whole-canvas runs.
    if (!target && !hasModel && (
      isTextLike
      || NON_EXECUTABLE_STRUCTURAL_KINDS.has(rawKind)
      || (['image', 'video', 'audio'].includes(rawKind) && hasStaticMediaPayload(data))
    )) {
      return;
    }
    if (isTextLike && !target && !uniqueSources.length && !hasModel) return;
    if (!['video', 'image', 'audio', 'text', 'script'].includes(rawKind)) {
      throw new InvalidGraph();
    }
    if (!isTextLike && !hasModel) throw new InvalidGraph();

    const parents: string[] = [];
    const prompts: string[] = [];
    const ownPrompt =
      rawKind === 'audio' && typeof data.dialogueText === 'string' && data.dialogueText.trim().length > 0
        ? data.dialogueText
        : typeof data.prompt === 'string' && data.prompt.trim().length > 0
          ? data.prompt
          : rawKind === 'audio' && typeof data.text === 'string' && data.text.trim().length > 0
            ? data.text
            : typeof data.prompt === 'string'
              ? data.prompt
              : '';
    const hasOwnPrompt = ownPrompt.trim().length > 0;
    const mode = String(data.mode ?? '').trim().toLowerCase();

    const imageSourceEdges = edges.filter(e => {
      const src = nodes.get(e.source)!;
      const srcKind = String(src.type ?? (src.data as Record<string, unknown>)?.nodeType ?? '').trim().toLowerCase();
      return IMAGE_SOURCE_KINDS.has(srcKind);
    });

    const mediaInputs: StepMediaInput[] = [];
    const seenMediaKeys = new Set<string>();
    const seenPromptSources = new Set<string>();
    const promptSourceRefs: StepPromptSourceRef[] = [];
    let hasExecutableTextSource = false;
    let assignedFirstFrame = false;

    for (const edge of edges) {
      const source = edge.source;
      const input = nodes.get(source)!;
      const srcData = input.data as Record<string, unknown>;
      const srcKind = String(input.type ?? srcData.nodeType ?? '').trim().toLowerCase();
      const handle = normalizeHandle(edge.targetHandle);

      if (TEXT_SOURCE_KINDS.has(srcKind)) {
        if (!seenPromptSources.has(source)) {
          seenPromptSources.add(source);
          // Prevent full-episode script/director narrative from polluting character/scene anchor images,
          // shot videos, or audio TTS/BGM prompts when the target node already defines its own prompt
          // (OPEND-8354, OPEND-8741), unless explicitly wired to a `prompt` or `text` handle.
          const skipFullScriptNarrative =
            (rawKind === 'audio' || rawKind === 'image' || rawKind === 'video')
            && (srcKind === 'script' || srcKind === 'director')
            && hasOwnPrompt
            && handle !== 'prompt'
            && handle !== 'text';
          if (!skipFullScriptNarrative) {
            const fallbackText = extractUpstreamPromptText(srcData);
            prompts.push(fallbackText);
            promptSourceRefs.push({ sourceNodeId: source, fallbackText });
            if ((srcKind === 'text' || srcKind === 'script') && typeof srcData.model === 'string' && srcData.model.trim().length > 0) {
              hasExecutableTextSource = true;
            }
          }
        }
        if (!target && steps.some(s => s.nodeId === source) && !parents.includes(source)) {
          parents.push(source);
        }
        continue;
      }

      const role = classifyMediaRole(rawKind, mode, srcKind, edge.targetHandle, assignedFirstFrame, imageSourceEdges.length);
      if (role) {
        if (role === 'first_frame') assignedFirstFrame = true;
        const dedupeKey = `${source}:${role}`;
        if (!seenMediaKeys.has(dedupeKey)) {
          seenMediaKeys.add(dedupeKey);
          mediaInputs.push({
            sourceNodeId: source,
            role,
            ...(handle ? { targetHandle: handle } : {}),
          });
        }
      }
      if (!target && steps.some(s => s.nodeId === source) && !parents.includes(source)) {
        parents.push(source);
      }
    }

    prompts.push(ownPrompt);
    if (
      prompts.some(value => typeof value !== 'string')
      || (data.durationSec !== undefined && (typeof data.durationSec !== 'number' || !Number.isFinite(data.durationSec)))
      || (data.duration !== undefined && (typeof data.duration !== 'number' || !Number.isFinite(data.duration)))
      || (data.aspectRatio !== undefined && typeof data.aspectRatio !== 'string')
      || (data.resolution !== undefined && typeof data.resolution !== 'string')
      || (data.generateAudio !== undefined && typeof data.generateAudio !== 'boolean')
      || (data.batchCount !== undefined && (typeof data.batchCount !== 'number' || !Number.isInteger(data.batchCount) || data.batchCount < 1 || data.batchCount > TV_MAX_BATCH_COUNT))
    ) {
      throw new InvalidGraph();
    }
    const batchCount = typeof data.batchCount === 'number' && data.batchCount > 1 ? data.batchCount : undefined;
    const batchMeta = batchCount ? { batchCount } : {};

    const joinedPrompt = prompts.filter(Boolean).join('\n');
    const legacyMapped = hasModel ? resolveKnownLegacyTemplateModelSlug(String(data.model), catalog) : undefined;
    const bareModel = hasModel
      ? (legacyMapped ?? normalizeCloudMediaModel(String(data.model)))
      : 'gemini-3.8-flash';
    const staticAssets = extractStaticAssets(rawKind, data);
    const mediaMeta = {
      ...(mediaInputs.length > 0 ? { mediaInputs } : {}),
      ...(staticAssets.length > 0 ? { staticAssets } : {}),
    };

    const promptSourcesFor = (targetField: StepPromptSources['targetField']): { promptSources?: StepPromptSources } =>
      hasExecutableTextSource && promptSourceRefs.length > 0
        ? { promptSources: { sources: promptSourceRefs, ownPrompt, targetField } }
        : {};

    if (rawKind === 'image') {
      const requestedAspectRatio =
        (typeof data.aspectRatio === 'string' && data.aspectRatio.trim() ? data.aspectRatio.trim() : undefined)
        ?? canvasAspectRatio;
      const requestedResolution = typeof data.resolution === 'string' && data.resolution.trim() ? data.resolution.trim() : undefined;
      const catalogEntry = findCatalogModel(catalog, bareModel, 'image');
      const maxInputImages =
        catalogEntry?.capabilities?.edits === false
          ? 0
          : catalogEntry?.capabilities?.maxInputImages;
      const hasInputImage = (mediaInputs.length > 0 || staticAssets.length > 0) && maxInputImages !== 0;
      const output = resolveCloudImageOutput(requestedAspectRatio, requestedResolution, catalogEntry?.capabilities, hasInputImage);
      const body = JSON.stringify({
        model: bareModel,
        prompt: joinedPrompt,
        output,
      });
      steps.push({
        nodeId: id,
        parents,
        body,
        modality: 'image',
        ...(catalogEntry?.capabilities && { quoteCapabilities: catalogEntry.capabilities }),
        ...(maxInputImages !== undefined ? { maxInputImages } : {}),
        ...batchMeta,
        ...mediaMeta,
        ...promptSourcesFor('prompt'),
      });
      return;
    }

    if (rawKind === 'audio') {
      const kind = audioKind(mode, bareModel, data);
      const spokenText = kind === 'tts' ? sanitizeSpokenTtsText(joinedPrompt) : joinedPrompt;
      const rawSpeed = typeof data.speed === 'number' && Number.isFinite(data.speed) && data.speed >= 0.5 && data.speed <= 2
        ? data.speed
        : undefined;
      const rawEmotion = typeof data.emotion === 'string' && data.emotion.trim() ? data.emotion.trim() : undefined;
      const body = kind === 'sfx'
        ? JSON.stringify({
            model: bareModel,
            parameters: {
              text: joinedPrompt,
              ...(typeof data.durationSec === 'number' && data.durationSec > 0
                ? { duration_seconds: data.durationSec }
                : {}),
            },
          })
        : kind === 'music'
          ? JSON.stringify({ model: bareModel, parameters: { prompt: joinedPrompt } })
          : JSON.stringify({
              model: bareModel,
              voice: speechVoice(bareModel, data.voiceId ?? data.voice ?? data.speakerVoice, catalog, spokenText),
              parameters: {
                text: spokenText,
                ...(rawSpeed !== undefined ? { speed: rawSpeed } : {}),
                ...(rawEmotion ? { emotion: rawEmotion } : {}),
              },
            });
      steps.push({
        nodeId: id,
        parents,
        body,
        modality: 'audio',
        ...batchMeta,
        ...promptSourcesFor(kind === 'music' ? 'audio_prompt' : 'audio_text'),
      });
      return;
    }

    if (isTextLike) {
      const body = JSON.stringify({
        model: bareModel,
        messages: [{ role: 'user', content: joinedPrompt }],
      });
      steps.push({
        nodeId: id,
        parents,
        body,
        modality: 'text',
        ...mediaMeta,
        ...promptSourcesFor('chat_user'),
      });
      return;
    }

    const videoCatalogEntry = findCatalogModel(catalog, bareModel, 'video');
    const maxInputImages = videoCatalogEntry?.capabilities?.maxInputImages;
    const rawImageRefs = [
      ...mediaInputs
        .filter(item => item.role !== 'video_ref')
        .map(item => ({ kind: 'dynamic' as const, item, role: item.role as 'first_frame' | 'last_frame' | 'reference', key: `node:${item.sourceNodeId}` })),
      ...staticAssets
        .filter(item => item.role !== 'video_ref')
        .map(item => ({ kind: 'static' as const, item, role: item.role as 'first_frame' | 'last_frame' | 'reference', key: `asset:${item.assetId}` })),
    ];
    const rawVideoRefs = [
      ...mediaInputs.filter(item => item.role === 'video_ref').map(item => ({ kind: 'dynamic' as const, item })),
      ...staticAssets.filter(item => item.role === 'video_ref').map(item => ({ kind: 'static' as const, item })),
    ];
    const reconciled = reconcileCloudVideoMediaInputs(rawImageRefs, rawVideoRefs, {
      mode,
      maxInputImages,
    });
    const finalMediaInputs: StepMediaInput[] = [
      ...reconciled.images
        .filter(r => r.kind === 'dynamic')
        .map(r => ({ ...r.item, role: r.role })),
      ...reconciled.videos
        .filter(r => r.kind === 'dynamic')
        .map(r => r.item),
    ];
    const finalStaticAssets: StepStaticAsset[] = [
      ...reconciled.images
        .filter(r => r.kind === 'static')
        .map(r => ({ ...r.item, role: r.role })),
      ...reconciled.videos
        .filter(r => r.kind === 'static')
        .map(r => r.item),
    ];
    const finalMediaMeta = {
      ...(finalMediaInputs.length > 0 ? { mediaInputs: finalMediaInputs } : {}),
      ...(finalStaticAssets.length > 0 ? { staticAssets: finalStaticAssets } : {}),
    };
    const body = JSON.stringify(
      buildCloudVideoBody(
        bareModel,
        joinedPrompt,
        data,
        reconciled.hasFrameInput,
        videoCatalogEntry?.capabilities,
        canvasAspectRatio,
      ),
    );
    steps.push({
      nodeId: id,
      parents,
      body,
      modality: 'video',
      ...(videoCatalogEntry?.capabilities && { quoteCapabilities: videoCatalogEntry.capabilities }),
      ...(mode ? { mode } : {}),
      ...(maxInputImages !== undefined ? { maxInputImages } : {}),
      ...batchMeta,
      ...finalMediaMeta,
      ...promptSourcesFor('prompt'),
    });
  }
  if (target) visit(target);
  else for (const id of nodes.keys()) visit(id);
  if (!steps.length) throw new InvalidGraph();
  return steps;
}
