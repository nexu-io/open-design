/**
 * Tests for workspace Shelf library sharding, CAS rollover concurrency safety,
 * remove() ownership validation, streaming putFile in media-generate, and retry_save_generation recovery (OPEND-7848).
 */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { workspaces } from '../../src/db/schema/auth.ts';
import { assets, assetVersions } from '../../src/db/schema/blobs-assets.ts';
import { jobs } from '../../src/db/schema/jobs.ts';
import type { Database } from '../../src/db/client.ts';
import { isCloudError } from '../../src/contracts/errors.ts';
import { createLogger } from '../../src/infra/logger.ts';
import type { ObjectStreamResult, StoragePort } from '../../src/contracts/storage.ts';
import type { PlatformModelGateway } from '../../src/services/model-gateway.ts';
import {
  ShelfLibraryFileStore,
  type LibraryFilePutFileInput,
  type LibraryFileStore,
} from '../../src/services/shelf-asset-store.ts';
import {
  commitWithShardRollover,
  libraryShardRequestId,
  libraryShardScopePath,
  rolloverLibraryProject,
  workspaceOwnsLibraryProject,
} from '../../src/services/shelf-library-shards.ts';
import { processMediaGenerateJob } from '../../src/workers/media-generate.ts';

const SILENT_LOGGER = createLogger({ level: 'error' });

class FakeShelfError extends Error {
  readonly code: string;
  readonly status: number;
  readonly quota?: { reason?: string };

  constructor(code: string, message: string, options: { status: number; quota?: { reason?: string } }) {
    super(message);
    this.code = code;
    this.status = options.status;
    this.quota = options.quota;
  }
}

interface WorkspaceState {
  id: string;
  libraryShelfProjectId: string | null;
  libraryShelfShardProjectIds: string[];
}

function createWorkspaceShardDb(initial: WorkspaceState, options: { simulateCasConflict?: () => void } = {}) {
  const state: WorkspaceState = {
    id: initial.id,
    libraryShelfProjectId: initial.libraryShelfProjectId,
    libraryShelfShardProjectIds: [...initial.libraryShelfShardProjectIds],
  };
  let conflictInjected = false;

  const db = {
    select() {
      const rows = [
        {
          projectId: state.libraryShelfProjectId,
          libraryShelfProjectId: state.libraryShelfProjectId,
          shardProjectIds: [...state.libraryShelfShardProjectIds],
          libraryShelfShardProjectIds: [...state.libraryShelfShardProjectIds],
        },
      ];
      const chain = Object.assign(Promise.resolve(rows), {
        from: (): unknown => chain,
        where: (): unknown => chain,
        limit: async () => rows,
      });
      return chain;
    },
    update(table: unknown) {
      return {
        set(patch: Record<string, unknown>) {
          return {
            where(_predicate?: unknown) {
              const promise = (async () => {
                if (table !== workspaces) return [];
                if (options.simulateCasConflict && !conflictInjected) {
                  conflictInjected = true;
                  options.simulateCasConflict();
                  return [];
                }
                if (typeof patch.libraryShelfProjectId === 'string') {
                  state.libraryShelfProjectId = patch.libraryShelfProjectId;
                }
                if (Array.isArray(patch.libraryShelfShardProjectIds)) {
                  state.libraryShelfShardProjectIds = [...(patch.libraryShelfShardProjectIds as string[])];
                }
                return [{ projectId: state.libraryShelfProjectId }];
              })();
              return Object.assign(promise, { returning: () => promise });
            },
          };
        },
      };
    },
  };

  return { db: db as unknown as Database, state };
}

