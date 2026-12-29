import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fixture } from './fixtures.ts';
import { createTracker } from '../tracking/core.ts';
import { omEvents } from '../tracking/events.ts';
import { extractUpstreamErrorCode, mediaGenerationError, normalizeCancelPhase, trackingError } from '../tracking/tool-fields.ts';
import { classifyRejectionError } from '../gateway/media-telemetry.ts';
import { gatewayFor, ModelGateway } from '../gateway/service.ts';
import { busyQueueGuidanceForJob, mediaUse } from '../gateway/media-use.ts';
import { capabilityRun, jobManage } from '../gateway/capability-center.ts';
import { assetOperation } from '../gateway/asset-operations.ts';
import { accountTerminalTaskMessage, OpenDesignAccount } from '../gateway/account.ts';
import { clearLocalAgentResolveCache, detectAgents, generateCodexImage } from '../gateway/agents.ts';
import { OPEN_DESIGN_MEDIA_MODELS_PATH, productionApi } from '../gateway/opendesign.ts';
import type { Fetcher } from '../gateway/network.ts';

function fakeTracker() {
  const events: any[] = [];
  const tracking = createTracker({
    registry: omEvents,
    entrypoint: 'mcp',
    enabled: true,
    flushIntervalMs: 0,
    send: async batch => {
      events.push(...batch);
      return 'accepted';
    },
  });
  return { tracking, events };
}

const png1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64',
);

// Distinct 1x1 red PNG so multi-image tests can tell `image.png` apart from `draft.png`.
const pngRed = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

// Valid 1-second silent WAV header + minimal PCM samples (>= 24 bytes, recognized by mediaType as audio/wav).
const wavSample = (() => {
  const dataBytes = 64;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(8000, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
})();

async function seedSignedInGatewayAccount(
  gateway: ModelGateway,
  fetcher: Fetcher,
  syncModels = true,
  options: { plan?: string; concurrencyLimit?: number } = {},
) {
  const plan = options.plan ?? 'pro';
  const wrappedFetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    if (url.endsWith('/api/v1/billing/summary')) {
      return Response.json({
        membershipTier: plan === 'free' ? null : plan,
        totalAvailableCreditsUsd: '10.00',
        ...(options.concurrencyLimit !== undefined ? { concurrencyLimit: options.concurrencyLimit } : {}),
      });
    }
    if (url.endsWith('/api/v1/workspaces')) {
      return Response.json({ items: [] });
    }
    return fetcher(input, init);
  }) as Fetcher;
  const account = new OpenDesignAccount(gateway.store.directory, {
    pollMs: 1,
    fetcher: wrappedFetcher,
    download: wrappedFetcher,
    run: async args => {
      if (args[0] === 'model') return JSON.stringify({ source: 'remote', data: [{ id: 'gpt-text', enabled: true }] });
      throw new Error(`unexpected vela CLI call: ${args.join(' ')}`);
    },
  });
  await mkdir(account.root, { recursive: true, mode: 0o700 });
  await mkdir(account.home, { recursive: true, mode: 0o700 });
  await writeFile(path.join(account.root, 'session.json'), JSON.stringify({
    id: 'sess-lane',
    apiUrl: productionApi,
    controlKey: 'prod-control-key',
    controlKeyId: 'ck-lane',
    confirmedPlan: plan,
  }), { mode: 0o600 });
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({
    profiles: {
      prod: {
        apiUrl: productionApi,
        user: { id: 'user-lane', plan },
        controlKey: 'prod-control-key',
        controlKeyId: 'ck-lane',
        runtimeKey: 'rt-lane',
      },
    },
  }), { mode: 0o600 });
  gateway.account = account;
  await account.summary(true);
  if (syncModels) await account.models(true);
  return account;
}

const accountCatalogResponse = () => Response.json({
  models: [
    { model: 'seedream-5.0-flash', kind: 'image', enabled: true, capabilities: { edits: true, max_input_images: 4 } },
    { model: 'elevenlabs-sound-v3', kind: 'audio_sound_effects', enabled: true, capabilities: {} },
    { model: 'seedance-2.0-fast', kind: 'video', enabled: true, capabilities: {} },
  ],
});

function abortableResponse(signal: AbortSignal | null | undefined, resolvers: (() => void)[], makeResponse: () => Response): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason ?? new Error('aborted')); return; }
    const onAbort = () => reject(signal?.reason ?? new Error('aborted'));
    signal?.addEventListener('abort', onAbort, { once: true });
    resolvers.push(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(makeResponse());
    });
  });
}

test('mixed image + audio burst schedules across modality lanes so audio is not head-of-line blocked', () => fixture(async store => {
  const imageResolvers: (() => void)[] = [];
  const audioResolvers: (() => void)[] = [];
  let holdWave1 = true;
  let taskSeq = 0;

  const fetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if (method === 'POST' && url.endsWith('/images/generations')) {
      const id = `img_${++taskSeq}`;
      if (!holdWave1) return Response.json({ task_id: id, status: 'queued' }, { status: 202 });
      return abortableResponse(init.signal, imageResolvers, () => Response.json({ task_id: id, status: 'queued' }, { status: 202 }));
    }
    if (method === 'POST' && url.endsWith('/audio/sound-effects')) {
      const id = `aud_${++taskSeq}`;
      if (!holdWave1) return Response.json({ task_id: id, status: 'queued' }, { status: 202 });
      return abortableResponse(init.signal, audioResolvers, () => Response.json({ task_id: id, status: 'queued' }, { status: 202 }));
    }
    if (url.includes('/images/tasks/')) {
      const id = url.split('/').pop()!;
      return Response.json({
        task_id: id,
        model: 'seedream-5.0-flash',
        status: 'succeeded',
        assets: [{ asset_id: `a_${id}`, status: 'ready', mime_type: 'image/png', size_bytes: png1x1.length, url: 'https://cdn.example/out.png' }],
      });
    }
    if (url.includes('/audio/tasks/')) {
      const id = url.split('/').pop()!;
      return Response.json({
        task_id: id,
        model: 'elevenlabs-sound-v3',
        status: 'succeeded',
        assets: [{ asset_id: `a_${id}`, status: 'ready', mime_type: 'audio/wav', size_bytes: wavSample.length, url: 'https://cdn.example/out.wav' }],
      });
    }
    if (url.endsWith('/out.png')) return new Response(png1x1, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(png1x1.length) } });
    if (url.endsWith('/out.wav')) return new Response(wavSample, { status: 200, headers: { 'content-type': 'audio/wav', 'content-length': String(wavSample.length) } });
    throw new Error(`unexpected fetch: ${method} ${url}`);
  }) as Fetcher;

  const gateway = new ModelGateway(store, {
    detect: async () => [],
    pollMs: 1,
    fetcher,
  });
  try {
    await seedSignedInGatewayAccount(gateway, fetcher);
    const imageJobs = [];
    for (let i = 0; i < 8; i++) {
      imageJobs.push(await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: `Rogue sprite ${i}`, library: {} }));
    }
    const audioJobs = [];
    for (let i = 0; i < 7; i++) {
      audioJobs.push(await gateway.submit({ modality: 'audio', model: 'account:elevenlabs-sound-v3', prompt: `Sword slash ${i}`, library: {} }));
    }

    await gateway.tick();
    const waitDeadline = Date.now() + 4000;
    while (imageResolvers.length + audioResolvers.length < 4 && Date.now() < waitDeadline) await delay(5);

    // Wave 1 must balance 2 images + 2 audio instead of letting the 8 images starve all audio cues.
    assert.equal(gateway.active.size, 4);
    assert.equal(imageResolvers.length, 2);
    assert.equal(audioResolvers.length, 2);

    // Release Wave 1 and auto-resolve subsequent waves so all 15 jobs drain cleanly.
    holdWave1 = false;
    while (imageResolvers.length) imageResolvers.shift()!();
    while (audioResolvers.length) audioResolvers.shift()!();
    const allJobs = [...imageJobs, ...audioJobs];
    for (let guard = 0; guard < 20; guard++) {
      await Promise.all([...gateway.active.values()].map(t => t.done));
      const states = await Promise.all(allJobs.map(j => gateway.getJob(j.id).then(r => r.state)));
      if (states.every(s => s === 'completed')) break;
      await gateway.tick();
    }
    for (const job of allJobs) {
      assert.equal((await gateway.getJob(job.id)).state, 'completed');
    }
  } finally {
    await gateway.close();
  }
}));

