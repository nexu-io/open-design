import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { generateMedia } from '../src/media/index.js';

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2uoAAAAASUVORK5CYII=';
const BASE = 'https://api.atlascloud.ai';

describe('atlascloud media generation', () => {
  let root: string;
  let projectRoot: string;
  let projectsRoot: string;
  const realFetch = globalThis.fetch;
  const originalKey = process.env.OD_ATLASCLOUD_API_KEY;
  const originalConfigDir = process.env.OD_MEDIA_CONFIG_DIR;
  const originalDataDir = process.env.OD_DATA_DIR;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'od-atlascloud-'));
    projectRoot = path.join(root, 'project-root');
    projectsRoot = path.join(projectRoot, '.od', 'projects');
    await mkdir(projectsRoot, { recursive: true });
    delete process.env.OD_MEDIA_CONFIG_DIR;
    delete process.env.OD_DATA_DIR;
    process.env.OD_ATLASCLOUD_API_KEY = 'atlascloud-test-key';
  });

  afterEach(async () => {
    globalThis.fetch = realFetch;
    vi.unstubAllGlobals();
    if (originalKey == null) delete process.env.OD_ATLASCLOUD_API_KEY;
    else process.env.OD_ATLASCLOUD_API_KEY = originalKey;
    if (originalConfigDir == null) delete process.env.OD_MEDIA_CONFIG_DIR;
    else process.env.OD_MEDIA_CONFIG_DIR = originalConfigDir;
    if (originalDataDir == null) delete process.env.OD_DATA_DIR;
    else process.env.OD_DATA_DIR = originalDataDir;
    await rm(root, { recursive: true, force: true });
  });

  it('submits, polls and downloads an image through the prediction API', async () => {
    const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url === `${BASE}/api/v1/model/generateImage`) {
        expect(init?.method).toBe('POST');
        expect(init?.headers).toMatchObject({ authorization: 'Bearer atlascloud-test-key' });
        expect(JSON.parse(String(init?.body))).toEqual({
          model: 'black-forest-labs/flux-schnell',
          prompt: 'a red circle',
          size: '1344*768',
          num_images: 1,
        });
        return new Response(JSON.stringify({ code: 200, data: { id: 'pred-1', status: 'processing' } }));
      }
      if (url === `${BASE}/api/v1/model/prediction/pred-1`) {
        return new Response(JSON.stringify({
          code: 200,
          data: { id: 'pred-1', status: 'completed', outputs: ['https://cdn.example.test/out.png'] },
        }));
      }
      if (url === 'https://cdn.example.test/out.png') {
        return new Response(Buffer.from(PNG_BASE64, 'base64'));
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await generateMedia({
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      surface: 'image',
      model: 'atlascloud/black-forest-labs/flux-schnell',
      prompt: 'a red circle',
      aspect: '16:9',
      output: 'atlas.png',
    });

    expect(result.providerId).toBe('atlascloud');
    expect(result.providerNote).toContain('atlascloud/black-forest-labs/flux-schnell');
    const bytes = await readFile(path.join(projectsRoot, 'project-1', 'atlas.png'));
    expect(bytes.length).toBeGreaterThan(0);
  });

  it('reports a failed prediction', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      if (String(input).endsWith('/generateImage')) {
        return new Response(JSON.stringify({ code: 200, data: { id: 'pred-2', status: 'processing' } }));
      }
      return new Response(JSON.stringify({ code: 200, data: { status: 'failed', error: 'bad prompt' } }));
    }));

    await expect(generateMedia({
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      surface: 'image',
      model: 'atlascloud/black-forest-labs/flux-schnell',
      prompt: 'x',
      output: 'fail.png',
    })).rejects.toThrow(/atlascloud task failed: bad prompt/);
  });
});
