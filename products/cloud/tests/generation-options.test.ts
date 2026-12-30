import test from 'node:test';
import assert from 'node:assert/strict';
import './transparent-background-fallback.cases.ts';
import './video-generation.cases.ts';
import { assertOpenDesignMediaRequestParameters, compactModelParameterSummary, compatibleImageResolutions, generationOptions, imageToolModel, modelDefaults, resolveGenerationParameters, usesInputImageRatio, validateGenerationOptions } from '../shared/generation-options.ts';
import { builtinModels } from '../gateway/catalog.ts';
import { fixture } from './fixtures.ts';
import { gatewayFor } from '../gateway/service.ts';
import { providerAdapters } from '../gateway/providers.ts';
import type { GenerationJob, Model } from '../shared/gateway.ts';
import {
  defaultVideoFeatureChoices,
  videoFeatureCapable,
  videoFeatureParameters,
  videoFeaturePrompt,
  videoFeatureSupported,
  videoModelBadge,
  videoModelLabel,
  type VideoFeatureId,
} from '../shared/video-features.ts';
import { imageFeatureCapable, imageFeatureSupported, type ImageFeatureId } from '../shared/image-features.ts';
import { modelCapabilities } from '../shared/model-capabilities.ts';
import { openDesignImageReferenceCap, openDesignModels } from '../shared/opendesign-models.ts';
import { OpenDesignAccount } from '../gateway/account.ts';
import { buildOpenDesignMediaRequest, fetchOpenDesignMediaModels, parseOpenDesignMediaCatalog } from '../gateway/opendesign.ts';
import { resolveOpenDesignUploadConstraints } from '../gateway/reference-upload.ts';
import { compactModelForDiscovery } from '../gateway/media-use.ts';
import type { AccountSummary } from '../shared/provider-directory.ts';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const fixtureJobId = 'a8dafdad-86ed-47e1-ac9a-8392cc71a52e';

test('account first-frame video rejects fixed ratios before submitting, uploads first_frame over HTTP, and still rejects audio references', () => fixture(async store => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=', 'base64');
  const firstFramePath = path.join(store.directory, 'first-frame.png');
  await writeFile(firstFramePath, png);
  const submits: Record<string, unknown>[] = [];
  let uploadCount = 0;
  const fetcher = (async (input: any, init: any = {}) => {
    const url = String(input), method = (init.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers);
    if (url.startsWith('https://storage.example/')) {
      assert.equal(method, 'PUT');
      assert.equal(headers.get('Authorization'), null);
      return new Response(null, { status: 200 });
    }
    assert.equal(headers.get('Authorization'), 'Bearer test-control');
    const apiPath = url.replace('https://amr-api.open-design.ai/api/v1/media', '');
    if (method === 'POST' && apiPath === '/uploads') {
      uploadCount++;
      return Response.json({ asset_id: `upload-${uploadCount}`, upload_url: `https://storage.example/${uploadCount}` });
    }
    if (method === 'POST' && /^\/uploads\/upload-\d+\/commit$/.test(apiPath)) return Response.json({ status: 'ready' });
    if (method === 'POST' && apiPath === '/videos/tasks') {
      assert.equal(headers.get('X-Source-Product'), 'openmotion');
      assert.equal(headers.get('X-OpenMotion-Job-Id'), fixtureJobId);
      assert.equal(headers.get('Idempotency-Key'), fixtureJobId);
      submits.push(JSON.parse(String(init.body)));
      return Response.json({ task_id: `task-${submits.length}`, status: 'queued' }, { status: 202 });
    }
    if (method === 'GET' && /^\/videos\/tasks\/task-\d+$/.test(apiPath)) {
      return Response.json({ task_id: apiPath.split('/').at(-1), status: 'succeeded', model: submits.at(-1)?.model });
    }
    if (method === 'GET' && /^\/videos\/tasks\/task-\d+\/content$/.test(apiPath)) {
      return new Response(Buffer.from('mp4'), { status: 200 });
    }
    throw new Error(`unexpected HTTP call: ${method} ${url}`);
  }) as typeof fetch;
  const account = new OpenDesignAccount(store.directory, {
    pollMs: 0,
    fetcher,
    run: async () => { throw new Error('unexpected connector call'); },
  });
  account.identity = async () => 'fixture-session';
  account.summary = async () => ({ state: 'signed-in' } as AccountSummary);
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({ profiles: { prod: { apiUrl: 'https://amr-api.open-design.ai', user: { id: 'test' }, controlKey: 'test-control', controlKeyId: 'test-id', runtimeKey: 'test-runtime' } } }));
  const model: Model = { id: 'account:wan-2.7', provider: 'account', modelId: 'wan-2.7', label: 'Wan', modality: 'video', mode: 'text-to-video', source: 'live', maxInputImages: 1, defaults: { ratio: '16:9' } };
  const job = { id: fixtureJobId, model, modality: 'video', prompt: 'Walk forward', providerOrigin: 'fixture-session', parameters: { ratio: '16:9' } } as GenerationJob;
  try {
    const run = (parameters: Record<string, unknown>, target: GenerationJob = job) => account.generate({ ...target, parameters }, store.directory, new AbortController().signal, async () => {}, firstFramePath);
    await assert.rejects(run({ ratio: '16:9' }), /First-frame video/);
    const audioModel: Model = { id: 'account:elevenlabs-v3', provider: 'account', modelId: 'elevenlabs-v3', label: 'Eleven', modality: 'audio', mode: 'text-to-speech', source: 'live' };
    await assert.rejects(run({ voice: 'v1' }, { ...job, model: audioModel, modality: 'audio' }), /Account reference images are supported for image editing and video first frames only/);
    assert.equal(submits.length, 0);
    await run({});
    await run({ ratio: 'adaptive' });
    const seedance = { ...model, id: 'account:doubao-seedance-2-6-261215', modelId: 'doubao-seedance-2-6-261215', maxInputImages: 30 };
    await account.generate({ ...job, model: seedance, parameters: { ratio: '9:16' } }, store.directory,
      new AbortController().signal, async () => {}, firstFramePath,
      [{ file: firstFramePath, mimeType: 'image/png', bytes: png.length, role: 'reference' }]);
    assert.deepEqual(submits, [
      { model: 'wan-2.7', prompt: 'Walk forward', images: [{ asset_id: 'upload-1', role: 'first_frame' }] },
      { ratio: 'adaptive', model: 'wan-2.7', prompt: 'Walk forward', images: [{ asset_id: 'upload-2', role: 'first_frame' }] },
      { ratio: '9:16', model: seedance.modelId, prompt: 'Walk forward', images: [{ asset_id: 'upload-3', role: 'reference' }] },
    ]);
  } finally { account.close(); }
}));

test('account image jobs with a transparent background or several references go to the media API with the account key', () => fixture(async store => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=', 'base64');
  const calls: { url: string; method: string; body?: any; auth?: string }[] = [];
  let submitResponse = () => Response.json({ task_id: 'task-1', status: 'queued' }, { status: 202 });
  const fetcher = (async (input: any, init: any = {}) => {
    const url = String(input), method = init.method ?? 'GET';
    const headers = new Headers(init.headers);
    const isSubmission = method === 'POST' && /\/images\/(edits|generations)$/.test(url);
    assert.equal(headers.get('X-Source-Product'), isSubmission ? 'openmotion' : null);
    assert.equal(headers.get('X-OpenMotion-Job-Id'), isSubmission ? fixtureJobId : null);
    if (isSubmission) assert.equal(headers.get('Idempotency-Key'), fixtureJobId);
    calls.push({ url, method, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined, auth: init.headers?.Authorization });
    if (url.startsWith('https://storage.example/')) return new Response(null, { status: 200 });
    const api = url.replace('https://amr-api.open-design.ai/api/v1/media', '');
    if (api === '/uploads') return Response.json({ asset_id: `upload-${calls.filter(call => call.url.endsWith('/uploads')).length}`, upload_url: `https://storage.example/${calls.length}` });
    if (/^\/uploads\/upload-\d+\/commit$/.test(api)) return Response.json({ status: 'ready' });
    if (api === '/images/edits' || api === '/images/generations') return submitResponse();
    if (api === '/images/tasks/task-1') return Response.json({ task_id: 'task-1', status: 'succeeded', model: 'gpt-image-2.6-sunburst',
      assets: [{ asset_id: 'result', status: 'ready', mime_type: 'image/png', size_bytes: png.length, url: 'https://media.example/result' }] });
    throw new Error('unexpected request ' + url);
  }) as typeof fetch;
  const account = new OpenDesignAccount(store.directory, { pollMs: 1, fetcher, run: async () => { throw new Error('unexpected connector call'); },
    download: async () => new Response(png, { headers: { etag: '"fixture"', 'content-length': String(png.length) } }) });
  account.identity = async () => 'fixture-session';
  account.summary = async () => ({ state: 'signed-in' } as AccountSummary);
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({ profiles: { prod: { apiUrl: 'https://amr-api.open-design.ai', user: { id: 'test' }, controlKey: 'test-control', controlKeyId: 'test-id', runtimeKey: 'test-runtime' } } }));
  const references = await Promise.all(['one', 'two'].map(async name => { const file = path.join(store.directory, name + '.png'); await writeFile(file, png); return { file, mimeType: 'image/png', bytes: png.length }; }));
  const model: Model = { id: 'account:gpt-image-2.6-sunburst', provider: 'account', modelId: 'gpt-image-2.6-sunburst', label: 'GPT Image 2.6 Sunburst', modality: 'image', mode: 'text-to-image', source: 'live', supportsImageReference: true, maxInputImages: 16 };
  const job = { id: fixtureJobId, model, modality: 'image', prompt: 'Keep only the speaker.', providerOrigin: 'fixture-session', parameters: { background: 'transparent', quality: 'low' } } as unknown as GenerationJob;
  const run = (input: GenerationJob, inputs = references.slice(0, 1)) => account.generate(input, store.directory, new AbortController().signal, async () => {}, inputs[0]?.file, inputs);
  try {
    await run(job);
    const submit = calls.find(call => call.url.endsWith('/images/edits'))!;
    assert.deepEqual(submit.body, { background: 'transparent', quality: 'low', model: 'gpt-image-2.6-sunburst', prompt: 'Keep only the speaker.', images: ['upload-1'] });
    assert.ok(calls.filter(call => call.url.startsWith('https://amr-api')).every(call => call.auth === 'Bearer test-control'));
    calls.length = 0;
    await run({ ...job, parameters: { quality: 'low' } }, references);
    assert.deepEqual(calls.find(call => call.url.endsWith('/images/edits'))!.body.images, ['upload-1', 'upload-2']);
    submitResponse = () => Response.json({ error: { code: 'insufficient_balance' } }, { status: 402 });
    await assert.rejects(run(job), /Your OpenDesign balance is too low/);
  } finally { account.close(); }
}));
test('exact endpoint schemas preserve provider types and never guess from a model label', () => {
  const seedance = builtinModels.find(m => m.modelId === 'bytedance/seedance-2.0/text-to-video')!;
  const schema = generationOptions(seedance)!;
  assert.equal(schema.fields.find(f => f.key === 'duration')!.choices![2].value, 5);
  assert.ok(schema.fields.some(f => f.key === 'ratio'));
  assert.ok(!schema.fields.some(f => f.key === 'aspect_ratio'));
  assert.throws(() => validateGenerationOptions(seedance, { duration: '5' }), /Invalid Duration/);
  assert.throws(() => validateGenerationOptions(seedance, { generate_audio: 'true' }), /Invalid Generate audio/);
  validateGenerationOptions(seedance, { duration: 5, generate_audio: true });
  assert.throws(() => validateGenerationOptions(seedance, { resolution: '4k', ratio: '9:16' }), /requires ratio 16:9/);
  validateGenerationOptions(seedance, { resolution: '4k', ratio: '16:9' });
  assert.equal(generationOptions({ ...seedance, modelId: 'unknown', label: seedance.label }), undefined);
  const flux = builtinModels.find(m => m.modelId === 'fal-ai/flux/schnell')!;
  validateGenerationOptions(flux, { image_size: { width: 1280, height: 720 } });
  for (const num_images of [1, 2, 3, 4]) validateGenerationOptions(flux, { num_images });
  assert.throws(() => validateGenerationOptions(flux, { num_images: 0 }), /Output count/);
  assert.throws(() => validateGenerationOptions(flux, { num_images: 1.5 }), /Output count/);
  assert.throws(() => validateGenerationOptions(flux, { num_images: 5 }), /Output count/);
  const codex = builtinModels.find(m => m.provider === 'codex')!;
  assert.equal(generationOptions(codex)?.delivery, 'prompt');
});

test('discovery returns the same schema used to reject invalid submissions before queueing', () => fixture(async store => {
  const gateway = gatewayFor(store);
  await gateway.configureProvider('atlascloud', { apiKey: 'fixture-only' });
  const { models } = await gateway.listModels({ provider: 'atlascloud', modality: 'video' });
  const model = models.find(m => m.modelId === 'bytedance/seedance-2.0/text-to-video')!;
  assert.deepEqual(model.generationOptions, generationOptions(model));
  const input = { modality: 'video' as const, prompt: 'Ocean', model: model.id, library: {}, idempotencyKey: 'typed-video' };
  await assert.rejects(gateway.submit({ ...input, parameters: { duration: '5' } }), /Invalid Duration/);
  assert.equal((await gateway.listJobs()).length, 0);
  const original = await gateway.submit({ ...input, parameters: { duration: 5, ratio: '9:16' } });
  assert.deepEqual(original.parameters, { duration: 5, ratio: '9:16' });
  assert.equal((await gateway.submit({ ...input, parameters: original.parameters })).id, original.id);
  assert.equal((await gateway.listJobs()).length, 1);
}));

test('Kokoro sends spoken text in prompt alongside native voice and speed, without retry', async () => {
  const bodies: any[] = [], model = builtinModels.find(m => m.modelId === 'fal-ai/kokoro/american-english')!;
  const job = { model, modality: 'audio', prompt: 'Hello world', parameters: { voice: 'af_heart', speed: 1.2 } } as GenerationJob;
  const urls = await providerAdapters.fal.generate(job, {
    key: 'fixture-only', signal: new AbortController().signal, progress: async () => {}, pollMs: 0,
    fetcher: async (_url, init) => {
      if (init?.method === 'POST') { bodies.push(JSON.parse(String(init.body))); return Response.json({ request_id: 'test', status_url: 'https://queue.fal.run/request/status', response_url: 'https://queue.fal.run/request/result' }); }
      return Response.json(String(_url).endsWith('status') ? { status: 'COMPLETED' } : { audio: { url: 'https://cdn.example/voice.wav' } });
    },
  });
  assert.deepEqual(bodies, [{ prompt: 'Hello world', voice: 'af_heart', speed: 1.2 }]);
  assert.deepEqual(urls, ['https://cdn.example/voice.wav']);
});

test('ElevenLabs Sound Effects v2 exposes bounded duration_seconds and seamless loop options', () => {
  const sfx = builtinModels.find(m => m.modelId === 'fal-ai/elevenlabs/sound-effects/v2')!;
  const schema = generationOptions(sfx)!;
  assert.deepEqual(schema.fields.map(f => [f.key, f.kind, f.min, f.max]), [
    ['duration_seconds', 'number', 0.5, 22],
    ['loop', 'boolean', undefined, undefined],
  ]);
  assert.doesNotThrow(() => validateGenerationOptions(sfx, { duration_seconds: 2.5, loop: true }));
  assert.throws(() => validateGenerationOptions(sfx, { duration_seconds: 0.1 }), /Invalid Duration/);
  assert.throws(() => validateGenerationOptions(sfx, { duration_seconds: 30 }), /Invalid Duration/);
  assert.throws(() => validateGenerationOptions(sfx, { loop: 'yes' }), /Invalid Seamless loop/);
});