test('per-lane backpressure throttles overloaded image lane while audio runs freely, preserves reference snapshots, and rotates Idempotency-Key on retryable remote server_busy', () => fixture(async store => {
  const { tracking, events } = fakeTracker();
  const submittedHeaders: Array<{ endpoint: string; idempotencyKey: string | null; jobId: string | null }> = [];
  let imageSubmitAttempts = 0;
  let editSubmitAttempts = 0;
  let audioSubmitAttempts = 0;
  let inflightImages = 0;
  let peakImagesAfterThrottle = 0;
  let throttleTriggered = false;

  const fetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    const hdrs = new Headers(init.headers);
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if (method === 'POST' && url.endsWith('/uploads')) {
      return Response.json({ asset_id: 'up_ref_1', upload_url: 'https://storage.example/put-ref' }, { status: 201 });
    }
    if (method === 'PUT' && url === 'https://storage.example/put-ref') {
      return new Response(null, { status: 200 });
    }
    if (method === 'POST' && url.endsWith('/uploads/up_ref_1/commit')) {
      return Response.json({ asset_id: 'up_ref_1', status: 'ready' }, { status: 200 });
    }
    if (method === 'POST' && url.endsWith('/images/edits')) {
      editSubmitAttempts++;
      submittedHeaders.push({ endpoint: '/images/edits', idempotencyKey: hdrs.get('idempotency-key'), jobId: hdrs.get('x-openmotion-job-id') });
      if (editSubmitAttempts === 1) {
        throttleTriggered = true;
        return Response.json({ error: 'tier_limit_exceeded' }, { status: 429 });
      }
      return Response.json({ task_id: `edit_ok_${editSubmitAttempts}`, status: 'queued' }, { status: 202 });
    }
    if (method === 'POST' && url.endsWith('/images/generations')) {
      imageSubmitAttempts++;
      inflightImages++;
      if (throttleTriggered) peakImagesAfterThrottle = Math.max(peakImagesAfterThrottle, inflightImages);
      submittedHeaders.push({ endpoint: '/images/generations', idempotencyKey: hdrs.get('idempotency-key'), jobId: hdrs.get('x-openmotion-job-id') });
      await delay(15);
      inflightImages--;
      // First text-to-image task returns 202 then asynchronously fails with retryable server_busy.
      if (imageSubmitAttempts === 1) {
        return Response.json({ task_id: 'img_async_busy_1', status: 'queued' }, { status: 202 });
      }
      return Response.json({ task_id: `img_ok_${imageSubmitAttempts}`, status: 'queued' }, { status: 202 });
    }
    if (method === 'POST' && url.endsWith('/audio/sound-effects')) {
      audioSubmitAttempts++;
      return Response.json({ task_id: `aud_ok_${audioSubmitAttempts}`, status: 'queued' }, { status: 202 });
    }
    if (url.endsWith('/images/tasks/img_async_busy_1')) {
      throttleTriggered = true;
      return Response.json({
        task_id: 'img_async_busy_1',
        model: 'seedream-5.0-flash',
        status: 'failed',
        error: { code: 'server_busy', retryable: true, message: 'Server busy' },
      });
    }
    if (url.includes('/images/tasks/')) {
      const id = url.split('/').pop()!;
      return Response.json({
        task_id: id,
        model: 'seedream-5.0-flash',
        status: 'succeeded',
        assets: [{ asset_id: `a_${id}`, status: 'ready', mime_type: 'image/png', size_bytes: png1x1.length, url: 'https://cdn.example/out.png' }],
      });
    }
    if (url.includes('/audio/tasks/')) {
      const id = url.split('/').pop()!;
      return Response.json({
        task_id: id,
        model: 'elevenlabs-sound-v3',
        status: 'succeeded',
        assets: [{ asset_id: `a_${id}`, status: 'ready', mime_type: 'audio/wav', size_bytes: wavSample.length, url: 'https://cdn.example/out.wav' }],
      });
    }
    if (url.endsWith('/out.png')) return new Response(png1x1, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(png1x1.length) } });
    if (url.endsWith('/out.wav')) return new Response(wavSample, { status: 200, headers: { 'content-type': 'audio/wav', 'content-length': String(wavSample.length) } });
    throw new Error(`unexpected fetch: ${method} ${url}`);
  }) as Fetcher;

  const gateway = new ModelGateway(store, {
    tracking,
    detect: async () => [],
    pollMs: 1,
    // Keep cooldown comfortably above Windows ffmpeg/ffprobe process-spawn latency so audio save finishes inside the cooldown window.
    rateLimitBackoffMs: 1200,
    maxBusyRequeues: 3,
    fetcher,
  });
  try {
    await seedSignedInGatewayAccount(gateway, fetcher);
    // Write a project reference image so we verify reference snapshots survive busy requeue.
    const refPath = path.join(store.projectDirectory, 'assets', 'hero-ref.png');
    await mkdir(path.dirname(refPath), { recursive: true });
    await writeFile(refPath, png1x1);

    const editJob = await gateway.submit({
      modality: 'image',
      model: 'account:seedream-5.0-flash',
      prompt: 'Edit hero with shield',
      projectId: store.projectId,
      referenceAsset: 'assets/hero-ref.png',
    });
    const busyJob = await gateway.submit({
      modality: 'image',
      model: 'account:seedream-5.0-flash',
      prompt: 'Dungeon boss',
      library: {},
    });
    const audioJob = await gateway.submit({
      modality: 'audio',
      model: 'account:elevenlabs-sound-v3',
      prompt: 'Victory fanfare',
      library: {},
    });

    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));

    // Audio finished immediately without waiting on image cooldown; both images requeued cleanly.
    assert.equal((await gateway.getJob(audioJob.id)).state, 'completed');
    const editMid = await gateway.getJob(editJob.id);
    const busyMid = await gateway.getJob(busyJob.id);
    assert.equal(editMid.state, 'queued');
    assert.equal(editMid.phase, 'queued_busy');
    assert.equal(editMid.busyRequeueCount, 1);
    assert.ok(typeof editMid.busyRequeueStartedAt === 'number' && editMid.busyRequeueStartedAt > 0);
    assert.ok(typeof editMid.nextAttemptAt === 'number' && editMid.nextAttemptAt > 0);
    // Reference snapshot must still exist on disk after requeue!
    await stat(path.join(gateway.root, 'work', editJob.id, 'reference.png'));

    assert.equal(busyMid.state, 'queued');
    assert.equal(busyMid.phase, 'queued_busy');
    assert.equal(busyMid.busyRequeueCount, 1);
    assert.ok(typeof busyMid.busyRequeueStartedAt === 'number' && busyMid.busyRequeueStartedAt > 0);
    assert.equal(busyMid.remoteId, undefined);
    assert.equal(busyMid.remoteTerminal, undefined);
    assert.ok(busyMid.submitIdempotencyKey && busyMid.submitIdempotencyKey !== busyJob.id);

    // Wait for automatic retryTickTimer + drain until both images succeed.
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const [e, b] = await Promise.all([gateway.getJob(editJob.id), gateway.getJob(busyJob.id)]);
      if (e.state === 'completed' && b.state === 'completed') break;
      await gateway.tick();
      await delay(25);
    }
    assert.equal((await gateway.getJob(editJob.id)).state, 'completed');
    assert.equal((await gateway.getJob(busyJob.id)).state, 'completed');

    // Verify Idempotency-Key rotated for the async terminal server_busy retry while X-OpenMotion-Job-Id stayed job.id.
    const busySubmits = submittedHeaders.filter(h => h.endpoint === '/images/generations' && h.jobId === busyJob.id);
    assert.equal(busySubmits.length, 2);
    assert.equal(busySubmits[0].idempotencyKey, busyJob.id);
    assert.notEqual(busySubmits[1].idempotencyKey, busyJob.id);
    assert.equal(busySubmits[1].jobId, busyJob.id);

    // A completed job is visible on disk before its worker queues the final tracking event.
    await Promise.all([...gateway.active.values()].map(task => task.done));
    // Telemetry must emit exactly ONE final completed result per job (no premature failure events)
    // and record the auto-requeue recovery count on reconnected_count.
    while (tracking.pending() > 0) await tracking.flush();
    for (const [id, expectedReconnect] of [[editJob.id, 1], [busyJob.id, 1], [audioJob.id, undefined]] as const) {
      const results = events.filter(e => e.event === 'media_generation_result' && e.properties.job_id === id);
      assert.equal(results.length, 1);
      assert.equal(results[0].properties.job_state, 'completed');
      assert.equal(results[0].properties.reconnected_count, expectedReconnect);
    }
  } finally {
    await gateway.close();
  }
}));

test('AMR model concurrency 429s cool down the lane and admit one retry with exponential backoff', () => fixture(async store => {
  let now = Date.now();
  let submits = 0;
  const fetcher: Fetcher = async (input, init) => {
    const url = String(input);
    if (url.endsWith(OPEN_DESIGN_MEDIA_MODELS_PATH)) return accountCatalogResponse();
    if (init?.method === 'POST' && url.endsWith('/images/generations')) {
      submits++;
      return Response.json({ error: { code: 'media_concurrency_limit_exceeded' } }, { status: 429 });
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
  const gateway = new ModelGateway(store, {
    detect: async () => [], fetcher, now: () => now, jitterRandom: () => 0.5, rateLimitBackoffMs: 2000,
  });
  try {
    await seedSignedInGatewayAccount(gateway, fetcher, true, { concurrencyLimit: 3 });
    const submit = (prompt: string) => gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt, library: {} });
    const first = await submit('first');
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(task => task.done));
    const queued = await gateway.getJob(first.id);
    assert.equal(queued.phase, 'queued_busy');
    assert.equal(queued.queueReason, 'concurrency_limit');
    assert.equal(queued.concurrencyLimit, 3);
    assert.equal(queued.nextAttemptAt, now + 2000);

    now += 1000;
    const second = await submit('second');
    await gateway.tick();
    assert.equal(gateway.active.size, 0);
    assert.equal(submits, 1);

    now += 1000;
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(task => task.done));
    assert.equal(submits, 2);
    assert.equal((await gateway.getJob(first.id)).nextAttemptAt, now + 4000);
    assert.equal((await gateway.getJob(second.id)).state, 'queued');
  } finally {
    await gateway.close();
  }
}));

test('same-wave completion does not clear freshly triggered lane throttle, and bounded maxBusyRequeues stops retrying', () => fixture(async store => {
  let wave1Img2Resolve: (() => void) | undefined;
  let submitCount = 0;

  const fetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if (method === 'POST' && url.endsWith('/images/generations')) {
      submitCount++;
      const body = JSON.parse(String(init.body ?? '{}')) as { prompt: string };
      if (body.prompt === 'always-busy') {
        return Response.json({ error: 'server_busy' }, { status: 503 });
      }
      if (body.prompt === 'wave1-ok') {
        return new Promise<Response>((resolve, reject) => {
          if (init.signal?.aborted) { reject(init.signal.reason ?? new Error('aborted')); return; }
          const onAbort = () => reject(init.signal?.reason ?? new Error('aborted'));
          init.signal?.addEventListener('abort', onAbort, { once: true });
          wave1Img2Resolve = () => {
            init.signal?.removeEventListener('abort', onAbort);
            resolve(Response.json({ task_id: 'ok_1', status: 'queued' }, { status: 202 }));
          };
        });
      }
      return Response.json({ task_id: `ok_${submitCount}`, status: 'queued' }, { status: 202 });
    }
    if (url.includes('/images/tasks/')) {
      const id = url.split('/').pop()!;
      return Response.json({
        task_id: id,
        model: 'seedream-5.0-flash',
        status: 'succeeded',
        assets: [{ asset_id: `a_${id}`, status: 'ready', mime_type: 'image/png', size_bytes: png1x1.length, url: 'https://cdn.example/out.png' }],
      });
    }
    if (url.endsWith('/out.png')) return new Response(png1x1, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(png1x1.length) } });
    throw new Error(`unexpected fetch: ${method} ${url}`);
  }) as Fetcher;

  const gateway = new ModelGateway(store, {
    detect: async () => [],
    pollMs: 1,
    maxConcurrentJobs: 2,
    // Keep cooldown comfortably above Windows ffmpeg/ffprobe process-spawn latency so wave-1 completion finishes before cooldown expiry.
    rateLimitBackoffMs: 1200,
    maxBusyRequeues: 1,
    fetcher,
  });
  try {
    await seedSignedInGatewayAccount(gateway, fetcher);
    const busyJob = await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'always-busy', library: {} });
    const okWave1 = await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'wave1-ok', library: {} });
    const queuedNext = await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'queued-after', library: {} });

    await gateway.tick();
    const wait1 = Date.now() + 4000;
    while (!wave1Img2Resolve && Date.now() < wait1) await delay(5);
    assert.ok(wave1Img2Resolve);
    // Wait briefly so busyJob fails 503 and sets lane cooldown while okWave1 is still running from the same wave.
    const wait2 = Date.now() + 4000;
    while ((await gateway.getJob(busyJob.id)).state !== 'queued' && Date.now() < wait2) await delay(5);
    assert.equal((await gateway.getJob(busyJob.id)).busyRequeueCount, 1);

    // Now finish okWave1 from the SAME wave — it must NOT wipe out the fresh cooldown!
    wave1Img2Resolve();
    await Promise.all([...gateway.active.values()].map(t => t.done));

    // Immediate tick before cooldown expires must NOT claim queuedNext.
    await gateway.tick();
    assert.equal(gateway.active.size, 0);
    assert.equal((await gateway.getJob(queuedNext.id)).state, 'queued');

    // After cooldown expires, busyJob exhausts maxBusyRequeues=1 and fails terminally with RATE_LIMITED,
    // while queuedNext succeeds and clears the throttle.
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const [b, q] = await Promise.all([gateway.getJob(busyJob.id), gateway.getJob(queuedNext.id)]);
      if (b.state === 'failed' && q.state === 'completed') break;
      await gateway.tick();
      await delay(30);
    }
    const finalBusy = await gateway.getJob(busyJob.id);
    assert.equal(finalBusy.state, 'failed');
    assert.equal(finalBusy.errorCode, 'RATE_LIMITED');
    assert.equal(finalBusy.busyRequeueCount, 1);
    assert.equal((await gateway.getJob(queuedNext.id)).state, 'completed');
  } finally {
    await gateway.close();
  }
}));

test('non-busy, unknown-outcome, non-retryable, and BYOK 429 errors never auto-requeue', () => fixture(async store => {
  const submitCounts = new Map<string, number>();

  const fetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if (method === 'POST' && url.startsWith('https://queue.fal.run/')) {
      submitCounts.set('fal-429', (submitCounts.get('fal-429') ?? 0) + 1);
      return Response.json({ error: 'rate_limit_exceeded' }, { status: 429 });
    }
    if (method === 'POST' && (url.endsWith('/images/generations') || url.endsWith('/audio/sound-effects'))) {
      const body = JSON.parse(String(init.body ?? '{}')) as { prompt?: string; parameters?: { text?: string } };
      const tag = body.prompt ?? body.parameters?.text ?? 'unknown';
      submitCounts.set(tag, (submitCounts.get(tag) ?? 0) + 1);
      if (tag === 'audio-unknown-503') {
        return Response.json({ error: 'audio_outcome_unknown' }, { status: 503 });
      }
      if (tag === 'request-state-unknown-503') {
        return Response.json({ error: 'request_state_unknown' }, { status: 503 });
      }
      return Response.json({ task_id: `t_${tag}`, status: 'queued' }, { status: 202 });
    }
    if (url.includes('/images/tasks/t_provider-error-retryable')) {
      return Response.json({ task_id: 't_provider-error-retryable', model: 'seedream-5.0-flash', status: 'failed', error: { code: 'provider_error', retryable: true } });
    }
    if (url.includes('/images/tasks/t_balance-retryable')) {
      return Response.json({ task_id: 't_balance-retryable', model: 'seedream-5.0-flash', status: 'failed', error: { code: 'insufficient_balance', retryable: true } });
    }
    if (url.includes('/images/tasks/t_busy-not-retryable')) {
      return Response.json({ task_id: 't_busy-not-retryable', model: 'seedream-5.0-flash', status: 'failed', error: { code: 'server_busy', retryable: false } });
    }
    if (url.includes('/images/tasks/t_safety-blocked')) {
      return Response.json({ task_id: 't_safety-blocked', model: 'seedream-5.0-flash', status: 'failed', error: { code: 'content_policy_violation', retryable: false } });
    }
    throw new Error(`unexpected fetch: ${method} ${url}`);
  }) as Fetcher;

  const gateway = new ModelGateway(store, {
    detect: async () => [],
    pollMs: 1,
    rateLimitBackoffMs: 20,
    maxBusyRequeues: 3,
    fetcher,
  });
  try {
    await seedSignedInGatewayAccount(gateway, fetcher);
    await gateway.configureProvider('fal', { apiKey: 'fal-key' });

    const cases = [
      await gateway.submit({ modality: 'audio', model: 'account:elevenlabs-sound-v3', prompt: 'audio-unknown-503', library: {} }),
      await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'request-state-unknown-503', library: {} }),
      await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'provider-error-retryable', library: {} }),
      await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'balance-retryable', library: {} }),
      await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'busy-not-retryable', library: {} }),
      await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'safety-blocked', library: {} }),
      await gateway.submit({ modality: 'image', model: 'fal:fal-ai/flux/schnell', prompt: 'fal-429', library: {} }),
    ];

    for (let i = 0; i < 6; i++) {
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(t => t.done));
      await delay(30);
    }

    for (const job of cases) {
      const done = await gateway.getJob(job.id);
      assert.equal(done.state, 'failed', `expected ${job.prompt} to fail immediately without requeue`);
      assert.equal(done.busyRequeueCount, undefined, `${job.prompt} must never auto-requeue`);
    }
    for (const [tag, count] of submitCounts) {
      assert.equal(count, 1, `${tag} must only submit once`);
    }
  } finally {
    await gateway.close();
  }
}));

