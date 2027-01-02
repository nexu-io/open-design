import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Hono } from 'hono';
import { createLibraryUsageRoutes } from '../../src/routes/library-usage.ts';
import { createLibraryQuotaGuard, reconcileWorkspaceLibraryLedger } from '../../src/services/library-quota-ledger.ts';
import { createDb, createDbPool } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';

const migrations = fileURLToPath(new URL('../../src/db/migrations', import.meta.url));

async function setup(t: TestContext, base: string, initialEntryCount = 30) {
  const admin = createDbPool({ connectionString: base, max: 1 });
  const name = 'quota_' + randomUUID().replaceAll('-', '');
  const url = new URL(base);
  url.pathname = '/' + name;
  const connectionString = url.toString();
  const pool = createDbPool({ connectionString });
  const folder = await mkdtemp(path.join(tmpdir(), 'quota-migration-'));
  t.after(async () => {
    await pool.end();
    try {
      await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } finally {
      await admin.end();
      await rm(folder, { recursive: true, force: true });
    }
  });
  await admin.query(`CREATE DATABASE "${name}"`);
  await cp(migrations, folder, { recursive: true });
  const meta = path.join(folder, 'meta/_journal.json');
  const original = await readFile(meta, 'utf8');
  const journal = JSON.parse(original);
  const expectedEntries = [...journal.entries];
  journal.entries.length = initialEntryCount;
  await writeFile(meta, JSON.stringify(journal));
  await runMigrations({ connectionString, migrationsFolder: folder });
  await writeFile(meta, original);
  await pool.query(`
    INSERT INTO users(oidc_sub,display_name) VALUES ('fixture','Owner');
    INSERT INTO workspaces(slug,name,owner_user_id,library_shelf_project_id) SELECT 'w','W',id,'shelf' FROM users;
    INSERT INTO assets(workspace_id,name,modality) SELECT id,'asset','image' FROM workspaces;
  `);
  const history = async () => (await pool.query('SELECT * FROM drizzle.__drizzle_migrations ORDER BY id')).rows;
  return { pool, connectionString, folder, history, expectedEntries, initialEntryCount };
}

