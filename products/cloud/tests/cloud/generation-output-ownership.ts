import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { buffer } from 'node:stream/consumers';
import test, { type TestContext } from 'node:test';
import { loadShelfSdk, type ShelfClient } from '../../gateway/cloud/shelf/client.ts';
import type { DbHandle } from '../../src/db/client.ts';
import { retrySaveWorkspaceMediaJob, type MediaJobLifecycleDeps } from '../../src/entrypoints/media-job-lifecycle.ts';
import { deterministicUuid, ShelfLibraryFileStore, type LibraryFilePutFileInput } from '../../src/services/shelf-asset-store.ts';
import { processMediaGenerateJob, type MediaGenerateDeps } from '../../src/workers/media-generate.ts';

type Setup = () => Promise<{ handle: DbHandle; workspaceId: string }>;
const outputs = [Buffer.alloc(20, 1), Buffer.alloc(20, 2)];
const blobs = new Map(outputs.map(bytes => [createHash('sha256').update(bytes).digest('hex'), bytes]));

async function fixture(t: TestContext, setup: Setup, mode: 'retry' | 'takeover' | 'cancel' | 'failure' | 'disabled') {
  const { handle, workspaceId } = await setup();
  const { db, pool } = handle;
  const jobId = randomUUID();
  const payload = { workspaceId, jobId };
  const { rows: [owner] } = await pool.query(
    "UPDATE workspaces SET library_shelf_project_id='lib' WHERE id=$1 RETURNING owner_user_id", [workspaceId]);
  t.after(async () => {
    try {
      await pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
      await pool.query('DELETE FROM users WHERE id=$1', [owner.owner_user_id]);
    } finally {
      await handle.close();
    }
  });
  await pool.query("INSERT INTO jobs(id,workspace_id,kind,state,stage,input_payload) VALUES($1,$2,'media_generate','queued','queued',$3)",
    [jobId, workspaceId, { modality: 'image', mode: 'text-to-image', modelId: 'mock-image-1', prompt: 'test', parameters: {}, assetName: 'outputs' }]);

  const live = new Map<string, string>();
  const receipts = new Map<string, unknown>();
  const deleted: string[] = [];
  const deleting = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let replays = 0;
  const client = {
    headBlob: async () => true,
    async commit({ requestId, wirePuts, deletes }: Parameters<ShelfClient['commit']>[0]) {
      if (receipts.has(requestId)) {
        replays++;
        return receipts.get(requestId);
      }
      if (deletes) {
        deleted.push(deletes[0]);
        if (mode === 'failure' && deleted.length === 1) throw new Error('offline');
        if (mode === 'takeover') {
          deleting.resolve();
          await release.promise;
        }
        live.delete(deletes[0]);
        return { revision: randomUUID(), files: [] };
      }
      const { path, blobSha256 } = wirePuts![0];
      assert.ok(blobSha256);
      live.set(path, blobSha256);
      if (mode === 'cancel' && live.size === outputs.length) {
        await pool.query("UPDATE jobs SET state='cancelling' WHERE id=$1", [jobId]);
      }
      const receipt = { revision: randomUUID(), files: [{ path, etag: blobSha256, size: blobs.get(blobSha256)!.length }] };
      receipts.set(requestId, receipt);
      return receipt;
    },
    async read({ path, revision }: Parameters<ShelfClient['read']>[0]) {
      // Only HEAD survives revision collection.
      const etag = live.get(path);
      if (revision || !etag) throw new (loadShelfSdk().ShelfError)('not_found', 'pruned or deleted', { status: 404 });
      return { status: 'ok', revision: 'head', etag, body: blobs.get(etag) };
    },
  } as unknown as ShelfClient;
  class ReplayingStore extends ShelfLibraryFileStore {
    override async putFile(input: LibraryFilePutFileInput) {
      const receipt = await super.putFile(input);
      // A lost response retries the same write within this claim.
      const replay = await super.putFile(input);
      assert.deepEqual(replay, receipt);
      return replay;
    }
  }
  const library = new ReplayingStore({ db, client: () => client });
  const deps = {
    db, library, workerId: 'first', storage: { putObject: async () => {} },
    eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
    logger: { info() {}, warn() {}, error() {} },
    queues: { enqueueMediaGenerate: async () => {} },
    gateway: {
      providerId: 'opendesign', listMediaModels: async () => [],
      submitTask: async () => ({ remoteTaskId: 'remote' }),
      pollTask: async () => ({
        remoteTaskId: 'remote', status: 'succeeded',
        outputs: outputs.map(inlineBytes => ({ inlineBytes, sizeBytes: inlineBytes.length, mimeType: 'image/jpeg' })),
      }),
    },
    probeMedia: async () => ({ modality: 'image', extension: 'jpg', mimeType: 'image/jpeg' }),
    generateThumbnailBuffer: async () => null,
    libraryQuotaHardBlockEnabled: mode !== 'disabled', libraryQuotaLimitBytes: 10, libraryQuotaFailOpen: false,
    libraryQuota: { settings: { generationEstimateBytes: { image: 1 } } },
  };
  function run(replacement = false) {
    const worker = replacement ? { ...deps, workerId: 'second', libraryQuotaLimitBytes: 100 } : deps;
    return processMediaGenerateJob(worker as unknown as MediaGenerateDeps,
      replacement && mode === 'retry' ? 'retry_save_generation' : 'generate_media', payload);
  }
  async function verifyFiles() {
    const { rows } = await pool.query(`SELECT v.id, v.shelf_project_id, v.shelf_path, v.shelf_revision, v.shelf_etag, v.size_bytes
      FROM asset_versions v JOIN assets a ON a.current_version_id=v.id WHERE v.job_id=$1 ORDER BY a.name`, [jobId]);
    assert.equal(rows.length, outputs.length);
    for (const [index, row] of rows.entries()) {
      const expected = outputs[index];
      const hash = createHash('sha256').update(expected).digest('hex');
      assert.equal(live.get(row.shelf_path), hash, 'current version must be present at HEAD');
      const bytes = await buffer(library.read({
        projectId: row.shelf_project_id, path: row.shelf_path, revision: row.shelf_revision,
        etag: row.shelf_etag, size: Number(row.size_bytes),
      }));
      assert.deepEqual(bytes, expected);
      if (mode === 'disabled') assert.equal(row.id, deterministicUuid(`${jobId}:version:${index}`));
    }
    assert.equal(live.size, outputs.length);
    assert.equal(replays, receipts.size);
  }
  return { run, live, deleted, deleting, release, verifyFiles,
    async retry() {
      await retrySaveWorkspaceMediaJob(deps as unknown as MediaJobLifecycleDeps, {
        workspaceId, userId: owner.owner_user_id, role: 'owner', scopes: ['assets:write'], authMode: 'dev', authMethod: 'dev_bypass',
      }, jobId, 'second-attempt');
      return run(true);
    },
    async expire() {
      // PostgreSQL timestamps can include microseconds that a JS Date cannot retain.
      await pool.query(`UPDATE jobs SET updated_at = date_trunc('milliseconds', now())
        - interval '100 seconds' + interval '321 microseconds' WHERE id=$1`, [jobId]);
    },
  };
}

