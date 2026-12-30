import { createHash } from 'node:crypto';
import { detectMediaMimeType } from './mime.ts';
import type { CloudWorkspaceActor } from './session-resolver.ts';

export type AmrAttribution = Pick<CloudWorkspaceActor, 'workspaceId' | 'memberId' | 'role'> & {
  readonly appUserId?: string;
};

export interface AmrCatalogModel {
  readonly id: string;
  readonly modelId: string;
  readonly label: string;
  readonly modality: 'image' | 'video' | 'text' | 'audio';
  readonly description?: string;
  readonly maxInputImages?: number;
  readonly supportsAudioToggle?: boolean;
  readonly supportedDurations?: readonly number[];
  readonly supportedRatios?: readonly string[];
  readonly defaultDurationSec?: number;
}

export interface AmrChatCompletionInput {
  readonly model: string;
  readonly systemPrompt?: string;
  readonly prompt: string;
  readonly maxTokens?: number;
  readonly temperature?: number;
  readonly idempotencyKey?: string;
  readonly signal?: AbortSignal;
}

export interface AmrChatCompletionResult {
  readonly model: string;
  readonly text: string;
  readonly finishReason?: string;
}

export interface AmrMediaTaskResult {
  readonly taskId?: string;
  readonly status: 'queued' | 'running' | 'succeeded' | 'failed';
  readonly progress?: number;
  readonly assetUrl?: string;
  readonly b64Json?: string;
  readonly mimeType?: string;
  readonly errorMessage?: string;
  readonly rawStatus?: number;
}

export class AmrUpstreamError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'AmrUpstreamError';
    this.status = status;
    this.code = code;
    this.retryable = status === 429 || status >= 500;
  }
}

export interface CloudAmrClient {
  listMediaModels(actor: AmrAttribution): Promise<readonly AmrCatalogModel[]>;
  chatCompletion(actor: AmrAttribution, input: AmrChatCompletionInput): Promise<AmrChatCompletionResult>;
  uploadMedia(actor: AmrAttribution, bytes: Uint8Array, mimeType: string, seed: string): Promise<string>;
  submitImage(
    actor: AmrAttribution,
    idempotencyKey: string,
    payload: Record<string, unknown>,
  ): Promise<AmrMediaTaskResult>;
  inspectImageTask(actor: AmrAttribution, taskId: string): Promise<AmrMediaTaskResult>;
  submitVideo(
    actor: AmrAttribution,
    idempotencyKey: string,
    payload: Record<string, unknown>,
  ): Promise<AmrMediaTaskResult>;
  inspectVideoTask(actor: AmrAttribution, taskId: string): Promise<AmrMediaTaskResult>;
  cancelTask(actor: AmrAttribution, kind: 'image' | 'video', taskId: string): Promise<void>;
  downloadVideoContent(actor: AmrAttribution, taskId: string): Promise<{ bytes: Buffer; mimeType: string }>;
  downloadBinary(url: string): Promise<{ bytes: Buffer; mimeType: string }>;
}

const API_PREFIX = '/api';
const VIDEO_TASKS_PATH = `${API_PREFIX}/v1/media/videos/tasks`;
const IMAGE_GEN_PATH = `${API_PREFIX}/v1/media/images/generations`;
const IMAGE_EDIT_PATH = `${API_PREFIX}/v1/media/images/edits`;
const IMAGE_TASKS_PATH = `${API_PREFIX}/v1/media/images/tasks`;
const MEDIA_UPLOADS_PATH = `${API_PREFIX}/v1/media/uploads`;
const MEDIA_MODELS_PATH = `${API_PREFIX}/v1/media/models`;
const CHAT_COMPLETIONS_PATH = '/v1/chat/completions';

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

async function readBoundedText(response: Response, maxBytes = 4096): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const take = Math.min(value.byteLength, maxBytes - total);
      chunks.push(value.subarray(0, take));
      total += take;
      if (value.byteLength >= maxBytes - total + take) break;
    }
  } catch {
    // fail-open: return partial diagnostic bytes collected so far.
  } finally {
    void reader.cancel().catch(() => {
      // fail-open: best-effort stream cancel after bounded sniff.
    });
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function parseErrorResponse(response: Response): Promise<AmrUpstreamError> {
  const raw = await readBoundedText(response);
  let code = `HTTP_${response.status}`;
  let message = `AMR request failed (HTTP ${response.status})`;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const errObj =
      parsed.error && typeof parsed.error === 'object' ? (parsed.error as Record<string, unknown>) : parsed;
    if (typeof errObj.code === 'string' && errObj.code.trim()) code = errObj.code.trim();
    if (typeof errObj.message === 'string' && errObj.message.trim()) {
      message = errObj.message.trim();
    } else if (typeof parsed.message === 'string' && parsed.message.trim()) {
      message = parsed.message.trim();
    }
  } catch {
    // fail-open: non-JSON error body; keep status-based diagnostic message.
    if (raw.trim()) message = `${message}: ${raw.trim().slice(0, 200)}`;
  }
  return new AmrUpstreamError(response.status, code, message);
}

