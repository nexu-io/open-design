import { currentGeneration } from '../generation-tracking.ts';
import { dispatcher, initializeCompatibleProxy, proxyOptions } from './compatible-proxy.ts';
export { configureCompatibleProxy } from './compatible-proxy.ts';
import type { CatalogQuery } from './catalog-query.ts';
import { createHash, randomUUID } from 'node:crypto';
import { open } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { appendTextPath } from './text-url.ts';
import { resolveMediaBinaries, validateMp4Buffer } from '../media/ffmpeg.ts';
import { validateProviderMediaInput } from '../media/validate-media.ts';
import { readErrorBody } from './error-body.ts';
import { isArkProvider, isArkVideoModel } from '../../../../packages/opentv-shared/compatible-provider.ts';
import { arkImageFeatures, compatibleImageSpec } from '../../../../packages/opentv-shared/ark-image.ts';
import type { ModelDescriptor, ProviderTestResult } from '../../../../packages/opentv-shared/types.ts';
import { buildProviderConnectionFailure } from '../../../../packages/opentv-shared/provider-errors.ts';
import { normalizeVideoMode } from '../../../../packages/opentv-shared/node-validation.ts';
import type { AtlasTextResponse, ChatMessage, ChatToolCall, ChatToolDefinition } from './atlascloud.ts';
import { downloadMediaOutput, toAtlasMediaInput } from './atlascloud.ts';
import type { ImageGenerationRequest, VideoGenerationRequest } from './store.ts';

function cleanBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) throw new Error('OpenAI-compatible baseUrl is required');
  return trimmed;
}

function compatHeaders(apiKey?: string, extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': 'OpenTV/1.0',
    ...extra,
  };
  if (apiKey?.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }
  return headers;
}

async function compatibleFetch(url: string | URL, init: RequestInit): Promise<Response> {
  if (!proxyOptions) return fetch(url, init);
  if (!dispatcher) initializeCompatibleProxy((await import('undici')).default);
  const options = dispatcher ? { ...init, dispatcher } : init;
  return fetch(url, options);
}

function requestCompatibleApi(
  opts: { baseUrl: string; apiKey?: string; signal?: AbortSignal },
  endpoint: string,
  body?: Record<string, unknown>,
): Promise<Response> {
  const timeout = AbortSignal.timeout(endpoint === '/models' ? 10_000 : 60_000);
  return compatibleFetch(`${cleanBaseUrl(opts.baseUrl)}${endpoint}`, {
    method: body ? 'POST' : 'GET',
    headers: compatHeaders(opts.apiKey, body ? { 'Content-Type': 'application/json' } : { Accept: 'application/json' }),
    body: body ? JSON.stringify(body) : undefined,
    redirect: endpoint === '/models' ? 'follow' : 'error',
    signal: opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout,
  });
}

type CatalogRequest = {
  providerId?: string;
  baseUrl: string;
  apiKey?: string;
  signal?: AbortSignal;
  retry?: CatalogQuery['retry'];
  forceRefresh?: boolean;
  preview?: boolean;
};

const retryDelays = [5000, 10_000, 20_000, 40_000, 80_000];

type CatalogResponse = { status: number; ok: boolean; data?: Array<{ id?: string }> };
type CatalogFlight = { waiters: number; request: Promise<CatalogResponse>; controller: AbortController; previewOnly: boolean; manual: boolean };
const pending = new Map<string, CatalogFlight>();
const failures = new Map<string, { count: number; retryAt: number }>();

function catalogKey(opts: CatalogRequest) {
  const hash = createHash('sha256').update(JSON.stringify([cleanBaseUrl(opts.baseUrl), opts.apiKey])).digest('hex');
  return (opts.providerId ?? '') + ':' + hash;
}

