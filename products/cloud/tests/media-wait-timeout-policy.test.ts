import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import type { ServerResponse } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fixture } from './fixtures.ts';
import { transport } from './http.ts';
import { Phase1Service } from '../phase1.ts';
import { pluginRoot } from '../hyperframes.ts';
import {
  DEFAULT_MODALITY_TIMEOUT_MS,
  gatewayFor,
  ModelGateway,
  resolveModalityTimeoutMs,
} from '../gateway/service.ts';
import { OpenDesignAccount } from '../gateway/account.ts';
import {
  WAIT_ALL_DEFAULT_MS,
  WAIT_ALL_MAX_JOB_IDS,
  WAIT_ALL_MAX_MS,
  assetOperation,
} from '../gateway/asset-operations.ts';
import {
  capabilityDiscover,
  capabilityRun,
  jobManage,
  registerCapabilityScriptExecutor,
  saveCapabilityOverrides,
  unregisterCapabilityScriptExecutor,
} from '../gateway/capability-center.ts';
import {
  compactModelForDiscovery,
  MCP_DEFAULT_MODEL_PAGE_LIMIT,
  mediaUse,
} from '../gateway/media-use.ts';
import {
  CLAUDE_SUPER_AGENT_INSTRUCTIONS,
  SUPER_AGENT_INSTRUCTIONS,
  SuperAgentConversations,
  superAgentConversations,
} from '../gateway/super-agent.ts';
import {
  DEFAULT_SUPER_AGENT_APPROVAL_TIMEOUT_MS,
  resolvePaidGenerationPolicy,
  type SuperAgentChat,
} from '../shared/super-agent.ts';
import { applyChatPatch } from '../shared/super-agent-stream.ts';
import { resumableJob, type Model } from '../shared/gateway.ts';
import {
  OPENDESIGN_KERNEL_TOOLS,
  evaluateKernelGates,
  kernelInstructions,
} from '../shared/opendesign-kernel-tools.ts';
import { dispatchKernelTool } from '../kernel-dispatcher.ts';
import { gameAssetInstructions } from '../shared/game-contract.ts';

// Minimal valid 1x1 transparent PNG buffer for deterministic offline image generation tests.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

// Minimal valid 48-byte PCM WAV buffer (>= 24 bytes so audioTaskResult uses resumableDownload).
const TINY_WAV = (() => {
  const buf = Buffer.alloc(48);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(40, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(16000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(4, 40);
  return buf;
})();

const makePhase1 = (store: Parameters<typeof gatewayFor>[0]) =>
  new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async task => task(),
    cancel: async () => {},
  });

const waitFor = async <T>(
  check: () => Promise<T | null | undefined | false>,
  label: string,
  timeoutMs = 10_000,
): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await delay(20);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
};

async function subscribeChatSnapshots(
  service: SuperAgentConversations,
  chatId: string,
  onSnapshot: (snapshot: SuperAgentChat) => void,
): Promise<() => void> {
  const emitter = new EventEmitter();
  let buffer = '';
  let current: SuperAgentChat | null = null;
  const mockRes = Object.assign(emitter, {
    destroyed: false,
    writableLength: 0,
    writeHead: () => mockRes,
    write(chunk: string | Buffer) {
      buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        if (frame.startsWith('event: ping\n')) continue;
        const dataLine = frame.split('\n').find(line => line.startsWith('data: '));
        if (dataLine) {
          const data = JSON.parse(dataLine.slice(6));
          if (frame.split('\n').includes('event: chat-patch')) {
            assert.ok(current);
            current = applyChatPatch(current, data);
            assert.ok(current);
          } else {
            current = data as SuperAgentChat;
          }
          onSnapshot(current);
        }
      }
      return true;
    },
    end() {
      mockRes.destroyed = true;
      emitter.emit('close');
      return mockRes;
    },
  });
  await service.subscribe(chatId, mockRes as unknown as ServerResponse);
  return () => {
    if (!mockRes.destroyed) mockRes.end();
  };
}

test('resolveModalityTimeoutMs enforces modality-specific defaults and honors env/config overrides', () => {
  assert.equal(DEFAULT_MODALITY_TIMEOUT_MS.image, 15 * 60_000);
  assert.equal(DEFAULT_MODALITY_TIMEOUT_MS.audio, 15 * 60_000);
  assert.equal(DEFAULT_MODALITY_TIMEOUT_MS['3d'], 15 * 60_000);
  assert.equal(DEFAULT_MODALITY_TIMEOUT_MS.mesh, 15 * 60_000);
  assert.equal(DEFAULT_MODALITY_TIMEOUT_MS.model3d, 15 * 60_000);
  assert.equal(DEFAULT_MODALITY_TIMEOUT_MS.world, 15 * 60_000);
  assert.equal(DEFAULT_MODALITY_TIMEOUT_MS.video, 30 * 60_000);

  // Clean env defaults
  assert.equal(resolveModalityTimeoutMs('image', {}, {}), 900_000);
  assert.equal(resolveModalityTimeoutMs('audio', {}, {}), 900_000);
  assert.equal(resolveModalityTimeoutMs('3d', {}, {}), 900_000);
  assert.equal(resolveModalityTimeoutMs('mesh', {}, {}), 900_000);
  assert.equal(resolveModalityTimeoutMs('model3d', {}, {}), 900_000);
  assert.equal(resolveModalityTimeoutMs('world', {}, {}), 900_000);
  assert.equal(resolveModalityTimeoutMs('video', {}, {}), 1_800_000);

  // Env overrides (specific modality, 3D family alias, and global fallback)
  assert.equal(
    resolveModalityTimeoutMs('image', {}, { OPENMOTION_GENERATION_TIMEOUT_IMAGE_MS: '45000' }),
    45_000,
  );
  assert.equal(
    resolveModalityTimeoutMs('model3d', {}, { OPENMOTION_GENERATION_TIMEOUT_3D_MS: '300000' }),
    300_000,
  );
  assert.equal(
    resolveModalityTimeoutMs('world', {}, { OPENMOTION_GENERATION_TIMEOUT_3D_MS: '240000' }),
    240_000,
  );
  assert.equal(
    resolveModalityTimeoutMs('video', {}, { OPENMOTION_GENERATION_TIMEOUT_MS: '600000' }),
    600_000,
  );

  // Explicit options override env
  assert.equal(
    resolveModalityTimeoutMs(
      'image',
      { modalityTimeoutsMs: { image: 12_000 }, jobTimeoutMs: 90_000 },
      { OPENMOTION_GENERATION_TIMEOUT_IMAGE_MS: '45000' },
    ),
    12_000,
  );
  assert.equal(
    resolveModalityTimeoutMs(
      'audio',
      { jobTimeoutMs: 90_000 },
      { OPENMOTION_GENERATION_TIMEOUT_MS: '45000' },
    ),
    90_000,
  );
});

test('ModelGateway marks timed-out jobs without a live remote handle non-resumable (retryable=false)', t => fixture(async store => {
  let providerAttempts = 0;
  const gateway = new ModelGateway(store, {
    modalityTimeoutsMs: { image: 90 },
    detect: async () => [
      { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'fixture' },
    ],
    codex: async (_prompt, _dir, signal) => {
      providerAttempts += 1;
      await new Promise<void>((_, reject) => {
        const onAbort = () => reject(signal?.reason ?? new Error('aborted'));
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener('abort', onAbort, { once: true });
      });
      return TINY_PNG;
    },
  });
  t.after(() => gateway.close());

  const submitted = await gateway.submit({
    model: 'codex:image-generation',
    modality: 'image',
    prompt: 'Slow hanging sprite sheet',
    requestId: 'timeout-image-1',
  });
  await gateway.tick();
  await Promise.all([...gateway.active.values()].map(task => task.done));

  const failed = await gateway.getJob(submitted.id);
  assert.equal(providerAttempts, 1);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.errorCode, 'GENERATION_TIMED_OUT');
  assert.equal(failed.lastErrorCode, 'TIMEOUT');
  assert.equal(failed.retryable, false);
  assert.equal(resumableJob(failed), false);
  assert.match(failed.error ?? '', /timed out/i);

  await assert.rejects(
    () => gateway.resume(submitted.id, 'resume-after-timeout-1'),
    /cannot be resumed|Only an existing Cloud or account media task can be resumed/i,
  );
  assert.equal(providerAttempts, 1);
}));