async function installCodexProbeFixture(file: string, timeout?: 'login' | 'features') {
  // A real process must time out, but the fast probe should not pay Node startup costs under CI load.
  const login = timeout === 'login' ? 'exec sleep 10' : 'echo "Not logged in" >&2; exit 1';
  const features = timeout === 'features' ? 'exec sleep 10' : 'echo "image_generation stable true"';
  await writeFile(file, `#!/bin/sh
case "$*" in
  "login status") ${login} ;;
  "features list") ${features} ;;
  "exec --help") echo "--ephemeral" ;;
esac
`);
  await chmod(file, 0o755);
  process.env.CODEX_BIN = file;
  clearLocalAgentResolveCache();
}

test('local Codex probe timeout preserves last-known availability without 30s negative-cache poisoning, while real logout fails immediately', () => fixture(async store => {
  // 1. detectAgents sets probeTimedOut=true on slow CLI timeout, and omits it on clean logout exit.
  if (process.platform !== 'win32') {
    const previousBin = process.env.CODEX_BIN;
    const fakeCodex = path.join(store.directory, 'fake-codex-probe');
    try {
      await installCodexProbeFixture(fakeCodex, 'login');
      const timedOutAgents = await detectAgents({ probeTimeoutMs: 120 });
      const timedOutCodex = timedOutAgents.find(a => a.id === 'codex')!;
      assert.equal(timedOutCodex.available, false);
      assert.equal(timedOutCodex.probeTimedOut, true);

      await installCodexProbeFixture(fakeCodex);
      const loggedOutAgents = await detectAgents({ probeTimeoutMs: 1000 });
      const loggedOutCodex = loggedOutAgents.find(a => a.id === 'codex')!;
      assert.equal(loggedOutCodex.available, false);
      assert.equal(loggedOutCodex.probeTimedOut, undefined);
    } finally {
      if (previousBin === undefined) delete process.env.CODEX_BIN;
      else process.env.CODEX_BIN = previousBin;
      clearLocalAgentResolveCache();
    }
  }

  // 2. ModelGateway.agents() keeps last-known healthy Codex on probeTimedOut, clears immediately on real logout,
  // and recovers quickly via short negative cache TTL.
  let probeState: 'ok' | 'timeout' | 'logged_out' = 'ok';
  let detectCalls = 0;
  const gateway = new ModelGateway(store, {
    agentProbeGraceMs: 60_000,
    agentNegativeCacheTtlMs: 30,
    detect: async () => {
      detectCalls++;
      if (probeState === 'ok') {
        return [{ id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'Local Codex is authenticated and image generation is enabled' }];
      }
      if (probeState === 'timeout') {
        return [{ id: 'codex', label: 'Codex', installed: true, authenticated: false, imageGeneration: true, available: false, probeTimedOut: true, reason: 'Local Codex status check timed out; retrying automatically' }];
      }
      return [{ id: 'codex', label: 'Codex', installed: true, authenticated: false, imageGeneration: false, available: false, reason: 'Run codex login first' }];
    },
    codex: async () => png1x1,
  });
  try {
    // Initial healthy probe caches available=true.
    assert.equal((await gateway.agents()).find(a => a.id === 'codex')?.available, true);

    // Next probe times out under CPU load: gateway keeps prior healthy state and queued Codex job still succeeds!
    probeState = 'timeout';
    assert.equal((await gateway.agents(true)).find(a => a.id === 'codex')?.available, true);
    const job = await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Pixel knight', library: {} });
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    assert.equal((await gateway.getJob(job.id)).state, 'completed');

    // Genuine logout (probeTimedOut absent) immediately clears availability — never masks real sign-out!
    probeState = 'logged_out';
    assert.equal((await gateway.agents(true)).find(a => a.id === 'codex')?.available, false);

    // Short negative TTL (30ms, vs old 30s) lets re-login recover immediately without refresh=true!
    probeState = 'ok';
    await delay(40);
    const beforeRecoveryCalls = detectCalls;
    assert.equal((await gateway.agents()).find(a => a.id === 'codex')?.available, true);
    assert.equal(detectCalls, beforeRecoveryCalls + 1);
  } finally {
    await gateway.close();
  }

  // 3. Dedicated long-TTL (60s) fixture so the negative cache NEVER expires on slow CI runners:
  // verifies (a) queued Codex job forces exactly 1 fresh probe on negative cache hit and completes,
  // (b) a doomed queue of genuinely unavailable Codex jobs is rate-limited to 1 forced probe,
  // and (c) cold-start persisted queued job runs only 1 probe (no double-probe).
  let longTtlState: 'ok' | 'logged_out' = 'ok';
  let longTtlDetects = 0;
  const longTtlGateway = new ModelGateway(store, {
    agentProbeGraceMs: 60_000,
    agentNegativeCacheTtlMs: 60_000,
    detect: async () => {
      longTtlDetects++;
      if (longTtlState === 'ok') {
        return [{ id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'Local Codex is authenticated and image generation is enabled' }];
      }
      return [{ id: 'codex', label: 'Codex', installed: true, authenticated: false, imageGeneration: false, available: false, reason: 'Run codex login first' }];
    },
    codex: async () => png1x1,
  });
  let coldStartGateway: ModelGateway | undefined;
  try {
    // (a) Active 60s negative cache hit + recovery before TTL expires -> exactly 1 fresh probe.
    assert.equal((await longTtlGateway.agents()).find(a => a.id === 'codex')?.available, true);
    const queuedJob = await longTtlGateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Fresh probe recovery', library: {} });
    longTtlState = 'logged_out';
    assert.equal((await longTtlGateway.agents(true)).find(a => a.id === 'codex')?.available, false);
    longTtlState = 'ok';
    await delay(40);
    // Cached status must still report unavailable before tick() runs (proving TTL did not expire).
    assert.equal((await longTtlGateway.status()).providers.find(p => p.id === 'codex')?.available, false);
    const callsBeforePrecheck = longTtlDetects;
    await longTtlGateway.tick();
    await Promise.all([...longTtlGateway.active.values()].map(t => t.done));
    assert.equal((await longTtlGateway.getJob(queuedJob.id)).state, 'completed');
    assert.equal(longTtlDetects, callsBeforePrecheck + 1, 'Codex precheck should force exactly one fresh probe on active negative cache hit');

    // (b) Doomed queue drain (6 queued jobs after genuine logout) -> bounded to 1 forced probe.
    const doomedJobs = [];
    for (let i = 0; i < 6; i++) {
      doomedJobs.push(await longTtlGateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: `Doomed job ${i}`, library: {} }));
    }
    longTtlState = 'logged_out';
    assert.equal((await longTtlGateway.agents(true)).find(a => a.id === 'codex')?.available, false);
    const callsBeforeDoomedDrain = longTtlDetects;
    for (let round = 0; round < 6; round++) {
      await longTtlGateway.tick();
      if (longTtlGateway.active.size === 0) break;
      await Promise.all([...longTtlGateway.active.values()].map(t => t.done));
    }
    for (const dj of doomedJobs) {
      assert.equal((await longTtlGateway.getJob(dj.id)).state, 'failed');
    }
    assert.equal(longTtlDetects, callsBeforeDoomedDrain + 1, 'Doomed Codex queue drain should coalesce/rate-limit forced precheck probes to 1');

    // (c) Cold-start gateway with a persisted queued job & unavailable Codex -> only 1 probe (no double-probe).
    longTtlState = 'ok';
    assert.equal((await longTtlGateway.agents(true)).find(a => a.id === 'codex')?.available, true);
    const persistedJob = await longTtlGateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Cold start persisted', library: {} });
    await longTtlGateway.close();

    let coldDetects = 0;
    coldStartGateway = new ModelGateway(store, {
      agentProbeGraceMs: 60_000,
      agentNegativeCacheTtlMs: 60_000,
      detect: async () => {
        coldDetects++;
        return [{ id: 'codex', label: 'Codex', installed: true, authenticated: false, imageGeneration: false, available: false, reason: 'Run codex login first' }];
      },
      codex: async () => png1x1,
    });
    await coldStartGateway.tick();
    await Promise.all([...coldStartGateway.active.values()].map(t => t.done));
    assert.equal((await coldStartGateway.getJob(persistedJob.id)).state, 'failed');
    assert.equal(coldDetects, 1, 'Cold-start negative status() probe should not trigger a second sequential probe');

    // (d) Concurrent/SWR probe resolves positively while status() is still returning stale negative snapshot ->
    // precheck reads refreshed agentCache.available=true and completes without failing or double-probing.
    let swrState: 'ok' | 'logged_out' = 'ok';
    let swrDetects = 0;
    const swrGateway = new ModelGateway(store, {
      agentProbeGraceMs: 60_000,
      agentNegativeCacheTtlMs: 20,
      detect: async () => {
        swrDetects++;
        if (swrState === 'ok') {
          return [{ id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'Local Codex is authenticated and image generation is enabled' }];
        }
        return [{ id: 'codex', label: 'Codex', installed: true, authenticated: false, imageGeneration: false, available: false, reason: 'Run codex login first' }];
      },
      codex: async () => png1x1,
    });
    try {
      assert.equal((await swrGateway.agents()).find(a => a.id === 'codex')?.available, true);
      const swrJob = await swrGateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'SWR positive race', library: {} });
      swrState = 'logged_out';
      assert.equal((await swrGateway.agents(true)).find(a => a.id === 'codex')?.available, false);
      // Let the 20ms negative TTL expire so status() takes the stale-while-revalidate branch
      // and fires a fast background probe that resolves positively before status() finishes.
      await delay(30);
      swrState = 'ok';
      const callsBeforeSwrTick = swrDetects;
      await swrGateway.tick();
      await Promise.all([...swrGateway.active.values()].map(t => t.done));
      assert.equal((await swrGateway.getJob(swrJob.id)).state, 'completed');
      assert.equal(swrDetects, callsBeforeSwrTick + 1, 'Positive SWR probe during status() should complete job with 1 probe and no double-probe');
    } finally {
      await swrGateway.close();
    }
  } finally {
    await longTtlGateway.close();
    await coldStartGateway?.close();
  }
}));