test('OpenDesign speech offers checked voices with a default, accepts other voice IDs, and keeps a free voice ID for other models', () => fixture(async store => {
  assert.equal(builtinModels.some(m => m.modelId === 'elevenlabs-v3'), false);
  const byteplus = builtinModels.find(m => m.id === 'opendesign:byteplus-tts-2')!, eleven: Model = { id: 'opendesign:elevenlabs-v3', provider: 'opendesign', modelId: 'elevenlabs-v3', label: 'ElevenLabs V3', modality: 'audio', mode: 'text-to-speech', audioKind: 'speech', source: 'live' };
  const [voice] = generationOptions(byteplus)!.fields;
  assert.deepEqual([voice.key, voice.kind, voice.default, voice.required, voice.allowCustom], ['voice', 'choice', 'zh_female_vv_uranus_bigtts', undefined, true]);
  assert.equal(generationOptions(eleven)!.fields[0].choices!.length, 6);
  assert.ok(generationOptions(eleven)!.fields[0].choices!.every(c => typeof c.previewUrl === 'string' && c.previewUrl.startsWith('https://')));
  // The list is a checked subset: an unlisted voice ID still reaches the provider, but a blank or non-string one does not.
  assert.doesNotThrow(() => validateGenerationOptions(byteplus, { voice: 'zh_female_xiaohe_uranus_bigtts' }));
  assert.throws(() => validateGenerationOptions(byteplus, { voice: ' ' }), /Invalid Speech voice/);
  assert.throws(() => validateGenerationOptions(eleven, { voice: 1 }), /Invalid Speech voice/);
  assert.deepEqual(modelDefaults({ ...eleven, id: 'account:elevenlabs-v3', provider: 'account' }), { voice: '21m00Tcm4TlvDq8ikWAM' });
  // A saved override still wins over the built-in default.
  assert.deepEqual(modelDefaults({ ...eleven, defaults: { voice: 'JBFqnCBsd6RMkjVDRZzb' } }), { voice: 'JBFqnCBsd6RMkjVDRZzb' });
  const other = { ...byteplus, id: 'opendesign:other-tts', modelId: 'other-tts' };
  assert.deepEqual(modelDefaults(other), {});
  assert.throws(() => validateGenerationOptions(other, {}), /Voice ID is required/);
  const prototypeName = { ...byteplus, id: 'opendesign:constructor', modelId: 'constructor' };
  assert.deepEqual(modelDefaults(prototypeName), {});
  assert.throws(() => validateGenerationOptions(prototypeName, {}), /Voice ID is required/);
  assert.deepEqual(modelDefaults({ ...byteplus, mode: 'text-to-audio' }), {});
  // Discovery shows the default through the schema; the model's saved defaults stay empty for Settings.
  const gateway = gatewayFor(store);
  await gateway.configureProvider('opendesign', { apiKey: 'fixture-only' });
  const { models } = await gateway.listModels({ provider: 'opendesign', modality: 'audio' });
  const listed = models.find(m => m.id === byteplus.id)!;
  assert.equal(listed.generationOptions!.fields[0].default, 'zh_female_vv_uranus_bigtts');
  assert.equal(listed.defaults?.voice, undefined);
  await gateway.close();
}));
test('OpenDesign Cloud and account video models derive options from published capabilities and native audio policy', async () => {
  // Unsorted AMR-style arrays where default `5` comes first.
  const seedanceDurations = [5, 4, ...Array.from({ length: 25 }, (_, i) => i + 6)];
  const wanDurations = [5, 2, 3, 4, ...Array.from({ length: 10 }, (_, i) => i + 6)];
  for (const provider of ['opendesign', 'account']) {
    const seedance: Model = {
      id: `${provider}:doubao-seedance-2-5-260628`, provider, modelId: 'doubao-seedance-2-5-260628', label: 'doubao-seedance-2-5-260628',
      modality: 'video', mode: 'text-to-video', source: 'live',
      nativeOptions: {
        durations: { values: seedanceDurations, default: 5 },
        ratios: { values: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'], default: '16:9' },
        resolutions: { values: ['720p', '480p', '1080p'], default: '720p' },
      },
    };
    const seedanceFlash: Model = {
      ...seedance, id: `${provider}:doubao-seedance-2-5-flash-261115`, modelId: 'doubao-seedance-2-5-flash-261115', label: 'doubao-seedance-2-5-flash-261115',
    };
    const wan: Model = {
      id: `${provider}:wan-2.7`, provider, modelId: 'wan-2.7', label: 'wan-2.7',
      modality: 'video', mode: 'text-to-video', source: 'live',
      nativeOptions: {
        durations: { values: wanDurations, default: 5 },
        ratios: { values: ['16:9', '9:16', '1:1', '4:3', '3:4', 'adaptive'], default: '16:9' },
        resolutions: { values: ['720p', '1080p'], default: '720p' },
      },
    };
    const seedance20: Model = {
      id: `${provider}:doubao-seedance-2-0-260128`, provider, modelId: 'doubao-seedance-2-0-260128', label: 'doubao-seedance-2-0-260128',
      modality: 'video', mode: 'text-to-video', source: 'live',
      nativeOptions: { durations: { values: [5, 10], default: 5 } },
    };
    const rawArraySeedance: Model = {
      id: `${provider}:doubao-seedance-2-5-260628`, provider, modelId: 'doubao-seedance-2-5-260628', label: 'doubao-seedance-2-5-260628',
      modality: 'video', mode: 'text-to-video', source: 'live',
      nativeOptions: {
        durations: seedanceDurations,
        ratios: ['16:9', '9:16', 'adaptive'],
        resolutions: ['720p', '480p', '1080p'],
      },
    };

    const seedanceFields = generationOptions(seedance)!.fields;
    assert.deepEqual(seedanceFields.map(f => f.key), ['ratio', 'resolution', 'duration', 'generate_audio']);
    assert.equal(seedanceFields.find(f => f.key === 'ratio')!.presentation, 'ratio');
    assert.deepEqual(seedanceFields.find(f => f.key === 'resolution')!.choices!.map(c => c.value), ['480p', '720p', '1080p']);
    assert.equal(seedanceFields.find(f => f.key === 'resolution')!.default, '720p');
    const seedanceDuration = seedanceFields.find(f => f.key === 'duration')!;
    assert.deepEqual([seedanceDuration.kind, seedanceDuration.min, seedanceDuration.max, seedanceDuration.step, seedanceDuration.default], ['number', 4, 30, 1, 5]);
    const seedanceAudio = seedanceFields.find(f => f.key === 'generate_audio')!;
    assert.deepEqual([seedanceAudio.kind, seedanceAudio.default], ['boolean', true]);

    const flashFields = generationOptions(seedanceFlash)!.fields;
    assert.equal(flashFields.find(f => f.key === 'generate_audio')!.default, true);
    assert.equal(usesInputImageRatio(seedanceFlash, true), true);
    for (const model of [seedance, seedanceFlash, wan]) {
      for (const clip of [{ role: 'reference', modality: 'video' }, { role: 'reference', isVideo: true }]) {
        assert.equal(usesInputImageRatio(model, [clip]), false);
        assert.equal(resolveGenerationParameters(model, { ratio: '9:16' }, [clip]).ratio, '9:16');
        assert.equal(usesInputImageRatio(model, [clip, { role: 'first_frame' }]), true);
      }
    }

    const wanFields = generationOptions(wan)!.fields;
    assert.deepEqual(wanFields.map(f => f.key), ['ratio', 'resolution', 'duration']);
    const wanDuration = wanFields.find(f => f.key === 'duration')!;
    assert.deepEqual([wanDuration.kind, wanDuration.min, wanDuration.max, wanDuration.step, wanDuration.default], ['number', 2, 15, 1, 5]);
    assert.equal(wanFields.some(f => f.key === 'generate_audio'), false);

    const [seedance20Duration] = generationOptions(seedance20)!.fields;
    assert.equal(seedance20Duration.kind, 'choice');
    assert.deepEqual(seedance20Duration.choices!.map(c => c.value), [5, 10]);

    const rawFields = generationOptions(rawArraySeedance)!.fields;
    assert.equal(rawFields.find(f => f.key === 'ratio')!.default, '16:9');
    assert.equal(rawFields.find(f => f.key === 'resolution')!.default, '720p');
    assert.deepEqual(rawFields.find(f => f.key === 'resolution')!.choices!.map(c => c.value), ['480p', '720p', '1080p']);
    assert.equal(rawFields.find(f => f.key === 'duration')!.default, 5);

    validateGenerationOptions(seedance, { duration: 15, generate_audio: false });
    validateGenerationOptions(seedance, { duration: 30, resolution: '1080p', ratio: '16:9' });
    assert.throws(() => validateGenerationOptions(seedance, { duration: 31 }), /Invalid Duration/);
    assert.throws(() => validateGenerationOptions(seedance, { duration: 15.5 }), /Invalid Duration/);
    assert.throws(() => validateGenerationOptions(seedance, { duration: '15' }), /Invalid Duration/);
    validateGenerationOptions(wan, { duration: 2 });
    validateGenerationOptions(wan, { duration: 15 });
    assert.throws(() => validateGenerationOptions(wan, { duration: 16 }), /Invalid Duration/);
    assert.equal(generationOptions({ ...wan, nativeOptions: {} }), undefined);
    assert.equal(generationOptions({ ...wan, nativeOptions: { durations: { values: [] } } }), undefined);
  }
});

test('account catalogue preserves capabilities and submits video duration and native audio directly via HTTP', () => fixture(async store => {
  const submits: Record<string, unknown>[] = [];
  const fetcher = (async (input: any, init: any = {}) => {
    const url = String(input), method = (init.method ?? 'GET').toUpperCase();
    const apiPath = url.replace('https://amr-api.open-design.ai/api/v1/media', '');
    if (method === 'GET' && apiPath === '/models?include_audio=true') {
      return Response.json({
        models: [
          {
            model: 'doubao-seedance-2-5-260628', kind: 'video',
            capabilities: {
              durations: { values: [5, 4, ...Array.from({ length: 25 }, (_, i) => i + 6)], default: 5 },
              ratios: { values: ['16:9', '9:16', 'adaptive'], default: '16:9' },
              resolutions: { values: ['720p', '480p', '1080p'], default: '720p' },
            },
          },
          {
            model: 'wan-2.7', kind: 'video',
            capabilities: {
              durations: { values: [5, 2, 3, 4, ...Array.from({ length: 10 }, (_, i) => i + 6)], default: 5 },
              ratios: { values: ['16:9', '9:16', 'adaptive'], default: '16:9' },
              resolutions: { values: ['720p', '1080p'], default: '720p' },
            },
          },
        ],
      });
    }
    if (method === 'POST' && apiPath === '/videos/tasks') {
      submits.push(JSON.parse(String(init.body)));
      return Response.json({ task_id: `vt_${submits.length}`, status: 'queued' }, { status: 202 });
    }
    if (method === 'GET' && /^\/videos\/tasks\/vt_\d+$/.test(apiPath)) {
      return Response.json({ task_id: apiPath.split('/').at(-1), status: 'succeeded' });
    }
    if (method === 'GET' && /^\/videos\/tasks\/vt_\d+\/content$/.test(apiPath)) {
      return new Response(Buffer.from('mp4'), { status: 200 });
    }
    throw new Error(`unexpected HTTP call: ${method} ${url}`);
  }) as typeof fetch;
  const account = new OpenDesignAccount(store.directory, {
    fetcher,
    run: async args => {
      if (args[0] === 'model') return JSON.stringify({ source: 'remote', data: [] });
      throw new Error(`unexpected connector call: ${args.join(' ')}`);
    },
    pollMs: 0,
  });
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({ profiles: { prod: { apiUrl: 'https://amr-api.open-design.ai', user: { id: 'test' }, controlKey: 'test-control', controlKeyId: 'test-id', runtimeKey: 'fixture-key' } } }));
  account.identity = async () => 'fixture-session';
  account.summary = async () => ({ state: 'signed-in' } as AccountSummary);
  try {
    await account.models(true);
    const media = await account.mediaModels();
    const seedance = media.find(m => m.modelId === 'doubao-seedance-2-5-260628')!;
    const wan = media.find(m => m.modelId === 'wan-2.7')!;
    assert.equal(generationOptions(seedance)!.fields.find(f => f.key === 'duration')!.max, 30);
    assert.equal(generationOptions(wan)!.fields.find(f => f.key === 'duration')!.min, 2);

    // 1. Seedance 2.5 with omitted generate_audio omits the field on HTTP (server default is audio on; never forced false).
    await account.generate(
      { id: 'job-15s-audio-default', model: seedance, modality: 'video', prompt: 'Drive along the boulevard', providerOrigin: 'fixture-session', parameters: { duration: 15 } } as GenerationJob,
      store.directory, new AbortController().signal, async () => {},
    );
    assert.deepEqual(submits.at(-1), { duration: 15, model: 'doubao-seedance-2-5-260628', prompt: 'Drive along the boulevard' });

    // 2. Seedance 2.5 with explicit generate_audio: false forwards `generate_audio: false` on HTTP.
    await account.generate(
      { id: 'job-15s-audio-off', model: seedance, modality: 'video', prompt: 'Silent boulevard', providerOrigin: 'fixture-session', parameters: { duration: 15, generate_audio: false } } as GenerationJob,
      store.directory, new AbortController().signal, async () => {},
    );
    assert.deepEqual(submits.at(-1), { duration: 15, generate_audio: false, model: 'doubao-seedance-2-5-260628', prompt: 'Silent boulevard' });

    // 3. wan-2.7 submits directly over HTTP without injecting generate_audio=false (bypassing the account CLI entirely).
    await account.generate(
      { id: 'job-wan-3s', model: wan, modality: 'video', prompt: 'Ocean cliff', providerOrigin: 'fixture-session', parameters: { duration: 3 } } as GenerationJob,
      store.directory, new AbortController().signal, async () => {},
    );
    assert.deepEqual(submits.at(-1), { duration: 3, model: 'wan-2.7', prompt: 'Ocean cliff' });
  } finally { account.close(); }
}));

test('OpenDesign Cloud and account video models derive ratio, resolution and integer duration from published capabilities', () => {
  for (const provider of ['opendesign', 'account'] as const) {
    const model: Model = {
      id: `${provider}:wan-2.7`, provider, modelId: 'wan-2.7', label: 'Wan 2.7', modality: 'video', mode: 'text-to-video', source: 'live',
      nativeOptions: {
        ratios: { values: ['16:9', '9:16', '1:1'], default: '16:9' },
        resolutions: { values: ['720P', '1080P'], default: '720P' },
        durations: { values: [5, 10], default: 5 },
      },
    };
    const schema = generationOptions(model)!;
    assert.deepEqual(schema.fields.map(f => [f.key, f.default, f.presentation]), [
      ['ratio', '16:9', 'ratio'],
      ['resolution', '720P', undefined],
      ['duration', 5, undefined],
    ]);
    assert.doesNotThrow(() => validateGenerationOptions(model, { ratio: '9:16', resolution: '1080P', duration: 10 }));
    assert.throws(() => validateGenerationOptions(model, { duration: '5' }), /Invalid Duration/);
    assert.throws(() => validateGenerationOptions(model, { ratio: '21:9' }), /Invalid Aspect ratio/);
  }
  // Plain array capabilities (without { values, default } envelope) are also supported; AMR video arrays place the default first.
  const arrayModel: Model = {
    id: 'opendesign:kling-v2', provider: 'opendesign', modelId: 'kling-v2', label: 'Kling', modality: 'video', mode: 'text-to-video', source: 'live',
    nativeOptions: { ratios: ['16:9', '9:16'], resolutions: ['720p', '1080p'], durations: [5, 10] },
  };
  const schema = generationOptions(arrayModel)!;
  assert.deepEqual(schema.fields.map(f => f.key), ['ratio', 'resolution', 'duration']);
  assert.deepEqual(schema.fields.map(f => f.default), ['16:9', '720p', 5]);
});