test('ModelGateway resets the timeout budget before resumableDownload resolve for account image/audio and reports Download timed out on stall', t => fixture(async store => {
  const imageReads: Record<string, number> = {};
  const audioReads: Record<string, number> = {};
  let stallDownload = false;
  // Advance the gateway deadline on provider work only. Disk and ffprobe latency
  // on the runner must not decide whether the download received a fresh budget.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const advance = (ms: number, signal?: AbortSignal | null) => {
    t.mock.timers.tick(ms);
    signal?.throwIfAborted();
  };

  const account = new OpenDesignAccount(store.directory, {
    pollMs: 15,
    fetcher: async (url, init = {}) => {
      const target = new URL(String(url));
      const method = init.method ?? 'GET';
      const signal = init.signal ?? undefined;
      if (method === 'POST' && target.pathname === '/api/v1/media/images/generations') {
        return Response.json({ task_id: stallDownload ? 'img-task-stall' : 'img-task-ok' }, { status: 202 });
      }
      if (method === 'POST' && target.pathname === '/api/v1/media/audio/music') {
        return Response.json({ task_id: 'aud-task-ok' }, { status: 202 });
      }
      if (method === 'GET' && target.pathname.startsWith('/api/v1/media/images/tasks/')) {
        const taskId = target.pathname.split('/').pop()!;
        imageReads[taskId] = (imageReads[taskId] ?? 0) + 1;
        // Poll plus resolve exceeds 800ms unless downloading resets the deadline before resolve.
        advance(imageReads[taskId] === 1 ? 520 : 360, signal);
        return Response.json({
          task_id: taskId,
          model: 'slow-download-image',
          status: 'succeeded',
          assets: [{
            asset_id: `${taskId}-asset`,
            status: 'ready',
            url: `https://cdn.example/${taskId}.png`,
            mime_type: 'image/png',
            size_bytes: TINY_PNG.length,
          }],
        });
      }
      if (method === 'GET' && target.pathname.startsWith('/api/v1/media/audio/tasks/')) {
        const taskId = target.pathname.split('/').pop()!;
        audioReads[taskId] = (audioReads[taskId] ?? 0) + 1;
        advance(audioReads[taskId] === 1 ? 520 : 360, signal);
        return Response.json({
          task_id: taskId,
          model: 'slow-download-audio',
          status: 'succeeded',
          result: { duration_sec: 1.5 },
          assets: [{
            asset_id: `${taskId}-asset`,
            url: `https://cdn.example/${taskId}.wav`,
            mime_type: 'audio/wav',
            size_bytes: TINY_WAV.length,
          }],
        });
      }
      return new Response(null, { status: 404 });
    },
    download: async (url, init = {}) => {
      const signal = init.signal;
      if (String(url).includes('img-task-stall')) {
        // Trickle tiny chunks across >800ms so download exceeds its single download budget.
        let offset = 0;
        const body = new ReadableStream<Uint8Array>({
          pull(controller) {
            advance(90, signal);
            controller.enqueue(TINY_PNG.subarray(offset, offset + 1));
            if (++offset === 12) {
              controller.enqueue(TINY_PNG.subarray(offset));
              controller.close();
            }
          },
        });
        return new Response(body, {
          status: 200,
          headers: {
            'content-type': 'image/png',
            'content-length': String(TINY_PNG.length),
            etag: '"stall-etag"',
          },
        });
      }
      advance(35, signal);
      const payload = String(url).endsWith('.wav') ? TINY_WAV : TINY_PNG;
      return new Response(payload, {
        status: 200,
        headers: {
          'content-type': String(url).endsWith('.wav') ? 'audio/wav' : 'image/png',
          'content-length': String(payload.length),
          etag: '"ok-etag"',
        },
      });
    },
  });

  const gateway = new ModelGateway(store, {
    modalityTimeoutsMs: { image: 800, audio: 800 },
    detect: async () => [],
  });
  (gateway as unknown as { account: OpenDesignAccount }).account = account;
  t.after(() => gateway.close());

  const imageModel: Model = {
    id: 'account:slow-download-image',
    provider: 'account',
    modelId: 'slow-download-image',
    label: 'Slow Download Test Image',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
  };
  const audioModel: Model = {
    id: 'account:slow-download-audio',
    provider: 'account',
    modelId: 'slow-download-audio',
    label: 'Slow Download Test Audio',
    modality: 'audio',
    mode: 'music',
    source: 'live',
  };
  t.mock.method(account, 'readLocalSessionState', async () => ({ signedIn: true, identity: 'acct-dl-1' }));
  t.mock.method(account, 'identity', async () => 'acct-dl-1');
  t.mock.method(account, 'summary', async () => ({ state: 'signed-in', plan: 'plus', billingUnavailable: false }));
  t.mock.method(account, 'mediaAccess', async () => ({ baseUrl: 'https://account.example', key: 'acct-token', keyId: 'key-1' }));
  t.mock.method(account, 'mediaModels', async () => [imageModel, audioModel]);

  // 1) Real account imageResult -> resumableDownload path survives resolve() past initial 800ms budget.
  const okImageSubmitted = await gateway.submit({
    library: {},
    model: 'account:slow-download-image',
    modality: 'image',
    prompt: 'Slow image download after remote generation',
    idempotencyKey: 'dl-reset-img-ok-1',
  });
  await gateway.tick();
  await Promise.all([...gateway.active.values()].map(task => task.done));
  const completedImage = await gateway.getJob(okImageSubmitted.id);
  assert.equal(completedImage.state, 'completed', completedImage.error);
  assert.equal(imageReads['img-task-ok'], 2, 'Expected poll read + resumableDownload resolve read');

  // 2) Real account audioTaskResult -> resumableDownload path survives resolve() past initial 800ms budget.
  const okAudioSubmitted = await gateway.submit({
    library: {},
    model: 'account:slow-download-audio',
    modality: 'audio',
    prompt: 'Slow audio download after remote generation',
    idempotencyKey: 'dl-reset-aud-ok-1',
  });
  await gateway.tick();
  await Promise.all([...gateway.active.values()].map(task => task.done));
  const completedAudio = await gateway.getJob(okAudioSubmitted.id);
  assert.equal(completedAudio.state, 'completed', completedAudio.error);
  assert.equal(audioReads['aud-task-ok'], 2, 'Expected poll read + resumableDownload resolve read');

  // 3) Truly stalled download fails with GENERATION_TIMED_OUT and accurate "Download timed out" message.
  stallDownload = true;
  const stalledSubmitted = await gateway.submit({
    library: {},
    model: 'account:slow-download-image',
    modality: 'image',
    prompt: 'Truly stalled download still times out',
    idempotencyKey: 'dl-reset-stall-1',
  });
  await gateway.tick();
  await Promise.all([...gateway.active.values()].map(task => task.done));
  const stalled = await gateway.getJob(stalledSubmitted.id);
  assert.equal(stalled.state, 'failed');
  assert.equal(stalled.errorCode, 'GENERATION_TIMED_OUT');
  assert.equal(stalled.lastErrorCode, 'TIMEOUT');
  assert.equal(stalled.lastFailurePhase, 'downloading');
  assert.match(stalled.error ?? '', /^Download timed out after /i);
}));

test('ModelGateway preserves GENERATION_TIMED_OUT and retryable=false when Codex internal timeout fires before worker deadline', t => fixture(async store => {
  const gateway = new ModelGateway(store, {
    modalityTimeoutsMs: { image: 15 * 60_000 },
    detect: async () => [
      { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'fixture' },
    ],
    codex: async () => {
      throw Object.assign(
        new Error('Codex image generation timed out; no automatic retry was made'),
        { code: 'GENERATION_TIMED_OUT' as const, upstreamCode: 'timeout', errorSource: 'local', retryable: false },
      );
    },
  });
  t.after(() => gateway.close());

  const submitted = await gateway.submit({
    model: 'codex:image-generation',
    modality: 'image',
    prompt: 'Codex internal 10m timeout',
    requestId: 'codex-internal-timeout-1',
  });
  await gateway.tick();
  await Promise.all([...gateway.active.values()].map(task => task.done));

  const failed = await gateway.getJob(submitted.id);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.errorCode, 'GENERATION_TIMED_OUT');
  assert.equal(failed.lastErrorCode, 'TIMEOUT');
  assert.equal(failed.retryable, false);
  assert.match(failed.error ?? '', /Codex image generation timed out/i);
}));

test('ModelGateway enforces single-use download reset, labels saving timeouts accurately, and hands off compatible speech downloads', t => fixture(async store => {
  // 1) Repeated progress('downloading') calls must NOT extend the download budget more than once.
  const repeatGateway = new ModelGateway(store, {
    modalityTimeoutsMs: { image: 180 },
    detect: async () => [],
  });
  t.after(() => repeatGateway.close());
  const repeatModel: Model = {
    id: 'account:repeat-dl-image',
    provider: 'account',
    modelId: 'repeat-dl-image',
    label: 'Repeat DL Test',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
  };
  t.mock.method(repeatGateway.account, 'readLocalSessionState', async () => ({ signedIn: true, identity: 'acct-repeat-1' }));
  t.mock.method(repeatGateway.account, 'summary', async () => ({ state: 'signed-in', plan: 'plus', billingUnavailable: false }));
  t.mock.method(repeatGateway.account, 'mediaModels', async () => [repeatModel]);
  t.mock.method(repeatGateway.account, 'generate', async (_job: any, _dir: string, signal: AbortSignal, progress: (phase: string, id?: string) => Promise<void>) => {
    await progress('submitted', 'repeat-task-1');
    await progress('downloading', 'repeat-task-1');
    for (let i = 0; i < 6; i++) {
      await delay(60, undefined, { signal });
      await progress('downloading', 'repeat-task-1');
    }
    return [TINY_PNG];
  });

  const repeatSubmitted = await repeatGateway.submit({
    library: {},
    model: 'account:repeat-dl-image',
    modality: 'image',
    prompt: 'Repeated downloading progress must still time out',
    idempotencyKey: 'repeat-dl-reset-1',
  });
  await repeatGateway.tick();
  await Promise.all([...repeatGateway.active.values()].map(task => task.done));
  const repeatFailed = await repeatGateway.getJob(repeatSubmitted.id);
  assert.equal(repeatFailed.state, 'failed');
  assert.equal(repeatFailed.errorCode, 'GENERATION_TIMED_OUT');
  assert.equal(repeatFailed.lastFailurePhase, 'downloading');
  assert.match(repeatFailed.error ?? '', /^Download timed out after /i);

  // 2) Timeout occurring during saving after retained output reports "Saving timed out" with savePending=true.
  const saveGateway = new ModelGateway(store, {
    modalityTimeoutsMs: { image: 180 },
    detect: async () => [],
  });
  t.after(() => saveGateway.close());
  t.mock.method(saveGateway.account, 'readLocalSessionState', async () => ({ signedIn: true, identity: 'acct-save-1' }));
  t.mock.method(saveGateway.account, 'summary', async () => ({ state: 'signed-in', plan: 'plus', billingUnavailable: false }));
  t.mock.method(saveGateway.account, 'mediaModels', async () => [repeatModel]);
  t.mock.method(saveGateway.account, 'generate', async (_job: any, _dir: string, _signal: AbortSignal, progress: (phase: string, id?: string) => Promise<void>) => {
    await progress('downloading', 'save-task-1');
    return [TINY_PNG];
  });
  t.mock.method(saveGateway as unknown as { prepareOutput: (...args: unknown[]) => Promise<unknown> }, 'prepareOutput', async () => {
    await delay(300);
    throw new Error('should have timed out in saving');
  });

  const saveSubmitted = await saveGateway.submit({
    library: {},
    model: 'account:repeat-dl-image',
    modality: 'image',
    prompt: 'Timeout while saving retained output',
    idempotencyKey: 'save-timeout-1',
  });
  await saveGateway.tick();
  await Promise.all([...saveGateway.active.values()].map(task => task.done));
  const saveFailed = await saveGateway.getJob(saveSubmitted.id);
  assert.equal(saveFailed.state, 'failed');
  assert.equal(saveFailed.errorCode, 'GENERATION_TIMED_OUT');
  assert.equal(saveFailed.lastFailurePhase, 'saving');
  assert.equal(saveFailed.savePending, true);
  assert.equal(saveFailed.retryable, true);
  assert.match(saveFailed.error ?? '', /^Saving timed out after /i);

  // 3) Compatible speech on the default publicProviderFetch transport emits downloading on HTTP 200
  // headers (before body buffering completes) and survives a slow body past the initial generation budget.
  t.mock.method(https, 'request', ((_url: unknown, opts: { signal?: AbortSignal }, cb: (res: EventEmitter) => void) => {
    const req = Object.assign(new EventEmitter(), {
      setTimeout() { return req; },
      write() { return true; },
      end() {
        const signal = opts.signal;
        const onAbort = () => req.emit('error', signal?.reason ?? new Error('aborted'));
        signal?.addEventListener('abort', onAbort, { once: true });
        void (async () => {
          try {
            // Headers arrive after ~520ms of the 800ms generation budget.
            await delay(520, undefined, { signal });
            const res = Object.assign(new EventEmitter(), {
              statusCode: 200,
              headers: { 'content-type': 'audio/wav' },
              destroy(err?: Error) { if (err) res.emit('error', err); },
            });
            cb(res);
            // Body chunks arrive ~360ms later (~880ms total > 800ms), proving the download budget
            // reset happened on HTTP 200 headers before publicProviderFetch finished buffering.
            await delay(360, undefined, { signal });
            res.emit('data', TINY_WAV);
            res.emit('end');
          } catch (error) {
            if (!signal?.aborted) req.emit('error', error);
          } finally {
            signal?.removeEventListener('abort', onAbort);
          }
        })();
        return req;
      },
      destroy(err?: Error) { if (err) req.emit('error', err); return req; },
    });
    return req;
  }) as unknown as typeof https.request);

  const speechGateway = new ModelGateway(store, {
    modalityTimeoutsMs: { audio: 800 },
    detect: async () => [],
  });
  t.after(() => speechGateway.close());
  const customProviderId = await speechGateway.connections.configure(null, {
    label: 'Compatible Speech',
    protocol: 'openai',
    apiKey: 'compat-key',
    baseUrl: 'https://93.184.216.34/v1',
  });
  await speechGateway.connections.saveModel(customProviderId, {
    modelId: 'tts-1',
    label: 'Compatible Speech',
    kind: 'audio',
  });

  const speechSubmitted = await speechGateway.submit({
    library: {},
    model: `${customProviderId}:tts-1`,
    modality: 'audio',
    prompt: 'Hello slow streaming speech on default transport',
    parameters: { voice: 'alloy' },
    idempotencyKey: 'compat-speech-dl-reset-1',
  });
  await speechGateway.tick();
  await Promise.all([...speechGateway.active.values()].map(task => task.done));
  const speechCompleted = await speechGateway.getJob(speechSubmitted.id);
  assert.equal(speechCompleted.state, 'completed', speechCompleted.error);
}));