test('local Codex prefers root image.png when draft images also exist and tags failures with privacy-safe upstreamCode subcodes', { skip: process.platform === 'win32' }, () => fixture(async store => {
  const previousBin = process.env.CODEX_BIN;
  const fakeCodex = path.join(store.directory, 'fake-codex-multi');
  const writeCodex = async (body: string) => {
    await writeFile(fakeCodex, `#!${process.execPath}\n${body}\n`);
    await chmod(fakeCodex, 0o755);
    process.env.CODEX_BIN = fakeCodex;
    clearLocalAgentResolveCache();
  };
  try {
    // 1. Multiple images with explicit root image.png -> selects root image.png cleanly.
    const work1 = path.join(store.directory, 'codex-multi-root');
    await mkdir(work1);
    await writeCodex(`
      const fs = require('node:fs');
      process.stdin.resume();
      process.stdin.on('end', () => {
        fs.writeFileSync('draft.png', Buffer.from('${png1x1.toString('base64')}', 'base64'));
        fs.writeFileSync('image.png', Buffer.from('${pngRed.toString('base64')}', 'base64'));
      });
    `);
    const picked = await generateCodexImage('Knight icon', work1, new AbortController().signal);
    assert.deepEqual(picked, pngRed);

    // 2. Multiple ambiguous images without root image.png -> fails with codex_multiple_images.
    const work2 = path.join(store.directory, 'codex-multi-ambiguous');
    await mkdir(work2);
    await writeCodex(`
      const fs = require('node:fs');
      process.stdin.resume();
      process.stdin.on('end', () => {
        fs.writeFileSync('a.png', Buffer.from('${png1x1.toString('base64')}', 'base64'));
        fs.writeFileSync('b.png', Buffer.from('${pngRed.toString('base64')}', 'base64'));
      });
    `);
    await assert.rejects(
      generateCodexImage('Two knights', work2, new AbortController().signal),
      (err: any) => extractUpstreamErrorCode(err) === 'codex_multiple_images' && mediaGenerationError(err, 'generating') === 'PROVIDER_ERROR',
    );

    // 3. Non-zero exit -> codex_exit_nonzero; proxy auth -> codex_proxy_auth_required (AUTH_REJECTED); empty output -> codex_empty_output (EMPTY_OUTPUT).
    const work3 = path.join(store.directory, 'codex-exit-nonzero');
    await mkdir(work3);
    await writeCodex(`process.stdin.resume(); process.stdin.on('end', () => { process.exit(2); });`);
    await assert.rejects(
      generateCodexImage('Fail exit', work3, new AbortController().signal),
      (err: any) => extractUpstreamErrorCode(err) === 'codex_exit_nonzero' && mediaGenerationError(err, 'generating') === 'PROVIDER_ERROR',
    );

    const work4 = path.join(store.directory, 'codex-proxy-auth');
    await mkdir(work4);
    await writeCodex(`
      process.stdin.resume();
      process.stdin.on('end', () => {
        process.stdout.write(JSON.stringify({ type: 'turn.failed', error: { message: 'personal engine key required' } }) + '\\n');
        process.exit(1);
      });
    `);
    await assert.rejects(
      generateCodexImage('Proxy auth', work4, new AbortController().signal),
      (err: any) => extractUpstreamErrorCode(err) === 'codex_proxy_auth_required' && mediaGenerationError(err, 'generating') === 'AUTH_REJECTED',
    );

    const work5 = path.join(store.directory, 'codex-empty');
    await mkdir(work5);
    await writeCodex(`process.stdin.resume(); process.stdin.on('end', () => {});`);
    await assert.rejects(
      generateCodexImage('Empty out', work5, new AbortController().signal, undefined, { maxAttempts: 1 }),
      (err: any) => extractUpstreamErrorCode(err) === 'codex_empty_output' && mediaGenerationError(err, 'generating') === 'EMPTY_OUTPUT',
    );

    // 4. Clean exit reporting insufficient quota maps to BALANCE_LOW instead of EMPTY_OUTPUT.
    const work6 = path.join(store.directory, 'codex-quota');
    await mkdir(work6);
    await writeCodex(`
      process.stdin.resume();
      process.stdin.on('end', () => {
        process.stdout.write(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Insufficient quota for image generation' } }) + '\\n');
      });
    `);
    await assert.rejects(
      generateCodexImage('Quota out', work6, new AbortController().signal, undefined, { maxAttempts: 1 }),
      (err: any) => extractUpstreamErrorCode(err) === 'insufficient_balance' && mediaGenerationError(err, 'generating') === 'BALANCE_LOW',
    );

    // 5. Non-zero exit with auth/quota/proxy diagnostics on stderr is classified instead of falling into blind codex_exit_nonzero.
    const work7 = path.join(store.directory, 'codex-stderr-auth');
    await mkdir(work7);
    await writeCodex(`
      process.stdin.resume();
      process.stdin.on('end', () => {
        process.stderr.write('Error: 401 Unauthorized Bearer sk-secret-token-123\\n');
        process.exit(1);
      });
    `);
    await assert.rejects(
      generateCodexImage('Stderr auth', work7, new AbortController().signal),
      (err: any) => extractUpstreamErrorCode(err) === 'codex_auth_required'
        && mediaGenerationError(err, 'generating') === 'AUTH_REJECTED'
        && !String(err.message).includes('sk-secret-token-123'),
    );

    const work8 = path.join(store.directory, 'codex-stderr-quota');
    await mkdir(work8);
    await writeCodex(`
      process.stdin.resume();
      process.stdin.on('end', () => {
        process.stderr.write('Error: insufficient_quota exceeded on account\\n');
        process.exit(1);
      });
    `);
    await assert.rejects(
      generateCodexImage('Stderr quota', work8, new AbortController().signal),
      (err: any) => extractUpstreamErrorCode(err) === 'insufficient_balance'
        && mediaGenerationError(err, 'generating') === 'BALANCE_LOW',
    );

    const work9 = path.join(store.directory, 'codex-stderr-proxy');
    await mkdir(work9);
    await writeCodex(`
      process.stdin.resume();
      process.stdin.on('end', () => {
        process.stderr.write('Error: 502 Bad Gateway from proxy ECONNRESET\\n');
        process.exit(1);
      });
    `);
    await assert.rejects(
      generateCodexImage('Stderr proxy', work9, new AbortController().signal),
      (err: any) => mediaGenerationError(err, 'generating') === 'NETWORK_ERROR',
    );
  } finally {
    if (previousBin === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = previousBin;
    clearLocalAgentResolveCache();
  }
}));

test('review regressions: resume never resubmits paid tasks, custom Cloud origin never auto-requeues, Retry-After >15s is honored, mixed logout+timeout does not mask logout, non-Codex jobs skip blocking probe, and close() drains in-flight tick()', () => fixture(async store => {
  // 1. Confirmed logout + timed-out features probe must NOT set probeTimedOut=true or mask logout.
  if (process.platform !== 'win32') {
    const previousBin = process.env.CODEX_BIN;
    const fakeCodex = path.join(store.directory, 'fake-codex-mixed');
    await installCodexProbeFixture(fakeCodex, 'features');
    try {
      const mixed = (await detectAgents({ probeTimeoutMs: 500 })).find(a => a.id === 'codex')!;
      assert.equal(mixed.available, false);
      assert.equal(mixed.probeTimedOut, undefined);
    } finally {
      if (previousBin === undefined) delete process.env.CODEX_BIN;
      else process.env.CODEX_BIN = previousBin;
      clearLocalAgentResolveCache();
    }
  }

  // 2. Non-Codex (account) job starts do NOT block on a slow Codex probe after short negative TTL expires.
  let detectRunCount = 0;
  let releaseSlowProbe: (() => void) | undefined;
  const slowProbeFetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if (method === 'POST' && url.endsWith('/images/generations')) {
      const body = JSON.parse(String(init.body ?? '{}')) as { prompt: string };
      if (body.prompt === 'retry-after-45') {
        return new Response(JSON.stringify({ error: 'tier_limit_exceeded' }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '45' } });
      }
      if (body.prompt === 'resume-busy') {
        return Response.json({ task_id: 'img_resume_1', status: 'queued' }, { status: 202 });
      }
      return Response.json({ task_id: 'img_fast_1', status: 'queued' }, { status: 202 });
    }
    if (url.endsWith('/images/tasks/img_resume_1')) {
      return Response.json({
        task_id: 'img_resume_1',
        model: 'seedream-5.0-flash',
        status: 'failed',
        error: { code: 'server_busy', retryable: true },
      });
    }
    if (url.includes('/images/tasks/img_fast_1')) {
      return Response.json({
        task_id: 'img_fast_1',
        model: 'seedream-5.0-flash',
        status: 'succeeded',
        assets: [{ asset_id: 'a_fast_1', status: 'ready', mime_type: 'image/png', size_bytes: png1x1.length, url: 'https://cdn.example/out.png' }],
      });
    }
    if (url.endsWith('/out.png')) return new Response(png1x1, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(png1x1.length) } });
    throw new Error(`unexpected fetch: ${method} ${url}`);
  }) as Fetcher;

  const gateway = new ModelGateway(store, {
    pollMs: 1,
    rateLimitBackoffMs: 20,
    maxBusyRequeues: 2,
    agentNegativeCacheTtlMs: 20,
    detect: async () => {
      detectRunCount++;
      if (detectRunCount === 1) {
        return [{ id: 'codex', label: 'Codex', installed: true, authenticated: false, imageGeneration: false, available: false, reason: 'Run codex login first' }];
      }
      await new Promise<void>(resolve => { releaseSlowProbe = resolve; });
      return [{ id: 'codex', label: 'Codex', installed: true, authenticated: false, imageGeneration: false, available: false, reason: 'Run codex login first' }];
    },
    fetcher: slowProbeFetcher,
  });
  try {
    await seedSignedInGatewayAccount(gateway, slowProbeFetcher);
    // Prime negative cache, wait past 20ms short TTL, then start an account job — it must finish
    // immediately via stale-while-revalidate without blocking on the hung 2nd Codex probe!
    await gateway.agents();
    await delay(30);
    const fastJob = await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'fast-account', library: {} });
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    assert.equal((await gateway.getJob(fastJob.id)).state, 'completed');
    assert.ok(releaseSlowProbe, 'background Codex refresh should have started without blocking account job');
    releaseSlowProbe!();

    // 3. Retry-After: 45s is honored (> 15s, up to 60s) on lane cooldown.
    const before45 = Date.now();
    const retry45Job = await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'retry-after-45', library: {} });
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    const queued45 = await gateway.getJob(retry45Job.id);
    assert.equal(queued45.state, 'queued');
    assert.ok(queued45.nextAttemptAt! - before45 >= 40_000, `expected Retry-After >= 40s, got ${queued45.nextAttemptAt! - before45}ms`);
    await gateway.cancel(retry45Job.id);

    // 4. resume() on a failed remote task returning server_busy (retryable: true) must NEVER auto-requeue or resubmit.
    const resumable = await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'resume-busy', library: {} });
    // Simulate a previously submitted, resumable failed job (e.g. download failed before terminal status was known).
    await gateway.store.lock(async () => {
      const j = await gateway.getJob(resumable.id);
      j.state = 'failed';
      j.phase = 'failed';
      j.remoteId = 'img_resume_1';
      j.remoteTerminal = false;
      j.error = 'network hiccup';
      await writeFile(path.join(gateway.root, 'jobs', `${j.id}.json`), JSON.stringify(j, null, 2));
    });
    const resumed = await gateway.resume(resumable.id, 'req-resume-busy');
    assert.equal(resumed.attemptKind, 'resume');
    // Force cooldown clear by setting nextAttemptAt=undefined on a fresh gateway for the resume check.
    await gateway.close();
    const resumeGateway = new ModelGateway(store, { detect: async () => [], pollMs: 1, rateLimitBackoffMs: 20, maxBusyRequeues: 3, fetcher: slowProbeFetcher });
    try {
      await seedSignedInGatewayAccount(resumeGateway, slowProbeFetcher);
      await resumeGateway.tick();
      await Promise.all([...resumeGateway.active.values()].map(t => t.done));
      const afterResume = await resumeGateway.getJob(resumable.id);
      assert.equal(afterResume.state, 'failed');
      assert.equal(afterResume.remoteId, 'img_resume_1');
      assert.equal(afterResume.submitIdempotencyKey, undefined);
      assert.equal(afterResume.busyRequeueCount, undefined);
    } finally {
      await resumeGateway.close();
    }
  } finally {
    releaseSlowProbe?.();
    await gateway.close();
  }

  // 5. Custom opendesign origin returning bare 429 must NEVER auto-requeue.
  let customCloudPosts = 0;
  const customCloudFetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    if (url.includes('/api/v1/media/models')) {
      return Response.json({ models: [{ model: 'seedream-5.0-flash', kind: 'image', capabilities: { edits: true } }] });
    }
    if ((init.method ?? 'GET').toUpperCase() === 'POST') {
      customCloudPosts++;
      return new Response('rate limited', { status: 429 });
    }
    throw new Error(`unexpected fetch: ${url}`);
  }) as Fetcher;
  const customCloudGateway = new ModelGateway(store, { detect: async () => [], pollMs: 1, rateLimitBackoffMs: 20, maxBusyRequeues: 3, fetcher: customCloudFetcher });
  try {
    await customCloudGateway.configureProvider('opendesign', { apiKey: 'custom-od-key', baseUrl: 'https://custom-cloud.example' });
    await customCloudGateway.listModels({ provider: 'opendesign', refresh: true });
    const job = await customCloudGateway.submit({ modality: 'image', model: 'opendesign:seedream-5.0-flash', prompt: 'Custom cloud 429', library: {} });
    await customCloudGateway.tick();
    await Promise.all([...customCloudGateway.active.values()].map(t => t.done));
    const finished = await customCloudGateway.getJob(job.id);
    assert.equal(finished.state, 'failed');
    assert.equal(finished.busyRequeueCount, undefined);
    assert.equal(customCloudPosts, 1);

    // 6. close() racing with an in-flight tick() must leave zero active workers after close() resolves.
    const racingJob = await customCloudGateway.submit({ modality: 'image', model: 'opendesign:seedream-5.0-flash', prompt: 'Race close', library: {} });
    const tickPromise = customCloudGateway.tick();
    await customCloudGateway.close();
    await tickPromise;
    assert.equal(customCloudGateway.active.size, 0);
    const racingState = (await customCloudGateway.getJob(racingJob.id)).state;
    assert.ok(racingState === 'queued' || racingState === 'failed', `unexpected state after close(): ${racingState}`);
  } finally {
    await customCloudGateway.close();
  }
}));

