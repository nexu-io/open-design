import { setTimeout as delay } from 'node:timers/promises';
import type { ProviderConfig, ProviderTestResult } from '../../../../packages/opentv-shared/types.ts';
import { buildProviderConnectionFailure, extractSafeEndpointTarget } from '../../../../packages/opentv-shared/provider-errors.ts';

export const DEFAULT_TELA_URL = 'http://127.0.0.1:8765';

export interface TelaMediaInput {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}

export interface TelaMediaOutput {
  buffer: Buffer;
  mimeType: string;
  sourceUrl?: string;
}

export interface TelaVideoGenerationOptions {
  baseUrl?: string;
  apiKey?: string;
  model: string;
  prompt: string;
  image?: string | Buffer;
  lastImage?: string | Buffer;
  referenceImages?: Array<string | Buffer>;
  duration?: number;
  width: number;
  height: number;
  seed?: number;
  signal?: AbortSignal;
  onProgress?: (status: string) => void | Promise<void>;
  resolveMedia: (
    input: string | Buffer,
    fallbackName: string,
    signal?: AbortSignal,
  ) => Promise<TelaMediaInput>;
}

export interface TelaImageGenerationOptions {
  baseUrl?: string;
  apiKey?: string;
  model: string;
  prompt: string;
  width: number;
  height: number;
  referenceImages?: Array<string | Buffer>;
  seed?: number;
  signal?: AbortSignal;
  onProgress?: (status: string) => void | Promise<void>;
  resolveMedia: (
    input: string | Buffer,
    fallbackName: string,
    signal?: AbortSignal,
  ) => Promise<TelaMediaInput>;
}

export interface TelaGenerationResult {
  outputs: TelaMediaOutput[];
  predictionId?: string;
}

interface TelaHealthResponse {
  status?: string;
  version?: string;
  tela_version?: string;
  gpu?: string;
  device?: string;
  vram_free_gb?: number;
  vram_total_gb?: number;
}

interface TelaModelsResponse {
  data?: Array<{ id?: string; object?: string }>;
}

interface TelaVideoJobResponse {
  id?: string;
  status?: string;
  progress?: number;
  elapsed_s?: number;
  url?: string;
  video_url?: string;
  output_url?: string;
  outputs?: string[];
  data?: Array<{ url?: string; b64_json?: string }>;
  error?: unknown;
}

function buildHeaders(apiKey?: string, extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': 'OpenTV/1.0',
    ...extra,
  };
  if (apiKey?.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }
  return headers;
}

function withTimeout(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export function isTelaEndpointUrl(rawUrl?: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.port === '8765';
  } catch {
    // fail-open: fall back to substring port check for partial/non-standard URL strings
    return trimmed.toLowerCase().includes(':8765');
  }
}

export function normalizeTelaEndpoints(baseUrl?: string): { rootUrl: string; v1Url: string } {
  const trimmed = (baseUrl || DEFAULT_TELA_URL).trim().replace(/\/+$/, '') || DEFAULT_TELA_URL;
  if (/\/v1$/i.test(trimmed)) {
    return {
      rootUrl: trimmed.slice(0, -3),
      v1Url: trimmed,
    };
  }
  return {
    rootUrl: trimmed,
    v1Url: `${trimmed}/v1`,
  };
}

export function validateHttpEndpointUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('Server URL is required.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid server URL. Expected an http:// or https:// address (e.g. http://127.0.0.1:8765).');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Server URL must use http:// or https://.');
  }
  return trimmed;
}

async function fetchTelaModelIds(
  v1Url: string,
  apiKey: string | undefined,
  signal: AbortSignal | undefined,
): Promise<string[]> {
  try {
    const res = await fetch(`${v1Url}/models`, {
      method: 'GET',
      headers: buildHeaders(apiKey, { Accept: 'application/json' }),
      signal: withTimeout(signal, 4_000),
    });
    if (!res.ok) return [];
    const json = (await res.json().catch(() => {
      // fail-open: invalid /v1/models JSON falls back to default loaded checkpoint
      return null;
    })) as TelaModelsResponse | null;
    if (!Array.isArray(json?.data)) return [];
    return json.data
      .map((item) => (typeof item?.id === 'string' ? item.id.trim() : ''))
      .filter(Boolean);
  } catch {
    // fail-open: if /v1/models is unreachable, let tela serve use its default loaded checkpoint
    return [];
  }
}