test('ModelGateway keeps timed-out Cloud and account jobs with live remoteId resumable without resubmitting', t => fixture(async store => {
  // Trigger the real gateway abort callback only after the remote task is observable.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let submitPosts = 0;
  let pollGets = 0;
  let remoteReady = false;

  const gateway = new ModelGateway(store, {
    modalityTimeoutsMs: { image: 140 },
    pollMs: 25,
    detect: async () => [],
    download: async () => TINY_PNG,
    fetcher: async (url, init = {}) => {
      const target = new URL(String(url));
      const method = init.method ?? 'GET';
      if (target.pathname.endsWith('/models')) {
        return Response.json({
          models: [{ model: 'gen-only', kind: 'image', capabilities: {} }],
        });
      }
      if (method === 'POST') {
        submitPosts += 1;
        return Response.json({ task_id: 'cloud-live-timeout-1' }, { status: 202 });
      }
      if (target.pathname.endsWith('/tasks/cloud-live-timeout-1')) {
        pollGets += 1;
        if (!remoteReady) {
          t.mock.timers.tick(140);
          return Response.json({ status: 'running' });
        }
        return Response.json({
          status: 'succeeded',
          assets: [{ url: 'https://cdn.example/recovered.png' }],
        });
      }
      return new Response(null, { status: 404 });
    },
  });
  t.after(() => gateway.close());

  await gateway.configureProvider('opendesign', { apiKey: 'cloud-key', baseUrl: 'https://cloud.example' });
  await gateway.listModels({ provider: 'opendesign', refresh: true });

  const submitted = await gateway.submit({
    library: {},
    model: 'opendesign:gen-only',
    modality: 'image',
    prompt: 'Slow Cloud render that finishes after local timeout',
    idempotencyKey: 'cloud-timeout-live-1',
  });
  await gateway.tick();
  await Promise.all([...gateway.active.values()].map(task => task.done));

  const failed = await gateway.getJob(submitted.id);
  assert.equal(submitPosts, 1);
  assert.ok(pollGets >= 1, 'Expected at least one remote poll before local timeout');
  assert.equal(failed.state, 'failed');
  assert.equal(failed.errorCode, 'GENERATION_TIMED_OUT');
  assert.equal(failed.lastErrorCode, 'TIMEOUT');
  assert.equal(failed.remoteId, 'cloud-live-timeout-1');
  assert.notEqual(failed.remoteTerminal, true);
  assert.equal(failed.retryable, undefined, 'Live remote Cloud task must keep retryable unset after timeout');
  assert.equal(resumableJob(failed), true);
  assert.match(failed.error ?? '', /Check the original Cloud task with action=resume without paying again/);

  // Re-attach via resume once the remote Cloud task finishes; must NOT submit a second paid POST.
  remoteReady = true;
  gateway.options.modalityTimeoutsMs = { image: 5_000 };
  const pollsBeforeResume = pollGets;
  await gateway.resume(submitted.id, 'resume-cloud-timeout-1');
  await gateway.tick();
  await Promise.all([...gateway.active.values()].map(task => task.done));

  const completed = await gateway.getJob(submitted.id);
  assert.equal(completed.state, 'completed', completed.error);
  assert.equal(completed.remoteId, 'cloud-live-timeout-1');
  assert.equal(submitPosts, 1, 'Resuming a timed-out live remote task must not submit a second paid request');
  assert.ok(pollGets > pollsBeforeResume, 'Resume must poll the existing remote task');
  assert.ok(Array.isArray(completed.libraryAssets) && completed.libraryAssets.length === 1);

  // Account media job with a live remoteId (without remoteTerminal) also stays resumable after local timeout.
  let accountSubmitCalls = 0;
  let accountResumeCalls = 0;
  const accountModel: Model = {
    id: 'account:test-image',
    provider: 'account',
    modelId: 'test-image',
    label: 'Test Account Image',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
  };
  t.mock.method(gateway.account, 'readLocalSessionState', async () => ({ signedIn: true, identity: 'acct-sess-1' }));
  t.mock.method(gateway.account, 'summary', async () => ({ state: 'signed-in', plan: 'plus', billingUnavailable: false }));
  t.mock.method(gateway.account, 'mediaModels', async () => [accountModel]);
  t.mock.method(gateway.account, 'generate', async (job: any, _dir: string, signal: AbortSignal, progress: (phase: string, remoteId?: string) => Promise<void>) => {
    if (!job.remoteId) {
      accountSubmitCalls += 1;
      await progress('submitted', 'acct-live-timeout-1');
      t.mock.timers.tick(120);
      signal.throwIfAborted();
      assert.fail('The account deadline should abort the submitted request');
    }
    accountResumeCalls += 1;
    assert.equal(job.remoteId, 'acct-live-timeout-1');
    return [TINY_PNG];
  });

  gateway.options.modalityTimeoutsMs = { image: 120 };
  const acctSubmitted = await gateway.submit({
    library: {},
    model: 'account:test-image',
    modality: 'image',
    prompt: 'Slow account render that finishes after local timeout',
    idempotencyKey: 'acct-timeout-live-1',
  });
  await gateway.tick();
  await Promise.all([...gateway.active.values()].map(task => task.done));

  const acctFailed = await gateway.getJob(acctSubmitted.id);
  assert.equal(accountSubmitCalls, 1);
  assert.equal(acctFailed.state, 'failed');
  assert.equal(acctFailed.errorCode, 'GENERATION_TIMED_OUT');
  assert.equal(acctFailed.remoteId, 'acct-live-timeout-1');
  assert.notEqual(acctFailed.remoteTerminal, true);
  assert.equal(acctFailed.retryable, undefined);
  assert.equal(resumableJob(acctFailed), true);

  gateway.options.modalityTimeoutsMs = { image: 5_000 };
  await gateway.resume(acctSubmitted.id, 'resume-acct-timeout-1');
  await gateway.tick();
  await Promise.all([...gateway.active.values()].map(task => task.done));

  const acctCompleted = await gateway.getJob(acctSubmitted.id);
  assert.equal(acctCompleted.state, 'completed', acctCompleted.error);
  assert.equal(accountSubmitCalls, 1, 'Account resume must re-attach to the existing remoteId without resubmitting');
  assert.equal(accountResumeCalls, 1);
}));

