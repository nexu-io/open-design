import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { CloudError } from '../../src/contracts/errors.ts';
import { createDbHandle } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { uploadStagingKey } from '../../src/infra/storage.ts';
import { AssetLibraryService } from '../../src/services/asset-library-service.ts';
import { sweepExpiredUploads } from '../../src/workers/blob-gc.ts';
import { failMediaImport } from '../../src/workers/media-import-failure.ts';
import { InMemoryStorage, UID_A, WID_A } from './worker-media-fixtures.ts';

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

for (const scenario of ['stale retry', 'stale failure', 'committed replay', 'stalled', 'missing'] as const) {
  test(`upload delivery protects the current claim and settles once: ${scenario}`, { skip: !connectionString }, async t => {
    await runMigrations({ connectionString });
    const { db, pool, close } = createDbHandle({ connectionString: connectionString!, max: 1 });
    t.after(close);
    await pool.query('CREATE TEMP TABLE upload_tickets (LIKE public.upload_tickets INCLUDING DEFAULTS)');
    await pool.query('CREATE TEMP TABLE jobs (LIKE public.jobs INCLUDING DEFAULTS)');
    const jobId = randomUUID(), uploadId = randomUUID(), claim = randomUUID();
    const key = uploadStagingKey(WID_A, uploadId);
    const storage = new InMemoryStorage();
    await storage.putObject(key, Buffer.from('image'), 'image/png');
    const payload = { jobId, workspaceId: WID_A, uploadId, name: 'cover.png', purpose: 'library_asset' as const };
    const committed = scenario === 'committed replay';
    const missing = scenario === 'missing';
    const result = { jobId, versionId: randomUUID() };
    await pool.query(`INSERT INTO upload_tickets
      (id, workspace_id, purpose, filename, max_bytes, s3_staging_key, state, expires_at, result_payload)
      VALUES ($1, $2, 'library_asset', 'cover.png', 5, $3, $4, now(), $5)`,
      [uploadId, WID_A, key, committed ? 'committed' : missing ? 'uploaded' : 'processing', result]);
    await pool.query(`INSERT INTO jobs (id, workspace_id, kind, state, claim_token, input_payload)
      VALUES ($1, $2, 'media_ingest', $3, $4, $5)`,
      [jobId, WID_A, committed ? 'completed' : missing ? 'queued' : 'running', missing ? null : claim,
        { operation: 'upload_commit', uploadId }]);
    let notifications = 0;
    let delivery: 'missing' | 'failed' | 'pending' = missing ? 'missing' : 'failed';
    const deps = {
      db, storage, logger: createLogger({ sink() {} }), eventBus: { async publish() { notifications++; return 1; } },
      claimToken: randomUUID(), isFinalAttempt: scenario !== 'stale retry',
      queues: { async uploadDeliveryState() { return delivery; } },
    };
    const state = async () => (await pool.query('SELECT state FROM jobs')).rows[0].state;
    if (scenario === 'stalled' || missing) {
      const sweep = () => sweepExpiredUploads(deps, { batchSize: 10 });
      await sweep();
      assert.ok(storage.objects.has(key), 'fresh claims and the dispatch window are protected');
      await pool.query("UPDATE jobs SET updated_at = now() - interval '1 hour'");
      await pool.query("UPDATE upload_tickets SET updated_at = now() - interval '1 hour'");
      delivery = 'pending';
      await sweep();
      assert.ok(storage.objects.has(key), 'a live delivery wins even for an old claim');
      delivery = missing ? 'missing' : 'failed';
      await pool.query("UPDATE upload_tickets SET updated_at = now() - interval '1 hour'");
      await sweep();
      await sweep();
      assert.equal(await state(), 'failed');
      assert.equal(notifications, 1);
      assert.ok(!storage.objects.has(key));
      return;
    }
    const failure = failMediaImport(deps, payload, new CloudError('SERVICE_UNAVAILABLE', 'late', { status: 503 }));
    if (committed) assert.deepEqual(await failure, result);
    else await failure.catch(() => {});
    assert.equal(await state(), committed ? 'completed' : 'running');
    assert.equal(notifications, 0);
    assert.ok(storage.objects.has(key));
  });
}

test('project upload sweep recovers the original job even without a ticket jobId', { skip: !connectionString }, async t => {
  const { createPgImportAssetsStore } = await import('../../src/mcp/import-assets.ts');
  await runMigrations({ connectionString });
  const { db, pool, close } = createDbHandle({ connectionString: connectionString!, max: 1 });
  t.after(close);
  await pool.query('CREATE TEMP TABLE upload_tickets (LIKE public.upload_tickets INCLUDING DEFAULTS)');
  await pool.query('CREATE TEMP TABLE jobs (LIKE public.jobs INCLUDING DEFAULTS)');
  const storage = new InMemoryStorage(), store = createPgImportAssetsStore(db);
  const project = randomUUID(), id = randomUUID(), job = randomUUID(), key = uploadStagingKey(WID_A, id);
  await storage.putObject(key, Buffer.from('image'), 'image/png');
  await pool.query(`INSERT INTO upload_tickets
    (id, workspace_id, target_project_id, purpose, filename, max_bytes, s3_staging_key, state, expires_at, result_payload)
    VALUES ($1, $2, $3, 'project_asset', 'cover.png', 5, $4, 'issued', now(), '{"source":"mcp_upload"}')`, [id, WID_A, project, key]);
  await store.markUploadTicketProcessing(WID_A, id, job);
  const result = (await pool.query('SELECT result_payload FROM upload_tickets')).rows[0].result_payload;
  await pool.query("UPDATE upload_tickets SET result_payload = result_payload - 'jobId', updated_at = now() - interval '1 hour'");
  await pool.query(`INSERT INTO jobs (id, workspace_id, project_id, kind, state, claim_token, updated_at, input_payload)
    VALUES ($1, $2, $3, 'media_ingest', 'running', $4, now() - interval '1 hour', $5)`,
    [job, WID_A, project, randomUUID(), { kind: 'upload_ticket', uploadId: id }]);
  await sweepExpiredUploads({
    db, storage, logger: createLogger({ sink() {} }), eventBus: { async publish() { return 1; } },
    queues: { async uploadDeliveryState(jobId) { assert.equal(jobId, job); return 'failed'; } },
  }, { batchSize: 10 });
  assert.equal((await pool.query('SELECT state FROM jobs')).rows[0].state, 'failed');
  assert.ok(!storage.objects.has(key));
  assert.deepEqual(result, { source: 'mcp_upload', jobId: job });
});

