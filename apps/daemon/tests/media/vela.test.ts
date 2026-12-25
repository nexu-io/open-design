import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { runVelaCommandMock } = vi.hoisted(() => ({
  runVelaCommandMock: vi.fn(),
}));

vi.mock('../../src/integrations/vela-command.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/integrations/vela-command.js')>();
  return {
    ...actual,
    runVelaCommand: runVelaCommandMock,
  };
});

import { generateMedia } from '../../src/media/index.js';
import {
  fetchVelaImageModels,
  fetchVelaMediaCatalogue,
  resetVelaMediaCatalogueCacheForTests,
} from '../../src/media/vela.js';

const IMAGE_BYTES = Buffer.from('real-image-output');
const VIDEO_BYTES = Buffer.from('real-video-output');

function valueAfter(args: string[], flag: string): string {
  const index = args.indexOf(flag);
  if (index < 0 || !args[index + 1]) throw new Error(`missing ${flag}`);
  return args[index + 1]!;
}

function allValuesAfter(args: string[], flag: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < args.length; index++) {
    if (args[index] === flag && args[index + 1]) values.push(args[index + 1]!);
  }
  return values;
}

describe('Vela media provider', () => {
  let root: string;
  let projectRoot: string;
  let projectsRoot: string;
  let projectDir: string;
  let refs: string[];
  let tempOutputDirs: string[];
  const originalAliases = process.env.OD_MEDIA_MODEL_ALIASES;
  const originalStubs = process.env.OD_MEDIA_ALLOW_STUBS;
  const originalPoll = process.env.OD_VELA_VIDEO_POLL_INTERVAL_MS;
  const originalVideoTimeout = process.env.OD_VELA_VIDEO_TIMEOUT_MS;

  beforeEach(async () => {
    runVelaCommandMock.mockReset();
    resetVelaMediaCatalogueCacheForTests();
    root = await mkdtemp(path.join(os.tmpdir(), 'od-vela-media-test-'));
    projectRoot = path.join(root, 'repo');
    projectsRoot = path.join(projectRoot, '.od', 'projects');
    projectDir = path.join(projectsRoot, 'project-1');
    await mkdir(projectDir, { recursive: true });
    refs = [];
    for (let index = 1; index <= 6; index++) {
      const name = `ref-${index}.png`;
      await writeFile(path.join(projectDir, name), Buffer.from(`image-${index}`));
      refs.push(name);
    }
    tempOutputDirs = [];
    delete process.env.OD_MEDIA_MODEL_ALIASES;
    delete process.env.OD_MEDIA_ALLOW_STUBS;
    process.env.OD_VELA_VIDEO_POLL_INTERVAL_MS = '1';
    process.env.OD_VELA_VIDEO_TIMEOUT_MS = '1000';
  });

  afterEach(async () => {
    if (originalAliases == null) delete process.env.OD_MEDIA_MODEL_ALIASES;
    else process.env.OD_MEDIA_MODEL_ALIASES = originalAliases;
    if (originalStubs == null) delete process.env.OD_MEDIA_ALLOW_STUBS;
    else process.env.OD_MEDIA_ALLOW_STUBS = originalStubs;
    if (originalPoll == null) delete process.env.OD_VELA_VIDEO_POLL_INTERVAL_MS;
    else process.env.OD_VELA_VIDEO_POLL_INTERVAL_MS = originalPoll;
    if (originalVideoTimeout == null) delete process.env.OD_VELA_VIDEO_TIMEOUT_MS;
    else process.env.OD_VELA_VIDEO_TIMEOUT_MS = originalVideoTimeout;
    await rm(root, { recursive: true, force: true });
  });

  function baseArgs() {
    return {
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      prompt: 'A precise test prompt',
    };
  }

  // Mirrors what `vela media models --json` publishes for these models: one
  // aspect ratio can carry several resolutions, and `default` marks the tier an
  // unqualified request would have used.
  function publishedModels() {
    const profile = (aspectRatio: string, resolution: string) => ({
      aspect_ratio: aspectRatio,
      resolution,
    });
    const envelope = (profiles: Array<{ aspect_ratio: string; resolution: string }>, resolution: string) => ({
      profiles,
      default: { aspect_ratio: '1:1', resolution },
    });
    const gptImage2 = envelope(
      [profile('1:1', '1K'), profile('1:1', '2K'), profile('16:9', '2K')],
      '2K',
    );
    // Quality is published per model, not per request kind, and only some
    // models are tiered at all -- gpt-image-2 is, the rest are not.
    const quality = { default: 'low', values: ['high', 'low', 'medium'] };
    return {
      models: [
        // The alias test renders vela/gpt-image-2 under a tenant wire name, and
        // the catalogue is keyed by the wire name the request actually carries.
        { model: 'tenant-image-model', kind: 'image', capabilities: { profiles: { generations: gptImage2 } } },
        {
          model: 'gpt-image-2',
          kind: 'image',
          capabilities: { quality, profiles: { generations: gptImage2, edits: gptImage2 } },
        },
        {
          model: 'nano-banana-2',
          kind: 'image',
          capabilities: {
            profiles: {
              generations: envelope([profile('1:1', '2K')], '2K'),
              // 16:9 exists at both tiers; the default tier must win.
              edits: envelope(
                [profile('1:1', '2K'), profile('16:9', '1K'), profile('16:9', '2K')],
                '2K',
              ),
            },
          },
        },
        ...['seedream-5.0', 'seedream-5.5'].map((model) => ({
          model,
          kind: 'image',
          capabilities: {
            profiles: { generations: envelope([profile('1:1', '2K')], '2K') },
          },
        })),
        {
          model: 'seedream-5.0-pro',
          kind: 'image',
          capabilities: {
            profiles: {
              generations: envelope([profile('1:1', '2K'), profile('9:16', '2K')], '2K'),
            },
          },
        },
      ],
    };
  }

  // The profile lookup precedes the render, so index-based lookups would drift.
  function imageCall() {
    const call = runVelaCommandMock.mock.calls.find(([args]) => args[0] === 'image');
    if (!call) throw new Error('expected an image command to be spawned');
    return call;
  }

  // Every image render now asks for the published profiles first, so a test
  // that only stubs the render would have its catalogue lookup fall into that
  // stub and fail on a missing --output.
  function mockVelaCommand(handler: (args: string[]) => Promise<string>) {
    runVelaCommandMock.mockImplementation(async (args: string[]) => {
      if (args[0] === 'media' && args[1] === 'models') {
        return JSON.stringify(publishedModels());
      }
      return handler(args);
    });
  }

  function mockReadyImage(mime = 'image/webp') {
    mockVelaCommand(async (args: string[]) => {
      const output = valueAfter(args, '--output');
      tempOutputDirs.push(path.dirname(output));
      await writeFile(output, IMAGE_BYTES);
      return JSON.stringify({
        asset_id: 'ma_test',
        status: 'ready',
        kind: 'image',
        mime_type: mime,
      });
    });
  }

  function klingVideoCatalogue() {
    return JSON.stringify({
      models: [{
        model: 'kling-4.5-preview',
        kind: 'video',
        capabilities: {
          durations: { values: [5, 10], default: 10 },
          ratios: {
            values: ['16:9', '9:16', '1:1', '21:9', '4:3', '3:4', 'adaptive'],
            default: '16:9',
          },
          resolutions: { values: ['1080p', '480p'], default: '1080p' },
          max_input_images: 2,
          frame_inputs_only: true,
        },
      }],
    });
  }

  it('maps vela catalogue id to image gen, preserves aliasing, and injects trusted workspace env', async () => {
    process.env.OD_MEDIA_MODEL_ALIASES = JSON.stringify({
      'vela/gpt-image-2': 'tenant-image-model',
    });
    mockReadyImage();

    const result = await generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/gpt-image-2',
      output: 'poster.png',
      aspect: '1:1',
      workspaceId: 'workspace-team',
    });

    expect(result.providerId).toBe('vela');
    expect(result.usedStubFallback).toBe(false);
    expect(result.name).toBe('poster.webp');
    expect(result.providerNote).toContain('vela/tenant-image-model');
    const [args, options] = imageCall();
    expect(args.slice(0, 2)).toEqual(['image', 'gen']);
    expect(valueAfter(args, '--model')).toBe('tenant-image-model');
    expect(args).not.toContain('--size');
    // 1:1 is published at 1K and 2K; the model's default tier decides.
    expect(valueAfter(args, '--aspect-ratio')).toBe('1:1');
    expect(valueAfter(args, '--resolution')).toBe('2K');
    expect(result.providerNote).toContain('1:1 2K');
    expect(options.timeoutMs).toBe(330_000);
    expect(options.configuredEnv).toEqual({
      VELA_INVOCATION_SOURCE: 'open-design',
      VELA_WORKSPACE_ID: 'workspace-team',
    });
    await expect(stat(tempOutputDirs[0]!)).rejects.toThrow();
  });

  it.each([
    'gpt-image-2',
    'nano-banana-2',
    'seedream-5.0',
    'seedream-5.5',
  ])('routes the Cloud image model %s to Vela image generation', async (model) => {
    mockReadyImage();

    const result = await generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: `vela/${model}`,
      workspaceId: 'workspace-team',
    });

    expect(result.providerId).toBe('vela');
    expect(result.usedStubFallback).toBe(false);
    const [args, options] = imageCall();
    expect(args.slice(0, 2)).toEqual(['image', 'gen']);
    expect(valueAfter(args, '--model')).toBe(model);
    expect(options.configuredEnv).toEqual({
      VELA_INVOCATION_SOURCE: 'open-design',
      VELA_WORKSPACE_ID: 'workspace-team',
    });
  });

  it('routes the removed Codex image model id through Vela for existing projects', async () => {
    mockReadyImage();

    const result = await generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'codex-gpt-image-2',
      output: 'legacy-project.png',
      aspect: '1:1',
    });

    expect(result.providerId).toBe('vela');
    expect(valueAfter(imageCall()[0], '--model')).toBe('gpt-image-2');
  });

  it('uses image edit with five absolute, independently repeated --image values', async () => {
    mockReadyImage('image/png');

    await generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/nano-banana-2',
      images: refs.slice(0, 5),
      output: 'edited.png',
    });

    const [args, options] = imageCall();
    expect(args.slice(0, 2)).toEqual(['image', 'edit']);
    expect(valueAfter(args, '--model')).toBe('nano-banana-2');
    // Edits carry their own published envelope, distinct from generations.
    expect(valueAfter(args, '--aspect-ratio')).toBe('1:1');
    expect(valueAfter(args, '--resolution')).toBe('2K');
    const inputPaths = allValuesAfter(args, '--image');
    expect(inputPaths).toHaveLength(5);
    expect(inputPaths.every((inputPath) => !inputPath.startsWith(projectDir))).toBe(true);
    expect(new Set(inputPaths.map((inputPath) => path.dirname(inputPath)))).toHaveLength(1);
    expect(options.configuredEnv).toEqual({
      VELA_INVOCATION_SOURCE: 'open-design',
    });
  });

  it.each(['nano-banana', 'nano-banana-2'])(
    'routes the unqualified %s alias through the Vela image editor',
    async (model) => {
      mockReadyImage('image/png');

      await generateMedia({
        ...baseArgs(),
        surface: 'image',
        model,
        image: refs[0]!,
        aspect: '16:9',
        output: 'aliased-edit.png',
      });

      const [args] = imageCall();
      expect(args.slice(0, 2)).toEqual(['image', 'edit']);
      expect(valueAfter(args, '--model')).toBe('nano-banana-2');
      expect(valueAfter(args, '--aspect-ratio')).toBe('16:9');
      expect(valueAfter(args, '--resolution')).toBe('2K');
    },
  );

  it('protects the project reference image when the CLI resizes its input in place', async () => {
    const sourcePath = path.join(projectDir, refs[0]!);
    const original = await readFile(sourcePath);
    mockVelaCommand(async (args: string[]) => {
      const cliInputPath = valueAfter(args, '--image');
      expect(cliInputPath).not.toBe(sourcePath);
      await writeFile(cliInputPath, Buffer.from('cli-resized-copy'));
      const output = valueAfter(args, '--output');
      tempOutputDirs.push(path.dirname(output));
      await writeFile(output, IMAGE_BYTES);
      return JSON.stringify({
        asset_id: 'ma_copy',
        status: 'ready',
        kind: 'image',
        mime_type: 'image/png',
      });
    });

    await generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/nano-banana-2',
      image: refs[0]!,
      output: 'copy-safe.png',
    });

    expect(await readFile(sourcePath)).toEqual(original);
  });

  it('rejects six images before spawning Vela', async () => {
    await expect(generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/seedream-5.0',
      images: refs,
      output: 'too-many.png',
    })).rejects.toThrow('at most 5 input images');
    expect(runVelaCommandMock).not.toHaveBeenCalled();
  });

  it('requests a published non-default aspect ratio instead of the provider default', async () => {
    mockReadyImage();

    const result = await generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/gpt-image-2',
      aspect: '16:9',
      output: 'wide.png',
    });

    const [args] = imageCall();
    expect(valueAfter(args, '--aspect-ratio')).toBe('16:9');
    expect(valueAfter(args, '--resolution')).toBe('2K');
    expect(result.providerNote).toContain('16:9 2K');
  });

  it('prefers the default resolution when one aspect ratio publishes several', async () => {
    mockReadyImage();

    await generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/nano-banana-2',
      images: refs.slice(0, 1),
      aspect: '16:9',
      output: 'wide-edit.png',
    });

    const [args] = imageCall();
    expect(valueAfter(args, '--aspect-ratio')).toBe('16:9');
    expect(valueAfter(args, '--resolution')).toBe('2K');
  });

  it('prefers the published default aspect for a resolution-only request', async () => {
    runVelaCommandMock.mockImplementation(async (args: string[]) => {
      if (args[0] === 'media' && args[1] === 'models') {
        return JSON.stringify({ models: [{
          model: 'wide-default', kind: 'image', capabilities: { profiles: { generations: {
            profiles: [{ aspect_ratio: '1:1', resolution: '2K' }, { aspect_ratio: '16:9', resolution: '2K' }],
            default: { aspect_ratio: '16:9', resolution: '2K' },
          } } },
        }] });
      }
      const output = valueAfter(args, '--output');
      tempOutputDirs.push(path.dirname(output));
      await writeFile(output, IMAGE_BYTES);
      return JSON.stringify({ asset_id: 'ma_wide', status: 'ready', kind: 'image', mime_type: 'image/png' });
    });

    await generateMedia({ ...baseArgs(), surface: 'image', model: 'vela/wide-default', resolution: '2K', output: 'wide.png' });

    expect(valueAfter(imageCall()[0], '--aspect-ratio')).toBe('16:9');
    expect(valueAfter(imageCall()[0], '--resolution')).toBe('2K');
  });

  // Tiers are priced apart by more than an order of magnitude, so what an
  // unqualified request sends is a billing decision, not a formatting one.
  it('sends no quality tier when the caller asked for none, leaving the model default in charge', async () => {
    mockReadyImage();

    const result = await generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/gpt-image-2',
      aspect: '1:1',
      output: 'unqualified.png',
    });

    const [args] = imageCall();
    expect(args).not.toContain('--quality');
    expect(result.providerNote).toContain('model default quality');
  });

  it('forwards a published quality tier verbatim', async () => {
    mockReadyImage();

    const result = await generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/gpt-image-2',
      images: refs.slice(0, 1),
      aspect: '1:1',
      quality: 'high',
      output: 'high-tier.png',
    });

    const [args] = imageCall();
    expect(valueAfter(args, '--quality')).toBe('high');
    expect(result.providerNote).toContain('high');
  });

  it('names the published tiers when the requested one is not one of them', async () => {
    mockReadyImage();

    await expect(generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/gpt-image-2',
      aspect: '1:1',
      quality: 'ultra',
      output: 'wrong-tier.png',
    })).rejects.toThrow('does not publish quality ultra; supported: high, low, medium');
    expect(runVelaCommandMock.mock.calls.every(([args]) => args[0] !== 'image')).toBe(true);
  });

  // Both the CLI and the server reject a tier on an untiered model, so failing
  // here keeps the round trip -- and its error message -- off the wire.
  it('refuses a quality tier on a model that publishes no quality capability', async () => {
    mockReadyImage();

    await expect(generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/nano-banana-2',
      images: refs.slice(0, 1),
      aspect: '1:1',
      quality: 'high',
      output: 'untiered.png',
    })).rejects.toThrow('does not publish a quality capability');
    expect(runVelaCommandMock.mock.calls.every(([args]) => args[0] !== 'image')).toBe(true);
  });

  it('requests an explicitly named resolution instead of the model default', async () => {
    mockReadyImage();

    const result = await generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/gpt-image-2',
      aspect: '1:1',
      resolution: '1K',
      output: 'small.png',
    });

    const [args] = imageCall();
    expect(valueAfter(args, '--aspect-ratio')).toBe('1:1');
    expect(valueAfter(args, '--resolution')).toBe('1K');
    expect(result.providerNote).toContain('1:1 1K');
  });

  // An agent that writes "2k" means Vela's "2K". Rejecting on case alone cost
  // a real run one failed request plus a retry before it shifted the letter.
  it('accepts a published resolution or tier in any case and sends the published spelling', async () => {
    mockReadyImage();

    const result = await generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/gpt-image-2',
      aspect: '1:1',
      resolution: '1k',
      quality: 'HIGH',
      output: 'case-insensitive.png',
    });

    const [args] = imageCall();
    expect(valueAfter(args, '--resolution')).toBe('1K');
    expect(valueAfter(args, '--quality')).toBe('high');
    expect(result.providerNote).toContain('1:1 1K');
  });

  it('names the resolutions published at that aspect when the requested one is not one of them', async () => {
    mockReadyImage();

    await expect(generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/gpt-image-2',
      aspect: '16:9',
      resolution: '1K',
      output: 'wrong-resolution.png',
    })).rejects.toThrow('does not publish resolution 1K at aspect 16:9; supported: 2K');
    expect(runVelaCommandMock.mock.calls.every(([args]) => args[0] !== 'image')).toBe(true);
  });

  it('names the published aspect ratios when the requested one is not one of them', async () => {
    mockReadyImage();

    await expect(generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/seedream-5.0-pro',
      aspect: '16:9',
      output: 'wrong-aspect.png',
    })).rejects.toThrow('does not publish aspect 16:9; supported: 1:1, 9:16');
    expect(runVelaCommandMock.mock.calls.every(([args]) => args[0] !== 'image')).toBe(true);
  });

  it.each([
    [
      'invalid JSON',
      async (args: string[]) => {
        tempOutputDirs.push(path.dirname(valueAfter(args, '--output')));
        return 'not-json';
      },
      'invalid JSON',
    ],
    [
      'non-ready asset',
      async (args: string[]) => {
        const output = valueAfter(args, '--output');
        tempOutputDirs.push(path.dirname(output));
        await writeFile(output, IMAGE_BYTES);
        return JSON.stringify({ asset_id: 'ma_wait', status: 'processing', kind: 'image', mime_type: 'image/png' });
      },
      'non-ready asset status processing',
    ],
    [
      'missing output',
      async (args: string[]) => {
        tempOutputDirs.push(path.dirname(valueAfter(args, '--output')));
        return JSON.stringify({ asset_id: 'ma_missing', status: 'ready', kind: 'image', mime_type: 'image/png' });
      },
      'did not write the requested output file',
    ],
    [
      'empty output',
      async (args: string[]) => {
        const output = valueAfter(args, '--output');
        tempOutputDirs.push(path.dirname(output));
        await writeFile(output, Buffer.alloc(0));
        return JSON.stringify({ asset_id: 'ma_empty', status: 'ready', kind: 'image', mime_type: 'image/png' });
      },
      'wrote an empty output file',
    ],
  ])('fails on %s and cleans the daemon temp directory', async (_name, implementation, message) => {
    mockVelaCommand(implementation);
    await expect(generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/gpt-image-2',
      output: 'broken.png',
    })).rejects.toThrow(message);
    if (tempOutputDirs[0]) {
      await expect(stat(tempOutputDirs[0])).rejects.toThrow();
    }
  });

  it('never turns a Vela failure into a stub, even when stubs are enabled', async () => {
    process.env.OD_MEDIA_ALLOW_STUBS = '1';
    mockVelaCommand(async (args: string[]) => {
      tempOutputDirs.push(path.dirname(valueAfter(args, '--output')));
      throw new Error('workspace billing denied');
    });

    await expect(generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/gpt-image-2',
      output: 'must-not-exist.png',
    })).rejects.toThrow('workspace billing denied');
    await expect(stat(path.join(projectDir, 'must-not-exist.png'))).rejects.toThrow();
    await expect(stat(tempOutputDirs[0]!)).rejects.toThrow();
  });

  it('rejects an unavailable cloud video model before uploading a first frame or generating', async () => {
    runVelaCommandMock.mockResolvedValue(JSON.stringify({models:[{model:'gpt-image-2',kind:'image'}]}));
    await expect(generateMedia({...baseArgs(),surface:'video',model:'vela/doubao-seedance-2-0-260128',images:refs.slice(0,1),output:'clip.mp4',workspaceId:'scope-one'})).rejects.toThrow(/unknown or unavailable video model/);
    expect(runVelaCommandMock.mock.calls).toHaveLength(1);
    expect(runVelaCommandMock.mock.calls[0]![0]).toEqual(['media','models','--json']);
    expect(runVelaCommandMock.mock.calls[0]![1]).toMatchObject({configuredEnv:{VELA_WORKSPACE_ID:'scope-one'}});
  });

  it('submits and polls video with first-frame/references, progress heartbeats, and one terminal download', async () => {
    const progress: string[] = [];
    runVelaCommandMock.mockImplementation(async (args: string[]) => {
      if (args[0] === 'media') {
        return JSON.stringify({
          models: [{
            model: 'doubao-seedance-2-6-261215',
            kind: 'video',
            capabilities: {
              durations: [5, 10],
              max_input_images: 30,
              ratios: ['16:9', '9:16', '1:1', 'adaptive'],
            },
          }],
        });
      }
      if (args[0] === 'video' && args[1] === 'gen') {
        return JSON.stringify({ task_id: 'mt_test', status: 'queued' });
      }
      const output = valueAfter(args, '--output');
      tempOutputDirs.push(path.dirname(output));
      const pollIndex = runVelaCommandMock.mock.calls.filter(
        ([callArgs]) => callArgs[0] === 'video' && callArgs[1] === 'get',
      ).length;
      if (pollIndex === 1) {
        return JSON.stringify({ task_id: 'mt_test', status: 'running', progress: 0.5 });
      }
      await writeFile(output, VIDEO_BYTES);
      return JSON.stringify({ task_id: 'mt_test', status: 'succeeded' });
    });

    const result = await generateMedia({
      ...baseArgs(),
      surface: 'video',
      model: 'vela/doubao-seedance-2-6-261215',
      aspect: 'adaptive',
      length: 10,
      images: refs.slice(0, 5),
      output: 'clip.mov',
      onProgress: (line) => progress.push(line),
      workspaceId: 'workspace-video',
    });

    expect(result.providerId).toBe('vela');
    expect(result.name).toBe('clip.mp4');
    expect(result.providerNote).not.toContain('mt_test');
    const submit = runVelaCommandMock.mock.calls.find(([args])=>args[0]==='video' && args[1]==='gen')![0] as string[];
    expect(submit.slice(0, 2)).toEqual(['video', 'gen']);
    expect(submit).toContain('--no-wait');
    expect(submit).not.toContain('--wait');
    expect(submit).not.toContain('--output');
    expect(valueAfter(submit, '--model')).toBe('doubao-seedance-2-6-261215');
    // A frame image forces the live schema's adaptive ratio; other explicit
    // ratios are rejected before spawn.
    expect(valueAfter(submit, '--ratio')).toBe('adaptive');
    expect(valueAfter(submit, '--duration')).toBe('10');
    const firstFrame = valueAfter(submit, '--first-frame');
    const referencePaths = allValuesAfter(submit, '--ref');
    expect(firstFrame).not.toBe(path.join(projectDir, refs[0]!));
    expect(referencePaths).toHaveLength(4);
    expect(new Set([firstFrame, ...referencePaths].map((inputPath) => path.dirname(inputPath))))
      .toHaveLength(1);
    expect(submit).not.toContain('--resolution');
    expect(submit).not.toContain('--generate-audio');

    const polls = runVelaCommandMock.mock.calls.filter(([args])=>args[0]==='video' && args[1]==='get').map(([args]) => args as string[]);
    expect(polls).toHaveLength(2);
    for (const poll of polls) {
      expect(poll.slice(0, 3)).toEqual(['video', 'get', 'mt_test']);
      expect(poll).toContain('--output');
      expect(poll).toContain('--json');
      expect(poll).not.toContain('--wait');
    }
    expect(progress[0]).toContain('accepted');
    expect(progress.some((line) => line.includes('status running'))).toBe(true);
    expect(progress.some((line) => line.includes('status succeeded'))).toBe(true);
    await expect(stat(tempOutputDirs.at(-1)!)).rejects.toThrow();
  });

  it.each([
    ['doubao-seedance-2-5-260628', 1, false],
    ['doubao-seedance-2-5-flash-261115', 1, false],
    ['doubao-seedance-2-6-261215', 30, false],
    ['kling-4.5-preview', 2, true],
    ['wan-2.7', 1, false],
  ] as const)(
    'rejects a non-adaptive explicit ratio with a frame image on %s',
    async (model, maxInputImages, frameInputsOnly) => {
      runVelaCommandMock.mockResolvedValue(JSON.stringify({
        models: [{
          model,
          kind: 'video',
          capabilities: {
            durations: { values: [5, 10], default: 5 },
            ratios: { values: ['16:9', '9:16', '1:1', 'adaptive'], default: '16:9' },
            max_input_images: maxInputImages,
            ...(frameInputsOnly ? { frame_inputs_only: true } : {}),
          },
        }],
      }));

      await expect(generateMedia({
        ...baseArgs(),
        surface: 'video',
        model: `vela/${model}`,
        aspect: '16:9',
        length: 5,
        images: refs.slice(0, 1),
        output: 'frame-ratio.mp4',
      })).rejects.toThrow(/requires ratio adaptive when a frame image is attached/);
      expect(runVelaCommandMock.mock.calls.some(([args]) => args[0] === 'video')).toBe(false);
    },
  );

  it('keeps an explicit ratio with a frame image when the model schema does not force adaptive', async () => {
    runVelaCommandMock.mockImplementation(async (args: string[]) => {
      if (args[0] === 'media') {
        return JSON.stringify({
          models: [{
            model: 'happywan',
            kind: 'video',
            capabilities: {
              durations: { values: [5], default: 5 },
              ratios: { values: ['adaptive', '16:9', '9:16'], default: 'adaptive' },
              max_input_images: 50,
            },
          }],
        });
      }
      if (args[0] === 'video' && args[1] === 'gen') {
        return JSON.stringify({ task_id: 'mt_happy', status: 'queued' });
      }
      const output = valueAfter(args, '--output');
      tempOutputDirs.push(path.dirname(output));
      await writeFile(output, VIDEO_BYTES);
      return JSON.stringify({ task_id: 'mt_happy', status: 'succeeded' });
    });

    await generateMedia({
      ...baseArgs(),
      surface: 'video',
      model: 'vela/happywan',
      aspect: '16:9',
      length: 5,
      images: refs.slice(0, 1),
      output: 'happywan.mp4',
    });

    const submit = runVelaCommandMock.mock.calls.find(([args]) => args[0] === 'video' && args[1] === 'gen')![0] as string[];
    expect(valueAfter(submit, '--ratio')).toBe('16:9');
    expect(allValuesAfter(submit, '--first-frame')).toHaveLength(1);
  });

  it('refuses a second image on frame-only models instead of sending it as --ref', async () => {
    runVelaCommandMock.mockResolvedValue(klingVideoCatalogue());

    await expect(generateMedia({
      ...baseArgs(),
      surface: 'video',
      model: 'vela/kling-4.5-preview',
      images: refs.slice(0, 2),
      output: 'kling-two.mp4',
    })).rejects.toThrow(/accepts only first-frame\/last-frame images/);
    expect(runVelaCommandMock.mock.calls.some(([args]) => args[0] === 'video')).toBe(false);
  });

  it('sends one frame-only model image as --first-frame without --ref or --ratio', async () => {
    runVelaCommandMock.mockImplementation(async (args: string[]) => {
      if (args[0] === 'media') return klingVideoCatalogue();
      if (args[0] === 'video' && args[1] === 'gen') {
        return JSON.stringify({ task_id: 'mt_kling', status: 'queued' });
      }
      const output = valueAfter(args, '--output');
      tempOutputDirs.push(path.dirname(output));
      await writeFile(output, VIDEO_BYTES);
      return JSON.stringify({ task_id: 'mt_kling', status: 'succeeded' });
    });

    await generateMedia({
      ...baseArgs(),
      surface: 'video',
      model: 'vela/kling-4.5-preview',
      images: refs.slice(0, 1),
      output: 'kling-one.mp4',
    });

    const submit = runVelaCommandMock.mock.calls.find(([args]) => args[0] === 'video' && args[1] === 'gen')![0] as string[];
    expect(allValuesAfter(submit, '--first-frame')).toHaveLength(1);
    expect(allValuesAfter(submit, '--ref')).toHaveLength(0);
    expect(submit).not.toContain('--ratio');
  });

  it('rejects ratio adaptive without a frame image on a frame-only model', async () => {
    runVelaCommandMock.mockResolvedValue(klingVideoCatalogue());

    await expect(generateMedia({
      ...baseArgs(),
      surface: 'video',
      model: 'vela/kling-4.5-preview',
      aspect: 'adaptive',
      length: 5,
      output: 'kling-adaptive.mp4',
    })).rejects.toThrow(/only accepts ratio adaptive with a frame image/);
    expect(runVelaCommandMock.mock.calls.some(([args]) => args[0] === 'video')).toBe(false);
  });

  it('preserves a failed video status and provider error', async () => {
    runVelaCommandMock
      .mockResolvedValueOnce(JSON.stringify({models:[{model:'doubao-seedance-2-0-260128',kind:'video',capabilities:{durations:[5,10]}}]}))
      .mockResolvedValueOnce(JSON.stringify({ task_id: 'mt_failed', status: 'queued' }))
      .mockResolvedValueOnce(JSON.stringify({
        task_id: 'mt_failed',
        status: 'failed',
        error: { code: 'provider_rejected', message: 'unsafe reference' },
      }));

    await expect(generateMedia({
      ...baseArgs(),
      surface: 'video',
      model: 'vela/doubao-seedance-2-0-260128',
      length: 5,
      output: 'failed.mp4',
    })).rejects.toThrow(/status failed.*provider_rejected.*unsafe reference/);
  });

  it('times out with the last video status and cleans temporary output', async () => {
    process.env.OD_VELA_VIDEO_TIMEOUT_MS = '3';
    runVelaCommandMock
      .mockResolvedValueOnce(JSON.stringify({models:[{model:'doubao-seedance-2-0-260128',kind:'video'}]}))
      .mockResolvedValueOnce(JSON.stringify({ task_id: 'mt_slow', status: 'queued' }))
      .mockImplementation(async (args: string[]) => {
        tempOutputDirs.push(path.dirname(valueAfter(args, '--output')));
        return JSON.stringify({ task_id: 'mt_slow', status: 'running' });
      });

    await expect(generateMedia({
      ...baseArgs(),
      surface: 'video',
      model: 'vela/doubao-seedance-2-0-260128',
      output: 'slow.mp4',
    })).rejects.toThrow(/timed out.*last status (queued|running)/);
    if (tempOutputDirs[0]) {
      await expect(stat(tempOutputDirs[0])).rejects.toThrow();
    }
  });

  it.each([
    [0, 'duration must be a positive integer'],
    [5.5, 'duration must be a positive integer'],
  ])('rejects invalid video duration %s before spawning', async (length, message) => {
    await expect(generateMedia({
      ...baseArgs(),
      surface: 'video',
      model: 'vela/doubao-seedance-2-0-260128',
      aspect: '16:9',
      length,
      output: 'unsupported.mp4',
    })).rejects.toThrow(message);
    expect(runVelaCommandMock).not.toHaveBeenCalled();
  });

  it('rejects unsupported video aspect ratios based on published ratios', async () => {
    runVelaCommandMock.mockResolvedValue(JSON.stringify({
      models: [{
        model: 'doubao-seedance-2-0-260128',
        kind: 'video',
        capabilities: { durations: [5, 10], ratios: ['16:9', '9:16', '1:1'] },
      }],
    }));
    await expect(generateMedia({
      ...baseArgs(),
      surface: 'video',
      model: 'vela/doubao-seedance-2-0-260128',
      aspect: '4:3',
      length: 5,
      output: 'unsupported-aspect.mp4',
    })).rejects.toThrow('does not support aspect ratio 4:3; supported: 16:9, 9:16, 1:1');
    expect(runVelaCommandMock.mock.calls.every(([args]) => args[0] !== 'video')).toBe(true);
  });

  it('supports static vela/seedream-5.5 and dynamic vela/* image catalogue bypass', async () => {
    runVelaCommandMock.mockImplementation(async (args: string[]) => {
      if (args[0] === 'media' && args[1] === 'models') {
        return JSON.stringify({
          models: [
            {
              model: 'seedream-5.5',
              kind: 'image',
              capabilities: {
                edits: true,
                max_input_images: 1,
                profiles: {
                  generations: {
                    profiles: [{ aspect_ratio: '1:1', resolution: '1K' }, { aspect_ratio: '1:1', resolution: '2K' }],
                    default: { aspect_ratio: '1:1', resolution: '2K' },
                  },
                },
              },
            },
            {
              model: 'future-image-pro',
              kind: 'image',
              capabilities: { edits: true, max_input_images: 3 },
            },
          ],
        });
      }
      const output = valueAfter(args, '--output');
      tempOutputDirs.push(path.dirname(output));
      await writeFile(output, IMAGE_BYTES);
      return JSON.stringify({ asset_id: 'ma_dyn', status: 'ready', kind: 'image', mime_type: 'image/png' });
    });

    await generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/seedream-5.5',
      resolution: '1K',
      output: 'seedream55.png',
    });
    expect(valueAfter(imageCall()[0], '--model')).toBe('seedream-5.5');
    expect(valueAfter(imageCall()[0], '--aspect-ratio')).toBe('1:1');
    expect(valueAfter(imageCall()[0], '--resolution')).toBe('1K');

    runVelaCommandMock.mockClear();
    await generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/future-image-pro',
      output: 'future.png',
    });
    expect(valueAfter(imageCall()[0], '--model')).toBe('future-image-pro');
  });

  it('fails closed when dynamic image model is absent, edits are disabled, or input images exceed max_input_images', async () => {
    runVelaCommandMock.mockResolvedValue(JSON.stringify({
      models: [
        {
          model: 't2i-only-image',
          kind: 'image',
          capabilities: { edits: false, quality: { values: ['high'], default: 'high' } },
        },
        {
          model: 'single-ref-image',
          kind: 'image',
          capabilities: { edits: true, max_input_images: 1 },
        },
      ],
    }));

    await expect(generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/not-in-catalogue',
      output: 'missing.png',
    })).rejects.toThrow(/not in the published image catalogue/);

    await expect(generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/t2i-only-image',
      images: refs.slice(0, 1),
      output: 'no-edits.png',
    })).rejects.toThrow(/does not support image editing/);

    await expect(generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/single-ref-image',
      images: refs.slice(0, 2),
      output: 'too-many-for-model.png',
    })).rejects.toThrow(/accepts at most 1 input image/);
    expect(runVelaCommandMock.mock.calls.every(([args]) => args[0] !== 'image')).toBe(true);
  });

  it('accepts live image models without capabilities.profiles for quality and fetches live image catalogue', async () => {
    runVelaCommandMock.mockImplementation(async (args: string[]) => {
      if (args[0] === 'media' && args[1] === 'models') {
        return JSON.stringify({
          models: [
            { model: 'disabled-image', kind: 'image', enabled: false },
            { model: 'seedream-5.5', kind: 'image', capabilities: { edits: true, max_input_images: 1 } },
            {
              model: 't2i-tiered-no-profiles',
              kind: 'image',
              capabilities: { edits: false, quality: { values: ['low', 'high'], default: 'low' } },
            },
          ],
        });
      }
      const output = valueAfter(args, '--output');
      tempOutputDirs.push(path.dirname(output));
      await writeFile(output, IMAGE_BYTES);
      return JSON.stringify({ asset_id: 'ma_noprof', status: 'ready', kind: 'image', mime_type: 'image/png' });
    });

    await generateMedia({
      ...baseArgs(),
      surface: 'image',
      model: 'vela/t2i-tiered-no-profiles',
      quality: 'high',
      output: 'tiered.png',
    });
    expect(valueAfter(imageCall()[0], '--quality')).toBe('high');

    const liveImages = await fetchVelaImageModels('team-ws', runVelaCommandMock as unknown as Parameters<typeof fetchVelaImageModels>[1]);
    expect(liveImages.map((m) => m.id)).toEqual(['vela/seedream-5.5', 'vela/t2i-tiered-no-profiles']);
    expect(liveImages[0]?.default).toBe(true);
    expect(liveImages[1]?.caps).toEqual(['t2i']);
  });

  it.each([
    ['missing', undefined],
    ['empty', []],
    ['invalid', [0, -1, 1.5, '5']],
  ])('rejects a requested duration when published durations are %s', async (_label, durations) => {
    runVelaCommandMock.mockResolvedValue(JSON.stringify({
      models: [{ model: 'doubao-seedance-2-0-260128', kind: 'video', capabilities: { durations } }],
    }));

    await expect(generateMedia({
      ...baseArgs(),
      surface: 'video',
      model: 'vela/doubao-seedance-2-0-260128',
      length: 999,
      output: 'rejected.mp4',
    })).rejects.toThrow(/catalogue has no usable durations.*no generation was submitted/);
    expect(runVelaCommandMock.mock.calls.some(([args]) => args[0] === 'video' && args[1] === 'gen')).toBe(false);
  });

  it('uses the registered Seedance 2.5 ID and enforces the workspace catalogue and durations', async () => {
    const model = 'doubao-seedance-2-5-260628';
    const lengths = Array.from({ length: 27 }, (_, index) => index + 4);
    const args = {
      ...baseArgs(),
      surface: 'video' as const,
      model: `vela/${model}`,
      workspaceId: 'team-ws',
      output: 'seedance-25.mp4',
    };
    runVelaCommandMock.mockResolvedValueOnce(JSON.stringify({ models: [] }));
    await expect(generateMedia({ ...args, length: 15 })).rejects.toThrow(/unknown or unavailable video model/);

    const catalogue = JSON.stringify({
      models: [{ model, kind: 'video', capabilities: { durations: { values: lengths, default: 5 } } }],
    });
    runVelaCommandMock.mockResolvedValueOnce(catalogue);
    await expect(generateMedia({ ...args, length: 31 })).rejects.toThrow(
      `does not support duration 31s; supported: ${lengths.join(', ')}`,
    );
    expect(runVelaCommandMock.mock.calls.map(([command]) => command[0])).toEqual(['media', 'media']);

    runVelaCommandMock
      .mockResolvedValueOnce(JSON.stringify({ task_id: 'mt_seedance25', status: 'queued' }))
      .mockImplementationOnce(async (command: string[]) => {
        await writeFile(valueAfter(command, '--output'), VIDEO_BYTES);
        return JSON.stringify({ task_id: 'mt_seedance25', status: 'succeeded' });
      });
    await expect(generateMedia({ ...args, length: 15 })).resolves.toMatchObject({ name: args.output });
    const submit = runVelaCommandMock.mock.calls.find(
      ([command]) => command[0] === 'video' && command[1] === 'gen',
    )![0];
    expect(submit.slice(0, 2)).toEqual(['video', 'gen']);
    expect(valueAfter(submit, '--model')).toBe(model);
    expect(valueAfter(submit, '--duration')).toBe('15');
  });

  it('validates video duration dynamically against published capabilities.durations and forwards 15s', async () => {
    const seedance25Durations = Array.from({ length: 27 }, (_, i) => i + 4);
    const wan27Durations = Array.from({ length: 14 }, (_, i) => i + 2);
    runVelaCommandMock.mockImplementation(async (args: string[]) => {
      if (args[0] === 'media' && args[1] === 'models') {
        return JSON.stringify({
          models: [
            { model: 'doubao-seedance-2-0-260128', kind: 'video', capabilities: { durations: { values: [5, 10], default: 5 } } },
            { model: 'doubao-seedance-2-5-260628', kind: 'video', capabilities: { durations: { values: seedance25Durations, default: 5 } } },
            { model: 'wan-2.7', kind: 'video', capabilities: { durations: { values: wan27Durations, default: 5 } } },
          ],
        });
      }
      if (args[0] === 'video' && args[1] === 'gen') {
        return JSON.stringify({ task_id: 'mt_15s', status: 'queued' });
      }
      const output = valueAfter(args, '--output');
      tempOutputDirs.push(path.dirname(output));
      await writeFile(output, VIDEO_BYTES);
      return JSON.stringify({ task_id: 'mt_15s', status: 'succeeded' });
    });

    // Rejects a duration outside the model's published capabilities before calling `video gen`.
    await expect(generateMedia({
      ...baseArgs(),
      surface: 'video',
      model: 'vela/doubao-seedance-2-0-260128',
      length: 15,
      output: 'rejected-seedance20.mp4',
    })).rejects.toThrow(/does not support duration 15s; supported: 5, 10/);
    expect(runVelaCommandMock.mock.calls.some(([args]) => args[0] === 'video')).toBe(false);

    // Accepts 15s for doubao-seedance-2-5-260628 (4-30s) via alias and forwards `--duration 15`.
    process.env.OD_MEDIA_MODEL_ALIASES = JSON.stringify({
      'vela/doubao-seedance-2-0-260128': 'doubao-seedance-2-5-260628',
    });
    const result = await generateMedia({
      ...baseArgs(),
      surface: 'video',
      model: 'vela/doubao-seedance-2-0-260128',
      length: 15,
      output: 'clip-15s.mp4',
    });
    expect(result.name).toBe('clip-15s.mp4');
    const submit = runVelaCommandMock.mock.calls.find(([args]) => args[0] === 'video' && args[1] === 'gen')![0] as string[];
    expect(valueAfter(submit, '--model')).toBe('doubao-seedance-2-5-260628');
    expect(valueAfter(submit, '--duration')).toBe('15');
    expect(submit).not.toContain('--generate-audio');

    // Accepts 3s for wan-2.7 (2-15s) and omits `--generate-audio` so vela-cli 0.1.13 lets server defaults govern.
    process.env.OD_MEDIA_MODEL_ALIASES = JSON.stringify({
      'vela/doubao-seedance-2-0-260128': 'wan-2.7',
    });
    const wanResult = await generateMedia({
      ...baseArgs(),
      surface: 'video',
      model: 'vela/doubao-seedance-2-0-260128',
      length: 3,
      output: 'clip-wan-3s.mp4',
    });
    expect(wanResult.name).toBe('clip-wan-3s.mp4');
    const wanSubmit = runVelaCommandMock.mock.calls
      .filter(([args]) => args[0] === 'video' && args[1] === 'gen')
      .at(-1)![0] as string[];
    expect(valueAfter(wanSubmit, '--model')).toBe('wan-2.7');
    expect(valueAfter(wanSubmit, '--duration')).toBe('3');
    expect(wanSubmit).not.toContain('--generate-audio');
  });

  it('supports dynamic vela/* video models, validates ratios/resolutions/max_input_images, and refreshes on cache miss', async () => {
    let phase = 1;
    runVelaCommandMock.mockImplementation(async (args: string[]) => {
      if (args[0] === 'media' && args[1] === 'models') {
        if (phase === 1) {
          return JSON.stringify({
            models: [
              {
                model: 'doubao-seedance-2-0-260128',
                kind: 'video',
                capabilities: {
                  durations: { values: [5, 10], default: 5 },
                  ratios: { values: ['16:9', '1:1'], default: '16:9' },
                  resolutions: { values: ['720p', '1080p'], default: '720p' },
                  max_input_images: 1,
                },
              },
            ],
          });
        }
        return JSON.stringify({
          models: [
            {
              model: 'magi-2',
              kind: 'video',
              display_name: 'Magi-2',
              description: 'Dynamic video model',
              capabilities: {
                durations: { values: [4, 8], default: 4 },
                ratios: { values: ['21:9', '16:9'], default: '21:9' },
                resolutions: { values: ['1080P'], default: '1080P' },
                max_input_images: 2,
                audio: { values: ['on', 'off'], default: 'on' },
              },
            },
          ],
        });
      }
      if (args[0] === 'video' && args[1] === 'gen') {
        return JSON.stringify({ task_id: 'mt_magi2', status: 'queued' });
      }
      const output = valueAfter(args, '--output');
      tempOutputDirs.push(path.dirname(output));
      await writeFile(output, VIDEO_BYTES);
      return JSON.stringify({ task_id: 'mt_magi2', status: 'succeeded' });
    });

    // Populate cache for workspace 'ws-1' with phase 1.
    const initial = await fetchVelaMediaCatalogue({ workspaceId: 'ws-1' });
    expect(initial.video.map((m) => m.id)).toEqual(['vela/doubao-seedance-2-0-260128']);
    // Second call within TTL hits cache without spawning again.
    await fetchVelaMediaCatalogue({ workspaceId: 'ws-1' });
    expect(runVelaCommandMock).toHaveBeenCalledTimes(1);

    // Different workspaceId gets its own cache entry.
    await fetchVelaMediaCatalogue({ workspaceId: 'ws-2' });
    expect(runVelaCommandMock).toHaveBeenCalledTimes(2);

    // Phase 2: new model magi-2 published on cloud while ws-1 cache is still warm.
    // Dispatcher misses magi-2 in cache, auto-refreshes once, and runs it without static registration.
    phase = 2;
    await expect(generateMedia({
      ...baseArgs(),
      surface: 'video',
      model: 'vela/magi-2',
      images: refs.slice(0, 3),
      workspaceId: 'ws-1',
      output: 'too-many-refs.mp4',
    })).rejects.toThrow(/accepts at most 2 input image/);

    await expect(generateMedia({
      ...baseArgs(),
      surface: 'video',
      model: 'vela/magi-2',
      resolution: '480p',
      workspaceId: 'ws-1',
      output: 'bad-res.mp4',
    })).rejects.toThrow(/does not support resolution 480p; supported: 1080P/);

    const magiResult = await generateMedia({
      ...baseArgs(),
      surface: 'video',
      model: 'vela/magi-2',
      aspect: '21:9',
      length: 8,
      resolution: '1080p',
      images: refs.slice(0, 2),
      workspaceId: 'ws-1',
      output: 'magi-2.mp4',
    });
    expect(magiResult.name).toBe('magi-2.mp4');
    const magiSubmit = runVelaCommandMock.mock.calls
      .filter(([args]) => args[0] === 'video' && args[1] === 'gen')
      .at(-1)![0] as string[];
    expect(valueAfter(magiSubmit, '--model')).toBe('magi-2');
    expect(valueAfter(magiSubmit, '--ratio')).toBe('21:9');
    expect(valueAfter(magiSubmit, '--resolution')).toBe('1080P');
    expect(valueAfter(magiSubmit, '--duration')).toBe('8');

    // Unqualified magi-2 call omits --ratio, --resolution, --duration, and --generate-audio so server defaults govern.
    await generateMedia({
      ...baseArgs(),
      surface: 'video',
      model: 'vela/magi-2',
      workspaceId: 'ws-1',
      output: 'magi-2-default.mp4',
    });
    const defaultSubmit = runVelaCommandMock.mock.calls
      .filter(([args]) => args[0] === 'video' && args[1] === 'gen')
      .at(-1)![0] as string[];
    expect(defaultSubmit).not.toContain('--ratio');
    expect(defaultSubmit).not.toContain('--resolution');
    expect(defaultSubmit).not.toContain('--duration');
    expect(defaultSubmit).not.toContain('--generate-audio');

    const refreshed = await fetchVelaMediaCatalogue({ workspaceId: 'ws-1' });
    expect(refreshed.video).toEqual([
      expect.objectContaining({
        id: 'vela/magi-2',
        label: 'Magi-2 (Cloud)',
        hint: 'Dynamic video model',
        provider: 'vela',
        caps: ['t2v', 'i2v', 'audio'],
      }),
    ]);
  });
});
