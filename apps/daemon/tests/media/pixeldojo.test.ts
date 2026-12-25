import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { generateMedia } from '../../src/media/index.js';
import { fetchPublicAsset } from '../../src/public-asset-fetch.js';

vi.mock('../../src/public-asset-fetch.js', () => ({ fetchPublicAsset: vi.fn() }));
vi.mock('node:timers/promises', async (original) => ({
  ...await original<typeof import('node:timers/promises')>(),
  setTimeout: async () => {},
}));

const endpoint = 'https://pixeldojo.ai/api/v1';
const asset = 'https://cdn.example/output';
const png = Buffer.from('89504e470d0a1a0a', 'hex');
const mp4 = Buffer.from('000000186674797069736f6d', 'hex');

describe('PixelDojo media', () => {
  let root: string;
  const api = vi.fn<typeof fetch>();
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'od-pixeldojo-'));
    vi.stubEnv('OD_PIXELDOJO_API_KEY', 'test-only');
    vi.stubEnv('OD_MEDIA_ALLOW_STUBS', '0');
    vi.stubEnv('OD_MEDIA_CONFIG_DIR', root);
    vi.stubGlobal('fetch', api);
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  function run(surface: 'image' | 'video', images: string[] = [], length = 3) {
    return generateMedia({
      projectRoot: root, projectsRoot: root, projectId: 'demo', surface, images, length,
      prompt: 'Paper boat', model: 'pixeldojo/p-' + surface, aspect: '16:9',
      output: surface === 'video' ? 'movie.mp4' : 'still.jpg',
    });
  }

  it.each(['image', 'video'] as const)('saves %s and uses its project reference on a second run', async (surface) => {
    const video = surface === 'video';
    const output = video ? { video: asset } : { images: [asset] };
    const bytes = video ? mp4 : png;
    for (const ref of [false, true]) {
      api.mockReset();
      if (ref) {
        await writeFile(path.join(root, 'demo', 'ref.png'), png);
        api.mockResolvedValueOnce(Response.json({ url: 'https://cdn.example/ref' }));
      }
      api.mockResolvedValueOnce(Response.json({ jobId: 'job_1', status: 'pending' }))
        .mockResolvedValueOnce(Response.json({ jobId: 'job_1', status: 'completed', output }));
      vi.mocked(fetchPublicAsset).mockResolvedValueOnce(new Response(new Uint8Array(bytes)));
      const saved = await run(surface, ref ? ['ref.png'] : []);
      expect(saved.name).toBe(video ? 'movie.mp4' : 'still.png');
      expect(await readFile(path.join(root, 'demo', saved.name))).toEqual(bytes);
      const model = video ? 'p-video' : ref ? 'p-image-edit' : 'p-image';
      expect(api.mock.calls.map(([url]) => url)).toEqual([
        ...(ref ? [endpoint + '/upload'] : []), endpoint + '/models/' + model + '/run', endpoint + '/jobs/job_1',
      ]);
      const request = api.mock.calls[Number(ref)]![1]!;
      expect(new Headers(request.headers).get('idempotency-key')).toBeTruthy();
      expect(request.redirect).toBe('error');
      expect(JSON.parse(String(request.body))).toEqual({
        prompt: 'Paper boat', aspect_ratio: '16:9',
        ...(video && { duration: 3, resolution: '720p' }),
        ...(ref && (video ? { image: 'https://cdn.example/ref' } : { images: ['https://cdn.example/ref'] })),
      });
      expect(fetchPublicAsset).toHaveBeenCalledWith(asset, { signal: expect.any(AbortSignal) }, { httpsOnly: true });
    }
  });

  it('handles a completed submission without assuming the file extension', async () => {
    api.mockResolvedValueOnce(Response.json({ jobId: 'job_1', status: 'completed', output: { images: [asset] } }));
    vi.mocked(fetchPublicAsset).mockResolvedValueOnce(new Response(new Uint8Array(png)));
    expect((await run('image')).name).toBe('still.png');
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('rejects a mismatched receipt before downloading anything', async () => {
    api.mockResolvedValueOnce(Response.json({ jobId: 'job_1', status: 'completed' }))
      .mockResolvedValueOnce(Response.json({ jobId: 'job_2', status: 'completed', output: { video: asset } }));
    await expect(run('video')).rejects.toThrow('Unexpected PixelDojo job ID');
    expect(fetchPublicAsset).not.toHaveBeenCalled();
  });

  it('does not save HTML returned by an asset server', async () => {
    api.mockResolvedValueOnce(Response.json({ jobId: 'job_1', status: 'completed', output: { video: asset } }));
    vi.mocked(fetchPublicAsset).mockResolvedValueOnce(new Response('<html>error</html>'));
    await expect(run('video')).rejects.toThrow('valid PixelDojo result');
  });

  it('rejects unsupported duration before billing', async () => {
    await expect(run('video', [], 30)).rejects.toThrow('20 seconds');
    expect(api).not.toHaveBeenCalled();
  });

  it('does not echo errors or replay a paid submission', async () => {
    api.mockResolvedValueOnce(Response.json({ error: 'private' }, { status: 402 }));
    await expect(run('image')).rejects.toThrow(/^Check your PixelDojo credits\.$/);
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('rejects a failed job without downloading a placeholder', async () => {
    api.mockResolvedValueOnce(Response.json({ jobId: 'job_1', status: 'failed' }));
    await expect(run('video')).rejects.toThrow('generation failed');
    expect(fetchPublicAsset).not.toHaveBeenCalled();
  });
});