test('OpenDesign Cloud and account image models derive paired profiles, complete missing pair values, and fall back to sizes', () => {
  const profiled: Model = {
    id: 'account:nano-banana-2', provider: 'account', modelId: 'nano-banana-2', label: 'Nano Banana 2', modality: 'image', mode: 'text-to-image', source: 'live',
    nativeOptions: {
      profiles: {
        generations: {
          profiles: [
            { aspect_ratio: '1:1', resolution: '1K' },
            { aspect_ratio: '1:1', resolution: '2K' },
            { aspect_ratio: '16:9', resolution: '2K' },
            { aspect_ratio: '9:16', resolution: '2K' },
          ],
          default: { aspect_ratio: '1:1', resolution: '1K' },
          legacyAliases: {
            '1024x1024': { aspect_ratio: '1:1', resolution: '1K' },
          },
        },
      },
      quality: { values: ['standard', 'high'], default: 'standard' },
    },
  };
  const schema = generationOptions(profiled)!;
  assert.deepEqual(schema.fields.map(f => [f.key, f.default, f.presentation]), [
    ['aspect_ratio', '1:1', 'ratio'],
    ['resolution', '1K', undefined],
    ['quality', 'standard', undefined],
  ]);
  assert.deepEqual(compatibleImageResolutions(profiled, '1:1'), ['1K', '2K']);
  assert.deepEqual(compatibleImageResolutions(profiled, '16:9'), ['2K']);
  assert.deepEqual(resolveGenerationParameters(profiled, { aspect_ratio: '16:9' }), { aspect_ratio: '16:9', resolution: '2K' });
  assert.deepEqual(resolveGenerationParameters(profiled, { aspect_ratio: '1:1' }), { aspect_ratio: '1:1', resolution: '1K' });
  assert.deepEqual(resolveGenerationParameters(profiled, { resolution: '2K' }), { resolution: '2K', aspect_ratio: '1:1' });
  assert.throws(() => resolveGenerationParameters(profiled, { aspect_ratio: '16:9', resolution: '1K' }), /Resolution 1K is not available for aspect ratio 16:9/);
  assert.throws(() => resolveGenerationParameters(profiled, { aspect_ratio: '16:9', size: '1024x1024' }), /Cannot combine size with aspect_ratio or resolution/);
  assert.throws(() => resolveGenerationParameters(profiled, { aspect_ratio: '16:9', output: { aspect_ratio: '1:1', resolution: '1K' } }), /Cannot combine output with aspect_ratio or resolution/);
  assert.deepEqual(resolveGenerationParameters(profiled, { size: '1024x1024' }), { size: '1024x1024' });

  const square = { aspect_ratio: '1:1', resolution: '1K' };
  const wide = { aspect_ratio: '16:9', resolution: '2K' };
  const saved = { ...profiled, defaults: { ...wide, size: '1024x1024', output: square } };
  assert.deepEqual(resolveGenerationParameters(saved, { resolution: '2K' }), wide);
  assert.deepEqual(resolveGenerationParameters(saved, { aspect_ratio: '1:1' }), { ...square, resolution: '2K' });
  assert.deepEqual(resolveGenerationParameters(saved, { resolution: '1K' }), square);
  assert.deepEqual(resolveGenerationParameters({ ...profiled, defaults: square }, { aspect_ratio: '16:9' }), wide);
  assert.deepEqual(resolveGenerationParameters(saved, { size: '1024x1024' }), { size: '1024x1024' });
  assert.deepEqual(resolveGenerationParameters(saved, { output: square }), { output: square });

  const sized: Model = {
    id: 'opendesign:gpt-image-1', provider: 'opendesign', modelId: 'gpt-image-1', label: 'GPT Image', modality: 'image', mode: 'text-to-image', source: 'live',
    nativeOptions: {
      sizes: { values: ['1024x1024', '1536x1024'], default: '1024x1024' },
      quality: { values: ['medium', 'high'], default: 'medium' },
    },
  };
  const sizedSchema = generationOptions(sized)!;
  assert.deepEqual(sizedSchema.fields.map(f => [f.key, f.default]), [['size', '1024x1024'], ['quality', 'medium']]);

  const rawSized: Model = {
    ...sized,
    nativeOptions: { sizes: ['1024x1024', '1536x1024'], quality: ['medium', 'high'] },
  };
  assert.deepEqual(generationOptions(rawSized)!.fields.map(f => [f.key, f.default]), [['size', undefined], ['quality', undefined]]);
});

test('production OpenDesign image models show only the fields they honour', () => {
  const image = (provider: string, modelId: string, nativeOptions?: Record<string, unknown>): Model => ({ id: `${provider}:${modelId}`, provider, modelId, label: modelId, modality: 'image', mode: 'text-to-image', source: 'live', nativeOptions });
  const fields = (model: Model) => generationOptions(model)?.fields.map(f => [f.key, f.choices?.map(c => c.value), f.default]);
  // Seedream 5.5 publishes a 1:1 profile, but only size is offered: other ratios fail and size excludes output.
  const profiles = { profiles: { generations: { profiles: [{ aspect_ratio: '1:1', resolution: '1K' }, { aspect_ratio: '1:1', resolution: '2K' }] } } };
  assert.deepEqual(fields(image('opendesign', 'seedream-5.5', profiles)), [['size', ['1K', '2K'], '1K']]);
  assert.deepEqual(fields(image('account', 'seedream-5.0-flash')), [['size', ['1K', '1.5K', '2K'], '1K']]);
  const flare = image('opendesign', 'gpt-image-2.6-flare');
  assert.deepEqual(fields(flare), [['quality', ['low', 'medium', 'high'], 'low'], ['background', ['transparent'], undefined]]);
  assert.deepEqual(fields(imageToolModel(flare)), [['background', ['transparent'], undefined]]);
  assert.throws(() => validateGenerationOptions(imageToolModel(flare), { quality: 'high' }), /Omit parameters.quality/);
  assert.deepEqual(fields(image('account', 'gpt-image-2.6-sunburst', { quality: { values: ['low', 'high'], default: 'high' } })), [['quality', ['low', 'high'], 'high'], ['background', ['transparent'], undefined]]);
  assert.doesNotThrow(() => validateGenerationOptions(image('opendesign', 'seedream-5.0-flash'), { size: '1.5K' }));
  assert.throws(() => validateGenerationOptions(image('opendesign', 'seedream-5.5'), { size: '1.5K' }), /Invalid Resolution/);
});
test('OpenDesign image edit mode validates and filters against the distinct edits profile envelope', () => {
  const model: Model = {
    id: 'opendesign:nano-banana-2', provider: 'opendesign', modelId: 'nano-banana-2', label: 'Nano Banana 2', modality: 'image', mode: 'text-to-image', source: 'live',
    supportsImageReference: true,
    nativeOptions: {
      profiles: {
        generations: {
          profiles: [
            { aspect_ratio: '1:1', resolution: '1K' },
            { aspect_ratio: '16:9', resolution: '2K' },
          ],
          default: { aspect_ratio: '1:1', resolution: '1K' },
        },
        edits: {
          profiles: [{ aspect_ratio: '1:1', resolution: '2K' }],
          default: { aspect_ratio: '1:1', resolution: '2K' },
        },
      },
    },
  };
  assert.deepEqual(generationOptions(model, false)!.fields.map(f => [f.key, f.choices!.map(c => c.value)]), [
    ['aspect_ratio', ['1:1', '16:9']],
    ['resolution', ['1K', '2K']],
  ]);
  assert.deepEqual(generationOptions(model, true)!.fields.map(f => [f.key, f.choices!.map(c => c.value)]), [
    ['aspect_ratio', ['1:1']],
    ['resolution', ['2K']],
  ]);
  assert.deepEqual(compatibleImageResolutions(model, '16:9', false), ['2K']);
  assert.deepEqual(compatibleImageResolutions(model, '16:9', true), []);
  assert.deepEqual(compatibleImageResolutions(model, '1:1', true), ['2K']);
  assert.deepEqual(resolveGenerationParameters(model, { aspect_ratio: '1:1' }, true), { aspect_ratio: '1:1', resolution: '2K' });
  assert.throws(() => resolveGenerationParameters(model, { aspect_ratio: '16:9', resolution: '2K' }, true), /Aspect ratio 16:9 is not available/);
  assert.throws(() => resolveGenerationParameters(model, { aspect_ratio: '16:9' }, true), /Aspect ratio 16:9 is not available/);
  assert.throws(() => resolveGenerationParameters(model, { resolution: '1K' }, true), /Resolution 1K is not available/);
  assert.throws(() => resolveGenerationParameters(model, { images: ['ma_1'], aspect_ratio: '16:9', resolution: '2K' }), /Aspect ratio 16:9 is not available/);
  assert.throws(() => validateGenerationOptions(model, { aspect_ratio: '16:9', resolution: '2K' }, true), /Invalid Aspect ratio/);
  assert.doesNotThrow(() => validateGenerationOptions(model, { aspect_ratio: '1:1', resolution: '2K' }, true));
  // Saved generation-only defaults are dropped during edit mode when the caller did not specify them.
  const withDefaults: Model = { ...model, defaults: { aspect_ratio: '16:9', resolution: '1K' } };
  assert.deepEqual(resolveGenerationParameters(withDefaults, {}, true), {});
});

test('OpenDesign Cloud packs image aspect_ratio and resolution into output, preserves explicit output, and rejects lone fields without profiles', async () => {
  const bodies: Record<string, unknown>[] = [];
  const model: Model = {
    id: 'opendesign:nano-banana-2', provider: 'opendesign', modelId: 'nano-banana-2', label: 'Nano Banana 2', modality: 'image', mode: 'text-to-image', source: 'live',
    nativeOptions: {
      profiles: {
        generations: {
          profiles: [{ aspect_ratio: '9:16', resolution: '2K' }, { aspect_ratio: '1:1', resolution: '1K' }],
          default: { aspect_ratio: '1:1', resolution: '1K' },
        },
      },
    },
  };
  const unprofiled: Model = { id: 'opendesign:custom-image', provider: 'opendesign', modelId: 'custom-image', label: 'Custom Image', modality: 'image', mode: 'text-to-image', source: 'live' };
  const run = async (target: Model, parameters: Record<string, unknown>, baseUrl = 'https://cloud.example') => providerAdapters.opendesign.generate(
    { id: fixtureJobId, model: target, modality: 'image', prompt: 'A poster', parameters } as GenerationJob,
    {
      key: 'fixture-only', baseUrl, signal: new AbortController().signal, progress: async () => {}, pollMs: 0,
      fetcher: async (url, init) => {
        const headers = new Headers(init?.headers);
        const accountSubmission = init?.method === 'POST' && baseUrl === 'https://amr-api.open-design.ai';
        assert.equal(headers.get('X-Source-Product'), accountSubmission ? 'openmotion' : null);
        assert.equal(headers.get('X-OpenMotion-Job-Id'), accountSubmission ? fixtureJobId : null);
        if (init?.method === 'POST') {
          assert.equal(headers.get('Idempotency-Key'), fixtureJobId);
          bodies.push(JSON.parse(String(init.body)));
          return Response.json({ task_id: 'task_1' });
        }
        assert.match(String(url), /\/images\/tasks\/task_1$/);
        return Response.json({ status: 'succeeded', assets: [{ url: 'https://cdn.example/out.png' }] });
      },
    },
  );
  await run(model, { aspect_ratio: '9:16', quality: 'high' }, 'https://amr-api.open-design.ai');
  await run(model, { output: { aspect_ratio: '1:1', resolution: '1K' } });
  await run(unprofiled, { aspect_ratio: '16:9', resolution: '2K' });
  assert.deepEqual(bodies[0], { model: 'nano-banana-2', prompt: 'A poster', quality: 'high', output: { aspect_ratio: '9:16', resolution: '2K' } });
  assert.deepEqual(bodies[1], { model: 'nano-banana-2', prompt: 'A poster', output: { aspect_ratio: '1:1', resolution: '1K' } });
  assert.deepEqual(bodies[2], { model: 'custom-image', prompt: 'A poster', output: { aspect_ratio: '16:9', resolution: '2K' } });
  await assert.rejects(run(unprofiled, { aspect_ratio: '16:9' }), /require both aspect_ratio and resolution together/);
  await assert.rejects(run(unprofiled, { resolution: '2K' }), /require both aspect_ratio and resolution together/);
  await assert.rejects(run(unprofiled, { aspect_ratio: '16:9', resolution: '2K', size: '1024x1024' }), /Cannot combine size/);
  await assert.rejects(run(unprofiled, { aspect_ratio: '16:9', resolution: '2K', output: { aspect_ratio: '1:1', resolution: '1K' } }), /Cannot combine output/);
  assert.equal(bodies.length, 3);
});

test('account media model sync preserves capabilities in nativeOptions for generationOptions and exposes first-frame maxInputImages', () => fixture(async store => {
  const account = new OpenDesignAccount(store.directory, {
    fetcher: (async (input: any) => {
      assert.equal(String(input), 'https://amr-api.open-design.ai/api/v1/media/models?include_audio=true');
      return Response.json({
        models: [
          { model: 'wan-2.7', kind: 'video', capabilities: { max_input_images: 1, ratios: { values: ['16:9', '9:16'], default: '16:9' }, durations: { values: [5, 10], default: 5 } } },
          { model: 'multi-video', kind: 'video', capabilities: { max_input_images: 2 } },
          { model: 'text-only-video', kind: 'video', capabilities: {} },
        ],
      });
    }) as typeof fetch,
    run: async args => {
      if (args[0] === 'model') return JSON.stringify({ source: 'remote', data: [] });
      throw new Error(`unexpected connector call: ${args.join(' ')}`);
    },
  });
  account.identity = async () => 'fixture-session';
  (account as any).profile = async () => ({
    apiUrl: 'https://amr-api.open-design.ai',
    controlKey: 'test-control',
    controlKeyId: 'test-id',
    runtimeKey: 'runtime-key',
    user: { id: 'test' },
  });
  try {
    await account.models(true);
    const videos = await account.mediaModels();
    const wan = videos.find(m => m.modelId === 'wan-2.7')!;
    assert.equal(wan.id, 'account:wan-2.7');
    assert.equal(wan.maxInputImages, 1);
    assert.deepEqual(generationOptions(wan)!.fields.map(f => f.key), ['ratio', 'duration']);
    assert.equal(videos.find(m => m.modelId === 'multi-video')?.maxInputImages, 2);
    assert.equal(videos.find(m => m.modelId === 'text-only-video')?.maxInputImages, undefined);
  } finally { account.close(); }
}));