function readCatalog(key: string, opts: CatalogRequest): CatalogFlight | undefined {
  const active = pending.get(key);
  const manual = opts.forceRefresh === true && opts.retry === 'manual';
  // No timer: only a new foreground lookup can spend a retry.
  const failure = failures.get(key);
  if (failure && !opts.preview && (!active || active.previewOnly) &&
    (opts.retry === 'background' || (!manual && Date.now() < failure.retryAt))) {
    return undefined;
  }
  if (active) {
    active.previewOnly &&= !!opts.preview;
    active.manual ||= manual;
    return active;
  }
  // The shared fetch owns its timeout. Cancelling a waiter cannot abort
  // the request for another caller or count as a provider outage.
  let success = false;
  const controller = new AbortController();
  const request = requestCompatibleApi({ ...opts, signal: controller.signal }, '/models').then(async res => {
    const json = res.ok ? await res.json().catch(() => null) : null;
    const data = Array.isArray(json?.data) ? json.data : undefined;
    controller.signal.throwIfAborted();
    success = !!data;
    return { status: res.status, ok: res.ok, data };
  }).finally(() => {
    // A configuration save may already have replaced this request.
    if (pending.get(key) !== flight) return;
    pending.delete(key);
    if (success) failures.delete(key);
    else if (!flight.previewOnly) {
      // A later successful probe clears backoff without supplying a cached list.
      for (const cached of compatibleModelsCache.keys()) {
        if (cached.startsWith(key + ':')) compatibleModelsCache.delete(cached);
      }
      const count = flight.manual ? 1 : (failure?.count ?? 0) + 1;
      failures.set(key, { count, retryAt: Date.now() + (retryDelays[count - 1] ?? Infinity) });
    }
  });
  const flight: CatalogFlight = { waiters: 0, request, controller, previewOnly: !!opts.preview, manual };
  pending.set(key, flight);
  return flight;
}

