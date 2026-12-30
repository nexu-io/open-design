import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { UnrecoverableError } from 'bullmq';
import { Hono } from 'hono';
import { phaseOneCallPath } from '../../gateway/account-paths.ts';
import { CloudError, isCloudError } from '../../src/contracts/errors.ts';
import { PAT_SCOPES, type AuthContext } from '../../src/contracts/auth.ts';
import { registerUnreferencedWorkspaceBlobs, type BlobRefDelta } from '../../src/db/cas.ts';
import { assets, assetVersions, uploadTickets, workspaceBlobs } from '../../src/db/schema/blobs-assets.ts';
import { workspaces } from '../../src/db/schema/auth.ts';
import { jobs } from '../../src/db/schema/jobs.ts';
import { createPhase1CallHandler } from '../../src/entrypoints/api.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { uploadStagingKey, workspaceBlobKey } from '../../src/infra/storage.ts';
import { McpToolDispatcher } from '../../src/mcp/tool-dispatcher.ts';
import { createAssetRoutes } from '../../src/routes/assets.ts';
import { AssetLibraryService } from '../../src/services/asset-library-service.ts';
import {
  isShelfFileBytesLimit,
  libraryStorageLimit,
  moveVersionToShelf,
  SHELF_MAX_FILE_BYTES,
} from '../../src/services/shelf-asset-store.ts';
import { classifyMediaGenerationFailure } from '../../src/workers/media-generate-failure.ts';
import { processMediaGenerateJob, type PlatformModelGateway } from '../../src/workers/media-generate.ts';
import {
  handleLibraryCopyJob,
  handleLibraryMoveJob,
  handleUploadCommitJob,
  type MediaIngestDeps,
} from '../../src/workers/media-ingest.ts';
import { buildMediaWorkerFailureLogFields } from '../../src/workers/media-worker-logging.ts';
import { FAKE_LIBRARY_PROJECT, FakeLibraryFileStore } from './fake-library-store.ts';
import { createFakeDb, InMemoryStorage, JID_A, UID_A, WID_A } from './worker-media-fixtures.ts';

const SILENT_LOGGER = createLogger({ sink: () => {} });
const USER_ID = '55555555-5555-4555-8555-555555555555';
const ASSET_ID = '66666666-6666-4666-8666-666666666666';
const VERSION_ID = '77777777-7777-4777-8777-777777777777';

function videoInputPayload() {
  return {
    modality: 'video',
    mode: 'text-to-video',
    modelId: 'happywan',
    prompt: '45s 1080p cinematic shot',
    parameters: {},
    assetName: 'Long Video',
  };
}

function makeVideoProbed(bytes: Buffer) {
  return {
    modality: 'video' as const,
    mimeType: 'video/mp4',
    extension: 'mp4',
    width: 1920,
    height: 1080,
    durationSec: 45,
    fps: 24,
    codec: 'h264',
    hasVideo: true,
    hasAudio: true,
    sizeBytes: bytes.byteLength,
  };
}

