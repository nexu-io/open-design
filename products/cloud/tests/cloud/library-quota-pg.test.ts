import test, { type TestContext } from 'node:test';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { workspaceBlobKey } from '../../src/infra/storage.ts';
import { AssetLibraryService } from '../../src/services/asset-library-service.ts';
import { handleUploadCommitJob } from '../../src/workers/media-ingest.ts';
import { libraryStorageLimit } from '../../src/services/shelf-asset-store.ts';
import { FakeLibraryFileStore } from './fake-library-store.ts';
import { InMemoryStorage } from './worker-media-fixtures.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { DEFAULT_LIBRARY_QUOTA_SETTINGS, type LibraryQuotaSettings } from '../../src/services/library-quota-config.ts';
import {
  getLibraryUsage,
  releaseExpiredLibraryReservations,
  reserveLibraryCapacity,
  reconcileWorkspaceLibraryLedger,
  settleLibraryCopyReservation,
  refreshLibraryCopyReservation,
  refreshLibraryCopyReservationLocked,
  createLibraryQuotaGuard,
  heldReservationBytes,
} from '../../src/services/library-quota-ledger.ts';
import { cancelWorkspaceMediaJob } from '../../src/entrypoints/media-job-lifecycle.ts';
import { registerGenerationOutputCases } from './generation-output-ownership.ts';

const { env: testEnv } = await import('node:process');
const connectionString = testEnv.OPENMOTION_TEST_DATABASE_URL;
registerGenerationOutputCases(setup, !connectionString);

const MIB = 1024 ** 2;
const enforcing: LibraryQuotaSettings = {
  ...DEFAULT_LIBRARY_QUOTA_SETTINGS,
  tiers: { free: 100 * MIB },
  hardBlockEnabled: true,
};

async function setup() {
  const { createDbHandle } = await import('../../src/db/client.ts');
  const { runMigrations } = await import('../../src/db/migrate.ts');
  await runMigrations({ connectionString: connectionString! });
  const handle = createDbHandle({ connectionString: connectionString! });
  const userId = randomUUID();
  const workspaceId = randomUUID();
  await handle.pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES($1,$2,$2)', [userId, userId]);
  await handle.pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES($1,$2,$2,$3)', [workspaceId, workspaceId, userId]);
  return { handle, workspaceId, userId };
}

test('with PostgreSQL, triggers keep the ledger in sync with the asset lifecycle', { skip: !connectionString }, async () => {
  const { handle, workspaceId } = await setup();
  const { db } = handle;
  const usageOf = () => getLibraryUsage(db, workspaceId, 'free', enforcing);
  const addVersion = async (assetId: string, versionId: string, bytes: number, path: string | null) =>
    db.execute(sql`INSERT INTO asset_versions(id, workspace_id, asset_id, source, filename, sha256, size_bytes, mime_type, display_name, shelf_project_id, shelf_path)
      VALUES (${versionId}, ${workspaceId}, ${assetId}, 'upload', 'media.png', ${'a'.repeat(64)}, ${bytes}, 'image/png', 'a', ${path ? 'lib' : null}, ${path})`);
  try {
    const assetId = randomUUID();
    const v1 = randomUUID();
    const v2 = randomUUID();
    await db.execute(sql`INSERT INTO assets(id, workspace_id, name, modality) VALUES (${assetId}, ${workspaceId}, 'a', 'image')`);

    // put/putFile: a new version is counted once.
    await addVersion(assetId, v1, 40 * MIB, 'a/1.png');
    assert.equal((await usageOf()).activeBytes, 40 * MIB);

    // The same Shelf object is never charged twice: a newer version at the same path supersedes the older one.
    await addVersion(assetId, v2, 10 * MIB, 'a/1.png');
    let usage = await usageOf();
    assert.deepEqual([usage.activeBytes, usage.activeFileCount], [10 * MIB, 1]);

    // Soft delete keeps the bytes in the quota as trash; restore moves them back.
    await db.execute(sql`UPDATE assets SET trashed = true, trashed_at = now() WHERE id = ${assetId}`);
    usage = await usageOf();
    assert.deepEqual([usage.activeBytes, usage.trashBytes, usage.usedBytes], [0, 10 * MIB, 10 * MIB]);
    await db.execute(sql`UPDATE assets SET trashed = false, trashed_at = NULL WHERE id = ${assetId}`);
    assert.equal((await usageOf()).activeBytes, 10 * MIB);

    // Reconcile: no drift, then drift is detected and repaired.
    assert.equal((await reconcileWorkspaceLibraryLedger(db, workspaceId)).driftBytes, 0);
    await db.execute(sql`DELETE FROM library_quota_ledger WHERE workspace_id = ${workspaceId}`);
    const dry = await reconcileWorkspaceLibraryLedger(db, workspaceId);
    assert.deepEqual([dry.missingRows, dry.driftBytes], [1, -10 * MIB]);
    assert.equal((await usageOf()).usedBytes, 0, 'a dry run changes nothing');
    await reconcileWorkspaceLibraryLedger(db, workspaceId, { repair: true });
    assert.equal((await reconcileWorkspaceLibraryLedger(db, workspaceId)).driftBytes, 0);
    assert.equal((await usageOf()).activeBytes, 10 * MIB);

    // Deleting a version or the whole asset releases its bytes.
    await db.execute(sql`DELETE FROM asset_versions WHERE id = ${v2}`);
    assert.equal((await usageOf()).usedBytes, 0);
    await addVersion(assetId, randomUUID(), 5 * MIB, null);
    assert.equal((await usageOf()).usedBytes, 5 * MIB);
    await db.execute(sql`DELETE FROM assets WHERE id = ${assetId}`);
    assert.equal((await usageOf()).usedBytes, 0);
  } finally {
    await handle.pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
    await handle.pool.end();
  }
});

