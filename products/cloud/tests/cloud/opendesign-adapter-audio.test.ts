import assert from 'node:assert/strict';
import test from 'node:test';
import { httpGatewayError } from '../../src/services/amr-error.ts';
import { runMediaGenerationPreflight } from '../../src/services/media-preflight-guidance.ts';
import { classifyMediaGenerationFailure } from '../../src/workers/media-generate-failure.ts';
import { classifyPreSubmitBusyError, classifyRemoteTerminalBusyError } from '../../src/workers/media-queue-policy.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import type { GatewayCallContext } from '../../src/services/model-gateway.ts';

const testCtx: GatewayCallContext = {
  workspaceId: 'ws-test',
  externalWorkspaceId: 'ext-ws-test',
  appUserId: 'user-test',
  amrWorkspaceMemberId: 'member-test',
  externalUserId: 'ext-user-test',
};

test('OpenDesignGatewayAdapter parses audio_sound_effects models and routes submission to /audio/sound-effects', async () => {
  const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
  const adapter = new OpenDesignModelGateway({
    apiUrl: 'https://api.example.test',
    linkUrl: 'https://link.example.test',
    internalToken: 'test-internal-token',
    fetcher: async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });

      if (url.includes('/api/v1/media/models')) {
        return Response.json({
          models: [
            { model: 'elevenlabs-sound-v3', kind: 'audio_sound_effects', display_name: 'ElevenLabs Sound v3' },
            { model: 'elevenlabs-v3', kind: 'audio_speech', display_name: 'ElevenLabs Voice' },
            { model: 'elevenlabs-music-v2', kind: 'audio_music', display_name: 'ElevenLabs Music' },
          ],
        });
      }
      return Response.json({ task_id: 'task-sfx-1' });
    },
  });

  const models = await adapter.listMediaModels(testCtx);
  const sfx = models.find((m) => m.modelId === 'elevenlabs-sound-v3');
  assert.ok(sfx, 'expected audio_sound_effects model in catalog');
  assert.equal(sfx.modality, 'audio');
  assert.equal(sfx.mode, 'text-to-audio');
  assert.equal(sfx.audioKind, 'sfx');

  const submitted = await adapter.submitTask(testCtx, {
    jobId: 'job-sfx-1',
    modality: 'audio',
    mode: 'text-to-audio',
    modelId: 'elevenlabs-sound-v3',
    model: sfx,
    prompt: 'crisp UI notification chime',
    parameters: { duration_seconds: 2.5, loop: false },
    inputs: [],
  });
  assert.equal(submitted.remoteTaskId, 'task-sfx-1');

  const submitCall = calls.find((c) => c.method === 'POST');
  assert.ok(submitCall);
  assert.equal(submitCall.url, 'https://api.example.test/api/v1/media/audio/sound-effects');
  assert.deepEqual(submitCall.body, {
    model: 'elevenlabs-sound-v3',
    parameters: {
      duration_seconds: 2.5,
      loop: false,
      text: 'crisp UI notification chime',
    },
  });
});

test('OpenDesignGatewayAdapter hydrates audioKind from catalog when submitTask omits input.model', async () => {
  const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
  const adapter = new OpenDesignModelGateway({
    apiUrl: 'https://api.example.test',
    linkUrl: 'https://link.example.test',
    internalToken: 'test-internal-token',
    fetcher: async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });

      if (url.includes('/api/v1/media/models')) {
        return Response.json({
          models: [
            { model: 'acme-effect-v1', kind: 'audio_sound_effects', display_name: 'Acme Effect v1' },
          ],
        });
      }
      return Response.json({ task_id: 'task-sfx-hydrated-1' });
    },
  });

  // Cloud worker submits without passing input.model and modelId has no sound/sfx/foley token.
  const submitted = await adapter.submitTask(testCtx, {
    jobId: 'job-sfx-hydrated-1',
    modality: 'audio',
    mode: 'text-to-audio',
    modelId: 'acme-effect-v1',
    prompt: 'wooden door latch click',
    parameters: { duration_seconds: 1.5 },
    inputs: [],
  });
  assert.equal(submitted.remoteTaskId, 'task-sfx-hydrated-1');

  const submitCall = calls.find((c) => c.method === 'POST');
  assert.ok(submitCall);
  assert.equal(submitCall.url, 'https://api.example.test/api/v1/media/audio/sound-effects');
  assert.deepEqual(submitCall.body, {
    model: 'acme-effect-v1',
    parameters: {
      duration_seconds: 1.5,
      text: 'wooden door latch click',
    },
  });
});