test('OpenDesign account and Cloud image models without profiles reject incomplete pairs and conflicting size/output before submission', () => fixture(async store => {
  let calls = 0;
  const account = new OpenDesignAccount(store.directory, { run: async () => { calls++; throw new Error('unexpected connector call'); } });
  account.identity = async () => 'fixture-session';
  account.summary = async () => ({ state: 'signed-in' } as AccountSummary);
  const customImage: Model = {
    id: 'account:custom-image', provider: 'account', modelId: 'custom-image', label: 'Custom Image', modality: 'image', mode: 'text-to-image', source: 'live',
    nativeOptions: { sizes: { values: ['1K', '2K'], default: '2K' } },
  };
  const customCloud: Model = { ...customImage, id: 'opendesign:custom-image', provider: 'opendesign', modelId: 'custom-image' };
  const job = { model: customImage, modality: 'image', prompt: 'Poster', providerOrigin: 'fixture-session', parameters: {} } as GenerationJob;
  try {
    assert.throws(() => resolveGenerationParameters(customImage, { resolution: '2K' }), /require both aspect_ratio and resolution together/);
    assert.throws(() => resolveGenerationParameters(customImage, { aspect_ratio: '16:9' }), /require both aspect_ratio and resolution together/);
    assert.throws(() => resolveGenerationParameters(customImage, { aspect_ratio: '16:9', resolution: '2K', size: '2K' }), /Cannot combine size with aspect_ratio or resolution/);
    assert.throws(() => resolveGenerationParameters(customCloud, { size: '2K', output: { aspect_ratio: '1:1', resolution: '2K' } }), /Cannot combine size with output/);
    await assert.rejects(account.generate({ ...job, parameters: { resolution: '2K' } }, store.directory, new AbortController().signal, async () => {}), /require both aspect_ratio and resolution together/);
    await assert.rejects(account.generate({ ...job, parameters: { aspect_ratio: '16:9' } }, store.directory, new AbortController().signal, async () => {}), /require both aspect_ratio and resolution together/);
    await assert.rejects(account.generate({ ...job, parameters: { size: '2K', aspect_ratio: '1:1', resolution: '2K' } }, store.directory, new AbortController().signal, async () => {}), /Cannot combine size/);
    assert.equal(calls, 0);
  } finally { account.close(); }
}));

test('videoModelLabel and videoModelBadge cover Magi-2, Seedance 2.5, Seedance 2.5 Flash, Wan 2.7 and BYOK passthrough', () => {
  assert.equal(videoModelLabel({ modelId: 'magi-2', label: 'magi-2' }), 'Magi-2');
  assert.equal(videoModelLabel({ modelId: 'magi-2', label: 'Magi 2 Pro' }), 'Magi 2 Pro');
  assert.equal(videoModelLabel({ modelId: 'doubao-seedance-2-5-260628', label: 'doubao-seedance-2-5-260628' }), 'Seedance 2.5');
  assert.equal(videoModelLabel({ modelId: 'doubao-seedance-2-5-flash-261115', label: 'doubao-seedance-2-5-flash-261115' }), 'Seedance 2.5 Flash');
  assert.equal(videoModelLabel({ modelId: 'wan-2.7', label: 'wan-2.7' }), 'Wan 2.7');
  assert.equal(videoModelLabel({ modelId: 'doubao-seedance-2-0-260128', label: 'doubao-seedance-2-0-260128' }), 'Seedance 2.0');
  assert.equal(videoModelLabel({ modelId: 'doubao-seedance-2-0-fast-260128', label: 'doubao-seedance-2-0-fast-260128' }), 'doubao-seedance-2-0-fast-260128');
  assert.equal(videoModelLabel({ modelId: 'fal-ai/wan/v2.2', label: 'Wan 2.2' }), 'Wan 2.2');
  assert.equal(videoModelBadge({ modelId: 'magi-2' }), 'New');
  assert.equal(videoModelBadge({ modelId: 'doubao-seedance-2-5-flash-261115' }), 'New');
  assert.equal(videoModelBadge({ modelId: 'doubao-seedance-2-5-260628' }), 'Popular');
  assert.equal(videoModelBadge({ modelId: 'wan-2.7' }), 'Popular');
});

test('videoFeaturePrompt composes structured camera and multi-shot directions', () => {
  const cam = videoFeaturePrompt('camera-control', 'A ceramic cup steaming on oak', { movement: 'orbit', pace: 'slow' });
  assert.match(cam, /360-degree camera orbit/);
  assert.match(cam, /slow, deliberate cinematic pacing/);
  assert.match(cam, /A ceramic cup steaming on oak$/);

  const multi = videoFeaturePrompt('multi-shot', 'A surfer catching sunrise waves', { shots: '4', style: 'match' });
  assert.match(multi, /4-shot storyboard sequence/);
  assert.match(multi, /match cuts/);

  assert.deepEqual(defaultVideoFeatureChoices('camera-control'), { movement: 'push-in', pace: 'slow' });
  assert.deepEqual(defaultVideoFeatureChoices('multi-shot'), { shots: '3', style: 'narrative' });
  const multiDefault = videoFeaturePrompt('multi-shot', 'A cyclist crossing a misty bridge');
  assert.match(multiDefault, /3-shot narrative sequence/);
  assert.match(multiDefault, /establishing wide shot to medium action and an intimate close-up/);
  assert.equal(videoFeaturePrompt('camera-control', '   '), '');
});

test('videoFeatureParameters seeds 10s for multi-shot only on known OpenDesign models', () => {
  assert.deepEqual(videoFeatureParameters('multi-shot', { provider: 'opendesign', modelId: 'doubao-seedance-2-5-260628' }), { duration: 10 });
  assert.deepEqual(videoFeatureParameters('multi-shot', { provider: 'opendesign', modelId: 'doubao-seedance-2-5-flash-261115' }), { duration: 10 });
  assert.deepEqual(videoFeatureParameters('multi-shot', { provider: 'opendesign', modelId: 'wan-2.7' }), { duration: 10 });

  // Unknown or BYOK models must never receive undeclared duration parameters.
  assert.deepEqual(videoFeatureParameters('multi-shot', { provider: 'fal', modelId: 'fal-ai/wan/v2.2' }), {});
  assert.deepEqual(videoFeatureParameters('multi-shot', { provider: 'opendesign', modelId: 'unknown-future-model' }), {});
});

const capImageModel = (overrides: Partial<Model>): Model => ({
  id: 'opendesign:test-image',
  provider: 'opendesign',
  modelId: 'test-image',
  label: 'Test Image',
  modality: 'image',
  mode: 'text-to-image',
  source: 'live',
  ...overrides,
});

const capVideoModel = (overrides: Partial<Model>): Model => ({
  id: 'opendesign:test-video',
  provider: 'opendesign',
  modelId: 'test-video',
  label: 'Test Video',
  modality: 'video',
  mode: 'text-to-video',
  source: 'live',
  ...overrides,
});

const placeholderOpenDesignModel = (provider: 'opendesign' | 'account', modelId: string): Model => {
  const entry = openDesignModels.find(item => item.modelId === modelId)!;
  const placeholder: Model = {
    id: `${provider}:${entry.modelId}`,
    provider,
    modelId: entry.modelId,
    label: entry.label,
    modality: entry.modality,
    mode: entry.mode,
    source: 'builtin',
  };
  const cap = entry.modality === 'image' ? openDesignImageReferenceCap(entry.modelId) : undefined;
  if (cap) Object.assign(placeholder, { supportsImageReference: true, maxInputImages: cap });
  else if (entry.modality === 'video') Object.assign(placeholder, { maxInputImages: 1 });
  const options = generationOptions(placeholder);
  return options ? { ...placeholder, generationOptions: options } : placeholder;
};

test('existing OpenDesign image and video models keep exact feature eligibility across Cloud, account and placeholders', () => {
  const imageMatrix: [string, Record<ImageFeatureId, boolean>][] = [
    ['gpt-image-2.6-sunburst', { 'remove-background': true, relight: true, 'image-blend': true }],
    ['gpt-image-2.6-flare', { 'remove-background': true, relight: true, 'image-blend': true }],
    ['seedream-5.5', { 'remove-background': false, relight: true, 'image-blend': true }],
    ['seedream-5.0-flash', { 'remove-background': false, relight: true, 'image-blend': true }],
  ];
  const videoMatrix: [string, Record<VideoFeatureId, boolean>][] = [
    ['doubao-seedance-2-5-260628', { 'camera-control': true, 'multi-shot': true }],
    ['doubao-seedance-2-5-flash-261115', { 'camera-control': true, 'multi-shot': true }],
    ['wan-2.7', { 'camera-control': true, 'multi-shot': true }],
  ];

  for (const provider of ['opendesign', 'account'] as const) {
    for (const [modelId, expected] of imageMatrix) {
      const live = capImageModel({
        id: `${provider}:${modelId}`, provider, modelId,
        supportsImageReference: true, maxInputImages: openDesignImageReferenceCap(modelId) ?? 1,
      });
      const placeholder = placeholderOpenDesignModel(provider, modelId);
      for (const candidate of [live, placeholder]) {
        for (const [feature, ok] of Object.entries(expected) as [ImageFeatureId, boolean][]) {
          assert.equal(imageFeatureSupported(feature, candidate), ok, `${provider}:${modelId} (${candidate.source}) -> ${feature}`);
        }
      }
    }
    for (const [modelId, expected] of videoMatrix) {
      const live = capVideoModel({ id: `${provider}:${modelId}`, provider, modelId, maxInputImages: 1 });
      const placeholder = placeholderOpenDesignModel(provider, modelId);
      for (const candidate of [live, placeholder]) {
        for (const [feature, ok] of Object.entries(expected) as [VideoFeatureId, boolean][]) {
          assert.equal(videoFeatureSupported(feature, candidate), ok, `${provider}:${modelId} (${candidate.source}) -> ${feature}`);
        }
      }
    }
  }
});

test('modelCapabilities derives image edit, reference limits and transparent background without model ID allowlists', () => {
  const futureTransparent = capImageModel({
    id: 'opendesign:future-studio-image-v3',
    modelId: 'future-studio-image-v3',
    supportsImageReference: true,
    maxInputImages: 8,
    nativeOptions: { background: ['opaque', 'transparent'] },
  });
  const futureNoEdit = capImageModel({
    id: 'opendesign:future-txt2img-only',
    modelId: 'future-txt2img-only',
    supportsImageReference: false,
    maxInputImages: 0,
  });
  // An image-to-image endpoint with zero reference limit cannot satisfy reference-backed image features.
  const zeroRefI2i = capImageModel({
    id: 'opendesign:broken-i2i',
    modelId: 'broken-i2i',
    mode: 'image-to-image',
    supportsImageReference: false,
    maxInputImages: 0,
    nativeOptions: { background: ['transparent'] },
  });
  const codex = capImageModel({ id: 'codex:image-generation', provider: 'codex', modelId: 'image-generation', source: 'builtin', supportsImageReference: true, maxInputImages: 1 });
  const falFlux = capImageModel({ id: 'fal:fal-ai/flux/schnell', provider: 'fal', modelId: 'fal-ai/flux/schnell', source: 'builtin' });

  assert.deepEqual(modelCapabilities(futureTransparent).image, { edit: true, maxReferences: 8, transparentBackground: true });
  assert.deepEqual(modelCapabilities(futureNoEdit).image, { edit: false, maxReferences: 0, transparentBackground: false });
  assert.deepEqual(modelCapabilities(zeroRefI2i).image, { edit: false, maxReferences: 0, transparentBackground: true });
  assert.deepEqual(modelCapabilities(codex).image, { edit: true, maxReferences: 1, transparentBackground: true });
  assert.deepEqual(modelCapabilities(falFlux).image, { edit: false, maxReferences: 0, transparentBackground: false });

  assert.equal(imageFeatureSupported('remove-background', futureTransparent), true);
  assert.equal(imageFeatureSupported('relight', futureTransparent), true);
  assert.equal(imageFeatureSupported('image-blend', futureTransparent), true);
  assert.equal(imageFeatureSupported('relight', futureNoEdit), false);
  assert.equal(imageFeatureSupported('image-blend', futureNoEdit), false);
  assert.equal(imageFeatureSupported('remove-background', zeroRefI2i), false);
  assert.equal(imageFeatureCapable('image-blend', codex), false);

  // Pure capability checks remain provider-agnostic, while Studio feature checks scope to OpenDesign.
  assert.equal(imageFeatureCapable('remove-background', codex), true);
  assert.equal(imageFeatureSupported('remove-background', codex), false);
  assert.equal(imageFeatureCapable('relight', falFlux), false);
});

test('videoFeatureParameters strictly honors published duration schemas and keeps BYOK consistent', () => {
  // Seedance publishing durations that omit 10s must NOT fall back to the static 4–30s table.
  const narrowSeedance = capVideoModel({
    modelId: 'doubao-seedance-2-5-260628',
    maxInputImages: 1,
    nativeOptions: { durations: [5, 4, 6, 8, 12] },
  });
  const narrowWan = capVideoModel({
    modelId: 'wan-2.7',
    maxInputImages: 1,
    nativeOptions: { durations: [5, 2, 15] },
  });
  const futureVideo = capVideoModel({
    id: 'opendesign:future-video-3',
    modelId: 'future-video-3',
    nativeOptions: { durations: [4, 5, 10, 20] },
  });
  const imageOnlyVideo = capVideoModel({
    id: 'opendesign:future-i2v-only',
    modelId: 'future-i2v-only',
    mode: 'image-to-video',
    maxInputImages: 1,
  });
  const atlasSeedance = capVideoModel({
    id: 'atlascloud:bytedance/seedance-2.0/text-to-video',
    provider: 'atlascloud',
    modelId: 'bytedance/seedance-2.0/text-to-video',
    source: 'builtin',
  });

  assert.deepEqual(videoFeatureParameters('multi-shot', narrowSeedance), {});
  assert.deepEqual(videoFeatureParameters('multi-shot', narrowWan), {});
  assert.deepEqual(videoFeatureParameters('multi-shot', futureVideo), { duration: 10 });
  assert.equal(videoFeatureSupported('camera-control', futureVideo), true);
  assert.equal(videoFeatureSupported('multi-shot', imageOnlyVideo), false);

  // BYOK video models never receive OpenDesign seeded parameters regardless of full Model vs Pick shape,
  // while remaining capability-eligible for provider-agnostic consumers such as Workflows.
  assert.deepEqual(videoFeatureParameters('multi-shot', atlasSeedance), {});
  assert.deepEqual(videoFeatureParameters('multi-shot', { provider: 'atlascloud', modelId: 'bytedance/seedance-2.0/text-to-video' }), {});
  assert.equal(videoFeatureCapable('multi-shot', atlasSeedance), true);
  assert.equal(videoFeatureCapable('camera-control', atlasSeedance), true);
  assert.equal(videoFeatureSupported('multi-shot', atlasSeedance), false);
});

test('modelReferenceLimit falls back to measured caps for OpenDesign Cloud models omitting max_input_images', () => {
  const freshSunburst = capImageModel({
    id: 'opendesign:gpt-image-2.6-sunburst',
    modelId: 'gpt-image-2.6-sunburst',
    supportsImageReference: true,
    nativeOptions: { edits: true },
  });
  const staleCachedSunburst = capImageModel({
    id: 'opendesign:gpt-image-2.6-sunburst',
    modelId: 'gpt-image-2.6-sunburst',
    supportsImageReference: true,
    maxInputImages: 1,
    nativeOptions: { edits: true },
  });
  const explicitSingleSunburst = capImageModel({
    id: 'opendesign:gpt-image-2.6-sunburst',
    modelId: 'gpt-image-2.6-sunburst',
    supportsImageReference: true,
    maxInputImages: 1,
    nativeOptions: { edits: true, max_input_images: 1 },
  });
  const freshFlash = capImageModel({
    id: 'opendesign:seedream-5.0-flash',
    modelId: 'seedream-5.0-flash',
    supportsImageReference: true,
    nativeOptions: { edits: true },
  });
  const seedream55 = capImageModel({
    id: 'opendesign:seedream-5.5',
    modelId: 'seedream-5.5',
    supportsImageReference: true,
    maxInputImages: 10,
    nativeOptions: { edits: true, max_input_images: 10 },
  });
  const seedream55Single = capImageModel({
    id: 'opendesign:seedream-5.5',
    modelId: 'seedream-5.5',
    supportsImageReference: true,
    maxInputImages: 1,
    nativeOptions: { edits: true, max_input_images: 1 },
  });
  const unknownCloud = capImageModel({
    id: 'opendesign:future-single-ref',
    modelId: 'future-single-ref',
    supportsImageReference: true,
    nativeOptions: { edits: true },
  });

  assert.equal(modelCapabilities(freshSunburst).image.maxReferences, 16);
  assert.equal(modelCapabilities(staleCachedSunburst).image.maxReferences, 16);
  assert.equal(modelCapabilities(explicitSingleSunburst).image.maxReferences, 1);
  assert.equal(modelCapabilities(freshFlash).image.maxReferences, 10);
  assert.equal(modelCapabilities(seedream55).image.maxReferences, 10);
  assert.equal(modelCapabilities(seedream55Single).image.maxReferences, 1);
  assert.equal(modelCapabilities(unknownCloud).image.maxReferences, 1);
});

