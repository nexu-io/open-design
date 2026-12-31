import { randomUUID } from 'node:crypto';

import { fetchPublicAsset } from '../public-asset-fetch.js';

const origin = 'https://pixelrouter.ai';
const modelId = /^[\w.-]+\/[\w.-]+$/;
type Payload = Record<string, unknown>;
type Context = {
  surface: string;
  prompt: string;
  wireModel: string;
  aspect: string | undefined;
  length: number | undefined;
  resolution: string | undefined;
  quality: string | undefined;
  imageRefs: unknown[];
  requestInit: Pick<RequestInit, 'dispatcher'>;
};

function money(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

async function readBytes(response: Response, limit: number): Promise<Buffer> {
  if (!response.body) throw new Error('Empty response');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks, size);
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error('Response too large');
    }
    chunks.push(value);
  }
}

// The API key is only sent to the fixed API origin. Never include an upstream
// response body, signed URL or prompt in the error shown to a user or an agent.
function apiClient(key: string, sandbox: boolean, ctx: Context, deadline: AbortSignal) {
  return async (path: string, input?: Payload, submit = false): Promise<Payload> => {
    let response: Response;
    let data: Payload;
    try {
      response = await fetch(origin + '/v1/' + path, {
        ...ctx.requestInit,
        method: input ? 'POST' : 'GET',
        headers: {
          authorization: 'Bearer ' + key,
          ...(input && { 'content-type': 'application/json' }),
          ...(submit && { 'idempotency-key': randomUUID() }),
        },
        ...(input && { body: JSON.stringify(input) }),
        redirect: 'error',
        signal: AbortSignal.any([deadline, AbortSignal.timeout(60_000)]),
      });
      data = JSON.parse((await readBytes(response, 256 * 1024)).toString('utf8'));
    } catch {
      throw new Error('Pixel Router request interrupted. Check activity before retrying.');
    }
    if (!response.ok) {
      if (data?.code === 'max_cost_exceeded') throw new Error('Pixel Router spending limit exceeded.');
      if (response.status === 402) throw new Error('Check Pixel Router balance and key limits.');
      if (response.status === 401) throw new Error('Check the Pixel Router API key in media settings.');
      throw new Error('Pixel Router rejected the request (HTTP ' + response.status + '). Check model and settings.');
    }
    if (data?.sandbox !== sandbox) throw new Error('Unexpected Pixel Router account mode.');
    return data;
  };
}

async function download(output: unknown, video: boolean, sandbox: boolean) {
  try {
    if (typeof output !== 'string' || !output) throw new Error();
    const url = new URL(output, sandbox ? origin : undefined);
    if (sandbox && (url.origin !== origin || !url.pathname.startsWith('/media/'))) throw new Error();
    const response = await fetchPublicAsset(url.href, { signal: AbortSignal.timeout(120_000) }, { httpsOnly: true });
    if (!response.ok) throw new Error();
    const bytes = await readBytes(response, (video ? 256 : 32) * 1024 * 1024);
    if (video) {
      if (bytes.toString('ascii', 4, 8) === 'ftyp') return { bytes, suggestedExt: '.mp4' };
    } else {
      if (bytes.toString('hex', 0, 8) === '89504e470d0a1a0a') return { bytes, suggestedExt: '.png' };
      if (bytes.toString('hex', 0, 3) === 'ffd8ff') return { bytes, suggestedExt: '.jpg' };
      if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
        return { bytes, suggestedExt: '.webp' };
      }
    }
    throw new Error();
  } catch {
    throw new Error('Could not download a valid Pixel Router result. Check activity before retrying.');
  }
}