function parseMediaTaskPayload(raw: Record<string, unknown>, rawStatus?: number): AmrMediaTaskResult {
  const taskId = typeof raw.task_id === 'string' ? raw.task_id.trim() : typeof raw.id === 'string' ? raw.id.trim() : undefined;
  const rawState = typeof raw.status === 'string' ? raw.status.trim().toLowerCase() : '';
  const items = Array.isArray(raw.assets) ? raw.assets : Array.isArray(raw.data) ? raw.data : [];
  const first = (items[0] && typeof items[0] === 'object' ? items[0] : null) as Record<string, unknown> | null;
  const resultObj = raw.result && typeof raw.result === 'object' ? (raw.result as Record<string, unknown>) : null;
  const outputObj = raw.output && typeof raw.output === 'object' ? (raw.output as Record<string, unknown>) : null;
  const firstStr = (...candidates: unknown[]): string | undefined => {
    for (const c of candidates) {
      if (typeof c === 'string' && c.trim()) return c.trim();
    }
    return undefined;
  };
  const assetUrl = firstStr(
    first?.url,
    first?.video_url,
    first?.image_url,
    resultObj?.video_url,
    resultObj?.image_url,
    resultObj?.url,
    outputObj?.video_url,
    outputObj?.image_url,
    outputObj?.url,
    raw.video_url,
    raw.image_url,
    raw.url,
  );
  const b64Json = firstStr(first?.b64_json, resultObj?.b64_json, outputObj?.b64_json, raw.b64_json);
  const mimeType = firstStr(first?.mime_type, resultObj?.mime_type, outputObj?.mime_type, raw.mime_type);
  const progress = typeof raw.progress === 'number' && Number.isFinite(raw.progress) ? raw.progress : undefined;
  const errObj = raw.error && typeof raw.error === 'object' ? (raw.error as Record<string, unknown>) : null;
  const errorMessage =
    (typeof errObj?.message === 'string' && errObj.message.trim()) ||
    (typeof raw.error === 'string' && raw.error.trim()) ||
    (typeof raw.message === 'string' && rawState === 'failed' && raw.message.trim()) ||
    undefined;

  if (
    rawState === 'failed' ||
    rawState === 'error' ||
    rawState === 'cancelled' ||
    rawState === 'canceled' ||
    rawState === 'expired'
  ) {
    const fallbackMsg =
      rawState === 'cancelled' || rawState === 'canceled'
        ? 'Generation cancelled'
        : rawState === 'expired'
          ? 'Generation expired'
          : 'Generation failed';
    return { taskId, status: 'failed', progress, errorMessage: errorMessage ?? fallbackMsg, rawStatus };
  }
  if (assetUrl || b64Json || rawState === 'succeeded' || rawState === 'completed' || rawState === 'done') {
    return { taskId, status: 'succeeded', progress: 100, assetUrl, b64Json, mimeType, rawStatus };
  }
  return {
    taskId,
    status: rawState === 'queued' || rawState === 'pending' ? 'queued' : 'running',
    progress,
    rawStatus,
  };
}

function extractNumericValues(raw: unknown): number[] {
  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).values)
      ? ((raw as Record<string, unknown>).values as unknown[])
      : [];
  return [...new Set(arr.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0))].sort((a, b) => a - b);
}

function extractStringValues(raw: unknown): string[] {
  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).values)
      ? ((raw as Record<string, unknown>).values as unknown[])
      : [];
  return [...new Set(arr.filter((v): v is string => typeof v === 'string').map((v) => v.trim()).filter(Boolean))];
}

