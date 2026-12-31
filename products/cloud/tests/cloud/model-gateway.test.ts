import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import sharp from 'sharp';
import { cloudPhase1Tools } from '../../shared/cloud-phase1-tools.ts';
import { apiUrl } from '../../shared/api-paths.ts';
import { mediaType } from '../../gateway/network.ts';
import {
  InMemoryAuthStore,
  SESSION_COOKIE_NAME,
  createAuthMiddleware,
  createBrowserSession,
  createPat,
  type AuthEnv,
} from '../../src/auth/index.ts';
import { isCloudError } from '../../src/contracts/errors.ts';
import { makeGatewayConfig } from './gateway-config.fixture.ts';
import { createAccountRoutes } from '../../src/routes/account.ts';
import { createModelRoutes } from '../../src/routes/models.ts';
import {
  MockModelGateway,
  generateDeterministicMp4,
  generateDeterministicPng,
  generateDeterministicWav,
} from '../../src/services/mock-model-adapter.ts';
import {
  GatewayError,
  createPlatformModelGateway,
} from '../../src/services/model-gateway.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';

async function streamToBuffer(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return Buffer.concat(chunks);
}

describe('MockModelGateway Deterministic Valid PNG/MP4/WAV Generation', () => {
  it('generates valid PNG (Sharp-decodable), WAV (RIFF/PCM), and MP4 (ISO BMFF) buffers deterministically', async () => {
    const gateway = new MockModelGateway({ pollCountBeforeSuccess: 1 });
    const ctx = { workspaceId: randomUUID(), idempotencyKey: 'idem-mock-1' };

    const models = await gateway.listMediaModels(ctx);
    assert.equal(models.length, 4);
    assert.ok(models.every((m) => m.provider === 'opendesign'));

    // Upload reference image
    const refPng = generateDeterministicPng('ref-seed');
    const uploaded = await gateway.uploadReference(ctx, {
      bytes: refPng,
      mimeType: 'image/png',
      idempotencyKey: 'ref-1',
    });
    assert.ok(uploaded.remoteAssetId.startsWith('mock_ref_'));

    // Image generation -> 1 running poll -> succeeded -> Sharp verifies 64x64 RGBA PNG
    const imgSubmit = await gateway.submitTask(ctx, {
      jobId: 'job-img-1',
      modality: 'image',
      mode: 'text-to-image',
      modelId: 'mock-image-1',
      prompt: 'neon city skyline',
      parameters: {},
      inputs: [{ remoteAssetId: uploaded.remoteAssetId }],
    });
    // Idempotent repeat returns same remoteTaskId
    const imgSubmitRepeat = await gateway.submitTask(ctx, {
      jobId: 'job-img-1',
      modality: 'image',
      mode: 'text-to-image',
      modelId: 'mock-image-1',
      prompt: 'neon city skyline',
      parameters: {},
      inputs: [{ remoteAssetId: uploaded.remoteAssetId }],
    });
    assert.equal(imgSubmitRepeat.remoteTaskId, imgSubmit.remoteTaskId);

    const poll1 = await gateway.pollTask(ctx, { modality: 'image', remoteTaskId: imgSubmit.remoteTaskId });
    assert.equal(poll1.status, 'running');
    const poll2 = await gateway.pollTask(ctx, { modality: 'image', remoteTaskId: imgSubmit.remoteTaskId });
    assert.equal(poll2.status, 'succeeded');
    const imgBytes = await streamToBuffer(await gateway.downloadOutput(ctx, poll2.outputs![0]));
    assert.deepEqual(mediaType(imgBytes, 'image'), { mimeType: 'image/png', extension: 'png' });
    const meta = await sharp(imgBytes).metadata();
    assert.equal(meta.format, 'png');
    assert.equal(meta.width, 64);
    assert.equal(meta.height, 64);

    // Video generation -> valid MP4 container
    const vidGateway = new MockModelGateway();
    const vidSubmit = await vidGateway.submitTask(
      { workspaceId: ctx.workspaceId, idempotencyKey: 'idem-vid' },
      {
        jobId: 'job-vid-1',
        modality: 'video',
        mode: 'text-to-video',
        modelId: 'mock-video-1',
        prompt: 'camera dolly shot',
        parameters: {},
        inputs: [],
      },
    );
    const vidPoll = await vidGateway.pollTask(ctx, { modality: 'video', remoteTaskId: vidSubmit.remoteTaskId });
    assert.equal(vidPoll.status, 'succeeded');
    const mp4Bytes = await streamToBuffer(await vidGateway.downloadOutput(ctx, vidPoll.outputs![0]));
    assert.deepEqual(mediaType(mp4Bytes, 'video'), { mimeType: 'video/mp4', extension: 'mp4' });
    assert.equal(mp4Bytes.subarray(4, 8).toString('ascii'), 'ftyp');
    assert.ok(mp4Bytes.includes(Buffer.from('moov', 'ascii')));
    assert.ok(mp4Bytes.includes(Buffer.from('mdat', 'ascii')));

    // Speech generation -> valid WAV + sentence timing metadata
    const audioSubmit = await vidGateway.submitTask(
      { workspaceId: ctx.workspaceId, idempotencyKey: 'idem-aud' },
      {
        jobId: 'job-aud-1',
        modality: 'audio',
        mode: 'text-to-speech',
        modelId: 'mock-speech-1',
        prompt: 'Welcome to OpenMotion',
        parameters: { voice: 'default' },
        inputs: [],
      },
    );
    const audioPoll = await vidGateway.pollTask(ctx, { modality: 'audio', remoteTaskId: audioSubmit.remoteTaskId });
    assert.equal(audioPoll.status, 'succeeded');
    assert.ok(Array.isArray(audioPoll.metadata?.sentences));
    const wavBytes = await streamToBuffer(await vidGateway.downloadOutput(ctx, audioPoll.outputs![0]));
    assert.deepEqual(mediaType(wavBytes, 'audio'), { mimeType: 'audio/wav', extension: 'wav' });
    assert.equal(wavBytes.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(wavBytes.subarray(8, 12).toString('ascii'), 'WAVE');

    // Error hooks: insufficient_balance on submit & audio_outcome_unknown on poll
    await assert.rejects(
      () =>
        vidGateway.submitTask(ctx, {
          jobId: 'job-fail-1',
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'mock-image-1',
          prompt: '[mock:fail=insufficient_balance] test',
          parameters: {},
          inputs: [],
        }),
      (err: unknown) => err instanceof GatewayError && err.code === 'insufficient_balance',
    );

    const unknownSub = await vidGateway.submitTask(
      { workspaceId: ctx.workspaceId, idempotencyKey: 'idem-unk' },
      {
        jobId: 'job-unk-1',
        modality: 'audio',
        mode: 'text-to-audio',
        modelId: 'mock-music-1',
        prompt: '[mock:fail=audio_outcome_unknown] track',
        parameters: {},
        inputs: [],
      },
    );
    const unknownPoll = await vidGateway.pollTask(ctx, { modality: 'audio', remoteTaskId: unknownSub.remoteTaskId });
    assert.equal(unknownPoll.status, 'failed');
    assert.equal(unknownPoll.error?.code, 'audio_outcome_unknown');
    assert.equal(unknownPoll.error?.outcomeUnknown, true);
  });
});

describe('OpenDesignModelGateway Direct S2S HTTP Contract (Zero vela-cli / Zero BYOK)', () => {
  it('sends speech speed in ElevenLabs voice settings and preserves other voice settings', async () => {
    const gateway = new OpenDesignModelGateway({ apiUrl: 'https://amr.example.test', linkUrl: 'https://link.example.test',
      fetcher: async (_url, init) => {
        const payload = JSON.parse(String(init?.body));
        assert.deepEqual(payload.parameters, { text: 'Hello', voice_settings: { stability: 0.5, speed: 1.2 } });
        return Response.json({ task_id: 'speech-task' });
      },
    });
    await gateway.submitTask({ workspaceId: 'workspace' }, { jobId: 'speech-job', modality: 'audio', mode: 'text-to-speech',
      modelId: 'elevenlabs-v3', prompt: 'Hello', parameters: { speed: 1.2, voice_settings: { stability: 0.5 } }, inputs: [] });
  });
  it('sends S2S Bearer, x-vela-workspace-id, Idempotency-Key and strips Authorization on presigned PUT and video redirect', async () => {
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];
    const sampleMp4 = generateDeterministicMp4('s2s-video');

    const mockFetcher: typeof fetch = async (input, init = {}) => {
      const url = String(input);
      const method = (init.method ?? 'GET').toUpperCase();
      const hdrs = Object.fromEntries(new Headers(init.headers).entries());
      calls.push({
        url,
        method,
        headers: hdrs,
        body: typeof init.body === 'string' ? init.body : undefined,
      });

      if (url === 'https://amr-api.open-design.ai/api/v1/media/models?include_audio=true') {
        return new Response(
          JSON.stringify({
            models: [
              {
                model: 'wan-2.7',
                kind: 'video',
                enabled: true,
                capabilities: { max_input_images: 1, ratios: ['16:9', '9:16'], durations: [5] },
              },
              {
                model: 'flux-pro',
                kind: 'image',
                enabled: true,
                capabilities: {
                  edits: true,
                  max_input_images: 4,
                  profiles: {
                    generations: {
                      profiles: [{ aspect_ratio: '16:9', resolution: '1K' }],
                      default: { aspect_ratio: '16:9', resolution: '1K' },
                    },
                  },
                },
              },
              {
                model: 'elevenlabs-v3',
                label: 'Eleven v3',
                kind: 'audio_speech',
                enabled: true,
              },
              {
                model: 'elevenlabs-music-v2',
                label: 'ElevenLabs Music',
                kind: 'audio_music',
                enabled: true,
              },
              {
                model: 'elevenlabs-sound-v3',
                label: 'ElevenLabs Sound v3',
                kind: 'audio_sound_effects',
                enabled: true,
              },
              {
                model: 'audio-kind-unsupported',
                kind: 'audio_transcription',
                enabled: true,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url === 'https://amr-api.open-design.ai/api/v1/media/uploads' && method === 'POST') {
        return new Response(
          JSON.stringify({
            asset_id: 'od_asset_123',
            upload_url: 'https://storage.example.test/presigned/od_asset_123',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url === 'https://storage.example.test/presigned/od_asset_123' && method === 'PUT') {
        // CRITICAL security invariant: presigned PUT must NEVER include Authorization header!
        assert.equal(hdrs.authorization, undefined);
        return new Response(null, { status: 200 });
      }

      if (url === 'https://amr-api.open-design.ai/api/v1/media/uploads/od_asset_123/commit') {
        return new Response(JSON.stringify({ status: 'ready', asset_id: 'od_asset_123' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url === 'https://amr-api.open-design.ai/api/v1/media/images/edits') {
        return new Response(JSON.stringify({ task_id: 'img_task_99' }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url === 'https://amr-api.open-design.ai/api/v1/media/videos/tasks') {
        return new Response(JSON.stringify({ task_id: 'vid_task_77' }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url === 'https://amr-api.open-design.ai/api/v1/media/videos/tasks/vid_task_77') {
        return new Response(JSON.stringify({ task_id: 'vid_task_77', status: 'succeeded' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url === 'https://amr-api.open-design.ai/api/v1/media/videos/tasks/vid_task_77/content') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://cdn-signed.example.test/videos/vid_task_77.mp4' },
        });
      }

      if (url === 'https://cdn-signed.example.test/videos/vid_task_77.mp4') {
        // CRITICAL security invariant: redirected signed download MUST NOT receive Authorization header!
        assert.equal(hdrs.authorization, undefined);
        return new Response(new Uint8Array(sampleMp4), {
          status: 200,
          headers: { 'Content-Type': 'video/mp4' },
        });
      }

      return new Response(JSON.stringify({ error: { code: 'not_found' } }), { status: 404 });
    };

    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr-api.open-design.ai',
      linkUrl: 'https://amr-link.open-design.ai',
      s2sApiKey: 'test-s2s-service-key',
      billingSyncEnabled: false,
      fetcher: mockFetcher,
    });

    const ctx = {
      workspaceId: randomUUID(),
      externalWorkspaceId: 'vela-ws-88',
      externalUserId: 'vela-user-55',
      appUserId: 'app-user-55',
      amrWorkspaceMemberId: 'mem-88',
      amrWorkspaceRole: 'owner' as const,
      amrWorkspaceLifecycleState: 'active',
      idempotencyKey: 'idem-job-1',
    };

    // 1. Model catalog discovery (requests include_audio=true and maps live speech + music + sfx without unsupported kinds)
    const models = await gateway.listMediaModels(ctx);
    assert.ok(models.some((m) => m.id === 'opendesign:wan-2.7'));
    assert.ok(models.some((m) => m.id === 'opendesign:flux-pro' && m.supportsImageReference === true));
    assert.ok(models.some((m) => m.id === 'opendesign:elevenlabs-v3' && m.modality === 'audio' && m.mode === 'text-to-speech' && m.source === 'live'));
    assert.ok(models.some((m) => m.id === 'opendesign:elevenlabs-music-v2' && m.modality === 'audio' && m.mode === 'text-to-audio' && m.source === 'live'));
    assert.ok(models.some((m) => m.id === 'opendesign:elevenlabs-sound-v3' && m.modality === 'audio' && m.mode === 'text-to-audio' && m.audioKind === 'sfx' && m.source === 'live'));
    assert.equal(models.some((m) => m.modelId === 'audio-kind-unsupported'), false);
    assert.equal(calls[0].headers.authorization, undefined);
    assert.equal(calls[0].headers['x-internal-token'], 'test-s2s-service-key');
    assert.equal(calls[0].headers['x-workspace-team-id'], 'vela-ws-88');
    assert.equal(calls[0].headers['x-workspace-member-id'], 'mem-88');
    assert.equal(calls[0].headers['x-workspace-role'], 'owner');
    assert.equal(calls[0].headers['x-workspace-lifecycle-state'], 'active');
    assert.equal(calls[0].headers['x-vela-workspace-id'], 'vela-ws-88');

    // 2. 3-step reference upload
    const refBytes = generateDeterministicPng('ref-s2s');
    const uploaded = await gateway.uploadReference(ctx, {
      bytes: refBytes,
      mimeType: 'image/png',
      idempotencyKey: 'upload-1',
    });
    assert.equal(uploaded.remoteAssetId, 'od_asset_123');
    assert.equal(calls[1].headers['idempotency-key'], 'upload-1-upload');
    assert.equal(calls[3].headers['idempotency-key'], 'upload-1-commit');

    // 3. Image edit with paired aspect_ratio + resolution -> wire output object
    const imgSubmitted = await gateway.submitTask(ctx, {
      jobId: 'job-edit-1',
      modality: 'image',
      mode: 'text-to-image',
      modelId: 'flux-pro',
      prompt: 'make it golden hour',
      parameters: { aspect_ratio: '16:9', resolution: '1K' },
      inputs: [{ remoteAssetId: 'od_asset_123' }],
    });
    assert.equal(imgSubmitted.remoteTaskId, 'img_task_99');
    const editCall = calls.find((c) => c.method === 'POST' && c.url.endsWith('/images/edits'));
    assert.ok(editCall?.body, 'expected POST /images/edits call');
    const editPayload = JSON.parse(editCall.body) as { output?: { aspect_ratio: string; resolution: string }; images?: string[] };
    assert.deepEqual(editPayload.output, { aspect_ratio: '16:9', resolution: '1K' });
    assert.deepEqual(editPayload.images, ['od_asset_123']);

    // 4. Video submit -> poll -> /content 302 credential-free download
    const vidSubmitted = await gateway.submitTask(ctx, {
      jobId: 'job-vid-s2s',
      modality: 'video',
      mode: 'text-to-video',
      modelId: 'wan-2.7',
      prompt: 'cinematic glide',
      parameters: {},
      inputs: [{ remoteAssetId: 'od_asset_123', role: 'first_frame' }],
    });
    assert.equal(vidSubmitted.remoteTaskId, 'vid_task_77');
    const polled = await gateway.pollTask(ctx, { modality: 'video', remoteTaskId: 'vid_task_77' });
    assert.equal(polled.status, 'succeeded');
    const downloaded = await streamToBuffer(await gateway.downloadOutput(ctx, polled.outputs![0]));
    assert.deepEqual(downloaded, sampleMp4);
    for (const call of calls) {
      const jobId = call.method === 'POST' && call.url.endsWith('/images/edits') ? 'job-edit-1'
        : call.method === 'POST' && call.url.endsWith('/videos/tasks') ? 'job-vid-s2s' : undefined;
      assert.equal(call.headers['x-openmotion-job-id'], jobId);
      assert.equal(call.headers['x-source-product'], jobId ? call.headers['x-amr-client-source'] : undefined);
      if (jobId) assert.equal(call.headers['idempotency-key'], ctx.idempotencyKey);
    }

    // 5. Billing sync disabled by default (no upstream call)
    const billing = await gateway.getBillingSummary(ctx);
    assert.equal(billing.unavailable, true);

    // 6. ASR without OPENDESIGN_ASR_URL returns explicit FEATURE_DEFERRED_P2 (501)
    await assert.rejects(
      () => gateway.transcribeAudio(ctx, { audioWav: generateDeterministicWav('asr') }),
      (err: unknown) => isCloudError(err) && err.code === 'FEATURE_DEFERRED_P2' && err.status === 501,
    );
  });

  it('keeps custom gateway task submissions on the existing idempotency protocol', async () => {
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://custom.example.test', linkUrl: 'https://link.example.test',
      fetcher: async (_url, init) => {
        const headers = new Headers(init?.headers);
        assert.equal(headers.get('idempotency-key'), 'retry-key');
        assert.equal(headers.has('x-openmotion-job-id'), false);
        assert.equal(headers.has('x-source-product'), false);
        return Response.json({ task_id: 'custom-task' });
      },
    });
    const result = await gateway.submitTask({ workspaceId: 'workspace', idempotencyKey: 'retry-key' }, {
      jobId: 'internal-job', modality: 'video', mode: 'text-to-video', modelId: 'video-model',
      prompt: 'Ocean waves', parameters: {}, inputs: [],
    });
    assert.equal(result.remoteTaskId, 'custom-task');
  });

  it('pollTask populates upstreamCode only from AMR error.code or error.status, never from synthesized defaults', async () => {
    const responses: Array<Record<string, unknown>> = [
      { status: 'failed', error: { message: 'Provider crashed without code' } },
      { status: 'cancelled' },
      { status: 'failed', error: { status: 503, message: 'Service unavailable' } },
      { status: 'failed', error: { code: 'provider_concurrency_exceeded', status: 429 } },
    ];
    let idx = 0;
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://api.example.test',
      linkUrl: 'https://link.example.test',
      fetcher: async () => Response.json(responses[idx++]!),
    });
    const ctx = { workspaceId: 'ws-poll-test' };

    const synthFailed = await gateway.pollTask(ctx, { modality: 'image', remoteTaskId: 'mit_1' });
    assert.equal(synthFailed.status, 'failed');
    assert.equal(synthFailed.error?.code, 'provider_error');
    assert.equal(synthFailed.error?.upstreamCode, undefined);

    const synthCancelled = await gateway.pollTask(ctx, { modality: 'image', remoteTaskId: 'mit_2' });
    assert.equal(synthCancelled.status, 'cancelled');
    assert.equal(synthCancelled.error?.code, 'cancelled');
    assert.equal(synthCancelled.error?.upstreamCode, undefined);

    const statusOnlyFailed = await gateway.pollTask(ctx, { modality: 'image', remoteTaskId: 'mit_3' });
    assert.equal(statusOnlyFailed.status, 'failed');
    assert.equal(statusOnlyFailed.error?.code, 'provider_error');
    assert.equal(statusOnlyFailed.error?.upstreamCode, 'http_503');

    const codedFailed = await gateway.pollTask(ctx, { modality: 'image', remoteTaskId: 'mit_4' });
    assert.equal(codedFailed.status, 'failed');
    assert.equal(codedFailed.error?.code, 'provider_concurrency_exceeded');
    assert.equal(codedFailed.error?.upstreamCode, 'provider_concurrency_exceeded');
  });

  it('fetches the media catalog without expand=schema, preserves actor scope, and surfaces HTTP errors', async () => {
    const calls: string[] = [];
    let status = 200;
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://api.example.test',
      linkUrl: 'https://link.example.test',
      internalToken: 'test-token',
      fetcher: async (input, init) => {
        const url = new URL(String(input));
        calls.push(url.search);
        const headers = new Headers(init?.headers);
        assert.equal(headers.get('x-internal-token'), 'test-token');
        assert.equal(headers.get('x-workspace-member-id'), 'member-a');
        if (status !== 200) return new Response(null, { status });
        return Response.json({ models: [{ model: 'elevenlabs-v3', kind: 'audio_speech' }] });
      },
    });
    const ctx = { workspaceId: randomUUID(), amrWorkspaceMemberId: 'member-a' };
    const [speech] = await gateway.listMediaModels(ctx);
    assert.deepEqual(calls, ['?include_audio=true']);
    assert.equal(speech.modelId, 'elevenlabs-v3');
    assert.ok((speech.generationOptions?.fields.find(field => field.key === 'voice')?.choices?.length ?? 0) > 0);
    calls.length = 0;
    status = 403;
    await assert.rejects(gateway.listMediaModels(ctx), (error: unknown) => error instanceof GatewayError && error.status === 403);
    assert.equal(calls.length, 1);
  });

  it('returns an honest empty catalog without fabricated fallback models, skips caching empty results, and scopes cache by actor', async () => {
    const store = new Map<string, string>();
    const deletedKeys: string[] = [];
    const cache = {
      async get(key: string) {
        return store.get(key) ?? null;
      },
      async set(key: string, value: string) {
        store.set(key, value);
      },
      async del(key: string) {
        deletedKeys.push(key);
        store.delete(key);
      },
    };

    let memberARequests = 0;
    let memberBRequests = 0;
    let grantMemberA = false;

    const mockFetcher: typeof fetch = async (input, init = {}) => {
      const url = String(input);
      assert.equal(url, 'https://amr-api.open-design.ai/api/v1/media/models?include_audio=true');
      const hdrs = new Headers(init.headers);
      const memberId = hdrs.get('x-workspace-member-id');
      if (memberId === 'mem-a') {
        memberARequests++;
        const models = grantMemberA
          ? [{ model: 'flux-pro', kind: 'image', enabled: true }]
          : [];
        return new Response(JSON.stringify({ models }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      memberBRequests++;
      return new Response(
        JSON.stringify({ models: [{ model: 'wan-2.7', kind: 'video', enabled: true }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr-api.open-design.ai',
      linkUrl: 'https://amr-link.open-design.ai',
      internalToken: 'test-token',
      billingSyncEnabled: false,
      fetcher: mockFetcher,
      cache,
    });

    const ctxA = {
      workspaceId: randomUUID(),
      externalWorkspaceId: 'ws-shared',
      appUserId: 'app-user-a',
      amrWorkspaceMemberId: 'mem-a',
    };
    const ctxB = {
      workspaceId: ctxA.workspaceId,
      externalWorkspaceId: 'ws-shared',
      appUserId: 'app-user-b',
      amrWorkspaceMemberId: 'mem-b',
    };

    // Member A initially receives 0 models: MUST be empty (no fabricated fallback) and NOT cached.
    const emptyModels = await gateway.listMediaModels(ctxA);
    assert.deepEqual(emptyModels, []);
    assert.equal(memberARequests, 1);
    assert.equal(store.size, 0);
    assert.equal(deletedKeys.length, 1);

    // Member B in the same external workspace has its own isolated cache entry.
    const memberBModels = await gateway.listMediaModels(ctxB);
    assert.deepEqual(
      memberBModels.map((m) => m.id),
      ['opendesign:wan-2.7'],
    );
    assert.equal(memberBRequests, 1);
    // Second call for Member B hits cache.
    await gateway.listMediaModels(ctxB);
    assert.equal(memberBRequests, 1);

    // After Member A upgrades, the next call re-fetches immediately (empty catalog was never cached).
    grantMemberA = true;
    const upgradedModels = await gateway.listMediaModels(ctxA);
    assert.deepEqual(
      upgradedModels.map((m) => m.id),
      ['opendesign:flux-pro'],
    );
    assert.equal(memberARequests, 2);
  });

  it('hydrates live image model metadata before validation for Seedream 5.5, Seedream 5.0 Flash, GPT Image 2.6 Flare, and Sunburst across generate/edit/remove-bg/relight (OPEND-6733)', async () => {
    const store = new Map<string, string>();
    const cache = {
      async get(key: string) {
        return store.get(key) ?? null;
      },
      async set(key: string, value: string) {
        store.set(key, value);
      },
      async del(key: string) {
        store.delete(key);
      },
    };

    const catalogModels = [
      {
        model: 'seedream-5.5',
        label: 'Seedream 5.5',
        kind: 'image',
        enabled: true,
        capabilities: {
          edits: true,
          max_input_images: 4,
          sizes: { values: ['1K', '2K'], default: '1K' },
          profiles: {
            generations: {
              profiles: [
                { aspect_ratio: '1:1', resolution: '1K' },
                { aspect_ratio: '1:1', resolution: '2K' },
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
        },
      },
      {
        model: 'seedream-5.0-flash',
        label: 'Seedream 5.0 Flash',
        kind: 'image',
        enabled: true,
        capabilities: {
          edits: true,
          max_input_images: 10,
          sizes: { values: ['1K', '1.5K', '2K'], default: '1K' },
          profiles: {
            generations: {
              profiles: [
                { aspect_ratio: '1:1', resolution: '2K' },
                { aspect_ratio: '16:9', resolution: '2K' },
                { aspect_ratio: '9:16', resolution: '1.5K' },
              ],
              default: { aspect_ratio: '1:1', resolution: '2K' },
            },
            edits: {
              profiles: [
                { aspect_ratio: '1:1', resolution: '2K' },
                { aspect_ratio: '4:3', resolution: '2K' },
              ],
              default: { aspect_ratio: '1:1', resolution: '2K' },
            },
          },
        },
      },
      {
        model: 'gpt-image-2.6-flare',
        label: 'GPT Image 2.6 Flare',
        kind: 'image',
        enabled: true,
        capabilities: {
          edits: true,
          max_input_images: 16,
          quality: { values: ['high', 'low', 'medium'], default: 'low' },
          profiles: {
            generations: {
              profiles: [
                { aspect_ratio: '1:1', resolution: '1K' },
                { aspect_ratio: '4:3', resolution: '2K' },
              ],
              default: { aspect_ratio: '1:1', resolution: '1K' },
            },
            edits: {
              profiles: [
                { aspect_ratio: '1:1', resolution: '1K' },
                { aspect_ratio: '4:3', resolution: '2K' },
              ],
              default: { aspect_ratio: '1:1', resolution: '1K' },
            },
          },
        },
      },
      {
        model: 'gpt-image-2.6-sunburst',
        label: 'GPT Image 2.6 Sunburst',
        kind: 'image',
        enabled: true,
        capabilities: {
          edits: true,
          max_input_images: 16,
          quality: { values: ['high', 'low', 'medium'], default: 'low' },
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
        },
      },
    ];

    let catalogFetches = 0;
    const submittedCalls: Array<{ url: string; headers: Record<string, string>; payload: Record<string, unknown> }> = [];
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr.example.test',
      linkUrl: 'https://link.example.test',
      internalToken: 'test-token',
      cache,
      retryBaseDelayMs: 1,
      fetcher: async (input, init = {}) => {
        const url = String(input);
        const headers = Object.fromEntries(new Headers(init.headers).entries());
        if (url.endsWith('/api/v1/media/models?include_audio=true')) {
          catalogFetches += 1;
          assert.equal(headers['x-workspace-team-id'], 'ws-ext-6733');
          assert.equal(headers['x-workspace-member-id'], 'mem-6733');
          return Response.json({ models: catalogModels });
        }
        const payload = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        submittedCalls.push({ url, headers, payload });
        return Response.json({ task_id: `task_${submittedCalls.length}` }, { status: 202 });
      },
    });

    const ctx = {
      workspaceId: randomUUID(),
      externalWorkspaceId: 'ws-ext-6733',
      appUserId: 'app-user-6733',
      amrWorkspaceMemberId: 'mem-6733',
      amrWorkspaceRole: 'owner' as const,
      amrWorkspaceLifecycleState: 'active',
    };

    // 1. Text-to-image across all 4 models (no input.model passed — mirrors cloud worker).
    await gateway.submitTask(ctx, {
      jobId: 'job-s55-gen',
      modality: 'image',
      mode: 'text-to-image',
      modelId: 'seedream-5.5',
      prompt: 'A red ceramic mug',
      parameters: { aspect_ratio: '1:1', resolution: '1K' },
      inputs: [],
    });
    await gateway.submitTask(ctx, {
      jobId: 'job-s50f-gen',
      modality: 'image',
      mode: 'text-to-image',
      modelId: 'seedream-5.0-flash',
      prompt: 'A red ceramic mug',
      parameters: { aspect_ratio: '1:1', resolution: '2K' },
      inputs: [],
    });
    await gateway.submitTask(ctx, {
      jobId: 'job-flare-gen',
      modality: 'image',
      mode: 'text-to-image',
      modelId: 'gpt-image-2.6-flare',
      prompt: 'A red ceramic mug',
      // Default aspect_ratio alone auto-completes resolution from hydrated profiles.
      parameters: { aspect_ratio: '1:1', quality: 'medium' },
      inputs: [],
    });
    await gateway.submitTask(ctx, {
      jobId: 'job-sunburst-gen',
      modality: 'image',
      mode: 'text-to-image',
      modelId: 'gpt-image-2.6-sunburst',
      prompt: 'A red ceramic mug',
      parameters: { aspect_ratio: '16:9', resolution: '2K', quality: 'high' },
      inputs: [],
    });

    // 2. Reference-image editing, background removal, and relighting paths.
    await gateway.submitTask(ctx, {
      jobId: 'job-s55-edit',
      modality: 'image',
      mode: 'text-to-image',
      modelId: 'seedream-5.5',
      prompt: 'Change mug color to blue',
      parameters: { aspect_ratio: '16:9', resolution: '2K' },
      inputs: [{ remoteAssetId: 'ref_mug_1' }],
    });
    await gateway.submitTask(ctx, {
      jobId: 'job-s50f-edit',
      modality: 'image',
      mode: 'text-to-image',
      modelId: 'seedream-5.0-flash',
      prompt: 'Place mug on oak desk',
      parameters: { aspect_ratio: '4:3', resolution: '2K' },
      inputs: [{ remoteAssetId: 'ref_mug_1' }],
    });
    await gateway.submitTask(ctx, {
      jobId: 'job-sunburst-remove-bg',
      modality: 'image',
      mode: 'text-to-image',
      modelId: 'gpt-image-2.6-sunburst',
      prompt: 'Remove the entire background onto a transparent PNG',
      parameters: { aspect_ratio: '1:1', resolution: '1K', background: 'transparent', quality: 'low' },
      inputs: [{ remoteAssetId: 'ref_mug_1' }],
    });
    await gateway.submitTask(ctx, {
      jobId: 'job-flare-relight',
      modality: 'image',
      mode: 'text-to-image',
      modelId: 'gpt-image-2.6-flare',
      prompt: 'Relight this image with warm golden hour rim light',
      parameters: { aspect_ratio: '4:3', resolution: '2K', quality: 'high' },
      inputs: [{ remoteAssetId: 'ref_mug_1' }],
    });

    // Catalog was hydrated once and served from workspace/actor cache thereafter.
    assert.equal(catalogFetches, 1);
    assert.equal(submittedCalls.length, 8);

    assert.equal(submittedCalls[0].url, 'https://amr.example.test/api/v1/media/images/generations');
    assert.deepEqual(submittedCalls[0].payload.output, { aspect_ratio: '1:1', resolution: '1K' });
    assert.equal(submittedCalls[0].payload.aspect_ratio, undefined);
    assert.equal(submittedCalls[0].payload.resolution, undefined);

    assert.equal(submittedCalls[1].url, 'https://amr.example.test/api/v1/media/images/generations');
    assert.deepEqual(submittedCalls[1].payload.output, { aspect_ratio: '1:1', resolution: '2K' });

    assert.equal(submittedCalls[2].url, 'https://amr.example.test/api/v1/media/images/generations');
    assert.deepEqual(submittedCalls[2].payload.output, { aspect_ratio: '1:1', resolution: '1K' });
    assert.equal(submittedCalls[2].payload.quality, 'medium');

    assert.equal(submittedCalls[3].url, 'https://amr.example.test/api/v1/media/images/generations');
    assert.deepEqual(submittedCalls[3].payload.output, { aspect_ratio: '16:9', resolution: '2K' });
    assert.equal(submittedCalls[3].payload.quality, 'high');

    assert.equal(submittedCalls[4].url, 'https://amr.example.test/api/v1/media/images/edits');
    assert.deepEqual(submittedCalls[4].payload.output, { aspect_ratio: '16:9', resolution: '2K' });
    assert.deepEqual(submittedCalls[4].payload.images, ['ref_mug_1']);

    assert.equal(submittedCalls[5].url, 'https://amr.example.test/api/v1/media/images/edits');
    assert.deepEqual(submittedCalls[5].payload.output, { aspect_ratio: '4:3', resolution: '2K' });
    assert.deepEqual(submittedCalls[5].payload.images, ['ref_mug_1']);

    assert.equal(submittedCalls[6].url, 'https://amr.example.test/api/v1/media/images/edits');
    assert.deepEqual(submittedCalls[6].payload.output, { aspect_ratio: '1:1', resolution: '1K' });
    assert.equal(submittedCalls[6].payload.background, 'transparent');
    assert.equal(submittedCalls[6].payload.quality, 'low');
    assert.deepEqual(submittedCalls[6].payload.images, ['ref_mug_1']);

    assert.equal(submittedCalls[7].url, 'https://amr.example.test/api/v1/media/images/edits');
    assert.deepEqual(submittedCalls[7].payload.output, { aspect_ratio: '4:3', resolution: '2K' });
    assert.equal(submittedCalls[7].payload.quality, 'high');
    assert.deepEqual(submittedCalls[7].payload.images, ['ref_mug_1']);

    // 3. Invalid aspect_ratio / resolution combinations fail fast BEFORE sending any POST.
    const callsBeforeInvalid = submittedCalls.length;
    await assert.rejects(
      () =>
        gateway.submitTask(ctx, {
          jobId: 'job-invalid-pair',
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'seedream-5.5',
          prompt: 'Mug',
          parameters: { aspect_ratio: '16:9', resolution: '1K' },
          inputs: [],
        }),
      (err: unknown) =>
        err instanceof GatewayError &&
        err.code === 'invalid_request' &&
        err.retryable === false &&
        /Resolution 1K is not available for aspect ratio 16:9/.test(err.message),
    );
    await assert.rejects(
      () =>
        gateway.submitTask(ctx, {
          jobId: 'job-invalid-ratio',
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'gpt-image-2.6-sunburst',
          prompt: 'Mug',
          parameters: { aspect_ratio: '21:9', resolution: '2K' },
          inputs: [],
        }),
      (err: unknown) =>
        err instanceof GatewayError &&
        err.code === 'invalid_request' &&
        err.retryable === false &&
        /Aspect ratio 21:9 is not available/.test(err.message),
    );
    // Edit profile restriction: seedream-5.5 edits allow 1:1/1K and 16:9/2K, NOT 1:1/2K (generation-only).
    await assert.rejects(
      () =>
        gateway.submitTask(ctx, {
          jobId: 'job-invalid-edit-pair',
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'seedream-5.5',
          prompt: 'Edit mug',
          parameters: { aspect_ratio: '1:1', resolution: '2K' },
          inputs: [{ remoteAssetId: 'ref_mug_1' }],
        }),
      (err: unknown) =>
        err instanceof GatewayError &&
        err.code === 'invalid_request' &&
        err.retryable === false &&
        /Resolution 2K is not available for aspect ratio 1:1/.test(err.message),
    );
    assert.equal(submittedCalls.length, callsBeforeInvalid);
  });

  it('handles catalog miss with single refresh, live-snapshot dedup, transient retryable failures, unavailable errors, and genuine fixed-size models (OPEND-6733)', async () => {
    const store = new Map<string, string>();
    let failCacheReads = false;
    let failCacheWrites = false;
    const cache = {
      async get(key: string) {
        if (failCacheReads) throw new Error('redis read unavailable');
        return store.get(key) ?? null;
      },
      async set(key: string, value: string) {
        if (failCacheWrites) throw new Error('redis write unavailable');
        store.set(key, value);
      },
      async del(key: string) {
        store.delete(key);
      },
    };

    const ctx = {
      workspaceId: randomUUID(),
      externalWorkspaceId: 'ws-miss-6733',
      appUserId: 'user-miss-6733',
    };

    // 1. Stale cache miss -> single refresh retry finds newly added model and succeeds.
    const cacheKey = `om:gateway:models:${ctx.externalWorkspaceId}:${ctx.appUserId}`;
    store.set(
      cacheKey,
      JSON.stringify([
        {
          id: 'opendesign:other-image',
          provider: 'opendesign',
          modelId: 'other-image',
          label: 'Other Image',
          modality: 'image',
          mode: 'text-to-image',
          source: 'live',
        },
        // Same modelId with wrong modality MUST NOT satisfy image lookup.
        {
          id: 'opendesign:seedream-5.5',
          provider: 'opendesign',
          modelId: 'seedream-5.5',
          label: 'Wrong Modality',
          modality: 'video',
          mode: 'text-to-video',
          source: 'live',
        },
      ]),
    );

    let catalogGetCount = 0;
    let postCount = 0;
    let catalogMode:
      | 'refreshed-found'
      | 'still-missing'
      | 'http-503'
      | 'network-error'
      | 'cert-error'
      | 'fixed-size' = 'refreshed-found';

    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr.example.test',
      linkUrl: 'https://link.example.test',
      internalToken: 'test-token',
      cache,
      retryBaseDelayMs: 1,
      fetcher: async (input, init = {}) => {
        const url = String(input);
        if (url.endsWith('/api/v1/media/models?include_audio=true')) {
          catalogGetCount += 1;
          if (catalogMode === 'http-503') {
            return new Response(JSON.stringify({ error: { code: 'service_unavailable' } }), { status: 503 });
          }
          if (catalogMode === 'network-error') {
            throw new TypeError('fetch failed');
          }
          if (catalogMode === 'cert-error') {
            throw Object.assign(new Error('certificate has expired'), { code: 'CERT_HAS_EXPIRED' });
          }
          if (catalogMode === 'still-missing') {
            return Response.json({
              models: [{ model: 'other-image', kind: 'image', enabled: true }],
            });
          }
          if (catalogMode === 'fixed-size') {
            return Response.json({
              models: [
                {
                  model: 'seedream-5.5',
                  kind: 'image',
                  enabled: true,
                  capabilities: {
                    edits: true,
                    max_input_images: 1,
                    sizes: { values: ['1K', '2K'], default: '1K' },
                    profiles: {
                      generations: {
                        profiles: [
                          { aspect_ratio: '1:1', resolution: '1K' },
                          { aspect_ratio: '1:1', resolution: '2K' },
                        ],
                        default: { aspect_ratio: '1:1', resolution: '1K' },
                        legacyAliases: {
                          '1K': { aspect_ratio: '1:1', resolution: '1K' },
                          '2K': { aspect_ratio: '1:1', resolution: '2K' },
                        },
                      },
                    },
                  },
                },
                {
                  model: 'gpt-image-2.6-flare',
                  kind: 'image',
                  enabled: true,
                  capabilities: {
                    edits: true,
                    max_input_images: 16,
                    sizes: { values: [], default: null },
                    quality: { values: ['high', 'low', 'medium'], default: 'low' },
                  },
                },
              ],
            });
          }
          return Response.json({
            models: [
              {
                model: 'seedream-5.5',
                kind: 'image',
                enabled: true,
                capabilities: {
                  edits: true,
                  profiles: {
                    generations: {
                      profiles: [
                        { aspect_ratio: '1:1', resolution: '1K' },
                        { aspect_ratio: '16:9', resolution: '2K' },
                      ],
                      default: { aspect_ratio: '1:1', resolution: '1K' },
                    },
                  },
                },
              },
            ],
          });
        }
        postCount += 1;
        return Response.json({ task_id: `task_${postCount}`, received: JSON.parse(String(init.body ?? '{}')) }, { status: 202 });
      },
    });

    const refreshedRes = await gateway.submitTask(ctx, {
      jobId: 'job-refresh-ok',
      modality: 'image',
      mode: 'text-to-image',
      modelId: 'seedream-5.5',
      prompt: 'Fresh model',
      parameters: { aspect_ratio: '16:9', resolution: '2K' },
      inputs: [],
    });
    assert.equal(refreshedRes.remoteTaskId, 'task_1');
    assert.equal(catalogGetCount, 1, 'stale cache miss should trigger exactly one refresh fetch');
    assert.equal(postCount, 1);

    // 2. Post-refresh missing model returns clear non-retryable model_unavailable error.
    catalogGetCount = 0;
    catalogMode = 'still-missing';
    await assert.rejects(
      () =>
        gateway.submitTask(ctx, {
          jobId: 'job-missing',
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'retired-image-model',
          prompt: 'Missing model',
          parameters: { aspect_ratio: '1:1', resolution: '1K' },
          inputs: [],
        }),
      (err: unknown) =>
        err instanceof GatewayError &&
        err.code === 'model_unavailable' &&
        err.status === 400 &&
        err.retryable === false &&
        /opendesign:retired-image-model/.test(err.message),
    );
    assert.equal(catalogGetCount, 1, 'cached catalog miss should refresh once before failing unavailable');
    assert.equal(postCount, 1, 'must not POST paid task when model is unavailable');

    // 2b. Uncached live catalog miss skips redundant second live GET (live-snapshot guard).
    store.clear();
    catalogGetCount = 0;
    await assert.rejects(
      () =>
        gateway.submitTask(ctx, {
          jobId: 'job-missing-live',
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'retired-image-model',
          prompt: 'Missing from live catalog',
          parameters: { aspect_ratio: '1:1', resolution: '1K' },
          inputs: [],
        }),
      (err: unknown) =>
        err instanceof GatewayError &&
        err.code === 'model_unavailable' &&
        err.status === 400 &&
        err.retryable === false,
    );
    assert.equal(catalogGetCount, 1, 'already-live catalog miss must not issue a redundant second GET');
    assert.equal(postCount, 1);

    // 3. Transient HTTP 503 during catalog refresh returns a retryable error (not model_unavailable).
    catalogMode = 'http-503';
    await assert.rejects(
      () =>
        gateway.submitTask(ctx, {
          jobId: 'job-503',
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'missing-triggers-refresh',
          prompt: 'Transient 503',
          parameters: { aspect_ratio: '1:1', resolution: '1K' },
          inputs: [],
        }),
      (err: unknown) => err instanceof GatewayError && err.status === 503 && err.retryable === true,
    );
    assert.equal(postCount, 1);

    // 4. Transient network failure on uncached catalog load returns a retryable error; permanent TLS cert error stays non-retryable.
    store.clear();
    catalogMode = 'network-error';
    await assert.rejects(
      () =>
        gateway.submitTask(ctx, {
          jobId: 'job-net-err',
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'seedream-5.5',
          prompt: 'Transient network failure',
          parameters: { aspect_ratio: '1:1', resolution: '1K' },
          inputs: [],
        }),
      (err: unknown) => err instanceof GatewayError && err.code === 'provider_error' && err.retryable === true,
    );
    catalogMode = 'cert-error';
    await assert.rejects(
      () =>
        gateway.submitTask(ctx, {
          jobId: 'job-cert-err',
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'seedream-5.5',
          prompt: 'Permanent TLS cert failure',
          parameters: { aspect_ratio: '1:1', resolution: '1K' },
          inputs: [],
        }),
      (err: unknown) => err instanceof GatewayError && err.code === 'provider_error' && err.retryable === false,
    );
    assert.equal(postCount, 1);

    // 4b. Best-effort cache read/write errors fall back to live discovery without breaking submission.
    store.clear();
    catalogMode = 'refreshed-found';
    failCacheReads = true;
    failCacheWrites = true;
    const cacheFailureOk = await gateway.submitTask(ctx, {
      jobId: 'job-cache-resilient',
      modality: 'image',
      mode: 'text-to-image',
      modelId: 'seedream-5.5',
      prompt: 'Resilient to Redis outage',
      parameters: { aspect_ratio: '16:9', resolution: '2K' },
      inputs: [],
    });
    failCacheReads = false;
    failCacheWrites = false;
    assert.equal(cacheFailureOk.remoteTaskId, 'task_2');
    assert.equal(postCount, 2);

    // 5. Genuine fixed-size models (no multi-ratio profiles) remain strictly validated.
    store.clear();
    catalogMode = 'fixed-size';
    await assert.rejects(
      () =>
        gateway.submitTask(ctx, {
          jobId: 'job-fixed-seedream-bad',
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'seedream-5.5',
          prompt: 'Fixed seedream rejected ratio',
          parameters: { aspect_ratio: '16:9', resolution: '2K' },
          inputs: [],
        }),
      (err: unknown) =>
        err instanceof GatewayError &&
        err.code === 'invalid_request' &&
        err.retryable === false &&
        /does not support aspect_ratio, resolution\. Supported parameters: size \(1K\|2K\)/.test(err.message),
    );
    await assert.rejects(
      () =>
        gateway.submitTask(ctx, {
          jobId: 'job-fixed-flare-bad',
          modality: 'image',
          mode: 'text-to-image',
          modelId: 'gpt-image-2.6-flare',
          prompt: 'Fixed flare rejected ratio',
          parameters: { aspect_ratio: '1:1', resolution: '1K' },
          inputs: [],
        }),
      (err: unknown) =>
        err instanceof GatewayError &&
        err.code === 'invalid_request' &&
        err.retryable === false &&
        /does not support aspect_ratio, resolution\. Supported parameters: quality/.test(err.message),
    );
    assert.equal(postCount, 2);

    // Valid fixed-size parameters for genuine fixed-size models succeed.
    const fixedSeedreamOk = await gateway.submitTask(ctx, {
      jobId: 'job-fixed-seedream-ok',
      modality: 'image',
      mode: 'text-to-image',
      modelId: 'seedream-5.5',
      prompt: 'Fixed seedream valid size',
      parameters: { size: '2K' },
      inputs: [],
    });
    assert.equal(fixedSeedreamOk.remoteTaskId, 'task_3');
    const fixedFlareOk = await gateway.submitTask(ctx, {
      jobId: 'job-fixed-flare-ok',
      modality: 'image',
      mode: 'text-to-image',
      modelId: 'gpt-image-2.6-flare',
      prompt: 'Fixed flare valid quality',
      parameters: { quality: 'high', background: 'transparent' },
      inputs: [{ remoteAssetId: 'ref_fixed_1' }],
    });
    assert.equal(fixedFlareOk.remoteTaskId, 'task_4');
  });

  it('retries wrapped HTTPS catalog timeouts and HTTP 408 reads while preserving caller cancellation and single-attempt paid POSTs (OPEND-6733)', async () => {
    // Helper mirroring Node https.request abort semantics: signal expiry rejects with
    // AbortError (code: ABORT_ERR) wrapping signal.reason (DOMException TimeoutError).
    const waitForSignalAbortAsNodeHttps = (signal?: AbortSignal | null) =>
      new Promise<Response>((_resolve, reject) => {
        const makeNodeHttpsAbort = () =>
          Object.assign(new Error('The operation was aborted', { cause: signal?.reason }), {
            name: 'AbortError',
            code: 'ABORT_ERR',
          });
        if (signal?.aborted) {
          reject(makeNodeHttpsAbort());
          return;
        }
        signal?.addEventListener('abort', () => reject(makeNodeHttpsAbort()), { once: true });
      });

    const seedreamCatalog = {
      models: [
        {
          model: 'seedream-5.5',
          label: 'Seedream 5.5',
          kind: 'image',
          enabled: true,
          capabilities: {
            edits: true,
            profiles: {
              generations: {
                profiles: [
                  { aspect_ratio: '1:1', resolution: '1K' },
                  { aspect_ratio: '16:9', resolution: '2K' },
                ],
                default: { aspect_ratio: '1:1', resolution: '1K' },
              },
            },
          },
        },
      ],
    };

    // 1. Single stalled catalog GET past requestTimeoutMs retries and succeeds on attempt 2.
    let transientAttempts = 0;
    let transientPosts = 0;
    const callerActive = new AbortController();
    const recoveringGateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr.example.test',
      linkUrl: 'https://link.example.test',
      internalToken: 'test-token',
      requestTimeoutMs: 25,
      retryBaseDelayMs: 1,
      fetcher: async (input, init = {}) => {
        const url = String(input);
        if (url.endsWith('/api/v1/media/models?include_audio=true')) {
          transientAttempts += 1;
          if (transientAttempts === 1) {
            return waitForSignalAbortAsNodeHttps(init.signal);
          }
          return Response.json(seedreamCatalog);
        }
        transientPosts += 1;
        return Response.json({ task_id: 'task_after_timeout_retry' }, { status: 202 });
      },
    });

    const recovered = await recoveringGateway.submitTask(
      { workspaceId: randomUUID(), externalWorkspaceId: 'ws-timeout-ok', appUserId: 'user-timeout-ok', signal: callerActive.signal },
      {
        jobId: 'job-timeout-recover',
        modality: 'image',
        mode: 'text-to-image',
        modelId: 'seedream-5.5',
        prompt: 'A red ceramic mug',
        parameters: { aspect_ratio: '16:9', resolution: '2K' },
        inputs: [],
      },
    );
    assert.equal(recovered.remoteTaskId, 'task_after_timeout_retry');
    assert.equal(transientAttempts, 2, 'single wrapped HTTPS timeout should retry and recover');
    assert.equal(transientPosts, 1);

    // 2. Exhausted wrapped HTTPS catalog timeouts return retryable GatewayError (never raw ABORT_ERR).
    let exhaustedAttempts = 0;
    let exhaustedPosts = 0;
    const exhaustedGateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr.example.test',
      linkUrl: 'https://link.example.test',
      internalToken: 'test-token',
      requestTimeoutMs: 20,
      retryBaseDelayMs: 1,
      fetcher: async (input, init = {}) => {
        const url = String(input);
        if (url.endsWith('/api/v1/media/models?include_audio=true')) {
          exhaustedAttempts += 1;
          return waitForSignalAbortAsNodeHttps(init.signal);
        }
        exhaustedPosts += 1;
        return Response.json({ task_id: 'must_not_submit' }, { status: 202 });
      },
    });

    await assert.rejects(
      () =>
        exhaustedGateway.submitTask(
          { workspaceId: randomUUID(), externalWorkspaceId: 'ws-timeout-fail', appUserId: 'user-timeout-fail', signal: callerActive.signal },
          {
            jobId: 'job-timeout-exhausted',
            modality: 'image',
            mode: 'text-to-image',
            modelId: 'seedream-5.5',
            prompt: 'A red ceramic mug',
            parameters: { aspect_ratio: '16:9', resolution: '2K' },
            inputs: [],
          },
        ),
      (err: unknown) =>
        err instanceof GatewayError &&
        err.code === 'provider_error' &&
        err.status === 503 &&
        err.retryable === true,
    );
    assert.equal(exhaustedAttempts, 3, 'wrapped HTTPS timeout must be retried 3 times by retryRead');
    assert.equal(exhaustedPosts, 0, 'must not submit paid task when catalog hydration times out');

    // 3. Genuine caller cancellation during initial catalog hydration preserves cancellation without wrapping or retrying.
    const cancelInitController = new AbortController();
    const cancelInitGate = Promise.withResolvers<void>();
    let cancelInitPosts = 0;
    const cancelInitGateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr.example.test',
      linkUrl: 'https://link.example.test',
      internalToken: 'test-token',
      requestTimeoutMs: 5_000,
      retryBaseDelayMs: 1,
      fetcher: async (input) => {
        const url = String(input);
        if (url.endsWith('/api/v1/media/models?include_audio=true')) {
          queueMicrotask(() => cancelInitController.abort(new Error('COMMAND_CANCELLED')));
          await cancelInitGate.promise;
          return Response.json(seedreamCatalog);
        }
        cancelInitPosts += 1;
        return Response.json({ task_id: 'must_not_submit' }, { status: 202 });
      },
    });
    try {
      await assert.rejects(
        () =>
          cancelInitGateway.submitTask(
            { workspaceId: randomUUID(), externalWorkspaceId: 'ws-cancel-init', appUserId: 'user-cancel', signal: cancelInitController.signal },
            {
              jobId: 'job-cancel-init',
              modality: 'image',
              mode: 'text-to-image',
              modelId: 'seedream-5.5',
              prompt: 'Cancelled initial load',
              parameters: { aspect_ratio: '16:9', resolution: '2K' },
              inputs: [],
            },
          ),
        (err: unknown) => !(err instanceof GatewayError) && err instanceof Error && err.message === 'COMMAND_CANCELLED',
      );
      assert.equal(cancelInitPosts, 0);
    } finally {
      cancelInitGate.resolve();
    }

    // 4. Genuine caller cancellation during cache-miss refresh stops immediately (1 refresh attempt, no retries).
    const cancelRefreshController = new AbortController();
    let refreshAttempts = 0;
    let cancelRefreshPosts = 0;
    const staleCacheStore = new Map<string, string>([
      [
        'om:gateway:models:ws-cancel-ref:user-cancel',
        JSON.stringify([
          {
            id: 'opendesign:other-model',
            provider: 'opendesign',
            modelId: 'other-model',
            label: 'Other',
            modality: 'image',
            mode: 'text-to-image',
            source: 'live',
          },
        ]),
      ],
    ]);
    const cancelRefreshGateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr.example.test',
      linkUrl: 'https://link.example.test',
      internalToken: 'test-token',
      requestTimeoutMs: 5_000,
      retryBaseDelayMs: 1,
      cache: {
        async get(key) { return staleCacheStore.get(key) ?? null; },
        async set(key, value) { staleCacheStore.set(key, value); },
        async del(key) { staleCacheStore.delete(key); },
      },
      fetcher: async (input, init = {}) => {
        const url = String(input);
        if (url.endsWith('/api/v1/media/models?include_audio=true')) {
          refreshAttempts += 1;
          queueMicrotask(() => cancelRefreshController.abort(new Error('COMMAND_CANCELLED')));
          return waitForSignalAbortAsNodeHttps(init.signal);
        }
        cancelRefreshPosts += 1;
        return Response.json({ task_id: 'must_not_submit' }, { status: 202 });
      },
    });
    await assert.rejects(
      () =>
        cancelRefreshGateway.submitTask(
          { workspaceId: randomUUID(), externalWorkspaceId: 'ws-cancel-ref', appUserId: 'user-cancel', signal: cancelRefreshController.signal },
          {
            jobId: 'job-cancel-refresh',
            modality: 'image',
            mode: 'text-to-image',
            modelId: 'seedream-5.5',
            prompt: 'Cancelled refresh load',
            parameters: { aspect_ratio: '16:9', resolution: '2K' },
            inputs: [],
          },
        ),
      (err: unknown) => !(err instanceof GatewayError) && err instanceof Error && err.name === 'AbortError',
    );
    assert.equal(refreshAttempts, 1, 'caller cancellation must not be retried by retryRead');
    assert.equal(cancelRefreshPosts, 0);

    // 5. HTTP 408 Request Timeout: transient on read-only catalog GET (retries & recovers or surfaces retryable 408),
    // but paid POST submission stays strictly single-attempt (never retried on HTTP 408).
    let http408CatalogAttempts = 0;
    let http408SubmitAttempts = 0;
    let http408Mode: 'recover' | 'exhaust-catalog' | 'submit-408' = 'recover';
    const http408Gateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr.example.test',
      linkUrl: 'https://link.example.test',
      internalToken: 'test-token',
      retryBaseDelayMs: 1,
      fetcher: async (input) => {
        const url = String(input);
        if (url.endsWith('/api/v1/media/models?include_audio=true')) {
          http408CatalogAttempts += 1;
          if (http408Mode === 'exhaust-catalog' || (http408Mode === 'recover' && http408CatalogAttempts === 1)) {
            return new Response('', { status: 408 });
          }
          return Response.json(seedreamCatalog);
        }
        http408SubmitAttempts += 1;
        if (http408Mode === 'submit-408') {
          return new Response('', { status: 408 });
        }
        return Response.json({ task_id: 'task_after_408_catalog_retry' }, { status: 202 });
      },
    });

    const recovered408 = await http408Gateway.submitTask(
      { workspaceId: randomUUID(), externalWorkspaceId: 'ws-408', appUserId: 'user-408' },
      {
        jobId: 'job-408-recover',
        modality: 'image',
        mode: 'text-to-image',
        modelId: 'seedream-5.5',
        prompt: 'Recover after catalog 408',
        parameters: { aspect_ratio: '16:9', resolution: '2K' },
        inputs: [],
      },
    );
    assert.equal(recovered408.remoteTaskId, 'task_after_408_catalog_retry');
    assert.equal(http408CatalogAttempts, 2);
    assert.equal(http408SubmitAttempts, 1);

    http408CatalogAttempts = 0;
    http408SubmitAttempts = 0;
    http408Mode = 'exhaust-catalog';
    await assert.rejects(
      () =>
        http408Gateway.submitTask(
          { workspaceId: randomUUID(), externalWorkspaceId: 'ws-408', appUserId: 'user-408' },
          {
            jobId: 'job-408-exhaust',
            modality: 'image',
            mode: 'text-to-image',
            modelId: 'seedream-5.5',
            prompt: 'Exhaust catalog 408',
            parameters: { aspect_ratio: '16:9', resolution: '2K' },
            inputs: [],
          },
        ),
      (err: unknown) =>
        err instanceof GatewayError &&
        err.code === 'upstream_timeout' &&
        err.status === 408 &&
        err.retryable === true,
    );
    assert.equal(http408CatalogAttempts, 3, 'catalog GET HTTP 408 must retry 3 times via retryRead');
    assert.equal(http408SubmitAttempts, 0);

    http408CatalogAttempts = 0;
    http408SubmitAttempts = 0;
    http408Mode = 'submit-408';
    await assert.rejects(
      () =>
        http408Gateway.submitTask(
          { workspaceId: randomUUID(), externalWorkspaceId: 'ws-408', appUserId: 'user-408' },
          {
            jobId: 'job-408-submit-once',
            modality: 'image',
            mode: 'text-to-image',
            modelId: 'seedream-5.5',
            prompt: 'Paid POST 408 must never retry',
            parameters: { aspect_ratio: '16:9', resolution: '2K' },
            inputs: [],
          },
        ),
      (err: unknown) =>
        err instanceof GatewayError &&
        err.code === 'upstream_timeout' &&
        err.status === 408 &&
        err.outcomeUnknown === true && err.retryable === false,
    );
    assert.equal(http408CatalogAttempts, 1);
    assert.equal(http408SubmitAttempts, 1, 'paid POST submission MUST remain strictly single-attempt on HTTP 408');
  });
});

describe('Hono Routes: /motion-api/models/* & /motion-api/account/*', () => {
  it('returns the signed-in image resolution cap for the requested model without caching account data', async () => {
    const config = makeGatewayConfig();
    const authStore = new InMemoryAuthStore();
    const { user, workspace } = authStore.seedWorkspace({ role: 'owner' });
    const session = await createBrowserSession(authStore, { userId: user.id, workspaceId: workspace.id });
    const gateway = createPlatformModelGateway(config);
    const app = new Hono<AuthEnv>();
    app.use('/motion-api/*', createAuthMiddleware({ config, store: authStore }));
    app.route('/motion-api/account', createAccountRoutes({ config, cloudTools: cloudPhase1Tools(config.APP_PUBLIC_ORIGIN), authStore, gateway }));

    const path = apiUrl('account/resolution-cap');
    assert.equal((await app.request(path)).status, 401);
    const limits = { default: '2K', models: { 'custom-image': '4K' } } as const;
    for (const [modelId, cap, unavailable, imageResolutionLimits] of [
      ['custom-image', '4K', false, limits],
      ['custom-image-xl', '2K', false, limits],
      ['', '2K', false, limits],
      ['custom-image', null, true, limits],
      ['gpt-image-2', null, false, undefined],
    ] as const) {
      gateway.getBillingSummary = async (ctx) => {
        assert.equal(ctx.workspaceId, workspace.id);
        return { plan: 'plus', mediaEntitlement: 'unknown', unavailable, imageResolutionLimits };
      };
      const response = await app.request(modelId ? path + '?modelId=' + modelId : path, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.token}` },
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      assert.equal(response.headers.get('vary'), 'Cookie, Authorization');
      assert.deepEqual(await response.json(), { cap });
    }
  });

  it('enforces RBAC + strict scope checks on model defaults and workspace switch', async () => {
    const config = makeGatewayConfig();
    const authStore = new InMemoryAuthStore();
    const ws1 = authStore.seedWorkspace({ role: 'owner', name: 'Studio Alpha' });
    const ws2 = authStore.seedWorkspace({ role: 'owner', name: 'Studio Beta' });
    // Grant ws1.user editor membership in ws2
    authStore.setRole(ws2.workspace.id, ws1.user.id, 'editor');
    const ws3 = authStore.seedWorkspace({ role: 'owner', name: 'Forbidden Studio' });

    const session = await createBrowserSession(authStore, {
      userId: ws1.user.id,
      workspaceId: ws1.workspace.id,
    });
    const restrictedOwnerPat = await createPat(
      authStore,
      {
        workspaceId: ws1.workspace.id,
        userId: ws1.user.id,
        role: 'owner',
        scopes: ['assets:read'],
        authMode: 'oidc',
        authMethod: 'session_cookie',
      },
      { name: 'Read Only Owner PAT' },
    );

    const gateway = createPlatformModelGateway(config);
    const app = new Hono<AuthEnv>();
    const authMw = createAuthMiddleware({ config, store: authStore });
    app.use('/motion-api/*', authMw);
    app.route('/motion-api/models', createModelRoutes({ gateway, authStore }));
    app.route('/motion-api/account', createAccountRoutes({ config, cloudTools: cloudPhase1Tools(config.APP_PUBLIC_ORIGIN), authStore, gateway }));

    // 1. Model catalog & status
    const catalogRes = await app.request('/motion-api/models', {
      headers: { Authorization: `Bearer ${restrictedOwnerPat.token}` },
    });
    assert.equal(catalogRes.status, 200);
    const catalogBody = (await catalogRes.json()) as { provider: string; models: unknown[] };
    assert.equal(catalogBody.provider, 'opendesign');
    assert.equal(catalogBody.models.length, 4);

    // 2. Removed BYOK providers return 404; opendesign reference returns guide
    const falRef = await app.request('/motion-api/models/providers/fal/reference', {
      headers: { Authorization: `Bearer ${restrictedOwnerPat.token}` },
    });
    assert.equal(falRef.status, 404);

    const odRef = await app.request('/motion-api/models/providers/opendesign/reference', {
      headers: { Authorization: `Bearer ${restrictedOwnerPat.token}` },
    });
    assert.equal(odRef.status, 200);

    // 3. PUT /motion-api/models/defaults rejects restricted owner PAT (403) and succeeds for full browser admin session
    const patPutRes = await app.request('/motion-api/models/defaults', {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${restrictedOwnerPat.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ image: 'opendesign:mock-image-1' }),
    });
    assert.equal(patPutRes.status, 403);

    const browserPutRes = await app.request('/motion-api/models/defaults', {
      method: 'PUT',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${session.token}`,
        Origin: 'https://motion.example.test',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ image: 'opendesign:mock-image-1', video: 'opendesign:mock-video-1' }),
    });
    assert.equal(browserPutRes.status, 200);
    const savedDefaults = (await browserPutRes.json()) as {
      defaults: { image: string; video: string };
    };
    assert.equal(savedDefaults.defaults.image, 'opendesign:mock-image-1');

    // 4. Account summary, integration discovery & workspace switch isolation
    const summaryRes = await app.request('/motion-api/account/summary', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.token}` },
    });
    assert.equal(summaryRes.status, 200);
    const summary = (await summaryRes.json()) as {
      activeWorkspace: { id: string };
      workspaces: Array<{ id: string }>;
    };
    assert.equal(summary.activeWorkspace.id, ws1.workspace.id);
    assert.equal(summary.workspaces.length, 2);

    const integrationRes = await app.request('/motion-api/account/integration', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.token}` },
    });
    assert.equal(integrationRes.status, 200);
    const integration = (await integrationRes.json()) as {
      transport: { type: string; url: string };
      tools: unknown[];
    };
    assert.equal(integration.transport.type, 'streamable-http');
    assert.equal(integration.transport.url, 'https://motion.example.test/mcp');
    assert.equal(integration.tools.length, 23);

    // Switching to non-member workspace ws3 is rejected with 403 WORKSPACE_FORBIDDEN
    const forbiddenSwitch = await app.request('/motion-api/account/workspaces/switch', {
      method: 'POST',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${session.token}`,
        Origin: 'https://motion.example.test',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ workspaceId: ws3.workspace.id }),
    });
    assert.equal(forbiddenSwitch.status, 403);

    // Switching to member workspace ws2 succeeds
    const okSwitch = await app.request('/motion-api/account/workspaces/switch', {
      method: 'POST',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${session.token}`,
        Origin: 'https://motion.example.test',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ workspaceId: ws2.workspace.id }),
    });
    assert.equal(okSwitch.status, 200);
    assert.equal(((await okSwitch.json()) as { activeWorkspace: { id: string } }).activeWorkspace.id, ws2.workspace.id);
  });

  it('reports unavailable status, honest reason, omits placeholder plan, and exposes availableModelCount=0 when upstream returns no models', async () => {
    const config = makeGatewayConfig({
      OPENDESIGN_CONSOLE_URL: 'https://console.example.test',
    });
    const authStore = new InMemoryAuthStore();
    const ws = authStore.seedWorkspace({ role: 'owner', name: 'Free Studio' });
    const session = await createBrowserSession(authStore, {
      userId: ws.user.id,
      workspaceId: ws.workspace.id,
    });

    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr-api.open-design.ai',
      linkUrl: 'https://amr-link.open-design.ai',
      internalToken: 'test-token',
      billingSyncEnabled: false,
      fetcher: async () =>
        new Response(JSON.stringify({ models: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });

    const app = new Hono<AuthEnv>();
    app.use('/motion-api/*', createAuthMiddleware({ config, store: authStore }));
    app.route(
      '/motion-api/models',
      createModelRoutes({ gateway, authStore, consoleUrl: config.OPENDESIGN_CONSOLE_URL }),
    );
    app.route('/motion-api/account', createAccountRoutes({ config, cloudTools: cloudPhase1Tools(config.APP_PUBLIC_ORIGIN), authStore, gateway }));

    const statusRes = await app.request('/motion-api/models/status', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.token}` },
    });
    assert.equal(statusRes.status, 200);
    // Signed-in answers carry per-user billing/defaults: shared caches must never reuse them.
    assert.equal(statusRes.headers.get('cache-control'), 'private, no-store');
    assert.equal(statusRes.headers.get('vary'), 'Cookie, Authorization');
    const statusBody = (await statusRes.json()) as {
      consoleUrl?: string;
      providers: Array<{ available: boolean; plan?: string; reason: string }>;
      capabilities: Array<{ available: boolean; modelIds: string[] }>;
    };
    assert.equal(statusBody.consoleUrl, 'https://console.example.test');
    assert.equal(statusBody.providers[0].available, false);
    assert.equal(statusBody.providers[0].plan, undefined);
    assert.match(statusBody.providers[0].reason, /No media models are currently available/i);
    assert.ok(statusBody.capabilities.every((cap) => !cap.available && cap.modelIds.length === 0));

    const summaryRes = await app.request('/motion-api/account/summary', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.token}` },
    });
    assert.equal(summaryRes.status, 200);
    const summaryBody = (await summaryRes.json()) as {
      billing: { unavailable?: boolean };
      modelGateway: { provider: string; mode: string; availableModelCount?: number };
    };
    assert.equal(summaryBody.billing.unavailable, true);
    assert.equal(summaryBody.modelGateway.availableModelCount, 0);

    // When billing is unavailable (not confirmed Free/Go), /models/catalog preserves the honest empty list.
    const unavailableCatalogRes = await app.request('/motion-api/models/catalog', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.token}` },
    });
    assert.equal(unavailableCatalogRes.status, 200);
    assert.equal(unavailableCatalogRes.headers.get('cache-control'), 'private, no-store');
    assert.equal(unavailableCatalogRes.headers.get('vary'), 'Cookie, Authorization');
    const unavailableCatalogBody = (await unavailableCatalogRes.json()) as { models: unknown[] };
    assert.equal(unavailableCatalogBody.models.length, 0);
  });

  it('serves built-in preview models on /models/catalog only for non-entitled workspaces and keeps IDs/caps aligned with shared tables', async () => {
    const { openDesignModels, openDesignImageReferenceCap } = await import('../../shared/opendesign-models.ts');
    const { modelReferenceLimit } = await import('../../shared/gateway.ts');
    type SharedModel = import('../../shared/gateway.ts').Model;
    const config = makeGatewayConfig({ OPENDESIGN_CONSOLE_URL: 'https://console.example.test' });
    const authStore = new InMemoryAuthStore();
    const freeWs = authStore.seedWorkspace({ role: 'owner', name: 'Free Workspace' });
    const plusWs = authStore.seedWorkspace({ role: 'owner', name: 'Plus Workspace' });
    const freeSession = await createBrowserSession(authStore, { userId: freeWs.user.id, workspaceId: freeWs.workspace.id });
    const plusSession = await createBrowserSession(authStore, { userId: plusWs.user.id, workspaceId: plusWs.workspace.id });

    const makeEmptyGateway = (plan: string, mediaEntitlement: 'included' | 'not-included') => {
      const base = new OpenDesignModelGateway({
        apiUrl: 'https://amr-api.open-design.ai',
        linkUrl: 'https://amr-link.open-design.ai',
        internalToken: 'test-token',
        billingSyncEnabled: false,
        fetcher: async () =>
          new Response(JSON.stringify({ models: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      });
      base.getBillingSummary = async () => ({
        plan,
        mediaEntitlement,
        hasBalance: mediaEntitlement === 'included',
      });
      return base;
    };

    const freeApp = new Hono<AuthEnv>();
    freeApp.use('/motion-api/*', createAuthMiddleware({ config, store: authStore }));
    freeApp.route('/motion-api/models', createModelRoutes({ gateway: makeEmptyGateway('free', 'not-included'), authStore }));

    const freeCatalogRes = await freeApp.request('/motion-api/models/catalog', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${freeSession.token}` },
    });
    assert.equal(freeCatalogRes.status, 200);
    const freeCatalogBody = (await freeCatalogRes.json()) as { models: SharedModel[] };
    assert.deepEqual(
      freeCatalogBody.models.map((m) => m.modelId),
      openDesignModels.map((m) => m.modelId),
    );
    assert.ok(freeCatalogBody.models.every((m) => m.source === 'builtin'));
    for (const model of freeCatalogBody.models) {
      const expectedCap = openDesignImageReferenceCap(model.modelId);
      if (expectedCap !== undefined) {
        assert.equal(modelReferenceLimit(model), expectedCap);
      }
      if (model.modality === 'video') {
        assert.ok(Array.isArray(model.nativeOptions?.ratios));
        assert.ok(model.generationOptions?.fields.some((f) => f.key === 'ratio'));
      }
    }

    const plusApp = new Hono<AuthEnv>();
    plusApp.use('/motion-api/*', createAuthMiddleware({ config, store: authStore }));
    plusApp.route('/motion-api/models', createModelRoutes({ gateway: makeEmptyGateway('plus', 'included'), authStore }));

    const plusCatalogRes = await plusApp.request('/motion-api/models/catalog', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${plusSession.token}` },
    });
    assert.equal(plusCatalogRes.status, 200);
    const plusCatalogBody = (await plusCatalogRes.json()) as { models: unknown[] };
    assert.equal(plusCatalogBody.models.length, 0);
  });

  it('coalesces concurrent listMediaModels and getBillingSummary fetches without letting one caller abort its peer', async () => {
    let modelFetches = 0;
    let billingFetches = 0;
    const modelGate = Promise.withResolvers<void>();
    const billingGate = Promise.withResolvers<void>();

    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://api.example.test',
      linkUrl: 'https://link.example.test',
      internalToken: 'test-token',
      billingSyncEnabled: true,
      fetcher: async (url) => {
        const href = String(url);
        if (href.includes('/media/models')) {
          modelFetches++;
          await modelGate.promise;
          return new Response(
            JSON.stringify({
              models: [{ model: 'flux-2', kind: 'image', label: 'Flux 2', enabled: true }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (href.includes('/billing/')) {
          billingFetches++;
          await billingGate.promise;
          return new Response(
            JSON.stringify({ membershipTier: 'plus', balanceUsd: '12.50' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      },
    });

    const abortedModels = new AbortController();
    const abortedBilling = new AbortController();
    const baseCtx = { workspaceId: 'ws-coalesce', appUserId: 'usr-coalesce' };

    const pModelA = gateway.listMediaModels({ ...baseCtx, signal: abortedModels.signal });
    const pModelB = gateway.listMediaModels({ ...baseCtx });
    abortedModels.abort();
    await assert.rejects(pModelA, /Abort/);
    modelGate.resolve();
    const modelsB = await pModelB;
    assert.equal(modelFetches, 1, 'concurrent listMediaModels should share one upstream request');
    assert.equal(modelsB.length, 1);
    assert.equal(modelsB[0]?.modelId, 'flux-2');

    const pBillA = gateway.getBillingSummary({ ...baseCtx, signal: abortedBilling.signal });
    const pBillB = gateway.getBillingSummary({ ...baseCtx });
    abortedBilling.abort();
    const billA = await pBillA;
    assert.equal(billA.unavailable, true);
    billingGate.resolve();
    const billB = await pBillB;
    assert.equal(billingFetches, 1, 'concurrent getBillingSummary should share one upstream request');
    assert.equal(billB.plan, 'plus');
    assert.equal(billB.mediaEntitlement, 'included');
  });

  it('reads current AMR membership without retaining a stale Free or paid gateway snapshot (OPEND-6714)', async () => {
    const store = new Map<string, string>();
    let billingRequests = 0;
    let mode: 'unavailable' | 'free' | 'plus' | 'pro' = 'unavailable';

    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://api.example.test',
      linkUrl: 'https://link.example.test',
      internalToken: 'test-token',
      billingSyncEnabled: true,
      cache: {
        async get(key) { return store.get(key) ?? null; },
        async set(key, value) { store.set(key, value); },
        async del(key) { store.delete(key); },
      },
      fetcher: async () => {
        billingRequests++;
        if (mode === 'unavailable') {
          return new Response(JSON.stringify({ error: 'upstream_down' }), { status: 503 });
        }
        return Response.json({
          membershipTier: mode === 'free' ? null : mode,
          subscriptionEntitlementStatus: mode === 'free' ? null : 'active',
          totalAvailableCreditsUsd: '1.00',
        });
      },
    });

    const ctx = { workspaceId: 'ws-bill-cache', appUserId: 'usr-bill-cache' };
    const read = async (plan: string, entitlement: string, refresh = false) => {
      const summary = await gateway.getBillingSummary(ctx, { refresh });
      assert.deepEqual([summary.plan, summary.mediaEntitlement], [plan, entitlement]);
      return summary;
    };

    const first = await read('unknown', 'unknown');
    assert.equal(first.unavailable, true);
    assert.equal(billingRequests, 1);
    mode = 'free';
    await read('free', 'not-included');

    // An existing cache from the previous deployment must not mask the current subscription.
    store.set('om:gateway:billing:om:gateway:models:global:usr-bill-cache:/api/internal/billing/summary/usr-bill-cache',
      JSON.stringify({ plan: 'free', mediaEntitlement: 'not-included', hasBalance: true }));
    mode = 'plus';
    await read('plus', 'included');
    mode = 'pro';
    await read('pro', 'included');
    mode = 'free';
    await read('free', 'not-included');
    mode = 'pro';
    await read('pro', 'included', true);
    mode = 'unavailable';
    assert.equal((await read('unknown', 'unknown')).unavailable, true);
    assert.equal(billingRequests, 7);
  });

  it('keeps the paid tier until AMR paid coverage ends, including canceled and past_due subscriptions (OPEND-6571)', async () => {
    let body: Record<string, unknown> = {};
    const requestedUrls: string[] = [];
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://api.example.test',
      linkUrl: 'https://link.example.test',
      internalToken: 'test-token',
      billingSyncEnabled: true,
      fetcher: async (url) => {
        requestedUrls.push(String(url));
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });
    const userCtx = { workspaceId: 'ws-6571', appUserId: 'usr-6571' };
    const periodEnd = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const summaryFor = async (next: Record<string, unknown>, ctx: Parameters<typeof gateway.getBillingSummary>[0] = userCtx) => {
      body = next;
      return gateway.getBillingSummary(ctx, { refresh: true });
    };

    // 1. Active subscription.
    const active = await summaryFor({
      membershipTier: 'plus',
      subscriptionEntitlementStatus: 'active',
      subscriptionCancelAtPeriodEnd: false,
      subscriptionCurrentPeriodEnd: periodEnd,
      totalAvailableCreditsUsd: '20.00',
    });
    assert.deepEqual([active.plan, active.mediaEntitlement], ['plus', 'included']);

    // 2. Auto-renew turned off: canceled but still inside the paid period.
    const canceled = await summaryFor({
      membershipTier: 'max',
      subscriptionEntitlementStatus: 'canceled',
      subscriptionCancelAtPeriodEnd: true,
      subscriptionCurrentPeriodEnd: periodEnd,
      totalAvailableCreditsUsd: '80.00',
    });
    assert.deepEqual([canceled.plan, canceled.mediaEntitlement], ['max', 'included']);

    // 3. Payment retry grace period.
    const pastDue = await summaryFor({
      membershipTier: 'pro',
      subscriptionEntitlementStatus: 'past_due',
      subscriptionCurrentPeriodEnd: periodEnd,
      totalAvailableCreditsUsd: '5.00',
    });
    assert.deepEqual([pastDue.plan, pastDue.mediaEntitlement], ['pro', 'included']);

    // 4. Paid coverage ended: AMR omits the tier and the entitlement status.
    const expired = await summaryFor({
      membershipTier: null,
      subscriptionEntitlementStatus: null,
      totalAvailableCreditsUsd: '0',
    });
    assert.deepEqual([expired.plan, expired.mediaEntitlement], ['free', 'not-included']);

    // 4b. Negative signed debt must not be clamped to 0.0000 by totalAvailableCreditsUsd (ODC-93).
    const indebted = await summaryFor({
      membershipTier: null,
      subscriptionEntitlementStatus: null,
      balanceUsd: '-0.0156',
      totalAvailableCreditsUsd: '0.0000',
    });
    assert.deepEqual(
      [indebted.plan, indebted.balanceUsd, indebted.walletBalanceUsd, indebted.hasBalance, indebted.hasWalletBalance],
      ['free', '-0.0156', '-0.0156', false, false],
    );

    // 4c. $0.00 active paid plan preserves paid tier without downgrading to Free (ODC-93).
    const zeroPaid = await summaryFor({
      membershipTier: 'plus',
      subscriptionEntitlementStatus: 'active',
      subscriptionCurrentPeriodEnd: periodEnd,
      balanceUsd: '0.0000',
      totalAvailableCreditsUsd: '0.0000',
    });
    assert.deepEqual(
      [zeroPaid.plan, zeroPaid.mediaEntitlement, zeroPaid.balanceUsd, zeroPaid.hasBalance],
      ['plus', 'included', '0.0000', false],
    );

    // An inactive entitlement never grants the tier it still carries.
    const inactive = await summaryFor({
      membershipTier: 'plus',
      subscriptionEntitlementStatus: 'inactive',
      totalAvailableCreditsUsd: '0',
    });
    assert.deepEqual([inactive.plan, inactive.mediaEntitlement], ['free', 'not-included']);

    // 5. Legacy Personal subscription not yet bound to a workspace (OPEND-6306),
    // read through the shared workspace snapshot path.
    const legacyUnbound = await summaryFor(
      {
        membershipTier: 'plus',
        subscriptionEntitlementStatus: 'canceled',
        subscriptionCancelAtPeriodEnd: true,
        subscriptionCurrentPeriodEnd: periodEnd,
        balanceUsd: '3.00',
      },
      { workspaceId: 'ws-6571-shared', externalWorkspaceId: 'amr-ws-6571' },
    );
    assert.deepEqual([legacyUnbound.plan, legacyUnbound.mediaEntitlement], ['plus', 'included']);
    assert.match(requestedUrls.at(-1) ?? '', /\/api\/v1\/workspaces\/amr-ws-6571\/billing\/snapshot$/);
    assert.ok(requestedUrls.slice(0, -1).every((url) => url.endsWith('/api/internal/billing/summary/usr-6571')));
  });
});

describe('NB3 Lite signup gift projection', () => {
  it('preserves scoped gift detail independently of the aggregate balance and redacts it from model status', async () => {
    const { buildGatewayStatus } = await import('../../src/services/model-gateway.ts');
    const { isModelRunnableOnProvider } = await import('../../shared/gateway.ts');
    const { buildOpenDesignPreviewModels } = await import('../../shared/opendesign-preview-catalog.ts');
    const preview = buildOpenDesignPreviewModels().find(model => model.modelId === 'nano-banana-3-lite')!;
    const live = { ...preview, source: 'live' as const };
    const grant = {
      status: 'active', remainingUsd: '0.09', expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      allowedModels: ['nano-banana-3-lite'],
    };
    let signupGrant: unknown = grant;
    let billingUnavailable = false;
    const ctx = { workspaceId: 'workspace', externalWorkspaceId: 'amr-workspace', appUserId: 'app-user' };
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://api.example.test', linkUrl: 'https://link.example.test', internalToken: 'test-token',
      billingSyncEnabled: true,
      fetcher: async (_url, init) => {
        assert.equal(new Headers(init?.headers).get('x-vela-workspace-id'), 'amr-workspace');
        if (billingUnavailable) return Response.json({}, { status: 503 });
        return Response.json({ membershipTier: 'free', totalAvailableCreditsUsd: '9.10', signupGrant });
      },
    });
    const billing = await gateway.getBillingSummary(ctx, { refresh: true });
    assert.equal(billing.mediaEntitlement, 'not-included');
    assert.equal(billing.balanceUsd, '9.10');
    assert.deepEqual(billing.signupGrant, grant);
    const status = buildGatewayStatus([live], {}, billing).providers[0]!;
    assert.equal(status.mediaEntitlement, 'not-included');
    assert.equal(status.signupGrantState, 'active');
    assert.equal(status.signupGrantCoversLite, true);
    assert.deepEqual(status.entitledModelIds, [live.id]);
    assert.equal(isModelRunnableOnProvider(live, [status]), true);
    assert.ok(!JSON.stringify(status).includes('0.09'));
    assert.deepEqual(buildGatewayStatus([preview], {}, billing).providers[0]!.entitledModelIds, []);
    assert.deepEqual(buildGatewayStatus([], {}, billing).providers[0]!.entitledModelIds, []);

    for (const [value, state] of [
      [undefined, 'unknown'], [null, 'none'], [{ ...grant, remainingUsd: '0' }, 'exhausted'],
      [{ ...grant, expiresAt: '2020-01-01T00:00:00Z' }, 'expired'],
      [{ ...grant, remainingUsd: 'invalid' }, 'unknown'],
      [{ ...grant, allowedModels: ['another-model'] }, 'active'],
    ] as const) {
      signupGrant = value;
      const nextBilling = await gateway.getBillingSummary(ctx, { refresh: true });
      const nextStatus = buildGatewayStatus([live], {}, nextBilling).providers[0]!;
      assert.equal(nextStatus.signupGrantState, state);
      if (state === 'active') assert.equal(nextStatus.signupGrantCoversLite, false);
      assert.deepEqual(nextStatus.entitledModelIds, []);
      assert.equal(isModelRunnableOnProvider(live, [nextStatus]), false);
      assert.equal(isModelRunnableOnProvider(preview, [nextStatus]), false);
    }
    billingUnavailable = true;
    const failedBilling = await gateway.getBillingSummary(ctx, { refresh: true });
    assert.equal(failedBilling.errorStatus, 503);
    assert.equal(failedBilling.signupGrant, undefined);
    const failedStatus = buildGatewayStatus([live], {}, failedBilling).providers[0]!;
    assert.equal(failedStatus.signupGrantState, 'unknown');
    assert.equal(failedStatus.signupGrantCoversLite, undefined);
    assert.equal(failedStatus.signupGrantExpiresAt, undefined);
    assert.deepEqual(failedStatus.entitledModelIds, []);
    assert.equal(isModelRunnableOnProvider(live, [failedStatus]), false);
    assert.equal(isModelRunnableOnProvider(preview, [failedStatus]), false);
  });

  it('distinguishes balance, invalid parameters, tier denial, session and service credentials', async () => {
    const { normalizeGatewayErrorMessage } = await import('../../src/services/model-gateway.ts');
    assert.match(normalizeGatewayErrorMessage(undefined, 402), /balance is too low/);
    assert.match(normalizeGatewayErrorMessage(undefined, 400), /adjust parameters/);
    assert.match(normalizeGatewayErrorMessage('tier_model_not_entitled', 403), /plan does not include/);
    assert.match(normalizeGatewayErrorMessage('unauthenticated', 401), /Sign in again/);
    assert.match(normalizeGatewayErrorMessage(undefined, 403), /API key/);
    assert.match(normalizeGatewayErrorMessage(undefined, 429), /Wait for running tasks/);
  });
});

it('retains actionable upstream failure categories when NB3 task admission is rejected', async () => {
  for (const [httpStatus, errorBody, expectedCode, message] of [
    [402, {}, 'insufficient_balance', /balance is too low/],
    [400, { error: { code: 'unsupported_resolution' } }, 'unsupported_resolution', /adjust parameters/],
    [403, { error: { code: 'tier_model_not_entitled' } }, 'tier_model_not_entitled', /plan does not include/],
    [401, { error: { code: 'unauthenticated' } }, 'unauthenticated', /Sign in again/],
    [403, {}, 'forbidden_api_key', /API key/],
    [429, {}, 'rate_limited', /Wait for running tasks/],
  ] as const) {
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://api.example.test', linkUrl: 'https://link.example.test', internalToken: 'test-token',
      billingSyncEnabled: false,
      fetcher: async (url) => String(url).includes('/api/v1/media/models')
        ? Response.json({ models: [{ model: 'nano-banana-3-lite', kind: 'image', enabled: true }] })
        : Response.json(errorBody, { status: httpStatus }),
    });
    await assert.rejects(gateway.submitTask({ workspaceId: 'workspace' }, {
      jobId: 'job', modality: 'image', mode: 'text-to-image', modelId: 'nano-banana-3-lite',
      prompt: 'A glass orchid', parameters: { size: '1K' }, inputs: [],
    }), (error: unknown) => {
      assert.ok(error instanceof GatewayError);
      assert.equal(error.code, expectedCode);
      assert.equal(error.status, httpStatus);
      assert.match(error.message, message);
      return true;
    });
  }
});

describe('OpenDesign media submission and terminal task failures (OPEND-6675)', () => {
  const cases = [
    [402, undefined, 'insufficient_balance', /balance is too low/],
    [402, 'insufficient_credits', 'insufficient_balance', /balance is too low/],
    [402, 'payment_required', 'insufficient_balance', /balance is too low/],
    [undefined, 'credits_exhausted', 'insufficient_balance', /balance is too low/],
    [undefined, 'insufficient_credits', 'insufficient_balance', /balance is too low/],
    [undefined, 'quota_exceeded', 'quota_exceeded', /used up your OpenDesign plan quota/],
    [402, 'quota_exceeded', 'quota_exceeded', /used up your OpenDesign plan quota/],
    [403, 'quota_exceeded', 'quota_exceeded', /used up your OpenDesign plan quota/],
    [undefined, 'billing_past_due', 'billing_past_due', /payment is overdue/],
    [402, 'billing_past_due', 'billing_past_due', /payment is overdue/],
    [undefined, 'subscription_past_due', 'billing_past_due', /payment is overdue/],
    [undefined, 'payment_method_required', 'billing_past_due', /payment is overdue/],
    [402, 'quota_exceeded', 'quota_exceeded', /used up your OpenDesign plan quota/, 'nested_error_code'],
    [undefined, 'billing_past_due', 'billing_past_due', /payment is overdue/, 'root_error_code'],
    [429, undefined, 'rate_limited', /Too many requests/],
    [429, 'too_many_requests', 'rate_limited', /Too many requests/],
    [undefined, 'rate_limit_exceeded', 'rate_limited', /Too many requests/],
    [undefined, 'upstream_rate_limited', 'rate_limited', /Too many requests/],
    [undefined, 'too_many_requests', 'rate_limited', /Too many requests/],
    [408, undefined, 'upstream_timeout', /timed out/],
    [undefined, 'provider_timeout', 'upstream_timeout', /timed out/],
    [504, undefined, 'upstream_timeout', /timed out/],
    [503, undefined, 'provider_error', /model provider could not complete/],
    [402, 'provider_error', 'provider_error', /model provider could not complete/],
  ] as const;

  for (const modality of ['image', 'audio'] as const) {
    const input = {
      jobId: 'media-job', modality, modelId: 'fixture-model',
      mode: modality === 'image' ? 'text-to-image' as const : 'text-to-audio' as const,
      prompt: 'A test prompt', parameters: {}, inputs: [],
    };
    const model = { ...input, id: 'opendesign:fixture-model', label: 'Fixture', provider: 'opendesign', source: 'live' as const };
    const ctx = { workspaceId: 'test-workspace' };

    for (const [status, upstreamCode, code, message, field = 'code'] of cases) {
      it(`classifies ${modality} ${status ?? 'no status'} ${upstreamCode ?? 'no code'} (${field}) on submit and poll`, async () => {
        const error = {
          code: field === 'code' ? upstreamCode : undefined,
          error_code: field === 'nested_error_code' ? upstreamCode : undefined,
          message: 'Untrusted upstream error detail',
        };
        const errorCode = field === 'root_error_code' ? upstreamCode : undefined;
        const gateway = new OpenDesignModelGateway({
          apiUrl: 'https://api.example.test', linkUrl: 'https://link.example.test', internalToken: 'test-token',
          fetcher: async (_url, init) => init?.method === 'POST'
            ? Response.json({ error, error_code: errorCode }, { status: status ?? 200 })
            : Response.json({ status: 'failed', error: { ...error, status }, error_code: errorCode }),
        });
        const rawCode = upstreamCode ?? `http_${status}`;
        await assert.rejects(gateway.submitTask(ctx, { ...input, model }), (error: unknown) => {
          assert.ok(error instanceof GatewayError);
          assert.equal(error.code, code);
          assert.equal(error.upstreamCode, rawCode);
          assert.equal(error.status, status);
          assert.match(error.message, message);
          return true;
        });
        const task = await gateway.pollTask(ctx, { modality, remoteTaskId: 'fixture-task' });
        assert.equal(task.status, 'failed');
        assert.equal(task.error?.code, code);
        assert.equal(task.error?.upstreamCode, rawCode);
        assert.match(task.error?.message ?? '', message);
      });
    }

    it(`reports a ${modality} submission transport timeout without resubmitting`, async () => {
      let submissions = 0;
      const gateway = new OpenDesignModelGateway({
        apiUrl: 'https://api.example.test', linkUrl: 'https://link.example.test', internalToken: 'test-token',
        fetcher: async () => {
          submissions++;
          throw new DOMException('Fixture request timeout', 'TimeoutError');
        },
      });
      await assert.rejects(gateway.submitTask(ctx, { ...input, model }), {
        code: 'upstream_timeout', outcomeUnknown: true, retryable: false,
      });
      assert.equal(submissions, 1);
    });
  }
});

it('preserves legacy Go Lite access and requires scoped access for other models', async () => {
  const { buildGatewayStatus } = await import('../../src/services/model-gateway.ts');
  const { isModelRunnableOnProvider } = await import('../../shared/gateway.ts');
  const { buildOpenDesignPreviewModels } = await import('../../shared/opendesign-preview-catalog.ts');
  const lite = { ...buildOpenDesignPreviewModels().find(model => model.modelId === 'nano-banana-3-lite')!, source: 'live' as const };
  const flagship = { ...lite, id: 'opendesign:nano-banana-3', modelId: 'nano-banana-3' };
  const go = buildGatewayStatus([flagship, lite], {}, { plan: 'go', mediaEntitlement: 'not-included' }).providers;
  assert.deepEqual(go[0]!.entitledModelIds, [lite.id]);
  assert.equal(isModelRunnableOnProvider(lite, go), true);
  assert.equal(isModelRunnableOnProvider(flagship, go), false);
  const scopedGo = buildGatewayStatus([{ ...flagship, imageAccess: 'catalog' }], {}, { plan: 'go', mediaEntitlement: 'not-included' }).providers;
  assert.equal(isModelRunnableOnProvider(flagship, scopedGo), true);
  const unknown = buildGatewayStatus([{ ...flagship, imageAccess: 'catalog' }, lite], {}, { plan: 'unknown', mediaEntitlement: 'unknown', unavailable: true }).providers;
  assert.equal(isModelRunnableOnProvider(flagship, unknown), true);
  assert.equal(isModelRunnableOnProvider(lite, unknown), false);
  assert.equal(isModelRunnableOnProvider({ ...lite, source: undefined }, unknown), false);
  assert.deepEqual(unknown[0]!.entitledModelIds, [flagship.id]);
  const publicStatus = buildGatewayStatus([flagship, lite], {}, null).providers;
  assert.equal(isModelRunnableOnProvider(flagship, publicStatus), false);
  assert.equal(isModelRunnableOnProvider(lite, publicStatus), false);
});

it('prefers AMR display_name over raw model slug when mapping Cloud media catalog models', async () => {
  const longName = `Custom Model ${'X'.repeat(160)}`;
  const gw = new OpenDesignModelGateway({
    apiUrl: 'https://amr.test',
    linkUrl: 'https://link.test',
    fetcher: async () =>
      new Response(
        JSON.stringify({
          models: [
            { model: 'custom-image-v9', display_name: 'Custom Image V9', label: 'Legacy Label', kind: 'image', capabilities: {} },
            { model: 'custom-video-v2', display_name: `  ${longName}  `, kind: 'video', capabilities: {} },
            { model: 'custom-tts-v1', label: 'Fallback Label', kind: 'audio_speech', capabilities: {} },
            { model: 'custom-raw-v1', kind: 'image', capabilities: {} },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
  });
  const models = await gw.listMediaModels({ workspaceId: randomUUID() });
  const byId = new Map(models.map(m => [m.modelId, m.label]));
  assert.equal(byId.get('custom-image-v9'), 'Custom Image V9');
  assert.equal(byId.get('custom-video-v2'), longName.slice(0, 120));
  assert.equal(byId.get('custom-tts-v1'), 'Fallback Label');
  assert.equal(byId.get('custom-raw-v1'), 'custom-raw-v1');
});