test('cloudModels populates measured maxInputImages when OpenDesign Cloud omits max_input_images', async () => {
  const { cloudModels } = await import('../gateway/opendesign.ts');
  const models = await cloudModels('https://cloud.example', 'test-key', (async () => Response.json({
    models: [
      { model: 'gpt-image-2.6-sunburst', kind: 'image', capabilities: { edits: true } },
      { model: 'seedream-5.0-flash', kind: 'image', capabilities: { edits: true } },
      { model: 'seedream-5.5', kind: 'image', capabilities: { edits: true } },
      { model: 'future-unknown-image', kind: 'image', capabilities: { edits: true } },
    ],
  })) as never);
  const byId = new Map(models.map(model => [model.modelId, model.maxInputImages]));
  assert.equal(byId.get('gpt-image-2.6-sunburst'), 16);
  assert.equal(byId.get('seedream-5.0-flash'), 10);
  assert.equal(byId.get('seedream-5.5'), 10);
  assert.equal(byId.get('future-unknown-image'), 1);
});

test('SSOT metadata attaches standardKey and tier to generationOptions and gateway enriches registry-backed models', () => fixture(async store => {
  const codexImage: Model = {
    id: 'codex:image-generation',
    provider: 'codex',
    modelId: 'image-generation',
    label: 'Codex Image',
    modality: 'image',
    mode: 'text-to-image',
    source: 'builtin',
  };
  const codexOpts = generationOptions(codexImage)!;
  assert.equal(codexOpts.fields[0].standardKey, 'aspectRatio');
  assert.equal(codexOpts.fields[0].tier, 'primary');
  assert.equal(codexOpts.fields[1].standardKey, 'background');
  assert.equal(codexOpts.fields[1].tier, 'primary');

  const nano = builtinModels.find(m => m.id === 'atlascloud:google/nano-banana-2/text-to-image')!;
  const nanoOpts = generationOptions(nano)!;
  assert.equal(nanoOpts.fields.find(f => f.key === 'aspect_ratio')?.tier, 'primary');
  assert.equal(nanoOpts.fields.find(f => f.key === 'resolution')?.tier, 'primary');
  assert.equal(nanoOpts.fields.find(f => f.key === 'output_format')?.tier, 'advanced');
  assert.equal(nanoOpts.fields.find(f => f.key === 'seed')?.standardKey, 'seed');
  assert.equal(nanoOpts.fields.find(f => f.key === 'seed')?.tier, 'advanced');

  const gateway = gatewayFor(store);
  try {
    await mkdir(gateway.root, { recursive: true });
    const cachedModel: Model = {
      id: 'fal:alibaba/wan-3.0-prime/image-to-video',
      provider: 'fal',
      modelId: 'alibaba/wan-3.0-prime/image-to-video',
      label: 'Wan 3.0 Prime',
      modality: 'video',
      mode: 'image-to-video',
      source: 'live',
    };
    await writeFile(path.join(gateway.root, 'catalog.json'), JSON.stringify([cachedModel]));
    const models = await gateway.models();
    const enriched = models.find(m => m.id === cachedModel.id);
    assert.ok(enriched?.generationOptions, 'Expected ModelGateway to enrich live fal model from @openmotion/multimodal-models');
    assert.equal(enriched!.generationOptions!.fields.find(f => f.key === 'resolution')?.tier, 'primary');
    assert.equal(enriched!.generationOptions!.fields.find(f => f.key === 'duration')?.standardKey, 'duration');
    assert.equal(enriched!.generationOptions!.fields.find(f => f.key === 'seed')?.tier, 'advanced');
  } finally {
    gateway.close();
  }
}));

test('OpenDesign image models fail fast locally on unsupported geometry/output parameters before queueing', () => fixture(async store => {
  const sunburst: Model = {
    id: 'opendesign:gpt-image-2.6-sunburst', provider: 'opendesign', modelId: 'gpt-image-2.6-sunburst',
    label: 'GPT Image 2.6 Sunburst', modality: 'image', mode: 'text-to-image', source: 'live',
  };
  const flare: Model = { ...sunburst, id: 'account:gpt-image-2.6-flare', provider: 'account', modelId: 'gpt-image-2.6-flare' };
  const seedream: Model = {
    id: 'opendesign:seedream-5.0-flash', provider: 'opendesign', modelId: 'seedream-5.0-flash',
    label: 'Seedream 5.0 Flash', modality: 'image', mode: 'text-to-image', source: 'live',
  };
  const profiled: Model = {
    id: 'opendesign:nano-banana-2', provider: 'opendesign', modelId: 'nano-banana-2',
    label: 'Nano Banana 2', modality: 'image', mode: 'text-to-image', source: 'live',
    nativeOptions: { profiles: { generations: { profiles: [{ aspect_ratio: '1:1', resolution: '1K' }], default: { aspect_ratio: '1:1', resolution: '1K' } } } },
  };
  assert.throws(() => resolveGenerationParameters(sunburst, { quality: 'medium', background: 'transparent', output: { aspect_ratio: '1:1', resolution: '1k' } }), /does not support output/i);
  assert.throws(() => validateGenerationOptions(sunburst, { output: { aspect_ratio: '1:1', resolution: '1K' } }), /does not support output/i);
  assert.throws(() => resolveGenerationParameters(flare, { size: '1K' }), /does not support size/i);
  assert.throws(() => resolveGenerationParameters(sunburst, { aspect_ratio: '1:1', resolution: '1K' }), /does not support aspect_ratio, resolution/i);
  assert.doesNotThrow(() => resolveGenerationParameters(sunburst, { quality: 'medium', background: 'transparent' }));
  assert.throws(() => resolveGenerationParameters(seedream, { output: { aspect_ratio: '1:1', resolution: '1K' } }), /does not support output/i);
  assert.throws(() => resolveGenerationParameters(seedream, { background: 'transparent' }), /does not support background/i);
  assert.doesNotThrow(() => resolveGenerationParameters(seedream, { size: '1K' }));
  assert.throws(() => resolveGenerationParameters(profiled, { output: { aspect_ratio: '1:1', resolution: '1k' } }), /Output profile 1:1 \/ 1k is not available/);
  assert.throws(() => resolveGenerationParameters(profiled, { output: '1:1' }), /parameters\.output must be an object/);
  assert.doesNotThrow(() => resolveGenerationParameters(profiled, { output: { aspect_ratio: '1:1', resolution: '1K' } }));

  let posts = 0;
  const gateway = gatewayFor(store);
  gateway.options.fetcher = (async () => { posts++; return Response.json({ models: [{ model: 'gpt-image-2.6-sunburst', kind: 'image', capabilities: { edits: true } }] }); }) as typeof fetch;
  try {
    await gateway.configureProvider('opendesign', { apiKey: 'test-key', baseUrl: 'https://cloud.example' });
    posts = 0;
    await assert.rejects(
      gateway.submit({ modality: 'image', model: 'opendesign:gpt-image-2.6-sunburst', prompt: 'Hero', parameters: { quality: 'medium', output: { aspect_ratio: '1:1', resolution: '1k' } }, library: {} }),
      /does not support output/i,
    );
    assert.equal(posts, 0);
    assert.equal((await gateway.listJobs()).length, 0);
  } finally { await gateway.close(); }
}));

test('OpenDesign Cloud API doc alignment: BytePlus 10 voices, music duration->music_length_ms, wan-2.7 audio guard, and dynamic 5552/5519 capabilities', async () => {
  const tts: Model = { id: 'opendesign:byteplus-tts-2', provider: 'opendesign', modelId: 'byteplus-tts-2', label: 'BytePlus TTS', modality: 'audio', mode: 'text-to-speech', source: 'live' };
  const ttsVoices = generationOptions(tts)!.fields[0].choices!.map(c => c.value);
  assert.equal(ttsVoices.length, 10);
  assert.equal(ttsVoices[0], 'zh_female_vv_uranus_bigtts');
  assert.ok(ttsVoices.includes('zh_male_m191_uranus_bigtts'));
  assert.ok(ttsVoices.includes('en_male_tim_uranus_bigtts'));

  // wan-2.7 permanently generates native audio; disallow explicit generate_audio=false locally.
  const wan: Model = {
    id: 'opendesign:wan-2.7', provider: 'opendesign', modelId: 'wan-2.7', label: 'Wan 2.7', modality: 'video', mode: 'text-to-video', source: 'live',
    nativeOptions: { durations: { values: [5, 10], default: 5 }, resolutions: { values: ['720p', '1080p'], default: '720p' } },
  };
  assert.throws(() => validateGenerationOptions(wan, { duration: 5, generate_audio: false }), /does not support generate_audio=false/);
  assert.doesNotThrow(() => validateGenerationOptions(wan, { duration: 5 }));

  // OPEND-5519 readiness: allow duration=-1 when backend advertises supports_auto_duration.
  const seedanceAuto: Model = {
    id: 'opendesign:doubao-seedance-2-5-260628', provider: 'opendesign', modelId: 'doubao-seedance-2-5-260628', label: 'Seedance 2.5', modality: 'video', mode: 'text-to-video', source: 'live',
    nativeOptions: { supports_auto_duration: true, durations: { values: [4, 5, 10], default: 5 } },
  };
  assert.doesNotThrow(() => validateGenerationOptions(seedanceAuto, { duration: -1 }));

  // OPEND-5552 readiness: once live catalogue publishes multi-ratio profiles for gpt-image-2.6-* / seedream-5.5, honor them instead of hardcoded rejection.
  const flareMultiRatio: Model = {
    id: 'opendesign:gpt-image-2.6-flare', provider: 'opendesign', modelId: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare', modality: 'image', mode: 'text-to-image', source: 'live',
    nativeOptions: {
      quality: { values: ['low', 'medium', 'high'], default: 'medium' },
      profiles: {
        generations: {
          profiles: [{ aspect_ratio: '1:1', resolution: '1K' }, { aspect_ratio: '16:9', resolution: '2K' }],
          default: { aspect_ratio: '16:9', resolution: '2K' },
        },
      },
    },
  };
  const flareFields = generationOptions(flareMultiRatio)!.fields.map(f => f.key);
  assert.deepEqual(flareFields, ['aspect_ratio', 'resolution', 'quality', 'background']);
  assert.doesNotThrow(() => validateGenerationOptions(flareMultiRatio, { aspect_ratio: '16:9', resolution: '2K', quality: 'high' }));

  // OpenDesign Cloud music converts duration (seconds) to music_length_ms and rejects empty prompt locally.
  const music: Model = { id: 'opendesign:elevenlabs-music-v2', provider: 'opendesign', modelId: 'elevenlabs-music-v2', label: 'Eleven Music v2', modality: 'audio', mode: 'text-to-audio', source: 'live' };
  assert.doesNotThrow(() => validateGenerationOptions(music, { duration: 15 }));
  assert.throws(() => validateGenerationOptions(music, { duration: -1 }), /duration/);
  assert.doesNotThrow(() => validateGenerationOptions(music, { music_length_ms: 4000 }));
  assert.throws(() => validateGenerationOptions(music, { music_length_ms: 2000 }), /music_length_ms/);
  const musicBodies: Record<string, unknown>[] = [];
  const runMusic = (prompt: string, parameters: Record<string, unknown>) => providerAdapters.opendesign.generate(
    { id: fixtureJobId, model: music, modality: 'audio', prompt, parameters } as GenerationJob,
    {
      key: 'fixture-only', baseUrl: 'https://cloud.example', signal: new AbortController().signal, progress: async () => {}, pollMs: 0,
      fetcher: async (_url, init) => {
        if (init?.method === 'POST') {
          musicBodies.push(JSON.parse(String(init.body)));
          return Response.json({ task_id: 'mat_1' });
        }
        return Response.json({ status: 'succeeded', assets: [{ url: 'https://cdn.example/out.mp3' }] });
      },
    },
  );
  await assert.rejects(runMusic('   ', { duration: 15 }), /non-empty prompt/i);
  assert.equal(musicBodies.length, 0);
  await runMusic('Upbeat synth loop', { duration: 15 });
  assert.deepEqual(musicBodies[0], { model: 'elevenlabs-music-v2', parameters: { music_length_ms: 15000, prompt: 'Upbeat synth loop' } });
});

