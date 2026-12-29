import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { thumbnailKey } from '../../src/infra/storage.ts';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { generationThumbnails } from '../../src/workers/generation-thumbnails.ts';
import { processMediaGenerateJob, type PlatformModelGateway } from '../../src/workers/media-generate.ts';
import { assets, assetVersions } from '../../src/db/schema/blobs-assets.ts';
import { FakeLibraryFileStore } from './fake-library-store.ts';
import { createFakeDb, InMemoryStorage, WID_A } from './worker-media-fixtures.ts';

const jobId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function generationInput() {
  return {
    modality: 'image', mode: 'text-to-image', modelId: 'mock-image-1', prompt: 'quota test', parameters: {}, assetName: 'Quota Test',
  };
}

function quotaDb(executeResults: unknown[], inserted: unknown[]) {
  let claimToken = '';
  const db = createFakeDb({
    selectQueue: [[{ count: 0 }], [{ state: 'running', get claimToken() { return claimToken; } }]],
    onUpdate: (table, values) => {
      const update = values as Record<string, unknown>;
      if (typeof update.claimToken === 'string') {
        claimToken = update.claimToken;
        return [{ id: jobId, workspaceId: WID_A, projectId: null, state: 'running', claimToken, remoteId: null, inputPayload: generationInput() }];
      }
      return [{ id: jobId }];
    },
    onInsert: (_table, values) => {
      inserted.push({ table: _table, values });
      return [values];
    },
  });
  (db as unknown as { execute: (query: unknown) => Promise<unknown> }).execute = async () => executeResults.shift() ?? { rows: [] };
  return db;
}

function gatewayFor(bytes: Buffer, submit: () => void): PlatformModelGateway {
  return {
    providerId: 'opendesign',
    async listMediaModels() { return []; },
    async uploadReference() { return { remoteAssetId: 'reference' }; },
    async submitTask() { submit(); return { remoteTaskId: 'remote' }; },
    async pollTask() {
      return { remoteTaskId: 'remote', status: 'succeeded' as const, outputs: [{ inlineBytes: bytes, mimeType: 'image/png', sizeBytes: bytes.byteLength }] };
    },
    async downloadOutput() { throw new Error('inline output expected'); },
  };
}

function quotaDeps(db: ReturnType<typeof createFakeDb>, tmpBaseDir: string, gateway: PlatformModelGateway, library = new FakeLibraryFileStore(), storage = new InMemoryStorage()) {
  return {
    db, storage, eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
    logger: { info() {}, warn() {}, error() {} }, workerId: 'quota-worker', tmpBaseDir, gateway,
    probeMedia: async () => ({ modality: 'image', extension: 'jpg', mimeType: 'image/jpeg' }), generateThumbnailBuffer: async () => Buffer.from('new thumbnail'),
    library, libraryQuotaHardBlockEnabled: true, libraryQuotaLimitBytes: 10,
    libraryQuotaReservationTtlSec: 1800, libraryQuotaFailOpen: false,
    libraryQuota: { settings: { generationEstimateBytes: { image: 1, video: 1, audio: 1 } } },
  } as never;
}