test('wait_all handles validation, mode=all mixed outcomes, mode=any early return, timeout bounds, concurrency, and Kernel v2', t => fixture(async store => {
  const gateway = gatewayFor(store);
  t.after(() => gateway.close());
  gateway.options.detect = async () => [
    { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'fixture' },
  ];

  let releaseSlow!: () => void;
  const slowGate = new Promise<void>(resolve => { releaseSlow = resolve; });

  gateway.options.codex = async (prompt, _dir, signal) => {
    if (prompt.includes('FAIL_FAST')) {
      throw new Error('Synthetic generation failure');
    }
    if (prompt.includes('SLOW_JOB')) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => reject(signal?.reason ?? new Error('aborted'));
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener('abort', onAbort, { once: true });
        void slowGate.then(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        });
      });
      return TINY_PNG;
    }
    await delay(25);
    return TINY_PNG;
  };

  const api = makePhase1(store);
  const noopImport = async () => ({ imported: [] });

  // 1) Validation errors for empty, oversized (>20), invalid mode, and invalid waitMs
  await assert.rejects(
    () => assetOperation(store, { action: 'wait_all', jobIds: [] }, noopImport),
    /jobIds/i,
  );
  await assert.rejects(
    () => assetOperation(store, { action: 'wait_all', jobIds: Array.from({ length: WAIT_ALL_MAX_JOB_IDS + 1 }, (_, i) => `j-${i}`) }, noopImport),
    new RegExp(`at most ${WAIT_ALL_MAX_JOB_IDS}`, 'i'),
  );
  await assert.rejects(
    () => assetOperation(store, { action: 'wait_all', jobIds: ['j-1'], mode: 'invalid' as any }, noopImport),
    /mode for wait_all must be/i,
  );
  await assert.rejects(
    () => assetOperation(store, { action: 'wait_all', jobIds: ['j-1'], waitMs: -5 }, noopImport),
    /waitMs/i,
  );
  assert.equal(WAIT_ALL_DEFAULT_MS, 120_000);
  assert.equal(WAIT_ALL_MAX_MS, 180_000);

  // 2) Submit fast-complete + fast-fail jobs and wait_all (mode='all') via openmotion_assets_use
  const okJob = await gateway.submit({
    model: 'codex:image-generation',
    modality: 'image',
    prompt: 'Hero badge with very long verbose prompt details that should stay compact in wait_all output',
    requestId: 'wait-all-ok',
  });
  const failJob = await gateway.submit({
    model: 'codex:image-generation',
    modality: 'image',
    prompt: 'FAIL_FAST broken badge',
    requestId: 'wait-all-fail',
  });
  void gateway.tick();

  const allResult = await api.call('openmotion_assets_use', {
    action: 'wait_all',
    jobIds: [okJob.id, failJob.id],
    waitMs: 5_000,
    mode: 'all',
  }) as any;

  assert.equal(allResult.done, true);
  assert.equal(allResult.mode, 'all');
  assert.deepEqual(allResult.completed, [okJob.id]);
  assert.deepEqual(allResult.failed, [failJob.id]);
  assert.deepEqual(allResult.pending, []);
  assert.equal(allResult.jobs.length, 2);
  const compactOk = allResult.jobs.find((j: any) => j.id === okJob.id);
  assert.equal(compactOk.state, 'completed');
  assert.ok(Array.isArray(compactOk.libraryAssets) && compactOk.libraryAssets.length === 1);
  assert.equal('prompt' in compactOk, false, 'compact wait_all job entries must omit full prompts');
  assert.equal('generationOptions' in compactOk, false, 'compact wait_all job entries must omit generationOptions');

  // 3) Submit fast + slow jobs and test mode='any' early return via openmotion_job_manage
  const fast2 = await gateway.submit({
    model: 'codex:image-generation',
    modality: 'image',
    prompt: 'Quick coin icon',
    requestId: 'wait-any-fast',
  });
  const slowJob = await gateway.submit({
    model: 'codex:image-generation',
    modality: 'image',
    prompt: 'SLOW_JOB boss castle',
    requestId: 'wait-any-slow',
  });
  void gateway.tick();

  const anyResult = await jobManage(store, {
    action: 'wait_all',
    jobIds: [fast2.id, slowJob.id],
    waitMs: 5_000,
    mode: 'any',
  }) as any;
  assert.equal(anyResult.done, true);
  assert.equal(anyResult.mode, 'any');
  assert.deepEqual(anyResult.completed, [fast2.id]);
  assert.deepEqual(anyResult.pending, [slowJob.id]);

  // 4) Bounded waitMs timeout returns done=false promptly on pending slowJob via Kernel v2 opendesign_job_read
  const startedAt = Date.now();
  const timedWait = await dispatchKernelTool(api, 'opendesign_job_read', {
    action: 'wait_all',
    jobIds: [slowJob.id],
    waitMs: 80,
    mode: 'all',
  }) as any;
  const elapsedMs = Date.now() - startedAt;
  assert.equal(timedWait.done, false);
  assert.deepEqual(timedWait.pending, [slowJob.id]);
  assert.ok(elapsedMs < 2_500, `Expected bounded waitMs return, took ${elapsedMs}ms`);

  // 5) Concurrency check: sleeping wait_all via Phase1Service.call must NOT block another Phase1Service.call
  const waitPromise = api.call('openmotion_assets_use', {
    action: 'wait_all',
    jobIds: [slowJob.id],
    waitMs: 1_500,
  });
  const probeStarted = Date.now();
  const probe = await api.call('openmotion_job_manage', { action: 'list', limit: 5 }) as any;
  const probeMs = Date.now() - probeStarted;
  assert.ok(Array.isArray(probe.jobs));
  assert.ok(probeMs < 800, `Concurrent call was blocked by wait_all (${probeMs}ms)`);

  // Release slow job and confirm wait_all finishes with completed state
  releaseSlow();
  void gateway.tick();
  const finalWait = await waitPromise as any;
  assert.equal(finalWait.done, true);
  assert.deepEqual(finalWait.completed, [slowJob.id]);
  assert.deepEqual(finalWait.pending, []);

  // 6) Kernel v2 budget gates remain green and opendesign_job_read scopes wait_all to multimodal generation jobs
  const gateReport = evaluateKernelGates(OPENDESIGN_KERNEL_TOOLS, kernelInstructions());
  assert.equal(gateReport.ok, true, JSON.stringify(gateReport.violations));
  const jobReadTool = OPENDESIGN_KERNEL_TOOLS.find(tool => tool.name === 'opendesign_job_read');
  assert.ok(jobReadTool);
  assert.match(jobReadTool.description, /wait_all for multimodal generation jobs only/i);
  assert.match(jobReadTool.description, /use status for Motion exports/i);
  assert.match(
    String((jobReadTool.inputSchema as any).properties?.jobIds?.description ?? ''),
    /Multimodal generation job IDs.*wait_all/i,
  );
}));

test('SuperAgent approvalTimeoutMs auto-declines unanswered approval with APPROVAL_TIMED_OUT and 0 paid calls', () => fixture(async store => {
  let generationCalls = 0;
  let observedWaitingState = false;
  let observedTimeoutToolError = '';
  let targetChatId = '';
  const phase1 = {
    call: async (name: string, args: any) => {
      if ((name === 'openmotion_assets_use' || name === 'openmotion_media_use') && args.action === 'generate') {
        generationCalls += 1;
        return { job: { id: 'must-not-run', state: 'queued' } };
      }
      return {};
    },
  } as unknown as Phase1Service;

  const service = new SuperAgentConversations(store, {
    approvalTimeoutMs: 300,
    resolveAgent: async () => '/usr/local/bin/claude',
    runClaude: async ({ mcpConfigPath, onEvent }) => {
      const cfg = JSON.parse(await readFile(mcpConfigPath, 'utf8'));
      const server = cfg.mcpServers.openmotion;

      const genPromise = fetch(server.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...server.headers },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'openmotion_assets_use',
            arguments: { action: 'generate', model: 'account:gpt-image-2', modality: 'image', prompt: 'castle sprite' },
          },
        }),
      });

      const waiting = await waitFor(async () => {
        const current = await service.get(targetChatId);
        return current.state === 'waiting' && current.approvals.length > 0 ? current : null;
      }, 'approval entering waiting state');
      observedWaitingState = waiting.state === 'waiting';

      // Do NOT answer the approval; let approvalTimeoutMs auto-decline it cleanly.
      const res = await (await genPromise).json() as any;
      assert.equal(res.result.isError, true);
      observedTimeoutToolError = String(res.result.content?.[0]?.text ?? '');

      await onEvent({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Fell back to local procedural sprites after approval timed out.' }] },
      });
    },
  });

  try {
    assert.equal(DEFAULT_SUPER_AGENT_APPROVAL_TIMEOUT_MS, 5 * 60_000);
    await service.updatePreferences({ autoMultimodalGeneration: false });
    const chat = await service.create({ engine: 'claude' });
    targetChatId = chat.id;
    await service.start(chat.id, { requestId: 'req-approval-timeout-1', text: 'Build a game with sprites' }, {
      origin: 'http://127.0.0.1:4173',
      phase1: () => phase1,
    });
    const done = await service.waitForChat(chat.id, AbortSignal.timeout(10_000));
    assert.equal(done.state, 'idle', `Unexpected state ${done.state}: ${done.error ?? ''}`);
    assert.equal(observedWaitingState, true);
    assert.match(observedTimeoutToolError, /APPROVAL_TIMED_OUT/);
    assert.equal(done.approvals.length, 0);
    assert.equal(generationCalls, 0, 'Timed-out approval must invoke 0 paid provider calls');
  } finally {
    await service.close();
  }
}));

