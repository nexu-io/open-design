import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { buildShelfIndexJobId, QueueService } from '../../src/infra/queues.ts';
import { DEFAULT_PAT_SCOPES, type AuthContext } from '../../src/contracts/auth.ts';
import type { JobProgressEvent } from '../../src/contracts/events.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import type { Database } from '../../src/db/client.ts';
import {
  assets,
  assetVersions,
  libraryShelfTombstones,
  uploadTickets,
  workspaceBlobs,
} from '../../src/db/schema/blobs-assets.ts';
import { idempotencyReceipts, jobs } from '../../src/db/schema/jobs.ts';
import {
  projectFiles,
  projectHistoryEntries,
  projectVersionFiles,
  projectVersions,
} from '../../src/db/schema/project-files.ts';
import { projects } from '../../src/db/schema/projects.ts';
import { cancelChannel, jobChannel, projectChannel } from '../../src/infra/redis.ts';
import {
  assetReadPreviewKey,
  derivedAssetKey,
  exportKey,
  thumbnailKey,
  uploadLicenseStagingKey,
  uploadStagingKey,
  workspaceBlobKey,
} from '../../src/infra/storage.ts';
import {
  MAX_INLINE_THUMBNAIL_CONCURRENCY,
  MAX_INLINE_THUMBNAIL_WAITERS,
} from '../../src/services/image-thumbnail.ts';
import { createAssetRoutes } from '../../src/routes/assets.ts';
import { createExportRoutes } from '../../src/routes/exports.ts';
import {
  AssetLibraryService,
  isHardenedPublicIp,
  parseByteRange,
  validatePublicImportUrl,
} from '../../src/services/asset-library-service.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { FakeLibraryFileStore } from './fake-library-store.ts';
import { ExportService } from '../../src/services/export-service.ts';

const WID_A = '11111111-1111-4111-8111-111111111111';
const WID_B = '22222222-2222-4222-8222-222222222222';
const UID_A = '33333333-3333-4333-8333-333333333333';
const UID_B = '44444444-4444-4444-8444-444444444444';
const PID_A = '55555555-5555-4555-8555-555555555555';
const AID_A = '66666666-6666-4666-8666-666666666666';
const VID_A = '77777777-7777-4777-8777-777777777777';
const JID_A = '88888888-8888-4888-8888-888888888888';
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const SHA_C = 'c'.repeat(64);
const REV_1 = 'd'.repeat(64);
const REV_2 = 'e'.repeat(64);

function authFor(overrides: Partial<AuthContext> = {}): AuthContext {
  return {
    workspaceId: WID_A,
    userId: UID_A,
    role: 'editor',
    scopes: [...DEFAULT_PAT_SCOPES],
    authMode: 'dev',
    authMethod: 'dev_bypass',
    ...overrides,
  };
}

class MemoryStorage implements StoragePort {
  readonly objects = new Map<string, { bytes: Buffer; contentType: string }>();
  readonly presignedPuts: Array<{ key: string; contentType: string; contentLength?: number }> = [];
  readonly presignedGets: Array<{ key: string; disposition?: string; cacheWindowSec?: number }> = [];

  async putObject(
    key: string,
    body: Buffer | Uint8Array | Readable | string,
    contentType: string,
  ): Promise<void> {
    if (Buffer.isBuffer(body)) {
      this.objects.set(key, { bytes: Buffer.from(body), contentType });
    } else if (body instanceof Uint8Array) {
      this.objects.set(key, { bytes: Buffer.from(body), contentType });
    } else if (typeof body === 'string') {
      this.objects.set(key, { bytes: Buffer.from(body, 'utf8'), contentType });
    } else {
      const chunks: Buffer[] = [];
      for await (const chunk of body) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
      }
      this.objects.set(key, { bytes: Buffer.concat(chunks), contentType });
    }
  }

  async putBlobIfAbsent(key: string, body: Buffer, contentType: string): Promise<{ uploaded: boolean }> {
    if (this.objects.has(key)) return { uploaded: false };
    await this.putObject(key, body, contentType);
    return { uploaded: true };
  }

  async getObjectBuffer(key: string): Promise<Buffer> {
    const entry = this.objects.get(key);
    if (!entry) throw new Error(`NoSuchKey: ${key}`);
    return Buffer.from(entry.bytes);
  }

  async getObjectStream(key: string, range?: string) {
    const entry = this.objects.get(key);
    if (!entry) throw new Error(`NoSuchKey: ${key}`);
    const match = range ? /^bytes=(\d+)-(\d+)$/.exec(range) : null;
    const bytes = match ? entry.bytes.subarray(Number(match[1]), Number(match[2]) + 1) : entry.bytes;
    return {
      stream: Readable.from([Buffer.from(bytes)]),
      contentLength: bytes.byteLength,
      contentType: entry.contentType,
      etag: `"${key}"`,
    };
  }

  async headObject(key: string) {
    const entry = this.objects.get(key);
    if (!entry) return null;
    return {
      contentLength: entry.bytes.byteLength,
      contentType: entry.contentType,
      etag: `"${key}"`,
    };
  }

  async deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async deletePrefix(prefix: string): Promise<number> {
    // Same contract as StorageService.deletePrefix: only a scoped folder ending in '/'.
    if (!prefix.endsWith('/')) throw new Error('deletePrefix requires a safe scoped trailing-slash prefix');
    let deleted = 0;
    for (const key of [...this.objects.keys()]) {
      if (key.startsWith(prefix)) {
        this.objects.delete(key);
        deleted += 1;
      }
    }
    return deleted;
  }

  async presignPut(key: string, options: { contentType: string; contentLength?: number }): Promise<string> {
    this.presignedPuts.push({ key, contentType: options.contentType, contentLength: options.contentLength });
    return `https://s3.example.test/openmotion/${encodeURI(key)}?X-Amz-Signature=put-mock`;
  }

  async presignGet(
    key: string,
    options: { responseContentDisposition?: string; responseContentType?: string; cacheWindowSec?: number } = {},
  ): Promise<string> {
    this.presignedGets.push({
      key,
      disposition: options.responseContentDisposition,
      cacheWindowSec: options.cacheWindowSec,
    });
    const disp = options.responseContentDisposition
      ? `&response-content-disposition=${encodeURIComponent(options.responseContentDisposition)}`
      : '';
    const windowPart = options.cacheWindowSec !== undefined ? `&window=${options.cacheWindowSec}` : '';
    return `https://s3.example.test/openmotion/${encodeURI(key)}?X-Amz-Signature=get-mock${disp}${windowPart}`;
  }

  readonly multiparts = new Map<
    string,
    { key: string; contentType: string; parts: Map<number, { etag: string; size: number }> }
  >();
  readonly abortedMultiparts: string[] = [];

  async createMultipartUpload(key: string, contentType: string): Promise<{ uploadId: string }> {
    const uploadId = `mp-${this.multiparts.size + 1}`;
    this.multiparts.set(uploadId, { key, contentType, parts: new Map() });
    return { uploadId };
  }

  async presignUploadPart(key: string, uploadId: string, partNumber: number): Promise<string> {
    return `https://s3.example.test/openmotion/${encodeURI(key)}?uploadId=${uploadId}&partNumber=${partNumber}`;
  }

  async listMultipartParts(_key: string, uploadId: string) {
    const entry = this.multiparts.get(uploadId);
    if (!entry) return [];
    return Array.from(entry.parts.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([partNumber, info]) => ({ partNumber, etag: info.etag, size: info.size }));
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: readonly { partNumber: number; etag: string }[],
  ): Promise<void> {
    const entry = this.multiparts.get(uploadId);
    if (!entry) throw new Error(`Unknown multipart uploadId: ${uploadId}`);
    const payload = Buffer.from(`assembled:${parts.map((p) => `${p.partNumber}=${p.etag}`).join(',')}`);
    this.objects.set(key, { bytes: payload, contentType: entry.contentType });
    this.multiparts.delete(uploadId);
  }

  async abortMultipartUpload(_key: string, uploadId: string): Promise<void> {
    this.abortedMultiparts.push(uploadId);
    this.multiparts.delete(uploadId);
  }

  async ensureBucketAndCors(): Promise<void> {}
}

class MemoryEventBus {
  readonly published: Array<{ channel: string; payload: unknown }> = [];
  private readonly listeners = new Map<string, Set<(payload: unknown, channel: string) => void>>();

  async publish(channel: string, payload: unknown): Promise<number> {
    this.published.push({ channel, payload });
    const bucket = this.listeners.get(channel);
    if (!bucket) return 0;
    for (const fn of bucket) {
      fn(payload, channel);
    }
    return bucket.size;
  }

  async subscribe(
    channel: string,
    listener: (payload: unknown, channel: string) => void,
  ): Promise<() => Promise<void>> {
    let bucket = this.listeners.get(channel);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(channel, bucket);
    }
    bucket.add(listener);
    return async () => {
      bucket?.delete(listener);
      if (bucket?.size === 0) this.listeners.delete(channel);
    };
  }
}

/**
 * Lightweight deterministic Drizzle mock DB that records table operations and supports
 * sequential select/insert/update/delete handlers per test scenario.
 */
function createScriptedDb(handlers: {
  selectQueue?: unknown[][];
  insertImpl?: (table: unknown, values: unknown) => unknown[];
  updateImpl?: (table: unknown, values: unknown) => unknown[];
  deleteImpl?: (table: unknown) => unknown[];
}) {
  const selectQueue = [...(handlers.selectQueue ?? [])];
  const ops: Array<{ op: string; table: unknown; values?: unknown }> = [];

  const makeSelectChain = () => {
    let resolvedRows: unknown[] | null = null;
    const resolve = () => {
      if (resolvedRows === null) {
        resolvedRows = selectQueue.shift() ?? [];
      }
      return Promise.resolve(resolvedRows);
    };
    const chain: Record<string, unknown> = {
      from(table: unknown) {
        ops.push({ op: 'select', table });
        return chain;
      },
      innerJoin() {
        return chain;
      },
      leftJoin() {
        return chain;
      },
      where() {
        return chain;
      },
      orderBy() {
        return chain;
      },
      limit() {
        return chain;
      },
      for() {
        return chain;
      },
      then(onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
        return resolve().then(onFulfilled, onRejected);
      },
    };
    return chain;
  };

  const executor: Record<string, unknown> = {
    select() {
      return makeSelectChain();
    },
    insert(table: unknown) {
      return {
        values(values: unknown) {
          ops.push({ op: 'insert', table, values });
          const run = () => Promise.resolve(handlers.insertImpl ? handlers.insertImpl(table, values) : Array.isArray(values) ? values : [values]);
          const chain: Record<string, unknown> = {
            onConflictDoUpdate() {
              return chain;
            },
            returning() {
              return run();
            },
            then(onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
              return run().then(onFulfilled, onRejected);
            },
          };
          return chain;
        },
      };
    },
    update(table: unknown) {
      return {
        set(values: unknown) {
          ops.push({ op: 'update', table, values });
          const run = () => Promise.resolve(handlers.updateImpl ? handlers.updateImpl(table, values) : [{ sha256: SHA_A }]);
          const chain: Record<string, unknown> = {
            where() {
              return chain;
            },
            returning() {
              return run();
            },
            then(onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
              return run().then(onFulfilled, onRejected);
            },
          };
          return chain;
        },
      };
    },
    delete(table: unknown) {
      ops.push({ op: 'delete', table });
      const run = () => Promise.resolve(handlers.deleteImpl ? handlers.deleteImpl(table) : []);
      const chain: Record<string, unknown> = {
        where() {
          return chain;
        },
        returning() {
          return run();
        },
        then(onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
          return run().then(onFulfilled, onRejected);
        },
      };
      return chain;
    },
    async transaction<T>(fn: (tx: Database) => Promise<T>): Promise<T> {
      return fn(executor as unknown as Database);
    },
  };

  return { db: executor as unknown as Database, ops };
}

describe('SSRF URL & Hardened Public IP Validation', () => {
  it('blocks non-HTTPS schemes, credentials, non-443 ports, cluster hosts, and private/IMDS/IPv6 addresses', () => {
    const blockedUrls = [
      'http://example.com/video.mp4',
      'file:///etc/passwd',
      'ftp://example.com/file.mp4',
      'https://user:pass@example.com/a.png',
      'https://example.com:8443/a.png',
      'https://localhost/a.png',
      'https://sub.localhost/a.png',
      'https://service.local/a.png',
      'https://db.internal/a.png',
      'https://postgres.openmotion.svc.cluster.local/a.png',
      'https://redis/a.png',
      'https://127.0.0.1/a.png',
      'https://10.0.0.1/a.png',
      'https://172.16.0.1/a.png',
      'https://192.168.1.1/a.png',
      'https://169.254.169.254/latest/meta-data/',
      'https://100.64.0.1/a.png',
      'https://198.18.0.1/a.png',
      'https://198.51.100.10/a.png',
      'https://203.0.113.5/a.png',
      'https://[::1]/a.png',
      'https://[fc00::1]/a.png',
      'https://[fe80::1]/a.png',
      'https://[::ffff:127.0.0.1]/a.png',
      'https://[::ffff:169.254.169.254]/a.png',
      // Trailing-dot FQDN SSRF bypass attempts:
      'https://localhost./secret',
      'https://sub.localhost./secret',
      'https://metadata.google.internal./computeMetadata/v1/',
      'https://postgres.openmotion.svc.cluster.local./a.png',
      'https://service.local./a.png',
      'https://redis./a.png',
    ];

    for (const candidate of blockedUrls) {
      assert.throws(
        () => validatePublicImportUrl(candidate),
        { code: 'SSRF_BLOCKED' },
        `Expected SSRF_BLOCKED for ${candidate}`,
      );
    }

    assert.equal(isHardenedPublicIp('::ffff:127.0.0.1'), false);
    assert.equal(isHardenedPublicIp('198.51.100.1'), false);
    assert.equal(isHardenedPublicIp('203.0.113.1'), false);
    assert.equal(isHardenedPublicIp('192.88.99.1'), false);
    assert.equal(isHardenedPublicIp('93.184.216.34'), true);
    assert.equal(
      validatePublicImportUrl('https://cdn.example.com/media/hero.png#frag'),
      'https://cdn.example.com/media/hero.png',
    );
  });
});