test('account terminal task failures surface differentiated user-friendly messages and record image terminal metadata', () => fixture(async store => {
  assert.match(accountTerminalTaskMessage('content_policy_violation'), /content safety rules/i);
  assert.match(accountTerminalTaskMessage('safety_blocked'), /content safety rules/i);
  assert.match(accountTerminalTaskMessage('server_busy'), /service is busy/i);
  assert.match(accountTerminalTaskMessage('upstream_capacity_unavailable'), /service is busy/i);
  assert.match(accountTerminalTaskMessage('timeout'), /timed out/i);
  assert.match(accountTerminalTaskMessage('video_content_expired'), /^Account media task failed:.*expired before download/i);
  assert.match(accountTerminalTaskMessage('expired'), /^Account media task failed:.*expired before download/i);
  assert.match(accountTerminalTaskMessage('insufficient_balance'), /balance is too low/i);
  assert.match(accountTerminalTaskMessage('provider_error'), /model provider could not complete/i);
  assert.match(accountTerminalTaskMessage('audio_outcome_unknown'), /could not confirm whether this request ran/i);
  assert.equal(accountTerminalTaskMessage('something_unexpected'), 'Account media task failed. Check the original task before retrying.');

  // End-to-end check on imageResult: surfaces safety-blocked message AND invokes onResult(..., true) with code + retryable.
  const fetcher: Fetcher = (async (input) => {
    const url = String(input);
    if (url.includes('/images/tasks/it_blocked_1')) {
      return Response.json({
        task_id: 'it_blocked_1',
        model: 'seedream-5.0-flash',
        status: 'failed',
        error: { code: 'content_policy_violation', retryable: false, message: 'Blocked by safety' },
      });
    }
    throw new Error(`unexpected fetch: ${url}`);
  }) as Fetcher;

  const gateway = new ModelGateway(store, { detect: async () => [], pollMs: 1, fetcher });
  try {
    const account = await seedSignedInGatewayAccount(gateway, fetcher, false);
    const identity = await account.identity();
    let capturedData: Record<string, unknown> | undefined;
    let capturedTerminal = false;
    await assert.rejects(
      account.generate(
        {
          id: '11111111-1111-4111-8111-111111111111',
          state: 'running',
          modality: 'image',
          prompt: 'Blocked image',
          model: { id: 'account:seedream-5.0-flash', provider: 'account', modelId: 'seedream-5.0-flash', label: 'Seedream', modality: 'image', mode: 'text-to-image', source: 'live' },
          parameters: {},
          requestHash: 'h',
          providerOrigin: identity,
          remoteId: 'it_blocked_1',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          phase: 'submitted',
          assets: [],
        },
        store.directory,
        new AbortController().signal,
        async () => {},
        undefined,
        [],
        async (data, terminal) => { capturedData = data; capturedTerminal = Boolean(terminal); },
      ),
      (err: any) => err.message.includes('content safety rules') && err.upstreamCode === 'content_policy_violation' && err.retryable === false,
    );
    assert.equal(capturedTerminal, true);
    assert.deepEqual(capturedData, { error: { code: 'content_policy_violation', retryable: false } });
  } finally {
    await gateway.close();
  }
}));

test('Gateway library idempotency scopes by conversationId, enforces strict billing guard across states and age, and gives structured REQUEST_ID_CONFLICT guidance', () => fixture(async store => {
  let submitCount = 0;
  const fetcher = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if (method === 'POST' && url.endsWith('/images/generations')) {
      submitCount += 1;
      return Response.json({ task_id: `img_idem_${submitCount}`, status: 'queued' }, { status: 202 });
    }
    if (url.includes('/images/tasks/')) {
      const id = url.split('/').pop()!;
      return Response.json({
        task_id: id,
        model: 'seedream-5.0-flash',
        status: 'succeeded',
        assets: [{ asset_id: `a_${id}`, status: 'ready', mime_type: 'image/png', size_bytes: png1x1.length, url: 'https://cdn.example/out.png' }],
      });
    }
    if (url.endsWith('/out.png')) return new Response(png1x1, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(png1x1.length) } });
    throw new Error(`unexpected fetch: ${method} ${url}`);
  }) as Fetcher;

  const gateway = new ModelGateway(store, { detect: async () => [], pollMs: 1, fetcher });
  const waitForJob = async (id: string) => {
    for (let i = 0; i < 40; i++) {
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(t => t.done));
      const current = await gateway.getJob(id);
      if (current && current.state !== 'queued' && current.state !== 'running') return current;
      await delay(10);
    }
    throw new Error(`Timed out waiting for job ${id}`);
  };
  try {
    await seedSignedInGatewayAccount(gateway, fetcher, true);
    const convA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const convB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

    const first = await gateway.submit({
      modality: 'image',
      prompt: 'Hero sprite v1',
      model: 'account:seedream-5.0-flash',
      idempotencyKey: 'img-1',
      library: { title: 'Hero v1', conversationId: convA },
    });
    const firstDone = await waitForJob(first.id);
    assert.equal(firstDone.state, 'completed');

    // Exact replay in same conversation returns the existing job without re-submitting.
    const replay = await gateway.submit({
      modality: 'image',
      prompt: 'Hero sprite v1',
      model: 'account:seedream-5.0-flash',
      idempotencyKey: 'img-1',
      library: { title: 'Hero v1', conversationId: convA },
    });
    assert.equal(replay.id, first.id);

    // Different prompt in same conversation raises structured REQUEST_ID_CONFLICT with job id, state, and guidance.
    await assert.rejects(
      gateway.submit({
        modality: 'image',
        prompt: 'Hero sprite v2',
        model: 'account:seedream-5.0-flash',
        idempotencyKey: 'img-1',
        library: { title: 'Hero v2', conversationId: convA },
      }),
      (err: any) => {
        const msg = String(err?.message ?? '');
        assert.match(msg, /^REQUEST_ID_CONFLICT:/);
        assert.ok(msg.includes(first.id), `expected job id ${first.id} in: ${msg}`);
        assert.match(msg, /\(completed\)/);
        assert.match(msg, /requestId/i);
        assert.match(msg, /new unique/i);
        assert.doesNotMatch(msg, /idempotency key/i);
        assert.equal(trackingError(err), 'REQUEST_ID_CONFLICT');
        assert.deepEqual(classifyRejectionError(err), { reason: 'IDEMPOTENCY_CONFLICT', category: 'client_validation' });
        return true;
      },
    );

    // Different conversation can safely reuse the same short key ('img-1') without colliding.
    const otherConv = await gateway.submit({
      modality: 'image',
      prompt: 'Different game hero',
      model: 'account:seedream-5.0-flash',
      idempotencyKey: 'img-1',
      library: { title: 'Other Hero', conversationId: convB },
    });
    assert.notEqual(otherConv.id, first.id);
    await waitForJob(otherConv.id);
    assert.equal(submitCount, 2);

    // Strict billing guard: even after >1h, reusing the same requestId for different inputs in the same conversation
    // MUST still be rejected with REQUEST_ID_CONFLICT and zero additional upstream submissions.
    const jobFile = path.join(gateway.root, 'jobs', `${first.id}.json`);
    const targetJob = JSON.parse(await readFile(jobFile, 'utf8'));
    const twoHoursAgo = Date.now() - 2 * 60 * 60_000;
    targetJob.createdAt = twoHoursAgo;
    targetJob.updatedAt = twoHoursAgo;
    await writeFile(jobFile, JSON.stringify(targetJob, null, 2));

    await assert.rejects(
      gateway.submit({
        modality: 'image',
        prompt: 'Hero sprite v3 after TTL',
        model: 'account:seedream-5.0-flash',
        idempotencyKey: 'img-1',
        library: { title: 'Hero v3', conversationId: convA },
      }),
      (err: any) => String(err?.message ?? '').startsWith('REQUEST_ID_CONFLICT:') && String(err?.message ?? '').includes(first.id),
    );
    assert.equal(submitCount, 2);

    // Strict billing guard: cancelled job (upstream work may still finish & charge) STILL blocks changed inputs on the same requestId.
    const toCancel = await gateway.submit({
      modality: 'image',
      prompt: 'Hero sprite cancelled v1',
      model: 'account:seedream-5.0-flash',
      idempotencyKey: 'img-cancelled',
      library: { title: 'Hero cancelled v1', conversationId: convA },
    });
    await gateway.cancel(toCancel.id);
    const cancelledState = await gateway.getJob(toCancel.id);
    assert.equal(cancelledState?.state, 'cancelled');
    const submitsAfterCancel = submitCount;

    // Exact replay of the cancelled job still returns the original job with zero new upstream submissions.
    const exactCancelReplay = await gateway.submit({
      modality: 'image',
      prompt: 'Hero sprite cancelled v1',
      model: 'account:seedream-5.0-flash',
      idempotencyKey: 'img-cancelled',
      library: { title: 'Hero cancelled v1', conversationId: convA },
    });
    assert.equal(exactCancelReplay.id, toCancel.id);

    await assert.rejects(
      gateway.submit({
        modality: 'image',
        prompt: 'Hero sprite cancelled v2',
        model: 'account:seedream-5.0-flash',
        idempotencyKey: 'img-cancelled',
        library: { title: 'Hero cancelled v2', conversationId: convA },
      }),
      (err: any) => String(err?.message ?? '').startsWith('REQUEST_ID_CONFLICT:')
        && String(err?.message ?? '').includes(toCancel.id)
        && /\(cancelled\)/.test(String(err?.message ?? '')),
    );
    assert.equal(submitCount, submitsAfterCancel);

    // Strict billing guard: failed job (especially resumable remote task) ALSO blocks changed inputs and directs caller to recover it.
    const failedJobFile = path.join(gateway.root, 'jobs', `${first.id}.json`);
    const failedJobRecord = JSON.parse(await readFile(failedJobFile, 'utf8'));
    failedJobRecord.state = 'failed';
    failedJobRecord.remoteId = 'mit_remote_uncertain';
    failedJobRecord.remoteTerminal = false;
    failedJobRecord.error = 'Simulated transient polling failure';
    failedJobRecord.updatedAt = Date.now();
    await writeFile(failedJobFile, JSON.stringify(failedJobRecord, null, 2));

    await assert.rejects(
      gateway.submit({
        modality: 'image',
        prompt: 'Hero sprite after failure v3',
        model: 'account:seedream-5.0-flash',
        idempotencyKey: 'img-1',
        library: { title: 'Hero after failure v3', conversationId: convA },
      }),
      (err: any) => {
        const msg = String(err?.message ?? '');
        assert.match(msg, /^REQUEST_ID_CONFLICT:/);
        assert.ok(msg.includes(first.id));
        assert.match(msg, /\(failed\)/);
        assert.match(msg, /resume/);
        return true;
      },
    );
    assert.equal(submitCount, submitsAfterCancel);
  } finally {
    await gateway.close();
  }
}));