export function registerGenerationOutputCases(setup: Setup, skip: boolean) {
  const pg = { skip };
  test('retry after a quota increase writes fresh files despite replayed Shelf receipts', pg, async t => {
    const f = await fixture(t, setup, 'retry');
    await assert.rejects(f.run(), { code: 'LIBRARY_QUOTA_EXCEEDED' });
    assert.equal(f.live.size, 0);
    assert.equal((await f.retry()).state, 'completed');
    await f.verifyFiles();
  });

  test('delayed quota cleanup cannot remove files committed by a replacement worker', pg, async t => {
    const f = await fixture(t, setup, 'takeover');
    const first = assert.rejects(f.run(), { code: 'LIBRARY_QUOTA_EXCEEDED' });
    try {
      await Promise.race([f.deleting.promise, first.then(() => assert.fail('expected cleanup'))]);
      await f.expire();
      assert.equal((await f.run(true)).state, 'completed');
    } finally {
      f.release.resolve();
      await first;
    }
    await f.verifyFiles();
  });

  test('cancellation removes all staged generation outputs', pg, async t => {
    const f = await fixture(t, setup, 'cancel');
    assert.equal((await f.run()).state, 'cancelled');
    assert.equal(f.deleted.length, outputs.length);
    assert.equal(f.live.size, 0);
  });

  test('a failed first removal still cleans the second output and preserves quota rejection', pg, async t => {
    const f = await fixture(t, setup, 'failure');
    await assert.rejects(f.run(), { code: 'LIBRARY_QUOTA_EXCEEDED' });
    assert.equal(f.deleted.length, outputs.length);
    assert.deepEqual([...f.live.keys()], [f.deleted[0]]);
  });

  test('disabled enforcement keeps stable generation version IDs and replayable writes', pg, async t => {
    const f = await fixture(t, setup, 'disabled');
    assert.equal((await f.run()).state, 'completed');
    await f.verifyFiles();
  });
}
