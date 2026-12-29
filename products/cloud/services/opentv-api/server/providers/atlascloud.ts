import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { currentGeneration } from '../generation-tracking.ts';
import { appendTextPath } from './text-url.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { getSpeechVoices } from '../../../../packages/opentv-shared/model-capabilities.ts';
import { atlasUpscaler } from '../../../../packages/opentv-shared/atlas-upscaler.ts';
import { formatMediaInputDiagnostics, NodeValidationError } from '../../../../packages/opentv-shared/node-validation.ts';
import { validateProviderMediaInput } from '../media/validate-media.ts';
import {
  audioPrice,
  CURATED_MODELS,
  findCuratedModel,
  resolveModelAlias,
  validUpscaleSpec,
} from '../../../../packages/opentv-shared/model-presets.ts';
import type {
  CostTier,
  ModelDescriptor,
  ModelModality,
  ModelParamSpec,
  ProviderTestResult,
} from '../../../../packages/opentv-shared/types.ts';
import { buildProviderConnectionFailure } from '../../../../packages/opentv-shared/provider-errors.ts';

export const ATLASCLOUD_USER_AGENT = 'OpenTV/1.0';
export const DEFAULT_ATLASCLOUD_BASE_URL = 'https://api.atlascloud.ai';

const CATALOG_CACHE_TTL_MS = 15 * 60_000;
const SCHEMA_CACHE_TTL_MS = 60 * 60_000;
const DEFAULT_IMAGE_TIMEOUT_MS = 180_000;
const DEFAULT_VIDEO_TIMEOUT_MS = 300_000;
const DEFAULT_AUDIO_TIMEOUT_MS = 180_000;
const DEFAULT_POLL_INTERVAL_MS = 3_000;

export interface AtlasCloudModelSchemaProperty {
  type?: string;
  required?: boolean;
  enum?: Array<string | number>;
  default?: string | number | boolean;
  description?: string;
  minimum?: number;
  maximum?: number;
}

type AtlasCatalogCache = {
  baseUrl: string;
  fetchedAt: number;
  models: ModelDescriptor[];
  schemaUrls: Map<string, string>;
};

let catalogCache: AtlasCatalogCache | null = null;
const schemaCache = new Map<
  string,
  { fetchedAt: number; properties: Record<string, AtlasCloudModelSchemaProperty> }
>();

export function clearAtlasCloudCaches(): void {
  catalogCache = null;
  schemaCache.clear();
}

function atlasHeaders(apiKey?: string, extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': ATLASCLOUD_USER_AGENT,
    ...extra,
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

function withTimeoutSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
}

function inferModality(rawType: unknown, categories: string[], modelId: string): ModelModality | null {
  const typeStr = typeof rawType === 'string' ? rawType.trim().toLowerCase() : '';
  if (typeStr === 'text' || typeStr === 'llm' || typeStr === 'chat') return 'text';
  if (typeStr === 'image') return 'image';
  if (typeStr === 'video') return 'video';
  if (typeStr === 'audio' || typeStr === 'speech' || typeStr === 'music') return 'audio';

  const joined = [...categories, modelId].join(' ').toLowerCase();
  if (/text-to-speech|text-to-music|text-to-sound|text-to-audio|tts|sfx|music/.test(joined)) return 'audio';
  if (/image-to-video|text-to-video|reference-to-video|video/.test(joined)) return 'video';
  if (/text-to-image|image-to-image|edit|inpaint/.test(joined)) return 'image';
  if (/llm|chat|completions|codex|deepseek|claude|gemini/.test(joined)) return 'text';
  return null;
}

function deriveCostTier(modality: ModelModality, priceUsd?: number): CostTier {
  if (priceUsd === undefined) return 'standard';
  if (modality === 'video') {
    if (priceUsd <= 0.05) return 'budget-10x';
    if (priceUsd >= 0.11) return 'flagship';
    return 'standard';
  }
  if (modality === 'image') {
    if (priceUsd <= 0.02) return 'budget-10x';
    if (priceUsd >= 0.06) return 'flagship';
    return 'standard';
  }
  if (modality === 'audio') {
    if (priceUsd <= 0.02) return 'budget-10x';
    if (priceUsd >= 0.08) return 'flagship';
    return 'standard';
  }
  if (priceUsd <= 0.3) return 'budget-10x';
  if (priceUsd >= 2.0) return 'flagship';
  return 'standard';
}

function formatPriceLabel(priceUsd: number | undefined, priceUnit: ModelDescriptor['priceUnit']): string | undefined {
  if (priceUsd === undefined || !Number.isFinite(priceUsd)) return undefined;
  switch (priceUnit) {
    case 'second':
      return `$${priceUsd.toFixed(3)}/s`;
    case 'image':
      return `$${priceUsd.toFixed(3)}/张`;
    case '1m-tokens':
      return `$${priceUsd.toFixed(2)}/1M tok`;
    case '1k-chars':
      return `$${priceUsd.toFixed(3)}/1K chars`;
    case 'character':
      return `$${priceUsd}/char`;
    default:
      return `$${priceUsd.toFixed(3)}/次`;
  }
}

function parseAtlasPrice(
  raw: Record<string, unknown>,
  modality: ModelModality,
): { priceUsd?: number; priceUnit?: ModelDescriptor['priceUnit'] } {
  const priceObj = raw.price as Record<string, unknown> | undefined;
  const actual = (priceObj?.actual ?? priceObj?.origin) as Record<string, unknown> | undefined;
  if (!actual || typeof actual !== 'object') return {};

  const num = (val: unknown): number | undefined => {
    const parsed = typeof val === 'number' ? val : typeof val === 'string' ? Number.parseFloat(val) : NaN;
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  };

  if (modality === 'text') {
    const input = num(actual.input_price);
    const output = num(actual.output_price);
    const base = num(actual.base_price);
    const priceUsd = input !== undefined ? input : base !== undefined ? base : output;
    return priceUsd !== undefined ? { priceUsd, priceUnit: '1m-tokens' } : {};
  }

  if (modality === 'audio') {
    const value = actual.base_price;
    const valid = typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()));
    return valid && typeof actual.unit === 'string' ? audioPrice(Number(value), actual.unit) : {};
  }
  const basePrice = num(actual.base_price);
  if (basePrice === undefined) return {};

  const rawUnit = typeof actual.unit === 'string' ? actual.unit.toLowerCase() : '';
  let priceUnit: ModelDescriptor['priceUnit'] = 'request';
  if (rawUnit.includes('second')) priceUnit = 'second';
  else if (rawUnit.includes('image')) priceUnit = 'image';
  else if (rawUnit.includes('char')) priceUnit = '1k-chars';
  else if (modality === 'video') priceUnit = 'second';
  else if (modality === 'image') priceUnit = 'image';

  return { priceUsd: basePrice, priceUnit };
}

