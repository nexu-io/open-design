import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { chmod, mkdir, writeFile, readFile, rm, symlink, stat } from 'node:fs/promises';
import { fixture } from './fixtures.ts';
import { transport } from './http.ts';
import { execute, pluginRoot } from '../hyperframes.ts';
import { verificationBinaries } from '../scripts/verify-export.ts';
import { AssetLibrary, assetHash } from '../gateway/asset-library.ts';
import { audioAssetTitle, classifyAudioKind } from '../shared/audio-kind.ts';
import { probeFallbackImageBuffer, probeLibraryMedia, resetMediaRuntimeCacheForTest } from '../gateway/asset-probe.ts';
import { resetNativeRuntimeCachesForTest } from '../scripts/npm-runtime.mjs';
import { toolFailureFields } from '../tracking/tool-fields.ts';
import { clearLearnedOpenDesignUploadLimits } from '../gateway/reference-upload.ts';
import { OPEN_DESIGN_LEGACY_UPLOAD_LIMIT_BYTES } from '../shared/asset-limits.ts';
import { ModelGateway, gatewayFor } from '../gateway/service.ts';
import { assetOperation } from '../gateway/asset-operations.ts';
import { AssetConversations, type AssetAgentRpc } from '../gateway/asset-chat.ts';
import { Phase1Service } from '../phase1.ts';
import { createServer } from 'node:http';
import { rpc, mcpRegistry } from '../mcp.ts';
import { handler } from '../server.ts';
import { assetDownloadUrl } from '../shared/asset-library.ts';
import { mediaFilename } from '../shared/render-name.ts';

