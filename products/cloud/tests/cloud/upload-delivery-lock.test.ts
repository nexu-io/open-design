import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import type { Worker } from 'bullmq';
import { CloudError } from '../../src/contracts/errors.ts';
import { QUEUE_NAMES } from '../../src/contracts/jobs.ts';
import { createDbHandle } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { validateMediaIngestPayload } from '../../src/infra/queues.ts';
import { uploadStagingKey } from '../../src/infra/storage.ts';
import { handleUploadCommitJob } from '../../src/workers/media-ingest.ts';
import { attachMediaWorkerFailureHandlers } from '../../src/workers/media-worker-logging.ts';
import { FakeLibraryFileStore } from './fake-library-store.ts';
import { InMemoryStorage, WID_A } from './worker-media-fixtures.ts';

const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL;

for (const scenario of ['late claim', 'aborted read', 'last retry', 'lost during commit', 'terminal failure'] as const) {
  test(`upload lock ownership: ${scenario}`, { skip: !connectionString }, async t => {
    await runMigrations({ connectionString });
    const { db, pool, close } = createDbHandle({ connectionString: connectionString!, max: 1 });
    t.after(close);
    await pool.query('CREATE TEMP TABLE upload_tickets (LIKE public.upload_tickets INCLUDING DEFAULTS)');
    await pool.query('CREATE TEMP TABLE jobs (LIKE public.jobs INCLUDING DEFAULTS)');
    await pool.query('CREATE TEMP TABLE assets (LIKE public.assets INCLUDING DEFAULTS)');
    await pool.query('CREATE TEMP TABLE asset_versions (LIKE public.asset_versions INCLUDING DEFAULTS)');
    const jobId = randomUUID(), uploadId = randomUUID(), currentClaim = randomUUID();
    const key = uploadStagingKey(WID_A, uploadId);
    await pool.query(`INSERT INTO upload_tickets
      (id, workspace_id, purpose, filename, max_bytes, s3_staging_key, state, expires_at, result_payload)
      VALUES ($1, $2, 'library_asset', 'cover.png', 5, $3, 'processing', now(), $4)`,
      [uploadId, WID_A, key, { jobId }]);
    await pool.query(`INSERT INTO jobs (id, workspace_id, kind, state, worker_id, claim_token)
      VALUES ($1, $2, 'media_ingest', 'running', 'current', $3)`, [jobId, WID_A, currentClaim]);
    const storage = new InMemoryStorage();
    await storage.putObject(key, Buffer.from('image'), 'image/png');
    let held = scenario !== 'late claim';
    let reads = 0, notifications = 0;
    const read = storage.getObjectStream.bind(storage);
    storage.getObjectStream = async path => {
      reads++;
      if (scenario === 'lost during commit') return read(path);
      held = scenario === 'terminal failure';
      if (scenario === 'last retry') throw new CloudError('SERVICE_UNAVAILABLE', '503', { status: 503 });
      throw new DOMException('aborted', 'AbortError');
    };
    const worker = Object.assign(new EventEmitter(), {
      name: QUEUE_NAMES.mcpImageIngest, opts: { lockDuration: 600 },
    });
    const deps = {
      db, storage, logger: createLogger({ sink() {} }), workerId: 'original', isFinalAttempt: true,
      eventBus: { async publish() { notifications++; return 1; } },
    };
    const pending = attachMediaWorkerFailureHandlers({
      ...deps, workers: [worker as unknown as Worker], queues: { async uploadDeliveryState() { return 'failed'; } },
    });
    const job = {
      id: jobId, name: 'upload_commit' as const, token: randomUUID(),
      data: { jobId, workspaceId: WID_A, uploadId, purpose: 'library_asset', name: 'cover.png', _trace: {} },
      async extendLock(token: string, ms: number) {
        assert.equal(token, job.token);
        assert.equal(ms, worker.opts.lockDuration);
        return held ? 1 : 0;
      },
    };
    worker.emit('active', job);
    const library = new FakeLibraryFileStore();
    const error = await handleUploadCommitJob({
      ...deps, library,
      probeMedia: async () => {
        held = false;
        return { modality: 'image', mimeType: 'image/jpeg', extension: 'jpg', width: 1, height: 1, sizeBytes: 5 };
      },
    }, validateMediaIngestPayload(job.name, job.data)).catch((err: unknown) => err);
    if (scenario === 'lost during commit') {
      assert.equal(library.files.size, 1);
      assert.equal((await pool.query('SELECT * FROM asset_versions')).rowCount, 0);
    }
    assert.ok(error instanceof Error);
    const status = async () => (await pool.query(`SELECT worker_id, claim_token, j.state, t.state AS ticket
      FROM jobs j CROSS JOIN upload_tickets t`)).rows[0];
    const row = await status();
    if (scenario === 'late claim') {
      assert.equal(row.worker_id, 'current');
      assert.equal(row.claim_token, currentClaim);
      assert.equal(reads, 0);
    }
    assert.equal(row.state, 'running');
    assert.equal(row.ticket, 'processing');
    assert.equal(notifications, 0);
    assert.ok(storage.objects.has(key));
    if (scenario === 'terminal failure') {
      worker.emit('failed', Object.assign(job, { finishedOn: Date.now() }), error);
      await Promise.all(pending);
      assert.equal((await status()).ticket, 'failed');
      assert.equal(notifications, 1);
      assert.ok(!storage.objects.has(key));
    }
  });
}

test('a transient lock error retries, a token mismatch stops immediately', async () => {
  const { trackUploadDelivery, uploadDelivery } = await import('../../src/infra/queues.ts');
  const data = {};
  let checks = 0;
  trackUploadDelivery({
    name: 'upload_commit', data, token: randomUUID(),
    async extendLock() {
      if (++checks === 1) throw new Error('Redis unavailable');
      return checks === 2 ? 1 : 0;
    },
  }, 5_000);
  const delivery = uploadDelivery(data)!;
  await delivery.assertLock();
  await assert.rejects(delivery.assertLock(), /lock lost/);
  assert.equal(checks, 3);
});
