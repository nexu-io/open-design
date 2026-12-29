import { hashMigrations } from './helpers/migrations.js';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client, Pool } from 'pg';
import { createHash, randomUUID } from 'node:crypto';
import { createDbArchiveUploadTokenStore } from '../src/archive/tokens.js';
import { createPgDatabase } from '../src/db/types.js';
import { atlasConnectionUrl, legacyBaseline, listMigrationFiles, migrate } from '../src/db/migrate.js';

test('baseline requires a known contiguous prefix and deduplicates historical aliases', () => {
  const core = ['0001_init.sql', '0002_auth_sessions.sql', '0002_design_core.sql'];
  assert.equal(legacyBaseline([]), undefined);
  assert.equal(legacyBaseline([...core, '0003_design_core.sql'].reverse()), '20261201000003');
  assert.throws(() => legacyBaseline([...core, '0004_other.sql']), /Unknown/);
  assert.throws(() => legacyBaseline(['0002_design_core.sql']), /Gap/);
});

test('migration URLs reject search_path before connecting', async () => {
  await assert.rejects(migrate('postgres://localhost/unused?sslmode=require&search_path=other'),
    /DATABASE_URL.*search_path/);
});

test('atlasConnectionUrl strips Node pg uselibpqcompat while preserving libpq parameters', () => {
  const cleaned = atlasConnectionUrl(
    new URL('postgresql://user:pass@db.example.org:5432/open_design_design?sslmode=require&uselibpqcompat=true&useLibpqCompat=true&lock_timeout=5000'),
  );
  assert.equal(cleaned.href, 'postgresql://user:pass@db.example.org:5432/open_design_design?sslmode=require&lock_timeout=5000');
});

test('rejects duplicate numeric migration prefixes before querying the database', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cloud-migrations-dup-'));
  t.after(() => rm(dir, { recursive: true }));
  await writeFile(join(dir, '20261201000001_init.sql'), 'SELECT 1;');
  await writeFile(join(dir, '20261201000004_archive_upload_tokens.sql'), 'SELECT 2;');
  await writeFile(join(dir, '20261201000004_design_project_moves.sql'), 'SELECT 3;');
  await assert.rejects(migrate('invalid', dir), /Duplicate migration sequence 20261201000004/);
});

test('checked-in migrations use unique 14-digit snake_case names and non-empty SQL', async () => {
  const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
  const files = await listMigrationFiles(dir);
  assert.ok(files.length > 0);
  for (const file of files) {
    assert.match(file, /^\d{14}_[a-z0-9][a-z0-9_]*\.sql$/);
    const sql = await readFile(join(dir, file), 'utf8');
    assert.ok(sql.trim().length > 0, `expected non-empty migration ${file}`);
  }
});

test('archive tickets persist only digests and revoke across PostgreSQL pools',
  { skip: !process.env.TEST_DATABASE_URL }, async () => {
    const url = new URL(process.env.TEST_DATABASE_URL!);
    const schema = 'test_' + randomUUID().replaceAll('-', '');
    const client = new Client({ connectionString: url.href });
    await client.connect();
    try {
      await client.query('CREATE SCHEMA ' + schema);
      await client.query('SET search_path TO ' + schema);
      await migrate(client);
      await migrate(client);
      url.searchParams.set('options', '-c search_path=' + schema);
      const pools = [new Pool({ connectionString: url.href }), new Pool({ connectionString: url.href })] as const;
      try {
        const first = createDbArchiveUploadTokenStore(pools[0]);
        const other = createDbArchiveUploadTokenStore(createPgDatabase(pools[1]));
        const scope = { workspaceId: 'ws', workspaceMemberId: 'member', appUserId: 'user' };
        const token = await first.issueToken(scope);
        const stored = await client.query('SELECT * FROM design_archive_upload_tokens');
        assert.equal(stored.rows[0].token_sha256, createHash('sha256').update(token).digest('hex'));
        assert(!JSON.stringify(stored.rows).includes(token));
        for (const field of Object.keys(scope)) {
          const wrong = { ...scope, [field]: 'different' };
          await assert.rejects(other.verifyToken(token, wrong), { status: 401 });
          await assert.rejects(other.revokeToken(token, wrong), { status: 401 });
        }
        await other.verifyToken(token, scope);
        await other.revokeToken(token, scope);
        await assert.rejects(first.verifyToken(token, scope), { status: 401 });
        await assert.rejects(first.revokeToken(token, scope), { status: 401 });
        const expired = await first.issueToken(scope);
        await client.query("UPDATE design_archive_upload_tokens SET expires_at = NOW() - INTERVAL '1 second'");
        await assert.rejects(other.verifyToken(expired, scope), { status: 401 });
        await assert.rejects(other.revokeToken(expired, scope), { status: 401 });
        const active = await other.issueToken(scope);
        const sibling = { ...scope, workspaceId: 'other' };
        const retained = await other.issueToken(sibling);
        await first.revokeMemberTokens(scope);
        await assert.rejects(other.verifyToken(active, scope), { status: 401 });
        await other.verifyToken(retained, sibling);
      } finally {
        await Promise.all(pools.map(pool => pool.end()));
      }
    } finally {
      await client.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await client.end();
    }
  });