test('with PostgreSQL, reservations are held, released by their ticket and expire on their own', { skip: !connectionString }, async () => {
  const { handle, workspaceId } = await setup();
  const { db } = handle;
  const usageOf = () => getLibraryUsage(db, workspaceId, 'free', enforcing);
  const reserve = (requestId: string, sizeBytes: number, settings = enforcing) =>
    reserveLibraryCapacity(db, { workspaceId, plan: 'free', requestId, sizeBytes, settings });
  const ticket = async (id: string) =>
    db.execute(sql`INSERT INTO upload_tickets(id, workspace_id, purpose, filename, max_bytes, s3_staging_key, expires_at)
      VALUES (${id}, ${workspaceId}, 'library_asset', 'a.png', ${40 * MIB}, ${`k/${id}`}, now() + interval '1 hour')`);
  try {
    const one = randomUUID();
    const two = randomUUID();
    await ticket(one);
    await ticket(two);
    await reserve(`upload:${one}`, 60 * MIB);
    await assert.rejects(
      reserve(`upload:${two}`, 60 * MIB),
      (error: { code?: string; status?: number; details?: { availableBytes?: number } }) =>
        error.code === 'LIBRARY_QUOTA_EXCEEDED' && error.status === 413 && error.details?.availableBytes === 40 * MIB,
    );

    // An expired / aborted ticket releases its hold; a committed ticket consumes it.
    await db.execute(sql`UPDATE upload_tickets SET state = 'expired' WHERE id = ${one}`);
    assert.equal((await usageOf()).reservedBytes, 0);
    await reserve(`upload:${two}`, 60 * MIB);
    await db.execute(sql`UPDATE upload_tickets SET state = 'committed' WHERE id = ${two}`);
    assert.equal((await usageOf()).reservedBytes, 0);
    const states = await db.execute(sql`SELECT state FROM library_quota_reservations WHERE workspace_id = ${workspaceId} ORDER BY request_id`);
    assert.deepEqual(new Set(states.rows.map((row) => row.state)), new Set(['released', 'committed']));

    // Timeout release: an elapsed hold stops counting immediately and is marked expired.
    await reserve('generation:timeout', 50 * MIB, { ...enforcing, reservationTtlSec: 1 });
    assert.equal((await usageOf()).reservedBytes, 50 * MIB);
    // expires_at comes from the database clock: now() + ttl, independent of the app host clock.
    const skew = await db.execute(sql`
      SELECT extract(epoch FROM (expires_at - created_at)) AS ttl_secs,
             expires_at > now() - interval '1 second' AS fresh
      FROM library_quota_reservations
      WHERE workspace_id = ${workspaceId} AND request_id = 'generation:timeout'
    `);
    assert.ok(Math.abs(Number(skew.rows[0]?.ttl_secs) - 1) < 0.5);
    assert.equal(skew.rows[0]?.fresh, true);
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.equal((await usageOf()).reservedBytes, 0);
    assert.equal(await releaseExpiredLibraryReservations(db, workspaceId), 1);
  } finally {
    await handle.pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
    await handle.pool.end();
  }
});

