import { setTimeout as delay } from 'node:timers/promises';
import type { AssetReferenceRole } from '../shared/asset-library.ts';
import { isSpeechModel } from '../shared/audio-kind.ts';
import type { GenerationJob, Model } from '../shared/gateway.ts';
import { apiJson, boundedUpstreamCode, ProviderError, retryRead, withErrorMeta, type Fetcher } from './network.ts';
import { normalizeModels } from './catalog.ts';
import { opendesign } from './opendesign.ts';
import { registeredProvider, type MediaProviderId } from '../shared/provider-registry.ts';

const atlasOrigin = registeredProvider('atlascloud')!.baseUrl;
const falOrigin = registeredProvider('fal')!.baseUrl;
const waveSpeedOrigin = registeredProvider('wavespeed')!.baseUrl;

/** Queue/submission POSTs on built-in BYOK providers (Atlas, WaveSpeed, fal) can exceed 30s under load. */
export const BUILTIN_SUBMIT_TIMEOUT_MS = 120_000;

export type ProviderContext = { key: string; fetcher: Fetcher; signal: AbortSignal;
  baseUrl?: string;
  /** Snapshotted input images, in the caller's order. */
  references?: { file: string; mimeType: string; bytes: number; role?: AssetReferenceRole }[];
  /** Keeps provider result metadata (for example speech timestamps) with the job. */
  result?: (data: Record<string, unknown>, remoteTerminal?: boolean) => Promise<void>;
  progress: (phase: string, remoteId?: string) => Promise<void>; pollMs?: number };