// Requires CREATEDB to exercise the production URL path without modifying the caller's public schema.
const adminUrl = process.env.OPENDESIGN_ATLAS_TEST_DATABASE_URL;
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

          const dir = new URL('../migrations/', import.meta.url);
          const files = await listMigrationFiles();
          await client.query('CREATE TABLE public.opendesign_schema_migrations (version text PRIMARY KEY)');
          for (const file of files.slice(0, count)) {
            await client.query(await readFile(new URL(file, dir), 'utf8'));
            await client.query('INSERT INTO public.opendesign_schema_migrations VALUES ($1)', [file.slice(10)]);
          }
          assert.deepEqual(await migrate(url.href), files.slice(count));
          assert.deepEqual(await migrate(url.href), []);
          assert.equal((await client.query('SELECT 1 FROM public.atlas_schema_revisions')).rowCount, files.length);
          assert.equal((await client.query('SELECT 1 FROM public.opendesign_schema_migrations')).rowCount, count);
        } finally {
          await client.end();
          await admin.query('DROP DATABASE ' + name);
        }
      } finally {
        await admin.end();
      }
    });
}

test('upgrading a Contract A lane preserves prior move and Pilot receipts without replaying DDL',
  { skip: !process.env.TEST_DATABASE_URL }, async () => {
    const client = new Client({ connectionString: process.env.TEST_DATABASE_URL! });
    const schema = 'test_' + randomUUID().replaceAll('-', '');
    await client.connect();
    try {
      await client.query('CREATE SCHEMA ' + schema);
      await client.query('SET search_path TO ' + schema);
      await client.query('CREATE TABLE opendesign_schema_migrations (version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
      const receipts = ['0001_init.sql', '0002_auth_sessions.sql', '0002_design_core.sql',
        '0004_archive_upload_tokens.sql', '0004_design_project_moves.sql', '0005_pilot_runs.sql'];
      for (const [i, currentName] of (await listMigrationFiles()).slice(0, receipts.length).entries()) {
        const oldName = receipts[i];
        await client.query(await readFile(new URL('../migrations/' + currentName, import.meta.url), 'utf8'));
        await client.query("INSERT INTO opendesign_schema_migrations VALUES ($1, '2026-01-01T00:00:00Z')", [oldName]);
      }
      const tables = "SELECT 'design_project_moves'::regclass::oid AS moves, 'design_pilot_runs'::regclass::oid AS runs";
      const before = (await client.query(tables)).rows;
      await migrate(client);
      await migrate(client);
      assert.deepEqual((await client.query(tables)).rows, before);
      assert.equal((await client.query('SELECT 1 FROM design_archive_upload_tokens')).rowCount, 0);
      const history = await client.query(
        "SELECT version FROM opendesign_schema_migrations WHERE applied_at='2026-01-01T00:00:00Z' ORDER BY version");
      assert.deepEqual(history.rows.map(r => r.version), receipts);
    } finally {
      await client.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await client.end();
    }
  });

test('0009 follows prior migrations and appears once', async () => {
  const name = '20261201000009_design_mcp_requests.sql';
  const files = await listMigrationFiles();
  assert.equal(files[files.indexOf(name) - 1], '20261201000008_design_mcp_credentials.sql');
  assert.equal(files.filter(file => file === name).length, 1);
});

test('0008–0015 preserve 0007 comments, projects, versions and migration receipts on upgrade and rerun',
  { skip: !process.env.TEST_DATABASE_URL }, async t => {
    const previous = await mkdtemp(join(tmpdir(), 'cloud-after-0007-'));
    t.after(() => rm(previous, { recursive: true }));
    const migration = '20261201000008_design_mcp_credentials.sql';
    for (const file of await listMigrationFiles()) {
      if (file < migration) {
        await writeFile(join(previous, file), await readFile(new URL('../migrations/' + file, import.meta.url)));
      }
    }
    const client = new Client({ connectionString: process.env.TEST_DATABASE_URL! });
    const schema = 'upgrade_' + randomUUID().replaceAll('-', '');
    await client.connect();
    try {
      await client.query('CREATE SCHEMA ' + schema);
      await client.query('SET search_path TO ' + schema);
      hashMigrations(previous);
      await migrate(client, previous);
      assert.equal((await client.query("SELECT to_regclass('design_mcp_requests') AS ledger")).rows[0].ledger, null);
      await client.query(`INSERT INTO design_projects
        (project_id,workspace_id,owner_app_user_id,owner_member_id,visibility,title,shelf_project_id,
         shelf_scope_path,head_revision,current_version_id)
        VALUES ('p','w','u','m','private','Existing','s','scope',2,'v2')`);
      await client.query(`INSERT INTO design_project_versions
        (project_id,version_id,shelf_revision,source,request_id,created_by_app_user_id,created_by_member_id,files_manifest)
        VALUES ('p','v1',1,'init','create','u','m','[]'),
               ('p','v2',2,'manual','save','u','m','[{"path":"index.html","sizeBytes":4}]')`);
      await client.query(`INSERT INTO design_project_comments
        (comment_id, project_id, author_app_user_id, author_member_id, author_display_name, body, status, preview_png)
        VALUES ('c', 'p', 'u', 'm', 'Owner', 'Existing comment', 'pending_review', $1)`, [Buffer.from([1, 2, 3])]);
      const snapshot = async () => (await client.query(`SELECT to_jsonb(p) AS project, to_jsonb(v) AS version,
        to_jsonb(c) AS comment FROM design_projects p JOIN design_project_versions v USING (project_id)
        JOIN design_project_comments c USING (project_id) ORDER BY v.shelf_revision`)).rows;
      const before = await snapshot();
      assert.equal(before.length, 2);
      const history = async () => (await client.query(`SELECT version, executed_at::text AS executed_at
        FROM atlas_schema_revisions ORDER BY version`)).rows;
      const original = await history();
      assert.equal(original.at(-1)?.version, '20261201000007');
      await migrate(client);
      // Check legacy fields, the 0014 SuperAgent defaults and the 0015 share comment backfill.
      const upgraded = before.map(row => ({
        project: { ...row.project, scenario: 'prototype', origin_source: 'blank',
          design_system_id: null, exports_shelf_project_id: null },
        version: { ...row.version, prompt: null },
        comment: { ...row.comment, seq: 1, anchored_generation: null, source: 'editor', author_avatar_url: null },
      }));
      assert.deepEqual(await snapshot(), upgraded);
      assert.equal((await client.query('SELECT * FROM design_mcp_requests')).rowCount, 0);
      const first = await history();
      assert.deepEqual(first.slice(0, original.length), original);
      assert.deepEqual(first.map(row => row.version), (await listMigrationFiles()).map(file => file.slice(0, 14)));
      for (const table of ['design_mcp_credentials', 'design_mcp_requests', 'design_mcp_usage']) {
        assert.equal((await client.query('SELECT to_regclass($1) AS name', [table])).rows[0].name, table);
      }
      await migrate(client);
      assert.deepEqual(await history(), first);
      assert.deepEqual(await snapshot(), upgraded);
    } finally {
      try { await client.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
      finally { await client.end(); }
    }
  });

test('Atlas uses a five-second session lock timeout, rolls back a failed file and resumes',
  { skip: !process.env.TEST_DATABASE_URL }, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'atlas-retry-'));
    t.after(() => rm(dir, { recursive: true }));
    const client = new Client({ connectionString: process.env.TEST_DATABASE_URL! });
    const schema = 'retry_' + randomUUID().replaceAll('-', '');
    await client.connect();
    try {
      await client.query('CREATE SCHEMA ' + schema);
      await client.query('SET search_path TO ' + schema);
      await writeFile(join(dir, '20261201000001_first.sql'),
        "CREATE TABLE sample AS SELECT current_setting('lock_timeout') AS timeout;");
      const second = join(dir, '20261201000002_second.sql');
      await writeFile(second, "INSERT INTO sample VALUES ('rollback'); SELECT 1/0;");
      hashMigrations(dir);
      await assert.rejects(migrate(client, dir), /division by zero/);
      assert.deepEqual((await client.query('SELECT * FROM sample')).rows, [{ timeout: '5s' }]);
      await writeFile(second, "INSERT INTO sample VALUES ('retry');");
      hashMigrations(dir);
      assert.deepEqual(await migrate(client, dir), ['20261201000002_second.sql']);
      assert.deepEqual(await migrate(client, dir), []);
      assert.equal((await client.query('SELECT * FROM sample')).rowCount, 2);
    } finally {
      try { await client.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
      finally { await client.end(); }
    }
  });