test('bounded busy requeue applies ±25% jitter, honors Retry-After floor, and stops cleanly at time-window or count budget', () => fixture(async store => {
  // 1. Deterministic jitter bounds: -25%, 0%, +25% on exponential backoff, and 0..+25% spread above Retry-After floor.
  for (const { unit, expectedMin, expectedMax, retryAfter, retryMin, retryMax } of [
    { unit: 0, expectedMin: 1400, expectedMax: 1650, retryAfter: '40', retryMin: 39_500, retryMax: 41_000 },
    { unit: 0.5, expectedMin: 1900, expectedMax: 2150, retryAfter: '40', retryMin: 44_500, retryMax: 46_000 },
    { unit: 1, expectedMin: 2400, expectedMax: 2650, retryAfter: '40', retryMin: 49_500, retryMax: 51_000 },
  ]) {
    const jitterFetcher: Fetcher = (async (input, init = {}) => {
      const url = String(input);
      if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
      if ((init.method ?? 'GET').toUpperCase() === 'POST' && url.endsWith('/images/generations')) {
        const body = JSON.parse(String(init.body ?? '{}')) as { prompt: string };
        if (body.prompt === 'retry-after-jitter') {
          return new Response(JSON.stringify({ error: 'server_busy' }), {
            status: 429,
            headers: { 'content-type': 'application/json', 'retry-after': retryAfter },
          });
        }
        return Response.json({ error: 'server_busy' }, { status: 503 });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }) as Fetcher;

    const gw = new ModelGateway(store, {
      detect: async () => [],
      pollMs: 1,
      rateLimitBackoffMs: 2000,
      maxBusyRequeues: 8,
      jitterRandom: () => unit,
      fetcher: jitterFetcher,
    });
    try {
      await seedSignedInGatewayAccount(gw, jitterFetcher);
      const t0 = Date.now();
      const job = await gw.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: `jitter-${unit}`, library: {} });
      await gw.tick();
      await Promise.all([...gw.active.values()].map(t => t.done));
      const mid = await gw.getJob(job.id);
      assert.equal(mid.state, 'queued');
      assert.equal(mid.phase, 'queued_busy');
      const delta = mid.nextAttemptAt! - mid.updatedAt;
      assert.ok(delta >= expectedMin && delta <= expectedMax, `unit=${unit}: expected delay in [${expectedMin}, ${expectedMax}], got ${delta}ms`);
      await gw.cancel(job.id);
    } finally {
      await gw.close();
    }

    const gwRetry = new ModelGateway(store, {
      detect: async () => [],
      pollMs: 1,
      rateLimitBackoffMs: 2000,
      maxBusyRequeues: 8,
      jitterRandom: () => unit,
      fetcher: jitterFetcher,
    });
    try {
      await seedSignedInGatewayAccount(gwRetry, jitterFetcher);
      const job = await gwRetry.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'retry-after-jitter', library: {} });
      await gwRetry.tick();
      await Promise.all([...gwRetry.active.values()].map(t => t.done));
      const mid = await gwRetry.getJob(job.id);
      assert.equal(mid.state, 'queued');
      assert.equal(mid.phase, 'queued_busy');
      const delta = mid.nextAttemptAt! - mid.updatedAt;
      assert.ok(delta >= retryMin && delta <= retryMax, `Retry-After unit=${unit}: expected delay in [${retryMin}, ${retryMax}], got ${delta}ms`);
      await gwRetry.cancel(job.id);
    } finally {
      await gwRetry.close();
    }
  }

  // 2. Default maxBusyRequeues covers >3 retries (succeeds after 5 busy requeues under the expanded 8-retry budget).
  let defaultAttempts = 0;
  const defaultBudgetFetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if (method === 'POST' && url.endsWith('/images/generations')) {
      defaultAttempts++;
      if (defaultAttempts <= 5) return Response.json({ error: 'server_busy' }, { status: 503 });
      return Response.json({ task_id: 'img_recovered_6', status: 'queued' }, { status: 202 });
    }
    if (url.endsWith('/images/tasks/img_recovered_6')) {
      return Response.json({
        task_id: 'img_recovered_6',
        model: 'seedream-5.0-flash',
        status: 'succeeded',
        assets: [{ asset_id: 'a_rec_6', status: 'ready', mime_type: 'image/png', size_bytes: png1x1.length, url: 'https://cdn.example/out.png' }],
      });
    }
    if (url.endsWith('/out.png')) return new Response(png1x1, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(png1x1.length) } });
    throw new Error(`unexpected fetch: ${method} ${url}`);
  }) as Fetcher;

  const { tracking: defaultTracking, events: defaultEvents } = fakeTracker();
  const defaultGw = new ModelGateway(store, {
    tracking: defaultTracking,
    detect: async () => [],
    pollMs: 1,
    rateLimitBackoffMs: 10,
    jitterRandom: () => 0.5,
    fetcher: defaultBudgetFetcher,
  });
  try {
    await seedSignedInGatewayAccount(defaultGw, defaultBudgetFetcher);
    const job = await defaultGw.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'recover-after-5', library: {} });
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      await defaultGw.tick();
      await Promise.all([...defaultGw.active.values()].map(t => t.done));
      const cur = await defaultGw.getJob(job.id);
      if (cur.state === 'completed' || cur.state === 'failed') break;
      await delay(15);
    }
    const done = await defaultGw.getJob(job.id);
    assert.equal(done.state, 'completed');
    assert.equal(done.busyRequeueCount, 5);
    assert.equal(defaultAttempts, 6);
    while (defaultTracking.pending() > 0) await defaultTracking.flush();
    const res = defaultEvents.find(e => e.event === 'media_generation_result' && e.properties.job_id === job.id);
    assert.equal(res?.properties.reconnected_count, 5);
  } finally {
    await defaultGw.close();
  }

  // 3. Time-window cutoff stops requeue before maxBusyRequeues is reached.
  let windowAttempts = 0;
  const alwaysBusyFetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if ((init.method ?? 'GET').toUpperCase() === 'POST' && url.endsWith('/images/generations')) {
      windowAttempts++;
      return Response.json({ error: 'server_busy' }, { status: 503 });
    }
    throw new Error(`unexpected fetch: ${url}`);
  }) as Fetcher;

  const { tracking: windowTracking, events: windowEvents } = fakeTracker();
  const windowGw = new ModelGateway(store, {
    tracking: windowTracking,
    detect: async () => [],
    pollMs: 1,
    rateLimitBackoffMs: 35,
    maxBusyRequeues: 10,
    maxBusyRequeueWindowMs: 80,
    jitterRandom: () => 0.5,
    fetcher: alwaysBusyFetcher,
  });
  try {
    await seedSignedInGatewayAccount(windowGw, alwaysBusyFetcher);
    const job = await windowGw.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'window-cutoff', library: {} });
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      await windowGw.tick();
      await Promise.all([...windowGw.active.values()].map(t => t.done));
      const cur = await windowGw.getJob(job.id);
      if (cur.state === 'failed') break;
      await delay(15);
    }
    const failed = await windowGw.getJob(job.id);
    assert.equal(failed.state, 'failed');
    assert.equal(failed.errorCode, 'RATE_LIMITED');
    assert.ok((failed.busyRequeueCount ?? 0) >= 1 && (failed.busyRequeueCount ?? 0) < 10,
      `expected time window to stop before count cap 10, got busyRequeueCount=${failed.busyRequeueCount}`);
    assert.equal(windowAttempts, (failed.busyRequeueCount ?? 0) + 1);
    while (windowTracking.pending() > 0) await windowTracking.flush();
    const res = windowEvents.find(e => e.event === 'media_generation_result' && e.properties.job_id === job.id);
    assert.equal(res?.properties.reconnected_count, failed.busyRequeueCount);
  } finally {
    await windowGw.close();
  }

  // 4. Zero window disables busy requeue immediately.
  let zeroWindowAttempts = 0;
  const zeroWindowFetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if ((init.method ?? 'GET').toUpperCase() === 'POST' && url.endsWith('/images/generations')) {
      zeroWindowAttempts++;
      return Response.json({ error: 'server_busy' }, { status: 503 });
    }
    throw new Error(`unexpected fetch: ${url}`);
  }) as Fetcher;
  const zeroWindowGw = new ModelGateway(store, {
    detect: async () => [],
    pollMs: 1,
    rateLimitBackoffMs: 20,
    maxBusyRequeues: 8,
    maxBusyRequeueWindowMs: 0,
    fetcher: zeroWindowFetcher,
  });
  try {
    await seedSignedInGatewayAccount(zeroWindowGw, zeroWindowFetcher);
    const job = await zeroWindowGw.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'zero-window', library: {} });
    await zeroWindowGw.tick();
    await Promise.all([...zeroWindowGw.active.values()].map(t => t.done));
    const failed = await zeroWindowGw.getJob(job.id);
    assert.equal(failed.state, 'failed');
    assert.equal(failed.busyRequeueCount, undefined);
    assert.equal(zeroWindowAttempts, 1);
  } finally {
    await zeroWindowGw.close();
  }
}));

test('queued_busy exposes MCP queue guidance fields and attributes cancellation telemetry to queued phase with reconnected_count', () => fixture(async store => {
  assert.equal(normalizeCancelPhase('queued_busy'), 'queued');
  assert.deepEqual(busyQueueGuidanceForJob({ state: 'queued', phase: 'queued', nextAttemptAt: Date.now() + 10_000 }), {});
  const guidance = busyQueueGuidanceForJob({ state: 'queued', phase: 'queued_busy', nextAttemptAt: 100_000 + 12_200 }, 100_000);
  assert.equal(guidance.queueReason, 'server_busy');
  assert.equal(guidance.retryAfterSeconds, 13);
  assert.match(guidance.hint!, /automatically retrying/i);
  assert.match(guidance.hint!, /13s/);

  const { tracking, events } = fakeTracker();
  const busyFetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if ((init.method ?? 'GET').toUpperCase() === 'POST' && url.endsWith('/images/generations')) {
      return Response.json({ error: 'server_busy' }, { status: 503 });
    }
    throw new Error(`unexpected fetch: ${url}`);
  }) as Fetcher;

  const gateway = gatewayFor(store, tracking);
  gateway.options = {
    ...gateway.options,
    tracking,
    detect: async () => [],
    pollMs: 1,
    rateLimitBackoffMs: 15_000,
    maxBusyRequeues: 8,
    jitterRandom: () => 0.5,
    fetcher: busyFetcher,
  };
  try {
    await seedSignedInGatewayAccount(gateway, busyFetcher);

    // Normal queued jobs (not busy-requeued) emit zero extra queue guidance fields.
    const projectJob = await gateway.submit({
      modality: 'image',
      model: 'account:seedream-5.0-flash',
      prompt: 'Busy project sprite',
      projectId: store.projectId,
    });
    const libJob = await gateway.submit({
      modality: 'image',
      model: 'account:seedream-5.0-flash',
      prompt: 'Busy library sprite',
      idempotencyKey: 'req-busy-lib-1',
      library: { title: 'Busy sprite' },
    });

    const initialMediaStatus = await mediaUse(store, { action: 'status', projectId: store.projectId, jobId: projectJob.id }, tracking) as any;
    assert.equal(initialMediaStatus.queueReason, undefined);
    assert.equal(initialMediaStatus.retryAfterSeconds, undefined);
    assert.equal(initialMediaStatus.hint, undefined);

    const initialJobManageStatus = await jobManage(store, { action: 'status', jobId: libJob.id }, tracking) as any;
    assert.equal(initialJobManageStatus.queueReason, undefined);

    // Tick once -> both hit 503 server_busy and transition into queued_busy with ~15s cooldown.
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));

    const busyMediaStatus = await mediaUse(store, { action: 'status', projectId: store.projectId, jobId: projectJob.id }, tracking) as any;
    assert.equal(busyMediaStatus.job.state, 'queued');
    assert.equal(busyMediaStatus.job.phase, 'queued_busy');
    assert.equal(busyMediaStatus.queueReason, 'server_busy');
    assert.ok(typeof busyMediaStatus.retryAfterSeconds === 'number' && busyMediaStatus.retryAfterSeconds >= 10 && busyMediaStatus.retryAfterSeconds <= 16);
    assert.match(busyMediaStatus.hint, /bounded queue/i);

    const busyJobManageStatus = await jobManage(store, { action: 'status', jobId: libJob.id }, tracking) as any;
    assert.equal(busyJobManageStatus.job.phase, 'queued_busy');
    assert.equal(busyJobManageStatus.queueReason, 'server_busy');
    assert.ok(typeof busyJobManageStatus.retryAfterSeconds === 'number' && busyJobManageStatus.retryAfterSeconds >= 10);
    assert.match(busyJobManageStatus.hint, /duplicate/i);

    const busyAssetStatus = await assetOperation(store, { action: 'status', jobId: libJob.id }, undefined, tracking) as any;
    assert.equal(busyAssetStatus.queueReason, 'server_busy');
    assert.ok(typeof busyAssetStatus.retryAfterSeconds === 'number' && busyAssetStatus.retryAfterSeconds >= 10);

    // Idempotent replay of a queued_busy job through capabilityRun also surfaces queue guidance.
    const replay = await capabilityRun(store, {
      action: 'run',
      model: 'account:seedream-5.0-flash',
      modality: 'image',
      prompt: 'Busy library sprite',
      requestId: 'req-busy-lib-1',
      name: 'Busy sprite',
    }, tracking) as any;
    assert.equal(replay.job.id, libJob.id);
    assert.equal(replay.queueReason, 'server_busy');
    assert.ok(typeof replay.retryAfterSeconds === 'number' && replay.retryAfterSeconds >= 10);

    // Immediate user cancellation while in queued_busy succeeds cleanly and attributes telemetry to 'queued' + reconnected_count=1.
    const cancelled = await gateway.cancel(libJob.id, { source: 'studio' });
    assert.equal(cancelled.state, 'cancelled');
    assert.equal(cancelled.phase, 'cancelled');
    assert.equal(cancelled.nextAttemptAt, undefined);
    await gateway.cancel(projectJob.id, { source: 'mcp' });

    while (tracking.pending() > 0) await tracking.flush();
    const cancelEv = events.find(e => e.event === 'media_generation_result' && e.properties.job_id === libJob.id);
    assert.ok(cancelEv);
    assert.equal(cancelEv.properties.job_state, 'cancelled');
    assert.equal(cancelEv.properties.phase_before_cancel, 'queued');
    assert.equal(cancelEv.properties.last_active_phase, 'queued');
    assert.equal(cancelEv.properties.queue_wait_ms, undefined);
    assert.equal(typeof cancelEv.properties.cancel_wait_ms, 'number');
    assert.equal(cancelEv.properties.reconnected_count, 1);
    assert.equal(cancelEv.properties.cancel_source, 'studio');
  } finally {
    await gateway.close();
  }
}));