async function image(dir: string, name = 'image.png', color = 'red') {
  const file = path.join(dir, name);
  const result = await execute(verificationBinaries().ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=32x24`, '-frames:v', '1', '-y', file], dir, 20_000);
  assert.equal(result.code, 0, result.stderr); return file;
}
const agents = async () => [{ id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'ready' }];
const until = async (predicate: () => boolean | Promise<boolean>, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  if (await predicate()) return;
  throw new Error('Timed out');
};

test('media download names preserve Unicode and keep version suffixes within portable limits', () => {
  assert.equal(mediaFilename('测试.PNG', '.png'), '测试.png');
  assert.equal(mediaFilename('CON', '.mp4'), '_CON.mp4');
  assert.equal(mediaFilename('../配乐:春天 v3', '.mp3'), '__配乐_春天 v3.mp3');
  const longName = mediaFilename('夏'.repeat(120) + ' v4', '.mp3');
  assert.match(longName, / v4\.mp3$/u);
  assert.ok(Buffer.byteLength(longName, 'utf8') < 255);
});

test('missing media tools synchronously reject audio generation before queueing while image generation succeeds without FFmpeg', () => fixture(async store => {
  const original = process.env.HYPERFRAMES_FFPROBE_PATH;
  const originalFfmpeg = process.env.HYPERFRAMES_FFMPEG_PATH;
  resetMediaRuntimeCacheForTest();
  // Create a minimal valid 1x1 PNG buffer so image generation verifies end-to-end without FFmpeg/FFprobe.
  const png1x1 = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  let calls = 0;
  const { gateway, modelId } = await setupCompatibleAudio(store);
  const imgGateway = new ModelGateway(store, { detect: agents, codex: async () => { calls++; return png1x1; } });
  process.env.HYPERFRAMES_FFPROBE_PATH = path.join(store.directory, 'missing-ffprobe');
  process.env.HYPERFRAMES_FFMPEG_PATH = path.join(store.directory, 'missing-ffmpeg');
  try {
    // 1. Audio generation requires FFmpeg/FFprobe and is rejected synchronously before creating any job.
    const audioInput = {
      modality: 'audio' as const,
      model: modelId,
      mode: 'text-to-speech' as const,
      prompt: 'Hello world',
      library: {},
      idempotencyKey: 'missing-media-audio',
    };
    await assert.rejects(
      gateway.submit(audioInput),
      /ASSET_MEDIA_RUNTIME_NOT_READY.*same requestId/,
    );
    assert.equal((await gateway.listJobs()).length, 0, 'Pre-queue rejection must not create a job');

    // 2. Image generation succeeds cleanly even when FFmpeg/FFprobe are absent.
    const imgInput = {
      modality: 'image' as const,
      model: 'codex:image-generation',
      prompt: 'A lake',
      library: {},
      idempotencyKey: 'image-without-ffmpeg',
    };
    const imgJob = await imgGateway.submit(imgInput);
    await imgGateway.tick();
    await Promise.all([...imgGateway.active.values()].map(task => task.done));
    const completed = await imgGateway.getJob(imgJob.id);
    assert.equal(completed.state, 'completed');
    assert.equal(calls, 1);
    assert.equal((await new AssetLibrary(store).list()).total, 1);

    // 3. Restoring FFmpeg/FFprobe allows retrying audio with the SAME requestId without conflict.
    if (original === undefined) delete process.env.HYPERFRAMES_FFPROBE_PATH; else process.env.HYPERFRAMES_FFPROBE_PATH = original;
    if (originalFfmpeg === undefined) delete process.env.HYPERFRAMES_FFMPEG_PATH; else process.env.HYPERFRAMES_FFMPEG_PATH = originalFfmpeg;
    resetMediaRuntimeCacheForTest();
    const audioJob = await gateway.submit(audioInput);
    assert.equal(audioJob.idempotencyKey, 'missing-media-audio');
  } finally {
    await gateway.close();
    await imgGateway.close();
    if (original === undefined) delete process.env.HYPERFRAMES_FFPROBE_PATH; else process.env.HYPERFRAMES_FFPROBE_PATH = original;
    if (originalFfmpeg === undefined) delete process.env.HYPERFRAMES_FFMPEG_PATH; else process.env.HYPERFRAMES_FFMPEG_PATH = originalFfmpeg;
    resetMediaRuntimeCacheForTest();
  }
}, false));

async function setupCompatibleAudio(store: any, baseUrl = 'https://tts-origin.example.test/v1', apiKey = 'sk-initial-key') {
  const sentRequests: Array<{ url: string; auth: string | null; body: any }> = [];
  const gateway = new ModelGateway(store, {
    detect: async () => [],
    fetcher: (async (input: string | URL, init: RequestInit = {}) => {
      const url = String(input);
      const auth = new Headers(init.headers).get('authorization');
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      sentRequests.push({ url, auth, body });
      if (url.endsWith('/models')) {
        return Response.json({ data: [{ id: 'tts-swap', architecture: { output_modalities: ['audio'] } }] });
      }
      return new Response(Buffer.from('ID3mock'), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
    }) as typeof fetch,
  });
  const providerId = await gateway.connections.configure(null, {
    label: 'Swap TTS',
    protocol: 'openai',
    baseUrl,
    apiKey,
    enabled: true,
  });
  await gateway.connections.saveModel(providerId, {
    modelId: 'tts-swap',
    label: 'Swap TTS',
    kind: 'audio',
    defaults: { voice: 'old-voice' },
  });
  return {
    gateway,
    providerId,
    modelId: `${providerId}:tts-swap`,
    sentRequests,
    secretsFile: path.join(gateway.root, 'connection-secrets.json'),
    connectionsFile: path.join(gateway.root, 'connections.json'),
  };
}

test('compatible provider edits during submit reject stale defaults or modality flips and never store key hashes on jobs', () => fixture(async store => {
  const { gateway, providerId, modelId } = await setupCompatibleAudio(store);
  try {
    const queued = await gateway.submit({
      modality: 'audio',
      model: modelId,
      mode: 'text-to-speech',
      prompt: 'Speak cleanly',
      idempotencyKey: 'compatible-clean-submit',
      library: {},
    });
    assert.equal(queued.providerOrigin, 'https://tts-origin.example.test/v1');
    assert.equal(queued.parameters.voice, 'old-voice');
    assert.equal('providerKeyHash' in queued, false, 'GenerationJob must never expose API key fingerprints');
    assert.equal('providerKeyHash' in (await gateway.getJob(queued.id)), false);

    // Mid-submit provider swap between model resolution and admission lock MUST reject.
    const origResolve = gateway.resolveSubmitModel.bind(gateway);
    let mutatedOnce = false;
    gateway.resolveSubmitModel = async (...args) => {
      const resolved = await origResolve(...args);
      if (!mutatedOnce) {
        mutatedOnce = true;
        await gateway.connections.configure(providerId, {
          baseUrl: 'https://second-tts.example.test/v1',
          apiKey: 'sk-second-key',
          enabled: true,
        });
      }
      return resolved;
    };
    await assert.rejects(() => gateway.submit({
      modality: 'audio',
      model: modelId,
      mode: 'text-to-speech',
      prompt: 'Must reject mid-flight provider swap',
      idempotencyKey: 'mid-flight-config-changed',
      library: {},
    }), /Provider or model configuration changed/);

    // Modality flip (audio -> image) with same ID, defaults, and provider revision MUST reject at admission.
    let flippedOnce = false;
    gateway.resolveSubmitModel = async (...args) => {
      const resolved = await origResolve(...args);
      if (!flippedOnce) {
        flippedOnce = true;
        await gateway.connections.saveModel(providerId, {
          modelId: 'tts-swap',
          label: 'Swap TTS',
          kind: 'image',
          defaults: { voice: 'old-voice' },
        });
      }
      return resolved;
    };
    await assert.rejects(() => gateway.submit({
      modality: 'audio',
      model: modelId,
      mode: 'text-to-speech',
      prompt: 'Must reject modality flip during submit',
      idempotencyKey: 'mid-flight-modality-flip',
      library: {},
    }), /Provider or model configuration changed/);
  } finally {
    await gateway.close();
  }
}, false));

test('worker blocks on concurrent settings writes and rejects changed compatible origin without dispatching', () => fixture(async store => {
  const { gateway, providerId, modelId, sentRequests, secretsFile, connectionsFile } = await setupCompatibleAudio(store);
  try {
    const queued = await gateway.submit({
      modality: 'audio',
      model: modelId,
      mode: 'text-to-speech',
      prompt: 'Worker must wait for atomic settings write',
      idempotencyKey: 'worker-atomic-swap',
      library: {},
    });
    let enteredMidWrite!: () => void;
    let failMidWrite!: (error: unknown) => void;
    const midWriteReached = new Promise<void>((resolve, reject) => { enteredMidWrite = resolve; failMidWrite = reject; });
    let releaseMidWrite!: () => void;
    const midWriteGate = new Promise<void>(resolve => { releaseMidWrite = resolve; });
    let concurrentUpdate: Promise<void> | undefined;
    const origStatus = gateway.status.bind(gateway);
    let interceptedStatus = false;
    gateway.status = async (...args) => {
      const result = await origStatus(...args);
      if (!interceptedStatus) {
        interceptedStatus = true;
        concurrentUpdate = store.lock(async () => {
          const cfg = JSON.parse(await readFile(connectionsFile, 'utf8'));
          cfg.providers[providerId] = {
            ...cfg.providers[providerId],
            baseUrl: 'https://rotated-tts.example.test/v1',
            revision: 'rev-rotated',
            keyHash: createHash('sha256').update('sk-rotated-secret').digest('hex'),
          };
          await writeFile(connectionsFile, JSON.stringify(cfg));
          enteredMidWrite();
          await midWriteGate;
          const keys = JSON.parse(await readFile(secretsFile, 'utf8'));
          keys[providerId] = 'sk-rotated-secret';
          await writeFile(secretsFile, JSON.stringify(keys));
        }).catch(err => { failMidWrite(err); throw err; });
        await midWriteReached;
      }
      return result;
    };
    await gateway.tick();
    await midWriteReached;
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal(sentRequests.length, 0);
    releaseMidWrite();
    await concurrentUpdate;
    await Promise.all([...gateway.active.values()].map(task => task.done));
    const failed = await gateway.getJob(queued.id);
    assert.equal(failed.state, 'failed');
    assert.match(failed.error!, /Provider API origin changed|Provider or model configuration changed|Provider is no longer available/);
    assert.equal(sentRequests.length, 0);
  } finally {
    await gateway.close();
  }
}, false));

test('crash-interrupted compatible settings updates fail closed for post-patch and legacy records', () => fixture(async store => {
  const { gateway, providerId, modelId, sentRequests, secretsFile, connectionsFile } = await setupCompatibleAudio(store);
  try {
    // 1) Post-patch record: only connection-secrets.json overwritten while connections.json keeps prior keyHash.
    const queuedForCrash = await gateway.submit({
      modality: 'audio',
      model: modelId,
      mode: 'text-to-speech',
      prompt: 'Crash interrupted secrets update',
      idempotencyKey: 'worker-crash-interrupted',
      library: {},
    });
    const crashKeys = JSON.parse(await readFile(secretsFile, 'utf8'));
    crashKeys[providerId] = 'sk-uncommitted-replacement';
    await writeFile(secretsFile, JSON.stringify(crashKeys));
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(task => task.done));
    const failedCrash = await gateway.getJob(queuedForCrash.id);
    assert.equal(failedCrash.state, 'failed');
    assert.match(failedCrash.error!, /Provider is no longer available|Provider or model configuration changed/);
    assert.equal(sentRequests.length, 0);

    // 2) Legacy record (no saved keyHash): configure() commits connections.json (with new URL/revision/keyHash)
    // BEFORE connection-secrets.json. Exiting between writes MUST fail closed across credential(), sync(), submit(), and tick().
    await gateway.connections.configure(providerId, {
      baseUrl: 'https://legacy-tts.example.test/v1',
      apiKey: 'sk-legacy-key',
      enabled: true,
    });
    const legacyCfg = JSON.parse(await readFile(connectionsFile, 'utf8'));
    delete legacyCfg.providers[providerId].keyHash;
    await writeFile(connectionsFile, JSON.stringify(legacyCfg));
    const legacyQueued = await gateway.submit({
      modality: 'audio',
      model: modelId,
      mode: 'text-to-speech',
      prompt: 'Legacy queued job',
      idempotencyKey: 'worker-legacy-crash-interrupted',
      library: {},
    });
    const tornCfg = JSON.parse(await readFile(connectionsFile, 'utf8'));
    tornCfg.providers[providerId] = {
      ...tornCfg.providers[providerId],
      baseUrl: 'https://next-tts.example.test/v1',
      revision: 'rev-next',
      keyHash: createHash('sha256').update('sk-next-secret').digest('hex'),
    };
    await writeFile(connectionsFile, JSON.stringify(tornCfg));
    assert.equal(await gateway.connections.credential(providerId), '');
    await assert.rejects(() => gateway.connections.sync(providerId), /Configure a compatible provider/);
    await assert.rejects(() => gateway.submit({
      modality: 'audio',
      model: modelId,
      mode: 'text-to-speech',
      prompt: 'Fresh submit must fail closed on torn legacy update',
      idempotencyKey: 'fresh-submit-torn-legacy',
      library: {},
    }), /unavailable|configuration changed/);
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(task => task.done));
    const failedLegacy = await gateway.getJob(legacyQueued.id);
    assert.equal(failedLegacy.state, 'failed');
    assert.match(failedLegacy.error!, /Provider is no longer available|Provider API origin changed|Provider or model configuration changed/);
    assert.equal(sentRequests.length, 0);

    // Re-saving via configure() repairs the torn state cleanly.
    await gateway.connections.configure(providerId, {
      baseUrl: 'https://next-tts.example.test/v1',
      apiKey: 'sk-next-secret',
      enabled: true,
    });
    assert.equal(await gateway.connections.credential(providerId), 'sk-next-secret');
  } finally {
    await gateway.close();
  }
}, false));

test('disabling a compatible provider after status, during runtime probe, or before submitting aborts with zero requests', () => fixture(async store => {
  if (process.platform === 'win32') return;
  const original = process.env.HYPERFRAMES_FFPROBE_PATH;
  const realFfprobe = verificationBinaries().ffprobe;
  const marker = path.join(store.directory, 'probe-started');
  const gate = path.join(store.directory, 'probe-release');
  const pausedProbe = path.join(store.directory, 'paused-ffprobe.sh');
  await writeFile(pausedProbe, `#!/bin/sh
touch ${JSON.stringify(marker)}
while [ ! -f ${JSON.stringify(gate)} ]; do sleep 0.02; done
exec ${JSON.stringify(realFfprobe)} "$@"
`, { mode: 0o755 });
  await chmod(pausedProbe, 0o755);

  const { gateway, providerId, modelId, sentRequests } = await setupCompatibleAudio(store);
  try {
    // 1) Disable immediately after initial status() check.
    const queuedAfterStatus = await gateway.submit({
      modality: 'audio',
      model: modelId,
      mode: 'text-to-speech',
      prompt: 'Disabled right after status check',
      idempotencyKey: 'worker-disabled-after-status',
      library: {},
    });
    const origStatus = gateway.status.bind(gateway);
    let disabledAfterStatus = false;
    gateway.status = async (...args) => {
      const result = await origStatus(...args);
      if (!disabledAfterStatus) {
        disabledAfterStatus = true;
        await gateway.connections.configure(providerId, { enabled: false });
      }
      return result;
    };
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(task => task.done));
    assert.match((await gateway.getJob(queuedAfterStatus.id)).error!, /Provider is no longer available/);
    assert.equal(sentRequests.length, 0);

    // 2) Disable while worker is paused inside requireLibraryMediaRuntime() (ffprobe).
    gateway.status = origStatus;
    await gateway.connections.configure(providerId, { enabled: true });
    const queuedDuringProbe = await gateway.submit({
      modality: 'audio',
      model: modelId,
      mode: 'text-to-speech',
      prompt: 'Disabled while worker waits on ffprobe',
      idempotencyKey: 'worker-disabled-during-probe',
      library: {},
    });
    await rm(marker, { force: true });
    await rm(gate, { force: true });
    resetMediaRuntimeCacheForTest();
    process.env.HYPERFRAMES_FFPROBE_PATH = pausedProbe;
    await gateway.tick();
    await until(() => stat(marker).then(() => true, () => false));
    await gateway.connections.configure(providerId, { enabled: false });
    await writeFile(gate, 'go');
    await Promise.all([...gateway.active.values()].map(task => task.done));
    assert.match((await gateway.getJob(queuedDuringProbe.id)).error!, /Provider is no longer available/);
    assert.equal(sentRequests.length, 0);

    // 3) Disable after run()'s dispatch-boundary lock and before compatibleProvider's progress('submitting').
    if (original === undefined) delete process.env.HYPERFRAMES_FFPROBE_PATH; else process.env.HYPERFRAMES_FFPROBE_PATH = original;
    resetMediaRuntimeCacheForTest();
    await gateway.connections.configure(providerId, { enabled: true });
    const queuedBeforeSubmitting = await gateway.submit({
      modality: 'audio',
      model: modelId,
      mode: 'text-to-speech',
      prompt: 'Disabled right before compatible progress(submitting)',
      idempotencyKey: 'worker-disabled-before-submitting',
      library: {},
    });
    let sawDispatchCheck = false;
    let disabledBeforeSubmitting = false;
    const origMediaModels = gateway.connections.mediaModels.bind(gateway.connections);
    const origLock = store.lock.bind(store);
    gateway.connections.mediaModels = async () => {
      sawDispatchCheck = true;
      return origMediaModels();
    };
    store.lock = (async <T>(fn: () => Promise<T>): Promise<T> => {
      const prev = sawDispatchCheck;
      sawDispatchCheck = false;
      const result = await origLock(fn);
      if (sawDispatchCheck && !disabledBeforeSubmitting) {
        disabledBeforeSubmitting = true;
        gateway.connections.mediaModels = origMediaModels;
        store.lock = origLock;
        await gateway.connections.configure(providerId, { enabled: false });
      }
      sawDispatchCheck ||= prev;
      return result;
    }) as typeof store.lock;
    try {
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(task => task.done));
    } finally {
      gateway.connections.mediaModels = origMediaModels;
      store.lock = origLock;
    }
    assert.equal(disabledBeforeSubmitting, true);
    assert.match((await gateway.getJob(queuedBeforeSubmitting.id)).error!, /Provider is no longer available/);
    assert.equal(sentRequests.length, 0);
  } finally {
    await writeFile(gate, 'go').catch(() => {});
    await gateway.close();
    if (original === undefined) delete process.env.HYPERFRAMES_FFPROBE_PATH; else process.env.HYPERFRAMES_FFPROBE_PATH = original;
    resetMediaRuntimeCacheForTest();
  }
}, false));

test('compatible catalogue sync locks its endpoint and credential snapshot during concurrent rotation', () => fixture(async store => {
  const { gateway, providerId, sentRequests, secretsFile, connectionsFile } = await setupCompatibleAudio(store);
  try {
    let enteredSyncRotation!: () => void;
    let failSyncRotation!: (error: unknown) => void;
    const syncRotationReached = new Promise<void>((resolve, reject) => { enteredSyncRotation = resolve; failSyncRotation = reject; });
    let releaseSyncRotation!: () => void;
    const syncRotationGate = new Promise<void>(resolve => { releaseSyncRotation = resolve; });
    const syncRotation = store.lock(async () => {
      const cfg = JSON.parse(await readFile(connectionsFile, 'utf8'));
      cfg.providers[providerId] = {
        ...cfg.providers[providerId],
        baseUrl: 'https://rotated-sync.example.test/v1',
        revision: 'rev-sync',
        keyHash: createHash('sha256').update('sk-sync-rotated').digest('hex'),
      };
      await writeFile(connectionsFile, JSON.stringify(cfg));
      enteredSyncRotation();
      await syncRotationGate;
      const keys = JSON.parse(await readFile(secretsFile, 'utf8'));
      keys[providerId] = 'sk-sync-rotated';
      await writeFile(secretsFile, JSON.stringify(keys));
    }).catch(err => { failSyncRotation(err); throw err; });
    await syncRotationReached;
    const syncPromise = gateway.connections.sync(providerId);
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(sentRequests.length, 0);
    releaseSyncRotation();
    await Promise.all([syncRotation, syncPromise]);
    assert.equal(sentRequests.length, 1);
    assert.equal(sentRequests[0].url, 'https://rotated-sync.example.test/v1/models');
    assert.equal(sentRequests[0].auth, 'Bearer sk-sync-rotated');
  } finally {
    await gateway.close();
  }
}, false));

test('opendesign key rotation during a 413 reference upload retry aborts before retry POST', () => fixture(async store => {
  clearLearnedOpenDesignUploadLimits();
  let cloudUploadCalls = 0;
  let cloudSubmitCalls = 0;
  let cloudGateway!: ModelGateway;
  cloudGateway = new ModelGateway(store, {
    detect: async () => [],
    fetcher: (async (input: string | URL) => {
      const url = String(input);
      if (/\/api\/v1\/media\/models(?:\?|$)/.test(url)) {
        return Response.json({
          models: [{
            model: 'cloud-edit',
            kind: 'image',
            capabilities: { edits: true, max_input_images: 1 },
          }],
        });
      }
      if (url.endsWith('/api/v1/media/uploads')) {
        cloudUploadCalls++;
        if (cloudUploadCalls === 1) {
          await cloudGateway.configureProvider('opendesign', { apiKey: 'sk-cloud-rotated' });
          return Response.json({ error: 'asset_too_large' }, { status: 413 });
        }
        return Response.json({ error: 'must not send retry POST /uploads after key rotation' }, { status: 500 });
      }
      if (url.includes('/api/v1/media/images')) {
        cloudSubmitCalls++;
      }
      return Response.json({ error: 'must not reach submit' }, { status: 500 });
    }) as typeof fetch,
  });
  try {
    await cloudGateway.configureProvider('opendesign', {
      baseUrl: 'https://cloud-upload-guard.example.test',
      apiKey: 'sk-cloud-before',
      enabled: true,
    });
    await cloudGateway.ensureCloudCatalogFresh(true);
    const bigRefPath = path.join(store.directory, 'cloud-ref-big.png');
    const genBig = await execute(
      verificationBinaries().ffmpeg,
      ['-v', 'error', '-f', 'lavfi', '-i', "nullsrc=s=1300x1300,format=rgb24,geq=r='random(1)*255':g='random(2)*255':b='random(3)*255'", '-frames:v', '1', '-y', bigRefPath],
      store.directory,
      30_000,
    );
    assert.equal(genBig.code, 0, genBig.stderr);
    assert.ok((await stat(bigRefPath)).size > OPEN_DESIGN_LEGACY_UPLOAD_LIMIT_BYTES);
    const refAsset = await new AssetLibrary(store).importFile(bigRefPath, { requestId: 'cloud-ref-upload', name: 'Big Ref' });
    const cloudJob = await cloudGateway.submit({
      modality: 'image',
      model: 'opendesign:cloud-edit',
      prompt: 'Edit with >2 MiB reference',
      idempotencyKey: 'cloud-upload-413-rotate-guard',
      library: { references: [{ assetId: refAsset.id, versionId: refAsset.currentVersionId }] },
    });
    await cloudGateway.tick();
    await Promise.all([...cloudGateway.active.values()].map(task => task.done));
    const failedCloud = await cloudGateway.getJob(cloudJob.id);
    assert.equal(failedCloud.state, 'failed');
    assert.match(failedCloud.error!, /Provider or model configuration changed/);
    assert.equal(cloudUploadCalls, 1);
    assert.equal(cloudSubmitCalls, 0);
  } finally {
    clearLearnedOpenDesignUploadLimits();
    await cloudGateway.close();
  }
}, false));

test('immutable upload versions, content-based receipts, filters and reversible trash survive reopening', () => fixture(async store => {
  const library = new AssetLibrary(store), first = await image(store.directory), duplicate = path.join(store.directory, 'copy.png');
  await writeFile(duplicate, await readFile(first));
  const a = await library.importFile(first, { requestId: 'upload', name: 'Landscape' });
  assert.equal((await library.importFile(duplicate, { requestId: 'upload', name: 'Landscape' })).id, a.id);
  assert.equal((await library.list()).total, 1);
  const old = await library.resolve({ assetId: a.id, versionId: a.currentVersionId });
  const second = await image(store.directory, 'second.png', 'blue');
  await assert.rejects(library.importFile(second, { requestId: 'upload', name: 'Landscape' }), /REQUEST_ID_CONFLICT/);
  const b = await library.importFile(second, { requestId: 'edit', name: 'Landscape', assetId: a.id, parentVersionId: a.currentVersionId });
  assert.equal(b.versions.length, 2); assert.equal(b.versions[1].parentVersionId, a.currentVersionId);
  assert.deepEqual(await readFile(old.filename), await readFile(first));
  assert.equal((await library.list({ modality: 'video' })).total, 0);
  assert.equal((await library.list({ source: 'upload', query: 'land' })).total, 1);
  await library.update(a.id, { trashed: true }); assert.equal((await library.list()).total, 0); assert.equal((await library.list({ trash: true })).total, 1);
  await assert.rejects(library.resolve({ assetId: a.id, versionId: a.currentVersionId }), /UNAVAILABLE/);
  await library.update(a.id, { trashed: false, currentVersionId: a.currentVersionId });
  assert.equal((await new AssetLibrary(store).get(a.id)).versions.length, 2);
  assert.equal((await stat(old.filename)).mode & 0o777, 0o600);
  await assert.rejects(library.get('../outside'), /NOT_FOUND/);
  await symlink(first, path.join(store.directory, 'linked.png'));
  await assert.rejects(library.importFile(path.join(store.directory, 'linked.png'), { requestId: 'link', name: 'link' }));
  await writeFile(path.join(store.directory, 'fake.png'), '<script>bad</script>');
  await assert.rejects(library.importFile(path.join(store.directory, 'fake.png'), { requestId: 'fake', name: 'fake' }), /not readable/);
}, false));

test('an AVIF still is probed as an image, not as the MP4 its container resembles', () => fixture(async store => {
  // 64 x 64 red still, major brand "avif".
  const still = Buffer.from('AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAAD5bWV0YQAAAAAAAAAvaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAFBpY3R1cmVIYW5kbGVyAAAAAA5waXRtAAAAAAABAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAASEAAAAlAAAAKGlpbmYAAAAAAAEAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAAGppcHJwAAAAS2lwY28AAAAUaXNwZQAAAAAAAABAAAAAQAAAABBwaXhpAAAAAAMICAgAAAAMYXYxQ4EADAAAAAATY29scm5jbHgAAgACAAIAAAAAF2lwbWEAAAAAAAAAAQABBAECgwQAAAAtbWRhdAoLAgAABVV//Gr5gEAyFhAA1wIZZMMCAAAIAYtJxybx8/EU+8A=', 'base64');
  const file = path.join(store.directory, 'still.avif');
  await writeFile(file, still);
  assert.deepEqual(await probeLibraryMedia(file), { modality: 'image', mimeType: 'image/avif', extension: 'avif', bytes: still.length, width: 64, height: 64 });
  const asset = await new AssetLibrary(store).importFile(file, { requestId: 'avif', name: 'Still' });
  assert.equal(asset.modality, 'image');
}));

test('a video stored sideways is probed at the size it plays at', () => fixture(async store => {
  const ffmpeg = async (...args: string[]) => { const result = await execute(verificationBinaries().ffmpeg, ['-v', 'error', ...args], store.directory, 20_000); assert.equal(result.code, 0, result.stderr); };
  const flat = path.join(store.directory, 'flat.mp4'), turned = path.join(store.directory, 'turned.mp4'), flipped = path.join(store.directory, 'flipped.mp4');
  await ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=64x48:rate=10:duration=1', '-an', '-y', flat);
  // What a phone held upright records: landscape frames plus a display matrix.
  await ffmpeg('-display_rotation', '90', '-i', flat, '-c', 'copy', '-y', turned);
  await ffmpeg('-display_rotation', '180', '-i', flat, '-c', 'copy', '-y', flipped);
  const size = async (file: string) => { const media = await probeLibraryMedia(file); return [media.width, media.height]; };
  assert.deepEqual(await size(flat), [64, 48]);
  assert.deepEqual(await size(turned), [48, 64]);
  assert.deepEqual(await size(flipped), [64, 48]);
}));

test('workspace generation keeps job identity and pinned references without requiring a project', () => fixture(async store => {
  const original = await image(store.directory), bytes = await readFile(original); let calls = 0;
  const gateway = new ModelGateway(store, { detect: agents, codex: async () => { calls++; return bytes; } });
  const input = { modality: 'image' as const, model: 'codex:image-generation', prompt: 'A lake\nAt sunrise', library: {}, idempotencyKey: 'generate' };
  const job = await gateway.submit(input); assert.equal(job.projectId, undefined);
  assert.equal((await gateway.submit(input)).id, job.id);
  await gateway.tick(); await Promise.all([...gateway.active.values()].map(task => task.done));
  const completed = await gateway.getJob(job.id); assert.equal(completed.state, 'completed', completed.error); assert.equal(calls, 1);
  const reference = completed.libraryAssets![0], asset = await new AssetLibrary(store).get(reference.assetId);
  assert.equal(asset.versions[0].prompt, 'A lake\nAt sunrise'); assert.equal(asset.name, 'A lake At sunrise');
  const edited = await gateway.submit({ ...input, idempotencyKey: 'edit', library: { assetId: asset.id, parentVersionId: reference.versionId, references: [reference] } });
  await new AssetLibrary(store).update(asset.id, { trashed: true });
  await gateway.tick(); await Promise.all([...gateway.active.values()].map(task => task.done));
  assert.equal((await gateway.getJob(edited.id)).state, 'completed');
  assert.ok((await new AssetLibrary(store).get(asset.id)).trashedAt, 'A running job preserves trash state and retains its paid output');
  const versions = (await new AssetLibrary(store).get(asset.id)).versions;
  assert.equal(versions.length, 2); assert.deepEqual(versions[1].references, [reference]);
  assert.equal((await gateway.submit(input)).id, job.id); assert.equal(calls, 2);
  await gateway.close();
}, false));

test('workspace asset catalog filters before pagination, counts all matches, and propagates read errors', () => fixture(async store => {
  const records = path.join(store.directory, 'asset-library', 'records');
  await mkdir(records, { recursive: true });
  const ids = Array.from({ length: 1001 }, (_, index) => `00000000-0000-0000-0000-${String(index).padStart(12, '0')}`);
  await Promise.all(ids.map((id, index) => writeFile(path.join(records, `${id}.json`), JSON.stringify({
    id, name: index === 0 ? 'Oldest kitchen video' : `Poster ${index}`, modality: index === 0 ? 'video' : 'image', versions: [], updatedAt: index,
  }))));

  const fetch = transport(store);
  const endpoint = '/motion-api/super-agent/resources?kind=asset';
  const catalog = await (await fetch(`${endpoint}&limit=1000`)).json();
  assert.equal(catalog.counts.assets, ids.length);
  assert.equal(catalog.items.length, 1000);
  assert.deepEqual(catalog.assetPage, { total: 1001, nextOffset: 1000 });
  const oldPage = await (await fetch(`${endpoint}&offset=1000`)).json();
  assert.deepEqual(oldPage.items.map(item => item.id), [ids[0]]);
  assert.deepEqual(oldPage.assetPage, { total: 1001, nextOffset: null });

  for (const filter of ['modality=video', 'limit=1&query=kitchen', 'modality=video&query=kitchen']) {
    const matching = await (await fetch(`${endpoint}&${filter}`)).json();
    assert.deepEqual(matching.items.map(item => item.id), [ids[0]]);
    assert.deepEqual(matching.assetPage, { total: 1, nextOffset: null });
    assert.equal(matching.counts.assets, ids.length);
  }
  const noMatches = await (await fetch(`${endpoint}&modality=image&query=kitchen`)).json();
  assert.deepEqual(noMatches.items, []);
  assert.deepEqual(noMatches.assetPage, { total: 0, nextOffset: null });
  const unified = await (await fetch('/motion-api/super-agent/resources?query=kitchen')).json();
  assert.ok(unified.items.some(item => item.id === ids[0]));
  await assert.rejects(new AssetLibrary(store).list({ limit: 101 }), /Invalid asset pagination/);

  await writeFile(path.join(records, `${ids[0]}.json`), '{');
  const failed = await fetch(`${endpoint}&modality=video`);
  assert.equal(failed.ok, false);
  assert.equal(typeof (await failed.json()).error, 'string');
}));

test('asset HTTP uploads are replayable and media supports byte ranges; project imports pin independent copies', () => fixture(async store => {
  const source = await image(store.directory), bytes = await readFile(source), fetch = transport(store);
  const upload = (request = 'browser-upload') => fetch('/motion-api/assets/upload?requestId=' + request, { method: 'POST', body: new Blob([bytes]), headers: { 'X-File-Name': encodeURIComponent('My image.png') } });
  const refused = await upload('video-picker&modality=video');
  assert.equal(refused.ok, false);
  assert.match(await refused.text(), /Unsupported media type/);
  assert.equal((await new AssetLibrary(store).list()).total, 0);
  const response = await upload(); assert.equal(response.status, 200, await response.clone().text());
  const { asset } = await response.json(); assert.equal((await (await upload()).json()).asset.id, asset.id);
  const picker = await fetch('/motion-api/super-agent/resources?kind=asset&limit=200');
  assert.equal(picker.status, 200);
  assert.deepEqual((await picker.json()).items.map(item => item.id), [asset.id]);
  const url = `/motion-api/assets/${asset.id}/versions/${asset.currentVersionId}/file`;
  const range = await fetch(url, { headers: { Range: 'bytes=0-7' } }); assert.equal(range.status, 206); assert.deepEqual(Buffer.from(await range.arrayBuffer()), bytes.subarray(0, 8));
  const download = await fetch(url + '?download=1'); assert.match(download.headers.get('content-disposition')!, /attachment/);
  const named = await fetch(assetDownloadUrl(asset.id, asset.currentVersionId, "测试 · 夏日's 封面"), { method: 'HEAD' });
  assert.equal(named.status, 200);
  const utf8Name = named.headers.get('content-disposition')!.split("UTF-8''")[1];
  assert.ok(utf8Name.includes('%27'));
  assert.equal(decodeURIComponent(utf8Name), "测试 · 夏日's 封面.png");
  const invalid = await fetch(url, { headers: { Range: 'bytes=999999-' } }); assert.equal(invalid.status, 416);
  const service = new Phase1Service(store, pluginRoot, { origin: () => 'http://localhost:4173', nativeUrl: () => undefined, openProject: async () => {}, mutation: async task => task(), cancel: async () => {} });
  const project = await service.call('openmotion_create_project', { requestId: 'project', projectType: 'natural_language', title: 'Film', requirements: 'A silent film' });
  await new AssetLibrary(store).update(asset.id, { name: 'User chosen name' });
  const imported = await service.call('openmotion_assets', { action: 'import_to_project', projectId: project.projectId, requestId: 'import', assetId: asset.id, versionId: asset.currentVersionId });
  assert.equal(imported.items[0].name, 'User chosen name');
  assert.equal(imported.status, 'completed', JSON.stringify(imported)); assert.equal(imported.appliedToTimeline, false);
  const copied = path.join(store.projectDirectoryFor(project.projectId), imported.items[0].path);
  await new AssetLibrary(store).update(asset.id, { name: 'Later library name' });
  const reused = await service.call('openmotion_assets', { action: 'import_to_project', projectId: project.projectId, requestId: 'import-again', assetId: asset.id, versionId: asset.currentVersionId });
  assert.equal(reused.status, 'completed');
  assert.equal(reused.items[0].assetId, imported.items[0].assetId);
  assert.equal(reused.items[0].name, 'User chosen name');
  const replay = await service.call('openmotion_assets', { action: 'import_to_project', projectId: project.projectId, requestId: 'import', assetId: asset.id, versionId: asset.currentVersionId });
  assert.equal(replay.items[0].assetId, imported.items[0].assetId);
  assert.equal(replay.items[0].name, 'User chosen name');
  await new AssetLibrary(store).update(asset.id, { trashed: true });
  assert.deepEqual(await readFile(copied), bytes);
}, false));

test('in-app Agent streams, confirms generation, persists threads, rejects duplicate turns and stops without resubmitting', t => fixture(async store => {
  const binaries: any[] = [];
  class FakeRpc {
    notify: (message: any) => void; sent: any[] = []; requests: any[] = [];
    constructor(_bin: string, _cwd: string, notify: (message: any) => void) { this.notify = notify; binaries.push(this); }
    async request(method: string, params: any) { this.requests.push({ method, params }); return method.startsWith('thread/') ? { thread: { id: 'codex-thread' } } : method === 'turn/start' ? { turn: { id: 'turn' } } : {}; }
    send(value: any) { this.sent.push(value); }
    close() {}
  }
  const chats = new AssetConversations(store, { resolve: async () => '/fake/codex', rpc: FakeRpc as unknown as typeof AssetAgentRpc });
  t.after(() => chats.close());
  const chat = await chats.create(), input = { requestId: 'one', text: 'Make a lake image', model: 'fixture-model', reasoning: 'high' };
  assert.equal(chats.pending, 0);
  await chats.start(chat.id, input); await until(() => binaries[0]?.requests.some((r: any) => r.method === 'turn/start'));
  assert.equal(chats.pending, 1);
  const rpc = binaries[0];
  const accountGateway = gatewayFor(store); accountGateway.options.detect = agents;
  const refreshes: boolean[] = [];
  let accountTier = 'go';
  const summary = t.mock.method(accountGateway.account, 'summary', async (refresh = false) => {
    refreshes.push(refresh);
    if (refresh) accountTier = 'plus';
    return { state: 'signed-in', plan: accountTier, balance: '0.00', billingUnavailable: false, consoleUrl: 'https://example.test', user: { email: 'private@example.test' } };
  });
  rpc.notify({ id: 88, method: 'item/tool/call', params: { tool: 'openmotion_asset_models', arguments: {} } });
  await until(() => rpc.sent.some((r: any) => r.id === 88));
  const reply = rpc.sent.find((r: any) => r.id === 88).result;
  assert.equal(reply.success, true);
  assert.deepEqual(refreshes, [false]);
  const account = JSON.parse(reply.contentItems[0].text).providers.find((p: any) => p.id === 'account');
  assert.deepEqual(account, { id: 'account', available: true, reason: 'Signed in; multimodal generation requires OpenDesign Plus or above', mediaEntitlement: 'not-included', plan: 'go', hasBalance: false });
  assert.doesNotMatch(reply.contentItems[0].text, /0\.00|private@example|"balance"/);
  rpc.notify({ id: 87, method: 'item/tool/call', params: { tool: 'openmotion_asset_models', arguments: { refreshAccount: true } } });
  await until(() => rpc.sent.some((r: any) => r.id === 87));
  const refreshedReply = rpc.sent.find((r: any) => r.id === 87).result;
  assert.equal(refreshedReply.success, true);
  assert.deepEqual(refreshes, [false, true]);
  const refreshedAccount = JSON.parse(refreshedReply.contentItems[0].text).providers.find((p: any) => p.id === 'account');
  assert.deepEqual(refreshedAccount, { id: 'account', available: true, reason: 'Included with your account', mediaEntitlement: 'included', plan: 'plus' });
  rpc.notify({ id: 86, method: 'item/tool/call', params: { tool: 'openmotion_asset_models', arguments: { refreshAccount: 'yes' } } });
  await until(() => rpc.sent.some((r: any) => r.id === 86));
  assert.equal(rpc.sent.find((r: any) => r.id === 86).result.success, false);
  summary.mock.restore();
  rpc.notify({ id: 89, method: 'item/tool/call', params: { tool: 'openmotion_asset_models', arguments: {} } });
  await until(() => rpc.sent.some((r: any) => r.id === 89));
  const signedOut = JSON.parse(rpc.sent.find((r: any) => r.id === 89).result.contentItems[0].text).providers.find((p: any) => p.id === 'account');
  assert.deepEqual(Object.keys(signedOut).sort(), ['available', 'id', 'reason']);

  assert.equal(rpc.requests.find((r: any) => r.method === 'turn/start').params.effort, 'high');
  await assert.rejects(chats.start(chat.id, { requestId: 'invalid-effort', text: 'hello', reasoning: 'high' }), /Choose an Agent model/);
  assert.equal(rpc.requests.find((r: any) => r.method === 'thread/start').params.sandbox, 'read-only');
  assert.ok(rpc.requests.find((r: any) => r.method === 'thread/start').params.dynamicTools.some((tool: any) => tool.name === 'openmotion_assets_use'));
  rpc.notify({ method: 'item/agentMessage/delta', params: { itemId: 'message', delta: 'Creating an image.' } });
  assert.equal((await chats.get(chat.id)).messages.at(-1)?.text, 'Creating an image.');
  await assert.rejects(chats.start(chat.id, { ...input, requestId: 'two' }), /already working/);
  assert.equal((await chats.start(chat.id, input)).id, chat.id);
  rpc.notify({ id: 90, method: 'item/tool/call', params: { tool: 'openmotion_assets', callId: 'paid', arguments: { action: 'generate', requestId: 'agent-choice', model: 'codex:image-generation', modality: 'image', prompt: 'A lake' } } });
  await until(async () => (await chats.get(chat.id)).approvals.length === 1);
  assert.equal((await gatewayFor(store).listJobs()).length, 0);
  const approval = (await chats.get(chat.id)).approvals[0]; await chats.answer(chat.id, approval.id, false);
  await until(() => rpc.sent.some((r: any) => r.id === 90));
  assert.equal(rpc.sent.find((r: any) => r.id === 90).result.success, false);
  assert.equal((await gatewayFor(store).listJobs()).length, 0);
  const gateway = gatewayFor(store); gateway.options.detect = agents;
  gateway.options.codex = async () => readFile(await image(store.directory));
  rpc.notify({ id: 91, method: 'item/tool/call', params: { tool: 'openmotion_assets', callId: 'approved', arguments: { action: 'generate', requestId: 'proposed', model: 'codex:image-generation', modality: 'image', prompt: 'A lake' } } });
  await until(async () => (await chats.get(chat.id)).approvals.length === 1);
  await chats.answer(chat.id, (await chats.get(chat.id)).approvals[0].id, true);
  await until(() => rpc.sent.some((r: any) => r.id === 91));
  const toolResult = rpc.sent.find((r: any) => r.id === 91).result;
  assert.equal(toolResult.success, true, JSON.stringify(toolResult));
  const approvedJob = JSON.parse(toolResult.contentItems[0].text).job;
  assert.equal(approvedJob.library.conversationId, chat.id);
  await gateway.tick(); await Promise.all([...gateway.active.values()].map(task => task.done));
  assert.equal((await gateway.getJob(approvedJob.id)).state, 'completed');
  const pinned = (await gateway.getJob(approvedJob.id)).libraryAssets![0];
  rpc.notify({ id: 92, method: 'item/tool/call', params: { tool: 'openmotion_assets_use', arguments: { action: 'read', ...pinned } } });
  await until(() => rpc.sent.some((r: any) => r.id === 92));
  const viewed = rpc.sent.find((r: any) => r.id === 92).result;
  assert.equal(viewed.success, true);
  assert.ok(viewed.contentItems.some((item: any) => item.type === 'inputImage' && item.imageUrl.startsWith('data:image/png;base64,')));
  const tone = path.join(store.directory, 'chat-audio.wav');
  assert.equal((await execute(verificationBinaries().ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=0.2', tone], store.directory)).code, 0);
  const audio = await new AssetLibrary(store).importFile(tone, { requestId: 'chat-audio', name: 'Audio' });
  rpc.notify({ id: 93, method: 'item/tool/call', params: { tool: 'openmotion_assets_use', arguments: { action: 'read', assetId: audio.id, versionId: audio.currentVersionId } } });
  await until(() => rpc.sent.some((r: any) => r.id === 93));
  assert.ok(rpc.sent.find((r: any) => r.id === 93).result.contentItems.some((item: any) => item.type === 'inputAudio' && item.audioUrl.startsWith('data:audio/wav;base64,')));
  assert.doesNotMatch(JSON.stringify((await chats.get(chat.id)).messages), /base64|"data":/);
  rpc.notify({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
  await until(() => !chats.active.size);
  assert.equal(chats.pending, 0);
  await chats.start(chat.id, { requestId: 'follow-up', text: 'Try another idea' });
  await until(() => binaries[1]?.requests.some((r: any) => r.method === 'turn/start'));
  assert.equal(binaries[1].requests.find((r: any) => r.method === 'thread/resume').params.threadId, 'codex-thread');
  assert.equal((await chats.start(chat.id, input)).id, chat.id);
  await assert.rejects(chats.start(chat.id, { ...input, text: 'Different paid work' }), /REQUEST_ID_CONFLICT/);
  await chats.stop(chat.id); assert.equal((await chats.get(chat.id)).state, 'cancelled');
  await chats.start(chat.id, { requestId: 'follow-up', text: 'Try another idea' }); assert.equal(binaries.length, 2);
  await chats.start(chat.id, input);
  const restarted = new AssetConversations(store, { resolve: async () => { throw new Error('Replay must not need Codex'); } });
  const replay = await restarted.start(chat.id, input);
  assert.equal(replay.messages.filter(message => message.role === 'user').length, 2);
  assert.equal(replay.requestReceipts?.length, 2);
  await assert.rejects(restarted.start(chat.id, { ...input, text: 'Different paid work' }), /REQUEST_ID_CONFLICT/);
  assert.equal(binaries.length, 2);
  await chats.close(); await gatewayFor(store).close();
}, false));

test('legacy conversation receipts survive new turns and replay after references are trashed', () => fixture(async store => {
  const library = new AssetLibrary(store), asset = await library.importFile(await image(store.directory), { requestId: 'reference', name: 'Reference' });
  let launches = 0;
  class FakeRpc {
    constructor() { launches++; }
    async request(method: string) { return method.startsWith('thread/') ? { thread: { id: 'legacy-thread' } } : method === 'turn/start' ? { turn: { id: 'turn' } } : {}; }
    send() {}
    close() {}
  }
  const chats = new AssetConversations(store, { resolve: async () => '/fake/codex', rpc: FakeRpc as unknown as typeof AssetAgentRpc });
  try {
    const chat = await chats.create(), input = { requestId: 'legacy', text: 'Use this reference', references: [{ assetId: asset.id, versionId: asset.currentVersionId }] };
    await writeFile(await chats.file(chat.id), JSON.stringify({ ...chat, lastRequestId: input.requestId, lastRequestHash: assetHash(input) }));
    await chats.start(chat.id, { requestId: 'next', text: 'A new turn' });
    await until(() => launches === 1);
    await chats.stop(chat.id);
    await library.update(asset.id, { trashed: true });
    const restarted = new AssetConversations(store, { resolve: async () => null });
    assert.equal((await restarted.start(chat.id, input)).requestReceipts?.length, 2);
    await assert.rejects(restarted.start(chat.id, { ...input, text: 'Changed legacy input' }), /REQUEST_ID_CONFLICT/);
    assert.equal(launches, 1);
  } finally { await chats.close(); }
}, false));

test('audio assets persist probed waveforms, filter by server-side audioKind, search voice names, and derive short titles', () => fixture(async store => {
  const library = new AssetLibrary(store);
  const wav = path.join(store.directory, 'voice-sample.wav');
  assert.equal((await execute(verificationBinaries().ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.4', wav], store.directory)).code, 0);
  const uploaded = await library.importFile(wav, { requestId: 'upload-audio-1', name: 'Uploaded cue' });
  assert.ok(Array.isArray(uploaded.versions[0].waveform) && uploaded.versions[0].waveform!.length === 128);
  assert.equal(uploaded.versions[0].audioKind, 'upload');

  const speechPrepared = await library.prepare(wav);
  const speech = await store.lock(() => library.addLocked(speechPrepared, {
    name: audioAssetTitle('把需求详情页做成一个交付视图。负责人打开需求后，可以直接看出需求拆成了哪些工作、每项进展如何。'),
    expectedModality: 'audio',
    version: { source: 'generated', prompt: '把需求详情页做成一个交付视图。负责人打开需求后，可以直接看出需求拆成了哪些工作、每项进展如何。', model: 'opendesign:elevenlabs-v3', parameters: { voice: '21m00Tcm4TlvDq8ikWAM' }, references: [], requestId: 'gen-speech-1', requestHash: 'h1' },
  }));
  assert.equal(speech.name, '把需求详情页做成一个交付视图。');
  assert.equal(speech.versions[0].audioKind, 'speech');

  const sfxPrepared = await library.prepare(wav);
  await store.lock(() => library.addLocked(sfxPrepared, {
    name: 'Whoosh',
    expectedModality: 'audio',
    version: { source: 'generated', prompt: 'Cinema whoosh', model: 'fal:fal-ai/elevenlabs/sound-effects/v2', parameters: { duration_seconds: 2 }, references: [], requestId: 'gen-sfx-1', requestHash: 'h2' },
  }));

  // Persisted audioKind preserves catalogue mode/label classification even for opaque endpoint IDs.
  const opaqueSpeechPrepared = await library.prepare(wav);
  const opaqueSpeech = await store.lock(() => library.addLocked(opaqueSpeechPrepared, {
    name: 'Opaque narrator',
    expectedModality: 'audio',
    version: {
      source: 'generated',
      prompt: 'Narrator intro',
      model: 'opendesign:acme/narrator-v2',
      audioKind: classifyAudioKind('opendesign:acme/narrator-v2', 'text-to-speech', 'generated', 'acme/narrator-v2 Acme Narrator'),
      parameters: {},
      references: [],
      requestId: 'gen-opaque-speech',
      requestHash: 'h3',
    },
  }));
  assert.equal(opaqueSpeech.versions[0].audioKind, 'speech');

  const opaqueSfxPrepared = await library.prepare(wav);
  const opaqueSfx = await store.lock(() => library.addLocked(opaqueSfxPrepared, {
    name: 'Opaque impact',
    expectedModality: 'audio',
    version: {
      source: 'generated',
      prompt: 'Impact boom',
      model: 'opendesign:acme/impact-v1',
      audioKind: classifyAudioKind('opendesign:acme/impact-v1', 'text-to-audio', 'generated', 'acme/impact-v1 Acme Sound Effects'),
      parameters: {},
      references: [],
      requestId: 'gen-opaque-sfx',
      requestHash: 'h4',
    },
  }));
  assert.equal(opaqueSfx.versions[0].audioKind, 'sfx');

  assert.equal((await library.list({ modality: 'audio', audioKind: 'speech' })).total, 2);
  assert.equal((await library.list({ modality: 'audio', audioKind: 'sfx' })).total, 2);
  assert.equal((await library.list({ modality: 'audio', audioKind: 'upload' })).total, 1);
  assert.equal((await library.list({ modality: 'audio', audioKind: 'music' })).total, 0);
  // Searching by friendly voice name finds assets storing the raw ElevenLabs voice ID.
  assert.equal((await library.list({ modality: 'audio', query: 'Rachel' })).assets.map(a => a.id).includes(speech.id), true);
}, false));

test('audio uploads are pre-gated before streaming when media runtime is unavailable while static images still upload', () => fixture(async store => {
  const origFfmpeg = process.env.HYPERFRAMES_FFMPEG_PATH;
  const origFfprobe = process.env.HYPERFRAMES_FFPROBE_PATH;
  const origPath = process.env.PATH;
  const origSkipCommon = process.env.OPENMOTION_SKIP_COMMON_BIN_DIRS;
  const png1x1 = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  try {
    process.env.HYPERFRAMES_FFMPEG_PATH = '/missing/ffmpeg';
    process.env.HYPERFRAMES_FFPROBE_PATH = '/missing/ffprobe';
    process.env.PATH = '';
    process.env.OPENMOTION_SKIP_COMMON_BIN_DIRS = '1';
    resetNativeRuntimeCachesForTest();
    resetMediaRuntimeCacheForTest();

    const fetch = transport(store);
    const audioRes = await fetch('/motion-api/assets/upload?requestId=pregate-audio-1', {
      method: 'POST',
      headers: { 'X-File-Name': 'voiceover.mp3' },
      body: new Blob([Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00')]),
    });
    assert.equal(audioRes.status, 409);
    const audioBody = await audioRes.json();
    assert.equal(audioBody.code, 'NATIVE_RUNTIME_NOT_READY');
    assert.equal(audioBody.applied, false);
    assert.match(audioBody.error, /same requestId/);

    const imageRes = await fetch('/motion-api/assets/upload?requestId=pregate-image-1', {
      method: 'POST',
      headers: { 'X-File-Name': 'sprite.png' },
      body: new Blob([png1x1]),
    });
    assert.equal(imageRes.status, 200, await imageRes.clone().text());
    assert.equal((await new AssetLibrary(store).list()).total, 1);

    // Post-generation save-path runtime errors guide retry_save rather than claiming no model request was made,
    // and ASSET_MEDIA_RUNTIME_NOT_READY is preserved in closed tool telemetry instead of collapsing to TOOL_FAILED.
    const fakeMp3 = path.join(store.directory, 'retained-output.mp3');
    await writeFile(fakeMp3, Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00'));
    let saveError: unknown;
    await assert.rejects(
      probeLibraryMedia(fakeMp3, { retryScope: 'retry_save' }),
      (err: any) => {
        saveError = err;
        return err?.code === 'ASSET_MEDIA_RUNTIME_NOT_READY'
          && /retry_save/.test(err.message)
          && !/No model request was made/.test(err.message);
      },
    );
    assert.deepEqual(toolFailureFields(saveError), { error_code: 'ASSET_MEDIA_RUNTIME_NOT_READY' });
  } finally {
    if (origFfmpeg === undefined) delete process.env.HYPERFRAMES_FFMPEG_PATH; else process.env.HYPERFRAMES_FFMPEG_PATH = origFfmpeg;
    if (origFfprobe === undefined) delete process.env.HYPERFRAMES_FFPROBE_PATH; else process.env.HYPERFRAMES_FFPROBE_PATH = origFfprobe;
    if (origPath === undefined) delete process.env.PATH; else process.env.PATH = origPath;
    if (origSkipCommon === undefined) delete process.env.OPENMOTION_SKIP_COMMON_BIN_DIRS; else process.env.OPENMOTION_SKIP_COMMON_BIN_DIRS = origSkipCommon;
    resetNativeRuntimeCachesForTest();
    resetMediaRuntimeCacheForTest();
  }
}, false));

test('phase1/call and MCP audio generation preserve retryable=true when FFmpeg is unavailable', () => fixture(async store => {
  const origFfmpeg = process.env.HYPERFRAMES_FFMPEG_PATH;
  const origFfprobe = process.env.HYPERFRAMES_FFPROBE_PATH;
  const origPath = process.env.PATH;
  const origSkipCommon = process.env.OPENMOTION_SKIP_COMMON_BIN_DIRS;
  const { gateway, modelId } = await setupCompatibleAudio(store);
  let origin = '';
  const server = createServer((req, res) => {
    void handler(req, res, store, { studio: { alive: () => true, url: origin } as any, runtimeRoot: pluginRoot });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  origin = `http://127.0.0.1:${address.port}`;
  await writeFile(path.join(store.directory, 'preview.json'), JSON.stringify({ port: address.port, pid: process.pid }));
  try {
    process.env.HYPERFRAMES_FFMPEG_PATH = path.join(store.directory, 'missing-ffmpeg');
    process.env.HYPERFRAMES_FFPROBE_PATH = path.join(store.directory, 'missing-ffprobe');
    process.env.PATH = '';
    process.env.OPENMOTION_SKIP_COMMON_BIN_DIRS = '1';
    resetNativeRuntimeCachesForTest();
    resetMediaRuntimeCacheForTest();

    // 1. Direct HTTP /motion-api/generations returns 409 + retryable=true + applied=false.
    const httpRes = await fetch(`${origin}/motion-api/generations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({
        modality: 'audio',
        model: modelId,
        mode: 'text-to-speech',
        prompt: 'Test audio',
        idempotencyKey: 'audio-http-pregate-1',
        library: {},
      }),
    });
    assert.equal(httpRes.status, 409);
    const httpBody = await httpRes.json() as any;
    assert.equal(httpBody.code, 'ASSET_MEDIA_RUNTIME_NOT_READY');
    assert.equal(httpBody.applied, false);
    assert.equal(httpBody.retryable, true);

    // 2. HTTP /motion-api/phase1/call returns matching 409 + retryable=true + applied=false.
    const phase1Res = await fetch(`${origin}/motion-api/phase1/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: {
          action: 'generate',
          requestId: 'audio-mcp-pregate-1',
          modality: 'audio',
          model: modelId,
          mode: 'text-to-speech',
          prompt: 'Test audio',
        },
      }),
    });
    assert.equal(phase1Res.status, 409);
    const phase1Body = await phase1Res.json() as any;
    assert.equal(phase1Body.code, 'ASSET_MEDIA_RUNTIME_NOT_READY');
    assert.equal(phase1Body.applied, false);
    assert.equal(phase1Body.retryable, true);

    // 3. Stdio MCP rpc() over the real /motion-api/phase1/call HTTP bridge preserves retryable=true.
    const mcpReply = await rpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'openmotion_assets_use',
        arguments: {
          action: 'generate',
          requestId: 'audio-mcp-pregate-2',
          modality: 'audio',
          model: modelId,
          mode: 'text-to-speech',
          prompt: 'Test audio',
        },
      },
    }, store, mcpRegistry('phase1'), undefined, undefined, {
      kernelMode: 'legacy',
    }) as any;
    assert.equal(mcpReply.result.isError, true);
    assert.equal(mcpReply.result.structuredContent.error.code, 'ASSET_MEDIA_RUNTIME_NOT_READY');
    assert.equal(mcpReply.result.structuredContent.error.applied, false);
    assert.equal(mcpReply.result.structuredContent.error.retryable, true);
    assert.equal((await gateway.listJobs()).length, 0, 'Pre-queue rejection must not enqueue a job');
  } finally {
    server.close();
    await gateway.close();
    if (origFfmpeg === undefined) delete process.env.HYPERFRAMES_FFMPEG_PATH; else process.env.HYPERFRAMES_FFMPEG_PATH = origFfmpeg;
    if (origFfprobe === undefined) delete process.env.HYPERFRAMES_FFPROBE_PATH; else process.env.HYPERFRAMES_FFPROBE_PATH = origFfprobe;
    if (origPath === undefined) delete process.env.PATH; else process.env.PATH = origPath;
    if (origSkipCommon === undefined) delete process.env.OPENMOTION_SKIP_COMMON_BIN_DIRS; else process.env.OPENMOTION_SKIP_COMMON_BIN_DIRS = origSkipCommon;
    resetNativeRuntimeCachesForTest();
    resetMediaRuntimeCacheForTest();
  }
}, false));