test('paidGenerationPolicy=forbid and failFastOnApproval reject across HTTP/MCP/gateway/script/SuperAgent with 0 paid calls and surface in inspect/discover', t => fixture(async store => {
  const req = transport(store);
  const gateway = gatewayFor(store);
  t.after(() => gateway.close());

  let providerFetchCalls = 0;
  let codexCalls = 0;
  let scriptExecCalls = 0;

  gateway.options.detect = async () => [
    { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'fixture' },
  ];
  gateway.options.codex = async () => {
    codexCalls += 1;
    return TINY_PNG;
  };
  gateway.options.fetcher = async () => {
    providerFetchCalls += 1;
    return Response.json({ error: 'must not be called' }, { status: 500 });
  };
  t.mock.method(gateway.account, 'summary', async () => ({ state: 'signed-out', plan: 'free', billingUnavailable: false }));

  // 1) Resolve policy helper backwards-compatibility
  assert.equal(resolvePaidGenerationPolicy({ autoMultimodalGeneration: true }), 'auto');
  assert.equal(resolvePaidGenerationPolicy({ autoMultimodalGeneration: false }), 'ask');
  assert.equal(resolvePaidGenerationPolicy({ autoMultimodalGeneration: true, paidGenerationPolicy: 'forbid' }), 'forbid');

  // 2) HTTP preferences validation & persistence for paidGenerationPolicy='forbid' and approvalTimeoutMs
  const badPolicy = await req('/motion-api/super-agent/preferences', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paidGenerationPolicy: 'never' }),
  });
  assert.equal(badPolicy.status, 400);

  const badTimeout = await req('/motion-api/super-agent/preferences', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ approvalTimeoutMs: 5 }),
  });
  assert.equal(badTimeout.status, 400);

  const forbidRes = await req('/motion-api/super-agent/preferences', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paidGenerationPolicy: 'forbid', approvalTimeoutMs: 2_000 }),
  });
  assert.equal(forbidRes.status, 200);
  const forbidBody = await forbidRes.json() as any;
  assert.equal(forbidBody.preferences.paidGenerationPolicy, 'forbid');
  assert.equal(forbidBody.preferences.autoMultimodalGeneration, false);
  assert.equal(forbidBody.preferences.approvalTimeoutMs, 2_000);

  // 3) inspect & capability discover & Kernel v2 discover all surface paidGenerationPolicy='forbid'
  const inspected = await mediaUse(store, { action: 'inspect' }) as any;
  assert.equal(inspected.paidGenerationPolicy, 'forbid');
  assert.match(inspected.paidGenerationNote ?? '', /forbid/i);

  const capList = await capabilityDiscover(store, { action: 'list' }) as any;
  assert.equal(capList.paidGenerationPolicy, 'forbid');

  const capDescribe = await capabilityDiscover(store, { action: 'describe', capabilityId: 'text-to-image' }) as any;
  assert.equal(capDescribe.paidGenerationPolicy, 'forbid');

  const api = makePhase1(store);
  const kernelProviders = await dispatchKernelTool(api, 'opendesign_discover', { target: 'providers' }) as any;
  assert.equal(kernelProviders.paidGenerationPolicy, 'forbid');

  // 4) Direct gateway.submit() rejects with PAID_GENERATION_FORBIDDEN and 0 provider calls
  await assert.rejects(
    () => gateway.submit({
      model: 'codex:image-generation',
      modality: 'image',
      prompt: 'Must be blocked by zero-spend policy',
      requestId: 'forbid-submit-1',
    }),
    (err: any) => err?.code === 'PAID_GENERATION_FORBIDDEN' && /PAID_GENERATION_FORBIDDEN/.test(err?.message ?? ''),
  );
  assert.equal(codexCalls, 0);
  assert.equal(providerFetchCalls, 0);

  // 5) Direct capabilityRun rejects model-backed AND script-backed capabilities with 0 executions,
  //    while dryRun=true still succeeds cleanly without spending.
  await assert.rejects(
    () => capabilityRun(store, {
      action: 'run',
      requestId: 'forbid-cap-model-1',
      capabilityId: 'text-to-image',
      prompt: 'Blocked image',
    }),
    (err: any) => err?.code === 'PAID_GENERATION_FORBIDDEN',
  );
  assert.equal(codexCalls, 0);

  const dryRunResult = await capabilityRun(store, {
    action: 'run',
    requestId: 'forbid-cap-dry-1',
    capabilityId: 'text-to-image',
    prompt: 'Dry run preview',
    dryRun: true,
  }) as any;
  assert.equal(dryRunResult.dryRun, true);
  assert.equal(codexCalls, 0);

  registerCapabilityScriptExecutor('test-paid-script', async () => {
    scriptExecCalls += 1;
    return { outputs: [{ path: 'out.png', mimeType: 'image/png', bytes: TINY_PNG }] };
  });
  await saveCapabilityOverrides(store, [
    {
      id: 'music',
      status: 'live',
      channels: { gui: true, mcp: true },
      executor: { kind: 'script', scriptId: 'test-paid-script' },
    },
  ]);
  t.after(() => unregisterCapabilityScriptExecutor('test-paid-script'));

  await assert.rejects(
    () => capabilityRun(store, {
      action: 'run',
      requestId: 'forbid-cap-script-1',
      capabilityId: 'music',
      prompt: 'Blocked script cap',
    }),
    (err: any) => err?.code === 'PAID_GENERATION_FORBIDDEN',
  );
  assert.equal(scriptExecCalls, 0, 'Script-backed capability must have 0 executor invocations under forbid policy');

  // 6) SuperAgentConversations under paidGenerationPolicy='forbid' rejects immediately (no waiting state, 0 calls)
  //    even when permissionMode='auto' and generationAutoApproved=true, AND under failFastOnApproval=true.
  let superAgentPhase1GenCalls = 0;
  const mockPhase1 = {
    call: async (name: string, args: any) => {
      if (
        ((name === 'openmotion_assets_use' || name === 'openmotion_media_use') && args.action === 'generate')
        || name === 'openmotion_capability_run'
      ) {
        superAgentPhase1GenCalls += 1;
        return { job: { id: 'must-not-run', state: 'queued' } };
      }
      if (name === 'openmotion_media_use' && args.action === 'inspect') {
        return { providers: [], models: [] };
      }
      return {};
    },
  } as unknown as Phase1Service;

  const saService = new SuperAgentConversations(store, {
    resolveAgent: async () => '/usr/local/bin/claude',
    runClaude: async ({ mcpConfigPath, onEvent }) => {
      const cfg = JSON.parse(await readFile(mcpConfigPath, 'utf8'));
      const server = cfg.mcpServers.openmotion;
      const callTool = (id: number, name: string, args: Record<string, unknown>) =>
        fetch(server.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...server.headers },
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
        });

      const inspectRes = await (await callTool(1, 'openmotion_media_use', { action: 'inspect' })).json() as any;
      const inspectPayload = JSON.parse(inspectRes.result.content[0].text);
      assert.ok(inspectPayload.paidGenerationPolicy === 'forbid' || inspectPayload.paidGenerationPolicy === 'ask');

      const genRes = await (await callTool(2, 'openmotion_assets_use', {
        action: 'generate',
        model: 'account:gpt-image-2',
        modality: 'image',
        prompt: 'blocked sprite',
      })).json() as any;
      assert.equal(genRes.result.isError, true);
      assert.match(genRes.result.content[0].text, /PAID_GENERATION_FORBIDDEN/);

      const capRes = await (await callTool(3, 'openmotion_capability_run', {
        capabilityId: 'music',
        prompt: 'blocked bgm',
      })).json() as any;
      assert.equal(capRes.result.isError, true);
      assert.match(capRes.result.content[0].text, /PAID_GENERATION_FORBIDDEN/);

      await onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'Skipped paid generation cleanly.' }] } });
    },
  });
  t.after(() => saService.close());
  t.after(() => superAgentConversations(store).close());

  const sawWaitingStates: string[] = [];
  const saChat = await saService.create({ engine: 'claude', permissionMode: 'auto' });
  // Even if generationAutoApproved was previously flipped on the chat, forbid must override it.
  const chatFile = await saService.file(saChat.id);
  const rawChat = JSON.parse(await readFile(chatFile, 'utf8'));
  rawChat.generationAutoApproved = true;
  await writeFile(chatFile, JSON.stringify(rawChat), 'utf8');

  const unsub = await subscribeChatSnapshots(saService, saChat.id, snapshot => {
    if (snapshot.state === 'waiting' || snapshot.approvals.length > 0) {
      sawWaitingStates.push(snapshot.state);
    }
  });
  t.after(() => unsub());

  await saService.start(saChat.id, { requestId: 'req-forbid-sa-1', text: 'Create game assets' }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => mockPhase1,
  });
  const saDone = await saService.waitForChat(saChat.id, AbortSignal.timeout(10_000));
  assert.equal(saDone.state, 'idle', `Unexpected state ${saDone.state}: ${saDone.error ?? ''}`);
  assert.deepEqual(sawWaitingStates, [], 'forbid policy must never enter waiting state');
  assert.equal(superAgentPhase1GenCalls, 0);

  // 7) Turn-level failFastOnApproval=true also rejects immediately without waiting when policy='ask'
  await saService.updatePreferences({ paidGenerationPolicy: 'ask' });
  const ffChat = await saService.create({ engine: 'claude', permissionMode: 'auto' });
  const sawFailFastWaiting: string[] = [];
  const unsubFf = await subscribeChatSnapshots(saService, ffChat.id, snapshot => {
    if (snapshot.state === 'waiting' || snapshot.approvals.length > 0) sawFailFastWaiting.push(snapshot.state);
  });
  t.after(() => unsubFf());

  await saService.start(
    ffChat.id,
    { requestId: 'req-failfast-sa-1', text: 'Create assets headless', failFastOnApproval: true },
    { origin: 'http://127.0.0.1:4173', phase1: () => mockPhase1 },
  );
  const ffDone = await saService.waitForChat(ffChat.id, AbortSignal.timeout(10_000));
  assert.equal(ffDone.state, 'idle', `Unexpected state ${ffDone.state}: ${ffDone.error ?? ''}`);
  assert.deepEqual(sawFailFastWaiting, [], 'failFastOnApproval must never enter waiting state');
  assert.equal(superAgentPhase1GenCalls, 0);
}));

test('SuperAgent streams liveMediaJobs updates during wait_all without blocking UI progress', t => fixture(async store => {
  const gateway = gatewayFor(store);
  t.after(() => gateway.close());
  gateway.options.detect = async () => [
    { id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'fixture' },
  ];
  gateway.options.codex = async () => {
    await delay(50);
    return TINY_PNG;
  };

  const api = makePhase1(store);
  const job = await gateway.submit({
    model: 'codex:image-generation',
    modality: 'image',
    prompt: 'Live progress test sprite',
    requestId: 'live-wait-all-1',
  });
  // Start processing shortly after wait_all subscribes so SSE streams live state transitions.
  const tickTimer = setTimeout(() => { void gateway.tick().catch(() => {}); }, 25);
  t.after(() => clearTimeout(tickTimer));

  const observedPhases: string[] = [];
  const saService = new SuperAgentConversations(store, {
    resolveAgent: async () => '/usr/local/bin/claude',
    runClaude: async ({ mcpConfigPath, onEvent }) => {
      const cfg = JSON.parse(await readFile(mcpConfigPath, 'utf8'));
      const server = cfg.mcpServers.openmotion;
      const res = await (await fetch(server.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...server.headers },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'openmotion_assets_use',
            arguments: { action: 'wait_all', jobIds: [job.id], waitMs: 5_000 },
          },
        }),
      })).json() as any;
      assert.equal(res.result.isError, false);
      const parsed = JSON.parse(res.result.content[0].text);
      assert.equal(parsed.done, true);
      assert.deepEqual(parsed.completed, [job.id]);
      await onEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'Sprite ready.' }] } });
    },
  });
  t.after(() => saService.close());

  const chat = await saService.create({ engine: 'claude' });
  const unsub = await subscribeChatSnapshots(saService, chat.id, snapshot => {
    const tracked = snapshot.turnActivity?.liveMediaJobs?.find(item => item.id === job.id);
    if (tracked) observedPhases.push(`${tracked.state}:${tracked.stage ?? ''}`);
  });
  t.after(() => unsub());

  await saService.start(chat.id, { requestId: 'req-live-wait-all-1', text: 'Wait for sprite' }, {
    origin: 'http://127.0.0.1:4173',
    phase1: () => api,
  });
  const done = await saService.waitForChat(chat.id, AbortSignal.timeout(10_000));
  assert.equal(done.state, 'idle', `Unexpected state ${done.state}: ${done.error ?? ''}`);
  assert.ok(
    observedPhases.some(entry => entry.startsWith('completed:')),
    `Expected liveMediaJobs to stream completed update during wait_all, saw: ${JSON.stringify(observedPhases)}`,
  );
}));