test('OpenDesignGatewayAdapter passes custom voice IDs through to /audio/speech', async () => {
  const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
  const adapter = new OpenDesignModelGateway({
    apiUrl: 'https://api.example.test',
    linkUrl: 'https://link.example.test',
    internalToken: 'test-internal-token',
    fetcher: async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      return Response.json({ task_id: 'task-voice-1' });
    },
  });

  const submitted = await adapter.submitTask(testCtx, {
    jobId: 'job-voice-1',
    modality: 'audio',
    mode: 'text-to-speech',
    modelId: 'elevenlabs-v3',
    prompt: 'Hello from a custom voice',
    parameters: { voice: 'custom_voice_abc123', speed: 1.1 },
    inputs: [],
  });
  assert.equal(submitted.remoteTaskId, 'task-voice-1');

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.example.test/api/v1/media/audio/speech');
  assert.deepEqual(calls[0].body, {
    model: 'elevenlabs-v3',
    voice: 'custom_voice_abc123',
    parameters: {
      voice_settings: { speed: 1.1 },
      text: 'Hello from a custom voice',
    },
  });
});

test('OPEND-7848: routes elevenlabs-v3 with text-to-audio or omitted mode to /audio/speech rather than /audio/music', async () => {
  const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
  const adapter = new OpenDesignModelGateway({
    apiUrl: 'https://api.example.test',
    linkUrl: 'https://link.example.test',
    internalToken: 'test-internal-token',
    fetcher: async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (method === 'GET') {
        return Response.json({
          models: [{ model: 'elevenlabs-v3', kind: 'audio_tts', display_name: 'ElevenLabs V3' }],
        });
      }
      if (method === 'POST') {
        calls.push({ url, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
      }
      return Response.json({ task_id: `task-speech-${calls.length}` });
    },
  });

  await adapter.submitTask(testCtx, {
    jobId: 'job-speech-omitted-mode',
    modality: 'audio',
    mode: 'text-to-audio',
    modelId: 'elevenlabs-v3',
    prompt: 'Spoken narration line',
    parameters: {},
    inputs: [],
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.example.test/api/v1/media/audio/speech');
  assert.equal(calls[0].body?.model, 'elevenlabs-v3');
  assert.equal(typeof calls[0].body?.voice, 'string');
});

test('OPEND-7848: catalog miss keeps voice-music models on /audio/music', async () => {
  const calls: string[] = [];
  const adapter = new OpenDesignModelGateway({
    apiUrl: 'https://api.example.test', linkUrl: 'https://link.example.test', internalToken: 'test-internal-token',
    fetcher: async (input, init) => {
      const url = String(input);
      if (init?.method !== 'POST' && url.includes('/media/models')) return new Response('catalog unavailable', { status: 503 });
      calls.push(url);
      return Response.json({ task_id: 'task-music-miss' });
    },
  });
  await adapter.submitTask(testCtx, {
    jobId: 'job-music-catalog-miss', modality: 'audio', mode: 'text-to-audio',
    modelId: 'acme/voice-music-box', prompt: 'Warm melody', parameters: {}, inputs: [],
  });
  assert.equal(calls[0], 'https://api.example.test/api/v1/media/audio/music');
});

test('ElevenLabs Music passes the complete prompt to Vela and surfaces its current limit before submission', async () => {
  const model = {
    id: 'opendesign:elevenlabs-music-v2', provider: 'opendesign', modelId: 'elevenlabs-music-v2',
    modality: 'audio', mode: 'text-to-audio', label: 'Music', source: 'live',
  } as const;
  const prompt = '乐'.repeat(6000);
  const parameters = runMediaGenerationPreflight({
    modelForValidation: model, catalogModels: [model], matchedCatalogModel: model,
    prompt, parameters: {}, resolvedRefs: [], sdkMode: 'submit',
  });
  const message = 'Prompt must be at most 5200 characters.';
  const calls: string[] = [];
  const adapter = new OpenDesignModelGateway({
    apiUrl: 'https://api.example.test', linkUrl: 'https://link.example.test',
    velaClient: () => ({
      async preflight({ request }) {
        calls.push('preflight');
        assert.equal((request.parameters as { prompt: string }).prompt, prompt);
        throw { code: 'invalid_request', status: 400, message: 'private tenant details',
          issues: [{ path: 'parameters.prompt', message }] };
      },
      async submitPrepared() { calls.push('submit'); throw new Error('Unexpected paid submission'); },
    }),
  });
  await assert.rejects(adapter.submitTask({ ...testCtx, mediaSdkEnabled: true }, {
    jobId: 'song', model, modality: model.modality, mode: model.mode, modelId: model.modelId, parameters, inputs: [], prompt,
  }), { status: 400, code: 'invalid_request', upstreamCode: 'invalid_request', retryable: false, message });
  assert.deepEqual(calls, ['preflight']);
});

test('AMR invalid_request preserves prompt guidance and upstream retryability without requeueing', () => {
  const message = 'Prompt is too long. Maximum length is 5300 characters.';
  const failure = httpGatewayError(400, { error: { code: 'invalid_request', message, retryable: true } }, 5000);
  assert.equal(failure.message, message);
  assert.equal(failure.retryable, true);
  assert.equal(failure.retryAfterMs, undefined);
  assert.equal(classifyPreSubmitBusyError(failure).canRequeue, false);
  assert.equal(classifyRemoteTerminalBusyError(failure).canRequeue, false);
  assert.deepEqual(classifyMediaGenerationFailure(failure.code, 'generating'), {
    failureStage: 'validation', failureCode: 'invalid_input', failureCategory: 'product',
  });
  const issue = { loc: ['body', 'prompt'], type: 'string_too_long', msg: 'String should have at most 5300 characters', input: 'private input' };
  assert.equal(httpGatewayError(422, { detail: [issue] }).message, issue.msg);
  const issues = [{ path: ['parameters', 'prompt'], message: '提示词最多 5,300 个字符。' }];
  assert.equal(httpGatewayError(400, { error: 'invalid_request', issues }).message, issues[0].message);
  assert.doesNotMatch(httpGatewayError(422, { detail: [{ ...issue, msg: issue.msg + ': private input' }] }).message, /private/);
  assert.doesNotMatch(httpGatewayError(400, { error: 'invalid_request', message: 'private tenant details' }).message, /private/);
});

test('HTTP 400 without a code retains only allowlisted prompt guidance', () => {
  const issue = { loc: ['body', 'prompt'], type: 'string_too_long', msg: 'String should have at most 5200 characters' };
  const failure = httpGatewayError(400, { detail: [issue] });
  assert.equal(failure.code, 'invalid_request');
  assert.equal(failure.upstreamCode, 'http_400');
  assert.equal(failure.message, issue.msg);
  assert.equal(failure.retryable, false);
  assert.doesNotMatch(httpGatewayError(400, { detail: [{ ...issue, msg: issue.msg + ': private input' }] }).message, /private/);
});

test('deterministic 422 rejections stay terminal on submission and polling', async () => {
  const message = 'Prompt must be at most 5200 characters.';
  const error = { code: 'string_too_long', status: 422, retryable: true, message };
  let posts = 0;
  const adapter = new OpenDesignModelGateway({
    apiUrl: 'https://api.example.test', linkUrl: 'https://link.example.test', internalToken: 'test',
    fetcher: async (_url, init) => {
      if (init?.method === 'POST') {
        posts++;
        return Response.json({ error }, { status: 422 });
      }
      return Response.json({ status: 'failed', error });
    },
  });
  await assert.rejects(adapter.submitTask(testCtx, {
    jobId: 'song', modality: 'audio', mode: 'text-to-audio', modelId: 'elevenlabs-music-v2',
    prompt: 'Piano '.repeat(1000), parameters: {}, inputs: [],
  }), { status: 422, code: 'invalid_request', upstreamCode: 'string_too_long', retryable: false, outcomeUnknown: false, message });
  assert.equal(posts, 1);
  const poll = await adapter.pollTask(testCtx, { remoteTaskId: 'song', modality: 'audio' });
  assert.ok(poll.error);
  for (const failure of [
    poll.error,
    httpGatewayError(422, { detail: [{ loc: ['body', 'prompt'], type: 'string_too_long' }] }),
    httpGatewayError(422, { error: { code: 'validation_error', retryable: true } }),
    httpGatewayError(422, { error: { code: 'upstream_error', retryable: true } }),
  ]) {
    assert.equal(failure.code, 'invalid_request');
    assert.equal(failure.retryable, false);
    assert.equal(classifyRemoteTerminalBusyError(failure).canRequeue, false);
    assert.deepEqual(classifyMediaGenerationFailure(failure.code, 'generating', false, { upstreamCode: failure.upstreamCode }), {
      failureStage: 'validation', failureCode: 'invalid_input', failureCategory: 'product',
    });
  }
  assert.equal(poll.error.upstreamCode, 'string_too_long');
  assert.equal(poll.error.message, message);
  assert.equal(httpGatewayError(422, { error: 'audio_outcome_unknown' }).outcomeUnknown, true);
  assert.equal(httpGatewayError(429, { error: 'video_concurrency_limit_exceeded' }).code, 'video_concurrency_limit_exceeded');
});