test('with PostgreSQL, concurrent reservations cannot oversubscribe a workspace', { skip: !connectionString }, async () => {
  const { handle, workspaceId } = await setup();
  try {
    const attempts = await Promise.allSettled(
      Array.from({ length: 8 }, (_, index) =>
        reserveLibraryCapacity(handle.db, {
          workspaceId, plan: 'free', requestId: `upload:race-${index}`, sizeBytes: 30 * MIB, settings: enforcing,
        }),
      ),
    );
    assert.equal(attempts.filter((result) => result.status === 'fulfilled').length, 3, '100 MiB fits exactly three 30 MiB holds');
    const usage = await getLibraryUsage(handle.db, workspaceId, 'free', enforcing);
    assert.equal(usage.reservedBytes, 90 * MIB);
  } finally {
    await handle.pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
    await handle.pool.end();
  }
});

test('with PostgreSQL, project-media holds survive ticket commit until library_copy settles them', { skip: !connectionString }, async () => {
  const { handle, workspaceId } = await setup();
  const { db } = handle;
  try {
    const uploadId = randomUUID();
    await db.execute(sql`INSERT INTO upload_tickets(id, workspace_id, purpose, filename, max_bytes, s3_staging_key, expires_at)
      VALUES (${uploadId}, ${workspaceId}, 'project_asset', 'a.png', ${60 * MIB}, ${`k/${uploadId}`}, now() + interval '1 hour')`);
    await reserveLibraryCapacity(db, {
      workspaceId, plan: 'free', requestId: `project-upload:${uploadId}`, sizeBytes: 60 * MIB, settings: enforcing,
    });
    await db.execute(sql`UPDATE upload_tickets SET state = 'committed' WHERE id = ${uploadId}`);
    assert.equal((await getLibraryUsage(db, workspaceId, 'free', enforcing)).reservedBytes, 60 * MIB);
    await refreshLibraryCopyReservation(db, workspaceId, uploadId, 55 * MIB);
    assert.equal((await getLibraryUsage(db, workspaceId, 'free', enforcing)).reservedBytes, 55 * MIB);
    await assert.rejects(
      reserveLibraryCapacity(db, {
        workspaceId, plan: 'free', requestId: `project-upload:${randomUUID()}`, sizeBytes: 50 * MIB, settings: enforcing,
      }),
      (error: { code?: string }) => error.code === 'LIBRARY_QUOTA_EXCEEDED',
    );
    await settleLibraryCopyReservation(db, workspaceId, uploadId, 'committed');
    assert.equal((await getLibraryUsage(db, workspaceId, 'free', enforcing)).reservedBytes, 0);
  } finally {
    await handle.pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
    await handle.pool.end();
  }
});

test('with PostgreSQL, observe-only library copies tolerate a missing reservation', { skip: !connectionString }, async () => {
  const { handle, workspaceId } = await setup();
  try {
    assert.equal(await refreshLibraryCopyReservation(handle.db, workspaceId, randomUUID(), MIB, 1_800, undefined), true);
  } finally {
    await handle.pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
    await handle.pool.end();
  }
});

test('with PostgreSQL, hard-block library copies reject a missing hold when capacity is full', { skip: !connectionString }, async () => {
  const { handle, workspaceId } = await setup();
  const { db } = handle;
  try {
    const assetId = randomUUID();
    await db.execute(sql`INSERT INTO assets(id, workspace_id, name, modality) VALUES (${assetId}, ${workspaceId}, 'full', 'image')`);
    await db.execute(sql`INSERT INTO asset_versions(id, workspace_id, asset_id, source, filename, sha256, size_bytes, mime_type, display_name, shelf_project_id, shelf_path)
      VALUES (${randomUUID()}, ${workspaceId}, ${assetId}, 'upload', 'full.png', ${'b'.repeat(64)}, ${100 * MIB}, 'image/png', 'full', 'lib', 'full.png')`);
    assert.equal(await refreshLibraryCopyReservation(db, workspaceId, randomUUID(), 1, 1_800, 100 * MIB, true), false);
    assert.equal((await getLibraryUsage(db, workspaceId, 'free', enforcing)).usedBytes, 100 * MIB);
  } finally {
    await handle.pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
    await handle.pool.end();
  }
});

test('with PostgreSQL, unknown missing-hold limits follow fail-open policy', { skip: !connectionString }, async () => {
  const { handle, workspaceId } = await setup();
  try {
    assert.equal(await refreshLibraryCopyReservation(handle.db, workspaceId, randomUUID(), 100 * MIB, 1_800, undefined, true, true), true);
  } finally {
    await handle.pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
    await handle.pool.end();
  }
});