function normalizeAtlasRow(raw: Record<string, unknown>): {
  descriptor: ModelDescriptor;
  schemaUrl?: string;
} | null {
  const id = typeof raw.model === 'string' ? raw.model.trim() : '';
  if (!id) return null;
  if (raw.deprecated === true || raw.removed === true) return null;

  const categories = Array.isArray(raw.categories)
    ? raw.categories.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
    : [];
  const tags = Array.isArray(raw.tags)
    ? raw.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    : [];
  const allCategories = [...new Set([...categories, ...tags])];

  const modality = inferModality(raw.type, allCategories, id);
  if (!modality) return null;

  const curated = CURATED_MODELS.find((m) => m.id === id);
  const parsedPrice = parseAtlasPrice(raw, modality);
  const presetPrice = modality === 'audio' ? undefined : curated;
  const priceUsd = presetPrice?.priceUsd ?? parsedPrice.priceUsd;
  const priceUnit = presetPrice?.priceUnit ?? parsedPrice.priceUnit;
  const costTier = curated?.costTier ?? deriveCostTier(modality, priceUsd);
  const priceLabel = presetPrice?.priceLabel ?? formatPriceLabel(priceUsd, priceUnit);

  const displayName =
    curated?.displayName ||
    (typeof raw.displayName === 'string' && raw.displayName.trim()) ||
    id;
  const name =
    curated?.name ||
    (typeof raw.displayName === 'string' && raw.displayName.trim()) ||
    id;
  const description =
    curated?.description ||
    (typeof raw.profile === 'string' && raw.profile.trim().slice(0, 400)) ||
    undefined;

  const lowerJoin = `${id} ${allCategories.join(' ')} ${description ?? ''}`.toLowerCase();
  const supportsFirstLastFrame =
    curated?.supportsFirstLastFrame ??
    (/first[-_ ]?last|last_image|end_image/.test(lowerJoin) ||
      id.includes('seedance-2.5') ||
      id.includes('kling-v3.0-pro') ||
      id.includes('h3-max'));
  const supportsReferenceImages =
    curated?.supportsReferenceImages ??
    (/reference[-_ ]?to|edit|inpaint|character-consistency/.test(lowerJoin) ||
      id.includes('/edit') ||
      id.includes('reference-to-video'));
  const supportsAudioOutput =
    curated?.supportsAudioOutput ??
    (/audio-sync|generated audio|with audio/.test(lowerJoin) ||
      id.includes('seedance-2.5') ||
      id.includes('happywan'));

  const supportedModes =
    curated?.supportedModes ??
    (allCategories.length
      ? allCategories
          .map((c) => c.toLowerCase())
          .filter((c) => c.includes('-to-') || c === 'edit' || c === 'llm')
      : undefined);

  const descriptor: ModelDescriptor = {
    id,
    name,
    displayName,
    providerId: 'atlascloud',
    providerKind: 'atlascloud',
    modality,
    categories: curated?.categories?.length ? curated.categories : allCategories,
    ...(description ? { description } : {}),
    costTier,
    ...(priceUsd !== undefined ? { priceUsd } : {}),
    ...(priceUnit ? { priceUnit } : {}),
    ...(priceLabel ? { priceLabel } : {}),
    ...(supportedModes?.length ? { supportedModes } : {}),
    ...(curated?.defaultParams ? { defaultParams: curated.defaultParams } : {}),
    ...(curated?.capabilities ? { capabilities: curated.capabilities } : {}),
    ...(curated?.paramSpecs ? { paramSpecs: curated.paramSpecs } : {}),
    ...(curated?.aliases ? { aliases: curated.aliases } : {}),
    ...(supportsAudioOutput ? { supportsAudioOutput: true } : {}),
    ...(supportsFirstLastFrame ? { supportsFirstLastFrame: true } : {}),
    ...(supportsReferenceImages ? { supportsReferenceImages: true } : {}),
    ...(curated?.featured ? { featured: true } : {}),
  };

  const schemaUrl = typeof raw.schema === 'string' && raw.schema.startsWith('https://') ? raw.schema : undefined;
  return { descriptor, schemaUrl };
}