function extractProfileRatios(profiles: unknown): string[] {
  if (!profiles || typeof profiles !== 'object') return [];
  const p = profiles as Record<string, unknown>;
  const rawGroup = p.generations ?? p.edits;
  const group = Array.isArray(rawGroup)
    ? rawGroup
    : rawGroup && typeof rawGroup === 'object' && Array.isArray((rawGroup as Record<string, unknown>).profiles)
      ? ((rawGroup as Record<string, unknown>).profiles as unknown[])
      : [];
  const ratios: string[] = [];
  for (const entry of group) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const ratio =
      (typeof rec.aspect_ratio === 'string' && rec.aspect_ratio.trim()) ||
      (typeof rec.ratio === 'string' && rec.ratio.trim()) ||
      '';
    if (ratio) ratios.push(ratio);
  }
  return [...new Set(ratios)];
}

function normalizeCatalogModel(raw: unknown): AmrCatalogModel | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (item.enabled === false || item.available === false) return null;
  const modelId =
    (typeof item.model === 'string' && item.model.trim()) ||
    (typeof item.model_id === 'string' && item.model_id.trim()) ||
    (typeof item.id === 'string' && item.id.trim()) ||
    '';
  if (!modelId) return null;

  const rawKind = typeof item.kind === 'string' ? item.kind.trim().toLowerCase() : '';
  const rawModality = typeof item.modality === 'string' ? item.modality.trim().toLowerCase() : '';
  let modality: AmrCatalogModel['modality'] | null = null;
  if (rawKind) {
    if (rawKind === 'image') modality = 'image';
    else if (rawKind === 'video') modality = 'video';
    else if (rawKind === 'audio' || rawKind.startsWith('audio_')) modality = 'audio';
    else if (rawKind === 'text' || rawKind === 'chat') modality = 'text';
    else return null;
  } else if (rawModality === 'image' || rawModality === 'video' || rawModality === 'audio' || rawModality === 'text') {
    modality = rawModality;
  } else {
    modality = /seedream|banana|imagen|flux|image/i.test(modelId) ? 'image' : 'video';
  }

  const caps = (
    item.capabilities && typeof item.capabilities === 'object'
      ? item.capabilities
      : item.parameters && typeof item.parameters === 'object'
        ? item.parameters
        : {}
  ) as Record<string, unknown>;

  const supportedDurations = (() => {
    const fromCaps = extractNumericValues(caps.durations);
    if (fromCaps.length > 0) return fromCaps;
    return extractNumericValues(item.supported_durations);
  })();

  const durationsObj = caps.durations && typeof caps.durations === 'object' && !Array.isArray(caps.durations)
    ? (caps.durations as Record<string, unknown>)
    : undefined;
  const defaultDurationSec =
    typeof durationsObj?.default === 'number' && Number.isFinite(durationsObj.default)
      ? durationsObj.default
      : typeof item.default_duration === 'number' && Number.isFinite(item.default_duration)
        ? item.default_duration
        : undefined;

  const supportedRatios = (() => {
    const fromRatios = extractStringValues(caps.ratios);
    if (fromRatios.length > 0) return fromRatios;
    const fromAspectRatios = extractStringValues(caps.aspect_ratios);
    if (fromAspectRatios.length > 0) return fromAspectRatios;
    const fromTop = extractStringValues(item.aspect_ratios);
    if (fromTop.length > 0) return fromTop;
    return extractProfileRatios(caps.profiles);
  })();

  const maxInputImages =
    typeof caps.max_input_images === 'number' && Number.isFinite(caps.max_input_images) && caps.max_input_images >= 0
      ? caps.max_input_images
      : typeof item.max_input_images === 'number' && Number.isFinite(item.max_input_images) && item.max_input_images >= 0
        ? item.max_input_images
        : undefined;

  const supportsAudioToggle = (() => {
    if (caps.audio === false || caps.generate_audio === false) return false;
    if (caps.audio === true || caps.generate_audio === true) return true;
    const audioValues = extractStringValues(caps.audio).map((v) => v.toLowerCase());
    if (audioValues.length > 0) {
      return audioValues.includes('on') && audioValues.includes('off');
    }
    if (typeof item.supports_audio_toggle === 'boolean') return item.supports_audio_toggle;
    return /seedance-2-[56]/i.test(modelId);
  })();

  const label =
    (typeof item.display_name === 'string' && item.display_name.trim()) ||
    (typeof item.label === 'string' && item.label.trim()) ||
    (typeof item.name === 'string' && item.name.trim()) ||
    modelId;
  const description =
    (typeof item.llm_description === 'string' && item.llm_description.trim()) ||
    (typeof item.description === 'string' && item.description.trim()) ||
    undefined;

  return {
    id: `opendesign:${modelId}`,
    modelId,
    label,
    modality,
    ...(description ? { description } : {}),
    ...(maxInputImages !== undefined ? { maxInputImages } : {}),
    supportsAudioToggle,
    ...(supportedDurations.length > 0 ? { supportedDurations } : {}),
    ...(supportedRatios.length > 0 ? { supportedRatios } : {}),
    ...(defaultDurationSec !== undefined ? { defaultDurationSec } : {}),
  };
}

