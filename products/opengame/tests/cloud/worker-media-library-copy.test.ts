import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { UnrecoverableError } from 'bullmq';
import { CloudError } from '../../src/contracts/errors.ts';
import { assets, assetVersions } from '../../src/db/schema/blobs-assets.ts';
import { projectFiles } from '../../src/db/schema/project-files.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { LIBRARY_COPY_JOB_OPTIONS, type QueueService } from '../../src/infra/queues.ts';
import { uploadStagingKey, workspaceBlobKey } from '../../src/infra/storage.ts';
import { libraryStorageLimit } from '../../src/services/shelf-asset-store.ts';
import { handleLibraryCopyJob, handleUploadCommitJob } from '../../src/workers/media-ingest.ts';
import { logMediaWorkerFailure } from '../../src/workers/media-worker-logging.ts';
import { FAKE_LIBRARY_PROJECT, FakeLibraryFileStore } from './fake-library-store.ts';
import { createFakeDb, InMemoryStorage, JID_A, PID_A, UID_A, WID_A } from './worker-media-fixtures.ts';

const SILENT_LOGGER = createLogger({ level: 'error', sink: () => {} });

describe('worker-media: project uploads join the workspace library (OPEND-6773)', () => {
  const clip = Buffer.from('00000018667479706d703432000000006d70343269736f6d', 'hex');
  const clipSha = createHash('sha256').update(clip).digest('hex');
  const probeClip = async () => ({
    modality: 'video' as const,
    mimeType: 'video/mp4',
    extension: 'mp4',
    sizeBytes: clip.byteLength,
    width: 640,
    height: 360,
    durationSec: 2,
  });
  const otherCopy = { assetId: '77777777-7777-4777-8777-777777777777', versionId: '88888888-8888-4888-8888-888888888888' };

  it('queues a library copy of a committed project upload without touching the library itself', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-project-library-'));
    try {
      const storage = new InMemoryStorage();
      const stagingKey = uploadStagingKey(WID_A, UID_A);
      await storage.putObject(stagingKey, clip, 'video/mp4');
      const library = new FakeLibraryFileStore();
      const queued: Array<{ name: string; payload: Record<string, unknown> }> = [];
      const inserted: unknown[] = [];
      const result = (await handleUploadCommitJob(
        {
          db: createFakeDb({
            selectQueue: [
              [
                {
                  id: UID_A,
                  workspaceId: WID_A,
                  userId: UID_A,
                  purpose: 'project_asset',
                  targetProjectId: PID_A,
                  targetAssetId: null,
                  targetPath: 'assets/clip.mp4',
                  filename: 'clip.mp4',
                  expectedMimeType: 'video/mp4',
                  expectedModality: 'video',
                  expectedSha256: clipSha,
                  maxBytes: 1_000_000,
                  s3StagingKey: stagingKey,
                  licenseS3StagingKey: null,
                  licenseFilename: null,
                  licenseMaxBytes: null,
                  state: 'uploaded',
                  requestId: 'req-project-library',
                  resultPayload: null,
                  error: null,
                  expiresAt: new Date(Date.now() + 60_000),
                },
              ],
              [{ id: PID_A, trashed: false, currentVersionNumber: 1, currentHistorySeq: 1 }],
              [],
              [{ maxVer: 1 }],
              [{ maxSeq: 1 }],
              [{ id: '66666666-6666-4666-8666-666666666666' }],
            ],
            onInsert: (table, values) => {
              inserted.push(table);
              return [values];
            },
          }),
          storage,
          library,
          queues: {
            enqueueMediaIngest: (async (name: string, payload: Record<string, unknown>) => {
              queued.push({ name, payload });
              return undefined;
            }) as unknown as QueueService['enqueueMediaIngest'],
          },
          eventBus: { publish: async () => 1 },
          logger: SILENT_LOGGER,
          workerId: 'media-project-library-1',
          tmpBaseDir: tmpRoot,
          probeMedia: probeClip,
          applyBlobDeltas: async () => {},
        },
        {
          jobId: JID_A,
          workspaceId: WID_A,
          uploadId: UID_A,
          purpose: 'project_asset',
          targetProjectId: PID_A,
          targetPath: 'assets/clip.mp4',
          name: 'Clip',
        },
      )) as Record<string, unknown>;

      assert.equal(result.projectPath, 'assets/clip.mp4');
      assert.ok(inserted.includes(projectFiles), 'the project file is committed');
      assert.equal(inserted.includes(assets) || inserted.includes(assetVersions), false);
      assert.deepEqual(library.trace, [], 'the upload never waits on Shelf');
      assert.deepEqual(
        queued.find((job) => job.name === 'library_copy')?.payload,
        { workspaceId: WID_A, ownerUserId: UID_A, sha256: clipSha, sourceId: UID_A, name: 'Clip' },
      );
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  const copy = async (options: {
    selectQueue: unknown[][];
    library?: FakeLibraryFileStore;
    onInsert?: (table: unknown, values: unknown) => unknown[];
    probeMedia?: () => Promise<Awaited<ReturnType<typeof probeClip>>>;
    trace?: string[];
  }) => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-test-library-copy-'));
    try {
      const storage = new InMemoryStorage();
      await storage.putObject(workspaceBlobKey(WID_A, clipSha), clip, 'video/mp4');
      return await handleLibraryCopyJob(
        {
          db: createFakeDb({ selectQueue: options.selectQueue, onInsert: options.onInsert, trace: options.trace }),
          storage,
          library: options.library ?? new FakeLibraryFileStore(),
          eventBus: { publish: async () => 1 },
          logger: SILENT_LOGGER,
          workerId: 'media-library-copy-1',
          tmpBaseDir: tmpRoot,
          probeMedia: options.probeMedia ?? probeClip,
          applyBlobDeltas: async () => {},
        },
        { workspaceId: WID_A, sha256: clipSha, sourceId: JID_A, name: 'Clip' },
      );
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  };

  it('copies the project bytes into Shelf and records them as a library upload version under a lock', async () => {
    const library = new FakeLibraryFileStore();
    const trace: string[] = [];
    const inserted: Array<{ table: unknown; values: Record<string, unknown> }> = [];
    const result = await copy({
      library,
      trace,
      selectQueue: [[], []],
      onInsert: (table, values) => {
        inserted.push({ table, values: values as Record<string, unknown> });
        return [values];
      },
    });

    assert.ok(result.status === 'copied');
    assert.deepEqual(library.bytesAt(`${result.assetId}/${result.versionId}/media.mp4`), clip);
    const asset = inserted.find((entry) => entry.table === assets)?.values;
    const version = inserted.find((entry) => entry.table === assetVersions)?.values;
    assert.equal(asset?.id, result.assetId);
    assert.equal(asset?.name, 'Clip');
    assert.equal(asset?.modality, 'video');
    assert.equal(version?.id, result.versionId);
    assert.equal(version?.source, 'upload');
    assert.equal(version?.sha256, clipSha);
    assert.equal(version?.shelfProjectId, FAKE_LIBRARY_PROJECT);
    assert.ok(trace.indexOf('db:execute') < trace.indexOf('db:insert'), 'the advisory lock is taken before inserting');
  });

  it('reuses the current library version of the same content instead of adding a second asset', async () => {
    const library = new FakeLibraryFileStore();
    const result = await copy({ library, selectQueue: [[otherCopy]] });

    assert.deepEqual(result, { status: 'reused', ...otherCopy });
    assert.deepEqual(library.trace, []);
  });

  it('removes its Shelf file when a concurrent upload of the same content recorded a copy first', async () => {
    const library = new FakeLibraryFileStore();
    const result = await copy({ library, selectQueue: [[], [otherCopy]] });

    assert.deepEqual(result, { status: 'reused', ...otherCopy });
    assert.equal(library.trace.filter((entry) => entry.startsWith('put:')).length, 1);
    assert.equal(library.files.size, 0, 'the unrecorded copy is removed');
  });

  it('fails for a retry and keeps its Shelf file for that retry when the library transaction fails', async () => {
    const library = new FakeLibraryFileStore();
    await assert.rejects(
      copy({
        library,
        selectQueue: [[], []],
        onInsert: () => {
          throw new Error('database unavailable');
        },
      }),
      /database unavailable/,
    );
    assert.equal(library.files.size, 1, 'the retry writes the same version and records it');
    assert.equal(library.trace.some((entry) => entry.startsWith('remove:')), false);
  });

  it('stops library limits and releases the hold, preserving operational errors for retry', async () => {
    for (const failure of [
      libraryStorageLimit(),
      new CloudError('LIBRARY_QUOTA_EXCEEDED', 'Full'),
      new CloudError('LIBRARY_STORAGE_LIMIT', 'Retry later', { retryable: true }),
      new CloudError('LIBRARY_STORAGE_LIMIT', 'Unavailable', { status: 503 }),
      new CloudError('STORAGE_ERROR', 'Shelf unavailable'),
    ]) {
      const library = new FakeLibraryFileStore();
      library.failNextPut = failure;
      const trace: string[] = [];
      const error: unknown = await copy({ library, trace, selectQueue: [[]] }).catch((err: unknown) => err);
      const rejected = failure.status === 413 && !failure.retryable;
      const levels: string[] = [];
      const logger = createLogger({ sink: level => levels.push(level) });
      logMediaWorkerFailure(logger, 'media-ingest', { name: 'library_copy' }, error);
      assert.deepEqual(levels, [rejected ? 'warn' : 'error']);
      if (rejected) {
        assert.ok(error instanceof UnrecoverableError);
        assert.equal(error.cause, failure);
        assert.ok(trace.includes('db:execute'));
      } else {
        assert.equal(error, failure);
      }
    }
  });

  it('gives library copies about an hour of retries', () => {
    const { attempts, backoff } = LIBRARY_COPY_JOB_OPTIONS;
    const totalWaitMs = Array.from({ length: attempts - 1 }, (_, retry) => backoff.delay * 2 ** retry).reduce((a, b) => a + b, 0);
    assert.equal(backoff.type, 'exponential');
    assert.ok(totalWaitMs >= 60 * 60 * 1000, `retries span ${totalWaitMs} ms`);
  });

  it('fails for a retry, without recording anything, when Shelf rejects the write', async () => {
    const library = new FakeLibraryFileStore();
    library.failNextPut = new Error('shelf unavailable');
    const inserted: unknown[] = [];
    await assert.rejects(
      copy({ library, selectQueue: [[], []], onInsert: (table, values) => (inserted.push(table), [values]) }),
      /shelf unavailable/,
    );
    assert.deepEqual(inserted, []);
  });

  it('propagates probe failures so library copies can retry', async () => {
    const failure = new Error('decoder unavailable');
    await assert.rejects(copy({ selectQueue: [[]], probeMedia: async () => { throw failure; } }),
      (error: unknown) => error === failure);
  });

  it('skips files that are not image, video or audio', async () => {
    const library = new FakeLibraryFileStore();
    const result = await copy({
      library,
      selectQueue: [[]],
      probeMedia: async () => {
        throw new CloudError('INVALID_ARGUMENT', 'not media');
      },
    });

    assert.deepEqual(result, { status: 'skipped', reason: 'not_media' });
    assert.deepEqual(library.trace, []);
  });
});