test('with PostgreSQL, missing-hold policy distinguishes observe-only and fail-closed', { skip: !connectionString }, async () => {
  const { handle, workspaceId } = await setup();
  try {
    assert.equal(await refreshLibraryCopyReservation(handle.db, workspaceId, randomUUID(), MIB, 1_800, undefined, false, false), true);
    assert.equal(await refreshLibraryCopyReservation(handle.db, workspaceId, randomUUID(), MIB, 1_800, undefined, true, false), false);
  } finally {
    await handle.pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
    await handle.pool.end();
  }
});

test('with PostgreSQL, locked refresh serializes against a concurrent reservation', { skip: !connectionString }, async () => {
  const { handle, workspaceId } = await setup();
  try {
    const oldId = randomUUID();
    await reserveLibraryCapacity(handle.db, { workspaceId, plan: 'free', requestId: `project-upload:${oldId}`, sizeBytes: 60 * MIB, settings: enforcing });
    await handle.db.execute(sql`UPDATE library_quota_reservations SET state = 'expired' WHERE request_id = ${`project-upload:${oldId}`}`);
    const [refresh, reserve] = await Promise.allSettled([
      refreshLibraryCopyReservationLocked(handle.db, workspaceId, oldId, 60 * MIB, 1_800, 100 * MIB, true, false),
      reserveLibraryCapacity(handle.db, { workspaceId, plan: 'free', requestId: `upload:${randomUUID()}`, sizeBytes: 50 * MIB, settings: enforcing }),
    ]);
    const refreshWon = refresh.status === 'fulfilled' && refresh.value === true;
    const reserveWon = reserve.status === 'fulfilled';
    assert.equal(Number(refreshWon) + Number(reserveWon), 1);
    if (refreshWon) assert.equal(reserve.status, 'rejected');
  } finally {
    await handle.pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
    await handle.pool.end();
  }
});

test('with PostgreSQL, concurrent generation reservations admit only one oversized estimate', { skip: !connectionString }, async () => {
  const { handle, workspaceId } = await setup();
  try {
    const guard = createLibraryQuotaGuard({ db: handle.db, gateway: { getBillingSummary: async () => ({ plan: 'free' }) }, config: { LIBRARY_QUOTA_HARD_BLOCK_ENABLED: true, LIBRARY_QUOTA_GENERATION_ESTIMATE_IMAGE_MIB: 600, LIBRARY_QUOTA_RESERVATION_TTL_SEC: 1_800 } as never });
    const ctx = { workspaceId, externalWorkspaceId: undefined } as never;
    const results = await Promise.allSettled([
      guard.reserveGeneration(ctx, randomUUID(), 'image'),
      guard.reserveGeneration(ctx, randomUUID(), 'image'),
    ]);
    assert.equal(results.filter((result) => result.status === 'fulfilled' && result.value === true).length, 1);
    assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  } finally {
    await handle.pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
    await handle.pool.end();
  }
});

test('with PostgreSQL, expired holds are rejected after another hold fills the persisted limit', { skip: !connectionString }, async () => {
  const { handle, workspaceId } = await setup();
  const { db } = handle;
  try {
    const oldId = randomUUID();
    await reserveLibraryCapacity(db, { workspaceId, plan: 'free', requestId: `project-upload:${oldId}`, sizeBytes: 60 * MIB, settings: enforcing });
    await db.execute(sql`UPDATE library_quota_reservations SET state = 'expired' WHERE request_id = ${`project-upload:${oldId}`}`);
    await reserveLibraryCapacity(db, { workspaceId, plan: 'free', requestId: `upload:${randomUUID()}`, sizeBytes: 50 * MIB, settings: enforcing });
    assert.equal(await refreshLibraryCopyReservation(db, workspaceId, oldId, 60 * MIB, 1_800, 100 * MIB), false);
    const state = await db.execute(sql`SELECT state FROM library_quota_reservations WHERE request_id = ${`project-upload:${oldId}`}`);
    assert.equal(state.rows[0]?.state, 'released');
  } finally {
    await handle.pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
    await handle.pool.end();
  }
});

test('with PostgreSQL, released generation holds reactivate with the current persisted limit', { skip: !connectionString }, async () => {
  const { handle, workspaceId } = await setup();
  try {
    const requestId = `generation:${randomUUID()}`;
    await reserveLibraryCapacity(handle.db, { workspaceId, plan: 'free', requestId, sizeBytes: 1, settings: enforcing });
    await handle.pool.query('UPDATE library_quota_reservations SET state=$1 WHERE workspace_id=$2 AND request_id=$3', ['released', workspaceId, requestId]);
    assert.equal(await refreshLibraryCopyReservation(handle.db, workspaceId, requestId, 2, enforcing.reservationTtlSec, enforcing.tiers.free, true, false, requestId), true);
    const row = await handle.pool.query('SELECT state, reserved_bytes FROM library_quota_reservations WHERE workspace_id=$1 AND request_id=$2', [workspaceId, requestId]);
    assert.equal(row.rows[0]?.state, 'active');
    assert.equal(Number(row.rows[0]?.reserved_bytes), 2);
  } finally {
    await handle.pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
    await handle.pool.end();
  }
});