function makeGenerateDb(options: {
  initialState?: 'queued' | 'running' | 'failed';
  initialRemoteId?: string | null;
}) {
  let claimToken = '';
  const inserted: Array<{ table: unknown; values: Record<string, unknown> }> = [];
  const updated: Array<{ table: unknown; values: Record<string, unknown> }> = [];
  const db = {
    select() {
      let targetTable: unknown;
      const resolveRows = () => {
        if (targetTable === workspaces) return [{ workspaceType: 'personal', ownerUserId: USER_ID }];
        if (targetTable === assets || targetTable === assetVersions) return [];
        return [{ state: 'running', claimToken }];
      };
      const basePromise = Promise.resolve().then(() => (targetTable === jobs ? [{ count: 0 }] : resolveRows()));
      const chain = Object.assign(basePromise, {
        from(table: unknown) { targetTable = table; return chain; },
        innerJoin() { return chain; },
        leftJoin() { return chain; },
        where() { return chain; },
        orderBy() { return chain; },
        for() { return chain; },
        limit() { return Promise.resolve(resolveRows()); },
      });
      return chain;
    },
    execute: async () => [],
    insert(table: unknown) {
      return {
        values(values: unknown) {
          inserted.push({ table, values: values as Record<string, unknown> });
          const promise = Promise.resolve([values]);
          const chain = Object.assign(promise, {
            onConflictDoUpdate: () => chain,
            onConflictDoNothing: () => chain,
            returning: () => promise,
          });
          return chain;
        },
      };
    },
    update(table: unknown) {
      return {
        set(values: unknown) {
          const record = values as Record<string, unknown>;
          updated.push({ table, values: record });
          const promise = Promise.resolve().then(() => {
            if (table === jobs && typeof record.claimToken === 'string') {
              claimToken = record.claimToken;
              return [{
                id: JID_A,
                workspaceId: WID_A,
                projectId: null,
                state: 'running',
                claimToken,
                remoteId: options.initialRemoteId ?? null,
                savePending: options.initialState === 'failed',
                inputPayload: videoInputPayload(),
                deadlineAt: new Date(Date.now() + 60_000),
              }];
            }
            return [{ id: JID_A }];
          });
          const chain = Object.assign(promise, {
            where: () => chain,
            returning: () => promise,
          });
          return chain;
        },
      };
    },
    delete() {
      const promise = Promise.resolve([]);
      const chain = Object.assign(promise, { where: () => chain, returning: () => promise });
      return chain;
    },
    transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(db),
  };
  return { db: db as never, inserted, updated };
}

function makeVideoGateway(outputs: Buffer[], counters?: { submits: number }): PlatformModelGateway {
  return {
    providerId: 'opendesign',
    async listMediaModels() { return []; },
    async uploadReference() { return { remoteAssetId: 'ref-1' }; },
    async submitTask() {
      if (counters) counters.submits += 1;
      return { remoteTaskId: 'remote-vid-1' };
    },
    async pollTask() {
      return {
        remoteTaskId: 'remote-vid-1',
        status: 'succeeded' as const,
        outputs: outputs.map((bytes) => ({ inlineBytes: bytes, mimeType: 'video/mp4', sizeBytes: bytes.byteLength })),
      };
    },
    async downloadOutput() { throw new Error('inline output expected'); },
  };
}

