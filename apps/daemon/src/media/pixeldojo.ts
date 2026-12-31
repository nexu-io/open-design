import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import { fetchPublicAsset } from '../public-asset-fetch.js';
import type { MediaContext } from './index.js';

const endpoint = 'https://pixeldojo.ai/api/v1';

type Receipt = {
  url?: string;
  jobId?: string;
  status?: string;
  output?: { images?: string[]; video?: string };
};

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

async function download(output: unknown, video: boolean) {
  try {
    if (typeof output !== 'string') throw new Error();
    const response = await fetchPublicAsset(output, { signal: AbortSignal.timeout(120_000) }, { httpsOnly: true });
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
    throw new Error('Could not download a valid PixelDojo result. Check activity before retrying.');
  }
}

export async function renderPixelDojo(
  ctx: MediaContext,
  config: { apiKey?: string; baseUrl?: string; model?: string },
  onProgress?: (message: string) => void,
) {
  const key = config.apiKey?.trim();
  if (!key) throw new Error('Set a PixelDojo API key in media settings or OD_PIXELDOJO_API_KEY.');
  if (config.baseUrl && config.baseUrl.replace(/\/+$/, '') !== endpoint) {
    throw new Error('PixelDojo requires https://pixeldojo.ai/api/v1.');
  }
  const video = ctx.surface === 'video';
  const reference = ctx.imageRefs[0];
  const expected = video ? 'p-video' : 'p-image';
  if ((config.model || ctx.wireModel).replace(/^pixeldojo\//, '') !== expected) {
    throw new Error('PixelDojo requires the catalog model for this surface.');
  }
  if (!ctx.prompt.trim() || ctx.imageRefs.length > 1) {
    throw new Error('PixelDojo requires a prompt and accepts at most one reference image.');
  }
  if (video && ((ctx.length ?? 5) > 20 || (ctx.resolution && !['720p', '1080p'].includes(ctx.resolution)))) {
    throw new Error('P-Video supports up to 20 seconds at 720p or 1080p.');
  }

  // Never forward the key to uploaded assets, redirects or output URLs.
  // Do not echo error bodies, which may contain prompts or signed URLs.
  const deadline = AbortSignal.timeout(15 * 60_000);
  async function api(path: string, body?: FormData | string): Promise<Receipt> {
    let response: Response;
    try {
      response = await fetch(endpoint + path, {
        ...ctx.requestInit,
        method: body ? 'POST' : 'GET',
        headers: {
          authorization: 'Bearer ' + key,
          ...(typeof body === 'string' && { 'content-type': 'application/json', 'idempotency-key': randomUUID() }),
        },
        ...(body && { body }),
        redirect: 'error',
        signal: AbortSignal.any([deadline, AbortSignal.timeout(120_000)]),
      });
    } catch {
      throw new Error('PixelDojo request interrupted. Check activity before retrying.');
    }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401) throw new Error('Check your PixelDojo API key.');
      if (response.status === 402) throw new Error('Check your PixelDojo credits.');
      throw new Error('PixelDojo request failed (HTTP ' + response.status + '). Check model settings.');
    }
    try {
      return JSON.parse((await readBytes(response, 256 * 1024)).toString('utf8'));
    } catch {
      throw new Error('Invalid PixelDojo response. Check activity before retrying.');
    }
  }

  const model = !video && reference ? 'p-image-edit' : expected;
  const input: Record<string, unknown> = { prompt: ctx.prompt, aspect_ratio: ctx.aspect };
  if (video) {
    input.duration = ctx.length ?? 5;
    input.resolution = ctx.resolution ?? '720p';
  }
  if (reference) {
    const form = new FormData();
    const bytes = Buffer.from(reference.dataUrl.split(',')[1]!, 'base64');
    form.set('file', new Blob([bytes], { type: reference.mime }), 'reference.' + reference.mime.split('/')[1]);
    const upload = await api('/upload', form);
    if (!upload?.url?.startsWith('https://')) throw new Error('Missing PixelDojo reference URL.');
    if (video) input.image = upload.url;
    else input.images = [upload.url];
  }

  // Only poll the original job. A missing reply must never trigger a second paid run.
  let job = await api('/models/' + model + '/run', JSON.stringify(input));
  const id = job?.jobId;
  if (typeof id !== 'string' || !id.startsWith('job_')) throw new Error('Missing PixelDojo job ID. Check activity before retrying.');
  onProgress?.('PixelDojo · ' + model + ' · submitted');
  let initial = true;
  while (job?.status !== 'completed' || (initial && !job.output)) {
    if (!job || ['failed', 'canceled', 'cancelled', 'expired'].includes(job.status ?? '')) {
      throw new Error('PixelDojo generation failed. Check activity for details.');
    }
    if (deadline.aborted) throw new Error('PixelDojo timed out. Check activity before retrying.');
    if (job.status !== 'completed') await delay(3000);
    initial = false;
    job = await api('/jobs/' + encodeURIComponent(id));
    if (job?.jobId !== id) throw new Error('Unexpected PixelDojo job ID.');
  }
  const file = await download(video ? job.output?.video : job.output?.images?.[0], video);
  return { ...file, providerNote: 'PixelDojo · ' + model };
}