test('Atlas normalizes legacy version and publication digests once without rewriting clean rows',
  { skip: !process.env.TEST_DATABASE_URL }, async t => {
    const migration = '20261201000016_normalize_legacy_blob_sha256.sql';
    const dir = new URL('../migrations/', import.meta.url);
    const previous = await mkdtemp(join(tmpdir(), 'cloud-before-digest-'));
    t.after(() => rm(previous, { recursive: true }));
    for (const file of await listMigrationFiles()) {
      if (file < migration) await writeFile(join(previous, file), await readFile(new URL(file, dir)));
    }
    hashMigrations(previous);
    const client = new Client({ connectionString: process.env.TEST_DATABASE_URL! });
    const schema = 'digest_' + randomUUID().replaceAll('-', '');
    await client.connect();
    try {
      await client.query('CREATE SCHEMA ' + schema);
      await client.query('SET search_path TO ' + schema);
      await migrate(client, previous);
      const sha = 'af'.repeat(32);
      const clean = { path: 'sha256:asset', blobSha256: 'b'.repeat(64), sizeBytes: 0 };
      const files = [
        { path: 'z', blobSha256: '"sha256:' + sha.toUpperCase() + '"', sizeBytes: 1, extra: { keep: true } },
        clean, { path: 'a', blobSha256: 'sha256:' + sha }, { path: 'bad', blobSha256: 'sha256:bad' },
      ];
      const expected = [{ ...files[0], blobSha256: sha }, clean, { ...files[2], blobSha256: sha }, files[3] ];
      await client.query(`INSERT INTO design_projects
        (project_id,workspace_id,owner_app_user_id,owner_member_id,visibility,title,shelf_project_id,
         shelf_scope_path,head_revision,current_version_id)
        VALUES ('p','w','u','m','private','Existing','s','scope',2,'v2')`);
      await client.query(`INSERT INTO design_project_versions
        (project_id,version_id,shelf_revision,source,created_by_app_user_id,created_by_member_id,files_manifest)
        VALUES ('p','v1',1,'init','u','m',$1), ('p','v2',2,'manual','u','m',$2)`,
      [JSON.stringify([clean]), JSON.stringify(files)]);
      await client.query(`INSERT INTO design_publications
        (publication_id,project_id,workspace_id,owner_member_id,public_token,status,generation,title,
         source_version_id,source_revision,snapshot_shelf_project_id,files_manifest)
        VALUES ('pub','p','w','m','token','active',3,'Title','v2',2,'snapshot',$1)`, [JSON.stringify(files)]);
      const snapshot = async () => (await client.query(`
        SELECT version_id AS id, ctid::text AS tid, files_manifest FROM design_project_versions
        UNION ALL SELECT publication_id, ctid::text, files_manifest FROM design_publications ORDER BY id`)).rows;
      const before = await snapshot();
      assert.equal((await migrate(client))[0], migration);
      const after = await snapshot();
      assert.deepEqual(after[1], before[1]);
      assert.deepEqual(after.map(row => row.files_manifest), [expected, [clean], expected]);
      assert.deepEqual(await migrate(client), []);
      // Bypass Atlas receipts to exercise the SQL's own idempotency.
      await client.query(await readFile(new URL(migration, dir), 'utf8'));
      assert.deepEqual(await snapshot(), after);
    } finally {
      try { await client.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
      finally { await client.end(); }
    }
  });