test('MCP model & capability discovery stays compact (<3K tokens / <12 KB) even with large verbose catalogs', t => fixture(async store => {
  const gateway = gatewayFor(store);
  t.after(() => gateway.close());
  gateway.options.detect = async () => [];
  t.mock.method(gateway.account, 'summary', async () => ({ state: 'signed-in', plan: 'plus', billingUnavailable: false }));

  // Synthesize 45 verbose models with long descriptions, nativeOptions, and 25 choice options each
  const verboseModels: Model[] = Array.from({ length: 45 }, (_, idx) => ({
    id: `account:verbose-image-model-${idx}`,
    provider: 'account',
    modelId: `verbose-image-model-${idx}`,
    label: `Verbose Image Model ${idx}`,
    modality: 'image',
    mode: 'text-to-image',
    description: `${'High-resolution multimodal generator with extensive documentation. '.repeat(6)}#${idx}`,
    available: true,
    source: 'live',
    defaults: { aspect_ratio: '1:1' },
    nativeOptions: [{ name: 'aspect_ratio', type: 'string', description: 'Redundant native schema copy' }] as any,
    generationOptions: {
      delivery: 'provider',
      fields: [
        {
          key: 'aspect_ratio',
          label: 'Aspect ratio',
          kind: 'choice',
          default: 'ratio-0',
          choices: Array.from({ length: 25 }, (__, c) => ({ value: `ratio-${c}`, label: `Ratio ${c}` })),
        },
      ],
    },
  }));
  t.mock.method(gateway.account, 'mediaModels', async () => verboseModels);

  // Direct compaction helper check
  const compacted = compactModelForDiscovery(verboseModels[0]) as any;
  assert.equal('nativeOptions' in compacted, false);
  assert.ok((compacted.description?.length ?? 0) <= 160);
  const opt = compacted.generationOptions?.fields?.[0];
  assert.equal(opt.choices.length, 12);
  assert.equal(opt.choicesTotal, 25);

  // MCP action='models' defaults to 15 compact entries and stays well under 12 KB (~3K tokens)
  const mcpModels = await mediaUse(store, { action: 'models', provider: 'account', modality: 'image' }, undefined, undefined, { channel: 'mcp' }) as any;
  assert.equal(mcpModels.catalogs.length, 1);
  const accountPage = mcpModels.catalogs[0];
  assert.equal(accountPage.models.length, MCP_DEFAULT_MODEL_PAGE_LIMIT);
  assert.equal(accountPage.total, 45);
  assert.equal(accountPage.nextOffset, MCP_DEFAULT_MODEL_PAGE_LIMIT);
  const mcpModelsBytes = Buffer.byteLength(JSON.stringify(mcpModels), 'utf8');
  assert.ok(mcpModelsBytes < 12_000, `Expected compact MCP models payload < 12KB, got ${mcpModelsBytes} bytes`);

  // MCP action='inspect' stays well under 12 KB
  const mcpInspect = await mediaUse(store, { action: 'inspect' }, undefined, undefined, { channel: 'mcp' }) as any;
  const mcpInspectBytes = Buffer.byteLength(JSON.stringify(mcpInspect), 'utf8');
  assert.ok(mcpInspectBytes < 12_000, `Expected compact MCP inspect payload < 12KB, got ${mcpInspectBytes} bytes`);

  // MCP capability_discover list & describe stay well under 12 KB
  const mcpCapList = await capabilityDiscover(store, { action: 'list' }, undefined, 'mcp') as any;
  const mcpCapListBytes = Buffer.byteLength(JSON.stringify(mcpCapList), 'utf8');
  assert.ok(mcpCapListBytes < 12_000, `Expected compact MCP capability list < 12KB, got ${mcpCapListBytes} bytes`);

  const mcpCapDescribe = await capabilityDiscover(store, { action: 'describe', capabilityId: 'text-to-image' }, undefined, 'mcp') as any;
  assert.equal(mcpCapDescribe.capability.compatibleModels.length, 12);
  assert.equal(mcpCapDescribe.capability.compatibleModelTotal, 45);
  assert.equal(mcpCapDescribe.capability.hasMoreModels, true);
  const mcpCapDescribeBytes = Buffer.byteLength(JSON.stringify(mcpCapDescribe), 'utf8');
  assert.ok(mcpCapDescribeBytes < 12_000, `Expected compact MCP capability describe < 12KB, got ${mcpCapDescribeBytes} bytes`);
}));

test('MCP capability_discover surfaces structured supportedParameters hints on MCP only (never GUI) for models like seedream-5.0-flash', t => fixture(async store => {
  const gateway = gatewayFor(store);
  t.after(() => gateway.close());
  gateway.options.detect = async () => [];
  t.mock.method(gateway.account, 'summary', async () => ({ state: 'signed-in', plan: 'plus', billingUnavailable: false }));
  t.mock.method(gateway.account, 'mediaModels', async () => [{
    id: 'account:seedream-5.0-flash',
    provider: 'account',
    modelId: 'seedream-5.0-flash',
    label: 'Seedream 5.0 Flash',
    modality: 'image',
    mode: 'text-to-image',
    available: true,
    source: 'live',
  } as Model]);

  const mcpCapList = await capabilityDiscover(store, { action: 'list', modality: 'image' }, undefined, 'mcp') as any;
  const t2iCap = mcpCapList.capabilities.find((c: any) => c.id === 'text-to-image');
  assert.equal(t2iCap?.recommendedModel, 'account:seedream-5.0-flash');
  assert.equal(t2iCap?.recommendedModelParameters?.operation, 'generate');
  assert.deepEqual(t2iCap?.recommendedModelParameters?.fields?.[0]?.choices, ['1K', '1.5K', '2K']);

  const guiCapList = await capabilityDiscover(store, { action: 'list', modality: 'image' }, undefined, 'gui') as any;
  const guiT2i = guiCapList.capabilities.find((c: any) => c.id === 'text-to-image');
  assert.equal('recommendedModelParameters' in guiT2i, false);

  const mcpCapDescribe = await capabilityDiscover(store, { action: 'describe', capabilityId: 'text-to-image' }, undefined, 'mcp') as any;
  const seedream = mcpCapDescribe.capability.compatibleModels.find((m: any) => m.id === 'account:seedream-5.0-flash');
  assert.equal(seedream?.supportedParameters?.operation, 'generate');
  assert.deepEqual(seedream?.supportedParameters?.fields?.[0]?.choices, ['1K', '1.5K', '2K']);
  assert.ok(Buffer.byteLength(JSON.stringify(mcpCapDescribe), 'utf8') < 12_000);
}));

