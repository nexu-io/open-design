import { z } from 'zod';
import { TV_MAX_BATCH_COUNT } from '../../../../../packages/opentv-contracts/quote-scope.ts';
import { sanitizeSafeText } from '../../../../../packages/opentv-contracts/text-sanitize.ts';
import { standaloneApiPrefix } from '../../../../../packages/opentv-shared/api-prefix.ts';
import type { WorkspaceActor } from '../../../../../packages/opentv-shared/cloud-contracts.ts';
import {
  isContentPolicyCode,
  mapStatusToFailureCode,
  type CloudMonitor,
  type OpenTvCallerSource,
  type OpenTvModality,
} from '../metrics.ts';
import { Denied, id, type DeniedStatus } from './access.ts';
import {
  extractCloudModelCapabilities,
  resolveCloudImageOutput,
  resolveCloudVideoAudioParam,
  resolveCloudVideoDuration,
  resolveCloudVideoResolution,
  type CloudModelCapabilities,
} from './model-capabilities.ts';
import { adaptCanvasNodesForCloud, adaptWorkflowTemplateForCloud } from './template-models.ts';

export { adaptCanvasNodesForCloud, adaptWorkflowTemplateForCloud };

export const CREDITS_PER_USD = 10_000;

export interface DetailedMediaEstimate {
  credits: number;
  costUsd: number;
  waived: boolean;
  exact: boolean;
  concurrency?: number;
  expiresAt?: string;
}

export const node = z.looseObject({ id, type: z.string().optional(), data: z.record(z.string(), z.unknown()) });
export const edge = z.looseObject({ source: id, target: id });
export const graphSchema = z.looseObject({
  nodes: z.array(node).default([]),
  edges: z.array(edge).default([]),
});
const mediaInput = z.object({
  model: z.string().min(1).max(256),
  nodeType: z.string().optional(),
  mode: z.string().optional(),
  resolution: z.string().min(1).max(32).optional(),
  durationSec: z.number().finite().positive().max(600).transform(v => Math.max(1, Math.round(v))).optional(),
  aspectRatio: z.string().optional(),
  generateAudio: z.boolean().optional(),
  prompt: z.string().max(16_000).optional(),
  dialogueText: z.string().max(16_000).optional(),
  text: z.string().max(16_000).optional(),
  inputImages: z.number().int().min(0).max(32).optional(),
  inputVideoSeconds: z.number().int().min(0).max(3600).optional(),
  batchCount: z.number().int().min(1).max(TV_MAX_BATCH_COUNT).optional(),
});

const MAX_UPSTREAM_ERROR_BYTES = 4096;

function normalizeUpstreamCode(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const normalized = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return normalized.length >= 2 && normalized.length <= 64 ? normalized : fallback;
}

function defaultClientStatusAndCode(status: number): { status: DeniedStatus; code: string; fallbackMessage: string } {
  switch (status) {
    case 400:
      return { status: 400, code: 'MEDIA_REQUEST_INVALID', fallbackMessage: 'Media request parameters were rejected.' };
    case 401:
      // Upstream 401 on an internal-token call is a backend/service auth failure, not an end-user OIDC expiry.
      return { status: 503, code: 'MEDIA_UPSTREAM_AUTH_FAILED', fallbackMessage: 'Media service authentication is temporarily unavailable.' };
    case 402:
      return { status: 402, code: 'INSUFFICIENT_BALANCE', fallbackMessage: 'Insufficient workspace credits for media generation.' };
    case 403:
      return { status: 403, code: 'MEDIA_FORBIDDEN', fallbackMessage: 'Workspace does not have access to the requested media model.' };
    case 404:
      return { status: 404, code: 'MEDIA_MODEL_NOT_FOUND', fallbackMessage: 'Requested media model was not found.' };
    case 409:
      return { status: 409, code: 'MEDIA_CONFLICT', fallbackMessage: 'Media request conflicted with current state.' };
    case 422:
      return { status: 422, code: 'MEDIA_REQUEST_INVALID', fallbackMessage: 'Media request parameters were rejected.' };
    case 429:
      return { status: 429, code: 'MEDIA_RATE_LIMITED', fallbackMessage: 'Media service rate limit exceeded. Please retry shortly.' };
    default:
      return { status: 400, code: 'MEDIA_CLIENT_ERROR', fallbackMessage: `Media service rejected the request (HTTP ${status}).` };
  }
}