describe('AssetLibraryService: Presigned Tickets, Confirm Ownership, URL Import & Hard-Delete CAS Refcounts', () => {
  it('issues upload tickets with optional companion font license staging key and confirms into media-ingest', async () => {
    const storage = new MemoryStorage();
    const enqueued: Array<{ name: string; payload: unknown }> = [];
    const insertedTickets: Array<Record<string, unknown>> = [];

    const { db } = createScriptedDb({
      insertImpl(table, values) {
        if (table === uploadTickets) {
          insertedTickets.push(values as Record<string, unknown>);
        }
        return [values];
      },
    });

    const service = new AssetLibraryService({
      db,
      storage,
      queues: {
        enqueueMediaIngest: async (name, payload) => {
          enqueued.push({ name, payload });
          return {} as never;
        },
      },
    });

    const ticket = await service.createUploadTicket(authFor(), {
      purpose: 'project_asset',
      filename: 'Inter-Bold.woff2',
      mimeType: 'font/woff2',
      sizeBytes: 42_000,
      targetPath: 'assets/fonts/Inter-Bold.woff2',
      licenseFilename: 'OFL.txt',
      licenseBytes: 4096,
      requestId: 'req-font-1',
    });

    assert.equal(ticket.s3StagingKey, uploadStagingKey(WID_A, ticket.uploadId));
    assert.ok(ticket.licenseUpload);
    assert.equal(ticket.licenseUpload.s3StagingKey, uploadLicenseStagingKey(WID_A, ticket.uploadId));
    assert.equal(storage.presignedPuts.length, 2);
    assert.equal(insertedTickets.length, 1);
    assert.equal(insertedTickets[0].licenseS3StagingKey, uploadLicenseStagingKey(WID_A, ticket.uploadId));

    // Rejects oversized font license (> 128 KiB).
    await assert.rejects(
      () =>
        service.createUploadTicket(authFor(), {
          filename: 'Inter.woff2',
          mimeType: 'font/woff2',
          sizeBytes: 4096,
          licenseFilename: 'OFL.txt',
          licenseBytes: 200_000,
        }),
      { code: 'INVALID_ARGUMENT' },
    );

    // Stage bytes in S3 and test confirm ownership check + enqueue upload_commit.
    await storage.putObject(ticket.s3StagingKey, Buffer.alloc(1024, 1), 'font/woff2');
    await storage.putObject(ticket.licenseUpload.s3StagingKey, Buffer.from('SIL OFL 1.1'), 'text/plain; charset=utf-8');

    const storedTicketRow = {
      id: ticket.uploadId,
      workspaceId: WID_A,
      userId: UID_A,
      purpose: 'project_asset',
      targetProjectId: null,
      targetAssetId: null,
      targetPath: 'assets/fonts/Inter-Bold.woff2',
      filename: 'Inter-Bold.woff2',
      expectedMimeType: 'font/woff2',
      expectedModality: null,
      expectedSha256: null,
      maxBytes: 42_000,
      s3StagingKey: ticket.s3StagingKey,
      licenseS3StagingKey: ticket.licenseUpload.s3StagingKey,
      licenseFilename: 'OFL.txt',
      licenseMaxBytes: 4096,
      state: 'issued',
      requestId: 'req-font-1',
      resultPayload: null,
      error: null,
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    // Another non-admin member cannot confirm UID_A's ticket.
    const { db: dbOtherUser } = createScriptedDb({ selectQueue: [[storedTicketRow]] });
    const otherUserService = new AssetLibraryService({
      db: dbOtherUser,
      storage,
      queues: { enqueueMediaIngest: async () => ({}) as never },
    });
    await assert.rejects(
      () => otherUserService.confirmUploadTicket(authFor({ userId: UID_B, role: 'editor' }), ticket.uploadId),
      { code: 'FORBIDDEN' },
    );

    // Ticket owner confirms -> enqueues media-ingest upload_commit.
    const { db: dbConfirm } = createScriptedDb({ selectQueue: [[storedTicketRow], [storedTicketRow]] });
    const confirmService = new AssetLibraryService({
      db: dbConfirm,
      storage,
      queues: {
        enqueueMediaIngest: async (name, payload) => {
          enqueued.push({ name, payload });
          return {} as never;
        },
      },
    });
    const confirmed = await confirmService.confirmUploadTicket(authFor(), ticket.uploadId, { name: 'Inter Bold' });
    assert.equal(confirmed.state, 'queued');
    assert.equal(confirmed.replayed, false);
    assert.ok(confirmed.jobId);
    assert.equal(enqueued.length, 1);
    assert.equal(enqueued[0].name, 'upload_commit');
    assert.equal((enqueued[0].payload as Record<string, unknown>).uploadId, ticket.uploadId);
  });

  it('hard-deletes an asset and decrements workspace_blobs ref_count atomically in sorted sha256 order', async () => {
    const storage = new MemoryStorage();
    const { db, ops } = createScriptedDb({
      selectQueue: [
        [{ id: AID_A }], // locked asset row
        [{ sha256: SHA_C }, { sha256: SHA_A }, { sha256: SHA_C }], // unsorted version digests
      ],
      updateImpl(table) {
        if (table === workspaceBlobs) return [{ sha256: SHA_A }];
        return [];
      },
    });

    const service = new AssetLibraryService({
      db,
      storage,
      queues: { enqueueMediaIngest: async () => ({}) as never },
    });

    const deleted = await service.deleteAsset(authFor(), AID_A, { permanent: true });
    assert.equal(deleted.deleted, true);
    assert.equal(deleted.decrementedBlobs, 3);

    // Must delete asset row first, then perform exactly 2 aggregated workspace_blobs updates (SHA_A, SHA_C).
    const deleteIdx = ops.findIndex((o) => o.op === 'delete' && o.table === assets);
    const blobUpdates = ops
      .map((o, i) => ({ ...o, i }))
      .filter((o) => o.op === 'update' && o.table === workspaceBlobs);
    assert.ok(deleteIdx >= 0);
    assert.equal(blobUpdates.length, 2);
    assert.ok(blobUpdates[0].i > deleteIdx);
  });

  it('deleting Shelf versions records tombstones, removes only library-project files and keeps game files', async () => {
    const storage = new MemoryStorage();
    const library = new FakeLibraryFileStore();
    const own = await library.put({ workspaceId: WID_A, assetId: AID_A, versionId: VID_A, filename: 'media.png', body: Buffer.from('mine'), contentType: 'image/png' });
    const game = library.seed('game-project', 'assets/hero.png', Buffer.from('game'), 'image/png');
    const { db, ops } = createScriptedDb({
      selectQueue: [
        [{ id: AID_A }],
        [
          { id: VID_A, sha256: SHA_A, shelfProjectId: own.projectId, shelfPath: own.path, shelfRevision: own.revision, shelfEtag: own.etag },
          { id: 'game-version', sha256: SHA_A, shelfProjectId: game.projectId, shelfPath: game.path, shelfRevision: game.revision, shelfEtag: game.etag },
          { id: 'legacy-version', sha256: SHA_C, shelfProjectId: null, shelfPath: null, shelfRevision: null, shelfEtag: null },
        ],
      ],
      updateImpl(table) {
        return table === workspaceBlobs ? [{ sha256: SHA_C }] : [];
      },
    });
    const service = new AssetLibraryService({ db, storage, library, queues: { enqueueMediaIngest: async () => ({}) as never } });
    const readPreview = assetReadPreviewKey(WID_A, SHA_A, '0123456789abcdef.png');
    const otherDerived = derivedAssetKey(WID_A, SHA_A, 'sprite.jpg');
    await storage.putObject(readPreview, Buffer.from('frame'), 'image/png');
    await storage.putObject(otherDerived, Buffer.from('sprite'), 'image/jpeg');

    const deleted = await service.deleteAsset(authFor(), AID_A, { permanent: true });
    assert.equal(deleted.decrementedBlobs, 1, 'only the version still in S3 holds a blob reference');
    // Blob GC never sees library files, so the read previews stored for their bytes go with them (OPEND-6565).
    assert.equal(await storage.headObject(readPreview), null);
    assert.ok(await storage.headObject(otherDerived));
    const tombstones = ops.filter((o) => o.op === 'insert' && o.table === libraryShelfTombstones).map((o) => o.values as Record<string, unknown>);
    assert.deepEqual(tombstones.map((row) => [row.shelfProjectId, row.shelfPath, row.shelfEtag]), [
      [own.projectId, own.path, own.etag],
      [game.projectId, game.path, game.etag],
    ]);
    assert.equal(ops.filter((o) => o.op === 'update' && o.table === workspaceBlobs).length, 1);
    assert.equal(library.bytesAt(own.path), undefined, 'the library copy is removed');
    assert.deepEqual(library.bytesAt(game.path, game.projectId), Buffer.from('game'), 'the game keeps its file');
  });

  it('enqueues url_fetch after SSRF check and replays idempotently via idempotency_receipts', async () => {
    const storage = new MemoryStorage();
    const enqueued: Array<{ name: string; payload: unknown }> = [];
    const { db } = createScriptedDb({
      selectQueue: [[]], // no prior receipt
      insertImpl(_table, values) {
        return [values];
      },
    });
    const service = new AssetLibraryService({
      db,
      storage,
      queues: {
        enqueueMediaIngest: async (name, payload) => {
          enqueued.push({ name, payload });
          return {} as never;
        },
      },
    });

    const imported = await service.importFromPublicUrl(authFor(), {
      url: 'https://cdn.example.com/assets/intro.mp4',
      name: 'Intro Clip',
      requestId: 'req-url-1',
    });
    assert.equal(imported.replayed, false);
    assert.equal(imported.state, 'queued');
    assert.equal(enqueued.length, 1);
    assert.equal(enqueued[0].name, 'url_fetch');

    // SSRF rejection never touches DB or queue.
    await assert.rejects(
      () =>
        service.importFromPublicUrl(authFor(), {
          url: 'https://169.254.169.254/latest/meta-data/',
          name: 'IMDS',
          requestId: 'req-ssrf',
        }),
      { code: 'SSRF_BLOCKED' },
    );
    assert.equal(enqueued.length, 1);

    // Enqueue failure marks job failed and deletes idempotency_receipts so requestId is never stranded.
    const { db: rollbackDb, ops: rollbackOps } = createScriptedDb({
      selectQueue: [[]],
      insertImpl(_table, values) {
        return [values];
      },
    });
    const failingQueueService = new AssetLibraryService({
      db: rollbackDb,
      storage,
      queues: {
        enqueueMediaIngest: async () => {
          throw new Error('Redis connection refused');
        },
      },
    });
    await assert.rejects(
      () =>
        failingQueueService.importFromPublicUrl(authFor(), {
          url: 'https://cdn.example.com/assets/retry-me.mp4',
          name: 'Retry Me',
          requestId: 'req-url-fail',
        }),
      /Redis connection refused/,
    );
    assert.ok(
      rollbackOps.some(
        (o) =>
          o.op === 'update' &&
          o.table === jobs &&
          (o.values as Record<string, unknown>)?.state === 'failed' &&
          (o.values as Record<string, unknown>)?.errorCode === 'QUEUE_ENQUEUE_FAILED',
      ),
    );
    assert.ok(rollbackOps.some((o) => o.op === 'delete' && o.table === idempotencyReceipts));
  });
});

describe('Asset & Export Hono Routes: Direct HEAD Metadata, Proxied File Reads, Export Snapshots & SSE', () => {
  it('searches generated images by model display name while preserving raw model searches', async () => {
    const date = new Date();
    const versions = [
      'opendesign:nano-banana-3', 'nano-banana-3-pro', 'seedream-5.5',
      'account:seedream-5.0-pro', 'seedream-5.0', 'nano-banana-2', 'gpt-image-2',
    ].map((model, index) => ({
      assetId: String(index), id: `v${index}`, model, source: 'generated', createdAt: date,
    }));
    const assetRows = versions.map(({ assetId, id }) => ({
      id: assetId, name: 'Photo', modality: 'image', createdAt: date, updatedAt: date, currentVersionId: id,
    }));
    const search = async (query: string) => {
      const { db } = createScriptedDb({ selectQueue: [assetRows, versions] });
      const service = new AssetLibraryService({ db, storage: new MemoryStorage(), queues: { enqueueMediaIngest: async () => ({}) as never } });
      return (await service.listAssets(authFor(), { query })).assets.map(asset => asset.id);
    };
    assert.deepEqual(await search('nano'), ['0', '1', '5']);
    assert.deepEqual(await search('Nano Banana 3'), ['0']);
    assert.deepEqual(await search('  NANO   banana3 PRO  '), ['1']);
    assert.deepEqual(await search('Seedream 5.5'), ['2']);
    assert.deepEqual(await search('seedream-5.0-pro'), ['3']);
    assert.deepEqual(await search('Seedream 5.0 Pro'), ['3']);
    assert.deepEqual(await search('Seedream 5.0'), ['4']);
    assert.deepEqual(await search('Nano Banana 2'), ['5']);
    assert.deepEqual(await search('GPT Image 2'), ['6']);
  });

  it('filters by the current audio version and persisted generation mode before counting and paging', async () => {
    const date = new Date();
    const assetRows = ['music', 'narration', 'vivi', 'rachel', 'upload'].map(id => ({
      id, name: id, modality: 'audio', createdAt: date, updatedAt: date, currentVersionId: `${id}-v1`,
    }));
    const version = (assetId: string, model: string | null, generationMode: string | null) => ({
      assetId, id: `${assetId}-v1`, model, generationMode, source: model ? 'generated' : 'upload', createdAt: date,
    });
    const versions = [
      version('music', 'opendesign:elevenlabs-music-v2', 'text-to-audio'),
      version('narration', 'opendesign:opaque-model', 'text-to-speech'),
      version('vivi', 'opendesign:byteplus-tts-2', null),
      version('rachel', 'opendesign:elevenlabs-v3', null),
      version('upload', null, null),
      { ...version('music', 'opendesign:elevenlabs-v3', null), id: 'music-v2' },
    ];
    const { db } = createScriptedDb({ selectQueue: [assetRows, versions, assetRows, versions, assetRows, versions] });
    const assetService = new AssetLibraryService({ db, storage: new MemoryStorage(), queues: { enqueueMediaIngest: async () => ({}) as never } });
    const app = createAssetRoutes({ assetService, getAuth: () => authFor() });
    const list = async (query: string) => {
      const response = await app.request(`http://localhost/?modality=audio&${query}`);
      assert.equal(response.status, 200);
      return await response.json() as Awaited<ReturnType<AssetLibraryService['listAssets']>>;
    };
    const speech = await list('audioKind=speech&limit=1');
    assert.equal(speech.total, 3);
    assert.equal(speech.nextOffset, 1);
    assert.deepEqual(speech.assets.map(asset => asset.id), ['narration']);
    assert.equal(speech.assets[0].versions[0].audioKind, 'speech');
    const next = await list('audioKind=speech&offset=1');
    assert.deepEqual(next.assets.map(asset => asset.id), ['vivi', 'rachel']);
    assert.equal(next.nextOffset, null);
    const music = await list('audioKind=music');
    assert.deepEqual(music.assets.map(asset => asset.id), ['music']);
    assert.equal((await app.request('http://localhost/?audioKind=unknown')).status, 400);
  });

  it('lists saved exports under the render source with their source project and project version (OPEND-6767)', async () => {
    const date = new Date();
    const assetRows = [
      { id: 'film', name: 'launch-film', modality: 'video', createdAt: date, updatedAt: date, currentVersionId: 'film-v1' },
      { id: 'clip', name: 'b-roll', modality: 'video', createdAt: date, updatedAt: date, currentVersionId: 'clip-v1' },
    ];
    const versions = [
      {
        assetId: 'film', id: 'film-v1', source: 'render', filename: 'media.mp4', mimeType: 'video/mp4', createdAt: date,
        sourceProjectId: PID_A, sourceProjectVersionId: 'project-version-3', exportJobId: JID_A,
        sourceProjectTitle: 'Launch film', sourceProjectVersionNumber: 3,
      },
      { assetId: 'clip', id: 'clip-v1', source: 'upload', filename: 'media.mp4', mimeType: 'video/mp4', createdAt: date },
    ];
    const { db } = createScriptedDb({ selectQueue: [assetRows, versions, assetRows, versions] });
    const assetService = new AssetLibraryService({ db, storage: new MemoryStorage(), queues: { enqueueMediaIngest: async () => ({}) as never } });
    const app = createAssetRoutes({ assetService, getAuth: () => authFor() });
    const response = await app.request('http://localhost/?source=render');
    assert.equal(response.status, 200);
    const rendered = await response.json() as Awaited<ReturnType<AssetLibraryService['listAssets']>>;
    assert.deepEqual(rendered.assets.map(asset => asset.id), ['film']);
    assert.deepEqual(rendered.assets[0].versions[0].project, {
      id: PID_A, versionId: 'project-version-3', exportJobId: JID_A, title: 'Launch film', versionNumber: 3,
    });
    const byProject = await (await app.request('http://localhost/?query=Launch%20film')).json() as typeof rendered;
    assert.deepEqual(byProject.assets.map(asset => asset.id), ['film']);
  });

  it('matches uploaded, chat-attachment, and game filenames strictly with Unicode NFC normalization without matching synthetic media.<ext> names', async () => {
    const date = new Date();
    const assetRows = [
      { id: 'img-1', name: 'Hero Banner', modality: 'image', createdAt: date, updatedAt: date, currentVersionId: 'img-1-v1' },
      { id: 'img-2', name: 'Beach Sunset 02', modality: 'image', createdAt: date, updatedAt: date, currentVersionId: 'img-2-v1' },
      { id: 'img-3', name: 'Localized Poster', modality: 'image', createdAt: date, updatedAt: date, currentVersionId: 'img-3-v1' },
      { id: 'img-4', name: 'hero-sprite', modality: 'image', createdAt: date, updatedAt: date, currentVersionId: 'img-4-v1' },
      { id: 'img-5', name: 'media', modality: 'image', createdAt: date, updatedAt: date, currentVersionId: 'img-5-v1' },
      { id: 'aud-1', name: 'theme', modality: 'audio', createdAt: date, updatedAt: date, currentVersionId: 'aud-1-v1' },
      { id: 'aud-2', name: 'intro-theme', modality: 'audio', createdAt: date, updatedAt: date, currentVersionId: 'aud-2-v1' },
    ];
    const versions = [
      {
        assetId: 'img-1',
        id: 'img-1-v1',
        source: 'upload',
        filename: 'media.png',
        shelfPath: 'img-1/img-1-v1/media.png',
        displayName: 'Summer Beach Sunset 01.png',
        mimeType: 'image/png',
        sizeBytes: 1024,
        sha256: SHA_A,
        createdAt: date,
      },
      {
        assetId: 'img-2',
        id: 'img-2-v1',
        source: 'upload',
        filename: 'OPEND-6588-beach-02.png',
        shelfPath: null,
        displayName: null,
        mimeType: 'image/png',
        sizeBytes: 1024,
        sha256: SHA_A,
        createdAt: date,
      },
      {
        assetId: 'img-3',
        id: 'img-3-v1',
        source: 'upload',
        filename: 'media.png',
        shelfPath: null,
        displayName: 'Cafe\u0301 Banner 01.png',
        mimeType: 'image/png',
        sizeBytes: 1024,
        sha256: SHA_A,
        createdAt: date,
      },
      {
        assetId: 'img-4',
        id: 'img-4-v1',
        source: 'game',
        filename: 'hero-sprite.png',
        shelfPath: 'assets/hero-sprite.png',
        displayName: 'hero-sprite',
        mimeType: 'image/png',
        sizeBytes: 1024,
        sha256: SHA_A,
        createdAt: date,
      },
      {
        assetId: 'img-5',
        id: 'img-5-v1',
        source: 'upload',
        filename: 'media.png',
        shelfPath: 'attachments/turn-1/media.png',
        displayName: 'media',
        mimeType: 'image/png',
        sizeBytes: 1024,
        sha256: SHA_A,
        createdAt: date,
      },
      {
        assetId: 'aud-1',
        id: 'aud-1-v1',
        source: 'upload',
        filename: 'media.ogg',
        shelfPath: 'aud-1/aud-1-v1/media.ogg',
        displayName: 'theme.oga',
        mimeType: 'audio/ogg',
        sizeBytes: 1024,
        sha256: SHA_A,
        createdAt: date,
      },
      {
        assetId: 'aud-2',
        id: 'aud-2-v1',
        source: 'upload',
        filename: 'media.ogg',
        shelfPath: 'aud-2/aud-2-v1/media.ogg',
        displayName: 'intro-theme.oga',
        mimeType: 'audio/ogg',
        sizeBytes: 1024,
        sha256: SHA_A,
        createdAt: date,
      },
    ];
    const queryCount = 10;
    const selectQueue = Array.from({ length: queryCount }, () => [assetRows, versions]).flat();
    const { db } = createScriptedDb({ selectQueue });
    const assetService = new AssetLibraryService({ db, storage: new MemoryStorage(), queues: { enqueueMediaIngest: async () => ({}) as never } });
    const app = createAssetRoutes({ assetService, getAuth: () => authFor() });
    const list = async (query: string) => {
      const response = await app.request(`http://localhost/?query=${encodeURIComponent(query)}`);
      assert.equal(response.status, 200);
      return await response.json() as Awaited<ReturnType<AssetLibraryService['listAssets']>>;
    };

    const byLegacyFilename = await list('OPEND-6588-beach-02.png');
    assert.equal(byLegacyFilename.total, 1);
    assert.deepEqual(byLegacyFilename.assets.map(asset => asset.id), ['img-2']);

    const renamedByDisplayName = await list('Summer Beach Sunset 01.png');
    assert.equal(renamedByDisplayName.total, 1);
    assert.deepEqual(renamedByDisplayName.assets.map(asset => asset.id), ['img-1']);

    const suffixMiss = await list('Beach Sunset 01.png');
    assert.equal(suffixMiss.total, 0);
    assert.deepEqual(suffixMiss.assets, []);

    // Real chat attachment named media.png matches exclusively, while library uploads with synthetic media.png storage names do not.
    const realMediaAttachmentHit = await list('media.png');
    assert.equal(realMediaAttachmentHit.total, 1);
    assert.deepEqual(realMediaAttachmentHit.assets.map(asset => asset.id), ['img-5']);

    const syntheticKeywordOnlyRealMedia = await list('media');
    assert.equal(syntheticKeywordOnlyRealMedia.total, 1);
    assert.deepEqual(syntheticKeywordOnlyRealMedia.assets.map(asset => asset.id), ['img-5']);

    const nfcAgainstNfdHit = await list('CAF\u00c9 BANNER 01.PNG');
    assert.equal(nfcAgainstNfdHit.total, 1);
    assert.deepEqual(nfcAgainstNfdHit.assets.map(asset => asset.id), ['img-3']);

    const nfcKeywordHit = await list('Caf\u00e9');
    assert.equal(nfcKeywordHit.total, 1);
    assert.deepEqual(nfcKeywordHit.assets.map(asset => asset.id), ['img-3']);

    const gameFilenameHit = await list('hero-sprite.png');
    assert.equal(gameFilenameHit.total, 1);
    assert.deepEqual(gameFilenameHit.assets.map(asset => asset.id), ['img-4']);

    const ogaExactHit = await list('theme.oga');
    assert.equal(ogaExactHit.total, 1);
    assert.deepEqual(ogaExactHit.assets.map(asset => asset.id), ['aud-1']);

    const noMatch = await list('OPEND-6588-missing-99.png');
    assert.equal(noMatch.total, 0);
    assert.deepEqual(noMatch.assets, []);
  });

  it('answers HEAD from PG metadata and streams files through the api after the access check (no presigned URLs)', async () => {
    const storage = new MemoryStorage();
    const library = new FakeLibraryFileStore();
    const legacyBytes = Buffer.from('legacy-png-bytes-0123456789');
    await storage.putObject(workspaceBlobKey(WID_A, SHA_A), legacyBytes, 'image/png');
    const thumbKey = thumbnailKey(WID_A, SHA_A, 'w320');
    await storage.putObject(thumbKey, Buffer.from('jpeg-thumb'), 'image/jpeg');
    const shelfBytes = Buffer.from('shelf-video-bytes-abcdefghijklmnopqrstuvwxyz');
    const location = library.seed('game-project', 'assets/clip.mp4', shelfBytes, 'video/mp4');

    const legacyRow = {
      assetTrashed: false, versionId: VID_A, assetId: AID_A, filename: '英雄 hero.png', mimeType: 'image/png',
      sizeBytes: legacyBytes.byteLength, sha256: SHA_A, blobMetadata: { width: 1920, height: 1080 },
    };
    const shelfRow = {
      assetTrashed: false, versionId: VID_A, assetId: AID_A, filename: 'clip.mp4', mimeType: 'video/mp4',
      sizeBytes: shelfBytes.byteLength, sha256: SHA_A, blobMetadata: null,
      shelfProjectId: location.projectId, shelfPath: location.path, shelfRevision: location.revision, shelfEtag: location.etag,
    };
    const svgRow = { ...legacyRow, filename: 'icon.svg', mimeType: 'image/svg+xml' };
    const goneRow = { ...shelfRow, shelfPath: 'assets/deleted.mp4' };

    const { db } = createScriptedDb({
      selectQueue: [[legacyRow], [legacyRow], [legacyRow], [shelfRow], [shelfRow], [svgRow], [goneRow], [legacyRow]],
    });
    const enqueued: Array<{ name: string; payload: unknown }> = [];
    const assetService = new AssetLibraryService({
      db, storage, library, queues: { enqueueMediaIngest: async (name, payload) => { enqueued.push({ name, payload }); return {} as never; } },
    });
    const app = createAssetRoutes({ assetService, getAuth: () => authFor() });
    const fileUrl = `http://localhost/${AID_A}/versions/${VID_A}/file`;

    // HEAD answers from PG metadata without reading the file.
    const headRes = await app.request(fileUrl, { method: 'HEAD' });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get('content-type'), 'image/png');
    assert.equal(headRes.headers.get('content-length'), String(legacyBytes.byteLength));
    assert.equal(headRes.headers.get('accept-ranges'), 'bytes');
    assert.equal(headRes.headers.get('etag'), `"sha256:${SHA_A}"`);
    assert.equal(storage.presignedGets.length, 0);

    // A download streams the bytes with an attachment disposition, an RFC 5987 name and no caching.
    const downloadRes = await app.request(`${fileUrl}?download=1`);
    assert.equal(downloadRes.status, 200);
    assert.deepEqual(Buffer.from(await downloadRes.arrayBuffer()), legacyBytes);
    const disposition = downloadRes.headers.get('content-disposition') ?? '';
    assert.match(disposition, /^attachment; filename="__ hero\.png"; filename\*=UTF-8''/);
    assert.ok(disposition.includes(encodeURIComponent('英雄 hero.png')));
    assert.equal(downloadRes.headers.get('cache-control'), 'private, no-store');
    assert.equal(downloadRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(downloadRes.headers.get('content-security-policy'), null);

    // Media opens inline; a legacy S3 version serves a byte range.
    const legacyRange = await app.request(fileUrl, { headers: { Range: 'bytes=0-5' } });
    assert.equal(legacyRange.status, 206);
    assert.match(legacyRange.headers.get('content-disposition') ?? '', /^inline;/);
    assert.equal(legacyRange.headers.get('content-range'), `bytes 0-5/${legacyBytes.byteLength}`);
    assert.equal(Buffer.from(await legacyRange.arrayBuffer()).toString(), 'legacy');
    // Each read of a version still in S3 queues its lazy move to Shelf (the queue keeps one job per version).
    assert.deepEqual(enqueued, [
      { name: 'library_move', payload: { workspaceId: WID_A, versionId: VID_A } },
      { name: 'library_move', payload: { workspaceId: WID_A, versionId: VID_A } },
    ]);

    // A Shelf version is read from its pinned revision, whole or by range.
    const shelfRes = await app.request(fileUrl);
    assert.equal(shelfRes.status, 200);
    assert.deepEqual(Buffer.from(await shelfRes.arrayBuffer()), shelfBytes);
    const shelfRange = await app.request(fileUrl, { headers: { Range: 'bytes=6-10' } });
    assert.equal(shelfRange.status, 206);
    assert.equal(shelfRange.headers.get('content-length'), '5');
    assert.equal(Buffer.from(await shelfRange.arrayBuffer()).toString(), 'video');
    assert.equal(storage.presignedGets.length, 0);

    // An SVG never runs scripts in the app origin.
    const svgRes = await app.request(fileUrl);
    assert.equal(svgRes.headers.get('content-security-policy'), 'sandbox');
    await svgRes.arrayBuffer();

    // A file Shelf no longer has is 404 file_gone.
    const goneRes = await app.request(fileUrl);
    assert.equal(goneRes.status, 404);
    assert.match(await goneRes.text(), /ASSET_VERSION_UNAVAILABLE/);

    // The thumbnail streams from S3 after the same check and allows private revalidated caching.
    const thumbRes = await app.request(`http://localhost/${AID_A}/versions/${VID_A}/thumbnail`);
    assert.equal(thumbRes.status, 200);
    assert.equal(thumbRes.headers.get('content-type'), 'image/jpeg');
    assert.equal(thumbRes.headers.get('cache-control'), 'private, no-cache');
    assert.equal(thumbRes.headers.get('vary'), 'Cookie, Authorization');
    assert.equal(Buffer.from(await thumbRes.arrayBuffer()).toString(), 'jpeg-thumb');
    assert.equal(storage.presignedGets.length, 0);
    // The SVG read is another version still in S3; Shelf reads and thumbnails queue no move.
    assert.equal(enqueued.length, 3);
    assert.ok(enqueued.every((job) => job.name === 'library_move'));
  });

  it('generates alpha-preserving WebP thumbnails inline on cold miss, hits S3 in one GET, and revalidates 304 only after auth', async () => {
    const storage = new MemoryStorage();
    const library = new FakeLibraryFileStore();
    // 1024x1024 RGBA PNG with transparent corner so both downscaling and alpha preservation are verified.
    const width = 1024;
    const height = 1024;
    const raw = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const offset = (y * width + x) * 4;
        raw[offset] = (x * 7 + y * 3) & 255;
        raw[offset + 1] = (x * 5 + y * 11) & 255;
        raw[offset + 2] = (x * 13 + y * 2) & 255;
        raw[offset + 3] = x < 256 && y < 256 ? 0 : 255;
      }
    }
    const pngBytes = await sharp(raw, { raw: { width, height, channels: 4 } }).png({ compressionLevel: 1 }).toBuffer();
    const pngSha = createHash('sha256').update(pngBytes).digest('hex');
    const shelfLoc = await library.put({
      workspaceId: WID_A,
      assetId: AID_A,
      versionId: VID_A,
      filename: 'cutout.png',
      body: pngBytes,
      contentType: 'image/png',
    });

    let shelfReads = 0;
    const originalRead = library.read.bind(library);
    library.read = (loc, range) => {
      shelfReads += 1;
      return originalRead(loc, range);
    };

    let headCalls = 0;
    let getStreamCalls = 0;
    const originalHead = storage.headObject.bind(storage);
    storage.headObject = async (key) => {
      headCalls += 1;
      return originalHead(key);
    };
    const originalGetStream = storage.getObjectStream.bind(storage);
    storage.getObjectStream = async (key, range) => {
      getStreamCalls += 1;
      return originalGetStream(key, range);
    };

    const metadataRow = {
      assetTrashed: false,
      versionId: VID_A,
      assetId: AID_A,
      filename: 'cutout.png',
      mimeType: 'image/png',
      sizeBytes: pngBytes.byteLength,
      sha256: pngSha,
      blobMetadata: null,
      shelfProjectId: shelfLoc.projectId,
      shelfPath: shelfLoc.path,
      shelfRevision: shelfLoc.revision,
      shelfEtag: shelfLoc.etag,
    };
    const { db } = createScriptedDb({
      selectQueue: [
        ...Array.from({ length: 6 }, () => [metadataRow]),
        [{ ...metadataRow, filename: 'clip.mp3', mimeType: 'audio/mpeg', sha256: 'b'.repeat(64) }],
      ],
    });
    const enqueued: string[] = [];
    let currentAuth: AuthContext | undefined = authFor();
    const assetService = new AssetLibraryService({
      db,
      storage,
      library,
      queues: { enqueueMediaIngest: async (name) => { enqueued.push(name); return {} as never; } },
    });
    const app = createAssetRoutes({ assetService, getAuth: () => currentAuth });
    const thumbUrl = `http://localhost/${AID_A}/versions/${VID_A}/thumbnail?spec=w640_webp`;
    const fileUrl = `http://localhost/${AID_A}/versions/${VID_A}/file`;

    // 1. Two concurrent cold misses share one Shelf read and one inline sharp render, then write through to S3.
    const [coldA, coldB] = await Promise.all([app.request(thumbUrl), app.request(thumbUrl)]);
    assert.equal(coldA.status, 200);
    assert.equal(coldB.status, 200);
    const webpA = Buffer.from(await coldA.arrayBuffer());
    const webpB = Buffer.from(await coldB.arrayBuffer());
    assert.deepEqual(webpA, webpB);
    assert.equal(coldA.headers.get('content-type'), 'image/webp');
    assert.equal(coldA.headers.get('cache-control'), 'private, no-cache');
    assert.equal(coldA.headers.get('vary'), 'Cookie, Authorization');
    const thumbEtag = coldA.headers.get('etag');
    assert.equal(thumbEtag, `"thumb:w640_webp:${pngSha}"`);
    assert.equal(shelfReads, 1, 'Concurrent cold misses for the same thumbnail must deduplicate Shelf reads');
    assert.equal(enqueued.length, 0, 'Successful inline thumbnail generation must not enqueue redundant worker jobs');
    assert.ok(webpA.byteLength < pngBytes.byteLength / 5, 'WebP thumbnail must be dramatically smaller than raw PNG');
    const webpMeta = await sharp(webpA).metadata();
    assert.equal(webpMeta.format, 'webp');
    assert.equal(webpMeta.width, 640);
    assert.equal(webpMeta.hasAlpha, true, 'WebP thumbnail must preserve alpha transparency');
    const expectedS3Key = thumbnailKey(WID_A, pngSha, 'w640_webp');
    assert.ok(expectedS3Key.endsWith('/w640_webp.webp'));
    assert.ok(storage.objects.has(expectedS3Key));

    // 2. Subsequent cold-browser GET hits S3 directly in 1 GET without calling headObject or Shelf.
    headCalls = 0;
    getStreamCalls = 0;
    shelfReads = 0;
    const warmS3 = await app.request(thumbUrl);
    assert.equal(warmS3.status, 200);
    assert.equal(warmS3.headers.get('content-type'), 'image/webp');
    assert.equal(warmS3.headers.get('etag'), thumbEtag);
    assert.deepEqual(Buffer.from(await warmS3.arrayBuffer()), webpA);
    assert.equal(headCalls, 0);
    assert.equal(getStreamCalls, 1);
    assert.equal(shelfReads, 0);

    // 3. Matching If-None-Match returns 304 with zero S3 and Shelf reads on both /thumbnail and inline /file.
    getStreamCalls = 0;
    const thumb304 = await app.request(thumbUrl, { headers: { 'If-None-Match': thumbEtag! } });
    assert.equal(thumb304.status, 304);
    assert.equal(thumb304.headers.get('etag'), thumbEtag);
    assert.equal(thumb304.headers.get('cache-control'), 'private, no-cache');
    assert.equal(thumb304.headers.get('vary'), 'Cookie, Authorization');
    assert.equal(await thumb304.text(), '');
    assert.equal(getStreamCalls, 0);
    assert.equal(shelfReads, 0);

    const file304 = await app.request(fileUrl, { headers: { 'If-None-Match': `"sha256:${pngSha}"` } });
    assert.equal(file304.status, 304);
    assert.equal(file304.headers.get('cache-control'), 'private, no-cache');
    assert.equal(shelfReads, 0);

    // Explicit downloads never return 304 and stay private, no-store.
    const dl = await app.request(`${fileUrl}?download=1`, { headers: { 'If-None-Match': `"sha256:${pngSha}"` } });
    assert.equal(dl.status, 200);
    assert.equal(dl.headers.get('cache-control'), 'private, no-store');
    await dl.arrayBuffer();

    // 4. Revoked auth MUST still return 401/403 even when the client sends a previously valid ETag (OPEND-6234).
    currentAuth = undefined;
    const revokedUnauth = await app.request(thumbUrl, { headers: { 'If-None-Match': thumbEtag! } });
    assert.equal(revokedUnauth.status, 401);
    currentAuth = authFor({ scopes: ['projects:read'] });
    const revokedScope = await app.request(thumbUrl, { headers: { 'If-None-Match': thumbEtag! } });
    assert.equal(revokedScope.status, 403);

    // 5. Wildcard If-None-Match: * must not fake 304 for a non-thumbnailable audio asset.
    currentAuth = authFor();
    const audioWildcard = await app.request(thumbUrl, { headers: { 'If-None-Match': '*' } });
    assert.equal(audioWildcard.status, 404);
  });

  it('fails fast on Shelf outages/404, reuses prefetched source bytes on decode error, and enforces inline thumbnail concurrency bounds', async () => {
    const storage = new MemoryStorage();
    const library = new FakeLibraryFileStore();
    const enqueued: string[] = [];

    // 1. Missing Shelf file (404) fails fast without duplicate Shelf read or doomed worker enqueue.
    const goneLoc = { projectId: 'proj-gone', path: 'missing.png', revision: 'rev-1', etag: 'e1', size: 128 };
    let shelfReads = 0;
    const origRead = library.read.bind(library);
    library.read = (loc, range) => {
      shelfReads += 1;
      return origRead(loc, range);
    };
    const corruptBytes = Buffer.from('not-a-valid-png-payload');
    const corruptSha = createHash('sha256').update(corruptBytes).digest('hex');
    const corruptLoc = await library.put({
      workspaceId: WID_A,
      assetId: AID_A,
      versionId: VID_A,
      filename: 'corrupt.png',
      body: corruptBytes,
      contentType: 'image/png',
    });

    const goneRow = {
      assetTrashed: false,
      versionId: VID_A,
      assetId: AID_A,
      filename: 'missing.png',
      mimeType: 'image/png',
      sizeBytes: 128,
      sha256: 'c'.repeat(64),
      blobMetadata: null,
      shelfProjectId: goneLoc.projectId,
      shelfPath: goneLoc.path,
      shelfRevision: goneLoc.revision,
      shelfEtag: goneLoc.etag,
    };
    const corruptRow = {
      ...goneRow,
      filename: 'corrupt.png',
      sizeBytes: corruptBytes.byteLength,
      sha256: corruptSha,
      shelfProjectId: corruptLoc.projectId,
      shelfPath: corruptLoc.path,
      shelfRevision: corruptLoc.revision,
      shelfEtag: corruptLoc.etag,
    };
    const { db } = createScriptedDb({ selectQueue: [[goneRow], [corruptRow]] });
    const assetService = new AssetLibraryService({
      db,
      storage,
      library,
      queues: { enqueueMediaIngest: async (name) => { enqueued.push(name); return {} as never; } },
    });
    const app = createAssetRoutes({ assetService, getAuth: () => authFor() });
    const thumbUrl = `http://localhost/${AID_A}/versions/${VID_A}/thumbnail?spec=w640_webp`;

    const goneRes = await app.request(thumbUrl);
    assert.equal(goneRes.status, 404);
    assert.equal(shelfReads, 1, 'Missing Shelf file must fail fast without a second read');
    assert.equal(enqueued.length, 0, 'Missing Shelf file must not enqueue a doomed thumbnail job');

    // 2. Unrenderable PNG reuses prefetched source bytes for the fallback body (1 Shelf read, not 2).
    shelfReads = 0;
    const corruptRes = await app.request(thumbUrl);
    assert.equal(corruptRes.status, 200);
    assert.equal(corruptRes.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(Buffer.from(await corruptRes.arrayBuffer()), corruptBytes);
    assert.equal(shelfReads, 1, 'Fallback response must reuse prefetched bytes instead of re-reading Shelf');

    // 3a. 6 concurrent cold misses (within 3 active + 6 waiters) stay strictly <= 3 concurrent inline reads with 0 worker fallback.
    const pngBytes = await sharp({
      create: { width: 64, height: 64, channels: 4, background: { r: 20, g: 80, b: 140, alpha: 1 } },
    }).png().toBuffer();
    const makeBurstRows = (prefix: string, count: number) => {
      const rows = [];
      const locs = new Map<string, Buffer>();
      for (let i = 0; i < count; i++) {
        const uniquePng = Buffer.concat([pngBytes, Buffer.from(`${prefix}-${i}`)]);
        const sha = createHash('sha256').update(uniquePng).digest('hex');
        const locPath = `${prefix}-${i}.png`;
        locs.set(locPath, uniquePng);
        rows.push({
          assetTrashed: false,
          versionId: VID_A,
          assetId: AID_A,
          filename: locPath,
          mimeType: 'image/png',
          sizeBytes: uniquePng.byteLength,
          sha256: sha,
          blobMetadata: null,
          shelfProjectId: `proj-${prefix}`,
          shelfPath: locPath,
          shelfRevision: 'rev-1',
          shelfEtag: `etag-${i}`,
        });
      }
      return { rows, locs };
    };

    const runBurst = async (prefix: string, count: number) => {
      const { rows, locs } = makeBurstRows(prefix, count);
      let activeReads = 0;
      let maxActiveReads = 0;
      const releaseGates: Array<() => void> = [];
      const burstLibrary = {
        put: library.put.bind(library),
        remove: library.remove.bind(library),
        async *read(loc: { path: string }) {
          activeReads += 1;
          if (activeReads > maxActiveReads) maxActiveReads = activeReads;
          await new Promise<void>((resolve) => {
            releaseGates.push(resolve);
          });
          try {
            yield locs.get(loc.path)!;
          } finally {
            activeReads -= 1;
          }
        },
      };
      const burstEnqueued: string[] = [];
      const { db: burstDb } = createScriptedDb({ selectQueue: rows.map((r) => [r]) });
      const burstService = new AssetLibraryService({
        db: burstDb,
        storage: new MemoryStorage(),
        library: burstLibrary,
        queues: { enqueueMediaIngest: async (name) => { burstEnqueued.push(name); return {} as never; } },
      });
      const burstApp = createAssetRoutes({ assetService: burstService, getAuth: () => authFor() });
      const pending = Array.from({ length: count }, () => burstApp.request(thumbUrl));
      const drainTimer = setInterval(() => {
        if (releaseGates.length > 0) releaseGates.shift()!();
      }, 5);
      try {
        const responses = await Promise.all(pending);
        for (const r of responses) {
          assert.equal(r.status, 200);
          await r.arrayBuffer();
        }
        return { maxActiveReads, enqueuedCount: burstEnqueued.length };
      } finally {
        clearInterval(drainTimer);
      }
    };

    const bounded = await runBurst('bounded', 6);
    assert.ok(
      bounded.maxActiveReads <= MAX_INLINE_THUMBNAIL_CONCURRENCY,
      `Expected peak inline concurrency <= ${MAX_INLINE_THUMBNAIL_CONCURRENCY}, got ${bounded.maxActiveReads}`,
    );
    assert.equal(bounded.enqueuedCount, 0);

    // 3b. Requests above active + waiter capacity shed excess work to worker-media + original stream.
    const burstTotal = MAX_INLINE_THUMBNAIL_CONCURRENCY + MAX_INLINE_THUMBNAIL_WAITERS + 3;
    const shed = await runBurst('shed', burstTotal);
    assert.ok(shed.enqueuedCount >= 3, `Expected >=3 shed requests enqueued to worker, got ${shed.enqueuedCount}`);

    // 4. An image exceeding the 16 Mi pixel inline cap (e.g. 5000x4000 flat PNG < 1 MiB) sheds cleanly to worker-media
    // without re-reading Shelf or crashing the API process.
    const hugeFlatPng = await sharp({
      create: { width: 5000, height: 4000, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } },
    }).png({ compressionLevel: 9 }).toBuffer();
    const hugeSha = createHash('sha256').update(hugeFlatPng).digest('hex');
    const hugeLoc = await library.put({
      workspaceId: WID_A,
      assetId: AID_A,
      versionId: VID_A,
      filename: 'huge-flat.png',
      body: hugeFlatPng,
      contentType: 'image/png',
    });
    const hugeRow = {
      ...goneRow,
      filename: 'huge-flat.png',
      sizeBytes: hugeFlatPng.byteLength,
      sha256: hugeSha,
      shelfProjectId: hugeLoc.projectId,
      shelfPath: hugeLoc.path,
      shelfRevision: hugeLoc.revision,
      shelfEtag: hugeLoc.etag,
    };
    const hugeEnqueued: string[] = [];
    shelfReads = 0;
    const { db: hugeDb } = createScriptedDb({ selectQueue: [[hugeRow]] });
    const hugeService = new AssetLibraryService({
      db: hugeDb,
      storage: new MemoryStorage(),
      library,
      queues: { enqueueMediaIngest: async (name) => { hugeEnqueued.push(name); return {} as never; } },
    });
    const hugeApp = createAssetRoutes({ assetService: hugeService, getAuth: () => authFor() });
    const hugeRes = await hugeApp.request(thumbUrl);
    assert.equal(hugeRes.status, 200);
    assert.equal(hugeRes.headers.get('content-type'), 'image/png');
    assert.equal(hugeRes.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(Buffer.from(await hugeRes.arrayBuffer()), hugeFlatPng);
    assert.equal(shelfReads, 1, 'Over-pixel-budget fallback must reuse prefetched bytes instead of re-reading Shelf');
    assert.deepEqual(hugeEnqueued, ['image_thumbnail']);
  });

  it('moves a version still in S3 to Shelf before handing it to an Agent turn, and not from the thumbnail fallback', async () => {
    const storage = new MemoryStorage();
    const library = new FakeLibraryFileStore();
    const bytes = Buffer.from('legacy-attachment-bytes');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await storage.putObject(workspaceBlobKey(WID_A, sha256), bytes, 'image/png');
    const metadataRow = {
      assetTrashed: false, versionId: VID_A, assetId: AID_A, filename: 'hero.png', mimeType: 'image/png',
      sizeBytes: bytes.byteLength, sha256, blobMetadata: null,
    };
    const movableRow = {
      id: VID_A, workspaceId: WID_A, assetId: AID_A, filename: 'hero.png', mimeType: 'image/png', sizeBytes: bytes.byteLength, sha256,
      shelfProjectId: null, shelfPath: null, shelfRevision: null, shelfEtag: null,
    };
    const { db, ops } = createScriptedDb({
      selectQueue: [[metadataRow], [movableRow], [metadataRow], [metadataRow]],
      updateImpl: (table) => (table === assetVersions ? [{ id: VID_A }] : [{ sha256 }]),
    });
    const enqueued: string[] = [];
    const assetService = new AssetLibraryService({
      db, storage, library, queues: { enqueueMediaIngest: async (name) => { enqueued.push(name); return {} as never; } },
    });

    const file = await assetService.getAssetVersionShelfFile({ workspaceId: WID_A, userId: authFor().userId }, { assetId: AID_A, versionId: VID_A });
    assert.equal(file.location.path, `${AID_A}/${VID_A}/hero.png`);
    assert.deepEqual(library.bytesAt(file.location.path), bytes);
    assert.ok(ops.some((op) => op.op === 'update' && op.table === assetVersions));

    // An image without a thumbnail yet falls back to its original file without queueing a move.
    const thumb = await assetService.openAssetThumbnail(authFor(), { assetId: AID_A, versionId: VID_A });
    assert.equal(thumb.cached, false);
    assert.deepEqual(enqueued, ['image_thumbnail']);
  });

  it('builds download headers for names cut inside a surrogate pair or holding a lone surrogate', async () => {
    const storage = new MemoryStorage();
    const bytes = Buffer.from('png');
    await storage.putObject(workspaceBlobKey(WID_A, SHA_A), bytes, 'image/png');
    const row = (filename: string) => ({
      assetTrashed: false, versionId: VID_A, assetId: AID_A, filename, mimeType: 'image/png', sizeBytes: bytes.byteLength, sha256: SHA_A, blobMetadata: null,
    });
    const straddling = `${'a'.repeat(179)}😀.png`;
    const lone = 'hero\uD800.png';
    const { db } = createScriptedDb({ selectQueue: [[row(straddling)], [row(lone)]] });
    const assetService = new AssetLibraryService({ db, storage, queues: { enqueueMediaIngest: async () => ({}) as never } });
    const app = createAssetRoutes({ assetService, getAuth: () => authFor() });
    const fileUrl = `http://localhost/${AID_A}/versions/${VID_A}/file?download=1`;

    const cut = await app.request(fileUrl);
    assert.equal(cut.status, 200);
    assert.ok(cut.headers.get('content-disposition')?.endsWith(`filename*=UTF-8''${'a'.repeat(179)}${encodeURIComponent('😀')}`));
    await cut.arrayBuffer();
    const repaired = await app.request(fileUrl);
    assert.equal(repaired.status, 200);
    assert.match(repaired.headers.get('content-disposition') ?? '', new RegExp(`filename\\*=UTF-8''hero${encodeURIComponent('\uFFFD')}\\.png$`));
    await repaired.arrayBuffer();
  });

  it('checks retained index jobs against their original payload and current mount before reading the library', async () => {
    const original = {
      workspaceId: WID_A, projectId: 'storage', source: 'game' as const, gameId: 'game-a',
      path: 'assets/hero.png', size: 10, etag: 'original', revision: 'r1',
    };
    const id = buildShelfIndexJobId(WID_A, original.projectId, original.path, original.etag, original.revision);
    let data = original;
    const queues = Object.assign(Object.create(QueueService.prototype), {
      mediaIngest: { getJob: async (key: string) => key === id || key === 'shelfidx__' + '0'.repeat(64) ? {
        name: 'shelf_index', data, getState: async () => 'completed',
        returnvalue: { status: 'skipped', reason: 'superseded' },
      } : undefined },
    }) as QueueService;
    const { db } = createScriptedDb({ selectQueue: [[{
      path: original.path, etag: 'new', createdAt: new Date(), assetId: AID_A, versionId: VID_A,
    }]] });
    const service = new AssetLibraryService({ db, storage: new MemoryStorage(), queues });
    const input = {
      workspaceId: WID_A, projectId: original.projectId, source: 'game' as const,
      game: { id: original.gameId, title: 'Renamed' }, revision: 'r2', files: [], checkPath: original.path, checkJobId: id,
    };
    assert.deepEqual(await service.indexShelfFiles(input), {
      queued: 0, receipts: [{ path: original.path, status: 'failed', reason: 'version_unavailable' }],
    });
    for (const change of [
      { workspaceId: WID_B }, { projectId: 'other' }, { checkPath: 'assets/other.png' },
      { game: { ...input.game, id: 'game-b' } }, { source: 'generated' as const },
      { checkJobId: 'invalid' }, { checkJobId: 'shelfidx__' + '0'.repeat(64) },
    ]) {
      await assert.rejects(service.indexShelfFiles({ ...input, ...change }), /does not match/);
    }
    data = { ...original, revision: 'tampered' };
    await assert.rejects(service.indexShelfFiles(input), /does not match/);
  });

  it('binds expired receipts to the original Shelf content across rollback, replacement and deletion', async () => {
    const path = 'assets/hero.png';
    const jobId = buildShelfIndexJobId(WID_A, 'storage', path, 'a', 'r1');
    const input = {
      workspaceId: WID_A, projectId: 'storage', revision: 'r2', files: [], source: 'game' as const,
      game: { id: 'game-a', title: 'Game' }, checkPath: path, checkJobId: jobId,
    };
    const a = { path, etag: 'a', revision: 'r1', assetId: AID_A, versionId: VID_A, createdAt: new Date(1) };
    const b = { ...a, etag: 'b', revision: 'r2', versionId: JID_A, createdAt: new Date(2) };
    const run = async (rows: unknown[], revision = 'r2', tombstone?: string, id = jobId) => {
      const { db } = createScriptedDb({ selectQueue: [rows, tombstone ? [{ etag: tombstone }] : []] });
      const service = new AssetLibraryService({
        db, storage: new MemoryStorage(),
        queues: {
          shelfIndexPayload: async () => undefined,
          enqueueMediaIngest: async () => assert.fail('expired checks never enqueue'),
        },
      });
      const result = await service.indexShelfFiles({ ...input, revision, checkJobId: id });
      assert.equal(result.queued, 0);
      return result.receipts[0];
    };
    const confirmed = { path, status: 'confirmed', assetId: AID_A, versionId: VID_A };
    const failed = { path, status: 'failed', reason: 'version_unavailable' };
    const pending = { path, status: 'pending', jobId };
    assert.deepEqual(await run([a, { ...b, assetId: null }]), confirmed);
    assert.deepEqual(await run([{ ...a, assetId: null }, b]), failed);
    assert.deepEqual(await run([b]), pending);
    assert.deepEqual(await run([b], 'r1', 'a'), failed);
    assert.deepEqual(await run([], 'r2', 'a'), pending);
    assert.deepEqual(await run([], 'r1', 'b'), pending);
    for (const id of [
      buildShelfIndexJobId(WID_B, 'storage', path, 'a', 'r1'),
      buildShelfIndexJobId(WID_A, 'other', path, 'a', 'r1'),
      buildShelfIndexJobId(WID_A, 'storage', 'assets/other.png', 'a', 'r1'),
      'shelfidx__' + '0'.repeat(64),
    ]) {
      assert.deepEqual(await run([a], 'r1', 'a', id), { ...pending, jobId: id });
    }
  });

  it('ends a replaced Shelf receipt only when the completed job and the active version prove replacement', async () => {
    const data = {
      workspaceId: WID_A, projectId: 'outputs', source: 'generated' as const, path: 'assets/hero.png',
      size: 10, etag: 'original', revision: 'r1',
    };
    const id = buildShelfIndexJobId(WID_A, data.projectId, data.path, data.etag, data.revision);
    const input = { ...data, revision: 'r2', files: [], checkJobId: id, checkPath: data.path };
    const old = { path: data.path, etag: data.etag, createdAt: new Date(1), assetId: null, versionId: VID_A, versionAssetId: AID_A };
    const next = { path: data.path, etag: 'replacement', createdAt: new Date(2), assetId: AID_A, versionId: JID_A };
    const indexed = { status: 'indexed', assetId: AID_A, versionId: VID_A };
    const pending = { path: data.path, status: 'pending', jobId: id };
    const unavailable = { path: data.path, status: 'failed', reason: 'version_unavailable' };
    const run = async (rows: unknown[], state: string, returnvalue: unknown, deleted?: string) => {
      const tombstones = deleted ? [{ etag: deleted }] : [];
      const queues = Object.assign(Object.create(QueueService.prototype), {
        mediaIngest: { getJob: async (key: string) => {
          assert.equal(key, id);
          return { name: 'shelf_index', data, getState: async () => state, returnvalue };
        } },
        enqueueMediaIngest: async () => assert.fail('a receipt check must not enqueue'),
      }) as QueueService;
      const check = async () => {
        const { db } = createScriptedDb({ selectQueue: [rows, tombstones] });
        Object.assign(db, { execute: async () => {} });
        const service = new AssetLibraryService({ db, storage: new MemoryStorage(), queues });
        await assert.rejects(service.indexShelfFiles({ ...input, workspaceId: WID_B }), /does not match/);
        return service.indexShelfFiles(input);
      };
      const result = await check();
      assert.equal(result.queued, 0);
      assert.deepEqual(await check(), result);
      return result.receipts[0];
    };
    for (const state of ['waiting', 'active', 'delayed']) {
      assert.deepEqual(await run([old, next], state, indexed), pending);
    }
    const restored = { ...old, assetId: AID_A };
    for (const etag of [next.etag, old.etag]) {
      assert.deepEqual(await run([restored, { ...next, etag, assetId: null }], 'completed', indexed), {
        path: data.path, status: 'confirmed', assetId: AID_A, versionId: VID_A,
      });
    }
    for (const result of [indexed, { ...indexed, status: 'skipped', reason: 'unchanged' }]) {
      assert.deepEqual(await run([], 'completed', result, old.etag), unavailable);
      assert.deepEqual(await run([next], 'completed', result, old.etag), unavailable);
      assert.deepEqual(await run([], 'completed', result, next.etag), pending);
      assert.deepEqual(await run([], 'active', result, old.etag), pending);
    }
    assert.deepEqual(await run([], 'completed', indexed), pending);
    assert.deepEqual(await run([next], 'completed', indexed), pending);
    assert.deepEqual(await run([{ ...old, versionAssetId: PID_A }, next], 'completed', indexed), pending);
    assert.deepEqual(await run([old, { ...next, etag: null }], 'completed', indexed), pending);
    assert.deepEqual(await run([old, { ...next, assetId: null }], 'completed', indexed), pending);
    assert.deepEqual(await run([old, next], 'completed', { status: 'indexed' }), pending);
    assert.deepEqual(await run([old, next], 'completed', { ...indexed, assetId: PID_A }), pending);
    assert.deepEqual(await run([old, next], 'completed', { ...indexed, versionId: PID_A }), pending);
    assert.deepEqual(await run([old, { ...next, etag: old.etag }], 'completed', indexed), {
      path: data.path, status: 'confirmed', assetId: AID_A, versionId: next.versionId,
    });
    assert.deepEqual(await run([old, next], 'completed', indexed), unavailable);
    assert.deepEqual(await run([old, next], 'completed', { ...indexed, status: 'skipped', reason: 'unchanged' }), unavailable);
  });

  it('counts only new files in a batch that includes retained jobs', async () => {
    const { db } = createScriptedDb({});
    const files = ['failed', 'stale', 'waiting', 'fresh'].map(name => ({ path: 'assets/' + name + '.png', size: 1, etag: name }));
    const ids = files.map(file => buildShelfIndexJobId(WID_A, 'storage', file.path, file.etag, 'r1'));
    const queued: string[] = [];
    const service = new AssetLibraryService({
      db, storage: new MemoryStorage(), queues: {
        shelfIndexState: async id => (['worker_failed', 'version_unavailable', 'pending', undefined] as const)[ids.indexOf(id)],
        enqueueMediaIngest: async (_, payload) => { queued.push((payload as { path: string }).path); return {} as never; },
      },
    });
    const result = await service.indexShelfFiles({ workspaceId: WID_A, projectId: 'storage', source: 'game', revision: 'r1', files });
    assert.deepEqual(queued, [files[3].path]);
    assert.deepEqual(result, { queued: 1, receipts: [
      { path: files[0].path, status: 'failed', reason: 'worker_failed' },
      { path: files[1].path, status: 'failed', reason: 'version_unavailable' },
      { path: files[2].path, status: 'pending', jobId: ids[2] },
      { path: files[3].path, status: 'pending', jobId: ids[3] },
    ] });
  });

  it('checks a retained Shelf job without enqueueing or trusting a missing library row', async () => {
    const { db } = createScriptedDb({});
    let locks = 0;
    Object.assign(db, { execute: async () => { locks++; } });
    const file = { path: 'assets/test.png', etag: 'e1', size: 10 };
    const checkJobId = buildShelfIndexJobId(WID_A, 'outputs', file.path, file.etag, 'r1');
    for (const state of [undefined, 'pending', 'deleted', 'not_media', 'worker_failed'] as const) {
      const service = new AssetLibraryService({
        db, storage: new MemoryStorage(),
        queues: {
          enqueueMediaIngest: async () => assert.fail('receipt checks must not enqueue'),
          shelfIndexState: async id => { assert.equal(id, checkJobId); return state; },
        },
      });
      const input = {
        workspaceId: WID_A, projectId: 'outputs', revision: 'r1', source: 'generated' as const, files: [file], checkJobId,
      };
      const expected = !state || state === 'pending'
        ? { path: file.path, status: 'pending', jobId: checkJobId }
        : { path: file.path, status: 'failed', reason: state };
      assert.deepEqual(await service.indexShelfFiles(input), { queued: 0, receipts: [expected] });
      await assert.rejects(service.indexShelfFiles({ ...input, projectId: 'other' }), /does not match/);
    }
    assert.equal(locks, 5, 'one locked lookup per valid generated receipt check');
  });

  it('indexes a game file again when it reverts to content indexed earlier', async () => {
    const known = [
      { path: 'assets/hero.png', etag: 'e1', createdAt: new Date('2026-12-01T00:00:00Z') },
      { path: 'assets/hero.png', etag: 'e2', createdAt: new Date('2026-12-02T00:00:00Z') },
      { path: 'assets/bg.png', etag: 'b1', assetId: AID_A, versionId: VID_A, createdAt: new Date('2026-12-01T00:00:00Z') },
    ];
    const { db } = createScriptedDb({ selectQueue: [known] });
    const enqueued: Array<{ path: string; etag: string }> = [];
    const assetService = new AssetLibraryService({
      db, storage: new MemoryStorage(),
      queues: { enqueueMediaIngest: async (_name, payload) => { enqueued.push(payload as { path: string; etag: string }); return {} as never; } },
    });
    const result = await assetService.indexShelfFiles({
      workspaceId: WID_A, projectId: 'game-project', revision: 'r3', source: 'game', game: { id: 'game-1', title: 'Space Run' },
      files: [{ path: 'assets/hero.png', etag: 'e1', size: 10 }, { path: 'assets/bg.png', etag: 'b1', size: 10 }],
    });
    assert.deepEqual(result, { queued: 1, receipts: [
      { path: 'assets/hero.png', status: 'pending', jobId: buildShelfIndexJobId(WID_A, 'game-project', 'assets/hero.png', 'e1', 'r3') },
      { path: 'assets/bg.png', status: 'confirmed', assetId: AID_A, versionId: VID_A },
    ] });
    assert.deepEqual(enqueued.map(({ path, etag }) => ({ path, etag })), [{ path: 'assets/hero.png', etag: 'e1' }]);
  });

  it('parses byte ranges and refuses unsatisfiable ones with 416', () => {
    assert.equal(parseByteRange(undefined, 100), null);
    assert.deepEqual(parseByteRange('bytes=10-19', 100), { start: 10, end: 19 });
    assert.deepEqual(parseByteRange('bytes=90-', 100), { start: 90, end: 99 });
    assert.deepEqual(parseByteRange('bytes=-10', 100), { start: 90, end: 99 });
    assert.deepEqual(parseByteRange('bytes=95-500', 100), { start: 95, end: 99 });
    assert.throws(() => parseByteRange('bytes=100-120', 100), (error: unknown) => {
      const cloud = error as CloudError;
      return cloud.status === 416 && (cloud.details as { contentRange?: string })?.contentRange === 'bytes */100';
    });
  });

  it('enforces scope and viewer RBAC boundaries on asset routes', async () => {
    const storage = new MemoryStorage();
    const { db } = createScriptedDb({});
    const assetService = new AssetLibraryService({
      db,
      storage,
      queues: { enqueueMediaIngest: async () => ({}) as never },
    });

    const viewerApp = createAssetRoutes({
      assetService,
      getAuth: () => authFor({ role: 'viewer' }),
    });
    const viewerRes = await viewerApp.request('http://localhost/uploads/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'a.png', mimeType: 'image/png', sizeBytes: 100 }),
    });
    assert.equal(viewerRes.status, 403);

    const restrictedPatApp = createAssetRoutes({
      assetService,
      getAuth: () => authFor({ role: 'owner', scopes: ['assets:read'] }),
    });
    const patRes = await restrictedPatApp.request('http://localhost/uploads/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'a.png', mimeType: 'image/png', sizeBytes: 100 }),
    });
    assert.equal(patRes.status, 403);
  });

  it('startExport freezes studio-manual-edits.json + studio-motion.json, enforces expectedRevision, streams SSE, and cancels', async () => {
    const storage = new MemoryStorage();
    const eventBus = new MemoryEventBus();
    const enqueuedRenders: Array<{ name: string; payload: unknown; options: unknown }> = [];
    const insertedVersionFiles: Array<Record<string, unknown>> = [];

    const projectRow = {
      id: PID_A,
      workspaceId: WID_A,
      sessionId: UID_A,
      artifactId: AID_A,
      title: 'Launch Film',
      revision: REV_1,
      currentVersionId: null,
      currentVersionNumber: 0,
      trashed: false,
      trashedAt: null,
      createdAt: new Date(),
      openedAt: new Date(),
      updatedAt: new Date(),
    };

    const liveProjectFiles = [
      {
        workspaceId: WID_A,
        projectId: PID_A,
        path: 'index.html',
        blobScope: 'workspace',
        sha256: SHA_A,
        sizeBytes: 512,
        mimeType: 'text/html',
        isText: true,
        updatedAt: new Date(),
      },
      {
        workspaceId: WID_A,
        projectId: PID_A,
        path: '.hyperframes/studio-manual-edits.json',
        blobScope: 'workspace',
        sha256: SHA_B,
        sizeBytes: 128,
        mimeType: 'application/json',
        isText: true,
        updatedAt: new Date(),
      },
      {
        workspaceId: WID_A,
        projectId: PID_A,
        path: '.hyperframes/studio-motion.json',
        blobScope: 'workspace',
        sha256: SHA_C,
        sizeBytes: 256,
        mimeType: 'application/json',
        isText: true,
        updatedAt: new Date(),
      },
    ];

    const { db } = createScriptedDb({
      selectQueue: [
        [projectRow], // lock project
        liveProjectFiles, // live project_files
      ],
      insertImpl(table, values) {
        if (table === projectVersionFiles) {
          insertedVersionFiles.push(...(values as Array<Record<string, unknown>>));
        }
        if (table === jobs) {
          return [{ ...(values as Record<string, unknown>), createdAt: new Date(), updatedAt: new Date() }];
        }
        return Array.isArray(values) ? values : [values];
      },
    });

    const exportService = new ExportService({
      db,
      storage,
      eventBus,
      queues: {
        enqueueRenderExport: async (name, payload, options) => {
          enqueuedRenders.push({ name, payload, options });
          return {} as never;
        },
        enqueueMediaIngest: async () => ({}) as never,
        renderExport: {
          getJob: async () => null,
        } as never,
      },
    });

    const started = await exportService.startExport(authFor(), PID_A, {
      expectedRevision: REV_1,
      format: 'mp4',
    });

    assert.equal(started.replayed, false);
    assert.deepEqual(started.includedStudioManifests.sort(), [
      '.hyperframes/studio-manual-edits.json',
      '.hyperframes/studio-motion.json',
    ]);
    assert.equal(insertedVersionFiles.length, 3);
    assert.equal(enqueuedRenders.length, 1);
    assert.equal(enqueuedRenders[0].name, 'export_render');
    assert.deepEqual(enqueuedRenders[0].options, { attempts: 1 });

    // Stale expectedRevision rejects with 409 REVISION_CONFLICT.
    const { db: staleDb } = createScriptedDb({ selectQueue: [[projectRow]] });
    const staleExportSvc = new ExportService({
      db: staleDb,
      storage,
      eventBus,
      queues: { enqueueRenderExport: async () => ({}) as never, enqueueMediaIngest: async () => ({}) as never, renderExport: { getJob: async () => null } as never },
    });
    await assert.rejects(
      () => staleExportSvc.startExport(authFor(), PID_A, { expectedRevision: REV_2 }),
      { code: 'REVISION_CONFLICT', status: 409 },
    );

    // Export routes: direct HEAD from PG metadata, 302 download, cancel publishing om:cancel:{jobId}, and SSE progress.
    const completedExportRow = {
      id: JID_A,
      workspaceId: WID_A,
      projectId: PID_A,
      kind: 'export_render',
      state: 'completed',
      stage: 'completed',
      progress: 100,
      versionId: VID_A,
      revision: REV_1,
      requestId: null,
      idempotencyKey: null,
      inputPayload: { outputName: 'launch-film.mp4', format: 'mp4', compositionPath: 'index.html' },
      resultJson: {
        s3Key: exportKey(WID_A, JID_A, 'launch-film.mp4'),
        outputName: 'launch-film.mp4',
        mimeType: 'video/mp4',
        bytes: 987_654,
        sha256: SHA_A,
      },
      errorCode: null,
      errorMessage: null,
      createdAt: new Date(),
      startedAt: new Date(),
      terminalAt: new Date(),
      deletedAt: null,
      updatedAt: new Date(),
    };

    const runningExportRow = {
      ...completedExportRow,
      state: 'running',
      stage: 'rendering',
      progress: 40,
      resultJson: null,
      terminalAt: null,
    };

    const { db: routeDb } = createScriptedDb({
      selectQueue: [
        [completedExportRow], // HEAD download
        [completedExportRow], // GET download
        [completedExportRow], // GET stream with range
        [runningExportRow], // cancel select
        [runningExportRow], // SSE initial getExport
        [runningExportRow], // SSE post-subscribe re-check
      ],
      updateImpl() {
        return [{ ...runningExportRow, state: 'cancelling', stage: 'cancelling' }];
      },
    });

    const routeExportSvc = new ExportService({
      db: routeDb,
      storage,
      eventBus,
      queues: { enqueueRenderExport: async () => ({}) as never, enqueueMediaIngest: async () => ({}) as never, renderExport: { getJob: async () => null } as never },
    });
    const exportApp = createExportRoutes({
      exportService: routeExportSvc,
      getAuth: () => authFor(),
    });

    await storage.putObject(completedExportRow.resultJson.s3Key, Buffer.alloc(987654, 42), 'video/mp4');
    const headExportRes = await exportApp.request(`http://localhost/exports/${JID_A}/download`, { method: 'HEAD' });
    assert.equal(headExportRes.status, 200);
    assert.equal(headExportRes.headers.get('content-type'), 'video/mp4');
    assert.equal(headExportRes.headers.get('content-length'), '987654');
    assert.equal(headExportRes.headers.get('accept-ranges'), 'bytes');
    assert.equal(headExportRes.headers.get('etag'), `"sha256:${SHA_A}"`);

    const dlExportRes = await exportApp.request(`http://localhost/exports/${JID_A}/download`);
    assert.equal(dlExportRes.status, 302);
    assert.equal(dlExportRes.headers.get('cache-control'), 'private, max-age=60');
    assert.equal(dlExportRes.headers.get('vary'), 'Origin, Cookie');
    assert.match(dlExportRes.headers.get('location') ?? '', /attachment%3B%20filename%3D%22launch-film\.mp4%22/);

    const streamDlExportRes = await exportApp.request(`http://localhost/exports/${JID_A}/download?delivery=stream`, { headers: { Range: 'bytes=-3' } });
    assert.equal(streamDlExportRes.status, 206);
    assert.equal(streamDlExportRes.headers.get('cache-control'), 'private, no-store');
    assert.equal(streamDlExportRes.headers.get('content-length'), '3');
    assert.equal(streamDlExportRes.headers.get('content-range'), 'bytes 987651-987653/987654');
    assert.match(streamDlExportRes.headers.get('content-disposition') ?? '', /^attachment; filename="launch-film.mp4"/);
    assert.equal(await streamDlExportRes.text(), '***');

    const cancelRes = await exportApp.request(`http://localhost/exports/${JID_A}/cancel`, { method: 'POST' });
    assert.equal(cancelRes.status, 200);
    assert.ok(eventBus.published.some((e) => e.channel === cancelChannel(JID_A)));

    // SSE stream replays initial state, delivers live Redis om:job:{jobId} terminal event, and closes cleanly.
    const sseRes = await exportApp.request(`http://localhost/exports/${JID_A}/progress`);
    assert.equal(sseRes.status, 200);
    assert.match(sseRes.headers.get('content-type') ?? '', /^text\/event-stream/);
    setTimeout(() => {
      void eventBus.publish(jobChannel(JID_A), {
        jobId: JID_A,
        workspaceId: WID_A,
        projectId: PID_A,
        kind: 'export_render',
        state: 'completed',
        stage: 'completed',
        progress: 100,
        resultJson: { outputName: 'launch-film.mp4', bytes: 987_654 },
        ts: Date.now(),
      } satisfies JobProgressEvent);
    }, 10);
    const sseText = await sseRes.text();
    assert.match(sseText, /"stage":"rendering"/);
    assert.match(sseText, /"status":"complete"/);
  });

  it('presigns Unicode export names with an ASCII fallback and the original storage key', async () => {
    const storage = new MemoryStorage();
    const filename = '示例-الفيديو.mp4';
    const s3Key = exportKey(WID_A, JID_A, 'legacy.mp4');
    const { db } = createScriptedDb({ selectQueue: [[{
      id: JID_A, workspaceId: WID_A, projectId: PID_A, kind: 'export_render', state: 'completed',
      createdAt: new Date(), updatedAt: new Date(),
      resultJson: { s3Key, outputName: filename, mimeType: 'video/mp4', bytes: 123, sha256: SHA_A },
    }]] });
    const svc = new ExportService({ db, storage, eventBus: new MemoryEventBus(), queues: {} as never });
    const result = await svc.presignExportFile(authFor(), JID_A);
    assert.equal(result.metadata.s3Key, s3Key);
    const disposition = storage.presignedGets.at(-1)?.disposition ?? '';
    assert.match(disposition, /^attachment; filename="[ -~]+"; filename\*=UTF-8''/);
    assert.equal(decodeURIComponent(disposition.split("UTF-8''")[1]), filename);
  });

  it('never lets frame: true override explicit attachment disposition in ExportService or legacy render file route', async () => {
    const storage = new MemoryStorage();
    const eventBus = new MemoryEventBus();
    const videoExportRow = {
      id: JID_A,
      workspaceId: WID_A,
      projectId: PID_A,
      kind: 'export_render',
      state: 'completed',
      stage: 'completed',
      progress: 100,
      versionId: VID_A,
      revision: REV_1,
      requestId: null,
      idempotencyKey: null,
      inputPayload: { outputName: 'launch-film.mp4', format: 'mp4', compositionPath: 'index.html' },
      resultJson: {
        s3Key: exportKey(WID_A, JID_A, 'launch-film.mp4'),
        outputName: 'launch-film.mp4',
        mimeType: 'video/mp4',
        bytes: 987_654,
        sha256: SHA_A,
      },
      errorCode: null,
      errorMessage: null,
      createdAt: new Date(),
      startedAt: new Date(),
      terminalAt: new Date(),
      deletedAt: null,
      updatedAt: new Date(),
    };
    const gifExportRow = {
      ...videoExportRow,
      inputPayload: { outputName: 'loop.gif', format: 'gif', compositionPath: 'index.html' },
      resultJson: {
        s3Key: exportKey(WID_A, JID_A, 'loop.gif'),
        outputName: 'loop.gif',
        mimeType: 'image/gif',
        bytes: 123_456,
        sha256: SHA_A,
      },
    };

    const { db } = createScriptedDb({
      selectQueue: [
        [videoExportRow], // presignExportFile attachment + frame: true
        [videoExportRow], // presignExportFile inline + frame: true
        [videoExportRow], [videoExportRow], [videoExportRow], // route (frame=1&retry=1): lookup + meta + presign
        [videoExportRow], [videoExportRow], [videoExportRow], // route (download=1&frame=1): lookup + meta + presign
        [videoExportRow], [videoExportRow], [videoExportRow], // streaming attachment with frame=1
        [gifExportRow], [gifExportRow], [gifExportRow], // route (non-video frame=1&retry=1): lookup + meta + presign
      ],
    });
    const svc = new ExportService({
      db,
      storage,
      eventBus,
      queues: { enqueueRenderExport: async () => ({}) as never, enqueueMediaIngest: async () => ({}) as never, renderExport: { getJob: async () => null } as never },
    });

    // Contradictory `{ disposition: 'attachment', frame: true }` MUST preserve attachment semantics.
    await svc.presignExportFile(authFor(), JID_A, {
      disposition: 'attachment',
      frame: true,
      bypassCacheWindow: true,
    });
    assert.equal(storage.presignedGets.at(-1)?.disposition, 'attachment; filename="launch-film.mp4"');
    assert.equal(storage.presignedGets.at(-1)?.cacheWindowSec, undefined);

    // Explicit `{ disposition: 'inline', frame: true }` mints bare RFC 6266 `inline`.
    await svc.presignExportFile(authFor(), JID_A, {
      disposition: 'inline',
      frame: true,
      bypassCacheWindow: true,
    });
    assert.equal(storage.presignedGets.at(-1)?.disposition, 'inline');
    assert.equal(storage.presignedGets.at(-1)?.cacheWindowSec, 0);

    // Legacy `/projects/:projectId/renders/file/:filename` passes inline only for video `?frame=1`,
    // and keeps attachment for `?download=1&frame=1` and non-video exports.
    const exportApp = createExportRoutes({ exportService: svc, getAuth: () => authFor() });
    const frameRes = await exportApp.request(
      `http://localhost/projects/${PID_A}/renders/file/launch-film.mp4?frame=1&retry=1`,
    );
    assert.equal(frameRes.status, 302);
    assert.equal(frameRes.headers.get('cache-control'), 'no-store');
    assert.equal(storage.presignedGets.at(-1)?.disposition, 'inline');
    assert.equal(storage.presignedGets.at(-1)?.cacheWindowSec, 0);

    await storage.putObject(videoExportRow.resultJson.s3Key, Buffer.alloc(987654), 'video/mp4');
    const downloadRes = await exportApp.request(
      `http://localhost/projects/${PID_A}/renders/file/launch-film.mp4?download=1&frame=1`,
    );
    assert.equal(downloadRes.status, 302);
    assert.equal(downloadRes.headers.get('cache-control'), 'private, max-age=60');
    assert.equal(storage.presignedGets.at(-1)?.disposition, 'attachment; filename="launch-film.mp4"');

    const streamDownloadRes = await exportApp.request(
      `http://localhost/projects/${PID_A}/renders/file/launch-film.mp4?download=1&frame=1&delivery=stream`,
    );
    assert.equal(streamDownloadRes.status, 200);
    assert.equal(streamDownloadRes.headers.get('cache-control'), 'private, no-store');
    assert.match(streamDownloadRes.headers.get('content-disposition')!, /^attachment; filename="launch-film.mp4"/);

    const gifFrameRes = await exportApp.request(
      `http://localhost/projects/${PID_A}/renders/file/loop.gif?frame=1&retry=1`,
    );
    assert.equal(gifFrameRes.status, 302);
    assert.equal(gifFrameRes.headers.get('cache-control'), 'private, max-age=60');
    assert.equal(storage.presignedGets.at(-1)?.disposition, 'attachment; filename="loop.gif"');
    assert.equal(storage.presignedGets.at(-1)?.cacheWindowSec, undefined);
  });

  it('rejects cross-tenant export access cleanly (workspace_id scoping)', async () => {
    const storage = new MemoryStorage();
    const eventBus = new MemoryEventBus();
    const { db } = createScriptedDb({ selectQueue: [[]] });
    const exportService = new ExportService({
      db,
      storage,
      eventBus,
      queues: { enqueueRenderExport: async () => ({}) as never, enqueueMediaIngest: async () => ({}) as never, renderExport: { getJob: async () => null } as never },
    });
    await assert.rejects(() => exportService.getExport(authFor({ workspaceId: WID_B }), JID_A), {
      code: 'EXPORT_NOT_FOUND',
      status: 404,
    });
  });

  const mediaHold = 'reserve video/mp4 true';
  const stagedHold = 'reserve application/octet-stream false';
  for (const [outcome, expected] of [
    ['non-media', []],
    ['queue failure', [mediaHold, 'library_copy', 'release']],
    ['observe-only queue failure', ['library_copy']],
    ['ticket failure', [mediaHold, 'release']],
    ['pending copy', [mediaHold, 'library_copy']],
    ['CAS miss', [stagedHold]],
    ['presign failure', [stagedHold, 'release']],
    ['multipart failure', [stagedHold, 'release']],
  ] as const) {
    it(`reserves only for a pending project upload or library copy (${outcome})`, async () => {
      const storage = new MemoryStorage();
      const mimeType = outcome === 'non-media' ? 'application/pdf' : 'video/mp4';
      const instant = !['CAS miss', 'presign failure', 'multipart failure'].includes(outcome);
      if (instant) await storage.putObject(workspaceBlobKey(WID_A, SHA_A), Buffer.alloc(12), mimeType);
      if (outcome === 'presign failure') storage.presignPut = async () => { throw new Error('Presign failed'); };
      const project = { id: PID_A, workspaceId: WID_A, trashed: false, currentHistorySeq: 0 };
      const { db } = createScriptedDb({
        selectQueue: [
          [project], [{ sha256: SHA_A, sizeBytes: 12, mimeType, gcState: 'active' }], [project], [], [], [],
        ],
        insertImpl: table => {
          if (table === uploadTickets && (outcome === 'ticket failure' || outcome === 'multipart failure')) {
            throw new Error('Ticket insert failed');
          }
          if (table === projectVersions) return [{ id: VID_A }];
          return table === workspaceBlobs ? [{ sha256: SHA_A }] : [];
        },
      });
      const calls: string[] = [];
      Object.assign(db, { execute: async () => { calls.push('release'); } });
      const service = new AssetLibraryService({
        db, storage,
        libraryQuota: outcome === 'observe-only queue failure' ? undefined : {
          settings: { hardBlockEnabled: true },
          gateUpload: async (_ctx: unknown, _id: string, upload: { mimeType: string; instantCommit: boolean }) => {
            calls.push(`reserve ${upload.mimeType} ${upload.instantCommit}`);
          },
        } as never,
        queues: { enqueueMediaIngest: async name => {
          calls.push(name);
          if (outcome.endsWith('queue failure')) throw new Error('Queue unavailable');
          return {} as never;
        } },
      });
      const ticket = service.createUploadTicket(authFor(), {
        purpose: 'project_asset', targetProjectId: PID_A, targetPath: 'assets/a.mp4',
        filename: 'a.mp4', mimeType: 'application/octet-stream', sizeBytes: 12,
        allowInstantCommit: true, expectedSha256: SHA_A, multipart: outcome === 'multipart failure',
      });
      if (outcome === 'presign failure') {
        await assert.rejects(ticket, /Presign failed/);
      } else if (outcome === 'ticket failure' || outcome === 'multipart failure') {
        await assert.rejects(ticket, /Ticket insert failed/);
      } else {
        assert.equal((await ticket).instantCommitted === true, instant);
      }
      assert.deepEqual(calls, expected);
    });
  }

  it('supports same-workspace CAS instant commit, S3 multipart upload + resume + complete, and abort cleanup', async () => {
    const storage = new MemoryStorage();
    const eventBus = new MemoryEventBus();
    const sizeBytes = 12 * 1024 * 1024;
    const casKey = workspaceBlobKey(WID_A, SHA_A);
    storage.objects.set(casKey, { bytes: Buffer.alloc(sizeBytes, 0x11), contentType: 'video/mp4' });

    // 1. Same-workspace CAS instant commit ("秒传"): skips S3 presign PUT, allocates past MAX(version_number)
    //    even after Undo (currentVersionNumber < maxVer), writes a history entry, and publishes file-change + history-changed.
    let insertedVersionNumber: number | undefined;
    let insertedHistorySeq: number | undefined;
    const { db: instantDb } = createScriptedDb({
      selectQueue: [
        [{ id: PID_A, trashed: false }], // project exists check
        [{ workspaceId: WID_A, sha256: SHA_A, sizeBytes, mimeType: 'video/mp4', gcState: 'active' }], // workspaceBlobs lookup
        [{ id: PID_A, workspaceId: WID_A, trashed: false, currentVersionNumber: 1, currentHistorySeq: 1, revision: REV_1 }], // locked project FOR UPDATE (rewound by Undo)
        [], // existing project_files
        [{ maxVer: 3 }], // MAX(project_versions.version_number) still holds undone versions
        [{ maxSeq: 3 }], // MAX(project_history_entries.seq)
        [{ id: '99999999-9999-4999-8999-999999999999' }], // parent history entry
      ],
      insertImpl: (table, values) => {
        if (table === projectVersions) {
          insertedVersionNumber = (values as { versionNumber?: number }).versionNumber;
          return [{ id: VID_A }];
        }
        if (table === projectHistoryEntries) {
          insertedHistorySeq = (values as { seq?: number }).seq;
          return [];
        }
        return table === workspaceBlobs ? [{ sha256: SHA_A }] : [];
      },
    });
    const instantQueued: Array<{ name: string; payload: unknown }> = [];
    const instantSvc = new AssetLibraryService({
      db: instantDb,
      storage,
      eventBus,
      queues: {
        enqueueMediaIngest: async (name: string, payload: unknown) => {
          instantQueued.push({ name, payload });
          return {} as never;
        },
      } as never,
    });
    const instantTicket = await instantSvc.createUploadTicket(authFor(), {
      purpose: 'project_asset',
      targetProjectId: PID_A,
      targetPath: 'assets/dup.mp4',
      filename: 'dup.mp4',
      mimeType: 'video/mp4',
      sizeBytes,
      expectedSha256: SHA_A,
      allowInstantCommit: true,
    });
    assert.equal(instantTicket.instantCommitted, true);
    assert.equal(instantTicket.projectPath, 'assets/dup.mp4');
    assert.equal(instantTicket.sha256, SHA_A);
    assert.equal(insertedVersionNumber, 4);
    assert.equal(insertedHistorySeq, 4);
    assert.equal(storage.presignedPuts.length, 0);
    // The instant upload never reaches the media worker, so it queues the library copy itself (OPEND-6773).
    assert.deepEqual(instantQueued, [
      {
        name: 'library_copy',
        payload: {
          workspaceId: WID_A,
          ownerUserId: UID_A,
          sha256: SHA_A,
          sourceId: instantTicket.uploadId,
          name: 'dup.mp4',
        },
      },
    ]);
    assert.ok(
      eventBus.published.some(
        (e) =>
          e.channel === projectChannel(WID_A, PID_A) &&
          (e.payload as { type?: string }).type === 'file-change',
      ),
    );
    assert.ok(
      eventBus.published.some(
        (e) =>
          e.channel === projectChannel(WID_A, PID_A) &&
          (e.payload as { type?: string }).type === 'history-changed',
      ),
    );

    // 2. S3 Multipart Upload + Resume (ListParts) + Complete + Abort lifecycle
    const mpSize = 18 * 1024 * 1024; // 18 MiB -> 3 parts at 8 MiB
    let savedTicketRow: Record<string, unknown> | null = null;
    const { db: mpDb } = createScriptedDb({
      selectQueue: [
        [{ id: PID_A, trashed: false }], // createUploadTicket project check
      ],
      insertImpl: (table, values) => {
        if (table === uploadTickets && values && typeof values === 'object') {
          savedTicketRow = { ...(values as Record<string, unknown>), expiresAt: new Date(Date.now() + 600_000) };
        }
        return [];
      },
    });
    const mpSvc = new AssetLibraryService({
      db: mpDb,
      storage,
      eventBus,
      queues: { enqueueMediaIngest: async () => ({}) as never },
    });
    const mpTicket = await mpSvc.createUploadTicket(authFor(), {
      purpose: 'project_asset',
      targetProjectId: PID_A,
      targetPath: 'assets/big.mp4',
      filename: 'big.mp4',
      mimeType: 'video/mp4',
      sizeBytes: mpSize,
      multipart: true,
    });
    assert.equal(mpTicket.mode, 'multipart');
    assert.equal(mpTicket.partSize, 8 * 1024 * 1024);
    assert.equal(mpTicket.totalParts, 3);
    assert.ok(savedTicketRow);

    // Simulate part 1 already uploaded before disconnect -> prepareMultipartParts returns uploadedParts + only signs missing parts 2 & 3!
    const s3UploadId = (savedTicketRow as { resultPayload: { s3UploadId: string } }).resultPayload.s3UploadId;
    storage.multiparts.get(s3UploadId)!.parts.set(1, { etag: '"e1"', size: 8 * 1024 * 1024 });

    const { db: resumeDb } = createScriptedDb({
      selectQueue: [[savedTicketRow], [savedTicketRow]],
    });
    const resumeSvc = new AssetLibraryService({
      db: resumeDb,
      storage,
      eventBus,
      queues: { enqueueMediaIngest: async () => ({}) as never },
    });
    const partsRes = await resumeSvc.prepareMultipartParts(authFor(), mpTicket.uploadId);
    assert.deepEqual(partsRes.uploadedParts, [{ partNumber: 1, etag: '"e1"', size: 8 * 1024 * 1024 }]);
    assert.deepEqual(
      partsRes.urls.map((u) => u.partNumber),
      [2, 3],
    );
    assert.equal(partsRes.urls[1].sizeBytes, 2 * 1024 * 1024);

    // Complete multipart upload with all 3 parts -> staging object exists in S3!
    const completed = await resumeSvc.completeMultipartTicket(authFor(), mpTicket.uploadId, {
      parts: [
        { partNumber: 1, etag: '"e1"' },
        { partNumber: 2, etag: '"e2"' },
        { partNumber: 3, etag: '"e3"' },
      ],
    });
    assert.equal(completed.completed, true);
    assert.equal(completed.partsCount, 3);
    assert.ok(storage.objects.has(mpTicket.s3StagingKey));

    // Abort an active multipart upload cleans up S3 multipart state
    const mp2 = await storage.createMultipartUpload(uploadStagingKey(WID_A, JID_A), 'video/mp4');
    const { db: abortDb } = createScriptedDb({
      selectQueue: [
        [
          {
            id: JID_A,
            workspaceId: WID_A,
            userId: UID_A,
            s3StagingKey: uploadStagingKey(WID_A, JID_A),
            state: 'issued',
            resultPayload: { mode: 'multipart', s3UploadId: mp2.uploadId, partSize: 8 * 1024 * 1024, totalParts: 2 },
            expiresAt: new Date(Date.now() + 600_000),
          },
        ],
      ],
    });
    const abortSvc = new AssetLibraryService({
      db: abortDb,
      storage,
      eventBus,
      queues: { enqueueMediaIngest: async () => ({}) as never },
    });
    const aborted = await abortSvc.abortUploadTicket(authFor(), JID_A);
    assert.equal(aborted.aborted, true);
    assert.ok(storage.abortedMultiparts.includes(mp2.uploadId));
  });
});