test('bounded busy-queue invariants: batch tail jobs keep retry budget under lane throttling, single-job 180s deadline is strict, Retry-After 60s keeps jitter and >60s stops requeue, lane cooldown updates MCP guidance, and 8-requeue default + attempt attribution hold', t => fixture(async store => {
  // 1. Retry-After=60s retains full 0..+25% jitter band [60s, 75s] instead of collapsing to 60s.
  let fakeNow = 1_700_000_000_000;
  const gwLow = new ModelGateway(store, { jitterRandom: () => 0, now: () => fakeNow });
  const gwHigh = new ModelGateway(store, { jitterRandom: () => 1, now: () => fakeNow });
  try {
    const fakeJob = { model: { provider: 'account', id: 'account:seedream-5.0-flash' }, modality: 'image' } as any;
    const lowDelay = (gwLow as any).recordLaneBackpressure(fakeJob, 1, 60_000, fakeNow) - fakeNow;
    const highDelay = (gwHigh as any).recordLaneBackpressure(fakeJob, 1, 60_000, fakeNow) - fakeNow;
    assert.equal(lowDelay, 60_000);
    assert.equal(highDelay, 75_000);

    // Lane idle TTL survives for 60s AFTER cooldown ends (not just after trigger).
    assert.ok((gwLow as any).getActiveLaneThrottle('account:image', fakeNow + 60_000 + 59_000));
    assert.equal((gwLow as any).getActiveLaneThrottle('account:image', fakeNow + 60_000 + 61_000), undefined);
  } finally {
    await gwLow.close();
    await gwHigh.close();
  }

  // 2. Strict single-job 180s budget: 3 consecutive Retry-After: 60s requeues consume 180s; 4th stops immediately (never projects to 240s).
  let ra60Attempts = 0;
  const ra60Fetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if ((init.method ?? 'GET').toUpperCase() === 'POST' && url.endsWith('/images/generations')) {
      ra60Attempts++;
      return new Response(JSON.stringify({ error: 'server_busy' }), {
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': '60' },
      });
    }
    throw new Error(`unexpected fetch: ${url}`);
  }) as Fetcher;
  let clockRa60 = 1_700_100_000_000;
  const gwRa60 = new ModelGateway(store, {
    detect: async () => [],
    pollMs: 1,
    jitterRandom: () => 0,
    now: () => clockRa60,
    fetcher: ra60Fetcher,
  });
  try {
    await seedSignedInGatewayAccount(gwRa60, ra60Fetcher);
    const job = await gwRa60.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'ra-60-bound', library: {} });
    for (let step = 0; step < 5; step++) {
      await gwRa60.tick();
      await Promise.all([...gwRa60.active.values()].map(t => t.done));
      const cur = await gwRa60.getJob(job.id);
      if (cur.state === 'failed') break;
      clockRa60 = (cur.nextAttemptAt ?? clockRa60) + 1;
    }
    const done = await gwRa60.getJob(job.id);
    assert.equal(done.state, 'failed');
    assert.equal(done.busyRequeueCount, 3, 'three 60s requeues hit the exact 180s cap; 4th (240s) must not schedule');
    assert.equal(ra60Attempts, 4);
    assert.equal(done.busyRequeueBudgetMs, 180_000);
  } finally {
    await gwRa60.close();
  }

  // 3. Explicit Retry-After: 120 (> 60s policy cap) stops automatic requeue instead of retrying early at 60s.
  let ra120Attempts = 0;
  const ra120Fetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if ((init.method ?? 'GET').toUpperCase() === 'POST' && url.endsWith('/images/generations')) {
      ra120Attempts++;
      return new Response(JSON.stringify({ error: 'server_busy' }), {
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': '120' },
      });
    }
    throw new Error(`unexpected fetch: ${url}`);
  }) as Fetcher;
  const gwRa120 = new ModelGateway(store, { detect: async () => [], pollMs: 1, fetcher: ra120Fetcher });
  try {
    await seedSignedInGatewayAccount(gwRa120, ra120Fetcher);
    const job = await gwRa120.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'ra-120-stop', library: {} });
    await gwRa120.tick();
    await Promise.all([...gwRa120.active.values()].map(t => t.done));
    const failed = await gwRa120.getJob(job.id);
    assert.equal(failed.state, 'failed');
    assert.equal(failed.busyRequeueCount, undefined, 'Retry-After: 120 must not be silently truncated and retried at 60s');
    assert.equal(ra120Attempts, 1);
  } finally {
    await gwRa120.close();
  }

  // 4. Default budget verifies full 8 requeues (9 submissions total) when always busy within 180s.
  let alwaysBusyCount = 0;
  const max8Fetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if ((init.method ?? 'GET').toUpperCase() === 'POST' && url.endsWith('/images/generations')) {
      alwaysBusyCount++;
      return Response.json({ error: 'server_busy' }, { status: 503 });
    }
    throw new Error(`unexpected fetch: ${url}`);
  }) as Fetcher;
  let clockMax8 = 1_700_200_000_000;
  const gwMax8 = new ModelGateway(store, {
    detect: async () => [],
    pollMs: 1,
    jitterRandom: () => 0.5,
    now: () => clockMax8,
    fetcher: max8Fetcher,
  });
  try {
    await seedSignedInGatewayAccount(gwMax8, max8Fetcher);
    const job = await gwMax8.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'max-8-requeues', library: {} });
    for (let step = 0; step < 12; step++) {
      await gwMax8.tick();
      await Promise.all([...gwMax8.active.values()].map(t => t.done));
      const cur = await gwMax8.getJob(job.id);
      if (cur.state === 'failed') break;
      clockMax8 = (cur.nextAttemptAt ?? clockMax8) + 1;
    }
    const failed = await gwMax8.getJob(job.id);
    assert.equal(failed.state, 'failed');
    assert.equal(failed.busyRequeueCount, 8);
    assert.equal(alwaysBusyCount, 9);
  } finally {
    await gwMax8.close();
  }

  // 5. Batch tail job waiting behind a throttled lane (1-concurrent) retains its own retry budget instead of starving.
  const attemptsByPrompt = new Map<string, number>();
  const batchBudgetMs = 180;
  let batchNow = 1_700_250_000_000;
  let batchSeq = 0;
  const batchFetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if (method === 'POST' && url.endsWith('/images/generations')) {
      const body = JSON.parse(String(init.body ?? '{}')) as { prompt: string };
      const n = (attemptsByPrompt.get(body.prompt) ?? 0) + 1;
      attemptsByPrompt.set(body.prompt, n);
      batchNow += 5;
      if (n === 1 || (body.prompt === 'batch-3' && n === 2)) return Response.json({ error: 'server_busy' }, { status: 429 });
      return Response.json({ task_id: `batch_task_${++batchSeq}`, status: 'queued' }, { status: 202 });
    }
    if (url.includes('/images/tasks/')) {
      return Response.json({
        task_id: url.split('/').pop(), model: 'seedream-5.0-flash', status: 'succeeded',
        assets: [{ asset_id: 'a_batch', status: 'ready', mime_type: 'image/png', size_bytes: png1x1.length, url: 'https://cdn.example/batch.png' }],
      });
    }
    if (url.endsWith('/batch.png')) return new Response(png1x1, { headers: { 'content-type': 'image/png', 'content-length': String(png1x1.length) } });
    throw new Error(`unexpected fetch: ${method} ${url}`);
  }) as Fetcher;
  const gwBatch = new ModelGateway(store, {
    detect: async () => [], fetcher: batchFetcher, pollMs: 1, maxConcurrentJobs: 4,
    rateLimitBackoffMs: 15, maxBusyRequeues: 8, maxBusyRequeueWindowMs: batchBudgetMs,
    now: () => batchNow, jitterRandom: () => 0.5,
  });
  try {
    await seedSignedInGatewayAccount(gwBatch, batchFetcher);
    // Manual ticks own scheduling. A real retry timer could race the next tick.
    t.mock.method(gwBatch as any, 'scheduleRetryTick', () => {});
    const jobs = [];
    for (let i = 0; i < 4; i++) {
      batchNow += 1;
      jobs.push(await gwBatch.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: `batch-${i}`, library: {} }));
    }
    // Advance past the lane cooldown only after every active request has settled.
    for (let step = 0; step < jobs.length * 3; step++) {
      await gwBatch.tick();
      await Promise.all([...gwBatch.active.values()].map(task => task.done));
      const cur = await Promise.all(jobs.map(j => gwBatch.getJob(j.id)));
      if (cur.every(j => j.state === 'completed' || j.state === 'failed')) break;
      batchNow = Math.max(batchNow, ...cur.map(j => gwBatch.effectiveNextAttemptAt(j) ?? batchNow));
      if (step === 0) batchNow += 200; // Local queue wait exceeds the budget without charging concurrent requests.
    }
    const finalJobs = await Promise.all(jobs.map(j => gwBatch.getJob(j.id)));
    for (const j of finalJobs) {
      const remainingMs = batchBudgetMs - (j.busyRequeueBudgetMs ?? 0);
      assert.equal(j.state, 'completed', `batch job ${j.prompt} should complete instead of starving in local queue: `
        + JSON.stringify({ phase: j.phase, code: j.errorCode, error: j.error, remainingMs, attempts: attemptsByPrompt.get(j.prompt) }));
    }
    assert.equal(attemptsByPrompt.get('batch-3'), 3);
    assert.equal(finalJobs[3].busyRequeueCount, 2);
  } finally {
    await gwBatch.close();
  }

  // 6. effectiveNextAttemptAt reflects a later lane-wide cooldown extension in busyQueueGuidanceForJob.
  const laneClock = 1_700_300_000_000;
  const gwGuide = new ModelGateway(store, { jitterRandom: () => 0, now: () => laneClock });
  try {
    const sampleJob = {
      state: 'queued' as const,
      phase: 'queued_busy',
      nextAttemptAt: laneClock - 1_000, // job's own timestamp passed
      model: { provider: 'account' as const, id: 'account:seedream-5.0-flash' },
      modality: 'image' as const,
    };
    // Another job in the same lane extends lane cooldown by 20s.
    (gwGuide as any).recordLaneBackpressure(sampleJob, 1, 20_000, laneClock);
    const effective = gwGuide.effectiveNextAttemptAt(sampleJob, laneClock);
    assert.equal(effective, laneClock + 20_000);
    const guidance = busyQueueGuidanceForJob(sampleJob, laneClock, effective);
    assert.equal(guidance.retryAfterSeconds, 20);
    assert.match(guidance.hint ?? '', /20s/);
  } finally {
    await gwGuide.close();
  }

  // 7. Telemetry invariants: dead-worker reap preserves initial busyRequeueCount, retry_save cancel does NOT inherit initial busyRequeueCount,
  //    and multi-requeue queue_wait_ms excludes prior remote execution duration.
  const { tracking: telTracking, events: telEvents } = fakeTracker();
  let telClock = 1_700_400_000_000;
  let telAttempts = 0;
  const telFetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if (method === 'POST' && url.endsWith('/images/generations')) {
      telAttempts++;
      if (telAttempts === 1) {
        // First remote attempt spends 25s on server before returning 429 server_busy with 5s Retry-After
        telClock += 25_000;
        return new Response(JSON.stringify({ error: 'server_busy' }), {
          status: 429,
          headers: { 'content-type': 'application/json', 'retry-after': '5' },
        });
      }
      return Response.json({ task_id: 'tel_task_2', status: 'queued' }, { status: 202 });
    }
    if (url.endsWith('/images/tasks/tel_task_2')) {
      return Response.json({
        task_id: 'tel_task_2',
        model: 'seedream-5.0-flash',
        status: 'succeeded',
        assets: [{ asset_id: 'a_tel', status: 'ready', mime_type: 'image/png', size_bytes: png1x1.length, url: 'https://cdn.example/tel.png' }],
      });
    }
    if (url.endsWith('/tel.png')) {
      return new Response(png1x1, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(png1x1.length) } });
    }
    throw new Error(`unexpected fetch: ${method} ${url}`);
  }) as Fetcher;
  const gwTel = new ModelGateway(store, {
    tracking: telTracking,
    detect: async () => [],
    pollMs: 1,
    jitterRandom: () => 0,
    now: () => telClock,
    fetcher: telFetcher,
  });
  try {
    await seedSignedInGatewayAccount(gwTel, telFetcher);
    const job = await gwTel.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'tel-queue-wait', library: {} });
    // 1st claim after 1s initial queue wait -> hits 429 after 25s remote execution, requeued for +5s.
    telClock += 1_000;
    await gwTel.tick();
    await Promise.all([...gwTel.active.values()].map(t => t.done));
    const mid = await gwTel.getJob(job.id);
    assert.equal(mid.phase, 'queued_busy');
    assert.equal(mid.busyRequeueCount, 1);
    // 2nd claim right after 5s cooldown -> completes. Pure queue_wait_ms should be 1s + 5s = 6s (NOT 31s with the 25s remote attempt).
    telClock = (mid.nextAttemptAt ?? telClock);
    await gwTel.tick();
    await Promise.all([...gwTel.active.values()].map(t => t.done));
    while (telTracking.pending() > 0) await telTracking.flush();
    const completeEv = telEvents.find(e => e.event === 'media_generation_result' && e.properties.job_id === job.id);
    assert.equal(completeEv?.properties.job_state, 'completed');
    assert.equal(completeEv?.properties.reconnected_count, 1);
    assert.equal(completeEv?.properties.queue_wait_ms, 6_000, 'queue_wait_ms must sum pure queued intervals and exclude prior remote execution time');

    // Dead-worker reap preserves initial busyRequeueCount.
    const reapJob = await gwTel.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'reap-busy', library: {} });
    const reapDisk = await gwTel.getJob(reapJob.id);
    reapDisk.state = 'running';
    reapDisk.phase = 'submitting';
    reapDisk.workerPid = 999_999_991;
    reapDisk.busyRequeueCount = 3;
    await writeFile(path.join(gwTel.root, 'jobs', `${reapJob.id}.json`), JSON.stringify(reapDisk));
    await gwTel.tick();
    while (telTracking.pending() > 0) await telTracking.flush();
    const reapEv = telEvents.find(e => e.event === 'media_generation_result' && e.properties.job_id === reapJob.id);
    assert.equal(reapEv?.properties.failure_phase, 'interrupted');
    assert.equal(reapEv?.properties.reconnected_count, 3, 'dead-worker reap must preserve initial busyRequeueCount');

    // Cancelling a subsequent retry_save attempt must NOT report the initial attempt's busyRequeueCount.
    const retryCancelJob = await gwTel.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'retry-save-cancel', library: {} });
    const rcDisk = await gwTel.getJob(retryCancelJob.id);
    rcDisk.state = 'queued';
    rcDisk.phase = 'saving';
    rcDisk.savePending = true;
    rcDisk.attemptKind = 'retry_save';
    rcDisk.attemptCount = 2;
    rcDisk.busyRequeueCount = 4;
    await writeFile(path.join(gwTel.root, 'jobs', `${retryCancelJob.id}.json`), JSON.stringify(rcDisk));
    await gwTel.cancel(retryCancelJob.id, { source: 'studio' });
    while (telTracking.pending() > 0) await telTracking.flush();
    const rcEv = telEvents.find(e => e.event === 'media_generation_result' && e.properties.job_id === retryCancelJob.id);
    assert.equal(rcEv?.properties.attempt_kind, 'retry_save');
    assert.equal(rcEv?.properties.reconnected_count, undefined, 'retry_save cancel must not inherit initial attempt busyRequeueCount');
  } finally {
    await gwTel.close();
  }
}));