async function readBoundedErrorBody(response: Response): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < MAX_UPSTREAM_ERROR_BYTES) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      const remaining = MAX_UPSTREAM_ERROR_BYTES - total;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      total += slice.byteLength;
      if (value.byteLength >= remaining) break;
    }
  } catch {
    return '';
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function parseUpstreamErrorBody(response: Response): Promise<{ rawCode: unknown; rawMessage: string; payload: Record<string, unknown> | null }> {
  const rawText = await readBoundedErrorBody(response);
  let parsed: Record<string, unknown> | null = null;
  if (rawText.trim().startsWith('{')) {
    try {
      const json = JSON.parse(rawText);
      if (json && typeof json === 'object' && !Array.isArray(json)) {
        parsed = json as Record<string, unknown>;
      }
    } catch {
      parsed = null;
    }
  }
  const nestedError =
    parsed?.error && typeof parsed.error === 'object' && !Array.isArray(parsed.error)
      ? (parsed.error as Record<string, unknown>)
      : undefined;
  const rawCode =
    nestedError?.code
    ?? parsed?.code
    ?? parsed?.error_code
    ?? (typeof parsed?.error === 'string' ? parsed.error : undefined);
  const trimmedRaw = rawText.trimStart();
  const isRawStructuredOrHtml =
    trimmedRaw.startsWith('{') || trimmedRaw.startsWith('[') || trimmedRaw.startsWith('<');
  const rawMessage =
    (typeof nestedError?.message === 'string' && nestedError.message)
    || (typeof parsed?.message === 'string' && parsed.message)
    || (typeof parsed?.detail === 'string' && parsed.detail)
    || (Array.isArray(parsed?.issues) && typeof parsed.issues[0]?.message === 'string' && parsed.issues[0].message)
    || (typeof parsed?.error === 'string' && parsed.error)
    || (!parsed && rawText && !isRawStructuredOrHtml ? rawText : '');
  return { rawCode, rawMessage, payload: parsed };
}

async function parseUpstreamClientError(response: Response): Promise<Denied> {
  const defaults = defaultClientStatusAndCode(response.status);
  if (response.status === 401) {
    // Upstream 401 on an internal-token call is a backend auth failure; never expose raw upstream auth text/code.
    await response.body?.cancel();
    return new Denied(defaults.status, defaults.code, { detail: defaults.fallbackMessage });
  }
  const { rawCode, rawMessage } = await parseUpstreamErrorBody(response);
  const normalizedCode =
    typeof rawCode === 'string' && isContentPolicyCode(rawCode)
      ? normalizeUpstreamCode(rawCode, 'CONTENT_POLICY_VIOLATION')
      : normalizeUpstreamCode(rawCode, defaults.code);
  const code =
    response.status === 404 && (normalizedCode === 'MODEL_NOT_FOUND' || normalizedCode === 'NOT_FOUND')
      ? defaults.code
      : normalizedCode;
  const detail = sanitizeSafeText(rawMessage) || defaults.fallbackMessage;
  return new Denied(defaults.status, code, { detail });
}

async function parseUpstreamServerError(response: Response): Promise<Denied> {
  const { rawCode, rawMessage } = await parseUpstreamErrorBody(response);
  const safeCode = normalizeUpstreamCode(rawCode, '');
  const safeMessage = sanitizeSafeText(rawMessage);
  const detail = safeCode && safeMessage && !safeMessage.toUpperCase().includes(safeCode)
    ? sanitizeSafeText(`${safeCode}: ${safeMessage}`)
    : safeMessage || safeCode || undefined;
  return new Denied(503, 'MEDIA_UNAVAILABLE', detail ? { detail } : undefined);
}

const VIDEO_MODEL_RE = /happywan|seedance|kling|minimax-h3|magi|pixverse|wan\d|wan-/i;
const AUDIO_MODEL_RE = /tts|elevenlabs|music|speech|sfx|audio/i;
const TEXT_MODEL_RE = /gemini|deepseek|gpt-4|gpt-5|claude|qwen/i;

const DEFAULT_CLOUD_MODEL_ALIASES: Record<string, string> = {
  'google/gemini-3.8-flash': 'gemini-3.8-flash',
  'deepseek-ai/deepseek-v4.1-flash': 'deepseek-v4.1-flash',
  'happywan-i2v': 'happywan',
  'happywan-t2v': 'happywan',
  'happywan-flf': 'happywan',
  'happywan-ref2v': 'happywan',
  'happywan-lite': 'happywan',
  'alibaba/happywan/image-to-video': 'happywan',
  'alibaba/happywan/text-to-video': 'happywan',
  'minimax/h3/image-to-video': 'minimax-h3',
  'minimax/h3/text-to-video': 'minimax-h3',
  'minimax/h3-developer/image-to-video': 'minimax-h3',
  'minimax/h3-developer/text-to-video': 'minimax-h3',
  'sand-ai/magi-2/image-to-video': 'magi-2',
  'sand-ai/magi-2/text-to-video': 'magi-2',
  'nano-banana-3-t2i': 'nano-banana-3',
  'nano-banana-3-edit': 'nano-banana-3',
  'google/nano-banana-3/text-to-image': 'nano-banana-3',
  'google/nano-banana-3/edit': 'nano-banana-3',
  'openai/gpt-image-2.5-flare/text-to-image': 'gpt-image-2.6-flare',
  'openai/gpt-image-2.5-flare/edit': 'gpt-image-2.6-flare',
  'openai/gpt-image-2.6-flare/text-to-image': 'gpt-image-2.6-flare',
  'seedream-5.0-lite': 'seedream-5.0-flash',
  'doubao-seedance-2-5-flash': 'doubao-seedance-2-5-flash-261115',
};

export interface CloudCatalogModelEntry {
  id: string;
  name: string;
  displayName: string;
  providerId: 'opendesign-account';
  providerKind: 'opendesign-account';
  modality: 'image' | 'video' | 'audio' | 'text';
  audioSubKind?: 'tts' | 'music' | 'sfx';
  voices?: string[];
  defaultVoice?: string;
  categories: string[];
  description: string;
  supportedModes: string[];
  capabilities?: CloudModelCapabilities;
  source: 'live';
}

const cloudTextModelConfigSchema = z.array(
  z.object({
    id: z.string().trim().min(1).max(200),
    name: z.string().trim().min(1).max(120),
    displayName: z.string().trim().min(1).max(120).optional(),
    categories: z.array(z.string().trim().min(1).max(32)).optional(),
    description: z.string().max(400).optional(),
    supportedModes: z.array(z.string().trim().min(1).max(64)).optional(),
  }),
);

export function resolveCloudModelAliases(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const raw = env.OPENTV_CLOUD_MODEL_ALIASES_JSON?.trim();
  if (!raw) return DEFAULT_CLOUD_MODEL_ALIASES;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return DEFAULT_CLOUD_MODEL_ALIASES;
    const merged: Record<string, string> = { ...DEFAULT_CLOUD_MODEL_ALIASES };
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof k === 'string' && k.trim() && typeof v === 'string' && v.trim()) {
        merged[k.trim().toLowerCase()] = v.trim().replace(/^opendesign:/, '');
      }
    }
    return merged;
  } catch {
    return DEFAULT_CLOUD_MODEL_ALIASES;
  }
}