// Keep schema imports exercised cleanly without unused-import warnings.
void idempotencyReceipts;
void projectFiles;
void projectVersions;
void projects;
void assetVersions;

it('uses the sanitized generated image title only on explicit downloads', async () => {
  const storage = new MemoryStorage();
  const bytes = Buffer.from('image bytes');
  await storage.putObject(workspaceBlobKey(WID_A, SHA_A), bytes, 'image/png');
  const row = {
    assetTrashed: false, versionId: VID_A, assetId: AID_A, filename: 'media.png', mimeType: 'image/png',
    source: 'generated', assetName: "咖啡馆/日落's.png", sizeBytes: bytes.length, sha256: SHA_A, blobMetadata: null,
  };
  const { db } = createScriptedDb({ selectQueue: [[row], [row], [row], [{ ...row, source: 'upload' }]] });
  const assetService = new AssetLibraryService({
    db, storage, library: new FakeLibraryFileStore(), queues: { enqueueMediaIngest: async () => ({}) as never },
  });
  const app = createAssetRoutes({ assetService, getAuth: () => authFor() });
  const url = `http://localhost/${AID_A}/versions/${VID_A}/file`;
  for (const method of ['HEAD', 'GET']) {
    const response = await app.request(url + '?download=1', { method });
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('content-disposition')?.endsWith("filename*=UTF-8''" + encodeURIComponent('咖啡馆_日落') + '%27s.png'));
    if (method === 'GET') assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  }
  assert.match((await app.request(url)).headers.get('content-disposition')!, /^inline; filename="media.png"/);
  assert.match((await app.request(url + '?download=1')).headers.get('content-disposition')!, /^attachment; filename="media.png"/);
});