export async function fetchAtlasCloudModels(options: {
  baseUrl?: string;
  apiKey?: string;
  forceRefresh?: boolean;
  preview?: boolean;
  signal?: AbortSignal;
  onCatalogFailure?: () => void;
} = {}): Promise<ModelDescriptor[]> {
  const baseUrl = (options.baseUrl || DEFAULT_ATLASCLOUD_BASE_URL).replace(/\/$/, '');
  const now = Date.now();
  if (
    !options.preview && !options.forceRefresh &&
    catalogCache &&
    catalogCache.baseUrl === baseUrl &&
    now - catalogCache.fetchedAt < CATALOG_CACHE_TTL_MS
  ) {
    return catalogCache.models;
  }

  const schemaUrls = new Map<string, string>();
  const merged = new Map<string, ModelDescriptor>();

  // Seed curated presets first so offline or partial fetches retain full metadata.
  for (const preset of CURATED_MODELS) {
    merged.set(preset.id, { ...preset });
  }

  try {
    const response = await fetch(`${baseUrl}/api/v1/models`, {
      method: 'GET',
      headers: atlasHeaders(options.apiKey, { Accept: 'application/json' }),
      signal: options.signal ?? AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      throw new Error(`AtlasCloud models API returned HTTP ${response.status}`);
    }
    const payload = (await response.json()) as { data?: unknown[] };
    if (!Array.isArray(payload?.data)) throw new Error('AtlasCloud model catalog unavailable');
    const rows = payload.data;

    // Rebuild map putting curated featured order first, then live catalog entries.
    const liveMap = new Map<string, ModelDescriptor>();
    for (const raw of rows) {
      if (!raw || typeof raw !== 'object') continue;
      const normalized = normalizeAtlasRow(raw as Record<string, unknown>);
      if (!normalized) continue;
      liveMap.set(normalized.descriptor.id, normalized.descriptor);
      if (normalized.schemaUrl) {
        schemaUrls.set(normalized.descriptor.id, normalized.schemaUrl);
      }
    }

    if (!options.preview) await Promise.all([...liveMap.values()].map(async model => {
      const speech = model.modality === 'audio' && isAtlasTtsModel(model.id, model.categories);
      if (!speech && !atlasUpscaler(model)) return;
      const schema = await readAtlasSchema(model.id, schemaUrls.get(model.id), options.signal, options.forceRefresh);
      liveMap.set(model.id, speech ? withSpeechSchema(model, schema) : withUpscaleSchema(model, schema));
    }));
    const ordered: ModelDescriptor[] = [];
    for (const preset of CURATED_MODELS) {
      const live = liveMap.get(preset.id);
      ordered.push(live ?? { ...preset });
      liveMap.delete(preset.id);
    }
    for (const model of liveMap.values()) {
      ordered.push(model);
    }

    if (!options.preview) catalogCache = {
      baseUrl,
      fetchedAt: Date.now(),
      models: ordered,
      schemaUrls,
    };
    return ordered;
  } catch (error) {
    options.onCatalogFailure?.();
    if (options.preview) throw error;
    if (catalogCache && catalogCache.baseUrl === baseUrl) {
      return catalogCache.models;
    }
    if (options.forceRefresh) {
      throw error;
    }
    return [...merged.values()];
  }
}

export function withSpeechSchema(
  model: ModelDescriptor,
  schema: Record<string, AtlasCloudModelSchemaProperty> | null,
): ModelDescriptor {
  const spec = schema?.voice;
  if (!spec) return model;
  const voices = Array.isArray(spec.enum) ? [...new Set(spec.enum.map(id => String(id).trim()).filter(Boolean))] : [];
  const preferred = typeof spec.default === 'string' ? spec.default.trim() : '';
  const defaultVoice = voices.length ? voices.find(id => id.toLowerCase() === preferred.toLowerCase()) : preferred || undefined;
  return {
    ...model, capabilities: {
      ...model.capabilities, voices, defaultVoice, voiceRequired: spec.required === true,
      acceptsVoiceId: !voices.length && spec.type === 'string',
    },
  };
}

export function withUpscaleSchema(
  model: ModelDescriptor,
  schema: Record<string, AtlasCloudModelSchemaProperty> | null,
): ModelDescriptor {
  if (!schema) return model;
  const caps = model.capabilities;
  if (model.modality === 'image') {
    const spec = schema.outscale;
    const outscales = caps?.outscales?.filter(scale => spec &&
      scale >= (spec.minimum ?? 1) && scale <= (spec.maximum ?? 4) &&
      (!spec.enum || spec.enum.some(value => Number(value) === scale)));
    return { ...model, capabilities: { ...caps, outscales } };
  }
  const spec = schema.target_resolution;
  const resolutions = caps?.resolutions?.filter(target => spec &&
    (!spec.enum || spec.enum.some(value => String(value).toLowerCase() === target)));
  return { ...model, capabilities: { ...caps, resolutions } };
}

export async function fetchAtlasModelSchemaProperties(
  modelId: string,
  baseUrl = DEFAULT_ATLASCLOUD_BASE_URL,
): Promise<Record<string, AtlasCloudModelSchemaProperty> | null> {
  const resolvedId = resolveModelAlias(modelId);
  const origin = baseUrl.replace(/\/$/, '');
  if (catalogCache?.baseUrl !== origin) {
    await fetchAtlasCloudModels({ baseUrl }).catch(() => []);
  }
  return readAtlasSchema(resolvedId, catalogCache?.baseUrl === origin ? catalogCache.schemaUrls.get(resolvedId) : undefined);
}

async function readAtlasSchema(resolvedId: string, url?: string, signal?: AbortSignal, refresh = false) {
  const schemaUrl = url ?? `https://static.atlascloud.ai/model/schema/${resolvedId.replaceAll('/', '-')}.json`;
  if (refresh) schemaCache.delete(schemaUrl);
  const cached = schemaCache.get(schemaUrl);
  if (cached && Date.now() - cached.fetchedAt < SCHEMA_CACHE_TTL_MS) return cached.properties;

  try {
    const res = await fetch(schemaUrl, {
      method: 'GET',
      headers: atlasHeaders(),
      signal: withTimeoutSignal(signal, 8_000),
    });
    if (!res.ok) return null;
    const raw = (await res.json()) as Record<string, unknown>;
    const inputSchema =
      ((raw?.components as Record<string, unknown> | undefined)?.schemas as Record<string, unknown> | undefined)
        ?.Input as Record<string, unknown> | undefined;
    const props = (inputSchema?.properties ?? raw?.properties) as
      | Record<string, AtlasCloudModelSchemaProperty>
      | undefined;
    if (!props || typeof props !== 'object') return null;
    const required = inputSchema?.required ?? raw.required;
    if (props.voice && Array.isArray(required) && required.includes('voice')) {
      props.voice = { ...props.voice, required: true };
    }
    schemaCache.set(schemaUrl, { fetchedAt: Date.now(), properties: props });
    return props;
  } catch {
    return null;
  }
}

export function buildParamSpecsFromSchema(
  props: Record<string, AtlasCloudModelSchemaProperty>,
): ModelParamSpec[] {
  const specs: ModelParamSpec[] = [];
  const skip = new Set(['model', 'prompt', 'text', 'image', 'images', 'reference_images', 'end_image', 'last_image', 'mask_image']);
  for (const [key, prop] of Object.entries(props)) {
    if (skip.has(key) || !prop || typeof prop !== 'object') continue;
    if (Array.isArray(prop.enum) && prop.enum.length > 0) {
      specs.push({
        key,
        label: key,
        type: 'select',
        options: prop.enum.filter((v): v is string | number => typeof v === 'string' || typeof v === 'number'),
        ...(prop.default !== undefined ? { defaultValue: prop.default } : {}),
        ...(prop.description ? { description: prop.description } : {}),
      });
    } else if (prop.type === 'boolean') {
      specs.push({
        key,
        label: key,
        type: 'boolean',
        ...(prop.default !== undefined ? { defaultValue: prop.default } : {}),
      });
    } else if (prop.type === 'number' || prop.type === 'integer') {
      specs.push({
        key,
        label: key,
        type: 'number',
        ...(prop.default !== undefined ? { defaultValue: prop.default } : {}),
        ...(prop.minimum !== undefined ? { min: prop.minimum } : {}),
        ...(prop.maximum !== undefined ? { max: prop.maximum } : {}),
      });
    }
  }
  return specs;
}

export async function testAtlasCloudConnection(options: {
  baseUrl?: string;
  apiKey?: string;
  signal?: AbortSignal;
}): Promise<ProviderTestResult> {
  const baseUrl = (options.baseUrl || DEFAULT_ATLASCLOUD_BASE_URL).replace(/\/$/, '');
  const startedAt = Date.now();
  if (!options.apiKey?.trim()) {
    return {
      ok: false,
      message: 'AtlasCloud API key is not configured.',
      latencyMs: Date.now() - startedAt,
    };
  }
  try {
    const models = await fetchAtlasCloudModels({
      baseUrl,
      apiKey: options.apiKey,
      forceRefresh: true,
      signal: options.signal,
    });
    // Also verify the API key against a tiny lightweight /v1/models or chat/completions auth check
    const authProbe = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: atlasHeaders(options.apiKey, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        model: 'deepseek-ai/deepseek-v4.1-flash',
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
      }),
      signal: options.signal ?? AbortSignal.timeout(15_000),
    });
    if (authProbe.status === 401 || authProbe.status === 403) {
      return {
        ok: false,
        message: `AtlasCloud rejected API key (HTTP ${authProbe.status}).`,
        latencyMs: Date.now() - startedAt,
      };
    }
    return {
      ok: true,
      message: `Connected to AtlasCloud (${models.length} models available).`,
      modelCount: models.length,
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    return buildProviderConnectionFailure(error, {
      providerKind: 'atlascloud',
      baseUrl,
      apiKey: options.apiKey,
      latencyMs: Date.now() - startedAt,
    });
  }
}