export function resolveCloudTextModels(env: NodeJS.ProcessEnv = process.env): CloudCatalogModelEntry[] {
  const raw = env.OPENTV_CLOUD_TEXT_MODELS_JSON?.trim();
  if (!raw) return DEFAULT_CLOUD_TEXT_MODELS;
  try {
    const parsed = cloudTextModelConfigSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || parsed.data.length === 0) return DEFAULT_CLOUD_TEXT_MODELS;
    return parsed.data.map(item => ({
      id: normalizeCloudMediaModel(item.id, env),
      name: item.name,
      displayName: item.displayName ?? item.name,
      providerId: 'opendesign-account',
      providerKind: 'opendesign-account' as const,
      modality: 'text' as const,
      categories: item.categories?.length ? item.categories : ['LLM'],
      description: item.description ?? '',
      supportedModes: item.supportedModes?.length ? item.supportedModes : ['chat', 'director'],
      source: 'live' as const,
    }));
  } catch {
    return DEFAULT_CLOUD_TEXT_MODELS;
  }
}

export function normalizeCloudMediaModel(raw: string, env: NodeJS.ProcessEnv = process.env): string {
  const bare = raw.trim().replace(/^opendesign:/, '');
  const aliases = resolveCloudModelAliases(env);
  return aliases[bare.toLowerCase()] ?? bare;
}

function inferModality(spec: z.infer<typeof mediaInput>, bareModel: string): 'image' | 'video' | 'audio' | 'text' {
  const nt = (spec.nodeType ?? '').trim().toLowerCase();
  if (nt === 'video' || nt === 'image' || nt === 'audio' || nt === 'text') return nt;
  if (nt === 'script') return 'text';
  const mode = (spec.mode ?? '').trim().toLowerCase();
  if (mode.includes('video')) return 'video';
  if (mode.includes('speech') || mode.includes('music') || mode.includes('sfx') || mode.includes('audio')) return 'audio';
  if (mode.includes('image')) return 'image';
  if (mode === 'chat' || mode === 'director') return 'text';
  if (TEXT_MODEL_RE.test(bareModel) && !/gpt-image/i.test(bareModel)) return 'text';
  if (spec.durationSec !== undefined && !AUDIO_MODEL_RE.test(bareModel)) return 'video';
  if (AUDIO_MODEL_RE.test(bareModel)) return 'audio';
  if (VIDEO_MODEL_RE.test(bareModel)) return 'video';
  return 'image';
}

const NON_GENERATION_AUDIO_MODEL_RE =
  /(?:^|[-_/])(?:whisper|transcrib|transcription|recognition|asr|stt|realtime)(?:[-_/]|$)|seed-audio|gpt-(?:4o-)?audio/i;

// Non-TV AMR modalities (e.g. 3D mesh generators like Hunyuan 3D 3.6, embeddings, moderation)
// must never silently fall through into OpenTV's `image` catalog and fail on `/v1/media/images/generations`.
const UNSUPPORTED_CATALOG_KIND_RE =
  /(?:^|[-_/\s])(?:3d|4d|mesh|model[_-]?3d|gaussian|splat|embedding|embed|rerank|moderation|asr|stt|transcrib|ocr|cad|vector)(?:[-_/\s]|$)/i;
const UNSUPPORTED_CATALOG_MODEL_RE =
  /(?:^|[-_/])(?:hunyuan[-_]?3d|tripo[-_]?3d|meshy|rodin[-_]?3d|trellis[-_]?3d|instantmesh|text-embedding)(?:[-_/]|$)/i;

export function resolveCatalogRowModality(
  rawKind: string,
  bareModel: string,
  textId: string,
): 'image' | 'video' | 'audio' | 'text' | null {
  const kind = rawKind.trim().toLowerCase();
  if (UNSUPPORTED_CATALOG_KIND_RE.test(kind) || UNSUPPORTED_CATALOG_MODEL_RE.test(bareModel)) {
    return null;
  }
  if (kind.includes('video')) return 'video';
  if (kind.includes('audio') || kind.includes('speech') || kind.includes('music') || kind.includes('sfx') || kind.includes('sound_effect') || kind.includes('tts')) {
    return 'audio';
  }
  if (kind.includes('text') || kind.includes('chat') || kind.includes('llm') || DEFAULT_CLOUD_TEXT_MODELS.some(model => model.id === textId)) {
    return 'text';
  }
  if (kind === '' || kind.includes('image') || kind.includes('photo') || kind.includes('picture')) {
    return 'image';
  }
  // Fail-closed on future unrecognized AMR modalities rather than misclassifying them as image generation.
  return null;
}

