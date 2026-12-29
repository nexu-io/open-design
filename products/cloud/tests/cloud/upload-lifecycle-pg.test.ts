import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { CloudError } from '../../src/contracts/errors.ts';
import { createDbHandle } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { uploadStagingKey } from '../../src/infra/storage.ts';
import { sweepExpiredUploads } from '../../src/workers/blob-gc.ts';
import { failMediaImport } from '../../src/workers/media-import-failure.ts';
import { InMemoryStorage, WID_A } from './worker-media-fixtures.ts';

const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL;

test('only unconfirmed uploads expire and terminal cleanup survives storage failures', {
  skip: !connectionString,
}, async t => {
  await runMigrations({ connectionString });
  // Scope the sweep to this connection, even on a shared test database.
  const { db, pool, close } = createDbHandle({ connectionString: connectionString!, max: 1 });
  t.after(close);
  await pool.query('CREATE TEMP TABLE upload_tickets (LIKE public.upload_tickets INCLUDING DEFAULTS)');
  await pool.query('CREATE TEMP TABLE jobs (LIKE public.jobs INCLUDING DEFAULTS)');
  const storage = new InMemoryStorage();
  const deps = { db, storage, logger: createLogger({ sink() {} }), eventBus: { async publish() { return 1; } } };
  const sweep = () => sweepExpiredUploads(deps, { batchSize: 10 });
  async function stage(state: string) {
    const uploadId = randomUUID();
    const jobId = randomUUID();
    const key = uploadStagingKey(WID_A, uploadId);
    await storage.putObject(key, Buffer.from('image'), 'image/png');
    await pool.query(`INSERT INTO upload_tickets
      (id, workspace_id, purpose, filename, max_bytes, s3_staging_key, state, expires_at)
      VALUES ($1, $2, 'library_asset', 'cover.png', 5, $3, $4, now() - interval '1 hour')`, [uploadId, WID_A, key, state]);
    await pool.query("INSERT INTO jobs (id, workspace_id, kind) VALUES ($1, $2, 'media_ingest')", [jobId, WID_A]);
    const payload = { jobId, workspaceId: WID_A, uploadId, name: 'cover.png', purpose: 'library_asset' as const };
    return { key, payload };
  }
  const abandoned = await stage('issued');
  const queued = await stage('uploaded');
  const running = await stage('processing');
  const refused = await stage('processing');
  const remove = storage.deleteObject.bind(storage);
  storage.deleteObject = async key => {
    const { rows } = await pool.query('SELECT state FROM upload_tickets WHERE s3_staging_key = $1', [key]);
    assert.equal(rows[0].state, key === abandoned.key ? 'expired' : 'failed');
    await remove(key);
  };
  assert.deepEqual(await sweep(), { swept: 1, failed: 0 });
  assert.ok(!storage.objects.has(abandoned.key));
  assert.ok(storage.objects.has(queued.key));

  const transient = new CloudError('SERVICE_UNAVAILABLE', 'temporary', { status: 503 });
  await assert.rejects(failMediaImport({ ...deps, isFinalAttempt: false }, running.payload, transient), /temporary/);
  assert.equal((await sweep()).swept, 0);
  assert.ok(storage.objects.has(running.key));
  await assert.rejects(failMediaImport({ ...deps, isFinalAttempt: true }, running.payload, transient), /temporary/);
  assert.ok(!storage.objects.has(running.key));

  storage.failDeleteKey = refused.key;
  const rejected = new CloudError('INVALID_ARGUMENT', 'invalid format', { status: 400 });
  await assert.rejects(failMediaImport({ ...deps, isFinalAttempt: false }, refused.payload, rejected), /invalid format/);
  assert.ok(storage.objects.has(refused.key));
  storage.failDeleteKey = undefined;
  assert.deepEqual(await sweep(), { swept: 1, failed: 0 });
  assert.ok(!storage.objects.has(refused.key));
  assert.equal((await sweep()).swept, 0);
  assert.ok(storage.objects.has(queued.key));
});