export function mimeTypeFromPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.mp4':
      return 'video/mp4';
    case '.mov':
      return 'video/quicktime';
    case '.webm':
      return 'video/webm';
    case '.mp3':
      return 'audio/mpeg';
    case '.wav':
      return 'audio/wav';
    case '.m4a':
      return 'audio/mp4';
    case '.aac':
      return 'audio/aac';
    case '.ogg':
      return 'audio/ogg';
    case '.flac':
      return 'audio/flac';
    default:
      return 'image/png';
  }
}

export async function toAtlasMediaInput(input: string | Buffer, mimeHint?: string): Promise<string> {
  const kind = mimeHint?.startsWith('video/')
    ? 'video'
    : mimeHint?.startsWith('audio/')
      ? 'audio'
      : 'image';
  if (Buffer.isBuffer(input)) {
    if (input.length === 0) {
      const { code, message } = formatMediaInputDiagnostics([{ relativePath: kind, name: kind, kind, reason: 'empty', sizeBytes: 0 }]);
      throw new NodeValidationError(message, code);
    }
    const mime = mimeHint || 'image/png';
    return `data:${mime};base64,${input.toString('base64')}`;
  }
  const trimmed = input.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (/^data:/i.test(trimmed)) {
    const comma = trimmed.indexOf(',');
    const payload = comma >= 0 ? trimmed.slice(comma + 1).trim() : '';
    if (!payload) {
      const { code, message } = formatMediaInputDiagnostics([{ relativePath: kind, name: kind, kind, reason: 'empty', sizeBytes: 0 }]);
      throw new NodeValidationError(message, code);
    }
    return trimmed;
  }
  const bytes = await readFile(trimmed);
  if (bytes.length === 0) {
    const label = path.basename(trimmed);
    const { code, message } = formatMediaInputDiagnostics([{ relativePath: label, name: label, kind, reason: 'empty', sizeBytes: 0 }]);
    throw new NodeValidationError(message, code);
  }
  const mime = mimeHint || mimeTypeFromPath(trimmed);
  return `data:${mime};base64,${bytes.toString('base64')}`;
}

export async function downloadMediaOutput(
  output: string,
  options: { headers?: Record<string, string>; signal?: AbortSignal } = {},
): Promise<{ buffer: Buffer; mimeType: string; sourceUrl?: string }> {
  const trimmed = output.trim();
  const dataMatch = /^data:([^;]+);base64,(.+)$/is.exec(trimmed);
  if (dataMatch) {
    return {
      buffer: Buffer.from(dataMatch[2], 'base64'),
      mimeType: dataMatch[1].toLowerCase(),
    };
  }
  if (/^https?:\/\//i.test(trimmed)) {
    const res = await fetch(trimmed, {
      method: 'GET',
      headers: atlasHeaders(undefined, options.headers),
      signal: withTimeoutSignal(options.signal, 120_000),
    });
    if (!res.ok) {
      throw new Error(`Failed to download generated media (${res.status})`);
    }
    const contentType = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() || mimeTypeFromPath(new URL(trimmed).pathname);
    return {
      buffer: Buffer.from(await res.arrayBuffer()),
      mimeType: contentType,
      sourceUrl: trimmed,
    };
  }
  if (/^[A-Za-z0-9+/=\s]{64,}$/.test(trimmed)) {
    return {
      buffer: Buffer.from(trimmed, 'base64'),
      mimeType: 'image/png',
    };
  }
  throw new Error('Unsupported AtlasCloud media output format');
}

export interface ChatToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ChatToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ChatToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface AtlasTextOptions {
  redirect?: RequestRedirect;
  baseUrl?: string;
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  tools?: ChatToolDefinition[];
  temperature?: number;
  maxTokens?: number;
  stream?: boolean;
  responseFormat?: { type: 'json_object' | 'text' };
  onDelta?: (delta: string) => void | Promise<void>;
  onReasoningDelta?: (delta: string) => void | Promise<void>;
  signal?: AbortSignal;
}

export interface AtlasTextResponse {
  content: string;
  reasoning?: string;
  toolCalls: ChatToolCall[];
  finishReason?: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
    costUsd?: number;
  };
}

