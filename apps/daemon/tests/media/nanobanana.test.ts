import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { generateMedia } from '../../src/media/index.js';

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2uoAAAAASUVORK5CYII=';
const TEST_NANOBANANA_BASE_URL = 'https://nano-banana-gateway.example.test';

describe('nano-banana media generation', () => {
  let root: string;
  let projectRoot: string;
  let projectsRoot: string;
  const realFetch = globalThis.fetch;
  const originalMediaConfigDir = process.env.OD_MEDIA_CONFIG_DIR;
  const originalDataDir = process.env.OD_DATA_DIR;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'od-nanobanana-'));
    projectRoot = path.join(root, 'project-root');
    projectsRoot = path.join(projectRoot, '.od', 'projects');
    await mkdir(projectsRoot, { recursive: true });
    delete process.env.OD_MEDIA_CONFIG_DIR;
    delete process.env.OD_DATA_DIR;
    process.env.OD_NANOBANANA_API_KEY = 'nano-test-key';
  });

  afterEach(async () => {
    globalThis.fetch = realFetch;
    delete process.env.OD_NANOBANANA_API_KEY;
    if (originalMediaConfigDir == null) {
      delete process.env.OD_MEDIA_CONFIG_DIR;
    } else {
      process.env.OD_MEDIA_CONFIG_DIR = originalMediaConfigDir;
    }
    if (originalDataDir == null) {
      delete process.env.OD_DATA_DIR;
    } else {
      process.env.OD_DATA_DIR = originalDataDir;
    }
    await rm(root, { recursive: true, force: true });
  });

  async function writeConfig(data: unknown) {
    const file = path.join(projectRoot, '.od', 'media-config.json');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(data), 'utf8');
  }

  it('renders Nano Banana images through generateContent', async () => {
    await writeConfig({
      providers: {
        nanobanana: {
          baseUrl: TEST_NANOBANANA_BASE_URL,
          model: 'custom-nano-model',
        },
      },
    });

    const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      expect(String(input)).toBe(`${TEST_NANOBANANA_BASE_URL}/v1beta/models/custom-nano-model:generateContent`);
      expect(init?.method).toBe('POST');
      expect(init?.headers).toMatchObject({
        authorization: 'Bearer nano-test-key',
        'content-type': 'application/json',
      });
      expect(init?.headers).not.toHaveProperty('x-goog-api-key');
      expect(JSON.parse(String(init?.body))).toEqual({
        contents: [{ parts: [{ text: 'A watercolor shiba inu under cherry blossoms' }] }],
        generationConfig: {
          responseModalities: ['IMAGE'],
          imageConfig: {
            aspectRatio: '16:9',
            imageSize: '1K',
          },
        },
      });
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              inlineData: {
                mimeType: 'image/png',
                data: PNG_BASE64,
              },
            }],
          },
        }],
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const result = await generateMedia({
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      surface: 'image',
      model: 'gemini-3.1-flash-image-preview',
      prompt: 'A watercolor shiba inu under cherry blossoms',
      aspect: '16:9',
      output: 'nano.png',
    });

    expect(result.name).toBe('nano.png');
    expect(result.providerId).toBe('nanobanana');
    expect(result.providerNote).toContain('nano-banana/custom-nano-model');
    expect(result.providerNote).toContain('16:9');
    expect(result.providerNote).toContain('1K');

    const bytes = await readFile(path.join(projectsRoot, 'project-1', 'nano.png'));
    expect(bytes.length).toBeGreaterThan(0);
  });

  it('uses x-goog-api-key for the official Gemini endpoint', async () => {
    const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      expect(String(input)).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image-preview:generateContent');
      expect(init?.headers).toMatchObject({
        'content-type': 'application/json',
        'x-goog-api-key': 'nano-test-key',
      });
      expect(init?.headers).not.toHaveProperty('authorization');
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              inlineData: {
                mimeType: 'image/png',
                data: PNG_BASE64,
              },
            }],
          },
        }],
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await generateMedia({
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      surface: 'image',
      model: 'gemini-3.1-flash-image-preview',
      prompt: 'A studio photo of a yellow banana on white seamless paper',
      aspect: '1:1',
      output: 'official.png',
    });

    expect(result.providerId).toBe('nanobanana');
    expect(result.name).toBe('official.png');
  });

  it('retries a rate-limited Nano Banana request with the same provider', async () => {
    await writeConfig({
      providers: {
        nanobanana: {
          baseUrl: TEST_NANOBANANA_BASE_URL,
          model: 'custom-nano-model',
        },
      },
    });
    const onProviderRequestSettled = vi.fn();

    const fetchMock = vi.fn(async () => {
      if (fetchMock.mock.calls.length === 1) {
        return new Response(JSON.stringify({
          error: { message: 'rate limited' },
        }), {
          status: 429,
          headers: {
            'content-type': 'application/json',
            'retry-after': '0',
          },
        });
      }
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              inlineData: {
                mimeType: 'image/png',
                data: PNG_BASE64,
              },
            }],
          },
        }],
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await generateMedia({
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      surface: 'image',
      model: 'gemini-3.1-flash-image-preview',
      prompt: 'A neon city skyline',
      aspect: '1:1',
      output: 'retried.png',
      onProviderRequestSettled,
    });

    expect(result.providerId).toBe('nanobanana');
    expect(result.name).toBe('retried.png');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onProviderRequestSettled).toHaveBeenCalledOnce();
    expect(onProviderRequestSettled).toHaveBeenCalledWith({
      providerId: 'nanobanana',
      attemptCount: 2,
      retryCount: 1,
      initialResponseStatus: 429,
      responseStatus: 200,
      retryReason: 'rate_limit_429',
      retryAfterMs: 0,
      retryDelayMs: 0,
      retryFinalResult: 'success',
    });
  });

  it('surfaces upstream Nano Banana errors', async () => {
    await writeConfig({
      providers: {
        nanobanana: {
          baseUrl: TEST_NANOBANANA_BASE_URL,
        },
      },
    });

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      error: { message: 'quota exceeded' },
    }), {
      status: 429,
      headers: {
        'content-type': 'application/json',
        'retry-after': '0',
      },
    }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(generateMedia({
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      surface: 'image',
      model: 'gemini-3.1-flash-image-preview',
      prompt: 'A neon city skyline',
      aspect: '1:1',
    })).rejects.toThrow(/nano-banana image 429:.*quota exceeded/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  function imageResponse() {
    return new Response(JSON.stringify({
      candidates: [{
        content: {
          parts: [{
            inlineData: {
              mimeType: 'image/png',
              data: PNG_BASE64,
            },
          }],
        },
      }],
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }

  async function writeProjectImage(name: string) {
    const file = path.join(projectsRoot, 'project-1', name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, Buffer.from(PNG_BASE64, 'base64'));
  }

  it('sends reference images as inlineData parts and keeps the source aspect for edits', async () => {
    await writeProjectImage('photo.png');
    await writeProjectImage('style.png');
    let sentBody: any;
    const fetchMock = vi.fn(async (_input: unknown, init?: RequestInit) => {
      sentBody = JSON.parse(String(init?.body));
      return imageResponse();
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await generateMedia({
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      surface: 'image',
      model: 'gemini-3.1-flash-image-preview',
      prompt: 'Upscale this photo and keep every detail',
      image: 'photo.png',
      images: ['photo.png', 'style.png'],
      resolution: '4k',
      output: 'edit.png',
    });

    expect(sentBody.contents[0].parts).toEqual([
      { inlineData: { mimeType: 'image/png', data: PNG_BASE64 } },
      { inlineData: { mimeType: 'image/png', data: PNG_BASE64 } },
      { text: 'Upscale this photo and keep every detail' },
    ]);
    // No requested aspect: omit aspectRatio so the edit keeps the photo's own.
    expect(sentBody.generationConfig.imageConfig).toEqual({ imageSize: '4K' });
    expect(result.providerNote).toContain('source aspect');
    expect(result.providerNote).toContain('4K');
    expect(result.providerNote).toContain('i2i · 2 refs');
  });

  it('honours an explicit aspect on an edit', async () => {
    await writeProjectImage('photo.png');
    let sentBody: any;
    vi.stubGlobal('fetch', vi.fn(async (_input: unknown, init?: RequestInit) => {
      sentBody = JSON.parse(String(init?.body));
      return imageResponse();
    }));

    await generateMedia({
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      surface: 'image',
      model: 'gemini-3.1-flash-image-preview',
      prompt: 'Recompose as a wide banner',
      image: 'photo.png',
      aspect: '16:9',
      resolution: '2K',
      output: 'banner.png',
    });

    expect(sentBody.contents[0].parts[0]).toEqual({
      inlineData: { mimeType: 'image/png', data: PNG_BASE64 },
    });
    expect(sentBody.generationConfig.imageConfig).toEqual({
      aspectRatio: '16:9',
      imageSize: '2K',
    });
  });

  it('rejects a resolution the Gemini image models do not accept', async () => {
    const fetchMock = vi.fn(async () => imageResponse());
    vi.stubGlobal('fetch', fetchMock);

    await expect(generateMedia({
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      surface: 'image',
      model: 'gemini-3.1-flash-image-preview',
      prompt: 'A neon city skyline',
      resolution: '1080p',
    })).rejects.toThrow(/unsupported --resolution "1080p"/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('routes Nano Banana Pro through the Nano Banana provider', async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      expect(String(input)).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3-pro-image-preview:generateContent');
      return imageResponse();
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await generateMedia({
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      surface: 'image',
      model: 'gemini-3-pro-image-preview',
      prompt: 'A studio photo of a yellow banana on white seamless paper',
      aspect: '1:1',
      output: 'pro.png',
    });

    expect(result.providerId).toBe('nanobanana');
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
