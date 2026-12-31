import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { generateMedia } from '../../src/media/index.js';

const TEST_FISH_BASE_URL = 'https://fish-tts-gateway.example.test';

function audioResponse(bytes: Buffer) {
  return new Response(bytes, {
    status: 200,
    headers: { 'content-type': 'audio/mpeg' },
  });
}

describe('FishAudio TTS media generation', () => {
  let root: string;
  let projectRoot: string;
  let projectsRoot: string;
  const realFetch = globalThis.fetch;
  const originalMediaConfigDir = process.env.OD_MEDIA_CONFIG_DIR;
  const originalDataDir = process.env.OD_DATA_DIR;
  const originalOdKey = process.env.OD_FISHAUDIO_API_KEY;
  const originalFishKey = process.env.FISH_AUDIO_API_KEY;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'od-fishaudio-tts-'));
    projectRoot = path.join(root, 'project-root');
    projectsRoot = path.join(projectRoot, '.od', 'projects');
    await mkdir(projectsRoot, { recursive: true });
    delete process.env.OD_MEDIA_CONFIG_DIR;
    delete process.env.OD_DATA_DIR;
    delete process.env.OD_FISHAUDIO_API_KEY;
    delete process.env.FISH_AUDIO_API_KEY;
  });

  afterEach(async () => {
    globalThis.fetch = realFetch;
    if (originalMediaConfigDir == null) delete process.env.OD_MEDIA_CONFIG_DIR;
    else process.env.OD_MEDIA_CONFIG_DIR = originalMediaConfigDir;
    if (originalDataDir == null) delete process.env.OD_DATA_DIR;
    else process.env.OD_DATA_DIR = originalDataDir;
    if (originalOdKey == null) delete process.env.OD_FISHAUDIO_API_KEY;
    else process.env.OD_FISHAUDIO_API_KEY = originalOdKey;
    if (originalFishKey == null) delete process.env.FISH_AUDIO_API_KEY;
    else process.env.FISH_AUDIO_API_KEY = originalFishKey;
    vi.unstubAllGlobals();
    await rm(root, { recursive: true, force: true });
  });

  async function writeConfig(data: unknown) {
    const file = path.join(projectRoot, '.od', 'media-config.json');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(data), 'utf8');
  }

  it('selects the model with the `model` header, which Fish reads, not with a body field', async () => {
    await writeConfig({
      providers: {
        fishaudio: { apiKey: 'fish-test-key', baseUrl: TEST_FISH_BASE_URL },
      },
    });

    const mp3 = Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x66, 0x69, 0x73, 0x68]);
    const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      expect(String(input)).toBe(`${TEST_FISH_BASE_URL}/v1/tts`);
      expect(init?.method).toBe('POST');
      expect(init?.headers).toMatchObject({
        authorization: 'Bearer fish-test-key',
        'content-type': 'application/json',
        model: 's3-pro',
      });
      const body = JSON.parse(String(init?.body));
      expect(body).not.toHaveProperty('model');
      expect(body).toMatchObject({ text: 'Hello from Fish Audio.', format: 'mp3' });
      return audioResponse(mp3);
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await generateMedia({
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      surface: 'audio',
      model: 'fish-speech-2',
      audioKind: 'speech',
      prompt: 'Hello from Fish Audio.',
      output: 'fish-speech.mp3',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.providerId).toBe('fishaudio');
    expect(result.providerNote).toContain('fishaudio/s3-pro');

    const onDisk = await readFile(path.join(projectsRoot, 'project-1', 'fish-speech.mp3'));
    expect(onDisk.equals(mp3)).toBe(true);
  });

  it('sends a model alias in the header', async () => {
    await writeConfig({
      providers: {
        fishaudio: { apiKey: 'fish-test-key', baseUrl: TEST_FISH_BASE_URL },
      },
      aliases: { 'fish-speech-2': 'drama-3' },
    });

    const fetchMock = vi.fn(async (_input: unknown, init?: RequestInit) => {
      expect(init?.headers).toMatchObject({ model: 'drama-3' });
      return audioResponse(Buffer.from([0xff, 0xfb, 0x90, 0x00]));
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await generateMedia({
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      surface: 'audio',
      model: 'fish-speech-2',
      audioKind: 'speech',
      prompt: 'Hi.',
      output: 'fish-alias.mp3',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.providerNote).toContain('fishaudio/drama-3');
  });
});