test('with PostgreSQL, expired unrelated active holds do not block a refreshed reservation', { skip: !connectionString }, async () => {
  const { handle, workspaceId } = await setup();
  try {
    const target = `project-upload:${randomUUID()}`;
    const unrelated = `project-upload:${randomUUID()}`;
    await reserveLibraryCapacity(handle.db, { workspaceId, plan: 'free', requestId: target, sizeBytes: 1, settings: enforcing });
    await reserveLibraryCapacity(handle.db, { workspaceId, plan: 'free', requestId: unrelated, sizeBytes: 50 * MIB, settings: enforcing });
    await handle.pool.query("UPDATE library_quota_reservations SET expires_at=now() - interval '1 minute' WHERE workspace_id=$1 AND request_id=$2", [workspaceId, unrelated]);
    assert.equal(await refreshLibraryCopyReservation(handle.db, workspaceId, target, 90 * MIB, enforcing.reservationTtlSec, enforcing.tiers.free, true, false, target), true);
  } finally {
    await handle.pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
    await handle.pool.end();
  }
});

test('with PostgreSQL, queued cancellation releases a generation hold', { skip: !connectionString }, async () => {
  const { handle, workspaceId } = await setup();
  const jobId = randomUUID();
  try {
    await handle.pool.query("INSERT INTO jobs(id, workspace_id, kind, state, stage, input_payload) VALUES($1,$2,'media_generate','queued','queued','{}')", [jobId, workspaceId]);
    await reserveLibraryCapacity(handle.db, { workspaceId, plan: 'free', requestId: `generation:${jobId}`, sizeBytes: 123, settings: enforcing });
    assert.equal(await heldReservationBytes(handle.db, workspaceId), 123);
    await cancelWorkspaceMediaJob({
      db: handle.db,
      queues: { enqueueMediaGenerate: async () => ({}) as never },
      eventBus: { publish: async () => 1 },
      assertOAuthProjectAccess: async () => {},
      libraryQuotaHardBlockEnabled: true,
    }, { workspaceId } as never, jobId);
    assert.equal(await heldReservationBytes(handle.db, workspaceId), 0);
  } finally {
    await handle.pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
    await handle.pool.end();
  }
});

test('with PostgreSQL, reconcile reads one snapshot while triggers write concurrently', { skip: !connectionString }, async () => {
  const { handle, workspaceId } = await setup();
  const { db } = handle;
  try {
    const assetId = randomUUID();
    await db.execute(sql`INSERT INTO assets(id, workspace_id, name, modality) VALUES (${assetId}, ${workspaceId}, 'a', 'image')`);
    const versions = Array.from({ length: 12 }, () => randomUUID());
    for (const [index, versionId] of versions.entries()) {
      await db.execute(sql`INSERT INTO asset_versions(id, workspace_id, asset_id, source, filename, sha256, size_bytes, mime_type, display_name, shelf_project_id, shelf_path)
        VALUES (${versionId}, ${workspaceId}, ${assetId}, 'upload', 'media.png', ${'a'.repeat(64)}, ${MIB}, 'image/png', 'a', 'lib', ${`p/${index}.png`})`);
    }
    // Writers keep flipping the asset between active and trash (trigger-synced) while repairs run.
    let writing = true;
    const writer = (async () => {
      for (let flip = 0; writing; flip++) {
        const trashed = flip % 2 === 0;
        await db.execute(sql`UPDATE assets SET trashed = ${trashed}, trashed_at = ${trashed ? sql`now()` : sql`NULL`} WHERE id = ${assetId}`);
      }
    })();
    for (let round = 0; round < 15; round++) {
      const result = await reconcileWorkspaceLibraryLedger(db, workspaceId, { repair: true });
      assert.equal(result.driftBytes, 0, `no phantom drift in round ${round}`);
    }
    writing = false;
    await writer;
    const final = await getLibraryUsage(db, workspaceId, 'free', enforcing);
    assert.equal(final.usedBytes, 12 * MIB);
    assert.equal((await reconcileWorkspaceLibraryLedger(db, workspaceId)).driftBytes, 0);
    const indexes = (await handle.pool.query(`SELECT indexname FROM pg_indexes WHERE tablename='library_quota_ledger'`)).rows
      .map((row: { indexname: string }) => row.indexname);
    assert.ok(indexes.includes('idx_library_quota_ledger_live_asset') && indexes.includes('idx_library_quota_ledger_live_shelf'));
  } finally {
    await handle.pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
    await handle.pool.end();
  }
});