export async function renderPixelRouter(
  ctx: Context,
  config: { apiKey?: string; baseUrl?: string; model?: string },
  onProgress?: (message: string) => void,
) {
  const key = config.apiKey?.trim() ?? '';
  const sandbox = /^pr_test_[a-f0-9]{48}$/.test(key);
  if (!sandbox && !/^pr_live_[a-f0-9]{64}$/.test(key)) {
    throw new Error('Set a Pixel Router key in media settings or OD_PIXELROUTER_API_KEY.');
  }
  if (config.baseUrl && config.baseUrl.replace(/\/+$/, '') !== origin + '/v1') {
    throw new Error('Pixel Router only supports https://pixelrouter.ai/v1.');
  }
  if (ctx.imageRefs.length || !ctx.prompt.trim()) throw new Error('Pixel Router requires a text prompt only.');
  if (ctx.quality) throw new Error('Pixel Router does not accept a quality tier. Use resolution instead.');
  const video = ctx.surface === 'video';
  const limit = Number(video ? process.env.OD_PIXELROUTER_VIDEO_MAX_USD ?? 2 : process.env.OD_PIXELROUTER_IMAGE_MAX_USD ?? 0.25);
  if (!money(limit) || limit === 0) throw new Error('Pixel Router requires a positive USD spending limit.');
  const selected = (config.model || ctx.wireModel).trim().replace(/^pixelrouter\//, '');
  const model = selected === 'auto-' + ctx.surface ? 'auto' : selected;
  if (model !== 'auto' && !modelId.test(model)) throw new Error('Use auto or a Pixel Router model ID.');
  const input = {
    type: ctx.surface, model, prompt: ctx.prompt, aspect_ratio: ctx.aspect, max_cost: limit,
    // Sandbox samples have fixed dimensions and duration.
    ...(!sandbox && video && ctx.length != null && { duration: ctx.length }),
    ...(!sandbox && ctx.resolution && { resolution: ctx.resolution.toLowerCase() }),
  };
  if (video && model === 'bytedance/seedance-2-5' && input.duration != null && input.duration < 4) {
    throw new Error('Seedance 2.5 requires at least four seconds. Choose a longer clip.');
  }
  const deadline = AbortSignal.timeout(10 * 60_000);
  const api = apiClient(key, sandbox, ctx, deadline);
  function price(data: Payload) {
    if (data.type !== input.type || typeof data.model !== 'string' || !modelId.test(data.model)
      || (input.model !== 'auto' && data.model !== input.model)
      || !money(data.cost_usd) || data.cost_usd > input.max_cost) {
      throw new Error('Unexpected or over-budget Pixel Router quote or receipt.');
    }
    return data.cost_usd;
  }

  // Auto selects a model. Requote that exact model before submitting, with
  // the first quote as the new ceiling. Free routes still need a positive cap.
  const first = await api('quotes', input);
  let cost = price(first);
  input.max_cost = cost || Math.min(limit, 0.000001);
  if (model === 'auto') {
    input.model = String(first.model);
    cost = price(await api('quotes', input));
    input.max_cost = cost || Math.min(input.max_cost, 0.000001);
  }
  const balance = await api('balance');
  if (balance.frozen !== false || !money(balance.available_usd) || balance.available_usd < cost
    || (balance.key_remaining_usd != null && (!money(balance.key_remaining_usd) || balance.key_remaining_usd < cost))) {
    throw new Error('Check Pixel Router balance and key limits.');
  }
  onProgress?.('Pixel Router · ' + input.model + ' · ' + (sandbox ? 'sandbox sample' : 'up to $' + cost));
  let job = await api('generations', input, true);
  const id = job.id;
  if (typeof id !== 'string' || !/^(gen|live)_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
    || id.startsWith('gen_') !== sandbox) {
    throw new Error('Invalid Pixel Router receipt. Check activity before retrying.');
  }
  for (;;) {
    if (job.id !== id) throw new Error('Unexpected Pixel Router receipt.');
    const billed = price(job);
    if (job.status === 'completed') {
      const file = await download(job.output, video, sandbox);
      return {
        ...file,
        providerNote: 'Pixel Router · ' + input.model + (sandbox ? ' · sandbox sample' : ' · $' + billed),
      };
    }
    if (job.status !== 'pending' && job.status !== 'unknown') throw new Error('Pixel Router generation failed.');
    // A missing response is never a reason to submit a second paid job.
    await new Promise<void>((resolve) => setTimeout(resolve, 5000));
    if (deadline.aborted) throw new Error('Pixel Router timed out. Check activity before retrying.');
    job = await api('generations/' + id);
  }
}