function catalogSpeechVoices(
  row: Record<string, unknown>,
  caps: Record<string, unknown>,
): { voices: string[]; defaultVoice?: string } {
  const schema = row.input_schema as { properties?: { voice?: { enum?: unknown; default?: unknown } } } | undefined;
  const parameters = row.parameters as { voice?: { enum?: unknown; default?: unknown } } | undefined;
  const capGroup = caps.voices && typeof caps.voices === 'object' && !Array.isArray(caps.voices)
    ? (caps.voices as { values?: unknown; default?: unknown })
    : undefined;
  let voices: string[] = [];
  for (const values of [
    schema?.properties?.voice?.enum,
    row.voices,
    Array.isArray(caps.voices) ? caps.voices : capGroup?.values,
    parameters?.voice?.enum,
  ]) {
    if (!Array.isArray(values)) continue;
    const ids = values.map(value => typeof value === 'string' ? value : value?.id ?? value?.voice_id)
      .filter((id): id is string => typeof id === 'string' && !!id.trim()).map(id => id.trim());
    if (ids.length) {
      voices = [...new Set(ids)];
      break;
    }
  }
  const preferred = schema?.properties?.voice?.default
    ?? caps.default_voice
    ?? capGroup?.default
    ?? parameters?.voice?.default;
  const declaredDefault = typeof preferred === 'string' ? preferred.trim() : '';
  const defaultVoice = declaredDefault && (!voices.length || voices.includes(declaredDefault))
    ? declaredDefault
    : undefined;
  return { voices, ...(defaultVoice ? { defaultVoice } : {}) };
}

const NON_IMAGE_3D_OPERATION_RE = /^(?:text_to_model|image_to_model|multiview_to_model|retopology|texture|uv|rig)$/i;

function isUnsupported3dCatalogRow(row: Record<string, unknown>, bare: string, kind: string): boolean {
  if (/(?:^|[-_/\s])3d(?:[-_/\s]|$)|mesh|model_3d/.test(kind)) return true;
  const endpoint = String(row.endpoint ?? row.path ?? '').trim().toLowerCase();
  if (endpoint.includes('/3d/')) return true;
  const ops = Array.isArray(row.operations)
    ? row.operations
    : Array.isArray((row.capabilities as Record<string, unknown> | undefined)?.operations)
      ? ((row.capabilities as Record<string, unknown>).operations as unknown[])
      : [];
  if (ops.some(op => typeof op === 'string' && NON_IMAGE_3D_OPERATION_RE.test(op.trim()))) return true;
  if (!kind && /(?:^|[-_/])3d(?:[-_/]|$)/i.test(bare)) return true;
  return false;
}

export function normalizeCloudCatalogRow(row: Record<string, unknown>, env: NodeJS.ProcessEnv): CloudCatalogModelEntry | null {
  if (row.enabled === false) return null;
  const rawCandidate = typeof row.model === 'string' ? row.model : typeof row.id === 'string' ? row.id : '';
  const rawModel = rawCandidate.trim();
  if (!rawModel) return null;
  const bare = rawModel.replace(/^opendesign:/, '');
  const kind = String(row.kind ?? row.modality ?? row.type ?? row.task_type ?? '').trim().toLowerCase();
  if (isUnsupported3dCatalogRow(row, bare, kind)) {
    return null;
  }
  const textId = normalizeCloudMediaModel(rawModel, env);
  const modality = resolveCatalogRowModality(kind, bare, textId);
  if (!modality) {
    return null;
  }
  // Exclude ASR / multimodal audio-understanding models (e.g. seed-audio-1.5) from audio generation catalog entries.
  if (modality === 'audio' && NON_GENERATION_AUDIO_MODEL_RE.test(bare)) {
    return null;
  }
  const audioSubKind: 'tts' | 'music' | 'sfx' | undefined =
    modality === 'audio'
      ? kind.includes('music') || /music|suno|(?:^|[-_/])udio(?:[-_/]|$)/i.test(bare)
        ? 'music'
        : kind.includes('sfx') || kind.includes('sound_effect') || /sfx|sound[-_]?effect/i.test(bare)
          ? 'sfx'
          : 'tts'
      : undefined;
  const caps = (row.capabilities && typeof row.capabilities === 'object' ? row.capabilities : {}) as Record<string, unknown>;
  const speechVoices = audioSubKind === 'tts' ? catalogSpeechVoices(row, caps) : undefined;
  const extractedCaps = extractCloudModelCapabilities(row);
  const supportsRef2vVideo =
    modality === 'video'
    && (
      (extractedCaps.maxInputImages !== undefined && extractedCaps.maxInputImages > 2)
      || caps.multi_reference === true
      || caps.reference_images === true
      || (typeof caps.max_input_videos === 'number' && caps.max_input_videos > 0)
    );
  const supportsFlfVideo =
    modality === 'video'
    && extractedCaps.maxInputImages !== undefined
    && extractedCaps.maxInputImages >= 2;
  const supportedModes =
    modality === 'video'
      ? [
          'text-to-video',
          ...(extractedCaps.maxInputImages === 0 ? [] : ['image-to-video']),
          ...(supportsFlfVideo ? ['first-last-frame'] : []),
          ...(supportsRef2vVideo ? ['reference-to-video'] : []),
        ]
      : modality === 'audio'
        ? audioSubKind === 'music'
          ? ['text-to-music']
          : audioSubKind === 'sfx'
            ? ['text-to-sfx']
            : ['text-to-speech']
        : modality === 'text'
          ? ['chat', 'director']
          : ['text-to-image', 'image-to-image'];
  const mergedCapabilities = speechVoices && (speechVoices.voices.length > 0 || speechVoices.defaultVoice)
    ? {
        ...extractedCaps,
        ...(speechVoices.voices.length > 0 ? { voices: speechVoices.voices } : {}),
        ...(speechVoices.defaultVoice ? { defaultVoice: speechVoices.defaultVoice } : {}),
      }
    : extractedCaps;
  return {
    id: modality === 'text' ? textId : `opendesign:${bare}`,
    name: String(row.display_name ?? row.name ?? bare),
    displayName: String(row.display_name ?? row.name ?? bare),
    providerId: 'opendesign-account',
    providerKind: 'opendesign-account' as const,
    modality,
    ...(audioSubKind ? { audioSubKind } : {}),
    ...(speechVoices ? { voices: speechVoices.voices, ...(speechVoices.defaultVoice ? { defaultVoice: speechVoices.defaultVoice } : {}) } : {}),
    categories: [modality.toUpperCase()],
    description: typeof row.description === 'string' ? row.description : '',
    supportedModes,
    capabilities: mergedCapabilities,
    source: 'live',
  };
}