test('MCP discovery is operation-aware (referenceCount), canonicalizes asymmetric resolutionGroups, and stays <12KB on worst-case profiled catalogs', t => fixture(async store => {
  const gateway = gatewayFor(store);
  t.after(() => gateway.close());
  gateway.options.detect = async () => [];
  t.mock.method(gateway.account, 'summary', async () => ({ state: 'signed-in', plan: 'plus', billingUnavailable: false }));
  const asymmetricModel = {
    id: 'account:gpt-image-2',
    provider: 'account',
    modelId: 'gpt-image-2',
    label: 'GPT Image 2',
    modality: 'image',
    mode: 'text-to-image',
    supportsImageReference: true,
    maxInputImages: 4,
    available: true,
    source: 'live',
    nativeOptions: {
      profiles: {
        generations: {
          default: { aspect_ratio: '1:1', resolution: '1K' },
          profiles: [
            // Deliberately unsorted resolution order to verify canonical grouping
            { aspect_ratio: '1:1', resolution: '2K' },
            { aspect_ratio: '1:1', resolution: '1K' },
            { aspect_ratio: '4:3', resolution: '1K' },
            { aspect_ratio: '4:3', resolution: '2K' },
            { aspect_ratio: '16:9', resolution: '2K' },
            { aspect_ratio: '9:16', resolution: '2K' },
          ],
        },
        edits: {
          default: { aspect_ratio: '1:1', resolution: '1K' },
          profiles: [
            { aspect_ratio: '1:1', resolution: '1K' },
            { aspect_ratio: '1:1', resolution: '2K' },
            { aspect_ratio: '9:16', resolution: '1K' },
          ],
        },
      },
    },
  } as unknown as Model;
  t.mock.method(gateway.account, 'mediaModels', async () => [asymmetricModel]);

  // Raw media_use models exposes generate resolutionGroups AND editResolutionGroups when edits differ
  const mcpModels = await mediaUse(store, { action: 'models', provider: 'account', modality: 'image' }, undefined, undefined, { channel: 'mcp' }) as any;
  const modelEntry = mcpModels.catalogs[0].models.find((m: any) => m.id === 'account:gpt-image-2');
  assert.equal(modelEntry?.generationOptions?.operation, 'generate');
  assert.deepEqual(modelEntry?.generationOptions?.resolutionGroups, [
    { resolutions: ['1K', '2K'], aspectRatios: ['1:1', '4:3'] },
    { resolutions: ['2K'], aspectRatios: ['16:9', '9:16'] },
  ]);
  assert.deepEqual(modelEntry?.generationOptions?.editResolutionGroups, [
    { resolutions: ['1K', '2K'], aspectRatios: ['1:1'] },
    { resolutions: ['1K'], aspectRatios: ['9:16'] },
  ]);

  // capability_discover describe with referenceCount=0 uses generations profiles
  const genDescribe = await capabilityDiscover(store, { action: 'describe', capabilityId: 'text-to-image' }, undefined, 'mcp') as any;
  const genModel = genDescribe.capability.compatibleModels.find((m: any) => m.id === 'account:gpt-image-2');
  assert.equal(genModel?.supportedParameters?.operation, 'generate');
  assert.deepEqual(genModel?.supportedParameters?.resolutionGroups, [
    { resolutions: ['1K', '2K'], aspectRatios: ['1:1', '4:3'] },
    { resolutions: ['2K'], aspectRatios: ['16:9', '9:16'] },
  ]);

  // capability_discover describe with referenceCount=1 switches to edit profiles
  const editDescribe = await capabilityDiscover(store, { action: 'describe', capabilityId: 'text-to-image', referenceCount: 1 }, undefined, 'mcp') as any;
  const editModel = editDescribe.capability.compatibleModels.find((m: any) => m.id === 'account:gpt-image-2');
  assert.equal(editModel?.supportedParameters?.operation, 'edit');
  assert.deepEqual(editModel?.supportedParameters?.resolutionGroups, [
    { resolutions: ['1K', '2K'], aspectRatios: ['1:1'] },
    { resolutions: ['1K'], aspectRatios: ['9:16'] },
  ]);

  // Worst-case asymmetric catalog: 20 models x 32 ratios x varying resolutions stays strictly < 12 KB on BOTH surfaces
  const worstCaseModels: Model[] = Array.from({ length: 20 }, (_, mIdx) => {
    const profiles = Array.from({ length: 32 }, (__, rIdx) => {
      const ratio = `${rIdx + 1}:10`;
      const resList = rIdx % 3 === 0 ? ['1K', '2K', '4K'] : rIdx % 3 === 1 ? ['2K', '4K'] : ['2K'];
      return resList.map(resolution => ({ aspect_ratio: ratio, resolution }));
    }).flat();
    return {
      id: `account:wide-profile-model-${mIdx}`,
      provider: 'account',
      modelId: `wide-profile-model-${mIdx}`,
      label: `Wide Profile Model ${mIdx}`,
      modality: 'image',
      mode: 'text-to-image',
      description: 'High-resolution profiled image generator with many aspect ratio combinations.',
      available: true,
      source: 'live',
      nativeOptions: {
        profiles: { generations: { default: { aspect_ratio: '1:10', resolution: '2K' }, profiles } },
      },
    } as unknown as Model;
  });
  t.mock.method(gateway.account, 'mediaModels', async () => worstCaseModels);

  const bigModels = await mediaUse(store, { action: 'models', provider: 'account', modality: 'image' }, undefined, undefined, { channel: 'mcp' }) as any;
  const bigModelsBytes = Buffer.byteLength(JSON.stringify(bigModels), 'utf8');
  assert.ok(bigModelsBytes < 12_000, `Expected worst-case profiled MCP models < 12KB, got ${bigModelsBytes} bytes`);
  assert.equal(bigModels.catalogs[0].hasMore, true);

  const bigDescribe = await capabilityDiscover(store, { action: 'describe', capabilityId: 'text-to-image' }, undefined, 'mcp') as any;
  const bigDescribeBytes = Buffer.byteLength(JSON.stringify(bigDescribe), 'utf8');
  assert.ok(bigDescribeBytes < 12_000, `Expected worst-case profiled MCP describe < 12KB, got ${bigDescribeBytes} bytes`);
  assert.equal(bigDescribe.capability.hasMoreModels, true);

  // Multi-page pagination on trimmed 40-model catalog advances monotonically through every unique model without looping
  const fortyModels: Model[] = Array.from({ length: 40 }, (_, mIdx) => ({
    ...worstCaseModels[mIdx % worstCaseModels.length],
    id: `account:paged-profile-${mIdx}`,
    modelId: `paged-profile-${mIdx}`,
    label: `Paged Profile ${mIdx}`,
  }));
  t.mock.method(gateway.account, 'mediaModels', async () => fortyModels);
  const seenIds = new Set<string>();
  let cursor: number | null = 0;
  let pagesWalked = 0;
  while (cursor !== null && pagesWalked < 20) {
    pagesWalked++;
    const pageResp = await mediaUse(store, { action: 'models', provider: 'account', modality: 'image', offset: cursor }, undefined, undefined, { channel: 'mcp' }) as any;
    assert.ok(Buffer.byteLength(JSON.stringify(pageResp), 'utf8') < 12_000);
    const cat = pageResp.catalogs[0];
    for (const m of cat.models) seenIds.add(m.id);
    if (cat.nextOffset !== null && cat.nextOffset !== undefined) {
      assert.ok(cat.nextOffset > cursor, `Expected nextOffset (${cat.nextOffset}) > cursor (${cursor})`);
      cursor = cat.nextOffset;
    } else {
      cursor = null;
    }
  }
  assert.equal(cursor, null, 'Expected pagination to terminate cleanly');
  assert.equal(seenIds.size, 40, `Expected all 40 unique models across trimmed pages, got ${seenIds.size}`);

  // Reference-count recommendation consistency + symmetric edit diff + Kernel v2 schema acceptance
  const noRefModel = {
    id: 'account:noref',
    provider: 'account',
    modelId: 'noref',
    label: 'No Ref Model',
    modality: 'image',
    mode: 'text-to-image',
    supportsImageReference: false,
    available: true,
    source: 'live',
  } as unknown as Model;
  const symmetricDiffModel = {
    id: 'account:withref',
    provider: 'account',
    modelId: 'withref',
    label: 'With Ref Model',
    modality: 'image',
    mode: 'text-to-image',
    supportsImageReference: true,
    maxInputImages: 4,
    available: true,
    source: 'live',
    nativeOptions: {
      profiles: {
        generations: { default: { aspect_ratio: '1:1', resolution: '1K' }, profiles: [{ aspect_ratio: '1:1', resolution: '1K' }] },
        edits: { default: { aspect_ratio: '9:16', resolution: '2K' }, profiles: [{ aspect_ratio: '9:16', resolution: '2K' }] },
      },
    },
  } as unknown as Model;
  t.mock.method(gateway.account, 'mediaModels', async () => [noRefModel, symmetricDiffModel]);

  const refDescribe = await capabilityDiscover(store, { action: 'describe', capabilityId: 'text-to-image', referenceCount: 2 }, undefined, 'mcp') as any;
  assert.equal(refDescribe.capability.recommendedModel, 'account:withref');
  assert.equal(refDescribe.capability.compatibleModelCount, 1);
  assert.equal(refDescribe.capability.recommendedModelParameters?.operation, 'edit');
  assert.deepEqual(refDescribe.capability.compatibleModels.map((m: any) => m.id), ['account:withref']);

  const symModels = await mediaUse(store, { action: 'models', provider: 'account', modality: 'image' }, undefined, undefined, { channel: 'mcp' }) as any;
  const withRefEntry = symModels.catalogs[0].models.find((m: any) => m.id === 'account:withref');
  assert.ok(Array.isArray(withRefEntry?.generationOptions?.editFields), 'Expected editFields on symmetric edit diff');
  const editRatio = withRefEntry.generationOptions.editFields.find((f: any) => f.key === 'aspect_ratio');
  assert.deepEqual(editRatio?.choices, ['9:16']);

  // Verify Kernel v2 opendesign_discover schema accepts referenceCount
  const { OPENDESIGN_KERNEL_TOOLS } = await import('../shared/opendesign-kernel-tools.ts');
  const discoverTool = OPENDESIGN_KERNEL_TOOLS.find(tool => tool.name === 'opendesign_discover') as any;
  assert.ok(discoverTool?.inputSchema?.properties?.referenceCount, 'Expected opendesign_discover inputSchema to include referenceCount');

  // describe rejects out-of-range referenceCount (e.g., referenceCount=0 on image-edit which requires >=1)
  await assert.rejects(
    () => capabilityDiscover(store, { action: 'describe', capabilityId: 'image-edit', referenceCount: 0 }, undefined, 'mcp'),
    /referenceCount must be an integer between/,
  );

  // Asymmetric generate + symmetric edit emits explicit empty editResolutionGroups: []
  const editUnrestrictedModel = {
    id: 'account:unrestricted-edit',
    provider: 'account',
    modelId: 'unrestricted-edit',
    label: 'Unrestricted Edit',
    modality: 'image',
    mode: 'text-to-image',
    supportsImageReference: true,
    available: true,
    source: 'live',
    nativeOptions: {
      profiles: {
        generations: {
          default: { aspect_ratio: '1:1', resolution: '1K' },
          profiles: [
            { aspect_ratio: '1:1', resolution: '1K' },
            { aspect_ratio: '1:1', resolution: '2K' },
            { aspect_ratio: '9:16', resolution: '2K' },
          ],
        },
        edits: {
          default: { aspect_ratio: '1:1', resolution: '1K' },
          profiles: [
            { aspect_ratio: '1:1', resolution: '1K' },
            { aspect_ratio: '1:1', resolution: '2K' },
            { aspect_ratio: '9:16', resolution: '1K' },
            { aspect_ratio: '9:16', resolution: '2K' },
          ],
        },
      },
    },
  } as unknown as Model;
  // Single pathological model with 13,000-char defaults stays < 12 KB
  const hugeDefaultsModel = {
    id: 'account:huge-defaults',
    provider: 'account',
    modelId: 'huge-defaults',
    label: 'Huge Defaults',
    modality: 'image',
    mode: 'text-to-image',
    available: true,
    source: 'live',
    defaults: { negative_prompt: 'x'.repeat(13_000) },
  } as unknown as Model;
  t.mock.method(gateway.account, 'mediaModels', async () => [editUnrestrictedModel]);
  const unresResp = await mediaUse(store, { action: 'models', provider: 'account', modality: 'image' }, undefined, undefined, { channel: 'mcp' }) as any;
  const unresEntry = unresResp.catalogs[0].models.find((m: any) => m.id === 'account:unrestricted-edit');
  assert.deepEqual(unresEntry?.generationOptions?.editResolutionGroups, []);

  t.mock.method(gateway.account, 'mediaModels', async () => [hugeDefaultsModel]);
  const hugeResp = await mediaUse(store, { action: 'models', provider: 'account', modality: 'image' }, undefined, undefined, { channel: 'mcp' }) as any;
  assert.ok(Buffer.byteLength(JSON.stringify(hugeResp), 'utf8') <= 11_500, 'Expected oversized single model with 13KB defaults to stay <= 11.5KB');

  // Single pathological model with 13KB limits and oversized recommendedCapabilities still respects hard MCP byte cap in both media_use and capability_discover
  const hugeLimitsModel = {
    id: 'account:huge-limits',
    provider: 'account',
    modelId: 'huge-limits',
    label: 'Huge Limits',
    modality: 'image',
    mode: 'text-to-image',
    available: true,
    source: 'live',
    limits: { note: 'z'.repeat(13_000) },
    recommendedCapabilities: Array.from({ length: 400 }, (_, i) => `cap-tag-${i}-${'y'.repeat(25)}`),
  } as unknown as Model;
  t.mock.method(gateway.account, 'mediaModels', async () => [hugeLimitsModel]);
  const hugeLimitsResp = await mediaUse(store, { action: 'models', provider: 'account', modality: 'image' }, undefined, undefined, { channel: 'mcp' }) as any;
  assert.ok(Buffer.byteLength(JSON.stringify(hugeLimitsResp), 'utf8') <= 11_500, 'Expected oversized single model with 13KB limits to stay <= 11.5KB in media_use');
  const hugeDescribeResp = await capabilityDiscover(store, { action: 'describe', capabilityId: 'text-to-image' }, undefined, 'mcp') as any;
  assert.ok(Buffer.byteLength(JSON.stringify(hugeDescribeResp), 'utf8') <= 11_500, 'Expected oversized single model with 13KB limits to stay <= 11.5KB in capability_discover describe');
}));