export interface AmrClientOptions {
  readonly apiInternalUrl: string;
  readonly linkInternalUrl?: string;
  readonly internalToken: string;
  readonly fetchImpl?: typeof fetch;
}

export function createAmrClient(options: AmrClientOptions): CloudAmrClient {
  const apiBase = new URL(options.apiInternalUrl);
  const linkBase = options.linkInternalUrl ? new URL(options.linkInternalUrl) : apiBase;
  const token = options.internalToken.trim();
  if (
    !['http:', 'https:'].includes(apiBase.protocol) ||
    !['http:', 'https:'].includes(linkBase.protocol) ||
    !token
  ) {
    throw new Error('Invalid AMR client configuration');
  }
  const fetchImpl = options.fetchImpl ?? fetch;

  function buildHeaders(
    actor: AmrAttribution,
    extras?: { idempotencyKey?: string; json?: boolean; includeRole?: boolean },
  ): Record<string, string> {
    const includeRole = extras?.includeRole ?? true;
    return {
      'x-internal-token': token,
      'x-workspace-team-id': actor.workspaceId,
      'x-vela-workspace-id': actor.workspaceId,
      'x-workspace-member-id': actor.memberId,
      ...(includeRole ? { 'x-workspace-role': actor.role } : {}),
      ...(actor.appUserId ? { 'x-vela-product-app-user-id': actor.appUserId } : {}),
      ...(extras?.idempotencyKey ? { 'Idempotency-Key': extras.idempotencyKey } : {}),
      ...(extras?.json ? { 'Content-Type': 'application/json' } : {}),
    };
  }

  return {
    async listMediaModels(actor) {
      const response = await fetchImpl(new URL(MEDIA_MODELS_PATH, apiBase), {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
        headers: buildHeaders(actor),
      });
      if (!response.ok) throw await parseErrorResponse(response);
      const data = (await response.json()) as { models?: unknown[]; data?: unknown[] };
      const list = Array.isArray(data.models) ? data.models : Array.isArray(data.data) ? data.data : [];
      return list
        .map(normalizeCatalogModel)
        .filter((item): item is AmrCatalogModel => item !== null);
    },

    async chatCompletion(actor, input) {
      const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
      if (input.systemPrompt?.trim()) {
        messages.push({ role: 'system', content: input.systemPrompt.trim() });
      }
      messages.push({ role: 'user', content: input.prompt });
      const timeoutSignal = AbortSignal.timeout(120_000);
      const signal = input.signal ? AbortSignal.any([input.signal, timeoutSignal]) : timeoutSignal;
      const response = await fetchImpl(new URL(CHAT_COMPLETIONS_PATH, linkBase), {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: buildHeaders(actor, {
          idempotencyKey: input.idempotencyKey,
          json: true,
          includeRole: false,
        }),
        body: JSON.stringify({
          model: input.model,
          messages,
          max_tokens: Math.min(8192, Math.max(2048, input.maxTokens ?? 4096)),
          ...(typeof input.temperature === 'number' ? { temperature: input.temperature } : {}),
        }),
      });
      if (!response.ok) throw await parseErrorResponse(response);
      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: unknown }; text?: unknown; finish_reason?: string }>;
      };
      const first = payload.choices?.[0];
      let text = '';
      if (typeof first?.message?.content === 'string') {
        text = first.message.content.trim();
      } else if (Array.isArray(first?.message?.content)) {
        text = first.message.content
          .map((part) =>
            typeof part === 'string'
              ? part
              : part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string'
                ? (part as { text: string }).text
                : '',
          )
          .join('')
          .trim();
      } else if (typeof first?.text === 'string') {
        text = first.text.trim();
      }
      return { model: input.model, text, finishReason: first?.finish_reason };
    },

    async uploadMedia(actor, bytes, mimeType, seed) {
      const effectiveMime = detectMediaMimeType(bytes, mimeType);
      const initRes = await fetchImpl(new URL(MEDIA_UPLOADS_PATH, apiBase), {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
        headers: buildHeaders(actor, {
          idempotencyKey: sha256Hex(`wf-upload-init:${seed}`),
          json: true,
        }),
        body: JSON.stringify({ size_bytes: bytes.byteLength, mime_type: effectiveMime }),
      });
      if (!initRes.ok) throw await parseErrorResponse(initRes);
      const created = (await initRes.json()) as { asset_id?: string; upload_url?: string };
      if (!created.asset_id || !created.upload_url) {
        throw new AmrUpstreamError(502, 'INVALID_UPLOAD_INIT', 'AMR upload init returned incomplete payload');
      }

      const putRes = await fetchImpl(created.upload_url, {
        method: 'PUT',
        headers: { 'Content-Type': effectiveMime, 'Content-Length': String(bytes.byteLength) },
        body: bytes as unknown as BodyInit,
        signal: AbortSignal.timeout(60_000),
      });
      if (!putRes.ok) throw await parseErrorResponse(putRes);

      const commitRes = await fetchImpl(
        new URL(`${MEDIA_UPLOADS_PATH}/${encodeURIComponent(created.asset_id)}/commit`, apiBase),
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(30_000),
          headers: buildHeaders(actor, {
            idempotencyKey: sha256Hex(`wf-upload-commit:${seed}`),
            json: true,
          }),
          body: '{}',
        },
      );
      if (!commitRes.ok) throw await parseErrorResponse(commitRes);
      return created.asset_id;
    },

    async submitImage(actor, idempotencyKey, payload) {
      const hasImages = Array.isArray(payload.images) && payload.images.length > 0;
      const response = await fetchImpl(new URL(hasImages ? IMAGE_EDIT_PATH : IMAGE_GEN_PATH, apiBase), {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(120_000),
        headers: buildHeaders(actor, { idempotencyKey, json: true }),
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw await parseErrorResponse(response);
      const json = (await response.json()) as Record<string, unknown>;
      return parseMediaTaskPayload(json, response.status);
    },

    async inspectImageTask(actor, taskId) {
      const response = await fetchImpl(new URL(`${IMAGE_TASKS_PATH}/${encodeURIComponent(taskId)}`, apiBase), {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
        headers: buildHeaders(actor),
      });
      if (!response.ok) throw await parseErrorResponse(response);
      return parseMediaTaskPayload((await response.json()) as Record<string, unknown>, response.status);
    },

    async submitVideo(actor, idempotencyKey, payload) {
      const response = await fetchImpl(new URL(VIDEO_TASKS_PATH, apiBase), {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(90_000),
        headers: buildHeaders(actor, { idempotencyKey, json: true }),
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw await parseErrorResponse(response);
      return parseMediaTaskPayload((await response.json()) as Record<string, unknown>, response.status);
    },

    async inspectVideoTask(actor, taskId) {
      const response = await fetchImpl(new URL(`${VIDEO_TASKS_PATH}/${encodeURIComponent(taskId)}`, apiBase), {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
        headers: buildHeaders(actor),
      });
      if (!response.ok) throw await parseErrorResponse(response);
      return parseMediaTaskPayload((await response.json()) as Record<string, unknown>, response.status);
    },

    async cancelTask(actor, kind, taskId) {
      const cleanId = taskId.trim();
      if (!cleanId) return;
      const basePath = kind === 'video' ? VIDEO_TASKS_PATH : IMAGE_TASKS_PATH;
      const response = await fetchImpl(new URL(`${basePath}/${encodeURIComponent(cleanId)}`, apiBase), {
        method: 'DELETE',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
        headers: buildHeaders(actor),
      });
      // 404/409/410 indicate the upstream task already finished or expired.
      if (response.ok || response.status === 404 || response.status === 409 || response.status === 410) {
        void response.body?.cancel().catch(() => {
          // fail-open: drain cancellation response body cleanly.
        });
        return;
      }
      throw await parseErrorResponse(response);
    },

    async downloadVideoContent(actor, taskId) {
      const response = await fetchImpl(
        new URL(`${VIDEO_TASKS_PATH}/${encodeURIComponent(taskId)}/content`, apiBase),
        {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(120_000),
          headers: buildHeaders(actor),
        },
      );
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')?.trim();
        void response.body?.cancel().catch(() => {
          // fail-open: drain redirect body cleanly before following Location.
        });
        if (!location) {
          throw new AmrUpstreamError(502, 'MISSING_CONTENT_REDIRECT', 'Video content redirect lacked Location header');
        }
        return this.downloadBinary(location);
      }
      if (!response.ok) throw await parseErrorResponse(response);
      const bytes = Buffer.from(await response.arrayBuffer());
      const mimeType = detectMediaMimeType(bytes, response.headers.get('content-type') ?? 'video/mp4');
      return { bytes, mimeType };
    },

    async downloadBinary(url) {
      const response = await fetchImpl(url, {
        method: 'GET',
        signal: AbortSignal.timeout(120_000),
      });
      if (!response.ok) throw await parseErrorResponse(response);
      const bytes = Buffer.from(await response.arrayBuffer());
      const mimeType = detectMediaMimeType(bytes, response.headers.get('content-type') ?? undefined);
      return { bytes, mimeType };
    },
  };
}

// 1x1 dark PNG for offline mock mode
const MOCK_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

// Minimal valid ftyp MP4 header stub for mock tests (real FFmpeg tests generate real clips)
const MOCK_MP4_BYTES = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]),
  Buffer.alloc(64, 0),
]);