describe('OPEND-9284: S3 CAS fallback for library files exceeding Shelf per-file cap', () => {
  it('falls back to workspace S3 CAS in media_generate on Shelf file_bytes 413 and retries BLOB_GC_IN_PROGRESS', async () => {
    const payloadBytes = Buffer.from('fake-110mb-video-bytes');
    const sha256 = createHash('sha256').update(payloadBytes).digest('hex');
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'om-gen-s3fb-'));
    const logs: Array<Record<string, unknown>> = [];
    const logger = createLogger({ sink: (_, line) => logs.push(JSON.parse(line)) });

    try {
      const { db, inserted, updated } = makeGenerateDb({});
      const storage = new InMemoryStorage();
      const library = new FakeLibraryFileStore();
      library.failNextPut = libraryStorageLimit(new Error('blob exceeds max file size'), 'file_bytes');
      const appliedDeltas: BlobRefDelta[][] = [];
      let gcAttempts = 0;

      const result = await processMediaGenerateJob(
        {
          db,
          storage,
          eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
          logger,
          workerId: 'media-gen-test',
          tmpBaseDir: tmpDir,
          gateway: makeVideoGateway([payloadBytes]),
          library,
          probeMedia: async () => makeVideoProbed(payloadBytes),
          generateThumbnailBuffer: async () => null,
          applyBlobDeltas: async (_tx: unknown, _wsId: string, deltas: readonly BlobRefDelta[]) => {
            gcAttempts += 1;
            if (gcAttempts === 1) {
              throw new CloudError('BLOB_GC_IN_PROGRESS', 'GC active', { status: 409 });
            }
            appliedDeltas.push([...deltas]);
            return [];
          },
        } as never,
        'generate_media',
        { jobId: JID_A, workspaceId: WID_A },
      );

      assert.equal(result.state, 'completed');
      const key = workspaceBlobKey(WID_A, sha256);
      assert.ok(storage.objects.has(key), 'output blob was written to workspace S3 CAS');
      assert.equal(
        storage.trace.filter((entry) => entry === `putBlobIfAbsent:${key}`).length,
        2,
        're-uploads blob before retrying PG commit after BLOB_GC_IN_PROGRESS',
      );
      assert.equal(appliedDeltas.length, 1);
      assert.equal(appliedDeltas[0]?.[0]?.sha256, sha256);
      assert.equal(appliedDeltas[0]?.[0]?.delta, 1);
      assert.equal(appliedDeltas[0]?.[0]?.s3Key, key);

      const versionRow = inserted.find((entry) => entry.table === assetVersions)?.values;
      assert.ok(versionRow, 'asset_versions row was inserted');
      assert.equal(versionRow.shelfProjectId, undefined);
      assert.equal(versionRow.sha256, sha256);
      assert.equal(library.files.size, 0, 'nothing committed into Shelf');
      assert.equal(updated.at(-1)?.values.state, 'completed');
      assert.equal(updated.at(-1)?.values.savePending, false);
      assert.ok(
        logs.some((entry) => entry.msg === 'media_generate_library_s3_fallback' && entry.reason === 'shelf_file_bytes_limit'),
        'structured fallback log emitted',
      );
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('recovers a save_pending job via retry_save_generation using S3 CAS fallback without re-submitting', async () => {
    const payloadBytes = Buffer.from('retry-save-video-bytes');
    const sha256 = createHash('sha256').update(payloadBytes).digest('hex');
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'om-gen-retry-s3fb-'));
    try {
      const { db, inserted } = makeGenerateDb({ initialState: 'failed', initialRemoteId: 'remote-vid-1' });
      const storage = new InMemoryStorage();
      const library = new FakeLibraryFileStore();
      library.failNextPut = libraryStorageLimit(undefined, 'file_bytes');
      const counters = { submits: 0 };
      let deltaCalls = 0;

      const result = await processMediaGenerateJob(
        {
          db,
          storage,
          eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'media-gen-retry',
          tmpBaseDir: tmpDir,
          gateway: makeVideoGateway([payloadBytes], counters),
          library,
          probeMedia: async () => makeVideoProbed(payloadBytes),
          generateThumbnailBuffer: async () => null,
          applyBlobDeltas: async () => { deltaCalls += 1; return []; },
        } as never,
        'retry_save_generation',
        { jobId: JID_A, workspaceId: WID_A },
      );

      assert.equal(result.state, 'completed');
      assert.equal(counters.submits, 0, 'retry_save_generation must never re-submit upstream');
      assert.equal(deltaCalls, 1);
      assert.ok(storage.objects.has(workspaceBlobKey(WID_A, sha256)));
      const versionRow = inserted.find((entry) => entry.table === assetVersions)?.values;
      assert.equal(versionRow?.shelfProjectId, undefined);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('keeps failing permanently on non-file_bytes LIBRARY_STORAGE_LIMIT (OPEND-6960)', async () => {
    const payloadBytes = Buffer.from('small-video-bytes');
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'om-gen-nolimit-fb-'));
    try {
      const { db, inserted } = makeGenerateDb({});
      const storage = new InMemoryStorage();
      const library = new FakeLibraryFileStore();
      const limit = libraryStorageLimit(new Error('project quota'), 'project_bytes');
      library.failNextPut = limit;
      let scheduled = 0;

      await assert.rejects(
        () => processMediaGenerateJob(
          {
            db,
            storage,
            eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
            logger: SILENT_LOGGER,
            workerId: 'media-gen-limit',
            scheduleSavePendingRetry: async () => { scheduled += 1; },
            tmpBaseDir: tmpDir,
            gateway: makeVideoGateway([payloadBytes]),
            library,
            probeMedia: async () => makeVideoProbed(payloadBytes),
            generateThumbnailBuffer: async () => null,
          } as never,
          'generate_media',
          { jobId: JID_A, workspaceId: WID_A },
        ),
        (error: unknown) => error instanceof UnrecoverableError && error.cause === limit,
      );
      assert.equal(scheduled, 0);
      assert.equal(storage.objects.size, 0, 'must not bypass project_bytes quota into S3');
      assert.equal(inserted.some((entry) => entry.table === assetVersions), false);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('cleans up only Shelf locations and registers uncommitted S3 fallback blobs at ref_count=0 on rollback', async () => {
    const out0 = Buffer.from('small-output-0');
    const out1 = Buffer.from('large-output-1');
    const out1Sha = createHash('sha256').update(out1).digest('hex');
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'om-gen-mixed-'));
    try {
      const { db, inserted } = makeGenerateDb({});
      const storage = new InMemoryStorage();
      const library = new FakeLibraryFileStore();
      let putCount = 0;
      const origPut = library.put.bind(library);
      library.put = async (input) => {
        putCount += 1;
        if (putCount === 2) throw libraryStorageLimit(undefined, 'file_bytes');
        return origPut(input);
      };

      await assert.rejects(() =>
        processMediaGenerateJob(
          {
            db,
            storage,
            eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
            logger: SILENT_LOGGER,
            workerId: 'media-gen-mixed',
            tmpBaseDir: tmpDir,
            gateway: makeVideoGateway([out0, out1]),
            library,
            probeMedia: async () => makeVideoProbed(out0),
            generateThumbnailBuffer: async () => null,
            applyBlobDeltas: async () => {
              throw new CloudError('STORAGE_ERROR', 'Simulated commit failure', { status: 503 });
            },
          } as never,
          'generate_media',
          { jobId: JID_A, workspaceId: WID_A },
        ),
      );

      assert.equal(library.files.size, 0, 'uncommitted Shelf file from output 0 was cleaned up');
      assert.equal(
        library.trace.filter((entry) => entry.startsWith(`remove:${FAKE_LIBRARY_PROJECT}:`)).length,
        1,
        'cleanup only attempts Shelf removal for output 0 and safely skips null output 1',
      );
      const blobInserts = inserted
        .filter((entry) => entry.table === workspaceBlobs)
        .flatMap((entry) => (Array.isArray(entry.values) ? entry.values : [entry.values])) as Array<Record<string, unknown>>;
      assert.equal(blobInserts.length, 1, 'uncommitted S3 fallback blob registered for CAS GC');
      assert.equal(blobInserts[0]?.sha256, out1Sha);
      assert.equal(blobInserts[0]?.refCount, 0);
      assert.equal(blobInserts[0]?.gcState, 'active');
      assert.ok(blobInserts[0]?.zeroRefSince instanceof Date);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('falls back to workspace S3 CAS in upload_commit on Shelf file_bytes 413 while preserving non-file_bytes failure', async () => {
    const videoBytes = Buffer.from('large-uploaded-video-bytes');
    const sha256 = createHash('sha256').update(videoBytes).digest('hex');

    const runUploadCommit = async (shelfError: Error) => {
      const storage = new InMemoryStorage();
      await storage.putObject(uploadStagingKey(WID_A, UID_A), videoBytes, 'video/mp4');
      const library = new FakeLibraryFileStore();
      library.failNextPut = shelfError;
      const inserted: Array<{ table: unknown; values: Record<string, unknown> }> = [];
      const tickets: Array<Record<string, unknown>> = [];
      const appliedDeltas: BlobRefDelta[][] = [];
      const db = createFakeDb({
        selectQueue: [
          [{ id: UID_A, maxBytes: 500 * 1024 * 1024 }],
          [{ workspaceType: 'personal', ownerUserId: USER_ID }],
        ],
        onInsert(table, values) {
          inserted.push({ table, values: values as Record<string, unknown> });
          return [values];
        },
        onUpdate(table, values) {
          if (table === uploadTickets) tickets.push(values as Record<string, unknown>);
          return [{ id: JID_A }];
        },
      });
      const deps: MediaIngestDeps = {
        db,
        storage,
        library,
        logger: SILENT_LOGGER,
        workerId: 'ingest-s3fb',
        eventBus: { publish: async () => 1 },
        probeMedia: async () => makeVideoProbed(videoBytes),
        applyBlobDeltas: async (_tx, _wsId, deltas) => {
          appliedDeltas.push([...deltas]);
        },
      };
      const result = await handleUploadCommitJob(deps, {
        workspaceId: WID_A,
        jobId: JID_A,
        uploadId: UID_A,
        purpose: 'library_asset',
        name: 'big-clip.mp4',
      });
      return { result, storage, inserted, tickets, appliedDeltas };
    };

    const ok = await runUploadCommit(libraryStorageLimit(undefined, 'file_bytes'));
    assert.equal(ok.result.sha256, sha256);
    assert.ok(ok.storage.objects.has(workspaceBlobKey(WID_A, sha256)));
    assert.equal(ok.appliedDeltas.length, 1);
    assert.equal(ok.appliedDeltas[0]?.[0]?.delta, 1);
    const versionRow = ok.inserted.find((entry) => entry.table === assetVersions)?.values;
    assert.ok(versionRow);
    assert.equal(versionRow.shelfProjectId, undefined);
    assert.equal(ok.tickets.at(-1)?.state, 'committed');

    await assert.rejects(
      () => runUploadCommit(libraryStorageLimit()),
      (error: unknown) => error instanceof UnrecoverableError && isCloudError(error.cause) && error.cause.code === 'LIBRARY_STORAGE_LIMIT',
    );
  });

  it('falls back to workspace S3 CAS in handleLibraryCopyJob on Shelf file_bytes 413 without double-counting reused copies', async () => {
    const videoBytes = Buffer.from('project-uploaded-120mb-video');
    const sha256 = createHash('sha256').update(videoBytes).digest('hex');
    const key = workspaceBlobKey(WID_A, sha256);

    const runCopy = async (concurrentExisting: Array<{ assetId: string; versionId: string }>) => {
      const storage = new InMemoryStorage();
      await storage.putObject(key, videoBytes, 'video/mp4');
      const library = new FakeLibraryFileStore();
      library.failNextPut = libraryStorageLimit(undefined, 'file_bytes');
      const inserted: Array<{ table: unknown; values: Record<string, unknown> }> = [];
      const appliedDeltas: BlobRefDelta[][] = [];
      const db = createFakeDb({
        selectQueue: [
          [],
          concurrentExisting,
          ...(concurrentExisting.length === 0 ? [[{ workspaceType: 'personal', ownerUserId: USER_ID }]] : []),
        ],
        onInsert(table, values) {
          inserted.push({ table, values: values as Record<string, unknown> });
          return [values];
        },
      });
      const result = await handleLibraryCopyJob(
        {
          db,
          storage,
          library,
          logger: SILENT_LOGGER,
          workerId: 'copy-s3fb',
          eventBus: { publish: async () => 1 },
          probeMedia: async () => makeVideoProbed(videoBytes),
          applyBlobDeltas: async (_tx, _wsId, deltas) => { appliedDeltas.push([...deltas]); },
        },
        { workspaceId: WID_A, sourceId: 'src-1', sha256, name: 'project-clip.mp4', ownerUserId: USER_ID },
      );
      return { result, inserted, appliedDeltas, library };
    };

    const copied = await runCopy([]);
    assert.equal(copied.result.status, 'copied');
    assert.equal(copied.appliedDeltas.length, 1);
    assert.equal(copied.appliedDeltas[0]?.[0]?.sha256, sha256);
    assert.equal(copied.appliedDeltas[0]?.[0]?.delta, 1);
    assert.equal(copied.inserted.find((entry) => entry.table === assetVersions)?.values.shelfProjectId, undefined);
    assert.equal(copied.library.files.size, 0);

    const reused = await runCopy([{ assetId: ASSET_ID, versionId: VERSION_ID }]);
    assert.deepEqual(reused.result, { status: 'reused', assetId: ASSET_ID, versionId: VERSION_ID });
    assert.equal(reused.appliedDeltas.length, 0, 'concurrent deduplicated copy must not add an extra CAS refcount');
    assert.equal(reused.library.trace.filter((entry) => entry.startsWith('remove:')).length, 0);
  });

  it('skips library_move and rejects moveVersionToShelf without buffering >100 MiB files', async () => {
    const bytes = Buffer.from('tiny-standin');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const oversizedRow = {
      id: VERSION_ID,
      workspaceId: WID_A,
      assetId: ASSET_ID,
      filename: 'media.mp4',
      mimeType: 'video/mp4',
      sizeBytes: SHELF_MAX_FILE_BYTES + 1,
      sha256,
      shelfProjectId: null,
      shelfPath: null,
      shelfRevision: null,
      shelfEtag: null,
    };

    let s3Reads = 0;
    const storage = new InMemoryStorage();
    storage.getObjectBuffer = async () => { s3Reads += 1; return bytes; };
    const library = new FakeLibraryFileStore();

    // 1. Direct moveVersionToShelf refuses oversized rows before pulling them into RAM.
    await assert.rejects(
      () => moveVersionToShelf({ db: createFakeDb({}), storage, library }, oversizedRow),
      (error: unknown) => isShelfFileBytesLimit(error),
    );
    assert.equal(s3Reads, 0);

    // 2. handleLibraryMoveJob skips >100 MiB versions cleanly.
    const moveSkippedBySize = await handleLibraryMoveJob(
      { db: createFakeDb({ selectQueue: [[oversizedRow]] }), storage, library, eventBus: { publish: async () => 1 }, logger: SILENT_LOGGER, workerId: 'move-test' },
      { workspaceId: WID_A, versionId: VERSION_ID },
    );
    assert.deepEqual(moveSkippedBySize, { status: 'skipped' });
    assert.equal(s3Reads, 0);

    // 3. handleLibraryMoveJob also skips if Shelf dynamically rejects with file_bytes.
    const dynamicRow = { ...oversizedRow, sizeBytes: bytes.byteLength };
    library.failNextPut = libraryStorageLimit(undefined, 'file_bytes');
    const moveSkippedByShelf = await handleLibraryMoveJob(
      { db: createFakeDb({ selectQueue: [[dynamicRow]] }), storage, library, eventBus: { publish: async () => 1 }, logger: SILENT_LOGGER, workerId: 'move-test' },
      { workspaceId: WID_A, versionId: VERSION_ID },
    );
    assert.deepEqual(moveSkippedByShelf, { status: 'skipped' });
  });

  it('does not enqueue library_move when AssetLibraryService streams an S3-backed version over SHELF_MAX_FILE_BYTES', async () => {
    const bytes = Buffer.from('streamed-video');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const storage = new InMemoryStorage();
    await storage.putObject(workspaceBlobKey(WID_A, sha256), bytes, 'video/mp4');
    const enqueued: Array<{ name: string; payload: unknown }> = [];
    const queues = {
      enqueueMediaIngest: async (name: string, payload: unknown) => {
        enqueued.push({ name, payload });
        return {} as never;
      },
    } as never;

    const makeRow = (sizeBytes: number) => ({
      workspaceType: 'personal',
      assetWorkspaceId: WID_A,
      assetOwnerUserId: USER_ID,
      assetVisibility: 'workspace',
      assetTrashed: false,
      versionId: VERSION_ID,
      assetId: ASSET_ID,
      filename: 'media.mp4',
      mimeType: 'video/mp4',
      sizeBytes,
      sha256,
      shelfProjectId: null,
      shelfPath: null,
      shelfRevision: null,
      shelfEtag: null,
      blobMetadata: null,
    });

    const serviceLarge = new AssetLibraryService({
      db: createFakeDb({ selectQueue: [[makeRow(SHELF_MAX_FILE_BYTES + 1024)]] }),
      storage,
      library: new FakeLibraryFileStore(),
      queues,
    });
    const authCtx = {
      workspaceId: WID_A,
      userId: USER_ID,
      workspaceType: 'personal' as const,
      role: 'owner' as const,
    } as never;
    const largeOpened = await serviceLarge.openAssetVersionFile(
      authCtx,
      { assetId: ASSET_ID, versionId: VERSION_ID },
    );
    const largeChunks: Uint8Array[] = [];
    for await (const chunk of largeOpened.body) largeChunks.push(chunk);
    assert.ok(Buffer.concat(largeChunks).equals(bytes));
    assert.equal(enqueued.length, 0, 'oversized S3-backed library files stay in S3 without enqueueing library_move');

    const serviceSmall = new AssetLibraryService({
      db: createFakeDb({ selectQueue: [[makeRow(bytes.byteLength)]] }),
      storage,
      library: new FakeLibraryFileStore(),
      queues,
    });
    await serviceSmall.openAssetVersionFile(
      authCtx,
      { assetId: ASSET_ID, versionId: VERSION_ID },
    );
    assert.equal(enqueued.length, 1);
    assert.equal(enqueued[0]?.name, 'library_move');
  });

  it('attributes library limits to user entitlement and logs the Shelf quota reason', () => {
    const expected = { failureStage: 'save', failureCode: 'entitlement_required', failureCategory: 'user' };
    for (const code of ['LIBRARY_QUOTA_EXCEEDED', 'LIBRARY_STORAGE_LIMIT', 'library_storage_limit']) {
      assert.deepEqual(classifyMediaGenerationFailure(code, 'saving', true), expected);
      assert.deepEqual(classifyMediaGenerationFailure('MEDIA_GENERATE_FAILED', undefined, true, { upstreamCode: code }), expected);
    }

    const err = libraryStorageLimit(new Error('blob too large'), 'file_bytes');
    const fields = buildMediaWorkerFailureLogFields(
      'media-generate',
      { id: 'bull-1', name: 'generate_media', data: { jobId: JID_A, requestId: 'req-1' } },
      err,
    );
    assert.equal(fields.errorCode, 'LIBRARY_STORAGE_LIMIT');
    assert.equal(fields.quotaReason, 'file_bytes');
  });

  it('registers uncommitted upload_commit S3 fallback blobs at ref_count=0 for CAS GC', async () => {
    const videoBytes = Buffer.from('failed-commit-upload-video');
    const sha256 = createHash('sha256').update(videoBytes).digest('hex');
    const storage = new InMemoryStorage();
    await storage.putObject(uploadStagingKey(WID_A, UID_A), videoBytes, 'video/mp4');
    const library = new FakeLibraryFileStore();
    library.failNextPut = libraryStorageLimit(undefined, 'file_bytes');
    const registered: Array<{ workspaceId: string; sha256: string }> = [];
    const db = createFakeDb({
      selectQueue: [[{ id: UID_A, maxBytes: 500 * 1024 * 1024 }]],
    });

    await assert.rejects(() =>
      handleUploadCommitJob(
        {
          db,
          storage,
          library,
          logger: SILENT_LOGGER,
          workerId: 'ingest-gc-reg',
          eventBus: { publish: async () => 1 },
          probeMedia: async () => makeVideoProbed(videoBytes),
          applyBlobDeltas: async () => {
            throw new CloudError('STORAGE_ERROR', 'Simulated DB failure', { status: 503 });
          },
          registerUnreferencedBlobs: async (_db, wsId, blobs) => {
            for (const b of blobs) registered.push({ workspaceId: wsId, sha256: b.sha256 });
          },
        },
        { workspaceId: WID_A, jobId: JID_A, uploadId: UID_A, purpose: 'library_asset', name: 'big.mp4' },
      ),
    );
    assert.deepEqual(registered, [{ workspaceId: WID_A, sha256 }]);

    // Direct registerUnreferencedWorkspaceBlobs deduplicates and inserts zero-ref active rows.
    const insertedBatches: unknown[] = [];
    const gcDb = createFakeDb({
      onInsert(_table, values) {
        insertedBatches.push(values);
        return [values];
      },
    });
    await registerUnreferencedWorkspaceBlobs(gcDb, WID_A, [
      { sha256, sizeBytes: videoBytes.byteLength, mimeType: 'video/mp4', s3Key: workspaceBlobKey(WID_A, sha256) },
      { sha256, sizeBytes: videoBytes.byteLength, mimeType: 'video/mp4', s3Key: workspaceBlobKey(WID_A, sha256) },
    ]);
    assert.equal((insertedBatches[0] as unknown[]).length, 1);
  });

  it('OPEND-9853: hard-deletes two trashed >100 MiB S3 CAS fallback video copies via DELETE /assets/:id?permanent=true while phase1/call keeps rejecting MCP action=delete', async () => {
    const assetA = '88888888-8888-4888-8888-888888888881';
    const assetB = '88888888-8888-4888-8888-888888888882';
    const versionA = '99999999-9999-4999-8999-999999999991';
    const versionB = '99999999-9999-4999-8999-999999999992';
    const sharedSha = createHash('sha256').update('qa_9284_over100mb.mp4').digest('hex');
    const auth: AuthContext = {
      workspaceId: WID_A,
      userId: USER_ID,
      role: 'owner',
      workspaceType: 'personal',
      scopes: [...PAT_SCOPES],
      authMode: 'dev',
      authMethod: 'session_cookie',
      entry: 'web',
    };

    // 1. Confirm MCP /phase1/call keeps rejecting openmotion_assets_use action=delete with HTTP 400.
    const config = parseConfig({
      APP_PRODUCT: 'openmotion',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379',
      AUTH_MODE: 'dev',
      MODEL_GATEWAY_MODE: 'mock',
    });
    const dispatcher = new McpToolDispatcher(config, {});
    const phase1App = new Hono();
    phase1App.post(
      phaseOneCallPath,
      createPhase1CallHandler({
        getAuth: () => auth,
        resolveActiveProjectId: async () => '',
        dispatch: (name, args, ctx) => dispatcher.dispatch(name, args, ctx),
      }) as never,
    );
    const phase1Res = await phase1App.request(phaseOneCallPath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'openmotion_assets_use',
        arguments: { action: 'delete', assetId: assetA },
        channel: 'gui',
      }),
    });
    assert.equal(phase1Res.status, 400);

    // 2. Confirm REST DELETE /:assetId?permanent=true deletes both >100 MiB S3-backed copies cleanly.
    let blobRefCount = 2;
    let blobZeroRefStamped = false;
    const ops: Array<{ op: string; table: unknown }> = [];
    const library = new FakeLibraryFileStore();
    let shelfRemoveCalls = 0;
    const origRemove = library.remove.bind(library);
    library.remove = async (...args) => {
      shelfRemoveCalls += 1;
      return origRemove(...args);
    };

    const selectQueue: unknown[][] = [
      [{ id: assetA, workspaceId: WID_A, ownerUserId: USER_ID, visibility: 'private' }],
      [{
        id: versionA,
        sha256: sharedSha,
        sizeBytes: SHELF_MAX_FILE_BYTES + 4 * 1024 * 1024,
        shelfProjectId: null,
        shelfPath: null,
        shelfRevision: null,
        shelfEtag: null,
      }],
      [{ id: assetB, workspaceId: WID_A, ownerUserId: USER_ID, visibility: 'private' }],
      [{
        id: versionB,
        sha256: sharedSha,
        sizeBytes: SHELF_MAX_FILE_BYTES + 4 * 1024 * 1024,
        shelfProjectId: null,
        shelfPath: null,
        shelfRevision: null,
        shelfEtag: null,
      }],
    ];
    const db = createFakeDb({
      selectQueue,
      onUpdate(table) {
        ops.push({ op: 'update', table });
        if (table === workspaceBlobs) {
          if (blobRefCount < 1) return [];
          blobRefCount -= 1;
          if (blobRefCount === 0) blobZeroRefStamped = true;
          return [{ sha256: sharedSha }];
        }
        return [];
      },
    });
    const baseDelete = db.delete.bind(db);
    (db as unknown as { delete: (table: unknown) => unknown }).delete = (table: unknown) => {
      ops.push({ op: 'delete', table });
      return baseDelete(table as never);
    };

    const assetService = new AssetLibraryService({
      db,
      storage: new InMemoryStorage(),
      library,
      queues: { enqueueMediaIngest: async () => ({}) as never },
    });
    const routes = createAssetRoutes({ assetService, getAuth: () => auth });

    const resA = await routes.request(`/${assetA}?permanent=true`, { method: 'DELETE' });
    assert.equal(resA.status, 200);
    assert.deepEqual(await resA.json(), { assetId: assetA, deleted: true, decrementedBlobs: 1 });
    assert.equal(blobRefCount, 1);
    assert.equal(blobZeroRefStamped, false);

    const resB = await routes.request(`/${assetB}?permanent=true`, { method: 'DELETE' });
    assert.equal(resB.status, 200);
    assert.deepEqual(await resB.json(), { assetId: assetB, deleted: true, decrementedBlobs: 1 });
    assert.equal(blobRefCount, 0);
    assert.equal(blobZeroRefStamped, true);
    assert.equal(shelfRemoveCalls, 0, 'S3 CAS fallback assets have no Shelf file to remove');
    assert.deepEqual(
      ops.map((entry) => [entry.op, entry.table === assets ? 'assets' : entry.table === workspaceBlobs ? 'workspaceBlobs' : 'other']),
      [
        ['delete', 'assets'],
        ['update', 'workspaceBlobs'],
        ['delete', 'assets'],
        ['update', 'workspaceBlobs'],
      ],
    );
  });
});