test('truncated GIF uploads are rejected even when FFmpeg and FFprobe are available', () => fixture(async store => {
  const validGif1x1 = Buffer.from('47494638396101000100800000ffffff00000021f90401000000002c00000000010001000002024401003b', 'hex');
  const multiFramePath = path.join(store.directory, 'valid-2f.gif');
  const gen = await execute(
    verificationBinaries().ffmpeg,
    ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=8x8:d=0.2', '-r', '10', '-y', multiFramePath],
    store.directory,
    20_000,
  );
  assert.equal(gen.code, 0, gen.stderr);
  const validMultiFrame = await readFile(multiFramePath);
  const fetch = transport(store);

  // Truncated variants that FFmpeg's gif decoder silently accepts on its own must all be rejected.
  const truncatedCases: [string, Buffer][] = [
    ['missing-trailer.gif', validGif1x1.subarray(0, validGif1x1.length - 1)],
    ['missing-terminator.gif', validGif1x1.subarray(0, validGif1x1.length - 2)],
    ['mid-lzw.gif', validGif1x1.subarray(0, validGif1x1.length - 3)],
    ['multiframe-no-trailer.gif', validMultiFrame.subarray(0, validMultiFrame.length - 1)],
    ['multiframe-half.gif', validMultiFrame.subarray(0, Math.floor(validMultiFrame.length / 2))],
  ];
  for (const [index, [name, bytes]] of truncatedCases.entries()) {
    const res = await fetch(`/motion-api/assets/upload?requestId=trunc-gif-${index}`, {
      method: 'POST',
      headers: { 'X-File-Name': name },
      body: new Blob([bytes]),
    });
    assert.equal(res.status, 400, `Expected ${name} to be rejected with HTTP 400`);
    const body = await res.json() as any;
    assert.match(String(body.error), /could not be decoded|not readable/i);
  }
  assert.equal((await new AssetLibrary(store).list()).total, 0, 'Rejected truncated GIFs must not create library assets');

  // Complete GIFs (single-frame, multi-frame, and intact GIFs with trailing NUL/metadata after 0x3b)
  // still upload and probe cleanly across both FFmpeg and pure-JS structural fallback paths.
  const paddedNulGif = Buffer.concat([validGif1x1, Buffer.from([0x00])]);
  const paddedCommentGif = Buffer.concat([validGif1x1, Buffer.from('COMMENT')]);
  const validCases: [string, Buffer][] = [
    ['valid-1x1.gif', validGif1x1],
    ['valid-2f.gif', validMultiFrame],
    ['padded-nul.gif', paddedNulGif],
    ['padded-comment.gif', paddedCommentGif],
  ];
  for (const [index, [name, bytes]] of validCases.entries()) {
    const res = await fetch(`/motion-api/assets/upload?requestId=valid-gif-${index}`, {
      method: 'POST',
      headers: { 'X-File-Name': name },
      body: new Blob([bytes]),
    });
    assert.equal(res.status, 200, await res.clone().text());
  }
  assert.equal((await new AssetLibrary(store).list()).total, 4);
  assert.equal((await probeFallbackImageBuffer(paddedNulGif, paddedNulGif.length))?.mimeType, 'image/gif');
  assert.equal((await probeFallbackImageBuffer(paddedCommentGif, paddedCommentGif.length))?.mimeType, 'image/gif');
  assert.equal(await probeFallbackImageBuffer(validGif1x1.subarray(0, validGif1x1.length - 1), validGif1x1.length - 1), undefined);
}, false));