test('Magi-2 video compatibility: capabilities, always-on audio, first-frame fixed ratio, account CLI --generate-audio, and 429 concurrency code', () => fixture(async store => {
  const { defaultVideoAudioEnabled, videoAudioAlwaysOn } = await import('../shared/generation-options.ts');
  const { AccountRequestError } = await import('../gateway/account.ts');
  const { apiJson } = await import('../gateway/network.ts');
  const magiDurations = [5, 4, ...Array.from({ length: 25 }, (_, i) => i + 6)];
  for (const provider of ['opendesign', 'account'] as const) {
    const magi: Model = {
      id: `${provider}:magi-2`,
      provider,
      modelId: 'magi-2',
      label: 'magi-2',
      modality: 'video',
      mode: 'text-to-video',
      source: 'live',
      maxInputImages: 1,
      nativeOptions: {
        durations: magiDurations,
        ratios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
        resolutions: ['1080p'],
        max_input_images: 5,
      },
    };
    const schema = generationOptions(magi)!;
    assert.deepEqual(schema.fields.map(f => f.key), ['ratio', 'resolution', 'duration']);
    assert.equal(schema.fields.find(f => f.key === 'ratio')!.default, '16:9');
    assert.deepEqual(schema.fields.find(f => f.key === 'resolution')!.choices!.map(c => c.value), ['1080p']);
    const duration = schema.fields.find(f => f.key === 'duration')!;
    assert.deepEqual([duration.kind, duration.min, duration.max, duration.default], ['number', 4, 30, 5]);
    assert.equal(videoAudioAlwaysOn(magi), true);
    assert.equal(defaultVideoAudioEnabled(magi), true);
    // Magi-2 accepts explicit fixed ratios alongside input images.
    assert.equal(usesInputImageRatio(magi, true), false);
    assert.deepEqual(resolveGenerationParameters(magi, { ratio: '16:9', duration: 5, resolution: '1080p' }, true), { ratio: '16:9', duration: 5, resolution: '1080p' });
    assert.throws(() => validateGenerationOptions(magi, { duration: 5, generate_audio: false }), /does not support generate_audio=false/);
    assert.throws(() => validateGenerationOptions(magi, { resolution: '720p' }), /Invalid Resolution/);
    assert.doesNotThrow(() => validateGenerationOptions(magi, { duration: 30, resolution: '1080p', ratio: '21:9' }));
  }

  // Future AMR video models that publish single-value always-on audio work automatically without hardcoding.
  const futureAlwaysOn: Model = {
    id: 'opendesign:future-always-audio-video',
    provider: 'opendesign',
    modelId: 'future-always-audio-video',
    label: 'Future Video',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    nativeOptions: { audio: { values: ['on'], default: 'on' }, durations: [5, 10] },
  };
  assert.equal(videoAudioAlwaysOn(futureAlwaysOn), true);
  assert.equal(defaultVideoAudioEnabled(futureAlwaysOn), true);
  assert.throws(() => validateGenerationOptions(futureAlwaysOn, { duration: 5, generate_audio: false }), /does not support generate_audio=false/);

  // Account magi-2 submits directly via HTTP /videos/tasks (bypassing the account CLI) and never injects generate_audio=false.
  const submits: Record<string, unknown>[] = [];
  const account = new OpenDesignAccount(store.directory, {
    pollMs: 0,
    fetcher: (async (input: any, init: any = {}) => {
      const url = String(input), method = (init.method ?? 'GET').toUpperCase();
      const apiPath = url.replace('https://amr-api.open-design.ai/api/v1/media', '');
      if (method === 'POST' && apiPath === '/videos/tasks') {
        submits.push(JSON.parse(String(init.body)));
        return Response.json({ task_id: 'vt_magi_1', status: 'queued' }, { status: 202 });
      }
      if (method === 'GET' && apiPath === '/videos/tasks/vt_magi_1') {
        return Response.json({ task_id: 'vt_magi_1', status: 'succeeded', model: 'magi-2' });
      }
      if (method === 'GET' && apiPath === '/videos/tasks/vt_magi_1/content') {
        return new Response(Buffer.from('mp4'), { status: 200 });
      }
      throw new Error(`unexpected HTTP call: ${method} ${url}`);
    }) as typeof fetch,
    run: async () => { throw new Error('unexpected connector call'); },
  });
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({ profiles: { prod: { apiUrl: 'https://amr-api.open-design.ai', user: { id: 'test' }, controlKey: 'test-control', controlKeyId: 'test-id', runtimeKey: 'test-runtime' } } }));
  account.identity = async () => 'fixture-session';
  account.summary = async () => ({ state: 'signed-in' } as AccountSummary);
  try {
    const magiAccount: Model = {
      id: 'account:magi-2', provider: 'account', modelId: 'magi-2', label: 'Magi-2',
      modality: 'video', mode: 'text-to-video', source: 'live', maxInputImages: 1,
    };
    await account.generate(
      { id: fixtureJobId, model: magiAccount, modality: 'video', prompt: 'Ocean sunset', providerOrigin: 'fixture-session', parameters: { duration: 5, resolution: '1080p', ratio: '16:9' } } as GenerationJob,
      store.directory, new AbortController().signal, async () => {},
    );
    assert.deepEqual(submits, [{ duration: 5, resolution: '1080p', ratio: '16:9', model: 'magi-2', prompt: 'Ocean sunset' }]);
  } finally { account.close(); }

  // 429 video_concurrency_limit_exceeded maps cleanly in AccountRequestError (explicit code, media 429, control-plane 429) and apiJson.
  const accountErr = new AccountRequestError('API request failed with status 429: video_concurrency_limit_exceeded');
  assert.equal(accountErr.status, 429);
  assert.equal(accountErr.code, 'video_concurrency_limit_exceeded');
  assert.match(accountErr.message, /rate or concurrency limit reached/i);
  const mediaErr = new AccountRequestError('video request rejected (video_concurrency_limit_exceeded, HTTP 429)');
  assert.equal(mediaErr.status, 429);
  assert.equal(mediaErr.code, 'video_concurrency_limit_exceeded');
  assert.match(mediaErr.message, /rate or concurrency limit reached/i);
  const mediaBare429 = new AccountRequestError('API request failed with status 429', { media: true });
  assert.equal(mediaBare429.status, 429);
  assert.match(mediaBare429.message, /rate or concurrency limit reached/i);
  const mediaStderr429 = new AccountRequestError('video request rejected (, HTTP 429)');
  assert.equal(mediaStderr429.status, 429);
  assert.match(mediaStderr429.message, /rate or concurrency limit reached/i);
  const controlPlane429 = new AccountRequestError('API request failed with status 429');
  assert.equal(controlPlane429.status, 429);
  assert.doesNotMatch(controlPlane429.message, /rate or concurrency limit reached/i);
  assert.match(controlPlane429.message, /could not complete this request/i);

  await assert.rejects(
    apiJson(
      (async () => Response.json({ error: 'video_concurrency_limit_exceeded' }, { status: 429 })) as typeof fetch,
      'https://cloud.example/api/v1/media/videos/tasks',
      { method: 'POST' },
    ),
    (err: any) => err.status === 429 && err.upstreamCode === 'video_concurrency_limit_exceeded',
  );
}));

test('OPEND-5839 forward-compat audio JSON Schema shapes and Magi-2 live-first video feature bounds', async () => {
  const { defaultVideoAudioEnabled, videoAudioAlwaysOn } = await import('../shared/generation-options.ts');
  const { videoFeatureParameters } = await import('../shared/video-features.ts');
  const { capabilitySupportsModel, findCapability } = await import('../shared/capability-registry.ts');

  // JSON Schema const: true and single-value enum: [true] mark unknown video models as always-on audio without hardcoding.
  for (const audio of [{ const: true }, { enum: [true], default: true }]) {
    const model: Model = {
      id: 'opendesign:future-schema-video',
      provider: 'opendesign',
      modelId: 'future-schema-video',
      label: 'Future Schema Video',
      modality: 'video',
      mode: 'text-to-video',
      source: 'live',
      nativeOptions: { audio, durations: [4, 5] },
    };
    assert.equal(videoAudioAlwaysOn(model), true);
    assert.equal(defaultVideoAudioEnabled(model), true);
    assert.equal(generationOptions(model)?.fields.some(f => f.key === 'generate_audio'), false);
    assert.throws(() => validateGenerationOptions(model, { duration: 4, generate_audio: false }), /does not support generate_audio=false/);
  }

  // JSON Schema enum: [true, false] exposes a toggle honoring its published default.
  const toggleModel: Model = {
    id: 'opendesign:future-toggle-video',
    provider: 'opendesign',
    modelId: 'future-toggle-video',
    label: 'Future Toggle Video',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    nativeOptions: { audio: { enum: [true, false], default: false }, durations: [5, 10] },
  };
  assert.equal(videoAudioAlwaysOn(toggleModel), false);
  assert.equal(defaultVideoAudioEnabled(toggleModel), false);
  const toggleField = generationOptions(toggleModel)?.fields.find(f => f.key === 'generate_audio');
  assert.equal(toggleField?.kind, 'boolean');
  assert.equal(toggleField?.default, false);

  // Live published audio schema overrides hardcoded alwaysOnVideoAudioModels (e.g. wan-2.7 gaining a toggle).
  const wanWithLiveToggle: Model = {
    id: 'opendesign:wan-2.7',
    provider: 'opendesign',
    modelId: 'wan-2.7',
    label: 'Wan 2.7',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    nativeOptions: { audio: { enum: [true, false], default: false }, durations: [5, 10] },
  };
  assert.equal(videoAudioAlwaysOn(wanWithLiveToggle), false);
  assert.equal(defaultVideoAudioEnabled(wanWithLiveToggle), false);
  const wanToggleField = generationOptions(wanWithLiveToggle)?.fields.find(f => f.key === 'generate_audio');
  assert.equal(wanToggleField?.kind, 'boolean');
  assert.equal(wanToggleField?.default, false);
  assert.doesNotThrow(() => validateGenerationOptions(wanWithLiveToggle, { duration: 5, generate_audio: false }));

  // Magi-2 live 4-5s capabilities and offline fallback do not inject unsupported multi-shot duration=10; live 4-30s wins when published.
  const magiLiveShort: Model = {
    id: 'opendesign:magi-2', provider: 'opendesign', modelId: 'magi-2', label: 'Magi-2',
    modality: 'video', mode: 'text-to-video', source: 'live',
    nativeOptions: { durations: { values: [4, 5], default: 4 }, resolutions: ['1080p'], ratios: ['16:9'] },
  };
  assert.deepEqual(videoFeatureParameters('multi-shot', magiLiveShort), {});
  const magiOffline: Model = {
    id: 'opendesign:magi-2', provider: 'opendesign', modelId: 'magi-2', label: 'Magi-2',
    modality: 'video', mode: 'text-to-video', source: 'builtin',
  };
  assert.deepEqual(videoFeatureParameters('multi-shot', magiOffline), {});
  const magiLiveLong: Model = {
    id: 'opendesign:magi-2', provider: 'opendesign', modelId: 'magi-2', label: 'Magi-2',
    modality: 'video', mode: 'text-to-video', source: 'live',
    nativeOptions: { durations: { values: [4, 5, 6, 7, 8, 9, 10], default: 5 }, resolutions: ['1080p'], ratios: ['16:9'] },
  };
  assert.deepEqual(videoFeatureParameters('multi-shot', magiLiveLong), { duration: 10 });

  // Video prompt-preset capabilities dynamically match live magi-2 via modelRequires without hardcoded model lists.
  for (const id of ['camera-control', 'multi-shot', 'native-audio'] as const) {
    const cap = findCapability(id)!;
    assert.ok(cap.executor.kind === 'prompt-preset' && cap.executor.modelRequires === 'video-text-to-video', `${id} should use video-text-to-video requirement`);
    assert.equal(capabilitySupportsModel(cap, magiLiveShort), true);
  }
});

test('OpenDesign image models validate legacy size against published sizes/legacyAliases and prune stale defaults', () => {
  const gptImage2: Model = {
    id: 'account:gpt-image-2',
    provider: 'account',
    modelId: 'gpt-image-2',
    label: 'GPT Image 2',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
    nativeOptions: {
      sizes: { values: ['1K', '2K'], default: '1K' },
      profiles: {
        generations: {
          profiles: [
            { aspect_ratio: '1:1', resolution: '1K' },
            { aspect_ratio: '1:1', resolution: '2K' },
            { aspect_ratio: '16:9', resolution: '2K' },
          ],
          default: { aspect_ratio: '16:9', resolution: '2K' },
          legacyAliases: {
            '1K': { aspect_ratio: '1:1', resolution: '1K' },
            '2K': { aspect_ratio: '1:1', resolution: '2K' },
          },
        },
      },
    },
  };
  assert.doesNotThrow(() => {
    const resolved = resolveGenerationParameters(gptImage2, { size: '1K' });
    validateGenerationOptions(gptImage2, resolved);
  });
  assert.throws(() => resolveGenerationParameters(gptImage2, { size: '1024x1024' }), /Size 1024x1024 is not supported.*1K, 2K/);
  assert.throws(() => resolveGenerationParameters(gptImage2, { size: '1k' }), /Size 1k is not supported.*1K, 2K/);
  assert.throws(() => validateGenerationOptions(gptImage2, { size: '4K' }), /Size 4K is not supported/);
  assert.throws(() => validateGenerationOptions(gptImage2, { size: '' }), /non-empty string/);
  // Stale saved defaults on the model are silently pruned when the caller did not pass size.
  assert.deepEqual(resolveGenerationParameters({ ...gptImage2, defaults: { size: '1024x1024' } }, {}), {});

  const seedream5Pro: Model = {
    id: 'account:seedream-5.0-pro',
    provider: 'account',
    modelId: 'seedream-5.0-pro',
    label: 'Seedream 5.0 Pro',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
    nativeOptions: {
      sizes: { values: ['1K', '2K'], default: '1K' },
      profiles: {
        generations: {
          profiles: [
            { aspect_ratio: '1:1', resolution: '2K' },
            { aspect_ratio: '16:9', resolution: '2K' },
          ],
          default: { aspect_ratio: '1:1', resolution: '2K' },
        },
      },
    },
  };
  assert.throws(() => resolveGenerationParameters(seedream5Pro, { size: '1K' }), /requires aspect_ratio and resolution instead of legacy size/);
  assert.deepEqual(resolveGenerationParameters({ ...seedream5Pro, defaults: { size: '1K' } }, {}), {});

  // Exact operation profile check: when `edits` omits a profile envelope (only `generations` exists), edit mode still allows valid `sizes`.
  assert.doesNotThrow(() => resolveGenerationParameters(seedream5Pro, { size: '1K' }, true));

  // Single-ratio profile with published `sizes` and no `legacyAliases` still rejects `size`, matching AMR.
  const singleRatioNoAlias: Model = {
    id: 'account:single-ratio-profiled',
    provider: 'account',
    modelId: 'single-ratio-profiled',
    label: 'Single Ratio Profiled',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
    nativeOptions: {
      sizes: { values: ['1K', '2K'], default: '1K' },
      profiles: {
        generations: {
          profiles: [{ aspect_ratio: '1:1', resolution: '1K' }],
          default: { aspect_ratio: '1:1', resolution: '1K' },
        },
      },
    },
  };
  assert.throws(() => resolveGenerationParameters(singleRatioNoAlias, { size: '1K' }), /requires aspect_ratio and resolution instead of legacy size/);
  // Even when published `sizes` is omitted, an operation profile envelope without `legacyAliases` still rejects `size` (matching AMR).
  const profileOnlyNoSizes: Model = {
    ...singleRatioNoAlias,
    nativeOptions: {
      profiles: {
        generations: {
          profiles: [{ aspect_ratio: '1:1', resolution: '1K' }, { aspect_ratio: '16:9', resolution: '2K' }],
          default: { aspect_ratio: '1:1', resolution: '1K' },
        },
      },
    },
  };
  assert.throws(() => resolveGenerationParameters(profileOnlyNoSizes, { size: '1024x1024' }), /requires aspect_ratio and resolution instead of legacy size/);
  assert.throws(() => resolveGenerationParameters({ id: 'opendesign:seedream-5.5', provider: 'opendesign', modelId: 'seedream-5.5', label: 'Seedream 5.5', modality: 'image', mode: 'text-to-image', source: 'live' }, { size: 'bad' }), /Size bad is not supported/);
});

test('OpenDesign video models prune stale saved defaults and reject malformed duration/ratio/resolution locally', () => {
  const magi: Model = {
    id: 'opendesign:magi-2',
    provider: 'opendesign',
    modelId: 'magi-2',
    label: 'Magi-2',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    defaults: { resolution: '720p', duration: 10, ratio: '3:2' },
    nativeOptions: {
      resolutions: { values: ['1080p'], default: '1080p' },
      durations: { values: [4, 5], default: 4 },
      ratios: { values: ['16:9', '9:16'], default: '16:9' },
    },
  };
  assert.deepEqual(resolveGenerationParameters(magi, {}), {});
  assert.throws(() => validateGenerationOptions(magi, resolveGenerationParameters(magi, { resolution: '720p' })), /Invalid Resolution/);

  const bareVideo: Model = {
    id: 'opendesign:custom-video',
    provider: 'opendesign',
    modelId: 'custom-video',
    label: 'Custom Video',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
  };
  // Malformed saved defaults are pruned even when nativeOptions omits enums.
  assert.deepEqual(resolveGenerationParameters({ ...bareVideo, defaults: { duration: 4.5, ratio: '  ', resolution: '' } }, {}), {});
  assert.throws(() => assertOpenDesignMediaRequestParameters(bareVideo, { duration: 0 }, 'Ocean'), /duration must be a positive integer/);
  assert.throws(() => assertOpenDesignMediaRequestParameters(bareVideo, { duration: 4.5 }, 'Ocean'), /duration must be a positive integer/);
  assert.throws(() => assertOpenDesignMediaRequestParameters(bareVideo, { duration: -1 }, 'Ocean'), /duration must be a positive integer/);
  assert.throws(() => assertOpenDesignMediaRequestParameters(bareVideo, { ratio: '   ' }, 'Ocean'), /ratio must be a non-empty string/);
  assert.throws(() => assertOpenDesignMediaRequestParameters(bareVideo, { resolution: '' }, 'Ocean'), /resolution must be a non-empty string/);
  assert.doesNotThrow(() => assertOpenDesignMediaRequestParameters(bareVideo, { duration: 5, ratio: '16:9', resolution: '1080p' }, 'Ocean'));
});