export async function generateAtlasText(opts: AtlasTextOptions): Promise<AtlasTextResponse> {
  const url = appendTextPath(new URL(opts.baseUrl || DEFAULT_ATLASCLOUD_BASE_URL), 'v1/chat/completions');
  const model = resolveModelAlias(opts.model);
  const useStream = Boolean(opts.stream || opts.onDelta || opts.onReasoningDelta);
  const body: Record<string, unknown> = {
    model,
    messages: opts.messages,
    stream: useStream,
    ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
    ...(opts.maxTokens !== undefined ? { max_tokens: opts.maxTokens } : {}),
    ...(opts.responseFormat ? { response_format: opts.responseFormat } : {}),
    ...(opts.tools?.length ? { tools: opts.tools, tool_choice: 'auto' } : {}),
  };

  const response = await fetch(url.href, {
    redirect: opts.redirect,
    method: 'POST',
    headers: atlasHeaders(opts.apiKey, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
    signal: withTimeoutSignal(opts.signal, 120_000),
  });
  currentGeneration()?.textResponse(response.status);
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`AtlasCloud chat failed (HTTP ${response.status}): ${errText.slice(0, 400)}`);
  }

  if (!useStream) {
    const json = (await response.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          reasoning_content?: string | null;
          reasoning?: string | null;
          tool_calls?: ChatToolCall[];
        };
        finish_reason?: string;
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };
    const choice = json.choices?.[0];
    const reasoning = choice?.message?.reasoning_content ?? choice?.message?.reasoning ?? undefined;
    return {
      content: choice?.message?.content ?? '',
      ...(reasoning ? { reasoning } : {}),
      toolCalls: Array.isArray(choice?.message?.tool_calls) ? choice.message.tool_calls : [],
      finishReason: choice?.finish_reason,
      ...(json.usage
        ? {
            usage: {
              promptTokens: json.usage.prompt_tokens,
              completionTokens: json.usage.completion_tokens,
              totalTokens: json.usage.total_tokens,
            },
          }
        : {}),
    };
  }

  // Parse SSE stream (supports streaming tokens + reasoning_content + incremental tool_calls).
  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error('AtlasCloud stream response has no body');
  }
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let reasoning = '';
  let finishReason: string | undefined;
  const toolMap = new Map<number, ChatToolCall>();
  let usage: AtlasTextResponse['usage'];

  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    if (done && buffer) buffer += '\n';
    let nlIndex: number;
    while ((nlIndex = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nlIndex).trim();
      buffer = buffer.slice(nlIndex + 1);
      if (!line || !line.startsWith('data:')) continue;
      const rawData = line.slice(5).trim();
      if (rawData === '[DONE]') continue;
      let chunk: any;
      try {
        chunk = JSON.parse(rawData);
      } catch {
        continue;
      }
      if (chunk.usage) {
        usage = {
          promptTokens: chunk.usage.prompt_tokens,
          completionTokens: chunk.usage.completion_tokens,
          totalTokens: chunk.usage.total_tokens,
        };
      }
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      if (typeof choice.finish_reason === 'string') {
        finishReason = choice.finish_reason;
      }
      const delta = choice.delta;
      if (!delta) continue;
      const reasoningPiece =
        typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0
          ? delta.reasoning_content
          : typeof delta.reasoning === 'string' && delta.reasoning.length > 0
            ? delta.reasoning
            : '';
      if (reasoningPiece) {
        reasoning += reasoningPiece;
        await opts.onReasoningDelta?.(reasoningPiece);
      }
      if (typeof delta.content === 'string' && delta.content.length > 0) {
        content += delta.content;
        await opts.onDelta?.(delta.content);
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          let idx: number;
          if (typeof tc.index === 'number') {
            idx = tc.index;
          } else if (typeof tc.id === 'string' && tc.id) {
            const matched = [...toolMap.entries()].find(([, v]) => v.id === tc.id);
            idx = matched ? matched[0] : toolMap.size;
          } else {
            idx = Math.max(0, toolMap.size - 1);
          }
          const existing = toolMap.get(idx) ?? {
            id: tc.id || `call_${idx}`,
            type: 'function' as const,
            function: { name: '', arguments: '' },
          };
          if (typeof tc.id === 'string' && tc.id) existing.id = tc.id;
          if (typeof tc.function?.name === 'string' && tc.function.name) {
            if (existing.function.name !== tc.function.name) {
              existing.function.name += tc.function.name;
            }
          }
          if (typeof tc.function?.arguments === 'string') existing.function.arguments += tc.function.arguments;
          toolMap.set(idx, existing);
        }
      }
    }
    if (done) break;
  }

  return {
    content,
    ...(reasoning ? { reasoning } : {}),
    toolCalls: [...toolMap.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v),
    finishReason,
    ...(usage ? { usage } : {}),
  };
}

function mapAspectRatioToGptSize(aspectRatio: string): string {
  switch (aspectRatio) {
    case '9:16':
      return '1024x1536';
    case '16:9':
      return '1536x1024';
    case '3:4':
      return '768x1024';
    case '4:3':
      return '1024x768';
    case '1:1':
      return '1024x1024';
    default:
      return 'auto';
  }
}

function normalizeResolutionForSchema(
  requested: unknown,
  allowedEnum?: Array<string | number>,
): string | number | undefined {
  if (requested === undefined || requested === null) return undefined;
  const raw = String(requested).trim();
  if (!allowedEnum?.length) return raw;
  const exact = allowedEnum.find((v) => String(v).toLowerCase() === raw.toLowerCase());
  if (exact !== undefined) return exact;
  if (raw.toLowerCase() === '720p') {
    const fallback = allowedEnum.find((v) => ['768p', '720p', '1k'].includes(String(v).toLowerCase()));
    if (fallback !== undefined) return fallback;
  }
  if (raw.toLowerCase() === '1080p') {
    const fallback = allowedEnum.find((v) => ['1080p', '2k', '768p'].includes(String(v).toLowerCase()));
    if (fallback !== undefined) return fallback;
  }
  return allowedEnum[0];
}

function normalizeDurationForSchema(
  requested: unknown,
  allowedEnum?: Array<string | number>,
): number | undefined {
  const num = typeof requested === 'number' ? requested : Number(requested);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  if (!allowedEnum?.length) return Math.round(num);
  const numericChoices = allowedEnum.map((v) => Number(v)).filter((v) => Number.isFinite(v) && v > 0);
  if (!numericChoices.length) return Math.round(num);
  let best = numericChoices[0];
  for (const choice of numericChoices) {
    if (Math.abs(choice - num) < Math.abs(best - num)) {
      best = choice;
    }
  }
  return best;
}

function extractPredictionData(json: any, label: string): Record<string, any> {
  if (json && json.code !== undefined && String(json.code) !== '200') {
    const msg = json.message || json.error || `${label} returned code ${json.code}`;
    throw new Error(`${label} error (${json.code}): ${msg}`);
  }
  return (json?.data && typeof json.data === 'object' ? json.data : json) as Record<string, any>;
}

function extractPredictionOutputs(data: Record<string, any>, modality: 'image' | 'video' | 'audio'): string[] {
  const raw =
    data.outputs ??
    (modality === 'image'
      ? data.images ?? data.image
      : modality === 'video'
        ? data.videos ?? data.video
        : data.audios ?? data.audio ?? data.audio_file);
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list
    .flatMap((item) =>
      typeof item === 'string'
        ? [item]
        : item && typeof item === 'object' && typeof (item as { url?: unknown }).url === 'string'
          ? [(item as { url: string }).url]
          : [],
    )
    .slice(0, 8);
}