async function directUploads(t: TestContext, enabled = true, freeBytes = 100) {
  const { handle, workspaceId, userId } = await setup();
  const { pool, db } = handle;
  t.after(async () => {
    try {
      await pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
      await pool.query('DELETE FROM users WHERE id=$1', [userId]);
    } finally {
      await handle.close();
    }
  });
  const auth: AuthContext = {
    workspaceId, userId, role: 'owner', scopes: ['assets:write'], authMode: 'dev', authMethod: 'dev_bypass',
  };
  const config = parseConfig({
    APP_PRODUCT: 'opengame', AUTH_MODE: 'dev', MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: connectionString, REDIS_URL: 'redis://localhost',
    LIBRARY_QUOTA_HARD_BLOCK_ENABLED: String(enabled),
    LIBRARY_QUOTA_TIERS_GIB_JSON: JSON.stringify({ free: freeBytes / 2 ** 30, plus: 2 * freeBytes / 2 ** 30 }),
  } as NodeJS.ProcessEnv);
  const billing = { plan: 'free', calls: 0 };
  const gateway = { getBillingSummary: async () => {
    billing.calls++;
    return { plan: billing.plan };
  } };
  const libraryQuota = createLibraryQuotaGuard({ db, config, gateway });
  const library = new FakeLibraryFileStore();
  const storage = new InMemoryStorage();
  const queues = { enqueueMediaIngest: async () => ({} as never) };
  const service = new AssetLibraryService({ db, library, storage, libraryQuota, queues });
  const prepare = async (byte: number) => {
    const { uploadId, s3StagingKey } = await service.createUploadTicket(auth, {
      filename: 'a.jpg', mimeType: 'image/jpeg', sizeBytes: 100,
    });
    await storage.putObject(s3StagingKey, Buffer.alloc(100, byte), 'image/jpeg');
    const { jobId } = await service.confirmUploadTicket(auth, uploadId);
    assert.ok(jobId);
    const run = () => handleUploadCommitJob({
      db, storage, library, libraryQuota, libraryQuotaHardBlockEnabled: enabled,
      workerId: 'upload-worker', logger: createLogger(), eventBus: { publish: async () => 1 },
      probeMedia: async () => ({ modality: 'image', mimeType: 'image/jpeg', extension: 'jpg', sizeBytes: 100 }),
      generateThumbnailBuffer: async () => null,
    }, { workspaceId, uploadId, jobId, purpose: 'library_asset', name: 'a.jpg' });
    const assertFile = async () => {
      const { rows } = await pool.query(
        'SELECT shelf_project_id, shelf_path FROM asset_versions WHERE workspace_id=$1 AND job_id=$2',
        [workspaceId, jobId],
      );
      assert.equal(rows.length, 1);
      const key = rows[0].shelf_project_id + ':' + rows[0].shelf_path;
      assert.deepEqual(library.files.get(key)?.body, Buffer.alloc(100, byte));
      return key;
    };
    return { run, uploadId, jobId, assertFile, key: 'upload:' + uploadId };
  };
  const usage = () => getLibraryUsage(db, workspaceId, 'free', libraryQuota.settings);
  return { prepare, usage, pool, library, billing, service, storage, queues, auth };
}