export interface ProviderAdapter { generate(job: GenerationJob, context: ProviderContext): Promise<(string | Buffer)[]> }
function outputs(body: any, modality: string): string[] {
  const raw = body?.outputs ?? (modality === 'image' ? body?.images ?? body?.image : modality === 'video' ? body?.video ?? body?.videos : body?.audio ?? body?.audio_file ?? body?.audios);
  return (Array.isArray(raw) ? raw : [raw]).flatMap(item => typeof item === 'string' ? [item] : typeof item?.url === 'string' ? [item.url] : []).slice(0, 8);
}
// Documented provider numeric task codes mapped onto the closed telemetry allowlist;
// other finite non-zero numeric task codes are stringified so telemetry intentionally folds them to 'other'.
const atlasTaskCodes: Readonly<Record<number, string>> = {
  1039: 'content_policy_violation',
};
const waveSpeedTaskCodes: Readonly<Record<number, string>> = {
  1200: 'content_policy_violation',
  1400: 'invalid_request',
  1401: 'invalid_request',
  1407: 'insufficient_balance',
  5000: 'internal_error',
  5003: 'service_unavailable',
  5004: 'timeout',
};
function parseTaskCodeValue(candidate: unknown, numericMap?: Readonly<Record<number, string>>, ignoreEnvelopeStatus = false): string | undefined {
  if (typeof candidate === 'number') {
    if (!Number.isSafeInteger(candidate) || candidate === 0) return undefined;
    if (ignoreEnvelopeStatus && candidate >= 100 && candidate <= 599) return undefined;
    return numericMap?.[candidate] ?? boundedUpstreamCode(String(candidate));
  }
  if (typeof candidate === 'string') {
    if (/^\d+$/.test(candidate)) {
      const n = Number(candidate);
      if (!Number.isSafeInteger(n) || n === 0) return undefined;
      if (ignoreEnvelopeStatus && n >= 100 && n <= 599) return undefined;
      return numericMap?.[n] ?? boundedUpstreamCode(candidate);
    }
    return boundedUpstreamCode(candidate);
  }
  return undefined;
}
function extractAsyncUpstreamCode(raw: unknown, numericMap?: Readonly<Record<number, string>>, ignoreEnvelopeStatus = true): string | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as { error_code?: unknown; code?: unknown; error?: unknown };
  const nested = obj.error && typeof obj.error === 'object' ? obj.error as { code?: unknown; error_code?: unknown } : undefined;
  return parseTaskCodeValue(obj.error_code, numericMap, false)
    ?? parseTaskCodeValue(nested?.code, numericMap, false)
    ?? parseTaskCodeValue(nested?.error_code, numericMap, false)
    ?? parseTaskCodeValue(obj.code, numericMap, ignoreEnvelopeStatus);
}
function predictionData(body: any, provider: string, numericMap?: Readonly<Record<number, string>>) {
  if (body.code !== undefined && String(body.code) !== '200') {
    const rawCode = Number(body.code);
    const upstreamCode = extractAsyncUpstreamCode(body, numericMap, true);
    // Only forward valid HTTP status codes (100-599) or explicit transient service codes (5000/5003 -> 503);
    // non-HTTP vendor business codes (e.g. 1039 content policy, 1407 insufficient balance) must not look like HTTP >=500.
    const httpStatus = Number.isInteger(rawCode) && rawCode >= 100 && rawCode <= 599
      ? rawCode
      : (rawCode === 5000 || rawCode === 5003 ? 503 : undefined);
    throw new ProviderError(`${provider} rejected the request`, httpStatus, upstreamCode, 'api');
  }
  return body.data ?? body;
}
const atlas: ProviderAdapter = {
  async generate(job, ctx) {
    const auth = { Authorization: `Bearer ${ctx.key}`, 'Content-Type': 'application/json' };
    const payload = { ...job.model.defaults, ...job.parameters, model: job.model.modelId, [job.model.mode === 'text-to-speech' ? 'text' : 'prompt']: job.prompt };
    const endpoint = { image: 'generateImage', video: 'generateVideo', audio: 'generateAudio' }[job.modality];
    const data = predictionData(await apiJson(ctx.fetcher, `${atlasOrigin}/api/v1/model/${endpoint}`, {
      method: 'POST', headers: auth, body: JSON.stringify(payload), signal: ctx.signal,
    }, { timeoutMs: BUILTIN_SUBMIT_TIMEOUT_MS }), 'Atlas', atlasTaskCodes);
    if (!data.id || !/^[a-zA-Z0-9_-]+$/.test(String(data.id))) throw new Error('Atlas did not return a prediction ID');
    await ctx.progress('submitted', String(data.id));
    const pollRetryOpts = ctx.pollMs !== undefined ? { baseDelayMs: Math.min(ctx.pollMs, 2000) } : undefined;
    for (;;) {
      await delay(ctx.pollMs ?? (job.modality === 'video' ? 5000 : 2000), undefined, { signal: ctx.signal });
      const result = await retryRead(
        async () => predictionData(await apiJson(ctx.fetcher, `${atlasOrigin}/api/v1/model/prediction/${data.id}`, { headers: auth, signal: ctx.signal }), 'Atlas', atlasTaskCodes),
        ctx.signal,
        4,
        () => ctx.progress('reconnecting'),
        () => ctx.progress('generating'),
        pollRetryOpts,
      );
      if (['completed', 'succeeded'].includes(result.status)) {
        const media = outputs(result, job.modality);
        if (!media.length) throw new Error('Atlas completed without media output');
        return media.map(value => !/^(https:|data:)/.test(value) && job.modality === 'image' && /^[A-Za-z0-9+/=\s]+$/.test(value) ? `data:image/png;base64,${value}` : value);
      }
      if (['failed', 'timeout', 'cancelled', 'canceled'].includes(result.status)) {
        await ctx.progress('remote_failed');
        throw withErrorMeta(new Error(`Atlas generation ${result.status}`), { upstreamCode: extractAsyncUpstreamCode(result, atlasTaskCodes) });
      }
      await ctx.progress('generating');
    }
  },
};
export async function waveSpeedModels(key: string, fetcher: Fetcher): Promise<Model[]> {
  const rows = predictionData(await apiJson(fetcher, waveSpeedOrigin + '/api/v3/models', { headers: { Authorization: `Bearer ${key}` } }), 'WaveSpeed', waveSpeedTaskCodes);
  if (!Array.isArray(rows)) throw new Error('WaveSpeed catalogue format changed');
  return normalizeModels('wavespeed', rows);
}
const wavespeed: ProviderAdapter = {
  async generate(job, ctx) {
    const headers = { Authorization: `Bearer ${ctx.key}`, 'Content-Type': 'application/json' };
    const payload = { ...job.model.defaults, ...job.parameters, [job.model.mode === 'text-to-speech' ? 'text' : 'prompt']: job.prompt };
    let data = predictionData(await apiJson(ctx.fetcher, `${waveSpeedOrigin}/api/v3/${job.model.modelId}`, {
      method: 'POST', headers, body: JSON.stringify(payload), signal: ctx.signal,
    }, { timeoutMs: BUILTIN_SUBMIT_TIMEOUT_MS }), 'WaveSpeed', waveSpeedTaskCodes);
    if (typeof data.id !== 'string' || !/^[a-zA-Z0-9_-]{1,180}$/.test(data.id)) throw new Error('WaveSpeed did not return a prediction ID');
    const taskId = data.id;
    await ctx.progress('submitted', taskId);
    const pollRetryOpts = ctx.pollMs !== undefined ? { baseDelayMs: Math.min(ctx.pollMs, 2000) } : undefined;
    for (;;) {
      if (data.status === 'completed') {
        const media = outputs(data, job.modality);
        if (!media.length) throw new Error('WaveSpeed completed without media output');
        return media;
      }
      if (['failed', 'cancelled', 'canceled', 'timeout', 'deleted'].includes(data.status)) {
        await ctx.progress('remote_failed');
        throw withErrorMeta(new Error(`WaveSpeed generation ${data.status}`), { upstreamCode: extractAsyncUpstreamCode(data, waveSpeedTaskCodes) });
      }
      await delay(ctx.pollMs ?? (job.modality === 'video' ? 5000 : 2000), undefined, { signal: ctx.signal });
      data = await retryRead(
        async () => predictionData(await apiJson(ctx.fetcher, `${waveSpeedOrigin}/api/v3/predictions/${taskId}/result`, { headers, signal: ctx.signal }), 'WaveSpeed', waveSpeedTaskCodes),
        ctx.signal,
        4,
        () => ctx.progress('reconnecting'),
        () => ctx.progress('generating'),
        pollRetryOpts,
      );
      await ctx.progress('generating');
    }
  },
};
function falUrl(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('fal did not return a queue URL');
  const url = new URL(raw);
  if (url.origin !== falOrigin || url.username || url.password) throw new Error('fal returned an untrusted queue URL');
  return url.href;
}
const fal: ProviderAdapter = {
  async generate(job, ctx) {
    const headers = { Authorization: `Key ${ctx.key}`, 'Content-Type': 'application/json' };
    // ElevenLabs sound-effects and most Fal TTS endpoints accept `text` instead of `prompt`;
    // Kokoro TTS and other Fal SFX/music endpoints (e.g. CassetteAI / MMAudio) expect `prompt`.
    const isElevenLabsSfx = /(?:^|\/)elevenlabs\/sound-effects(?:\/|$)/i.test(job.model.modelId);
    const isKokoro = /(?:^|\/)kokoro(?:[-_./]|$)/i.test(job.model.modelId);
    const textInput = job.model.modality === 'audio'
      && (isElevenLabsSfx || (isSpeechModel(job.model) && !isKokoro));
    const promptField = textInput ? 'text' : 'prompt';
    const payload = { ...job.model.defaults, ...job.parameters, [promptField]: job.prompt };
    const submitted = await apiJson(
      ctx.fetcher,
      `${falOrigin}/${job.model.modelId}`,
      { method: 'POST', headers, body: JSON.stringify(payload), signal: ctx.signal },
      { timeoutMs: BUILTIN_SUBMIT_TIMEOUT_MS },
    );
    const statusUrl = falUrl(submitted.status_url), resultUrl = falUrl(submitted.response_url);
    const cancelUrl = submitted.cancel_url ? falUrl(submitted.cancel_url) : undefined;
    if (typeof submitted.request_id !== 'string') throw new Error('fal did not return a request ID');
    await ctx.progress('submitted', submitted.request_id);
    const pollRetryOpts = ctx.pollMs !== undefined ? { baseDelayMs: Math.min(ctx.pollMs, 2000) } : undefined;
    try {
      for (;;) {
        await delay(ctx.pollMs ?? 2000, undefined, { signal: ctx.signal });
        const status = await retryRead(
          () => apiJson(ctx.fetcher, statusUrl, { headers, signal: ctx.signal }),
          ctx.signal,
          4,
          () => ctx.progress('reconnecting'),
          () => ctx.progress('generating'),
          pollRetryOpts,
        );
        if (status.status === 'COMPLETED') {
          if (status.error) {
            await ctx.progress('remote_failed');
            throw withErrorMeta(new Error('fal generation failed'), { upstreamCode: extractAsyncUpstreamCode(status.error, undefined, false) });
          }
          const result = await retryRead(
            () => apiJson(ctx.fetcher, resultUrl, { headers, signal: ctx.signal }),
            ctx.signal,
            4,
            () => ctx.progress('reconnecting'),
            () => ctx.progress('generating'),
            pollRetryOpts,
          );
          const media = outputs(result, job.modality);
          if (!media.length) throw new Error('fal completed without media output');
          return media;
        }
        if (!['IN_QUEUE', 'IN_PROGRESS'].includes(status.status)) throw new Error('fal returned an unknown task status');
        await ctx.progress(status.status === 'IN_QUEUE' ? 'provider-queue' : 'generating');
      }
    } finally {
      if (ctx.signal.aborted && cancelUrl) {
        await ctx.fetcher(cancelUrl, { method: 'PUT', headers, redirect: 'error', signal: AbortSignal.timeout(5000) }).then(r => r.body?.cancel(), () => {});
      }
    }
  },
};
/** Add providers here without changing Studio, job persistence or the MCP contract. */
export const providerAdapters: Record<MediaProviderId, ProviderAdapter> = { atlascloud: atlas, fal, opendesign, wavespeed };