const DEFAULT_CLOUD_TEXT_MODELS: CloudCatalogModelEntry[] = [
  {
    id: 'gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    displayName: 'Gemini 3.8 Flash',
    providerId: 'opendesign-account',
    providerKind: 'opendesign-account' as const,
    modality: 'text' as const,
    categories: ['LLM', 'FAST'],
    description: 'Fast cloud multimodal reasoning and script generation.',
    supportedModes: ['chat', 'director'],
    source: 'live',
  },
  {
    id: 'deepseek-v4.1-flash',
    name: 'DeepSeek V4.1 Flash',
    displayName: 'DeepSeek V4.1 Flash',
    providerId: 'opendesign-account',
    providerKind: 'opendesign-account' as const,
    modality: 'text' as const,
    categories: ['LLM', 'FAST', 'CHINESE'],
    description: 'Fast Chinese & English storyboard and dialogue LLM.',
    supportedModes: ['chat', 'director'],
    source: 'live',
  },
];

export function hasCloudMediaModels(catalog: readonly CloudCatalogModelEntry[] | undefined): boolean {
  return Boolean(
    catalog?.some(
      (entry) => entry.modality === 'image' || entry.modality === 'video' || entry.modality === 'audio',
    ),
  );
}

const DEFAULT_AMR_REQUEST_TIMEOUT_MS = 15_000;
const TRANSIENT_AMR_RETRY_DELAY_MS = 250;

function resolveAmrRequestTimeoutMs(env: NodeJS.ProcessEnv): number {
  const parsed = Number(env.OPENTV_AMR_TIMEOUT_MS);
  if (Number.isFinite(parsed) && parsed >= 3_000 && parsed <= 60_000) {
    return Math.floor(parsed);
  }
  return DEFAULT_AMR_REQUEST_TIMEOUT_MS;
}

export interface PreparedMediaEstimateSpec {
  modality: 'image' | 'video' | 'audio' | 'text';
  bareModel: string;
  batchCount: number;
  amrBody: Record<string, unknown> | null;
  cacheKey: string;
}