for (const outcome of ['non-media', 'queue failure', 'ticket failure', 'pending copy']) {
  test(`instant project upload reservation with ${outcome}`, { skip: !connectionString }, async t => {
    const { pool, service, auth, storage, queues, billing, usage } = await directUploads(t);
    const projectId = randomUUID();
    const sessionId = randomUUID();
    const sha = 'a'.repeat(64);
    const key = workspaceBlobKey(auth.workspaceId, sha);
    const mime = outcome === 'non-media' ? 'application/pdf' : 'audio/mpeg';
    await pool.query("INSERT INTO sessions(id,workspace_id,title) VALUES ($1,$2,'test')", [sessionId, auth.workspaceId]);
    await pool.query(`INSERT INTO projects(id,workspace_id,session_id,title,revision)
      VALUES ($1,$2,$3,'test',repeat('0',64))`, [projectId, auth.workspaceId, sessionId]);
    await pool.query(`INSERT INTO workspace_blobs(workspace_id,sha256,size_bytes,s3_key,mime_type,ref_count)
      VALUES ($1,$2,100,$3,$4,1)`, [auth.workspaceId, sha, key, mime]);
    await storage.putObject(key, Buffer.alloc(100), mime);
    const copy = t.mock.method(queues, 'enqueueMediaIngest', async () => {
      if (outcome === 'queue failure') throw new Error('Queue unavailable');
    });
    // A missing user makes the ticket FK fail at the end of the instant commit transaction.
    const caller = outcome === 'ticket failure' ? { ...auth, userId: randomUUID() } : auth;
    const ticket = service.createUploadTicket(caller, {
      purpose: 'project_asset', targetProjectId: projectId, targetPath: 'assets/a.mp3',
      filename: 'a.mp3', mimeType: 'image/png', sizeBytes: 100, expectedSha256: sha, allowInstantCommit: true,
    });
    if (outcome === 'ticket failure') {
      await assert.rejects(ticket, { code: '23503', constraint: 'upload_tickets_user_id_users_id_fk' });
    } else {
      assert.equal((await ticket).instantCommitted, true);
    }
    assert.equal(billing.calls, outcome === 'non-media' ? 0 : 1);
    assert.equal(copy.mock.callCount(), outcome === 'queue failure' || outcome === 'pending copy' ? 1 : 0);
    assert.equal((await usage()).reservedBytes, outcome === 'pending copy' ? 100 : 0);
  });
}

for (const state of ['expired', 'released', 'missing']) {
  test(`direct upload checks the ledger after a competing commit (hold=${state})`, { skip: !connectionString }, async t => {
    const { prepare, usage, pool, library, billing } = await directUploads(t);
    billing.plan = 'plus';
    const a = await prepare(1);
    if (state === 'missing') {
      await pool.query('DELETE FROM library_quota_reservations WHERE request_id=$1', [a.key]);
    } else {
      await pool.query('UPDATE library_quota_reservations SET state=$1 WHERE request_id=$2', [state, a.key]);
    }
    billing.plan = 'free';
    const b = await prepare(2);
    await b.run();
    if (state !== 'missing') billing.plan = 'unknown';
    await assert.rejects(a.run(), { code: 'LIBRARY_QUOTA_EXCEEDED' });
    assert.equal((await usage()).usedBytes, 100);
    assert.equal(library.files.size, 2);
    await b.assertFile();
  });
}

for (const enabled of [true, false]) {
  test(`direct upload rechecks after both deadlines pass during storage (enabled=${enabled})`, { skip: !connectionString }, async t => {
    const { prepare, usage, pool, library, billing } = await directUploads(t, enabled);
    const a = await prepare(1);
    const put = library.putFile.bind(library);
    library.putFile = async input => {
      const receipt = await put(input);
      library.putFile = put;
      await pool.query('UPDATE upload_tickets SET expires_at=now() WHERE id=$1', [a.uploadId]);
      await pool.query('UPDATE library_quota_reservations SET expires_at=now() WHERE request_id=$1', [a.key]);
      await (await prepare(2)).run();
      assert.equal(library.files.size, 2);
      return receipt;
    };
    if (enabled) await assert.rejects(a.run(), { code: 'LIBRARY_QUOTA_EXCEEDED' });
    else {
      await a.run();
      assert.equal(billing.calls, 0);
    }
    assert.equal((await usage()).usedBytes, enabled ? 100 : 200);
    assert.equal(library.files.size, 2);
  });
}

test('direct upload rechecks S3 fallback bytes and registers rejected blobs for GC', { skip: !connectionString }, async t => {
  const { prepare, usage, pool, library, billing } = await directUploads(t, true, 50);
  billing.plan = 'plus';
  const a = await prepare(1);
  library.failNextPut = libraryStorageLimit(undefined, 'file_bytes');
  billing.plan = 'free';
  await assert.rejects(a.run(), { code: 'LIBRARY_QUOTA_EXCEEDED' });
  assert.equal((await usage()).usedBytes, 0);
  const { rows } = await pool.query(
    'SELECT b.ref_count, j.state, j.error_code FROM workspace_blobs b JOIN jobs j ON j.workspace_id=b.workspace_id WHERE j.id=$1',
    [a.jobId],
  );
  assert.deepEqual(rows, [{ ref_count: 0, state: 'failed', error_code: 'LIBRARY_QUOTA_EXCEEDED' }]);
});

test('direct upload keeps fail-open behavior without a known limit or reservation', { skip: !connectionString }, async t => {
  const { prepare, usage, billing } = await directUploads(t);
  billing.plan = 'unknown';
  await (await prepare(1)).run();
  assert.equal(billing.calls, 2);
  assert.equal((await usage()).usedBytes, 100);
});