test('media-generate claim rejects a full generation hold before submit and releases it', async () => {
  const released = [[], { rows: [{ state: 'active', quota_limit_bytes: 10 }] }, { rows: [] }, { rows: [] }, { rows: [] }];
  const inserted: unknown[] = [];
  const db = quotaDb(released, inserted);
  let submits = 0;
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'om-generation-quota-'));
  try {
    await assert.rejects(
      () => processMediaGenerateJob(quotaDeps(db, tmp, gatewayFor(Buffer.from('x'), () => { submits += 1; })), 'generate_media', { jobId, workspaceId: WID_A }),
      (error: unknown) => (error as { code?: string; status?: number }).code === 'LIBRARY_QUOTA_EXCEEDED' && (error as { status?: number }).status === 413,
    );
    assert.equal(submits, 0);
    assert.equal(inserted.some((entry) => (entry as { table?: unknown }).table === assetVersions), false);
    assert.equal(released.length, 0, 'reservation refresh and release were attempted');
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('media-generate rejects oversized actual output before asset_versions and releases its hold', async () => {
  const responses = [[], [], { rows: [{ state: 'active', quota_limit_bytes: 10 }] }, { rows: [{ id: 'hold' }] }, [], { rows: [{ state: 'active', quota_limit_bytes: 10 }] }, { rows: [] }, { rows: [] }, { rows: [] }];
  const inserted: unknown[] = [];
  const db = quotaDb(responses, inserted);
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'om-generation-quota-'));
  try {
    const library = new FakeLibraryFileStore();
    const storage = new InMemoryStorage();
    const sha = createHash('sha256').update(Buffer.alloc(20)).digest('hex');
    const shared = thumbnailKey(WID_A, sha, 'w320');
    await storage.putObject(shared, 'shared', 'image/jpeg');
    await assert.rejects(
      () => processMediaGenerateJob(quotaDeps(db, tmp, gatewayFor(Buffer.alloc(20), () => {}), library, storage), 'generate_media', { jobId, workspaceId: WID_A }),
      (error: unknown) => (error as { code?: string; status?: number }).code === 'LIBRARY_QUOTA_EXCEEDED' && (error as { status?: number }).status === 413,
    );
    assert.equal(inserted.some((entry) => (entry as { table?: unknown }).table === assetVersions), false);
    assert.equal(inserted.some((entry) => (entry as { table?: unknown }).table === assets), false);
    assert.ok(library.trace.some((entry) => entry.startsWith('put:')));
    assert.equal(library.files.size, 0);
    assert.deepEqual([...storage.objects.keys()], [shared]);
    assert.equal(storage.objects.get(shared)?.bytes.toString(), 'shared');
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

async function runTerminalPoll(status: 'cancelled' | 'failed' | 'running', cooperative = false): Promise<{ executes: number; result: Record<string, unknown> }> {
  let updates = 0;
  let executes = 0;
  const db = createFakeDb({
    selectQueue: [[{ count: 0 }], [{ state: 'cancelling' }]],
    onUpdate: (_table, values) => {
      updates += 1;
      const update = values as Record<string, unknown>;
      if (typeof update.claimToken === 'string') {
        return [{ id: jobId, workspaceId: WID_A, projectId: null, state: 'running', claimToken: update.claimToken, remoteId: 'remote', deadlineAt: new Date(Date.now() + 10_000), inputPayload: generationInput() }];
      }
      if (cooperative && updates === 2) return [];
      return [{ id: jobId }];
    },
  });
  (db as unknown as { execute: (query: unknown) => Promise<unknown> }).execute = async () => { executes += 1; return { rows: [] }; };
  const gateway = gatewayFor(Buffer.from('unused'), () => {});
  gateway.pollTask = async () => ({ remoteTaskId: 'remote', status, error: { code: `REMOTE_${status.toUpperCase()}`, message: status } });
  const baseDeps = quotaDeps(db, os.tmpdir(), gateway) as unknown as Record<string, unknown>;
  const deps = { ...baseDeps, ...(cooperative ? { delayJob: async () => {} } : {}) } as never;
  if (status === 'failed') {
    await assert.rejects(() => processMediaGenerateJob(deps, 'resume_generation', { jobId, workspaceId: WID_A, remoteId: 'remote' }));
  } else {
    const result = await processMediaGenerateJob(deps, 'resume_generation', { jobId, workspaceId: WID_A, remoteId: 'remote' });
    return { executes, result };
  }
  return { executes, result: {} };
}

test('media-generate terminal cancelled and failed polls release generation holds', async () => {
  assert.equal((await runTerminalPoll('cancelled')).executes, 1);
  assert.equal((await runTerminalPoll('failed')).executes, 1);
});

test('media-generate cooperative cancellation releases the generation hold', async () => {
  const result = await runTerminalPoll('running', true);
  assert.equal(result.result.state, 'cancelled');
  assert.equal(result.executes, 1);
});

test('media-generate skips a live claim without releasing its generation hold', async () => {
  let executes = 0;
  const db = createFakeDb({
    selectQueue: [[{ count: 0 }], [{ state: 'running', claimToken: '99999999-9999-4999-8999-999999999999' }]],
    onUpdate: () => [],
  });
  (db as unknown as { execute: (query: unknown) => Promise<unknown> }).execute = async () => { executes += 1; return { rows: [] }; };
  const result = await processMediaGenerateJob({
    db, eventBus: { publish: async () => 1 }, logger: { info() {}, warn() {}, error() {} }, workerId: 'skip-worker',
    gateway: gatewayFor(Buffer.from('unused'), () => {}), libraryQuotaHardBlockEnabled: true,
  } as never, 'generate_media', { jobId, workspaceId: WID_A });
  assert.equal(result.skipped, true);
  assert.equal(executes, 1, 'claim locking SQL ran, but no reservation release SQL was issued');
});

test('observe-only thumbnail rendering failures remain silent', async () => {
  const warnings: string[] = [];
  const thumbnails = generationThumbnails({
    libraryQuotaHardBlockEnabled: false,
    logger: { warn: (message: string) => warnings.push(message) },
  } as never, WID_A);
  await thumbnails.prepare('test.png', 'a'.repeat(64), { modality: 'image', mimeType: 'image/png' } as never,
    async () => { throw new Error('Render failed'); });
  assert.deepEqual(warnings, []);
});