function coercePositiveRoundedDuration(raw: unknown): number | undefined {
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

function preprocessMediaEstimateInput(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const cleaned: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  for (const key of [
    'nodeType',
    'mode',
    'resolution',
    'durationSec',
    'duration',
    'aspectRatio',
    'generateAudio',
    'prompt',
    'dialogueText',
    'text',
    'inputImages',
    'inputVideoSeconds',
    'batchCount',
  ]) {
    if (cleaned[key] === null) {
      delete cleaned[key];
    }
  }
  const normalizedDurationSec = coercePositiveRoundedDuration(cleaned.durationSec);
  if (normalizedDurationSec !== undefined) {
    cleaned.durationSec = normalizedDurationSec;
  } else if (cleaned.durationSec === undefined) {
    const fallbackDuration = coercePositiveRoundedDuration(cleaned.duration);
    if (fallbackDuration !== undefined) {
      cleaned.durationSec = fallbackDuration;
    }
  }
  return cleaned;
}

/**
 * Pure SSOT builder for AMR `pricing/estimate` request bodies and exact deduplication keys.
 * Guarantees two nodes share a cached estimate if and only if their AMR payload is byte-identical.
 */
export const DEFAULT_TTS_ESTIMATE_CHARACTERS = 100;

export function prepareMediaEstimateSpec(
  data: unknown,
  env: NodeJS.ProcessEnv = process.env,
  catalogEntry?: Pick<CloudCatalogModelEntry, 'capabilities' | 'audioSubKind'>,
): PreparedMediaEstimateSpec {
  const spec = mediaInput.parse(preprocessMediaEstimateInput(data));
  const batchCount = spec.batchCount ?? 1;
  const bareModel = normalizeCloudMediaModel(spec.model, env);
  const modality = inferModality(spec, bareModel);
  if (modality === 'text') {
    return {
      modality,
      bareModel,
      batchCount,
      amrBody: null,
      cacheKey: 'text:0',
    };
  }
  const caps = catalogEntry?.capabilities;
  const normalizedRatio = spec.aspectRatio?.trim();
  const effectiveRatioInput =
    normalizedRatio && !/^(?:auto|adaptive)$/i.test(normalizedRatio) ? normalizedRatio : undefined;
  let resolution: string | undefined;
  let effectiveRatio = effectiveRatioInput;
  if (modality === 'image') {
    const resolvedImage = resolveCloudImageOutput(
      effectiveRatioInput,
      spec.resolution,
      caps,
      Boolean(spec.inputImages && spec.inputImages > 0),
    );
    resolution = resolvedImage.resolution;
    if (effectiveRatioInput) effectiveRatio = resolvedImage.aspect_ratio;
  } else if (modality === 'video') {
    const fallbackVideoRes = bareModel === 'minimax-h3' ? '768p' : '720p';
    const requestedVideoRes =
      bareModel === 'minimax-h3' && spec.resolution?.toLowerCase() === '720p' && !caps?.resolutions?.length
        ? '768p'
        : spec.resolution;
    resolution = resolveCloudVideoResolution(requestedVideoRes, caps, fallbackVideoRes);
  } else {
    resolution = spec.resolution;
  }
  const normalizedMode = (spec.mode ?? '').trim().toLowerCase();
  const isMusicModel =
    modality === 'audio'
    && (
      catalogEntry?.audioSubKind === 'music'
      || normalizedMode === 'text-to-music'
      || /music|suno|(?:^|[-_/])udio(?:[-_/]|$)/i.test(bareModel)
    );
  const isSfxModel =
    modality === 'audio'
    && !isMusicModel
    && (
      catalogEntry?.audioSubKind === 'sfx'
      || normalizedMode === 'text-to-sfx'
      || normalizedMode === 'sfx'
      || /sfx|sound[-_]?effect/i.test(bareModel)
    );
  const audioText =
    modality === 'audio'
      ? (spec.dialogueText ?? spec.prompt ?? spec.text)?.trim() || undefined
      : undefined;
  const inputCharacters =
    modality === 'audio' && !isMusicModel && !isSfxModel
      ? (audioText ? Array.from(audioText).length : DEFAULT_TTS_ESTIMATE_CHARACTERS)
      : undefined;
  const duration =
    modality === 'video'
      ? resolveCloudVideoDuration(spec.durationSec ?? 5, caps)
      : isMusicModel || isSfxModel
        ? (spec.durationSec ?? 5)
        : spec.durationSec;
  const resolvedVideoAudio =
    modality === 'video' ? resolveCloudVideoAudioParam(spec.generateAudio, caps, bareModel) : undefined;
  const effectiveVideoAudio =
    modality === 'video'
      ? (resolvedVideoAudio?.handled ? resolvedVideoAudio.value : spec.generateAudio)
      : undefined;
  const amrBody: Record<string, unknown> = {
    mode: 'exact',
    model: bareModel,
    ...(resolution ? { resolution } : {}),
    ...(effectiveRatio ? { ratio: effectiveRatio } : {}),
    ...((modality === 'video' || modality === 'audio') && duration ? { duration } : {}),
    ...(modality === 'image' && resolution ? { size: resolution } : {}),
    ...(modality === 'video' && effectiveVideoAudio !== undefined
      ? { audio: effectiveVideoAudio ? 'on' : 'off' }
      : {}),
    ...(spec.inputImages && spec.inputImages > 0 ? { input_images: spec.inputImages } : {}),
    ...(modality === 'video' && spec.inputVideoSeconds && spec.inputVideoSeconds > 0
      ? { has_video_input: true, input_video_seconds: spec.inputVideoSeconds }
      : {}),
    ...(inputCharacters ? { input_characters: inputCharacters } : {}),
  };
  return {
    modality,
    bareModel,
    batchCount,
    amrBody,
    cacheKey: JSON.stringify(amrBody),
  };
}

export function mediaRequest(
  env: NodeJS.ProcessEnv,
  request = fetch,
  monitor?: Pick<CloudMonitor, 'recordMultimodal'> & Partial<Pick<CloudMonitor, 'logMultimodalFailure'>>,
  callerSource: OpenTvCallerSource = 'web',
) {
  const timeoutMs = resolveAmrRequestTimeoutMs(env);
  async function call<T = any>(
    actor: WorkspaceActor,
    path: string,
    body?: object,
    modality?: OpenTvModality,
    parse?: (raw: unknown) => T,
  ): Promise<T> {
    const origin = new URL(env.AMR_API_INTERNAL_URL!);
    if (
      origin.href !== origin.origin + '/' ||
      !env.AMR_INTERNAL_TOKEN ||
      !['https:', 'http:'].includes(origin.protocol)
    )
      throw new Denied(503, 'INVALID_AMR');
    const isIdempotentReadOrEstimate = !body || path === 'pricing/estimate';
    const maxAttempts = isIdempotentReadOrEstimate ? 2 : 1;
    let response: Response | undefined;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const appUserId = typeof actor.appUserId === 'string' ? actor.appUserId.trim() : '';
        response = await request(new URL(standaloneApiPrefix + '/v1/media/' + path, origin), {
          method: body ? 'POST' : 'GET',
          body: body ? JSON.stringify(body) : undefined,
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
          headers: {
            'x-internal-token': env.AMR_INTERNAL_TOKEN,
            'x-workspace-team-id': actor.workspaceId,
            'x-vela-workspace-id': actor.workspaceId,
            'x-workspace-member-id': actor.memberId,
            'x-workspace-role': actor.role,
            ...(appUserId && actor.workspaceId && actor.memberId
              ? { 'x-vela-product-app-user-id': appUserId }
              : {}),
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
        });
      } catch (error) {
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, TRANSIENT_AMR_RETRY_DELAY_MS));
          continue;
        }
        const isTimeout = error instanceof Error && error.name === 'TimeoutError';
        if (modality) {
          const failureCode = isTimeout ? 'timeout' : 'upstream_error';
          monitor?.recordMultimodal({
            callerSource,
            modality,
            outcome: 'error',
            failureCode,
          });
          monitor?.logMultimodalFailure?.({
            event: 'multimodal_upstream_failure',
            callerSource,
            modality,
            failureCode,
            upstreamErrorCode: isTimeout ? 'upstream_timeout' : 'media_unavailable',
            attempt,
            workspaceId: actor.workspaceId,
          });
        }
        throw new Denied(503, 'MEDIA_UNAVAILABLE');
      }
      if (
        attempt < maxAttempts
        && (response.status === 502 || response.status === 503 || response.status === 504)
      ) {
        await response.body?.cancel().catch(() => {});
        await new Promise((r) => setTimeout(r, TRANSIENT_AMR_RETRY_DELAY_MS));
        continue;
      }
      break;
    }
    if (!response) throw new Denied(503, 'MEDIA_UNAVAILABLE');
    if (response.status !== 200) {
      if (response.status === 402 && path === 'pricing/estimate') {
        const { rawCode, rawMessage } = await parseUpstreamErrorBody(response);
        const normalizedCode = normalizeUpstreamCode(rawCode, '');
        if (modality) {
          const failureCode = normalizedCode === 'INSUFFICIENT_BALANCE' ? 'insufficient_balance' : 'service_unavailable';
          monitor?.recordMultimodal({
            callerSource,
            modality,
            outcome: 'error',
            failureCode,
          });
          monitor?.logMultimodalFailure?.({
            event: 'multimodal_upstream_failure',
            callerSource,
            modality,
            failureCode,
            upstreamErrorCode: normalizedCode || 'MEDIA_UNAVAILABLE',
            httpStatus: response.status,
            workspaceId: actor.workspaceId,
          });
        }
        if (normalizedCode === 'INSUFFICIENT_BALANCE') {
          const safeMsg = sanitizeSafeText(rawMessage);
          throw new Denied(402, 'INSUFFICIENT_BALANCE', safeMsg ? { detail: safeMsg } : undefined);
        }
        const safeMsg = sanitizeSafeText(rawMessage);
        throw new Denied(503, 'MEDIA_UNAVAILABLE', safeMsg ? { detail: safeMsg } : undefined);
      }
      const denied =
        response.status >= 400 && response.status < 500
          ? await parseUpstreamClientError(response)
          : await parseUpstreamServerError(response);
      if (modality) {
        const failureCode = mapStatusToFailureCode(denied.status, denied.message);
        monitor?.recordMultimodal({
          callerSource,
          modality,
          outcome: 'error',
          failureCode,
        });
        monitor?.logMultimodalFailure?.({
          event: 'multimodal_upstream_failure',
          callerSource,
          modality,
          failureCode,
          upstreamErrorCode: denied.message,
          httpStatus: response.status,
          workspaceId: actor.workspaceId,
        });
      }
      throw denied;
    }
    let raw: unknown;
    try {
      raw = await response.json();
    } catch {
      if (modality) {
        monitor?.recordMultimodal({
          callerSource,
          modality,
          outcome: 'error',
          failureCode: 'upstream_error',
        });
        monitor?.logMultimodalFailure?.({
          event: 'multimodal_upstream_failure',
          callerSource,
          modality,
          failureCode: 'upstream_error',
          upstreamErrorCode: 'MEDIA_UPSTREAM_INVALID',
          httpStatus: response.status,
          workspaceId: actor.workspaceId,
        });
      }
      throw new Denied(503, 'MEDIA_UPSTREAM_INVALID');
    }
    if (!parse) {
      if (modality) {
        monitor?.recordMultimodal({ callerSource, modality, outcome: 'ok', failureCode: 'none' });
      }
      return raw as T;
    }
    let parsed: T;
    try {
      parsed = parse(raw);
    } catch (error) {
      if (error instanceof Denied) {
        if (modality) {
          const failureCode = mapStatusToFailureCode(error.status, error.message);
          monitor?.recordMultimodal({
            callerSource,
            modality,
            outcome: 'error',
            failureCode,
          });
          monitor?.logMultimodalFailure?.({
            event: 'multimodal_upstream_failure',
            callerSource,
            modality,
            failureCode,
            upstreamErrorCode: error.message,
            httpStatus: response.status,
            workspaceId: actor.workspaceId,
          });
        }
        throw error;
      }
      if (modality) {
        monitor?.recordMultimodal({
          callerSource,
          modality,
          outcome: 'error',
          failureCode: 'upstream_error',
        });
        monitor?.logMultimodalFailure?.({
          event: 'multimodal_upstream_failure',
          callerSource,
          modality,
          failureCode: 'upstream_error',
          upstreamErrorCode: 'MEDIA_UPSTREAM_INVALID',
          httpStatus: response.status,
          workspaceId: actor.workspaceId,
        });
      }
      throw new Denied(503, 'MEDIA_UPSTREAM_INVALID');
    }
    if (modality) {
      monitor?.recordMultimodal({ callerSource, modality, outcome: 'ok', failureCode: 'none' });
    }
    return parsed;
  }
  return call;
}