export function createMockAmrClient(): CloudAmrClient {
  let seq = 0;
  return {
    async listMediaModels() {
      return [
        {
          id: 'opendesign:seedream-5.0-flash',
          modelId: 'seedream-5.0-flash',
          label: 'Seedream 5.0 Flash',
          modality: 'image',
          supportedRatios: ['3:2', '9:16', '16:9', '1:1'],
        },
        {
          id: 'opendesign:doubao-seedance-2-6-261215',
          modelId: 'doubao-seedance-2-6-261215',
          label: 'Seedance 2.6 · 720P',
          modality: 'video',
          maxInputImages: 4,
          supportsAudioToggle: true,
          supportedDurations: [4, 5, 6, 7, 8, 9, 10],
          supportedRatios: ['9:16', '16:9', '1:1'],
          defaultDurationSec: 5,
        },
        {
          id: 'opendesign:magi-2',
          modelId: 'magi-2',
          label: 'Magi 2 · 1080P Flagship',
          modality: 'video',
          maxInputImages: 4,
          supportsAudioToggle: false,
          supportedDurations: [5, 8],
          supportedRatios: ['9:16', '16:9'],
          defaultDurationSec: 5,
        },
      ];
    },
    async chatCompletion(_actor, input) {
      return {
        model: input.model,
        text: JSON.stringify({
          title: 'Mock Drama Ad',
          visualStyle: 'Cinematic vertical short drama',
          continuityNote: 'Warm daylight studio interior with natural expressive acting and clear voices.',
          turnaroundPrompt:
            '3:2 character turnaround reference sheet on clean neutral studio backdrop, front side back views, strictly no text, no labels, no speech bubbles',
          characters: [
            { name: 'Host', appearance: 'Expressive young narrator', wardrobe: 'Clean casual jacket' },
          ],
          beats: [
            {
              index: 1,
              durationSec: 5,
              camera: 'Medium close-up with gentle push-in',
              action: 'Character reacts excitedly to the product',
              dialogue: 'Host: Ready for launch!',
              lines: [{ speaker: 'Host', text: 'Ready for launch!', startSec: 0.2 }],
              visualPrompt: 'Medium close-up of character speaking naturally to camera in warm daylight.',
            },
          ],
        }),
      };
    },
    async uploadMedia() {
      seq += 1;
      return `mock_asset_${seq}`;
    },
    async submitImage() {
      seq += 1;
      return { taskId: `mock_img_${seq}`, status: 'succeeded', progress: 100, b64Json: MOCK_PNG_BASE64, mimeType: 'image/png' };
    },
    async inspectImageTask(_actor, taskId) {
      return { taskId, status: 'succeeded', progress: 100, b64Json: MOCK_PNG_BASE64, mimeType: 'image/png' };
    },
    async submitVideo() {
      seq += 1;
      return { taskId: `mock_vid_${seq}`, status: 'succeeded', progress: 100, assetUrl: `mock://video/${seq}`, mimeType: 'video/mp4' };
    },
    async inspectVideoTask(_actor, taskId) {
      return { taskId, status: 'succeeded', progress: 100, assetUrl: `mock://video/${taskId}`, mimeType: 'video/mp4' };
    },
    async cancelTask() {},
    async downloadVideoContent() {
      return { bytes: Buffer.from(MOCK_MP4_BYTES), mimeType: 'video/mp4' };
    },
    async downloadBinary(url) {
      if (url.startsWith('mock://image/')) {
        return { bytes: Buffer.from(MOCK_PNG_BASE64, 'base64'), mimeType: 'image/png' };
      }
      return { bytes: Buffer.from(MOCK_MP4_BYTES), mimeType: 'video/mp4' };
    },
  };
}