test('local asset HTTP serves /thumbnail with private revalidated ETag and 304 Not Modified', () => fixture(async store => {
  const validGif1x1 = Buffer.from('47494638396101000100800000ffffff00000021f90401000000002c00000000010001000002024401003b', 'hex');
  const fetch = transport(store);
  const uploaded = await fetch('/motion-api/assets/upload?requestId=thumb-etag-1', {
    method: 'POST',
    headers: { 'X-File-Name': 'preview.gif' },
    body: new Blob([validGif1x1]),
  });
  assert.equal(uploaded.status, 200);
  const { asset } = await uploaded.json() as { asset: { id: string; currentVersionId: string } };
  const thumbUrl = `/motion-api/assets/${asset.id}/versions/${asset.currentVersionId}/thumbnail?spec=w640_webp`;
  const fileUrl = `/motion-api/assets/${asset.id}/versions/${asset.currentVersionId}/file`;

  const first = await fetch(thumbUrl);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'private, no-cache');
  const etag = first.headers.get('etag');
  assert.ok(etag && etag.startsWith('"sha256:'));
  assert.deepEqual(Buffer.from(await first.arrayBuffer()), validGif1x1);

  const revalidated = await fetch(thumbUrl, { headers: { 'If-None-Match': etag } });
  assert.equal(revalidated.status, 304);
  assert.equal(revalidated.headers.get('etag'), etag);
  assert.equal(revalidated.headers.get('cache-control'), 'private, no-cache');

  const download = await fetch(`${fileUrl}?download=1`, { headers: { 'If-None-Match': etag } });
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('cache-control'), 'private, no-store');
}, false));

