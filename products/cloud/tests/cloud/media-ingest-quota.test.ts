import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assetVersions } from '../../src/db/schema/blobs-assets.ts';
import { handleUrlFetchJob } from '../../src/workers/media-ingest.ts';
import { FakeLibraryFileStore } from './fake-library-store.ts';
import { createFakeDb, InMemoryStorage, WID_A } from './worker-media-fixtures.ts';

test('URL library import hard block uses streamed bytes and permanently rejects before asset_versions', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'om-url-quota-'));
  const inserted: unknown[] = [];
  const updates: unknown[] = [];
  const bytes = Buffer.alloc(32, 7);
  const library = new FakeLibraryFileStore();
  const db = createFakeDb({
    onInsert: (table, values) => { inserted.push({ table, values }); return [values]; },
    onUpdate: (_table, values) => { updates.push(values); return [{ id: 'job' }]; },
  });
  const responses: unknown[] = [[], [], { rows: [{ available: false }] }];
  (db as unknown as { execute: (query: unknown) => Promise<unknown> }).execute = async () => responses.shift() ?? { rows: [] };
  try {
    await assert.rejects(
      () => handleUrlFetchJob({
        db, storage: new InMemoryStorage(), eventBus: { publish: async () => 1 },
        logger: { info() {}, warn() {}, error() {} }, workerId: 'url-quota-worker', tmpBaseDir: tmp,
        fetchPublicUrlToFile: async (_url: string, file: string) => { await writeFile(file, bytes); return { finalUrl: 'https://cdn.example.com/file.png', bytes: bytes.byteLength, sha256: 'a'.repeat(64) }; },
        probeMedia: async () => ({ modality: 'image', mimeType: 'image/png', extension: 'png', sizeBytes: bytes.byteLength, width: 2, height: 2 }),
        library, libraryQuotaHardBlockEnabled: true, libraryQuotaLimitBytes: 1, libraryQuotaFailOpen: false,
      } as never, { jobId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', workspaceId: WID_A, url: 'https://cdn.example.com/file.png', name: 'file.png', requestId: 'url-quota-test' }),
      (error: unknown) => (error as { code?: string }).code === 'LIBRARY_QUOTA_EXCEEDED' && (error as { name?: string }).name === 'UnrecoverableError',
    );
    assert.equal(inserted.filter((entry) => (entry as { table?: unknown }).table === assetVersions).length, 0);
    assert.equal((updates.at(-1) as { errorCode?: string }).errorCode, 'LIBRARY_QUOTA_EXCEEDED');
    assert.equal(library.files.size, 0);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