for (const scenario of ['retry', 'interrupted reset', 'legacy failure', 'replacement'] as const) {
  test('upload enqueue failure: ' + scenario, { skip: !connectionString }, async t => {
    await runMigrations({ connectionString });
    const { db, pool, close } = createDbHandle({ connectionString: connectionString!, max: 1 });
    t.after(close);
    await pool.query('CREATE TEMP TABLE upload_tickets (LIKE public.upload_tickets INCLUDING DEFAULTS)');
    await pool.query('CREATE TEMP TABLE jobs (LIKE public.jobs INCLUDING DEFAULTS)');
    const id = randomUUID(), key = uploadStagingKey(WID_A, id);
    const storage = new InMemoryStorage();
    await storage.putObject(key, Buffer.from('image'), 'image/png');
    const ready = { mcpImage: true, phase: 'ready' };
    await pool.query(`INSERT INTO upload_tickets
      (id, workspace_id, user_id, purpose, filename, expected_mime_type, max_bytes, s3_staging_key, state, expires_at, result_payload)
      VALUES ($1, $2, $3, 'library_asset', 'cover.png', 'image/png', 5, $4, 'issued', now() + interval '1 hour', $5)`,
      [id, WID_A, UID_A, key, ready]);
    const replacement = randomUUID();
    const service = new AssetLibraryService({ db, storage, queues: {
      async enqueueMediaIngest() {
        if (scenario === 'interrupted reset') {
          await pool.query("ALTER TABLE upload_tickets ADD CHECK (state <> 'issued')");
        } else if (scenario === 'replacement') {
          await pool.query(`INSERT INTO jobs (id, workspace_id, kind, state, input_payload)
            VALUES ($1, $2, 'media_ingest', 'queued', $3)`, [replacement, WID_A, { operation: 'upload_commit', uploadId: id }]);
          await pool.query('UPDATE upload_tickets SET result_payload = $1', [{ ...ready, jobId: replacement }]);
        }
        throw new Error('Dispatch interrupted');
      },
    } });
    const confirm = () => service.confirmUploadTicket({
      workspaceId: WID_A, userId: UID_A, role: 'owner', authMode: 'oidc', authMethod: 'oauth_bearer', scopes: ['assets:write'],
    }, id, { mcpImage: true });
    await assert.rejects(confirm(), scenario === 'interrupted reset' ? /update "upload_tickets"|check constraint/i : /Dispatch interrupted/);
    const ticket = async () => (await pool.query('SELECT state, result_payload FROM upload_tickets')).rows[0];
    const job = (await pool.query('SELECT id, state FROM jobs WHERE id <> $1', [replacement])).rows[0];
    if (scenario === 'retry') {
      assert.equal(job.state, 'failed');
      assert.deepEqual(await ticket(), { state: 'issued', result_payload: ready });
      assert.ok(storage.objects.has(key));
      return;
    }
    if (scenario === 'interrupted reset') {
      assert.equal(job.state, 'queued', 'a rejected reset rolls back the failed job update');
      assert.equal((await ticket()).state, 'uploaded');
    } else {
      // Recreate the old split transaction, with or without a newer delivery.
      await pool.query("UPDATE jobs SET state = 'failed', error_code = 'QUEUE_ENQUEUE_FAILED' WHERE id = $1", [job.id]);
      if (scenario === 'legacy failure') {
        await pool.query("UPDATE upload_tickets SET state = 'uploaded', result_payload = $1", [{ ...ready, jobId: job.id }]);
      }
    }
    await pool.query("UPDATE jobs SET updated_at = now() - interval '1 hour'");
    await pool.query("UPDATE upload_tickets SET updated_at = now() - interval '1 hour'");
    const sweep = () => sweepExpiredUploads({
      db, storage, logger: createLogger({ sink() {} }), eventBus: { async publish() { return 1; } },
      queues: { async uploadDeliveryState(jobId) { return jobId === replacement ? 'pending' : 'missing'; } },
    }, { batchSize: 10 });
    await sweep();
    await sweep();
    if (scenario === 'replacement') {
      assert.deepEqual(await ticket(), { state: 'uploaded', result_payload: { ...ready, jobId: replacement } });
      assert.equal((await confirm()).jobId, replacement);
      assert.ok(storage.objects.has(key));
    } else {
      assert.equal((await ticket()).state, 'failed');
      assert.equal((await ticket()).result_payload.stagingCleanup, 'done');
      assert.ok(!storage.objects.has(key));
    }
  });
}