test('full media filename queries with spaces match strictly without fuzzy false positives and honor original upload names', () => fixture(async store => {
  const library = new AssetLibrary(store);
  const sample = await image(store.directory, 'sample.png', 'red');
  const first = await library.importFile(sample, { requestId: 'space-file-1', name: 'Summer Beach Sunset 01.png' });
  await library.importFile(sample, { requestId: 'space-file-2', name: 'Summer Beach Sunset 02.png' });
  await library.importFile(sample, { requestId: 'space-file-3', name: 'Summer Beach Poster 03.png' });

  const exactHit = await library.list({ query: 'Summer Beach Sunset 01.png' });
  assert.equal(exactHit.total, 1);
  assert.deepEqual(exactHit.assets.map(asset => asset.id), [first.id]);

  const absentHit = await library.list({ query: 'Summer Beach Sunset 99.png' });
  assert.equal(absentHit.total, 0);
  assert.deepEqual(absentHit.assets, []);

  // Suffix filenames and space-before-extension queries must not falsely match similar filenames.
  const suffixMiss = await library.list({ query: 'Beach Sunset 01.png' });
  assert.equal(suffixMiss.total, 0);
  assert.deepEqual(suffixMiss.assets, []);

  const spacedDotMiss = await library.list({ query: 'Summer Beach Sunset 01 .png' });
  assert.equal(spacedDotMiss.total, 0);
  assert.deepEqual(spacedDotMiss.assets, []);

  // Even after renaming the asset display title, searching the original uploaded filename still finds it exclusively.
  await library.update(first.id, { name: 'Hero Banner' });
  const renamedHit = await library.list({ query: 'Summer Beach Sunset 01.png' });
  assert.equal(renamedHit.total, 1);
  assert.deepEqual(renamedHit.assets.map(asset => asset.id), [first.id]);

  // Unicode NFD/NFC normalization: macOS NFD filenames match NFC queries (and vice versa), including after rename.
  const nfdName = 'Cafe\u0301 Banner 01.png';
  const nfcName = 'Caf\u00e9 Banner 01.png';
  assert.notEqual(nfdName, nfcName);
  const accentedNfd = await library.importFile(sample, { requestId: 'unicode-file-nfd', name: nfdName });
  const accentedNfc = await library.importFile(sample, { requestId: 'unicode-file-nfc', name: 'R\u00e9sum\u00e9 Cover.png' });

  const nfcQueryHit = await library.list({ query: nfcName });
  assert.equal(nfcQueryHit.total, 1);
  assert.deepEqual(nfcQueryHit.assets.map(asset => asset.id), [accentedNfd.id]);

  const nfdQueryHit = await library.list({ query: 'Re\u0301sume\u0301 Cover.png' });
  assert.equal(nfdQueryHit.total, 1);
  assert.deepEqual(nfdQueryHit.assets.map(asset => asset.id), [accentedNfc.id]);

  await library.update(accentedNfd.id, { name: 'Localized Poster' });
  const renamedNfcQueryHit = await library.list({ query: 'CAF\u00c9 BANNER 01.PNG' });
  assert.equal(renamedNfcQueryHit.total, 1);
  assert.deepEqual(renamedNfcQueryHit.assets.map(asset => asset.id), [accentedNfd.id]);

  const accentedMiss = await library.list({ query: 'Caf\u00e9 Banner 02.png' });
  assert.equal(accentedMiss.total, 0);
  assert.deepEqual(accentedMiss.assets, []);

  // Audio .oga files also take the exact filename path so prefix variants never falsely match.
  const ogaTarget = await library.importFile(sample, { requestId: 'oga-exact-1', name: 'theme.oga' });
  await library.importFile(sample, { requestId: 'oga-exact-2', name: 'intro-theme.oga' });
  const ogaHit = await library.list({ query: 'theme.oga' });
  assert.equal(ogaHit.total, 1);
  assert.deepEqual(ogaHit.assets.map(asset => asset.id), [ogaTarget.id]);
}, false));