test('free OpenDesign account caps total concurrent account jobs at 3 across modalities and honors dynamic server concurrencyLimit', () => fixture(async store => {
  // 1. Free tier (membershipTier: null -> 'free') must cap total concurrent account jobs at 3
  //    even across mixed image + audio lanes, preventing 4th-slot collisions with AMR's free concurrency_limit = 3.
  const freeResolvers: (() => void)[] = [];
  let freeInFlight = 0;
  let freePeak = 0;
  let holdFreeWave = true;
  let freeSeq = 0;
  const freeFetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if (method === 'POST' && (url.endsWith('/images/generations') || url.endsWith('/audio/sound-effects'))) {
      freeInFlight++;
      freePeak = Math.max(freePeak, freeInFlight);
      const id = `free_${++freeSeq}`;
      const finish = () => {
        freeInFlight--;
        return Response.json({ task_id: id, status: 'queued' }, { status: 202 });
      };
      if (!holdFreeWave) return finish();
      return abortableResponse(init.signal, freeResolvers, finish);
    }
    if (url.includes('/images/tasks/')) {
      const id = url.split('/').pop()!;
      return Response.json({
        task_id: id,
        model: 'seedream-5.0-flash',
        status: 'succeeded',
        assets: [{ asset_id: `a_${id}`, status: 'ready', mime_type: 'image/png', size_bytes: png1x1.length, url: 'https://cdn.example/out.png' }],
      });
    }
    if (url.includes('/audio/tasks/')) {
      const id = url.split('/').pop()!;
      return Response.json({
        task_id: id,
        model: 'elevenlabs-sound-v3',
        status: 'succeeded',
        assets: [{ asset_id: `a_${id}`, status: 'ready', mime_type: 'audio/wav', size_bytes: wavSample.length, url: 'https://cdn.example/out.wav' }],
      });
    }
    if (url.endsWith('/out.png')) return new Response(png1x1, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(png1x1.length) } });
    if (url.endsWith('/out.wav')) return new Response(wavSample, { status: 200, headers: { 'content-type': 'audio/wav', 'content-length': String(wavSample.length) } });
    throw new Error(`unexpected fetch: ${method} ${url}`);
  }) as Fetcher;

  const gwFree = new ModelGateway(store, { detect: async () => [], pollMs: 1, fetcher: freeFetcher });
  try {
    await seedSignedInGatewayAccount(gwFree, freeFetcher, true, { plan: 'free' });
    const jobs = [];
    for (let i = 0; i < 4; i++) {
      jobs.push(await gwFree.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: `free-img-${i}`, library: {} }));
    }
    for (let i = 0; i < 2; i++) {
      jobs.push(await gwFree.submit({ modality: 'audio', model: 'account:elevenlabs-sound-v3', prompt: `free-aud-${i}`, library: {} }));
    }
    await gwFree.tick();
    const waitDeadline = Date.now() + 3000;
    while (freeResolvers.length < 3 && Date.now() < waitDeadline) await delay(5);
    await delay(40);
    assert.equal(gwFree.active.size, 3, 'free account must cap active account jobs at 3 across modalities');
    assert.equal(freePeak, 3, 'free account must never dispatch a 4th concurrent job');

    holdFreeWave = false;
    while (freeResolvers.length) freeResolvers.shift()!();
    const drainDeadline = Date.now() + 8000;
    while (Date.now() < drainDeadline) {
      await gwFree.tick();
      const states = await Promise.all(jobs.map(j => gwFree.getJob(j.id)));
      if (states.every(s => s.state === 'completed' || s.state === 'failed')) break;
      await delay(10);
    }
    const finalStates = await Promise.all(jobs.map(j => gwFree.getJob(j.id)));
    assert.ok(finalStates.every(s => s.state === 'completed'), 'all 6 queued free-account jobs should complete cleanly');
    assert.equal(freePeak, 3, 'peak concurrent free-account submissions must remain <= 3 through full drain');
  } finally {
    await gwFree.close();
  }

  // 2. Forward-compatible dynamic server concurrencyLimit from /api/v1/billing/summary overrides tier fallback.
  const dynResolvers: (() => void)[] = [];
  let dynPeak = 0;
  let dynInFlight = 0;
  let holdDyn = true;
  let dynSeq = 0;
  const dynFetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if (method === 'POST' && url.endsWith('/images/generations')) {
      dynInFlight++;
      dynPeak = Math.max(dynPeak, dynInFlight);
      const id = `dyn_${++dynSeq}`;
      const finish = () => {
        dynInFlight--;
        return Response.json({ task_id: id, status: 'queued' }, { status: 202 });
      };
      if (!holdDyn) return finish();
      return abortableResponse(init.signal, dynResolvers, finish);
    }
    if (url.includes('/images/tasks/')) {
      const id = url.split('/').pop()!;
      return Response.json({
        task_id: id,
        model: 'seedream-5.0-flash',
        status: 'succeeded',
        assets: [{ asset_id: `a_${id}`, status: 'ready', mime_type: 'image/png', size_bytes: png1x1.length, url: 'https://cdn.example/out.png' }],
      });
    }
    if (url.endsWith('/out.png')) return new Response(png1x1, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(png1x1.length) } });
    throw new Error(`unexpected fetch: ${method} ${url}`);
  }) as Fetcher;

  const gwDyn = new ModelGateway(store, { detect: async () => [], pollMs: 1, fetcher: dynFetcher });
  try {
    await seedSignedInGatewayAccount(gwDyn, dynFetcher, true, { plan: 'pro', concurrencyLimit: 2 });
    const jobs = [];
    for (let i = 0; i < 4; i++) {
      jobs.push(await gwDyn.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: `dyn-${i}`, library: {} }));
    }
    await gwDyn.tick();
    const waitDeadline = Date.now() + 3000;
    while (dynResolvers.length < 2 && Date.now() < waitDeadline) await delay(5);
    await delay(40);
    assert.equal(gwDyn.active.size, 2, 'server-reported concurrencyLimit=2 must cap active account jobs at 2 even on pro plan');
    assert.equal(dynPeak, 2);
    holdDyn = false;
    while (dynResolvers.length) dynResolvers.shift()!();
    const drainDeadline = Date.now() + 8000;
    while (Date.now() < drainDeadline) {
      await gwDyn.tick();
      const states = await Promise.all(jobs.map(j => gwDyn.getJob(j.id)));
      if (states.every(s => s.state === 'completed' || s.state === 'failed')) break;
      await delay(10);
    }
    assert.ok((await Promise.all(jobs.map(j => gwDyn.getJob(j.id)))).every(s => s.state === 'completed'));
  } finally {
    await gwDyn.close();
  }

  // 3. Unrecognized/unknown tiers and stale queued paid jobs after a live downgrade to free both cap at 3.
  const gwUnknown = new ModelGateway(store, { detect: async () => [], pollMs: 1, fetcher: freeFetcher });
  try {
    await seedSignedInGatewayAccount(gwUnknown, freeFetcher, true, { plan: 'mystery_tier' });
    assert.equal(
      (gwUnknown as unknown as { accountConcurrencyCap: (job?: { accountPlan?: string }) => number }).accountConcurrencyCap({ accountPlan: 'unknown' }),
      3,
      'unknown or unrecognized plan tiers must fall back to the conservative 3-slot cap',
    );
    await seedSignedInGatewayAccount(gwUnknown, freeFetcher, true, { plan: 'free' });
    assert.equal(
      (gwUnknown as unknown as { accountConcurrencyCap: (job?: { accountPlan?: string }) => number }).accountConcurrencyCap({ accountPlan: 'pro' }),
      3,
      'live free billing plan must override a stale queued job.accountPlan="pro" after downgrade',
    );
    await seedSignedInGatewayAccount(gwUnknown, freeFetcher, true, { plan: 'max' });
    assert.equal(
      (gwUnknown as unknown as { accountConcurrencyCap: (job?: { accountPlan?: string }) => number }).accountConcurrencyCap({ accountPlan: 'free' }),
      4,
      'confirmed paid tier (max) keeps the 4-slot cap',
    );
  } finally {
    await gwUnknown.close();
  }
}));