async function pollAtlasPrediction(opts: {
  baseUrl: string;
  apiKey: string;
  predictionId: string;
  modality: 'image' | 'video' | 'audio';
  pollIntervalMs?: number;
  timeoutMs: number;
  onProgress?: (status: string, progress?: number) => void | Promise<void>;
  signal?: AbortSignal;
}): Promise<string[]> {
  const pollMs = opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const deadline = Date.now() + opts.timeoutMs;
  const url = `${opts.baseUrl}/api/v1/model/prediction/${encodeURIComponent(opts.predictionId)}`;

  while (Date.now() < deadline) {
    opts.signal?.throwIfAborted();
    await delay(pollMs, undefined, { signal: opts.signal });
    const res = await fetch(url, {
      method: 'GET',
      headers: atlasHeaders(opts.apiKey, { Accept: 'application/json' }),
      signal: withTimeoutSignal(opts.signal, 30_000),
    });
    if (!res.ok) {
      if (res.status >= 500 || res.status === 429) continue;
      const body = await res.text().catch(() => '');
      throw new Error(`AtlasCloud prediction poll HTTP ${res.status}: ${body.slice(0, 300)}`);
    }
    const json = await res.json();
    const data = extractPredictionData(json, 'AtlasCloud');
    const status = String(data.status || '').toLowerCase();

    if (status === 'completed' || status === 'succeeded') {
      const outputs = extractPredictionOutputs(data, opts.modality);
      if (!outputs.length) {
        throw new Error(`AtlasCloud ${opts.modality} prediction ${opts.predictionId} completed without outputs`);
      }
      return outputs;
    }
    if (status === 'failed' || status === 'error' || status === 'cancelled' || status === 'canceled' || status === 'timeout') {
      const detail = typeof data.error === 'string' ? data.error : JSON.stringify(data.error ?? data.message ?? status);
      throw new Error(`AtlasCloud ${opts.modality} generation ${status}: ${detail}`);
    }
    await opts.onProgress?.(status || 'processing');
  }

  throw new Error(`AtlasCloud ${opts.modality} generation timed out after ${Math.round(opts.timeoutMs / 1000)}s`);
}

export interface AtlasMediaOutput {
  voiceId?: string;
  urls: string[];
  predictionId: string;
}

