import { hash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { ModelDescriptor, ModelModality } from '../../../../packages/opentv-shared/types.ts';
import { toAtlasMediaInput } from './atlascloud.ts';

export const DEFAULT_WAVESPEED_BASE_URL = 'https://api.wavespeed.ai';

const CATALOG_TTL_MS = 15 * 60_000;
let cachedWaveSpeedModels: { key: string; fetchedAt: number; models: ModelDescriptor[] } | null = null;

function waveHeaders(apiKey: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    'User-Agent': 'OpenTV/1.0',
    ...extra,
  };
}

function classifyWaveSpeedType(rawType: string, id: string): ModelModality | null {
  const text = `${rawType} ${id}`.toLowerCase();
  if (/text-to-speech|tts|audio|music|sfx/.test(text)) return 'audio';
  if (/video|i2v|t2v/.test(text)) return 'video';
  if (/image|t2i|i2i|edit/.test(text)) return 'image';
  return null;
}

export async function listWaveSpeedModels(options: {
  apiKey?: string;
  baseUrl?: string;
  forceRefresh?: boolean;
  preview?: boolean;
  signal?: AbortSignal;
  onCatalogError?: (error: unknown) => void;
} = {}): Promise<ModelDescriptor[]> {
  if (!options.apiKey) return [];
  const baseUrl = (options.baseUrl || DEFAULT_WAVESPEED_BASE_URL).replace(/\/$/, '');
  const key = hash('sha256', JSON.stringify([baseUrl, options.apiKey]));
  const cached = !options.preview && !options.forceRefresh && cachedWaveSpeedModels?.key === key ? cachedWaveSpeedModels : null;
  if (cached && Date.now() - cached.fetchedAt < CATALOG_TTL_MS) return cached.models;
  try {
    const res = await fetch(`${baseUrl}/api/v3/models`, {
      headers: waveHeaders(options.apiKey, { Accept: 'application/json' }),
      signal: options.signal ?? AbortSignal.timeout(12_000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { code?: number; data?: any[] };
    const rows = Array.isArray(json?.data) ? json.data : [];
    const models: ModelDescriptor[] = [];
    for (const row of rows) {
      const modelId = typeof row?.model_id === 'string' ? row.model_id : '';
      if (!modelId) continue;
      const modality = classifyWaveSpeedType(String(row?.type || ''), modelId);
      if (!modality) continue;
      const label = String(row?.name || row?.display_name || modelId);
      models.push({
        id: `wavespeed:${modelId}`,
        name: label,
        displayName: label,
        providerId: 'wavespeed',
        providerKind: 'wavespeed',
        modality,
        categories: [String(row?.type || modality).toUpperCase()],
        costTier: 'standard',
        priceLabel: 'WaveSpeed BYOK',
      });
    }
    if (!options.preview) cachedWaveSpeedModels = { key, fetchedAt: Date.now(), models };
    return models;
  } catch (error) {
    options.onCatalogError?.(error);
    return cached?.models ?? [];
  }
}

function extractWaveSpeedOutputs(data: any, modality: ModelModality): string[] {
  const raw =
    data?.outputs ??
    (modality === 'image'
      ? data?.images ?? data?.image
      : modality === 'video'
        ? data?.video ?? data?.videos
        : data?.audio ?? data?.audios);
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

export async function generateWaveSpeedMedia(opts: {
  apiKey: string;
  model: string;
  modality: Exclude<ModelModality, 'text'>;
  prompt: string;
  image?: string | Buffer;
  extraParams?: Record<string, unknown>;
  baseUrl?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ urls: string[]; predictionId: string }> {
  const baseUrl = (opts.baseUrl || DEFAULT_WAVESPEED_BASE_URL).replace(/\/$/, '');
  const modelId = opts.model.startsWith('wavespeed:') ? opts.model.slice('wavespeed:'.length) : opts.model;
  const headers = waveHeaders(opts.apiKey, { 'Content-Type': 'application/json' });
  const isTts = opts.modality === 'audio' && /tts|speech/i.test(modelId);

  const payload: Record<string, unknown> = {
    ...(opts.extraParams ?? {}),
    [isTts ? 'text' : 'prompt']: opts.prompt,
  };
  if (opts.image) {
    payload.image = await toAtlasMediaInput(opts.image);
  }

  const submitRes = await fetch(`${baseUrl}/api/v3/${modelId}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: opts.signal ?? AbortSignal.timeout(90_000),
  });
  const submitJson = (await submitRes.json().catch(() => null)) as { code?: number; data?: any; message?: string } | null;
  if (!submitRes.ok || (submitJson?.code !== undefined && String(submitJson.code) !== '200')) {
    throw new Error(`WaveSpeed submit error (${submitRes.status}): ${submitJson?.message || JSON.stringify(submitJson ?? {})}`);
  }
  let data = submitJson?.data ?? submitJson;
  const taskId = String(data?.id || '');
  if (!taskId) throw new Error('WaveSpeed did not return prediction id');

  const deadline = Date.now() + (opts.timeoutMs ?? (opts.modality === 'video' ? 300_000 : 180_000));
  while (Date.now() < deadline) {
    if (data?.status === 'completed' || data?.status === 'succeeded') {
      const urls = extractWaveSpeedOutputs(data, opts.modality);
      if (!urls.length) throw new Error('WaveSpeed completed without media output');
      return { urls, predictionId: taskId };
    }
    if (['failed', 'cancelled', 'canceled', 'timeout', 'deleted'].includes(String(data?.status))) {
      throw new Error(`WaveSpeed generation ${data?.status}`);
    }
    opts.signal?.throwIfAborted();
    await delay(opts.modality === 'video' ? 4_000 : 2_000, undefined, { signal: opts.signal });
    const pollRes = await fetch(`${baseUrl}/api/v3/predictions/${encodeURIComponent(taskId)}/result`, {
      headers: waveHeaders(opts.apiKey),
      signal: opts.signal ?? AbortSignal.timeout(30_000),
    });
    if (!pollRes.ok) {
      if (pollRes.status >= 500 || pollRes.status === 429) continue;
      throw new Error(`WaveSpeed poll HTTP ${pollRes.status}`);
    }
    const pollJson = (await pollRes.json()) as { code?: number; data?: any };
    data = pollJson?.data ?? pollJson;
  }
  throw new Error(`WaveSpeed ${opts.modality} generation timed out`);
}