async function catalogResponse(opts: CatalogRequest): Promise<CatalogResponse> {
  const { signal } = opts;
  signal?.throwIfAborted();
  const key = catalogKey(opts);
  const flight = readCatalog(key, opts);
  if (!flight) return { status: 0, ok: false };
  flight.waiters++;
  if (!signal) return flight.request;
  const cancelled = Promise.withResolvers<never>();
  const abort = () => {
    if (--flight.waiters === 0 && pending.get(key) === flight) {
      pending.delete(key);
      flight.controller.abort();
    }
    cancelled.reject(signal.reason);
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    return await Promise.race([flight.request, cancelled.promise]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

export async function testCompatibleConnection(opts: CatalogRequest): Promise<ProviderTestResult> {
  const startedAt = Date.now();
  try {
    const res = await catalogResponse({ ...opts, preview: true });
    if (!res.ok) {
      return {
        ok: false,
        message: `Endpoint returned HTTP ${res.status}`,
        latencyMs: Date.now() - startedAt,
      };
    }
    const count = res.data?.length;
    return {
      ok: true,
      message: count !== undefined ? `Connected (${count} models listed)` : 'Connected to OpenAI-compatible endpoint',
      ...(count !== undefined ? { modelCount: count } : {}),
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    return buildProviderConnectionFailure(error, {
      providerKind: 'openai-compatible',
      baseUrl: opts.baseUrl,
      apiKey: opts.apiKey,
      latencyMs: Date.now() - startedAt,
    });
  }
}

const COMPATIBLE_MODELS_TTL_MS = 60_000;
const compatibleModelsCache = new Map<string, { fetchedAt: number; models: ModelDescriptor[] }>();

export function resetCompatibleFailures(providerId: string): void {
  const matches = (key: string) => key.slice(0, key.lastIndexOf(':')) === providerId;
  for (const key of failures.keys()) if (matches(key)) failures.delete(key);
  for (const [key, flight] of pending) {
    if (!matches(key)) continue;
    pending.delete(key);
    flight.controller.abort();
  }
}

export function clearCompatibleModelsCache(providerId?: string): void {
  if (!providerId) {
    compatibleModelsCache.clear();
    return;
  }
  for (const key of compatibleModelsCache.keys()) {
    if (key.startsWith(`${providerId}:`)) compatibleModelsCache.delete(key);
  }
}

function arkVideoModes(model: string): string[] {
  if (/-t2v-/i.test(model)) return ['text-to-video'];
  const modes = ['image-to-video'];
  if (!/-i2v-/i.test(model)) modes.push('text-to-video');
  if (!/-1-0-pro/i.test(model)) modes.push('first-last-frame');
  if (!/-1-[05]-/.test(model) || /-1-0-lite-i2v-/i.test(model)) modes.push('reference-to-video');
  return modes;
}

function arkVideoFeatures(model: string, custom?: ModelDescriptor) {
  const modes = custom?.supportedModes?.length ? custom.supportedModes : arkVideoModes(model);
  return {
    supportedModes: modes,
    supportsFirstLastFrame: custom?.supportsFirstLastFrame ?? modes.includes('first-last-frame'),
    supportsReferenceImages: custom?.supportsReferenceImages ?? modes.includes('reference-to-video'),
    supportsAudioOutput: custom?.supportsAudioOutput ?? !model.includes('-1-0-'),
    capabilities: {
      aspectRatios: ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4'],
      ...(/-(flash|fast|mini)-/i.test(model) && { resolutions: ['480p', '720p'] }),
      ...custom?.capabilities,
    },
  };
}

const standardVoices = ['alloy', 'ash', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer'];
const miniVoices = [...standardVoices, 'ballad', 'verse', 'marin', 'cedar'];
const nonSpeech = /whisper|transcrib|transcription|recognition|(?:^|[-_/])(?:asr|stt|realtime)(?:[-_/]|$)|seed-audio|gpt-(?:4o-)?audio/i;

function speechFeatures(id: string, ark: boolean, custom?: ModelDescriptor): Partial<ModelDescriptor> {
  const voices = /^tts-1(?:-hd)?$/.test(id) ? standardVoices
    : /^gpt-4o-mini-tts(?:-2025-12-15)?$/.test(id) ? miniVoices : undefined;
  const declared = custom?.categories.includes('TEXT-TO-SPEECH') || custom?.supportedModes?.includes('text-to-speech');
  if (ark || nonSpeech.test(id) || (!voices && !declared)) {
    const reason = 'No compatible TTS endpoint. 此模型不支持当前渠道的语音合成（TTS），请选择可用模型。';
    return { available: false, categories: [], supportedModes: [], disabledReason: reason, unavailableReason: reason };
  }
  return {
    categories: ['TEXT-TO-SPEECH'], supportedModes: ['text-to-speech'],
    ...(voices && !custom?.capabilities?.voices?.length && !custom?.capabilities?.defaultVoice && {
      capabilities: { ...custom?.capabilities, voices: [...voices], defaultVoice: 'alloy' },
    }),
  };
}

export async function listCompatibleModels(opts: CatalogRequest & {
  providerId: string;
  customModels?: ModelDescriptor[];
  onCatalogFailure?: (error?: unknown, retryAt?: () => number) => void;
}): Promise<ModelDescriptor[]> {
  const customSig = (opts.customModels ?? []).map((m) => m.id).join(',');
  const key = catalogKey(opts);
  // A probe can restore discovery before an aggregate cache entry expires.
  const retryAt = () => failures.get(key)?.retryAt ?? 0;
  const cacheKey = key + ':' + customSig;
  const now = Date.now();
  const useCache = !opts.preview && !opts.forceRefresh && !opts.signal;
  const cached = compatibleModelsCache.get(cacheKey);
  if (useCache && cached && !failures.has(key) && now - cached.fetchedAt < COMPATIBLE_MODELS_TTL_MS) {
    return cached.models;
  }
  const results = new Map<string, ModelDescriptor>();
  const ark = isArkProvider(opts.providerId, opts.baseUrl);
  for (const custom of opts.customModels ?? []) {
    results.set(custom.id, {
      ...custom,
      ...(ark && custom.modality === 'image' && arkImageFeatures(custom.id, custom)),
      ...(custom.modality === 'audio' && speechFeatures(custom.id, ark, custom)),
      ...(custom.modality === 'video' && isArkVideoModel(opts.providerId, opts.baseUrl, custom.id) &&
        arkVideoFeatures(custom.id, custom)),
      providerId: opts.providerId,
      providerKind: 'openai-compatible',
    });
  }

  try {
    const { data } = await catalogResponse(opts);
    if (!data) {
      opts.onCatalogFailure?.(undefined, retryAt);
      return [...results.values()];
    }
    for (const row of data) {
      const id = typeof row?.id === 'string' ? row.id.trim() : '';
      if (!id || results.has(id)) continue;
      const lower = id.toLowerCase();
      const video = isArkVideoModel(opts.providerId, opts.baseUrl, id) ? arkVideoFeatures(id) : undefined;
      const modality = video ? 'video' : /tts|speech|audio/.test(lower) || nonSpeech.test(id)
        ? 'audio'
        : /dall-e|image|flux|sdxl|gpt-image|(?:^|\/)(?:doubao-)?seedream(?:[-.]|$)/.test(lower)
          ? 'image'
          : 'text';
      results.set(id, {
        id,
        name: id,
        displayName: id,
        providerId: opts.providerId,
        providerKind: 'openai-compatible',
        modality,
        categories: video?.supportedModes.map((mode) => mode.toUpperCase()) ??
          [modality === 'image' ? 'TEXT-TO-IMAGE' : 'LLM'],
        ...(modality === 'audio' && speechFeatures(id, ark)),
        ...(ark && modality === 'image' && arkImageFeatures(id)),
        ...video,
        costTier: 'standard',
      });
    }
    const list = [...results.values()];
    if (!opts.preview) compatibleModelsCache.set(cacheKey, { fetchedAt: Date.now(), models: list });
    return list;
  } catch (error) {
    opts.onCatalogFailure?.(error, retryAt);
    return [...results.values()];
  }
}

export interface CompatibleTextOptions {
  baseUrl: string;
  apiKey?: string;
  headers?: Record<string, string>;
  conversationKey?: string;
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
  redirect?: RequestRedirect;
  httpError?: (status: number | undefined, body: unknown) => Error;
}

function parseCompatibleUsage(raw: unknown): AtlasTextResponse['usage'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const u = raw as Record<string, unknown>;
  const num = (v: unknown): number | undefined => {
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
    if (typeof v === 'string' && v.trim()) {
      const n = Number(v.trim());
      if (Number.isFinite(n) && n >= 0) return n;
    }
    return undefined;
  };
  const promptTokens = num(u.prompt_tokens) ?? num(u.input_tokens);
  const completionTokens = num(u.completion_tokens) ?? num(u.output_tokens);
  const totalTokens =
    num(u.total_tokens) ??
    (promptTokens !== undefined || completionTokens !== undefined
      ? (promptTokens ?? 0) + (completionTokens ?? 0)
      : undefined);
  const costUsd = num(u.cost_usd) ?? num(u.costUsd) ?? num(u.total_cost) ?? num(u.cost);
  if (
    promptTokens === undefined &&
    completionTokens === undefined &&
    totalTokens === undefined &&
    costUsd === undefined
  ) {
    return undefined;
  }
  return {
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
  };
}

export function applyOpenCodeSession(url: URL, headers: Headers, conversationKey?: string) {
  const isOpenCodeGo = url.href === 'https://opencode.ai/inference/go/openai/v1/chat/completions';
  if (isOpenCodeGo) {
    const sessionId = conversationKey
      ? createHash('sha256').update(conversationKey).digest('hex')
      : randomUUID();
    headers.set('x-opencode-session', sessionId);
  } else {
    headers.delete('x-opencode-session');
  }
  return isOpenCodeGo;
}

export function generateByokText(opts: CompatibleTextOptions) {
  return generateCompatibleText(opts, compatibleFetch);
}

// Official Link shares the wire format, but keeps the native fetch transport.
export async function generateCompatibleText(opts: CompatibleTextOptions, request: typeof compatibleFetch = fetch): Promise<AtlasTextResponse> {
  const useStream = Boolean(opts.stream || opts.onDelta);
  const url = appendTextPath(new URL(opts.baseUrl), 'chat/completions');
  const headers = new Headers(compatHeaders(opts.apiKey, {
    'Content-Type': 'application/json',
    ...opts.headers,
  }));
  const isOpenCodeGo = applyOpenCodeSession(url, headers, opts.conversationKey);

  const response = await request(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: opts.model,
      messages: opts.messages,
      stream: useStream,
      ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
      ...(opts.maxTokens !== undefined ? { max_tokens: opts.maxTokens } : {}),
      ...(opts.responseFormat ? { response_format: opts.responseFormat } : {}),
      ...(opts.tools?.length ? { tools: opts.tools, tool_choice: 'auto' } : {}),
    }),
    redirect: isOpenCodeGo ? 'error' : opts.redirect,
    signal: opts.signal ?? AbortSignal.timeout(120_000),
  });

  currentGeneration()?.textResponse(response.status);
  if (!response.ok) {
    if (opts.httpError) throw opts.httpError(response.status, await readErrorBody(response));
    const errText = await response.text().catch(() => '');
    throw new Error(`Compatible chat failed (HTTP ${response.status}): ${errText.slice(0, 400)}`);
  }

  if (!useStream) {
    const json = (await response.json()) as any;
    if (json?.error != null && opts.httpError) throw opts.httpError(undefined, json);
    const choice = json?.choices?.[0];
    const reasoning = choice?.message?.reasoning_content ?? choice?.message?.reasoning ?? undefined;
    const usage = parseCompatibleUsage(json?.usage);
    return {
      content: choice?.message?.content ?? '',
      ...(reasoning ? { reasoning } : {}),
      toolCalls: Array.isArray(choice?.message?.tool_calls) ? choice.message.tool_calls : [],
      finishReason: choice?.finish_reason,
      ...(usage ? { usage } : {}),
    };
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error('Compatible chat stream has no body');
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let reasoning = '';
  let finishReason: string | undefined;
  let usage: AtlasTextResponse['usage'] | undefined;
  const toolMap = new Map<number, ChatToolCall>();

  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    if (done && buffer) buffer += '\n';
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line || !line.startsWith('data:')) continue;
      const raw = line.slice(5).trim();
      if (raw === '[DONE]') continue;
      let chunk: any;
      try {
        chunk = JSON.parse(raw);
      } catch {
        continue;
      }
      if (chunk?.error != null && opts.httpError) {
        void reader.cancel().catch(() => {});
        throw opts.httpError(undefined, chunk);
      }
      const chunkUsage = parseCompatibleUsage(chunk?.usage);
      if (chunkUsage) usage = chunkUsage;
      const choice = chunk?.choices?.[0];
      if (!choice) continue;
      if (typeof choice.finish_reason === 'string') finishReason = choice.finish_reason;
      const delta = choice.delta;
      if (!delta) continue;
      const reasoningPiece =
        typeof delta.reasoning_content === 'string' && delta.reasoning_content
          ? delta.reasoning_content
          : typeof delta.reasoning === 'string' && delta.reasoning
            ? delta.reasoning
            : '';
      if (reasoningPiece) {
        reasoning += reasoningPiece;
        await opts.onReasoningDelta?.(reasoningPiece);
      }
      if (typeof delta.content === 'string' && delta.content) {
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

function compatibleErrorDetail(body: unknown, apiKey?: string) {
  const error = (body as ArkTask | null)?.error ?? body as ArkTask['error'];
  const message = typeof error === 'string' ? error :
    [error?.code, error?.message].filter(value => typeof value === 'string').join(' ');
  const safe = apiKey?.trim() ? message.replaceAll(apiKey.trim(), '***') : message;
  return safe.replace(/Bearer\s+\S+|https?:\/\/\S+|data:image\/\S+/gi, '***').slice(0, 400);
}

const maxImageBytes = 30 * 1024 * 1024;

export async function arkImageInput(input: string | Buffer, validateOnly = false) {
  let bytes: Buffer;
  if (typeof input === 'string') {
    const value = input.trim();
    if (/^https?:\/\//i.test(value) && URL.canParse(value)) return value;
    if (/^data:/i.test(value)) {
      if (!/^data:image\/(?:png|jpeg|webp|gif|bmp|tiff|heic|heif);base64,[a-z0-9+/]+=*$/i.test(value)) {
        throw new Error('Invalid Ark source image data URL.');
      }
      bytes = Buffer.from(value.slice(value.indexOf(',') + 1), 'base64');
    } else {
      const file = await open(value, 'r').catch(() => { throw new Error('Cannot read Ark source image. 请检查原图文件。'); });
      try {
        const info = await file.stat();
        if (!info.isFile() || info.size > maxImageBytes) throw new Error('Invalid Ark source image. 请选择不超过 30 MB 的图片。');
        bytes = validateOnly ? (await file.read(Buffer.alloc(Math.min(info.size, 12)))).buffer : await file.readFile();
      } finally {
        await file.close();
      }
    }
  } else {
    bytes = input;
  }
  const header = bytes.subarray(0, 12).toString('latin1');
  const format = header.startsWith('\xff\xd8\xff') ? 'jpeg' : header.startsWith('\x89PNG') ? 'png'
    : header.startsWith('RIFF') && header.endsWith('WEBP') ? 'webp' : header.startsWith('GIF8') ? 'gif'
    : header.startsWith('BM') ? 'bmp' : /^(II\x2a\x00|MM\x00\x2a)/.test(header) ? 'tiff'
    : /ftyp(heic|heix)/.test(header) ? 'heic' : /ftyp(mif1|heif)/.test(header) ? 'heif' : undefined;
  if (!format || bytes.length > maxImageBytes) throw new Error('Invalid or oversized Ark source image. 请选择不超过 30 MB 的有效图片。');
  return validateOnly ? format : toAtlasMediaInput(bytes, `image/${format}`);
}

export async function generateCompatibleImage(opts: ImageGenerationRequest & {
  baseUrl: string;
  apiKey?: string;
  model: string;
  descriptor?: ModelDescriptor;
  size?: string;
  n?: number;
}): Promise<Array<{ buffer: Buffer; mimeType: string }>> {
  const baseUrl = cleanBaseUrl(opts.baseUrl);
  const refs = opts.referenceImages ?? [];
  const { size = opts.size, error } = compatibleImageSpec(opts.providerId ?? '', baseUrl, opts.descriptor ?? opts.model, opts, refs.length);
  if (error) throw new Error(error);
  for (const input of refs) {
    await validateProviderMediaInput(input, 'image', { signal: opts.signal });
  }
  const images = await Promise.all(refs.map(input => arkImageInput(input)));
  const prompt = images.length && !opts.prompt.trim() ? 'Enhance details while preserving the original subject and composition.' : opts.prompt;
  const res = await compatibleFetch(`${baseUrl}/images/generations`, {
    method: 'POST',
    redirect: images.length ? 'error' : 'follow',
    headers: compatHeaders(opts.apiKey, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      model: opts.model,
      prompt,
      ...(images.length && { image: images.length === 1 ? images[0] : images }),
      ...(size ? { size } : {}),
      ...(opts.n ? { n: opts.n } : {}),
    }),
    signal: opts.signal ?? AbortSignal.timeout(180_000),
  });
  if (!res.ok) {
    const body = res.headers.get('content-type')?.includes('json') ? await readErrorBody(res) : await res.text().catch(() => '');
    throw new Error(`Compatible image failed (HTTP ${res.status}): ${compatibleErrorDetail(body, opts.apiKey)}`);
  }
  const json = (await res.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
  const items = Array.isArray(json?.data) ? json.data : [];
  if (!items.length) throw new Error('Compatible endpoint returned no images');

  const out: Array<{ buffer: Buffer; mimeType: string }> = [];
  for (const item of items.slice(0, 4)) {
    if (typeof item.b64_json === 'string') {
      const buffer = Buffer.from(item.b64_json, 'base64');
      out.push({ buffer, mimeType: buffer[0] === 0xff && buffer[1] === 0xd8 ? 'image/jpeg' : 'image/png' });
    } else if (typeof item.url === 'string') {
      const downloaded = await downloadMediaOutput(item.url, { signal: opts.signal });
      out.push({ buffer: downloaded.buffer, mimeType: downloaded.mimeType });
    }
  }
  return out;
}

interface ArkTask {
  id?: string;
  status?: string;
  content?: { video_url?: string };
  error?: { code?: string; message?: string };
}

type ArkVideoOptions = VideoGenerationRequest & { baseUrl: string; apiKey: string; model: string };

async function arkVideoContent(opts: ArkVideoOptions) {
  const mode = opts.mode ? normalizeVideoMode(opts.mode)
    : opts.lastImage ? 'first-last-frame' : opts.image ? 'image-to-video'
      : opts.referenceImages?.length ? 'reference-to-video' : 'text-to-video';
  if (!arkVideoModes(opts.model).includes(mode) || opts.video || opts.audio) {
    throw new Error(`Ark model ${opts.model} does not support this video input mode (${mode}).`);
  }
  const refs = opts.referenceImages?.filter(ref => ref !== opts.image && ref !== opts.lastImage) ?? [];
  if (mode !== 'reference-to-video' && refs.length) {
    throw new Error('Ark reference images require reference-to-video mode without first or last frames.');
  }
  if ((mode === 'image-to-video' || mode === 'first-last-frame') !== Boolean(opts.image) ||
      (mode === 'first-last-frame') !== Boolean(opts.lastImage) ||
      (mode === 'reference-to-video' && !refs.length)) {
    throw new Error(`Check first frame, last frame and reference images for Ark ${mode}.`);
  }
  const photo = async (input: string | Buffer, role: string) => {
    await validateProviderMediaInput(input, 'image', { signal: opts.signal });
    return {
      type: 'image_url', role, image_url: { url: await toAtlasMediaInput(input) },
    };
  };
  return [
    ...(opts.prompt.trim() ? [{ type: 'text', text: opts.prompt }] : []),
    ...(opts.image ? [await photo(opts.image, 'first_frame')] : []),
    ...(opts.lastImage ? [await photo(opts.lastImage, 'last_frame')] : []),
    ...await Promise.all(refs.map(ref => photo(ref, 'reference_image'))),
  ];
}

function rememberArkTask(accepted: Map<string, Promise<string>>, key: string, pending: Promise<string>) {
  accepted.set(key, pending);
  const forget = () => accepted.delete(key);
  void pending.then(() => setTimeout(forget, 60 * 60_000).unref(), forget);
}

export async function generateArkVideo(opts: ArkVideoOptions, accepted: Map<string, Promise<string>>) {
  const tasks = '/contents/generations/tasks';
  const timeout = AbortSignal.timeout(20 * 60_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  signal.throwIfAborted();
  const { ffmpeg } = await resolveMediaBinaries();
  if (!ffmpeg) throw new Error('Install FFmpeg before generating Ark videos.');
  const taskRequest = async (endpoint: string, body?: Record<string, unknown>): Promise<ArkTask> => {
    const response = await requestCompatibleApi({ ...opts, signal }, endpoint, body);
    const task = (response.ok ? await response.json().catch(() => {
      throw new Error('Ark returned invalid video task JSON.');
    }) : await readErrorBody(response)) as ArkTask | undefined;
    if (!response.ok || task?.error) {
      const reason = response.ok ? '' : ` (HTTP ${response.status})`;
      throw new Error(`Ark video ${body ? 'submission' : 'generation'} failed${reason} ${compatibleErrorDetail(task, opts.apiKey)}`);
    }
    if (!task) throw new Error('Ark returned an empty video task response.');
    return task;
  };
  const payload = {
    model: opts.model,
    content: await arkVideoContent(opts),
    duration: opts.duration,
    resolution: opts.resolution,
    ratio: opts.image || opts.aspectRatio === 'auto' ? 'adaptive' : opts.aspectRatio,
    generate_audio: opts.model.includes('-1-0-') ? undefined : opts.generateAudio,
    seed: opts.extraParams?.seed,
  };
  const submit = async () => {
    const { id } = await taskRequest(tasks, payload);
    if (typeof id !== 'string' || !id.trim()) throw new Error('Ark did not return a video task ID.');
    return id;
  };
  const key = opts.idempotencyKey && createHash('sha256')
    .update(JSON.stringify([opts.baseUrl, opts.apiKey, opts.idempotencyKey, payload])).digest('hex');
  signal.throwIfAborted();
  await opts.beforeDispatch?.();
  if (key && !accepted.has(key)) rememberArkTask(accepted, key, submit());
  const id = await (key ? accepted.get(key)! : submit());
  for (;;) {
    const task = await taskRequest(`${tasks}/${encodeURIComponent(id)}`);
    if (task.status === 'succeeded') {
      const url = URL.parse(task.content?.video_url ?? '');
      if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('Ark task succeeded without a valid video_url.');
      }
      const response = await fetch(url.href, { signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]) });
      if (!response.ok) throw new Error(`Ark video download failed (HTTP ${response.status}).`);
      const buffer = Buffer.from(await response.arrayBuffer());
      await validateMp4Buffer(buffer, ffmpeg, signal);
      return { predictionId: id, outputs: [{ buffer, mimeType: 'video/mp4' }] };
    }
    if (task.status !== 'queued' && task.status !== 'running') {
      const status = ['failed', 'expired', 'cancelled'].find(value => value === task.status);
      throw new Error(`Ark video task did not complete (${status ?? 'unknown status'}).`);
    }
    await opts.onProgress?.(task.status);
    await delay(3000, undefined, { signal });
  }
}

export async function generateCompatibleSpeech(opts: {
  baseUrl: string;
  apiKey?: string;
  model: ModelDescriptor;
  input: string;
  voice?: string;
  responseFormat?: string;
  signal?: AbortSignal;
}): Promise<{ buffer: Buffer; mimeType: string }> {
  const baseUrl = cleanBaseUrl(opts.baseUrl);
  const { model } = opts;
  if (isArkProvider(model.providerId, baseUrl) || model.available === false || !model.categories.includes('TEXT-TO-SPEECH')) {
    throw new Error(`Provider "${model.providerId}" does not support compatible TTS for "${model.id}".`);
  }
  const voice = opts.voice?.trim();
  const format = opts.responseFormat?.trim() || 'mp3';
  const res = await compatibleFetch(`${baseUrl}/audio/speech`, {
    method: 'POST',
    headers: compatHeaders(opts.apiKey, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      model: model.id,
      input: opts.input,
      voice,
      response_format: format,
    }),
    signal: opts.signal ?? AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Compatible TTS failed (HTTP ${res.status}): ${errText.slice(0, 400)}`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  const mimeType = res.headers.get('content-type')?.split(';')[0]?.trim() || (format === 'wav' ? 'audio/wav' : 'audio/mpeg');
  return { buffer, mimeType };
}
