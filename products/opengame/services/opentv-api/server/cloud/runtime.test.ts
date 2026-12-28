import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { Client } from 'pg';
import { atlasConnectionUrl, legacyBaseline, migrate, orderedMigrations } from '../db/migrate.ts';
import { runtime } from './runtime.ts';

test('runtime accepts any database name and rejects missing or malformed URLs', () => {
  for (const database of ['open_design_tv', 'opentv', 'custom_db']) {
    const DATABASE_URL = 'postgresql://db.example.org/' + database + '?sslmode=require';
    assert.equal(runtime({ env: { DATABASE_URL } }).connectionString, DATABASE_URL);
  }
  for (const DATABASE_URL of [undefined, '', 'invalid url']) {
    assert.throws(() => runtime({ env: { DATABASE_URL } }), /DATABASE_URL/);
  }
});

test('migration URLs reject search_path before connecting', async () => {
  await assert.rejects(migrate('postgres://localhost/unused?sslmode=require&search_path=other'),
    /DATABASE_URL.*search_path/);
});

test('atlasConnectionUrl strips Node pg uselibpqcompat while preserving libpq parameters', () => {
  const cleaned = atlasConnectionUrl(
    new URL('postgresql://user:pass@db.example.org:5432/open_design_tv?sslmode=require&uselibpqcompat=true&useLibpqCompat=true&lock_timeout=5000'),
  );
  assert.equal(cleaned.href, 'postgresql://user:pass@db.example.org:5432/open_design_tv?sslmode=require&lock_timeout=5000');
});

test('Atlas adoption requires a known contiguous OpenTV prefix', () => {
  assert.equal(legacyBaseline([]), undefined);
  assert.equal(legacyBaseline(['0002_assets.sql', '0001_core.sql']), '20261201000002');
  assert.throws(() => legacyBaseline(['0001_other.sql']), /Unknown/);
  assert.throws(() => legacyBaseline(['0002_assets.sql']), /Gap/);
  assert.throws(() => orderedMigrations(['20261201000001_core.sql', '20261201000001_other.sql']), /Duplicate/);
});

// Requires CREATEDB so the two init containers can use the real public schema
// and legacy ledger without touching the caller's database.
const adminUrl = process.env.OPENTV_ATLAS_TEST_DATABASE_URL;
test('two init containers adopt a populated legacy database once and preserve canvas metadata',
  { skip: !adminUrl }, async () => {
    const admin = new Client({ connectionString: adminUrl! });
    const name = 'atlas_' + randomUUID().replaceAll('-', '');
    const url = new URL(adminUrl!);
    url.pathname = '/' + name;
    await admin.connect();
    try {
      await admin.query('CREATE DATABASE ' + name);
      const client = new Client({ connectionString: url.href });
      try {
        await client.connect();
        const dir = new URL('../db/migrations/', import.meta.url);
        const files = orderedMigrations(await readdir(dir));
        await client.query('CREATE SCHEMA migration_history');
        await client.query('CREATE TABLE migration_history.applied (version text PRIMARY KEY)');
        for (const file of files.slice(0, 12)) {
          await client.query(await readFile(new URL(file, dir), 'utf8'));
          await client.query('INSERT INTO migration_history.applied VALUES ($1)', [file.slice(10)]);
        }
        await client.query(`INSERT INTO tv_projects (workspace_id, project_id, owner_member_id, title)
          VALUES ('w', 'p', 'm', 'existing')`);
        await client.query(`INSERT INTO tv_canvases (workspace_id, project_id, canvas_id, graph)
          VALUES ('w', 'p', 'c', '{"aspectRatio":"16:9","projectKind":"video"}')`);
        const attempts = await Promise.allSettled([migrate(url.href), migrate(url.href)]);
        const applied = attempts.flatMap(result => {
          if (result.status === 'rejected') throw result.reason;
          return result.value;
        });
        assert.deepEqual(applied, files.slice(12));
        assert.deepEqual(await migrate(url.href), []);
        assert.equal((await client.query('SELECT version FROM migration_history.applied')).rowCount, 12);
        assert.equal((await client.query('SELECT version FROM public.atlas_schema_revisions')).rowCount, files.length);
        assert.deepEqual((await client.query(
          'SELECT title, active_canvas_id, aspect_ratio, kind, visibility FROM tv_projects')).rows,
        [{ title: 'existing', active_canvas_id: 'c', aspect_ratio: '16:9', kind: 'video', visibility: 'team' }]);
      } finally {
        await client.end();
        await admin.query('DROP DATABASE ' + name);
      }
    } finally {
      await admin.end();
    }
  });

for (const count of [0, 1]) {
  test(`Atlas retries before the first revision with ${count} legacy receipts`,
    { skip: !adminUrl }, async () => {
      const admin = new Client({ connectionString: adminUrl! });
      const name = 'retry_' + randomUUID().replaceAll('-', '');
      const url = new URL(adminUrl!);
      url.pathname = '/' + name;
      await admin.connect();
      try {
        await admin.query('CREATE DATABASE ' + name);
        const client = new Client({ connectionString: url.href });
        try {
          await client.connect();
          // Atlas creates its real revisions table before rejecting a dirty database.
          await client.query('CREATE TABLE unrelated (id int)');
          await assert.rejects(migrate(url.href), /not clean/);
          await client.query('DROP TABLE unrelated');
          assert.equal((await client.query('SELECT 1 FROM public.atlas_schema_revisions')).rowCount, 0);

          const dir = new URL('../db/migrations/', import.meta.url);
          const files = orderedMigrations(await readdir(dir));
          await client.query('CREATE SCHEMA migration_history');
          await client.query('CREATE TABLE migration_history.applied (version text PRIMARY KEY)');
          for (const file of files.slice(0, count)) {
            await client.query(await readFile(new URL(file, dir), 'utf8'));
            await client.query('INSERT INTO migration_history.applied VALUES ($1)', [file.slice(10)]);
          }
          assert.deepEqual(await migrate(url.href), files.slice(count));
          assert.deepEqual(await migrate(url.href), []);
          assert.equal((await client.query('SELECT 1 FROM public.atlas_schema_revisions')).rowCount, files.length);
          assert.equal((await client.query('SELECT 1 FROM migration_history.applied')).rowCount, count);
        } finally {
          await client.end();
          await admin.query('DROP DATABASE ' + name);
        }
      } finally {
        await admin.end();
      }
    });
}