test('fixed-shape OpenDesign image models report non-contradictory unsupported errors before profile/pair checks', () => {
  const flare: Model = {
    id: 'account:gpt-image-2.6-flare', provider: 'account', modelId: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare',
    modality: 'image', mode: 'text-to-image', source: 'live',
    nativeOptions: { edits: true, max_input_images: 16, sizes: { values: [], default: null }, quality: { values: ['high', 'low', 'medium'], default: 'low' } },
  };
  const flash: Model = {
    id: 'account:seedream-5.0-flash', provider: 'account', modelId: 'seedream-5.0-flash', label: 'Seedream 5.0 Flash',
    modality: 'image', mode: 'text-to-image', source: 'live',
    nativeOptions: { edits: true, max_input_images: 10, sizes: { values: ['1K', '1.5K', '2K'], default: '1K' } },
  };
  const seedream55Live: Model = {
    id: 'account:seedream-5.5', provider: 'account', modelId: 'seedream-5.5', label: 'Seedream 5.5',
    modality: 'image', mode: 'text-to-image', source: 'live',
    nativeOptions: {
      edits: true, max_input_images: 1, sizes: { values: ['1K', '2K'], default: '1K' },
      profiles: {
        generations: {
          profiles: [{ aspect_ratio: '1:1', resolution: '1K' }, { aspect_ratio: '1:1', resolution: '2K' }],
          default: { aspect_ratio: '1:1', resolution: '1K' },
          legacyAliases: { '1K': { aspect_ratio: '1:1', resolution: '1K' }, '2K': { aspect_ratio: '1:1', resolution: '2K' } },
        },
      },
    },
  };

  // Passing lone aspect_ratio or resolution must NOT ask to pair them; it must immediately say unsupported + list supported params.
  assert.throws(() => resolveGenerationParameters(flare, { aspect_ratio: '1:1' }), /does not support aspect_ratio\. Supported parameters: quality \(low\|medium\|high\)/);
  assert.throws(() => resolveGenerationParameters(flare, { resolution: '1K' }), /does not support resolution\. Supported parameters: quality/);
  assert.throws(() => resolveGenerationParameters(flare, { size: '1K', aspect_ratio: '1:1' }), /does not support aspect_ratio, size/);
  assert.throws(() => resolveGenerationParameters(flare, { ratio: '16:9' }), /does not support ratio/);

  assert.throws(() => resolveGenerationParameters(flash, { aspect_ratio: '16:9' }), /does not support aspect_ratio\. Supported parameters: size \(1K\|1\.5K\|2K\)/);
  assert.throws(() => resolveGenerationParameters(flash, { resolution: '2K' }), /does not support resolution\. Supported parameters: size \(1K\|1\.5K\|2K\)/);
  assert.throws(() => resolveGenerationParameters(flash, { size: '2K', aspect_ratio: '16:9' }), /does not support aspect_ratio\. Supported parameters: size/);

  // Seedream 5.5 with live single-ratio 1:1 profiles must NOT auto-fill resolution or claim only 16:9 is unavailable.
  assert.throws(() => resolveGenerationParameters(seedream55Live, { aspect_ratio: '16:9' }), /does not support aspect_ratio\. Supported parameters: size \(1K\|2K\)/);
  assert.throws(() => resolveGenerationParameters(seedream55Live, { aspect_ratio: '1:1' }), /does not support aspect_ratio\. Supported parameters: size \(1K\|2K\)/);
  assert.throws(() => resolveGenerationParameters(seedream55Live, { resolution: '2K' }), /does not support resolution\. Supported parameters: size \(1K\|2K\)/);
  assert.deepEqual(resolveGenerationParameters(seedream55Live, { size: '2K' }), { size: '2K' });
});

test('OpenDesign media parameter hygiene: sorted quality choices, strict output/legacyAliases, audio/video wrong-key guards, and actionable errors', () => {
  const gptImage2: Model = {
    id: 'account:gpt-image-2', provider: 'account', modelId: 'gpt-image-2', label: 'gpt-image-2',
    modality: 'image', mode: 'text-to-image', source: 'live',
    nativeOptions: {
      quality: { values: ['high', 'low', 'medium'], default: 'low' },
      profiles: {
        generations: {
          profiles: [
            { aspect_ratio: '1:1', resolution: '1K' },
            { aspect_ratio: '1:1', resolution: '2K' },
            { aspect_ratio: '16:9', resolution: '2K' },
          ],
          default: { aspect_ratio: '16:9', resolution: '2K' },
          legacyAliases: { '1K': { aspect_ratio: '1:1', resolution: '1K' }, '2K': { aspect_ratio: '1:1', resolution: '2K' } },
        },
      },
    },
  };
  assert.deepEqual(generationOptions(gptImage2)!.fields.find(f => f.key === 'quality')!.choices!.map(c => c.value), ['low', 'medium', 'high']);
  assert.throws(() => resolveGenerationParameters(gptImage2, { aspect_ratio: '16:9', resolution: '1K' }), /available: 2K/);
  assert.throws(() => resolveGenerationParameters(gptImage2, { output: { aspect_ratio: '16:9', resolution: '2K', extra: true } }), /parameters\.output must be an object/);
  assert.throws(() => resolveGenerationParameters(gptImage2, { size: '4K' }), /Size 4K is not supported for account:gpt-image-2/);
  assert.deepEqual(resolveGenerationParameters(gptImage2, { size: '2K' }), { size: '2K' });

  const sfx: Model = { id: 'account:elevenlabs-sound-v3', provider: 'account', modelId: 'elevenlabs-sound-v3', label: 'SFX', modality: 'audio', mode: 'text-to-audio', source: 'live' };
  const music: Model = { id: 'account:elevenlabs-music-v2', provider: 'account', modelId: 'elevenlabs-music-v2', label: 'Music', modality: 'audio', mode: 'text-to-audio', source: 'live' };
  const wan: Model = {
    id: 'account:wan-2.7', provider: 'account', modelId: 'wan-2.7', label: 'Wan 2.7', modality: 'video', mode: 'text-to-video', source: 'live',
    nativeOptions: { durations: { values: [5, 2, 15], default: 5 }, resolutions: { values: ['720p', '1080p'], default: '720p' }, ratios: { values: ['16:9', '9:16'], default: '16:9' } },
  };

  assert.throws(() => assertOpenDesignMediaRequestParameters(sfx, { duration: 2 }, 'laser'), /uses parameters\.duration_seconds.*not duration/);
  assert.throws(() => assertOpenDesignMediaRequestParameters(sfx, { music_length_ms: 2000 }, 'laser'), /uses parameters\.duration_seconds.*not music_length_ms/);
  assert.doesNotThrow(() => assertOpenDesignMediaRequestParameters(sfx, { duration_seconds: 2, voice: undefined }, 'laser'));

  assert.throws(() => assertOpenDesignMediaRequestParameters(music, { duration_seconds: 15 }, 'synthwave'), /uses parameters\.duration.*not duration_seconds/);
  assert.throws(() => assertOpenDesignMediaRequestParameters(music, { duration: 15, music_length_ms: 15000 }, 'synthwave'), /Cannot combine duration with music_length_ms/);
  assert.throws(() => assertOpenDesignMediaRequestParameters(music, { music_length_ms: 0 }, 'synthwave'), /Invalid Music length: music_length_ms/);
  assert.doesNotThrow(() => assertOpenDesignMediaRequestParameters(music, { duration: 15, images: undefined }, 'synthwave'));
  // Per-request music_length_ms or duration cleanly overrides a saved default in the opposite unit.
  assert.deepEqual(resolveGenerationParameters({ ...music, defaults: { duration: 15 } }, { music_length_ms: 30000 }), { music_length_ms: 30000 });
  assert.deepEqual(resolveGenerationParameters({ ...music, defaults: { music_length_ms: 10000 } }, { duration: 20 }), { duration: 20 });

  assert.throws(() => assertOpenDesignMediaRequestParameters(wan, { aspect_ratio: '16:9' }, 'ocean'), /use parameters\.ratio \(not aspect_ratio\)/);
  assert.throws(() => assertOpenDesignMediaRequestParameters(wan, { duration_seconds: 5 }, 'ocean'), /use parameters\.duration.*not duration_seconds/);
  assert.throws(() => assertOpenDesignMediaRequestParameters(wan, { generate_audio: false }, 'ocean'), /does not support generate_audio=false/);
  assert.throws(() => validateGenerationOptions(wan, { resolution: '480p' }), /Invalid Resolution: resolution \(allowed: 720p, 1080p\)/);
});

