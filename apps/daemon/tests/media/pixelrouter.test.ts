import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { generateMedia } from '../../src/media/index.js';
import { renderPixelRouter } from '../../src/media/pixelrouter.js';
import { fetchPublicAsset } from '../../src/public-asset-fetch.js';

vi.mock('../../src/public-asset-fetch.js', () => ({ fetchPublicAsset: vi.fn() }));

const key = 'pr_test_' + '0'.repeat(48);
const live = 'pr_live_' + '1'.repeat(64);
const suffix = '12345678-1234-1234-1234-123456789012';
const image = 'bytedance/seedream-5-5';
const quote = { sandbox: true, model: image, type: 'image', cost_usd: 0.05 };
const balance = { sandbox: true, available_usd: 1, frozen: false, key_remaining_usd: null };
const receipt = { ...quote, id: 'gen_' + suffix, status: 'completed', output: '/media/test.png' };
const ctx = {
  surface: 'image', wireModel: 'pixelrouter/' + image, prompt: 'Morning light',
  aspect: '1:1', length: undefined, imageRefs: [], resolution: undefined, quality: undefined, requestInit: {},
};
const api = vi.fn<typeof fetch>();
const asset = vi.mocked(fetchPublicAsset);
function reply(...rows: unknown[]) {
  for (const row of rows) api.mockResolvedValueOnce(Response.json(row));
}
function body(i: number) {
  return JSON.parse(String(api.mock.calls[i]?.[1]?.body));
}

describe('Pixel Router media provider', () => {
  beforeEach(() => {
    vi.stubEnv('OD_PIXELROUTER_IMAGE_MAX_USD', '0.25');
    vi.stubEnv('OD_PIXELROUTER_VIDEO_MAX_USD', '2');
    vi.stubGlobal('fetch', api);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it('dispatches Auto through the project file path with the selected model and lower, pinned quote', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'od-pixelrouter-'));
    try {
      vi.stubEnv('OD_MEDIA_CONFIG_DIR', root);
      vi.stubEnv('OD_MEDIA_MODEL_ALIASES', '');
      vi.stubEnv('OD_PIXELROUTER_API_KEY', key);
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2uoAAAAASUVORK5CYII=', 'base64');
      asset.mockResolvedValue(new Response(new Uint8Array(png)));
      reply({ ...quote, cost_usd: 0.07 }, quote, balance, receipt);
      const saved = await generateMedia({
        projectRoot: root, projectsRoot: root, projectId: 'project', surface: 'image',
        model: 'pixelrouter/auto-image', prompt: ctx.prompt, output: 'still.jpg',
      });
      expect(saved.name).toBe('still.png');
      expect(await readFile(path.join(root, 'project', saved.name))).toEqual(png);
      expect(saved.providerNote).toContain('sandbox sample');
      expect(api.mock.calls.map(([url]) => url)).toEqual(
        ['quotes', 'quotes', 'balance', 'generations'].map(p => 'https://pixelrouter.ai/v1/' + p),
      );
      expect(body(0)).toMatchObject({ model: 'auto', max_cost: 0.25, type: 'image', aspect_ratio: '1:1' });
      expect(body(1)).toMatchObject({ model: image, max_cost: 0.07 });
      expect(body(3)).toMatchObject({ model: image, max_cost: 0.05 });
      expect(api.mock.calls[3]?.[1]).toMatchObject({
        redirect: 'error', headers: { authorization: 'Bearer ' + key, 'idempotency-key': expect.any(String) },
      });
      expect(asset).toHaveBeenCalledWith('https://pixelrouter.ai/media/test.png', { signal: expect.any(AbortSignal) }, { httpsOnly: true });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('polls pending and unknown video receipts without resubmitting or passing credentials to the CDN', async () => {
    vi.useFakeTimers();
    const model = 'alibaba/wan-3-0-video';
    const q = { type: 'video', sandbox: false, model, cost_usd: 0.6 };
    const job = { ...q, id: 'live_' + suffix };
    const output = 'https://cdn.example.org/video.mp4';
    reply(q, { ...balance, sandbox: false }, { ...job, status: 'pending' },
      { ...job, status: 'unknown' }, { ...job, status: 'completed', output });
    asset.mockResolvedValue(new Response('0000ftypisom'));
    const result = renderPixelRouter({
      ...ctx, surface: 'video', wireModel: 'pixelrouter/' + model, length: 5, aspect: '16:9', resolution: '720P',
    }, { apiKey: live });
    await vi.advanceTimersByTimeAsync(4999);
    expect(api).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(5001);
    await expect(result).resolves.toMatchObject({ suggestedExt: '.mp4' });
    expect(body(2)).toMatchObject({ type: 'video', model, max_cost: 0.6, duration: 5, resolution: '720p' });
    expect(api.mock.calls.slice(3).map(([url, init]) => [url, init?.method])).toEqual(
      Array(2).fill(['https://pixelrouter.ai/v1/generations/' + job.id, 'GET']),
    );
    expect(asset).toHaveBeenCalledWith(output, { signal: expect.any(AbortSignal) }, { httpsOnly: true });
  });

  it.each([{ ...quote, cost_usd: 1 }, { ...quote, model: 'other/model' }, { ...quote, sandbox: false }])(
    'rejects an unexpected quote before submission', async q => {
      reply(q);
      await expect(renderPixelRouter(ctx, { apiKey: key })).rejects.toThrow(/Unexpected/);
      expect(api).toHaveBeenCalledTimes(1);
    },
  );

  it.each([{ frozen: true }, { key_remaining_usd: 0 }, { available_usd: 0 }])('checks wallet and key limits', async fields => {
    reply(quote, { ...balance, ...fields });
    await expect(renderPixelRouter(ctx, { apiKey: key })).rejects.toThrow(/balance/);
    expect(api).toHaveBeenCalledTimes(2);
  });

  it('blocks unsupported inputs, bad caps and alternate credential destinations before quoting', async () => {
    await expect(renderPixelRouter({ ...ctx, imageRefs: [{}] }, { apiKey: key })).rejects.toThrow(/text prompt/);
    await expect(renderPixelRouter(ctx, { apiKey: key, baseUrl: 'https://example.org' })).rejects.toThrow(/only supports/);
    vi.stubEnv('OD_PIXELROUTER_IMAGE_MAX_USD', '0');
    await expect(renderPixelRouter(ctx, { apiKey: key })).rejects.toThrow(/positive/);
    expect(api).not.toHaveBeenCalled();
  });

  it('does not submit again or expose a provider error after losing a response', async () => {
    reply(quote, balance);
    api.mockRejectedValueOnce(new Error('sensitive prompt or URL'));
    await expect(renderPixelRouter(ctx, { apiKey: key })).rejects.toThrow(/^Pixel Router request interrupted\. Check activity before retrying\.$/);
    expect(api).toHaveBeenCalledTimes(3);
  });

  it.each([{ status: 'failed' }, { output: '//example.org/media/test.png' }, { cost_usd: 0.08 }, { id: '../other' }])(
    'rejects failed jobs, invalid receipts and foreign sandbox URLs', async fields => {
      reply(quote, balance, { ...receipt, ...fields });
      await expect(renderPixelRouter(ctx, { apiKey: key })).rejects.toThrow();
      expect(asset).not.toHaveBeenCalled();
    },
  );

  it('does not save an HTML error as an image', async () => {
    reply(quote, balance, receipt);
    asset.mockResolvedValue(new Response('<html>error</html>'));
    await expect(renderPixelRouter(ctx, { apiKey: key })).rejects.toThrow(/download/);
  });
});