test('two expired direct uploads can commit only one copy at the workspace limit', { skip: !connectionString }, async t => {
  const { prepare, usage, pool, library } = await directUploads(t);
  const expire = (key: string) => pool.query('UPDATE library_quota_reservations SET expires_at=now() WHERE request_id=$1', [key]);
  const a = await prepare(1);
  await expire(a.key);
  const b = await prepare(1);
  await expire(b.key);
  const outcomes = await Promise.allSettled([a.run(), b.run()]);
  const failures = outcomes.filter(result => result.status === 'rejected');
  assert.equal(failures.length, 1);
  assert.equal(failures[0].reason.code, 'LIBRARY_QUOTA_EXCEEDED');
  assert.equal((await usage()).usedBytes, 100);
  assert.equal(library.files.size, 2);
  await (outcomes[0].status === 'fulfilled' ? a : b).assertFile();
});

test('replay preserves both committed files when the store reuses the first receipt', { skip: !connectionString }, async t => {
  const { prepare, usage, library, billing } = await directUploads(t);
  billing.plan = 'plus';
  const a = await prepare(1);
  const b = await prepare(2);
  await b.run();
  const put = library.put.bind(library);
  library.put = async input => {
    const receipt = await put(input);
    library.put = async () => receipt;
    await a.run();
    assert.equal(await a.assertFile(), receipt.projectId + ':' + receipt.path);
    billing.plan = 'free';
    return receipt;
  };
  await assert.rejects(a.run(), { code: 'LIBRARY_QUOTA_EXCEEDED' });
  assert.equal((await usage()).usedBytes, 200);
  await a.assertFile();
  await b.assertFile();
  assert.equal(library.trace.some(entry => entry.startsWith('remove:')), false);
});

const redisUrl = testEnv.OPENMOTION_TEST_REDIS_URL;
test('queueReplay preserves the file committed by the replacement worker after a late quota rejection', {
  skip: !connectionString || !redisUrl, timeout: 15_000,
}, async t => {
  const { prepare, usage, library, billing, pool } = await directUploads(t, true, 50);
  billing.plan = 'plus';
  const a = await prepare(1);
  const connection = new Redis(redisUrl!, { maxRetriesPerRequest: null });
  const queue = new Queue('receipt-' + randomUUID(), { connection });
  const job = await queue.add('upload_commit', { uploadId: a.uploadId }, { jobId: a.jobId, attempts: 3 });
  const written = Promise.withResolvers<string>();
  const resume = Promise.withResolvers<void>();
  const put = library.put.bind(library);
  library.put = async input => {
    library.put = put;
    const receipt = await put(input);
    written.resolve(receipt.projectId + ':' + receipt.path);
    await resume.promise;
    return receipt;
  };
  const attempts: number[] = [];
  let failure: unknown;
  const old = new Worker(queue.name, async j => {
    attempts.push(j.stalledCounter);
    try {
      return await a.run();
    } catch (error) {
      failure = error;
      throw error;
    }
  }, { connection, skipLockRenewal: true, skipStalledCheck: true, lockDuration: 350 });
  old.on('error', error => assert.match(error.message, /Missing lock/));
  let replacement: Worker | undefined;
  try {
    const path = await written.promise;
    await old.pause(true);
    replacement = new Worker(queue.name, async j => {
      attempts.push(j.stalledCounter);
      return a.run();
    }, { connection, stalledInterval: 80 });
    await t.waitFor(async () => assert.equal(await job.getState(), 'completed'), { timeout: 8000 });
    assert.deepEqual(attempts, [0, 1]);
    assert.equal((await pool.query('SELECT state FROM jobs WHERE id=$1', [a.jobId])).rows[0].state, 'completed');
    assert.equal(await a.assertFile(), path);
    billing.plan = 'free';
    resume.resolve();
    await old.close();
    assert.ok(failure instanceof Error && 'code' in failure);
    assert.equal(failure.code, 'LIBRARY_QUOTA_EXCEEDED');
    assert.equal((await pool.query('SELECT state FROM jobs WHERE id=$1', [a.jobId])).rows[0].state, 'completed');
    assert.equal((await pool.query('SELECT state FROM upload_tickets WHERE id=$1', [a.uploadId])).rows[0].state, 'committed');
    assert.equal(await job.getState(), 'completed');
    assert.equal((await usage()).usedBytes, 100);
    assert.equal(await a.assertFile(), path);
    assert.equal(library.trace.some(entry => entry.startsWith('remove:')), false);
  } finally {
    resume.resolve();
    await old.close();
    await replacement?.close();
    await queue.obliterate({ force: true });
    await queue.close();
    await connection.quit();
  }
});