export function media(
  env: NodeJS.ProcessEnv,
  request = fetch,
  monitor?: Pick<CloudMonitor, 'recordMultimodal'> & Partial<Pick<CloudMonitor, 'logMultimodalFailure'>>,
  callerSource: OpenTvCallerSource = 'web',
) {
  const call = mediaRequest(env, request, monitor, callerSource);
  async function estimatePreparedDetailed(
    actor: WorkspaceActor,
    prepared: PreparedMediaEstimateSpec,
  ): Promise<DetailedMediaEstimate> {
    if (prepared.modality === 'text' || !prepared.amrBody) {
      return { credits: 0, costUsd: 0, waived: true, exact: true };
    }
    return call(actor, 'pricing/estimate', prepared.amrBody, 'estimate', (raw) => {
      const price = (raw && typeof raw === 'object' ? raw : null) as
        | {
            exact?: unknown;
            range?: unknown;
            credits?: unknown;
            quote_expires_at?: unknown;
            concurrency?: unknown;
            waiver_concurrency?: unknown;
            membership_concurrency?: unknown;
          }
        | null;
      // 0-credit waivers strictly require exact=true; positive single-point AMR estimates
      // (exact=false, range=false, integer credits > 0) are accepted per media-estimate.ts.
      const validZeroWaiver = Boolean(price && price.exact === true && !price.range && price.credits === 0);
      const validPaidQuote = Boolean(
        price && !price.range && typeof price.credits === 'number' && Number.isSafeInteger(price.credits) && price.credits > 0,
      );
      if (!validZeroWaiver && !validPaidQuote) {
        throw new Denied(409, 'EXACT_PRICE_REQUIRED');
      }
      const credits = price!.credits as number;
      const rawConcurrency = price?.concurrency ?? price?.waiver_concurrency ?? price?.membership_concurrency;
      const concurrency =
        typeof rawConcurrency === 'number' && Number.isSafeInteger(rawConcurrency) && rawConcurrency > 0
          ? rawConcurrency
          : undefined;
      const expiresAt = typeof price?.quote_expires_at === 'string' ? price.quote_expires_at : undefined;
      return {
        credits,
        costUsd: credits / CREDITS_PER_USD,
        waived: validZeroWaiver,
        exact: price?.exact === true,
        ...(concurrency !== undefined ? { concurrency } : {}),
        ...(expiresAt ? { expiresAt } : {}),
      };
    });
  }
  async function estimatePreparedUnit(
    actor: WorkspaceActor,
    prepared: PreparedMediaEstimateSpec,
  ): Promise<bigint> {
    const detailed = await estimatePreparedDetailed(actor, prepared);
    return BigInt(detailed.credits);
  }
  return {
    async models(actor: WorkspaceActor) {
      return call(actor, 'models?include_audio=true', undefined, 'catalog', (raw) => {
        const record = (raw && typeof raw === 'object' ? raw : {}) as { models?: unknown };
        return z.array(z.object({ model: z.string(), kind: z.string() })).parse(record.models);
      });
    },
    async catalog(actor: WorkspaceActor) {
      // AMR resolves dynamic speech voices into input_schema.properties.voice.enum only with expand=schema.
      return call(actor, 'models?include_audio=true&expand=schema', undefined, 'catalog', (raw) => {
        const record = (raw && typeof raw === 'object' ? raw : null) as { models?: unknown } | null;
        if (!record || !Array.isArray(record.models)) {
          throw new Error('Malformed AMR catalog payload');
        }
        const models = new Map(resolveCloudTextModels(env).map(model => [model.id, model]));
        for (const item of record.models) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) {
            throw new Error('Malformed AMR catalog row');
          }
          const row = item as Record<string, unknown>;
          const rawCandidate = typeof row.model === 'string' ? row.model : typeof row.id === 'string' ? row.id : '';
          if (!rawCandidate.trim()) {
            throw new Error('Malformed AMR catalog row');
          }
          const model = normalizeCloudCatalogRow(row, env);
          if (model && !models.has(model.id)) models.set(model.id, model);
        }
        return [...models.values()];
      });
    },
    prepareEstimate(data: unknown, catalogEntry?: Pick<CloudCatalogModelEntry, 'capabilities'>) {
      return prepareMediaEstimateSpec(data, env, catalogEntry);
    },
    async estimateDetailed(
      actor: WorkspaceActor,
      data: unknown,
      catalogEntry?: Pick<CloudCatalogModelEntry, 'capabilities'>,
    ) {
      const prepared = prepareMediaEstimateSpec(data, env, catalogEntry);
      return estimatePreparedDetailed(actor, prepared);
    },
    async estimateUnit(
      actor: WorkspaceActor,
      data: unknown,
      catalogEntry?: Pick<CloudCatalogModelEntry, 'capabilities'>,
    ) {
      const prepared = prepareMediaEstimateSpec(data, env, catalogEntry);
      return estimatePreparedUnit(actor, prepared);
    },
    async estimate(
      actor: WorkspaceActor,
      data: unknown,
      catalogEntry?: Pick<CloudCatalogModelEntry, 'capabilities'>,
    ) {
      const prepared = prepareMediaEstimateSpec(data, env, catalogEntry);
      const unitCost = await estimatePreparedUnit(actor, prepared);
      return unitCost * BigInt(prepared.batchCount);
    },
  };
}
export type Media = ReturnType<typeof media>;