export async function generateAtlasImage(opts: {
  baseUrl?: string;
  apiKey: string;
  model: string;
  prompt: string;
  negativePrompt?: string;
  aspectRatio?: string;
  resolution?: string;
  outscale?: number;
  referenceImages?: Array<string | Buffer>;
  extraParams?: Record<string, unknown>;
  pollIntervalMs?: number;
  timeoutMs?: number;
  onProgress?: (status: string) => void | Promise<void>;
  signal?: AbortSignal;
}): Promise<AtlasMediaOutput> {
  const baseUrl = (opts.baseUrl || DEFAULT_ATLASCLOUD_BASE_URL).replace(/\/$/, '');
  const model = resolveModelAlias(opts.model);

  if (opts.referenceImages?.length) {
    for (const ref of opts.referenceImages) {
      await validateProviderMediaInput(ref, 'image', { signal: opts.signal });
    }
  }
  const schema = await fetchAtlasModelSchemaProperties(model, baseUrl);
  const curated = findCuratedModel(model);
  const refs = opts.referenceImages?.length
    ? await Promise.all(opts.referenceImages.map((r) => toAtlasMediaInput(r)))
    : [];

  let payload: Record<string, unknown> = {
    ...(curated?.defaultParams ?? {}),
    ...(opts.extraParams ?? {}),
    model,
    ...(opts.prompt ? { prompt: opts.prompt } : {}),
  };
  if (opts.negativePrompt) payload.negative_prompt = opts.negativePrompt;

  // Map aspectRatio / resolution / references cleanly to model-specific fields.
  const ratio = opts.aspectRatio && opts.aspectRatio !== 'auto' ? opts.aspectRatio : (payload.aspect_ratio as string | undefined);
  const upscaler = atlasUpscaler(curated);
  if (upscaler) {
    const outscale = opts.outscale ?? payload.outscale ?? 2;
    if (!validUpscaleSpec(withUpscaleSchema(upscaler, schema), opts.resolution ?? payload.resolution, outscale)) {
      throw new Error('图片高清放大不支持当前规格，请重新选择放大倍率。');
    }
    payload = { model, image: refs[0] ?? payload.image, outscale, output_format: payload.output_format };
  } else if (schema) {
    if (!schema.prompt) {
      delete payload.prompt;
    }
    if (schema.size && !schema.aspect_ratio && ratio) {
      payload.size = mapAspectRatioToGptSize(ratio);
      delete payload.aspect_ratio;
    } else if (schema.aspect_ratio && ratio) {
      payload.aspect_ratio = ratio;
    } else if (!schema.aspect_ratio) {
      delete payload.aspect_ratio;
    }
    if (opts.resolution && schema.resolution) {
      payload.resolution = normalizeResolutionForSchema(opts.resolution, schema.resolution.enum);
    } else if (!schema.resolution) {
      delete payload.resolution;
    }
    if (refs.length > 0) {
      if (schema.reference_images) payload.reference_images = refs;
      else if (schema.images) payload.images = refs;
      else if (schema.image) payload.image = refs[0];
    }
  } else {
    if (ratio) {
      if (model.includes('gpt-image')) {
        payload.size = mapAspectRatioToGptSize(ratio);
        delete payload.aspect_ratio;
      } else {
        payload.aspect_ratio = ratio;
      }
    }
    if (opts.resolution) {
      payload.resolution = opts.resolution;
    }
    if (refs.length > 0) {
      if (model.includes('/edit') || model.includes('nano-banana')) {
        payload.reference_images = refs;
      } else if (model.includes('upscaler')) {
        payload.image = refs[0];
      } else {
        payload.images = refs;
        payload.image = refs[0];
      }
    }
  }

  await opts.onProgress?.('submitting');
  const submitRes = await fetch(`${baseUrl}/api/v1/model/generateImage`, {
    method: 'POST',
    headers: atlasHeaders(opts.apiKey, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
    signal: withTimeoutSignal(opts.signal, 90_000),
  });
  const submitJson = await submitRes.json().catch(() => null);
  if (!submitRes.ok) {
    throw new Error(`AtlasCloud generateImage HTTP ${submitRes.status}: ${JSON.stringify(submitJson ?? {})}`);
  }
  const data = extractPredictionData(submitJson, 'AtlasCloud');
  if (['completed', 'succeeded'].includes(String(data.status || '').toLowerCase())) {
    const immediate = extractPredictionOutputs(data, 'image');
    if (immediate.length > 0) {
      return { urls: immediate, predictionId: String(data.id || 'sync') };
    }
  }
  const predictionId = String(data.id || '');
  if (!predictionId) throw new Error('AtlasCloud generateImage did not return prediction id');

  const urls = await pollAtlasPrediction({
    baseUrl,
    apiKey: opts.apiKey,
    predictionId,
    modality: 'image',
    pollIntervalMs: opts.pollIntervalMs ?? 2_000,
    timeoutMs: opts.timeoutMs ?? DEFAULT_IMAGE_TIMEOUT_MS,
    onProgress: opts.onProgress,
    signal: opts.signal,
  });
  return { urls, predictionId };
}

export async function generateAtlasVideo(opts: {
  referenceOnly?: boolean;
  baseUrl?: string;
  apiKey: string;
  model: string;
  prompt: string;
  image?: string | Buffer;
  lastImage?: string | Buffer;
  referenceImages?: Array<string | Buffer>;
  video?: string | Buffer;
  audio?: string | Buffer;
  duration?: number;
  resolution?: string;
  aspectRatio?: string;
  generateAudio?: boolean;
  extraParams?: Record<string, unknown>;
  pollIntervalMs?: number;
  timeoutMs?: number;
  onProgress?: (status: string) => void | Promise<void>;
  signal?: AbortSignal;
}): Promise<AtlasMediaOutput> {
  const baseUrl = (opts.baseUrl || DEFAULT_ATLASCLOUD_BASE_URL).replace(/\/$/, '');
  const model = resolveModelAlias(opts.model);
  if (opts.image) await validateProviderMediaInput(opts.image, 'image', { signal: opts.signal });
  if (opts.lastImage) await validateProviderMediaInput(opts.lastImage, 'image', { signal: opts.signal });
  if (opts.referenceImages?.length) {
    for (const ref of opts.referenceImages) {
      await validateProviderMediaInput(ref, 'image', { signal: opts.signal });
    }
  }
  if (opts.video) await validateProviderMediaInput(opts.video, 'video', { signal: opts.signal });
  if (opts.audio) await validateProviderMediaInput(opts.audio, 'audio', { signal: opts.signal });

  const schema = await fetchAtlasModelSchemaProperties(model, baseUrl);
  const curated = findCuratedModel(model);

  let payload: Record<string, unknown> = {
    ...(curated?.defaultParams ?? {}),
    ...(opts.extraParams ?? {}),
    model,
    ...(opts.prompt ? { prompt: opts.prompt } : {}),
  };

  if (opts.image) {
    const encodedFirst = await toAtlasMediaInput(opts.image);
    if (schema?.start_image_url) {
      payload.start_image_url = encodedFirst;
    } else if (schema && !schema.image && schema.refers && !opts.referenceImages?.length) {
      payload.refers = [encodedFirst];
    } else if (schema && !schema.image && schema.reference_images && !opts.referenceImages?.length) {
      payload.reference_images = [encodedFirst];
    } else {
      payload.image = encodedFirst;
    }
  }
  if (opts.lastImage) {
    const encodedLast = await toAtlasMediaInput(opts.lastImage);
    if (schema?.end_image_url) {
      payload.end_image_url = encodedLast;
    } else if (schema?.end_image && !schema.last_image) {
      payload.end_image = encodedLast;
    } else if (schema?.last_image) {
      payload.last_image = encodedLast;
    } else if (model.includes('flux-3/first-last-frame')) {
      payload.end_image_url = encodedLast;
    } else if (model.startsWith('minimax/') || model.includes('kling')) {
      payload.end_image = encodedLast;
    } else {
      payload.last_image = encodedLast;
    }
  }
  if (opts.referenceImages?.length) {
    const encodedRefs = await Promise.all(opts.referenceImages.map((r) => toAtlasMediaInput(r)));
    if (schema?.refers && !schema.reference_images) {
      payload.refers = encodedRefs;
    } else if (model.includes('minimax/h3') && model.includes('reference-to-video')) {
      payload.refers = encodedRefs;
    } else if (opts.referenceOnly && schema?.start_image_url && !schema.reference_images) {
      throw new Error('当前视频模型仅支持首尾帧，请选择支持多参考图的视频模型。');
    } else if (!opts.referenceOnly && schema?.start_image_url && encodedRefs.length >= 2) {
      payload.start_image_url = payload.start_image_url ?? encodedRefs[0];
      payload.end_image_url = payload.end_image_url ?? encodedRefs[1];
    } else {
      payload.reference_images = encodedRefs;
    }
  }
  if (opts.video) {
    const encodedVideo = await toAtlasMediaInput(opts.video, 'video/mp4');
    if (schema?.video_url && !schema.video) {
      payload.video_url = encodedVideo;
    } else if (!schema && model.includes('lipsync')) {
      payload.video_url = encodedVideo;
    } else {
      payload.video = encodedVideo;
    }
  }
  if (opts.audio) {
    const encodedAudio = await toAtlasMediaInput(opts.audio, 'audio/mpeg');
    if (schema?.audio_url && !schema.audio) {
      payload.audio_url = encodedAudio;
    } else if (schema?.reference_audios && !schema.audio && !schema.audio_url) {
      payload.reference_audios = [encodedAudio];
    } else if (!schema && model.includes('lipsync')) {
      payload.audio_url = encodedAudio;
    } else {
      payload.audio = encodedAudio;
    }
  }

  const requestedRatio = opts.aspectRatio && opts.aspectRatio !== 'auto' ? opts.aspectRatio : (payload.aspect_ratio as string | undefined);
  const requestedResolution = opts.resolution ?? payload.resolution;
  const requestedDuration = opts.duration ?? payload.duration;

  const upscaler = atlasUpscaler(curated);
  if (upscaler) {
    const target = requestedResolution ?? payload.target_resolution ?? '1080p';
    if (!validUpscaleSpec(withUpscaleSchema(upscaler, schema), target)) {
      throw new Error('视频高清放大不支持当前规格，请重新选择输出分辨率。');
    }
    const videoField = schema?.video_url && !schema.video ? 'video_url' : 'video';
    payload = { model, [videoField]: payload[videoField], target_resolution: String(target).trim().toLowerCase() };
  } else if (schema) {
    if (!schema.prompt) {
      delete payload.prompt;
    }
    if (schema.sync_mode && payload.sync_mode === undefined) {
      payload.sync_mode = schema.sync_mode.default ?? 'cut_off';
    }
    if (requestedDuration !== undefined && schema.duration) {
      payload.duration = normalizeDurationForSchema(requestedDuration, schema.duration.enum);
    } else if (!schema.duration) {
      delete payload.duration;
    }
    if (requestedResolution !== undefined && schema.target_resolution && !schema.resolution) {
      payload.target_resolution = normalizeResolutionForSchema(requestedResolution, schema.target_resolution.enum);
      delete payload.resolution;
    } else if (requestedResolution !== undefined && schema.resolution) {
      payload.resolution = normalizeResolutionForSchema(requestedResolution, schema.resolution.enum);
    } else if (!schema.resolution) {
      delete payload.resolution;
    }
    if (requestedRatio && schema.ratio && !schema.aspect_ratio) {
      const matched = schema.ratio.enum?.find((v) => String(v).toLowerCase() === requestedRatio.toLowerCase());
      if (matched !== undefined) payload.ratio = matched;
      delete payload.aspect_ratio;
    } else if (requestedRatio && schema.aspect_ratio) {
      const matched = schema.aspect_ratio.enum?.find((v) => String(v).toLowerCase() === requestedRatio.toLowerCase());
      if (matched !== undefined) payload.aspect_ratio = matched;
      else if (!schema.aspect_ratio.enum?.length) payload.aspect_ratio = requestedRatio;
      else delete payload.aspect_ratio;
    } else if (!schema.aspect_ratio) {
      delete payload.aspect_ratio;
    }
    if (opts.generateAudio !== undefined && schema.generate_audio) {
      payload.generate_audio = opts.generateAudio;
    } else if (!schema.generate_audio) {
      delete payload.generate_audio;
    }
  } else {
    if (requestedDuration !== undefined) payload.duration = Math.round(Number(requestedDuration));
    if (requestedResolution !== undefined) {
      payload.resolution = model.startsWith('minimax/h3') && String(requestedResolution).toLowerCase() === '720p'
        ? '768P'
        : requestedResolution;
    }
    if (requestedRatio) payload.aspect_ratio = requestedRatio;
    if (opts.generateAudio !== undefined) payload.generate_audio = opts.generateAudio;
  }

  await opts.onProgress?.('submitting');
  const submitRes = await fetch(`${baseUrl}/api/v1/model/generateVideo`, {
    method: 'POST',
    headers: atlasHeaders(opts.apiKey, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
    signal: withTimeoutSignal(opts.signal, 120_000),
  });
  const submitJson = await submitRes.json().catch(() => null);
  if (!submitRes.ok) {
    throw new Error(`AtlasCloud generateVideo HTTP ${submitRes.status}: ${JSON.stringify(submitJson ?? {})}`);
  }
  const data = extractPredictionData(submitJson, 'AtlasCloud');
  const predictionId = String(data.id || '');
  if (!predictionId) throw new Error('AtlasCloud generateVideo did not return prediction id');

  const urls = await pollAtlasPrediction({
    baseUrl,
    apiKey: opts.apiKey,
    predictionId,
    modality: 'video',
    pollIntervalMs: opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    timeoutMs: opts.timeoutMs ?? DEFAULT_VIDEO_TIMEOUT_MS,
    onProgress: opts.onProgress,
    signal: opts.signal,
  });
  return { urls, predictionId };
}

export function isAtlasTtsModel(modelId: string, categories: string[] = []): boolean {
  const idLower = modelId.toLowerCase();
  const catLower = categories.join(' ').toLowerCase();
  if (catLower.includes('text-to-speech') || catLower.includes('voiceover')) return true;
  if (idLower.includes('sfx') || idLower.includes('sound-effects') || idLower.includes('music')) return false;
  return idLower.includes('tts') || idLower.includes('elevenlabs/v') || idLower.includes('text-to-speech');
}

export async function generateAtlasAudio(opts: {
  baseUrl?: string;
  apiKey: string;
  model: string;
  prompt: string;
  voice?: string;
  beforeDispatch?: () => Promise<void>;
  duration?: number;
  categories?: string[];
  extraParams?: Record<string, unknown>;
  pollIntervalMs?: number;
  timeoutMs?: number;
  onProgress?: (status: string) => void | Promise<void>;
  signal?: AbortSignal;
}): Promise<AtlasMediaOutput> {
  const baseUrl = (opts.baseUrl || DEFAULT_ATLASCLOUD_BASE_URL).replace(/\/$/, '');
  const model = resolveModelAlias(opts.model);
  const schema = await fetchAtlasModelSchemaProperties(model, baseUrl);
  const curated = findCuratedModel(model);
  const categories = opts.categories ?? curated?.categories ?? [];
  const isTts = isAtlasTtsModel(model, categories);

  const payload: Record<string, unknown> = {
    ...(curated?.defaultParams ?? {}),
    ...(opts.extraParams ?? {}),
    model,
    [isTts ? 'text' : 'prompt']: opts.prompt,
  };

  let voiceId: string | undefined;
  if (isTts) {
    if (!opts.prompt.trim()) throw new Error('Speech text is empty. 请先填写台词。');
    const entry = withSpeechSchema(curated ?? {
      id: model, providerId: 'atlascloud', providerKind: 'atlascloud', modality: 'audio', categories,
      costTier: 'standard', name: model, displayName: model,
    }, schema);
    const voices = getSpeechVoices(entry);
    const requested = opts.voice?.trim() || entry.capabilities?.defaultVoice;
    voiceId = entry.capabilities?.acceptsVoiceId
      ? requested : voices.find(item => item.toLowerCase() === requested?.toLowerCase());
    if (!voiceId && (requested || voices.length || entry.capabilities?.voiceRequired)) {
      throw new Error('Choose a supported voice for this shot. 请为本镜选择可用音色。');
    }
    if (voiceId) payload.voice = voiceId;
    else delete payload.voice;
  } else {
    delete payload.voice;
    if (opts.duration !== undefined && (!schema || schema.duration)) {
      payload.duration = normalizeDurationForSchema(opts.duration, schema?.duration?.enum);
    }
    if (model.includes('minimax/music') && payload.is_instrumental === undefined && !payload.lyrics) {
      payload.is_instrumental = true;
    }
  }

  await opts.beforeDispatch?.();
  await opts.onProgress?.('submitting');
  const submitRes = await fetch(`${baseUrl}/api/v1/model/generateAudio`, {
    method: 'POST',
    headers: atlasHeaders(opts.apiKey, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
    signal: withTimeoutSignal(opts.signal, 90_000),
  });
  const submitJson = await submitRes.json().catch(() => null);
  if (!submitRes.ok) {
    throw new Error(`AtlasCloud generateAudio HTTP ${submitRes.status}: ${JSON.stringify(submitJson ?? {})}`);
  }
  const data = extractPredictionData(submitJson, 'AtlasCloud');
  if (['completed', 'succeeded'].includes(String(data.status || '').toLowerCase())) {
    const immediate = extractPredictionOutputs(data, 'audio');
    if (immediate.length > 0) {
      return { urls: immediate, voiceId, predictionId: String(data.id || 'sync') };
    }
  }
  const predictionId = String(data.id || '');
  if (!predictionId) throw new Error('AtlasCloud generateAudio did not return prediction id');

  const urls = await pollAtlasPrediction({
    baseUrl,
    apiKey: opts.apiKey,
    predictionId,
    modality: 'audio',
    pollIntervalMs: opts.pollIntervalMs ?? 2_000,
    timeoutMs: opts.timeoutMs ?? DEFAULT_AUDIO_TIMEOUT_MS,
    onProgress: opts.onProgress,
    signal: opts.signal,
  });
  return { urls, predictionId, voiceId };
}