test('OpenAI-compatible audio models publish a required Voice ID field and validate defaults, overrides, and blanks', () => {
  for (const mode of ['text-to-speech', 'text-to-audio'] as const) {
    const compatibleAudio: Model = {
      id: 'custom-tts:tts-1',
      provider: 'custom-tts',
      modelId: 'tts-1',
      label: 'Custom TTS',
      modality: 'audio',
      mode,
      source: 'custom',
    };
    const schema = generationOptions(compatibleAudio);
    assert.ok(schema, `expected generationOptions schema for compatible audio (${mode})`);
    assert.equal(schema.delivery, 'provider');
    assert.equal(schema.fields.length, 1);
    assert.equal(schema.fields[0].key, 'voice');
    assert.equal(schema.fields[0].label, 'Voice ID');
    assert.equal(schema.fields[0].kind, 'text');
    assert.equal(schema.fields[0].required, true);
    assert.equal(schema.fields[0].tier, 'primary');

    // Missing voice rejects pre-queue with an actionable parameters.voice example
    assert.throws(
      () => validateGenerationOptions(compatibleAudio, resolveGenerationParameters(compatibleAudio, {})),
      /Voice ID is required \(set parameters\.voice, e\.g\. "alloy"/,
    );
    // Explicit non-empty voice passes
    assert.doesNotThrow(
      () => validateGenerationOptions(compatibleAudio, resolveGenerationParameters(compatibleAudio, { voice: 'nova' })),
    );
    // Saved default voice passes
    const withDefault: Model = { ...compatibleAudio, defaults: { voice: 'alloy' } };
    assert.doesNotThrow(
      () => validateGenerationOptions(withDefault, resolveGenerationParameters(withDefault, {})),
    );
    // Blank or non-string caller override over saved default rejects
    assert.throws(
      () => validateGenerationOptions(withDefault, resolveGenerationParameters(withDefault, { voice: '   ' })),
      /Invalid Voice ID: voice/,
    );
    assert.throws(
      () => validateGenerationOptions(withDefault, resolveGenerationParameters(withDefault, { voice: 42 })),
      /Invalid Voice ID: voice/,
    );
  }

  // Compatible image models stay schema-free (no guessed schema)
  const compatibleImage: Model = {
    id: 'custom-img:flux-local',
    provider: 'custom-img',
    modelId: 'flux-local',
    label: 'Custom Image',
    modality: 'image',
    mode: 'text-to-image',
    source: 'custom',
  };
  assert.equal(generationOptions(compatibleImage), undefined);
});

test('elevenlabs-music enforces 3s-300s (3000-300000ms) bounds while non-ElevenLabs music keeps 1s min', () => {
  const elevenMusic: Model = {
    id: 'account:elevenlabs-music-v2',
    provider: 'account',
    modelId: 'elevenlabs-music-v2',
    label: 'ElevenLabs Music',
    modality: 'audio',
    mode: 'text-to-audio',
    source: 'live',
  };
  const durationField = generationOptions(elevenMusic)?.fields.find(field => field.key === 'duration');
  assert.equal(durationField?.min, 3);
  assert.equal(durationField?.max, 300);

  assert.throws(() => validateGenerationOptions(elevenMusic, { duration: 2 }), /Invalid Duration/);
  assert.throws(() => validateGenerationOptions(elevenMusic, { duration: 301 }), /Invalid Duration/);
  assert.doesNotThrow(() => validateGenerationOptions(elevenMusic, { duration: 3 }));
  assert.doesNotThrow(() => validateGenerationOptions(elevenMusic, { duration: 300 }));

  assert.throws(() => assertOpenDesignMediaRequestParameters(elevenMusic, { music_length_ms: 2000 }, 'ambient synth'), /between 3000 and 300000/);
  assert.throws(() => assertOpenDesignMediaRequestParameters(elevenMusic, { music_length_ms: 300001 }, 'ambient synth'), /between 3000 and 300000/);
  assert.doesNotThrow(() => assertOpenDesignMediaRequestParameters(elevenMusic, { music_length_ms: 3000 }, 'ambient synth'));
  assert.doesNotThrow(() => assertOpenDesignMediaRequestParameters(elevenMusic, { music_length_ms: 300000 }, 'ambient synth'));

  const genericMusic: Model = {
    id: 'account:future-music-v1',
    provider: 'account',
    modelId: 'future-music-v1',
    label: 'Future Music',
    modality: 'audio',
    mode: 'text-to-audio',
    source: 'live',
  };
  assert.equal(generationOptions(genericMusic)?.fields.find(field => field.key === 'duration')?.min, 1);
  assert.doesNotThrow(() => assertOpenDesignMediaRequestParameters(genericMusic, { music_length_ms: 2000 }, 'short stinger'));
});

test('Native ADR 0005 catalog: ignores OPEND-5839 input_schema/endpoints, never sends expand=schema, shields known speech/audio/video models, and gracefully degrades unknown speech models', async () => {
  const parsed = parseOpenDesignMediaCatalog([
    {
      model: 'byteplus-tts-2',
      kind: 'audio_speech',
      limits: { max_prompt_length: 1024 },
      endpoints: [{ method: 'POST', path: '/api/v1/media/audio/speech' }],
      input_schema: {
        type: 'object',
        properties: {
          // Exact broken OPEND-6182 production TTS 1.0 voice enum that fails upstream on seed-tts-2.0
          voice: { type: 'string', enum: ['en_female_candice_emo_v2_mars_bigtts', 'zh_female_shuangkuaisisi_emo_v2_mars_bigtts'] },
        },
      },
    },
    {
      model: 'future-speech-v2',
      display_name: 'Future Speech v2',
      kind: 'audio_speech',
      limits: { max_prompt_length: 2048 },
      input_schema: {
        type: 'object',
        properties: {
          voice: { type: 'string', enum: ['zh_female_qingxin_v2', 'en_male_narrator_v2'] },
        },
      },
    },
    {
      model: 'elevenlabs-music-v2',
      kind: 'audio_music',
      limits: { max_prompt_length: 2000 },
      input_schema: {
        type: 'object',
        properties: {
          voice: { type: 'string' },
          parameters: { type: 'object', properties: { music_length_ms: { type: 'integer' } } },
        },
      },
    },
    {
      model: 'wan-2.7',
      kind: 'video',
      capabilities: { durations: [5, 10], resolutions: ['720p', '1080p'], ratios: ['16:9'], max_input_image_bytes: 20_971_520 },
      limits: {
        max_file_bytes: 31_457_280,
        allowed_mime_types: ['image/png', 'image/jpeg'],
        by_modality: { image: { max_file_bytes: 10_485_760, allowed_mime_types: ['image/png'] } },
      },
      input_schema: {
        type: 'object',
        properties: {
          videos: { type: 'array' },
          audios: { type: 'array' },
          generate_audio: { type: 'boolean' },
        },
      },
    },
    {
      model: 'gpt-image-2.6-flare',
      kind: 'image',
      capabilities: { edits: true, quality: { values: ['low', 'medium', 'high'], default: 'low' }, max_input_image_bytes: 5_242_880 },
      limits: { max_file_bytes: 31_457_280 },
      input_schema: { type: 'object', properties: { size: { type: 'string' } } },
    },
  ], 'opendesign');

  // 0) Raw input_schema/endpoints/schemaVoices NEVER enter persisted Model objects even if a gateway sends them
  const serialized = JSON.stringify(parsed);
  assert.equal(serialized.includes('mars_bigtts'), false, 'broken OPEND-6182 TTS 1.0 voices must never leak onto Model');
  for (const model of parsed) {
    assert.equal('inputSchema' in model, false, `Model ${model.modelId} must not carry raw inputSchema`);
    assert.equal('endpoints' in model, false, `Model ${model.modelId} must not carry raw endpoints`);
    assert.equal('schemaVoices' in model, false, `Model ${model.modelId} must not carry retired schemaVoices`);
  }

  // 1) byteplus-tts-2 uses verified *_uranus_bigtts voices from shared/amr-media-contract.ts
  const byteplus = parsed.find(m => m.modelId === 'byteplus-tts-2')!;
  assert.equal(byteplus.limits?.max_prompt_length, 1024);
  const bpVoices = generationOptions(byteplus)?.fields.find(f => f.key === 'voice');
  assert.equal(bpVoices?.default, 'zh_female_vv_uranus_bigtts');
  assert.equal(bpVoices?.choices?.some(c => String(c.value).includes('mars_bigtts')), false);
  assert.equal(modelDefaults(byteplus).voice, 'zh_female_vv_uranus_bigtts');

  // 2) Unknown future audio_speech models gracefully fall back to a required Voice ID text input
  const newSpeech = parsed.find(m => m.modelId === 'future-speech-v2')!;
  assert.equal(newSpeech.label, 'Future Speech v2');
  const newVoiceField = generationOptions(newSpeech)?.fields.find(f => f.key === 'voice');
  assert.equal(newVoiceField?.kind, 'text');
  assert.equal(newVoiceField?.required, true);
  assert.equal(modelDefaults(newSpeech).voice, undefined);

  // 3) elevenlabs-music-v2 has no voice field; wan-2.7 keeps locked audio; gpt-image-2.6 keeps transparent background
  const music = parsed.find(m => m.modelId === 'elevenlabs-music-v2')!;
  assert.equal(generationOptions(music)?.fields.some(f => f.key === 'voice'), false);
  const wan = parsed.find(m => m.modelId === 'wan-2.7')!;
  assert.equal(generationOptions(wan)?.fields.some(f => f.key === 'videos' || f.key === 'audios' || f.key === 'generate_audio'), false);
  const gptImg = parsed.find(m => m.modelId === 'gpt-image-2.6-flare')!;
  assert.equal(generationOptions(gptImg)?.fields.some(f => f.key === 'background'), true);

  // 4) Upload constraints still honor limits when provided, taking the tighter of native vs limits (Math.min)
  assert.equal(resolveOpenDesignUploadConstraints({ model: wan }, {}).maxInputImageBytes, 10_485_760);
  assert.equal(resolveOpenDesignUploadConstraints({ model: gptImg }, {}).maxInputImageBytes, 5_242_880);
  const compact = compactModelForDiscovery(byteplus);
  assert.deepEqual(compact.limits, { max_prompt_length: 1024 });

  // 5) fetchOpenDesignMediaModels hits the native ADR 0005 path directly (never sends expand=schema) and preserves HTTP errors
  const requestedUrls: string[] = [];
  const res = await fetchOpenDesignMediaModels('https://amr.example', 'test-key', (async (url: any) => {
    requestedUrls.push(String(url));
    return Response.json({ models: [{ model: 'tripo-3.0', kind: '3d_generations', capabilities: {} }] });
  }) as any);
  assert.deepEqual(requestedUrls, ['https://amr.example/api/v1/media/models?include_audio=true']);
  assert.equal(res.models?.length, 1);

  const authUrls: string[] = [];
  await assert.rejects(
    fetchOpenDesignMediaModels('https://amr.example', 'bad-key', (async (url: any) => {
      authUrls.push(String(url));
      return new Response(JSON.stringify({ error: { code: 'unauthorized' } }), { status: 401, headers: { 'Content-Type': 'application/json' } });
    }) as any),
    /HTTP 401/,
  );
  assert.equal(authUrls.length, 1);
});

test('account video uploads first_frame + last_frame and multi-reference images with exact AMR roles while single-frame models stay first_frame', () => fixture(async store => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=', 'base64');
  const firstPath = path.join(store.directory, 'start.png');
  const lastPath = path.join(store.directory, 'end.png');
  await writeFile(firstPath, png);
  await writeFile(lastPath, png);
  const submits: Record<string, unknown>[] = [];
  let uploadCount = 0;
  const fetcher = (async (input: any, init: any = {}) => {
    const url = String(input), method = (init.method ?? 'GET').toUpperCase();
    if (url.startsWith('https://storage.example/')) return new Response(null, { status: 200 });
    const apiPath = url.replace('https://amr-api.open-design.ai/api/v1/media', '');
    if (method === 'POST' && apiPath === '/uploads') {
      uploadCount++;
      return Response.json({ asset_id: `upload-${uploadCount}`, upload_url: `https://storage.example/${uploadCount}` });
    }
    if (method === 'POST' && /^\/uploads\/upload-\d+\/commit$/.test(apiPath)) return Response.json({ status: 'ready' });
    if (method === 'POST' && apiPath === '/videos/tasks') {
      submits.push(JSON.parse(String(init.body)));
      return Response.json({ task_id: `task-${submits.length}`, status: 'queued' }, { status: 202 });
    }
    if (method === 'GET' && /^\/videos\/tasks\/task-\d+$/.test(apiPath)) {
      return Response.json({ task_id: apiPath.split('/').at(-1), status: 'succeeded', model: 'magi-2' });
    }
    if (method === 'GET' && /^\/videos\/tasks\/task-\d+\/content$/.test(apiPath)) {
      return new Response(Buffer.from('mp4'), { status: 200 });
    }
    throw new Error(`unexpected HTTP call: ${method} ${url}`);
  }) as typeof fetch;
  const account = new OpenDesignAccount(store.directory, {
    pollMs: 0,
    fetcher,
    run: async () => { throw new Error('unexpected connector call'); },
  });
  account.identity = async () => 'fixture-session';
  account.summary = async () => ({ state: 'signed-in' } as AccountSummary);
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({ profiles: { prod: { apiUrl: 'https://amr-api.open-design.ai', user: { id: 'test' }, controlKey: 'test-control', controlKeyId: 'test-id', runtimeKey: 'test-runtime' } } }));
  const magi2: Model = {
    id: 'account:magi-2', provider: 'account', modelId: 'magi-2', label: 'Magi-2',
    modality: 'video', mode: 'text-to-video', source: 'live',
    maxInputImages: 5, nativeOptions: { max_input_images: 5, durations: [4, 5], resolutions: ['1080p'], ratios: ['16:9'] },
  };
  const wan27: Model = {
    id: 'account:wan-2.7', provider: 'account', modelId: 'wan-2.7', label: 'Wan 2.7',
    modality: 'video', mode: 'text-to-video', source: 'live',
    maxInputImages: 1, nativeOptions: { max_input_images: 1 },
  };
  try {
    // 1) First frame + end frame via Account HTTP path.
    const flJob = { id: fixtureJobId, model: magi2, modality: 'video', prompt: 'Bridge keyframes', providerOrigin: 'fixture-session', parameters: { duration: 4, ratio: '16:9', resolution: '1080p' } } as GenerationJob;
    await account.generate(flJob, store.directory, new AbortController().signal, async () => {}, firstPath, [
      { file: firstPath, mimeType: 'image/png', bytes: png.length, role: 'first_frame' },
      { file: lastPath, mimeType: 'image/png', bytes: png.length, role: 'last_frame' },
    ]);
    assert.deepEqual(submits[0], {
      duration: 4, ratio: '16:9', resolution: '1080p', model: 'magi-2', prompt: 'Bridge keyframes',
      images: [{ asset_id: 'upload-1', role: 'first_frame' }, { asset_id: 'upload-2', role: 'last_frame' }],
    });

    // 2) Multi-reference via Account HTTP path.
    await account.generate(flJob, store.directory, new AbortController().signal, async () => {}, firstPath, [
      { file: firstPath, mimeType: 'image/png', bytes: png.length, role: 'reference' },
      { file: lastPath, mimeType: 'image/png', bytes: png.length, role: 'reference' },
    ]);
    assert.deepEqual(submits[1], {
      duration: 4, ratio: '16:9', resolution: '1080p', model: 'magi-2', prompt: 'Bridge keyframes',
      images: [{ asset_id: 'upload-3', role: 'reference' }, { asset_id: 'upload-4', role: 'reference' }],
    });

    // 3) Single-frame models normalize reference role to first_frame to stay compatible with Atlas/Wan 2.7.
    const singlePayload = buildOpenDesignMediaRequest(
      { modality: 'video', model: wan27, prompt: 'Slow push' },
      {},
      ['asset-only'],
      ['reference'],
    );
    assert.deepEqual(singlePayload, {
      endpoint: '/videos/tasks',
      payload: { model: 'wan-2.7', prompt: 'Slow push', images: [{ asset_id: 'asset-only', role: 'first_frame' }] },
    });
  } finally {
    account.close();
  }
}));

test('compactModelParameterSummary preserves choice requires constraints (e.g. Seedance 2.0 4k -> ratio 16:9)', () => {
  const seedance = builtinModels.find(m => m.id === 'atlascloud:bytedance/seedance-2.0/text-to-video')!;
  assert.ok(seedance, 'Expected atlascloud:bytedance/seedance-2.0/text-to-video in builtinModels');
  const summary = compactModelParameterSummary(seedance);
  assert.ok(summary, 'Expected compactModelParameterSummary to return a summary');
  const resolution = summary.fields.find(f => f.key === 'resolution');
  assert.ok(resolution?.choices?.includes('4k'), 'Expected 4k in compact resolution choices');
  assert.deepEqual(resolution?.requires, { '4k': { ratio: '16:9' } });
  const ratio = summary.fields.find(f => f.key === 'ratio');
  assert.equal(ratio?.requires, undefined, 'Fields without choice requires constraints should omit requires');
});

test('Seedream 5.5 exposes published transparent background across multi-ratio and legacy sizes catalogs, accepts auto/opaque API values, rejects transparent+jpeg, and excludes edit-only models', () => {
  const seedreamMultiRatio: Model = {
    id: 'opendesign:seedream-5.5',
    provider: 'opendesign',
    modelId: 'seedream-5.5',
    label: 'Seedream 5.5',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
    supportsImageReference: true,
    maxInputImages: 10,
    nativeOptions: {
      profiles: {
        generations: {
          profiles: [
            { aspect_ratio: '1:1', resolution: '1K' },
            { aspect_ratio: '16:9', resolution: '2K' },
          ],
          default: { aspect_ratio: '1:1', resolution: '1K' },
        },
        edits: {
          profiles: [
            { aspect_ratio: '1:1', resolution: '1K' },
            { aspect_ratio: '16:9', resolution: '2K' },
          ],
          default: { aspect_ratio: '1:1', resolution: '1K' },
        },
      },
      parameters: {
        background: { values: ['auto', 'opaque', 'transparent'], operations: ['image_generations', 'image_edits'] },
        output_format: { values: ['png', 'jpeg'] },
      },
    },
  };
  const genFields = generationOptions(seedreamMultiRatio, false)?.fields ?? [];
  const editFields = generationOptions(seedreamMultiRatio, true)?.fields ?? [];
  assert.deepEqual(genFields.map(f => f.key), ['aspect_ratio', 'resolution', 'background']);
  assert.deepEqual(editFields.map(f => f.key), ['aspect_ratio', 'resolution', 'background']);
  assert.deepEqual(genFields.find(f => f.key === 'background')?.choices?.map(c => c.value), ['transparent']);

  // API/MCP callers may still pass AMR-valid auto/opaque values alongside transparent.
  assert.doesNotThrow(() => validateGenerationOptions(seedreamMultiRatio, { aspect_ratio: '1:1', resolution: '1K', background: 'transparent' }, false));
  assert.doesNotThrow(() => validateGenerationOptions(seedreamMultiRatio, { aspect_ratio: '1:1', resolution: '1K', background: 'auto' }, false));
  assert.doesNotThrow(() => validateGenerationOptions(seedreamMultiRatio, { aspect_ratio: '1:1', resolution: '1K', background: 'opaque' }, true));
  assert.throws(() => validateGenerationOptions(seedreamMultiRatio, { aspect_ratio: '1:1', resolution: '1K', background: 'green' }, false), /Invalid Background: background \(allowed: auto, opaque, transparent\)/);
  assert.throws(() => validateGenerationOptions(seedreamMultiRatio, { aspect_ratio: '1:1', resolution: '1K', background: 'transparent', output_format: 'jpeg' }, false), /JPEG/i);
  assert.throws(() => resolveGenerationParameters(seedreamMultiRatio, { aspect_ratio: '1:1', resolution: '1K', background: 'transparent', output_format: 'jpg' }, true), /JPEG/i);

  // Legacy/degraded fixed-shape sizes catalog (without multi-ratio profiles) also honors published background.
  const seedreamLegacySizes: Model = {
    id: 'opendesign:seedream-5.5',
    provider: 'opendesign',
    modelId: 'seedream-5.5',
    label: 'Seedream 5.5',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
    nativeOptions: {
      sizes: { values: ['1K', '2K'], default: '1K' },
      parameters: {
        background: { values: ['auto', 'opaque', 'transparent'], operations: ['image_generations', 'image_edits'] },
      },
    },
  };
  assert.deepEqual(generationOptions(seedreamLegacySizes, false)?.fields.map(f => f.key), ['size', 'background']);
  assert.doesNotThrow(() => resolveGenerationParameters(seedreamLegacySizes, { size: '1K', background: 'transparent' }, false));
  assert.doesNotThrow(() => validateGenerationOptions(seedreamLegacySizes, { size: '1K', background: 'opaque' }, false));
  assert.throws(() => resolveGenerationParameters(seedreamLegacySizes, { size: '1K', background: 'transparent', output_format: 'jpeg' }, false), /JPEG/i);

  // Edit-only alpha-preserving models (seedream-5.0-flash/pro) must NOT expose a general background toggle.
  const seedreamEditOnly: Model = {
    ...seedreamMultiRatio,
    id: 'opendesign:seedream-5.0-flash',
    modelId: 'seedream-5.0-flash',
    label: 'Seedream 5.0 Flash',
    nativeOptions: {
      ...seedreamMultiRatio.nativeOptions,
      parameters: {
        background: { values: ['opaque', 'transparent'], operations: ['image_edits'] },
      },
    },
  };
  assert.deepEqual(generationOptions(seedreamEditOnly, false)?.fields.map(f => f.key), ['aspect_ratio', 'resolution']);
  assert.deepEqual(generationOptions(seedreamEditOnly, true)?.fields.map(f => f.key), ['aspect_ratio', 'resolution']);
});

test('OPEND-7004: fixed-shape seedream-5.0 and seedream-5.0-pro reject unsupported aspect_ratio/resolution and invalid sizes', () => {
  for (const modelId of ['seedream-5.0', 'seedream-5.0-pro']) {
    const model: Model = {
      id: `opendesign:${modelId}`,
      provider: 'opendesign',
      modelId,
      label: modelId,
      modality: 'image',
      mode: 'text-to-image',
      source: 'live',
    };
    assert.deepEqual(generationOptions(model, false)?.fields.map(f => f.key), ['size']);
    assert.doesNotThrow(() => {
      const resolved = resolveGenerationParameters(model, { size: '2K' }, false);
      validateGenerationOptions(model, resolved, false);
    });
    assert.throws(
      () => resolveGenerationParameters(model, { aspect_ratio: '16:9', resolution: '2K' }, false),
      /does not support aspect_ratio, resolution/,
    );
    assert.throws(
      () => resolveGenerationParameters(model, { size: '4K' }, false),
      /Supported sizes: 1K, 2K/,
    );
  }
});