export function pickTelaCheckpointId(
  availableIds: string[],
  requestedModel: string,
  modality: 'video' | 'image',
): string | undefined {
  const req = requestedModel.trim();
  if (req && !req.startsWith('local/')) {
    return req;
  }
  if (!availableIds.length) return undefined;

  if (modality === 'image') {
    return (
      availableIds.find((id) => /h3[_-]?image/i.test(id)) ||
      availableIds.find((id) => /ideogram/i.test(id)) ||
      undefined
    );
  }

  const lower = req.toLowerCase();
  if (lower.includes('ref2va') || lower.includes('ref')) {
    return (
      availableIds.find((id) => /ref2va/i.test(id)) ||
      availableIds.find((id) => /minimax.*h3/i.test(id) && !/image/i.test(id)) ||
      undefined
    );
  }
  return (
    availableIds.find((id) => /fl2va|t2va/i.test(id)) ||
    availableIds.find((id) => /ref2va/i.test(id)) ||
    availableIds.find((id) => /minimax.*h3/i.test(id) && !/image/i.test(id)) ||
    undefined
  );
}

export async function testTelaConnection(
  provider: ProviderConfig,
  modelCount: number,
  startedAt: number,
): Promise<ProviderTestResult> {
  const { rootUrl, v1Url } = normalizeTelaEndpoints(provider.baseUrl);
  const safeTarget = extractSafeEndpointTarget(rootUrl);
  const targetSuffix = safeTarget ? ` (${safeTarget})` : '';

  try {
    const [healthRes, modelsRes] = await Promise.all([
      fetch(`${rootUrl}/health`, {
        method: 'GET',
        headers: buildHeaders(provider.apiKey, { Accept: 'application/json' }),
        signal: AbortSignal.timeout(5_000),
      }).catch(() => null), // fail-open: /health metadata is optional when /v1/models succeeds
      fetch(`${v1Url}/models`, {
        method: 'GET',
        headers: buildHeaders(provider.apiKey, { Accept: 'application/json' }),
        signal: AbortSignal.timeout(5_000),
      }),
    ]);

    if (modelsRes.status === 401 || modelsRes.status === 403) {
      return {
        ok: false,
        message: `Tela server requires a valid Bearer API key${targetSuffix}`,
        latencyMs: Date.now() - startedAt,
      };
    }

    if (!modelsRes.ok) {
      return {
        ok: false,
        message: `Tela endpoint returned HTTP ${modelsRes.status}${targetSuffix}`,
        latencyMs: Date.now() - startedAt,
      };
    }

    const healthJson = healthRes?.ok
      ? ((await healthRes.json().catch(() => {
          // fail-open: optional /health JSON metadata may be absent or non-JSON
          return null;
        })) as TelaHealthResponse | null)
      : null;
    const modelsJson = (await modelsRes.json().catch(() => {
      // fail-open: /v1/models succeeded with 200; treat unreadable body as unknown count
      return null;
    })) as TelaModelsResponse | null;
    const remoteCount = Array.isArray(modelsJson?.data) ? modelsJson.data.length : undefined;
    const version = healthJson?.version || healthJson?.tela_version;
    const gpu = healthJson?.gpu || healthJson?.device;
    const meta = [
      version ? (version.startsWith('v') ? version : `v${version}`) : null,
      gpu || null,
      remoteCount !== undefined ? `${remoteCount} checkpoints` : null,
    ]
      .filter(Boolean)
      .join(' · ');

    return {
      ok: true,
      message: meta ? `Connected to Tela server (${meta})` : 'Connected to Tela server',
      modelCount: Math.max(modelCount, remoteCount ?? 0),
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    return buildProviderConnectionFailure(err, {
      providerKind: 'local-video',
      baseUrl: rootUrl,
      apiKey: provider.apiKey,
      latencyMs: Date.now() - startedAt,
    });
  }
}

async function toDataUri(
  input: string | Buffer,
  fallbackName: string,
  resolveMedia: TelaVideoGenerationOptions['resolveMedia'],
  signal?: AbortSignal,
): Promise<string> {
  const resolved = await resolveMedia(input, fallbackName, signal);
  return `data:${resolved.mimeType};base64,${resolved.buffer.toString('base64')}`;
}

export async function generateViaTelaVideo(
  opts: TelaVideoGenerationOptions,
): Promise<TelaGenerationResult> {
  const { rootUrl, v1Url } = normalizeTelaEndpoints(opts.baseUrl);
  const videosUrl = `${v1Url}/videos`;

  const availableModels = await fetchTelaModelIds(v1Url, opts.apiKey, opts.signal);
  const resolvedModel = pickTelaCheckpointId(availableModels, opts.model, 'video');
  const duration = opts.duration ?? 5;
  const frames = Math.min(362, Math.max(5, Math.round(duration * 24)));

  const payload: Record<string, unknown> = {
    prompt: opts.prompt,
    size: `${opts.width}x${opts.height}`,
    seconds: String(duration),
    frames,
    ...(resolvedModel ? { model: resolvedModel } : {}),
    ...(opts.seed !== undefined ? { seed: opts.seed } : {}),
  };

  if (opts.image) {
    payload.input_reference = await toDataUri(opts.image, 'first_frame.png', opts.resolveMedia, opts.signal);
  }
  if (opts.lastImage) {
    payload.last_frame = await toDataUri(opts.lastImage, 'last_frame.png', opts.resolveMedia, opts.signal);
  }
  if (opts.referenceImages?.length) {
    const refs: string[] = [];
    for (let i = 0; i < opts.referenceImages.length; i++) {
      refs.push(
        await toDataUri(opts.referenceImages[i], `ref_${i + 1}.png`, opts.resolveMedia, opts.signal),
      );
    }
    payload.refs = refs;
  }

  await opts.onProgress?.('Submitting video job to Tela server...');
  const createRes = await fetch(videosUrl, {
    method: 'POST',
    headers: buildHeaders(opts.apiKey, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
    signal: withTimeout(opts.signal, 60_000),
  });
  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => {
      // fail-open: response body is diagnostic-only when throwing HTTP error
      return '';
    });
    throw new Error(`Tela /v1/videos failed (HTTP ${createRes.status}): ${errText.slice(0, 400)}`);
  }

  let job = (await createRes.json()) as TelaVideoJobResponse;
  const jobId = job.id;

  const extractDirectOutput = async (body: TelaVideoJobResponse): Promise<TelaMediaOutput[] | null> => {
    if (Array.isArray(body.data) && body.data.length > 0) {
      const outs: TelaMediaOutput[] = [];
      for (const item of body.data) {
        if (item.b64_json) {
          outs.push({ buffer: Buffer.from(item.b64_json, 'base64'), mimeType: 'video/mp4' });
        } else if (item.url) {
          const resolvedUrl = new URL(item.url, `${rootUrl}/`).toString();
          const dl = await fetch(resolvedUrl, {
            headers: buildHeaders(opts.apiKey),
            signal: withTimeout(opts.signal, 120_000),
          });
          if (!dl.ok) throw new Error(`Failed to download Tela video (${dl.status})`);
          outs.push({
            buffer: Buffer.from(await dl.arrayBuffer()),
            mimeType: dl.headers.get('content-type')?.split(';')[0]?.trim() || 'video/mp4',
            sourceUrl: resolvedUrl,
          });
        }
      }
      if (outs.length > 0) return outs;
    }
    const singleUrl = body.url || body.video_url || body.output_url || body.outputs?.[0];
    if (singleUrl) {
      const resolvedUrl = new URL(singleUrl, `${rootUrl}/`).toString();
      const dl = await fetch(resolvedUrl, {
        headers: buildHeaders(opts.apiKey),
        signal: withTimeout(opts.signal, 120_000),
      });
      if (!dl.ok) throw new Error(`Failed to download Tela video (${dl.status})`);
      return [
        {
          buffer: Buffer.from(await dl.arrayBuffer()),
          mimeType: dl.headers.get('content-type')?.split(';')[0]?.trim() || 'video/mp4',
          sourceUrl: resolvedUrl,
        },
      ];
    }
    return null;
  };

  const cleanupJob = async (id?: string) => {
    if (!id) return;
    await fetch(`${videosUrl}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: buildHeaders(opts.apiKey),
      signal: AbortSignal.timeout(5_000),
    }).catch(() => undefined); // fail-open: temp file cleanup is best-effort after video download
  };

  const immediate = await extractDirectOutput(job);
  if (immediate) {
    await cleanupJob(jobId);
    return { outputs: immediate, predictionId: jobId };
  }

  if (!jobId) {
    throw new Error('Tela /v1/videos returned neither video outputs nor a job id');
  }

  const deadline = Date.now() + 15 * 60_000;
  let pollDelayMs = 250;

  while (Date.now() < deadline) {
    if (opts.signal?.aborted) {
      throw new Error('Tela video generation cancelled');
    }

    const status = (job.status || '').toLowerCase();
    if (status === 'failed' || status === 'error' || status === 'cancelled') {
      throw new Error(`Tela video job ${jobId} failed: ${JSON.stringify(job.error ?? job)}`);
    }

    if (status === 'completed' || status === 'succeeded' || status === 'done') {
      const direct = await extractDirectOutput(job);
      if (direct) {
        await cleanupJob(jobId);
        return { outputs: direct, predictionId: jobId };
      }
      const contentUrl = `${videosUrl}/${encodeURIComponent(jobId)}/content`;
      const contentRes = await fetch(contentUrl, {
        method: 'GET',
        headers: buildHeaders(opts.apiKey),
        signal: withTimeout(opts.signal, 120_000),
      });
      if (!contentRes.ok) {
        throw new Error(`Tela video content download failed (HTTP ${contentRes.status})`);
      }
      const buffer = Buffer.from(await contentRes.arrayBuffer());
      const mimeType = contentRes.headers.get('content-type')?.split(';')[0]?.trim() || 'video/mp4';
      await cleanupJob(jobId);
      return {
        outputs: [{ buffer, mimeType, sourceUrl: contentUrl }],
        predictionId: jobId,
      };
    }

    const pct = typeof job.progress === 'number' && Number.isFinite(job.progress)
      ? ` ${Math.round(job.progress)}%`
      : '';
    await opts.onProgress?.(`Tela rendering${pct} (${job.status || 'queued'})...`);
    await delay(pollDelayMs, undefined, { signal: opts.signal }).catch(() => {
      throw new Error('Tela video generation cancelled');
    });
    pollDelayMs = Math.min(1_200, Math.round(pollDelayMs * 1.5));

    const pollRes = await fetch(`${videosUrl}/${encodeURIComponent(jobId)}`, {
      method: 'GET',
      headers: buildHeaders(opts.apiKey, { Accept: 'application/json' }),
      signal: withTimeout(opts.signal, 15_000),
    });
    if (!pollRes.ok) {
      throw new Error(`Tela video poll failed (HTTP ${pollRes.status})`);
    }
    job = (await pollRes.json()) as TelaVideoJobResponse;
  }

  throw new Error(`Tela video job ${jobId} timed out`);
}

export async function generateViaTelaImage(
  opts: TelaImageGenerationOptions,
): Promise<TelaGenerationResult> {
  const { rootUrl, v1Url } = normalizeTelaEndpoints(opts.baseUrl);
  const availableModels = await fetchTelaModelIds(v1Url, opts.apiKey, opts.signal);
  const resolvedModel = pickTelaCheckpointId(availableModels, opts.model, 'image');

  const hasRefs = Boolean(opts.referenceImages?.length);
  const endpoint = hasRefs ? `${v1Url}/images/edits` : `${v1Url}/images/generations`;
  const payload: Record<string, unknown> = {
    prompt: opts.prompt,
    size: `${opts.width}x${opts.height}`,
    response_format: 'b64_json',
    ...(resolvedModel ? { model: resolvedModel } : {}),
    ...(opts.seed !== undefined ? { seed: opts.seed } : {}),
  };

  if (hasRefs && opts.referenceImages) {
    const refs: string[] = [];
    for (let i = 0; i < opts.referenceImages.length; i++) {
      refs.push(
        await toDataUri(opts.referenceImages[i], `ref_${i + 1}.png`, opts.resolveMedia, opts.signal),
      );
    }
    payload.image = refs[0];
    if (refs.length > 1) {
      payload.refs = refs;
    }
  }

  await opts.onProgress?.(hasRefs ? 'Editing image via Tela server...' : 'Generating image via Tela server...');
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: buildHeaders(opts.apiKey, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
    signal: withTimeout(opts.signal, 120_000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => {
      // fail-open: response body is diagnostic-only when throwing HTTP error
      return '';
    });
    throw new Error(`Tela image request failed (HTTP ${res.status}): ${errText.slice(0, 300)}`);
  }

  const json = (await res.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
  const outputs: TelaMediaOutput[] = [];
  for (const item of json.data ?? []) {
    if (item.b64_json) {
      outputs.push({ buffer: Buffer.from(item.b64_json, 'base64'), mimeType: 'image/png' });
    } else if (item.url) {
      const dlUrl = new URL(item.url, `${rootUrl}/`).toString();
      const dl = await fetch(dlUrl, {
        headers: buildHeaders(opts.apiKey),
        signal: withTimeout(opts.signal, 60_000),
      });
      if (!dl.ok) throw new Error(`Failed to download Tela image (${dl.status})`);
      outputs.push({
        buffer: Buffer.from(await dl.arrayBuffer()),
        mimeType: dl.headers.get('content-type')?.split(';')[0]?.trim() || 'image/png',
        sourceUrl: dlUrl,
      });
    }
  }
  if (!outputs.length) {
    throw new Error('Tela image endpoint returned no images');
  }
  return { outputs };
}