class NoopStorage implements StoragePort {
  readonly objects = new Map<string, Buffer>();
  async getObjectStream(): Promise<ObjectStreamResult> { throw new Error('unused'); }
  async getObjectBuffer(): Promise<Buffer> { throw new Error('unused'); }
  async putObject(key: string, body: Buffer | Uint8Array): Promise<void> { this.objects.set(key, Buffer.from(body)); }
  async putBlobIfAbsent(): Promise<{ uploaded: boolean }> { return { uploaded: true }; }
  async copyObject(): Promise<void> {}
  async headObject(): Promise<null> { return null; }
  async deleteObject(): Promise<void> {}
  async deletePrefix(): Promise<number> { return 0; }
  async presignPut(): Promise<string> { return 'https://s3.test/put'; }
  async presignGet(): Promise<string> { return 'https://s3.test/get'; }
  async ensureBucketAndCors(): Promise<void> {}
}

describe('Shelf workspace library sharding & streaming putFile (OPEND-7848)', () => {
  const WS = 'ws-shard-7848';

  it('creates initial shard 0 and rolls over on project_bytes and project_files quotas', async () => {
    for (const quotaReason of ['project_bytes', 'project_files'] as const) {
      const { db, state } = createWorkspaceShardDb({
        id: WS,
        libraryShelfProjectId: null,
        libraryShelfShardProjectIds: [],
      });
      const createdProjects: Array<{ requestId: string; title: string; scopePath?: string }> = [];
      const uploadedBlobs = new Set<string>();
      const commits: Array<{ projectId: string; requestId: string }> = [];
      let failShard0 = true;

      const fakeShelf = {
        async createProject(input: { requestId: string; title: string; scopePath?: string }) {
          createdProjects.push(input);
          const idx = createdProjects.length - 1;
          return { projectId: `p-shard-${idx}` };
        },
        async headBlob(input: { sha256: string }) {
          return uploadedBlobs.has(input.sha256);
        },
        async uploadBlob(input: { sha256: string }) {
          uploadedBlobs.add(input.sha256);
        },
        async commit(input: { projectId: string; requestId: string }) {
          commits.push({ projectId: input.projectId, requestId: input.requestId });
          if (input.projectId === 'p-shard-0' && failShard0) {
            failShard0 = false;
            throw new FakeShelfError('too_large', `Exceeded ${quotaReason}`, {
              status: 413,
              quota: { reason: quotaReason },
            });
          }
          return { revision: `rev-${input.projectId}`, files: [{ path: 'a/v/media.png', size: 12, etag: 'etag-1' }] };
        },
      };

      const store = new ShelfLibraryFileStore({
        db,
        client: () => fakeShelf as never,
        isShelfError: err => err instanceof FakeShelfError,
      });

      const dir = await mkdtemp(path.join(os.tmpdir(), 'om-shard-test-'));
      try {
        const filePath = path.join(dir, 'sample.png');
        await writeFile(filePath, 'hello-shelf');
        const sha256 = createHash('sha256').update('hello-shelf').digest('hex');

        const loc = await store.putFile({
          workspaceId: WS,
          assetId: 'asset-1',
          versionId: 'ver-1',
          filename: 'media.png',
          filePath,
          sha256,
          sizeBytes: 11,
          contentType: 'image/png',
        });

        assert.equal(loc.projectId, 'p-shard-1');
        assert.equal(state.libraryShelfProjectId, 'p-shard-1');
        assert.deepEqual(state.libraryShelfShardProjectIds, ['p-shard-0', 'p-shard-1']);
        assert.deepEqual(
          createdProjects.map(p => ({ requestId: p.requestId, scopePath: p.scopePath })),
          [
            { requestId: libraryShardRequestId(WS, 0), scopePath: libraryShardScopePath(WS, 0) },
            { requestId: libraryShardRequestId(WS, 1), scopePath: libraryShardScopePath(WS, 1) },
          ],
        );
        assert.deepEqual(
          commits.map(c => c.projectId),
          ['p-shard-0', 'p-shard-1'],
        );
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  it('prevents orphan duplicate shards under concurrent rollover races via DB re-check & CAS', async () => {
    // Case A: Peer finished rolling over before rolloverLibraryProject loads state -> 0 createProject calls.
    const dbPeerDone = createWorkspaceShardDb({
      id: WS,
      libraryShelfProjectId: 'p-shard-peer',
      libraryShelfShardProjectIds: ['p-shard-0', 'p-shard-peer'],
    });
    let peerDoneCreates = 0;
    const resPeerDone = await rolloverLibraryProject({
      db: dbPeerDone.db,
      shelf: {
        createProject: async () => {
          peerDoneCreates += 1;
          return { projectId: 'p-unused' };
        },
      } as never,
      workspaceId: WS,
      failedProjectId: 'p-shard-0',
    });
    assert.equal(peerDoneCreates, 0);
    assert.deepEqual(resPeerDone, { projectId: 'p-shard-peer', rolledOverByPeer: true });

    // Case B: Peer won PG CAS while our createProject was in flight -> adopt peer winner cleanly.
    const dbRace = createWorkspaceShardDb(
      {
        id: WS,
        libraryShelfProjectId: 'p-shard-0',
        libraryShelfShardProjectIds: ['p-shard-0'],
      },
      {
        simulateCasConflict: () => {
          dbRace.state.libraryShelfProjectId = 'p-shard-winner';
          dbRace.state.libraryShelfShardProjectIds = ['p-shard-0', 'p-shard-winner'];
        },
      },
    );
    const resRace = await rolloverLibraryProject({
      db: dbRace.db,
      shelf: {
        createProject: async () => ({ projectId: 'p-shard-loser' }),
      } as never,
      workspaceId: WS,
      failedProjectId: 'p-shard-0',
    });
    assert.deepEqual(resRace, { projectId: 'p-shard-winner', rolledOverByPeer: true });
    assert.equal(dbRace.state.libraryShelfProjectId, 'p-shard-winner');
    assert.deepEqual(dbRace.state.libraryShelfShardProjectIds, ['p-shard-0', 'p-shard-winner']);
  });

  it('never rolls over on file_bytes or un-attributed too_large errors, and bounds empty new-shard failures', async () => {
    for (const reason of ['file_bytes', undefined]) {
      const { db, state } = createWorkspaceShardDb({
        id: WS,
        libraryShelfProjectId: 'p-shard-0',
        libraryShelfShardProjectIds: ['p-shard-0'],
      });
      let createCalls = 0;
      const store = new ShelfLibraryFileStore({
        db,
        client: () => ({
          createProject: async () => {
            createCalls += 1;
            return { projectId: 'p-shard-should-not-create' };
          },
          commit: async () => {
            throw new FakeShelfError('too_large', 'File too large', {
              status: 413,
              ...(reason ? { quota: { reason } } : {}),
            });
          },
        } as never),
        isShelfError: err => err instanceof FakeShelfError,
      });

      await assert.rejects(
        store.put({
          workspaceId: WS,
          assetId: 'a-big',
          versionId: 'v-big',
          filename: 'huge.bin',
          body: Buffer.from('abc'),
          contentType: 'application/octet-stream',
        }),
        (err: unknown) => isCloudError(err) && err.code === 'LIBRARY_STORAGE_LIMIT' && err.status === 413,
      );
      assert.equal(createCalls, 0);
      assert.equal(state.libraryShelfProjectId, 'p-shard-0');
    }

    // New shard ALSO failing project_bytes does not infinite-loop; throws LIBRARY_STORAGE_LIMIT after single rollover.
    const { db } = createWorkspaceShardDb({
      id: WS,
      libraryShelfProjectId: 'p-shard-0',
      libraryShelfShardProjectIds: ['p-shard-0'],
    });
    let commitAttempts = 0;
    await assert.rejects(
      commitWithShardRollover({
        db,
        shelf: { createProject: async () => ({ projectId: 'p-shard-1' }) } as never,
        workspaceId: WS,
        cache: new Map(),
        getActiveProjectId: async () => 'p-shard-0',
        getShelfErrorInfo: err => ({
          code: (err as FakeShelfError).code,
          quotaReason: (err as FakeShelfError).quota?.reason,
        }),
        toCloudFailure: () => new Error('LIBRARY_STORAGE_LIMIT'),
        commitFn: async () => {
          commitAttempts += 1;
          throw new FakeShelfError('too_large', 'Quota full', {
            status: 413,
            quota: { reason: 'project_bytes' },
          });
        },
      }),
      /LIBRARY_STORAGE_LIMIT/,
    );
    assert.equal(commitAttempts, 2);
  });

  it('maps active-project resolution failures without attempting rollover', async () => {
    const { db } = createWorkspaceShardDb({ id: WS, libraryShelfProjectId: 'p-shard-0', libraryShelfShardProjectIds: ['p-shard-0'] });
    let cloudMappings = 0;
    await assert.rejects(commitWithShardRollover({
      db,
      shelf: { createProject: async () => ({ projectId: 'unexpected' }) } as never,
      workspaceId: WS,
      cache: new Map(),
      getActiveProjectId: async () => { throw new Error('database unavailable'); },
      getShelfErrorInfo: () => ({ code: 'unavailable' }),
      toCloudFailure: error => { cloudMappings += 1; return new Error('cloud: ' + (error as Error).message); },
      commitFn: async () => { throw new Error('must not commit'); },
    }), /cloud: database unavailable/);
    assert.equal(cloudMappings, 1);
  });

  it('validates shard ownership on remove() across shard 0 and active shards while blocking external projects', async () => {
    const { db } = createWorkspaceShardDb({
      id: WS,
      libraryShelfProjectId: 'p-shard-1',
      libraryShelfShardProjectIds: ['p-shard-0', 'p-shard-1'],
    });
    assert.equal(await workspaceOwnsLibraryProject(db, WS, 'p-shard-0'), true);
    assert.equal(await workspaceOwnsLibraryProject(db, WS, 'p-shard-1'), true);
    assert.equal(await workspaceOwnsLibraryProject(db, WS, 'p-game-other'), false);

    const deletes: string[] = [];
    const store = new ShelfLibraryFileStore({
      db,
      client: () => ({
        commit: async (input: { projectId: string }) => {
          deletes.push(input.projectId);
          return { revision: 'rev-del', files: [] };
        },
      } as never),
      isShelfError: err => err instanceof FakeShelfError,
    });

    await store.remove(WS, { projectId: 'p-shard-0', path: 'a/v0/media.png' }, 'v0');
    await store.remove(WS, { projectId: 'p-shard-1', path: 'a/v1/media.png' }, 'v1');
    await store.remove(WS, { projectId: 'p-game-999', path: 'index.html' }, 'v2');
    assert.deepEqual(deletes, ['p-shard-0', 'p-shard-1']);
  });

  it('streams output via library.putFile in media-generate and recovers retry_save_generation onto rolled-over shard', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-worker-stream-'));
    try {
      const pngBytes = await sharp({
        create: { width: 8, height: 8, channels: 4, background: { r: 0, g: 120, b: 220, alpha: 1 } },
      })
        .png()
        .toBuffer();

      const jobId = randomUUID();
      let putFileCall: LibraryFilePutFileInput | null = null;
      let putCalls = 0;

      const makeWorkerDb = (opts: { remoteId: string | null; savePending?: boolean; errorCode?: string | null }) => {
        let claimToken = '';
        const insertedVersions: Array<Record<string, unknown>> = [];
        const db = {
          select() {
            const chain = Object.assign(Promise.resolve([{ count: 0 }]), {
              from: (): unknown => chain,
              where: (): unknown => chain,
              for: (): unknown => chain,
              limit: async () => [{ state: 'running', claimToken }],
            });
            return chain;
          },
          update() {
            return {
              set(patch: Record<string, unknown>) {
                return {
                  where() {
                    const promise = (async () => {
                      if (typeof patch.claimToken === 'string') {
                        claimToken = patch.claimToken;
                        return [
                          {
                            id: jobId,
                            workspaceId: WS,
                            projectId: null,
                            state: 'running',
                            claimToken,
                            remoteId: opts.remoteId,
                            savePending: opts.savePending ?? false,
                            errorCode: opts.errorCode ?? null,
                            inputPayload: {
                              modality: 'image',
                              mode: 'text-to-image',
                              modelId: 'seedream-5.5',
                              prompt: 'Stream test',
                              parameters: {},
                              assetName: 'Stream Asset',
                            },
                          },
                        ];
                      }
                      return [{ id: jobId }];
                    })();
                    return Object.assign(promise, { returning: () => promise });
                  },
                };
              },
            };
          },
          insert(table: unknown) {
            return {
              values(val: Record<string, unknown>) {
                if (table === assetVersions) insertedVersions.push(val);
                const promise = Promise.resolve([val]);
                const chain = Object.assign(promise, {
                  onConflictDoUpdate: (): unknown => chain,
                  returning: () => promise,
                });
                return chain;
              },
            };
          },
          transaction: async <T>(fn: (tx: Database) => Promise<T>) => fn(db as unknown as Database),
        };
        return { db: db as unknown as Database, insertedVersions };
      };

      const streamingStore: LibraryFileStore = {
        async put() {
          putCalls += 1;
          throw new Error('put() must not be called when putFile() is present');
        },
        async putFile(input) {
          putFileCall = input;
          return { projectId: 'p-shard-0', path: `${input.assetId}/${input.versionId}/${input.filename}`, revision: 'rev-1', size: input.sizeBytes };
        },
        async *read() {},
        async remove() {},
      };

      const gateway: PlatformModelGateway = {
        mode: 'mock',
        providerId: 'opendesign',
        async listMediaModels() { return []; },
        async uploadReference() { return { remoteAssetId: 'r' }; },
        async submitTask() { return { remoteTaskId: 'remote-stream-1' }; },
        async pollTask() {
          return {
            remoteTaskId: 'remote-stream-1',
            status: 'succeeded',
            outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png', sizeBytes: pngBytes.byteLength }],
          };
        },
        async downloadOutput() { throw new Error('inlineBytes path used'); },
      };

      const mock1 = makeWorkerDb({ remoteId: null });
      const res1 = await processMediaGenerateJob(
        {
          db: mock1.db,
          storage: new NoopStorage(),
          library: streamingStore,
          eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'w-stream-1',
          gateway,
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          probeMedia: async () => ({ modality: 'image', mimeType: 'image/png', extension: 'png', sizeBytes: pngBytes.byteLength, width: 8, height: 8 }),
          generateThumbnailBuffer: async () => null,
        },
        'generate_media',
        { jobId, workspaceId: WS },
      );
      assert.equal(res1.state, 'completed');
      assert.equal(putCalls, 0);
      assert.ok(putFileCall);
      assert.equal((putFileCall as LibraryFilePutFileInput).sizeBytes, pngBytes.byteLength);
      assert.equal(mock1.insertedVersions[0]?.shelfProjectId, 'p-shard-0');

      // retry_save_generation for historical LIBRARY_STORAGE_LIMIT rolls over from shard 0 -> shard 1.
      const shardState = createWorkspaceShardDb({
        id: WS,
        libraryShelfProjectId: 'p-shard-0',
        libraryShelfShardProjectIds: ['p-shard-0'],
      });
      let retryClaimToken = '';
      const retryInsertedVersions: Array<Record<string, unknown>> = [];
      let retrySavePendingUpdate: boolean | undefined;
      const retryDb = {
        select() {
          let isWorkspaceQuery = false;
          const chain = Object.assign(Promise.resolve([{ count: 0 }]), {
            from(table: unknown): unknown {
              isWorkspaceQuery = table === workspaces;
              return chain;
            },
            where: (): unknown => chain,
            for: (): unknown => chain,
            limit: async () => {
              if (isWorkspaceQuery) {
                return [{
                  projectId: shardState.state.libraryShelfProjectId,
                  libraryShelfProjectId: shardState.state.libraryShelfProjectId,
                  shardProjectIds: [...shardState.state.libraryShelfShardProjectIds],
                }];
              }
              return [{ state: 'running', claimToken: retryClaimToken }];
            },
          });
          return chain;
        },
        update(table: unknown) {
          if (table === workspaces) return shardState.db.update(workspaces as never);
          return {
            set(patch: Record<string, unknown>) {
              if (table === jobs && typeof patch.savePending === 'boolean') retrySavePendingUpdate = patch.savePending;
              return {
                where() {
                  const promise = (async () => {
                    if (typeof patch.claimToken === 'string') {
                      retryClaimToken = patch.claimToken;
                      return [{
                        id: jobId,
                        workspaceId: WS,
                        projectId: null,
                        state: 'running',
                        claimToken: retryClaimToken,
                        remoteId: 'remote-retry-1',
                        savePending: true,
                        errorCode: 'LIBRARY_STORAGE_LIMIT',
                        inputPayload: {
                          modality: 'image',
                          mode: 'text-to-image',
                          modelId: 'seedream-5.5',
                          prompt: 'Retry save shard test',
                          parameters: {},
                          assetName: 'Recovered Asset',
                        },
                      }];
                    }
                    return [{ id: jobId }];
                  })();
                  return Object.assign(promise, { returning: () => promise });
                },
              };
            },
          };
        },
        insert(table: unknown) {
          return {
            values(val: Record<string, unknown>) {
              if (table === assets || table === assetVersions) {
                if (table === assetVersions) retryInsertedVersions.push(val);
              }
              const promise = Promise.resolve([val]);
              const chain = Object.assign(promise, {
                onConflictDoUpdate: (): unknown => chain,
                returning: () => promise,
              });
              return chain;
            },
          };
        },
        transaction: async <T>(fn: (tx: Database) => Promise<T>) => fn(retryDb as unknown as Database),
      } as unknown as Database;

      let failFirstShard = true;
      const rolloverStore = new ShelfLibraryFileStore({
        db: retryDb,
        client: () => ({
          createProject: async () => ({ projectId: 'p-shard-1' }),
          headBlob: async () => true,
          commit: async (input: { projectId: string; requestId: string }) => {
            if (input.projectId === 'p-shard-0' && failFirstShard) {
              failFirstShard = false;
              throw new FakeShelfError('too_large', 'Quota exceeded', { status: 413, quota: { reason: 'project_bytes' } });
            }
            return { revision: 'rev-recovered', files: [{ path: `${jobId}`, size: pngBytes.byteLength }] };
          },
        } as never),
        isShelfError: err => err instanceof FakeShelfError,
      });

      const resRetry = await processMediaGenerateJob(
        {
          db: retryDb,
          storage: new NoopStorage(),
          library: rolloverStore,
          eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
          logger: SILENT_LOGGER,
          workerId: 'w-retry-1',
          gateway: {
            ...gateway,
            async pollTask() {
              return {
                remoteTaskId: 'remote-retry-1',
                status: 'succeeded',
                outputs: [{ inlineBytes: pngBytes, mimeType: 'image/png', sizeBytes: pngBytes.byteLength }],
              };
            },
          },
          pollIntervalMs: 1,
          tmpBaseDir: tmpRoot,
          probeMedia: async () => ({ modality: 'image', mimeType: 'image/png', extension: 'png', sizeBytes: pngBytes.byteLength, width: 8, height: 8 }),
          generateThumbnailBuffer: async () => null,
        },
        'retry_save_generation',
        { jobId, workspaceId: WS },
      );

      assert.equal(resRetry.state, 'completed');
      assert.equal(shardState.state.libraryShelfProjectId, 'p-shard-1');
      assert.equal(retryInsertedVersions[0]?.shelfProjectId, 'p-shard-1');
      assert.equal(retrySavePendingUpdate, false);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