test('Single-owner prompt slimming removes cross-layer contradictions and keeps key reference docs below truncation budgets', async () => {
  // Super Agent prompts do not double-inject gameAssetInstructions and carry Codex code-mode wait_all / timeout guidance
  for (const [label, prompt] of [
    ['SUPER_AGENT_INSTRUCTIONS', SUPER_AGENT_INSTRUCTIONS],
    ['CLAUDE_SUPER_AGENT_INSTRUCTIONS', CLAUDE_SUPER_AGENT_INSTRUCTIONS],
  ] as const) {
    assert.equal(prompt.includes(gameAssetInstructions), false, `${label} must not duplicate gameAssetInstructions`);
    assert.ok(prompt.length < 13_500, `${label} exceeded slim budget: ${prompt.length} chars`);
    assert.match(prompt, /wait_all/);
    assert.match(prompt, /GENERATION_TIMED_OUT/);
    assert.match(prompt, /paidGenerationPolicy/);
  }
  assert.match(SUPER_AGENT_INSTRUCTIONS, /yield_time_ms/);

  // Tightened workflow reference docs remain well under Codex 10K-token (~40KB) truncation ceiling
  const repoRoot = path.resolve(pluginRoot);
  const [playableAd, mediaSkill, accountRef, gameSkill] = await Promise.all([
    readFile(path.join(repoRoot, 'skills/openmotion-game/references/game-playable-ad.md'), 'utf8'),
    readFile(path.join(repoRoot, 'skills/openmotion-media/SKILL.md'), 'utf8'),
    readFile(path.join(repoRoot, 'skills/openmotion-media/references/providers/account.md'), 'utf8'),
    readFile(path.join(repoRoot, 'skills/openmotion-game/SKILL.md'), 'utf8'),
  ]);

  assert.ok(Buffer.byteLength(playableAd, 'utf8') < 12_000, `game-playable-ad.md too large: ${Buffer.byteLength(playableAd, 'utf8')} bytes`);
  assert.ok(Buffer.byteLength(mediaSkill, 'utf8') < 7_000, `openmotion-media/SKILL.md too large: ${Buffer.byteLength(mediaSkill, 'utf8')} bytes`);
  assert.ok(Buffer.byteLength(accountRef, 'utf8') < 7_500, `providers/account.md too large: ${Buffer.byteLength(accountRef, 'utf8')} bytes`);
  assert.match(gameSkill, /wait_all/);
  assert.match(gameSkill, /paidGenerationPolicy/);
  assert.match(mediaSkill, /wait_all/);
  assert.match(mediaSkill, /paidGenerationPolicy/);
});

test('Flare model discovery and capability dry runs agree on quality, published pairs and reference ranges', t => fixture(async store => {
  const gateway = gatewayFor(store);
  t.after(() => gateway.close());
  gateway.options.detect = async () => [];
  t.mock.method(gateway.account, 'summary', async () => ({ state: 'signed-in', plan: 'plus', billingUnavailable: false }));
  const model: Model = {
    id: 'account:gpt-image-2.6-flare', provider: 'account', modelId: 'gpt-image-2.6-flare',
    label: 'Flare', modality: 'image', mode: 'text-to-image', source: 'live',
    supportsImageReference: true, maxInputImages: 3, defaults: { quality: 'high' },
    nativeOptions: {
      quality: { values: ['high', 'low', 'medium'], default: 'high' },
      profiles: {
        generations: { profiles: [{ aspect_ratio: '1:1', resolution: '1K' }, { aspect_ratio: '16:9', resolution: '2K' }] },
        edits: { profiles: [{ aspect_ratio: '1:1', resolution: '2K' }, { aspect_ratio: '3:2', resolution: '1K' }] },
      },
    },
  };
  t.mock.method(gateway.account, 'mediaModels', async () => [{ ...model, id: 'account:other', modelId: 'other' }, model]);
  const api = makePhase1(store);
  const run = (capabilityId: string, count: number, parameters: Record<string, unknown>) =>
    dispatchKernelTool(api, 'opendesign_capability_run', {
      capabilityId, model: model.id, prompt: 'A mug', dryRun: true, parameters,
      references: Array.from({ length: count }, () => ({ assetId: crypto.randomUUID(), versionId: crypto.randomUUID() })),
    });
  for (const referenceCount of [0, 1]) {
    const response = await dispatchKernelTool(api, 'opendesign_discover', {
      target: 'models', action: 'describe', model: model.id, referenceCount,
    }) as any;
    const entries = response.catalogs.flatMap((catalog: any) => catalog.models);
    assert.deepEqual(entries.map((entry: any) => entry.id), [model.id]);
    const entry = entries[0];
    assert.deepEqual(entry.reference_images['text-to-image'], { min: 0, max: 0 });
    assert.deepEqual(entry.reference_images['shot-image'], { min: 0, max: 0 });
    assert.deepEqual(entry.reference_images['image-edit'], { min: 1, max: 3 });
    assert.deepEqual(entry.reference_images['image-blend'], { min: 2, max: 3 });
    const options = entry.generationOptions;
    assert.equal(options.operation, referenceCount ? 'edit' : 'generate');
    const qualities = options.fields.find((field: any) => field.key === 'quality').choices;
    assert.deepEqual(qualities, ['low', 'medium']);
    assert.doesNotMatch(JSON.stringify(entry), /"high"/);
    const capability = referenceCount ? 'image-edit' : 'text-to-image';
    assert.equal(options.resolutionGroups.length, 2);
    for (const group of options.resolutionGroups) {
      for (const aspect_ratio of group.aspectRatios) for (const resolution of group.resolutions) {
        for (const quality of qualities) {
          const result = await run(capability, referenceCount, { quality, output: { aspect_ratio, resolution } }) as any;
          assert.equal(result.dryRun, true);
        }
      }
    }
    await assert.rejects(run(capability, referenceCount, { quality: 'high' }), /quality.*allowed: low, medium/);
    await assert.rejects(run(capability, referenceCount, { output: { aspect_ratio: '1:1', resolution: '4K' } }),
      referenceCount ? /available: 1:1\/2K/ : /available: 1:1\/1K/);
  }
  for (const capability of ['text-to-image', 'shot-image']) {
    await assert.rejects(run(capability, 1, {}), /image-edit.*omit/);
  }
  await assert.rejects(run('text-to-image', 2, {}), /image-edit/);
  await assert.rejects(run('image-edit', 4, {}), /at most 3/);
  assert.equal((await run('image-edit', 3, {}) as any).dryRun, true);
  assert.equal(model.defaults?.quality, 'high');
}));

test('Raw Flare MCP submissions enforce dry-run quality choices before queuing and preserve Studio defaults', t => fixture(async store => {
  const gateway = gatewayFor(store);
  t.after(() => gateway.close());
  gateway.options.detect = async () => [];
  const model: Model = {
    id: 'account:gpt-image-2.6-flare', provider: 'account', modelId: 'gpt-image-2.6-flare',
    label: 'Flare', modality: 'image', mode: 'text-to-image', source: 'live',
    defaults: { quality: 'high' },
    nativeOptions: { quality: { values: ['high', 'low', 'medium'], default: 'high' } },
  };
  t.mock.method(gateway.account, 'summary', async () => ({ state: 'signed-in', plan: 'plus', billingUnavailable: false }));
  t.mock.method(gateway.account, 'readLocalSessionState', async () => ({ signedIn: true, identity: 'test-account' }));
  t.mock.method(gateway.account, 'mediaModels', async () => [model]);
  const api = makePhase1(store);
  const raw = { model: model.id, modality: 'image', prompt: 'A mug' } as const;
  for (const flags of [{ dryRun: true }, { dryRun: false }, {}]) {
    await assert.rejects(dispatchKernelTool(api, 'opendesign_capability_run', {
      ...raw, ...flags, requestId: crypto.randomUUID(), parameters: { quality: 'high' },
    }), { code: 'OPTIONS_INVALID', message: /quality.*allowed: low, medium/ });
  }
  const surfaces = ['mcp_assets_use', 'mcp_media_use'] as const;
  for (const entrySurface of surfaces) {
    await assert.rejects(gateway.submit({
      ...raw, parameters: { quality: 'high' },
    }, undefined, { entrySurface }), { code: 'OPTIONS_INVALID', message: /quality.*allowed: low, medium/ });
  }
  assert.deepEqual(await gateway.listJobs(), []);
  await dispatchKernelTool(api, 'opendesign_capability_run', { ...raw, requestId: crypto.randomUUID() });
  const [job] = await gateway.listJobs();
  assert.equal(job.state, 'queued');
  assert.equal(job.model.defaults?.quality, undefined);
  assert.equal(job.parameters.quality, undefined);
  for (const entrySurface of surfaces) {
    const submitted = await gateway.submit(raw, undefined, { entrySurface });
    assert.equal(submitted.model.defaults?.quality, undefined);
    assert.equal(submitted.parameters.quality, undefined);
  }
  await dispatchKernelTool(api, 'opendesign_capability_run', {
    ...raw, requestId: crypto.randomUUID(), parameters: { quality: 'medium' },
  });
  await capabilityRun(store, { ...raw, requestId: crypto.randomUUID() }, undefined, 'gui');
  const jobs = await gateway.listJobs();
  assert.ok(jobs.some(item => item.entrySurface === 'mcp_capability_run' && item.parameters.quality === 'medium'));
  assert.equal(jobs.find(item => item.entrySurface === 'studio')?.model.defaults?.quality, 'high');
}));