export function registerQuotaMigrationTests(base: string | undefined) {
  test('upgrading from 0048 releases failed and expired project holds but protects pending copies', { skip: !base }, async t => {
    const { pool, connectionString, history, expectedEntries } = await setup(t, base!, 49);
    const original = await history();
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    await pool.query(`INSERT INTO upload_tickets(id,workspace_id,purpose,filename,max_bytes,s3_staging_key,expires_at)
      SELECT ticket, w.id, 'project_asset', 'a.png', 42, ticket::text, now() + interval '1 hour'
      FROM workspaces w CROSS JOIN unnest($1::uuid[]) AS ids(ticket)`, [ids]);
    await pool.query(`INSERT INTO library_quota_reservations(workspace_id,request_id,reserved_bytes,expires_at)
      SELECT workspace_id, 'project-upload:' || id, max_bytes, expires_at FROM upload_tickets`);
    await pool.query("UPDATE upload_tickets SET state='committed' WHERE id=$1", [ids[2]]);

    await runMigrations({ connectionString });
    const migrated = await history();
    assert.deepEqual(migrated.slice(0, original.length), original);
    assert.deepEqual(migrated.map(row => Number(row.created_at)), expectedEntries.map(entry => entry.when));
    await runMigrations({ connectionString });
    assert.deepEqual(await history(), migrated);

    // A stale cancellation from an older client can arrive after the project file committed.
    await pool.query("UPDATE upload_tickets SET state=CASE WHEN id=$1 THEN 'failed' ELSE 'expired' END", [ids[0]]);
    const { rows } = await pool.query(`SELECT state FROM library_quota_reservations
      ORDER BY array_position($1::text[], request_id)`, [ids.map(id => 'project-upload:' + id)]);
    assert.deepEqual(rows.map(row => row.state), ['released', 'released', 'active']);
  });

  test('a blocked quota migration rolls back the entire batch and releases the startup lock for retry', { skip: !base }, async t => {
    const { pool, connectionString, history, expectedEntries, initialEntryCount } = await setup(t, base!);
    const writer = await pool.connect();
    try {
      await writer.query('BEGIN');
      await writer.query('LOCK TABLE asset_versions IN ROW EXCLUSIVE MODE');
      await assert.rejects(runMigrations({ connectionString, statementTimeoutMs: 15_000 }), { code: '55P03' });
      const result = await writer.query(`
        SELECT to_regclass('idx_auth_sessions_lineage_root') IS NOT NULL AS lineage,
          to_regclass('studio_products') IS NOT NULL AS products, library_shelf_shard_project_ids AS shards,
          to_regclass('library_quota_ledger') AS ledger, to_regclass('library_quota_reservations') AS reservations,
          NOT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND granted
            AND database=(SELECT oid FROM pg_database WHERE datname=current_database())) AS unlocked FROM workspaces
      `);
      assert.deepEqual(result.rows[0], { lineage: false, products: false, shards: [], ledger: null, reservations: null, unlocked: true });
    } finally {
      await writer.query('ROLLBACK');
      writer.release();
    }
    const partial = await history();
    assert.equal(partial.length, initialEntryCount);
    assert.equal(Number(partial.at(-1).created_at), 1798012800000);
    await runMigrations({ connectionString });
    const complete = await history();
    assert.deepEqual(complete.slice(0, initialEntryCount), partial);
    assert.equal(complete.length, expectedEntries.length);
    assert.equal(Number(complete.at(-1).created_at), expectedEntries.at(-1).when);
    assert.equal(
      Number(complete[expectedEntries.findIndex(entry => entry.tag === '0033_library_quota_ledger')].created_at),
      expectedEntries.find(entry => entry.tag === '0033_library_quota_ledger').when,
    );
    assert.equal(
      Number(complete[expectedEntries.findIndex(entry => entry.tag === '0037_channels')].created_at),
      expectedEntries.find(entry => entry.tag === '0037_channels').when,
    );
    assert.deepEqual(complete.map(row => Number(row.created_at)), expectedEntries.map(entry => entry.when));
  });

  test('a second migration process waits beyond the DDL lock timeout and exits without replaying SQL', { skip: !base }, async t => {
    const { pool, connectionString, folder, history, expectedEntries } = await setup(t, base!);
    const file = path.join(folder, '0033_library_quota_ledger.sql');
    await writeFile(file, 'SELECT pg_sleep(8);\n--> statement-breakpoint\n' + await readFile(file, 'utf8'));
    const start = () => promisify(execFile)(process.execPath, ['--input-type=module', '-e',
      "import {runMigrations} from './src/db/migrate.ts'; await runMigrations({migrationsFolder:process.argv[1]})", folder],
    { env: { DATABASE_URL: connectionString }, timeout: 30_000 });
    const first = start();
    const second = (async () => {
      await t.waitFor(async () => {
        const result = await pool.query(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event='PgSleep'`);
        assert.equal(result.rowCount, 1);
      }, { timeout: 10_000 });
      const started = Date.now();
      await start();
      assert.ok(Date.now() - started > 5_000);
    })();
    await Promise.all([first, second]);
    assert.equal((await history()).length, expectedEntries.length);
  });

  async function historical(t: TestContext, count = 1) {
    const { pool, connectionString } = await setup(t, base!);
    await pool.query(`
      INSERT INTO asset_versions(workspace_id,asset_id,source,filename,sha256,size_bytes,mime_type,shelf_project_id,shelf_path)
      SELECT workspace_id,id,'upload',i::text,repeat('a',64),42,'image/png','shelf','p'||i
      FROM assets CROSS JOIN generate_series(1,$1::int) i
    `, [count]);
    await runMigrations({ connectionString });
    const workspaceId = String((await pool.query('SELECT id FROM workspaces')).rows[0].id);
    return { pool, db: createDb(pool), workspaceId, connectionString };
  }

  test('usage reports recorded bytes while historical versions await backfill', { skip: !base }, async t => {
    const { pool, db, workspaceId } = await historical(t, 3);
    const app = new Hono();
    const guard = createLibraryQuotaGuard({ db, gateway: { getBillingSummary: async () => ({ plan: 'free' }) } });
    app.route('/', createLibraryUsageRoutes({ db, guard, auth: async (c, next) => {
      c.set('auth', { workspaceId, userId: randomUUID(), role: 'owner', scopes: ['assets:read'] } as never);
      await next();
    } }));
    const usage = async (active: number, trash = 0) => {
      const response = await app.request(`/workspaces/${workspaceId}/library/usage`);
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.deepEqual([data.activeBytes, data.trashBytes, data.usedBytes, data.hardBlocked], [active, trash, active + trash, false]);
    };
    await usage(0);
    await pool.query("UPDATE asset_versions SET size_bytes=99 WHERE filename='1'");
    await pool.query("DELETE FROM asset_versions WHERE filename='2'");
    await pool.query('UPDATE assets SET trashed=true, trashed_at=now()');
    await usage(0);
    await pool.query('UPDATE assets SET trashed=false, trashed_at=NULL');
    await usage(0);
    await pool.query(`
      INSERT INTO asset_versions(workspace_id,asset_id,source,filename,sha256,size_bytes,mime_type,shelf_project_id,shelf_path)
      SELECT workspace_id,id,'upload','replacement',repeat('b',64),70,'image/png','shelf','p1' FROM assets
    `);
    await usage(70);
    await pool.query('UPDATE assets SET trashed=true, trashed_at=now()');
    await usage(0, 70);
    await pool.query("DELETE FROM asset_versions WHERE filename='replacement'");
    await usage(0);
    await reconcileWorkspaceLibraryLedger(db, workspaceId, { repair: true });
    await usage(0, 42);
    await pool.query('DELETE FROM assets');
    await usage(0);
  });

  for (const action of ['trash', 'delete']) {
    test(`repair rechecks a missing version after a concurrent ${action}`, { skip: !base }, async t => {
      const { pool, db, workspaceId } = await historical(t);
      const writer = await pool.connect();
      try {
        await writer.query('BEGIN');
        await writer.query(action === 'trash' ? 'UPDATE assets SET trashed=true, trashed_at=now()' : 'DELETE FROM assets');
        const repairing = reconcileWorkspaceLibraryLedger(db, workspaceId, { repair: true, page: { limit: 1 } });
        await t.waitFor(async () => {
          const blocked = await writer.query(`SELECT DISTINCT 1 FROM pg_locks
            WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))`);
          assert.equal(blocked.rowCount, 1);
        }, { timeout: 1500 });
        await writer.query('COMMIT');
        await repairing;
        const { rows } = await pool.query('SELECT state FROM library_quota_ledger');
        assert.deepEqual(rows, action === 'trash' ? [{ state: 'trash' }] : []);
      } finally {
        await writer.query('ROLLBACK');
        writer.release();
      }
    });
  }

  test('quota audit is read-only and repair resumes within a workspace without double billing', { skip: !base }, async t => {
    const { connectionString, pool, workspaceId } = await historical(t, 7);
    const run = async (...args: string[]) => {
      const { stdout } = await promisify(execFile)(process.execPath, [
        'scripts/reconcile-library-quota.ts', '--batch-size', '2', '--delay-ms', '0', ...args,
      ], { env: { DATABASE_URL: connectionString, TMPDIR: tmpdir() } });
      return JSON.parse(stdout.trim().split('\n').at(-1)!) as { differences: number; batches: number; resume: string };
    };
    await assert.rejects(run('--workspace', randomUUID()));
    assert.equal((await run()).differences, 7);
    assert.equal((await pool.query('SELECT * FROM library_quota_ledger')).rowCount, 0);
    const part = await run('--repair', '--max-batches', '1');
    assert.equal(part.differences, 2);
    assert.equal((await run('--repair', '--workspace', workspaceId, '--resume', part.resume)).differences, 5);
    assert.equal((await run('--repair')).differences, 0);
    assert.equal((await pool.query('SELECT * FROM library_quota_ledger')).rowCount, 7);
    await pool.query("UPDATE library_quota_ledger SET state='released' WHERE shelf_path='p1'");
    await pool.query("UPDATE library_quota_ledger SET state='pending_delete' WHERE shelf_path='p2'");
    assert.equal((await run('--repair')).differences, 0);
    assert.equal((await pool.query("SELECT * FROM library_quota_ledger WHERE state='active'")).rowCount, 5);
  });
}
