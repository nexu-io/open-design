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
import { listMigrationFiles, migrate } from '../src/db/migrate.js';

test('ordered SQL runs once, rolls back the failed version, and resumes on retry', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cloud-migrations-'));
  t.after(() => rm(dir, { recursive: true }));
  await writeFile(join(dir, '0002.sql'), 'second');
  await writeFile(join(dir, '0001.sql'), 'first');
  await writeFile(join(dir, 'README.md'), 'ignore');
  const versions = new Set<string>();
  const events: string[] = [];
  let current: string;
  let fail = true;
  const query = async (sql: string, params: string[]) => {
    if (sql.startsWith('CREATE TABLE')) return;
    if (sql.startsWith('INSERT INTO')) {
      current = params[0]!;
      return { rowCount: versions.has(current) ? 0 : 1 };
    }
    events.push(sql);
    if (sql === 'COMMIT') versions.add(current);
    if (sql === 'second' && fail) throw new Error('invalid SQL');
  };
  const db = { query: query as Client['query'] };
  await assert.rejects(migrate(db, dir), /0002.sql/);
  assert.deepEqual(events, ['BEGIN', 'first', 'COMMIT', 'BEGIN', 'second', 'ROLLBACK']);
  fail = false;
  events.length = 0;
  await migrate(db, dir);
  await migrate(db, dir);
  assert.deepEqual(events.filter((e) => e !== 'BEGIN' && e !== 'COMMIT'), ['second']);
  assert.deepEqual([...versions], ['0001.sql', '0002.sql']);
});

test('rejects duplicate numeric migration prefixes before querying the database', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cloud-migrations-dup-'));
  t.after(() => rm(dir, { recursive: true }));
  await writeFile(join(dir, '0001_init.sql'), 'SELECT 1;');
  await writeFile(join(dir, '0004_archive_upload_tokens.sql'), 'SELECT 2;');
  await writeFile(join(dir, '0004_design_project_moves.sql'), 'SELECT 3;');
  let called = false;
  const db = {
    query: (async () => {
      called = true;
      return { rowCount: 0 };
    }) as unknown as Client['query'],
  };
  await assert.rejects(migrate(db, dir), /Duplicate migration sequence 0004/);
  assert.equal(called, false);
});

test('checked-in migrations use unique four-digit snake_case names and non-empty SQL', async () => {
  const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
  const files = await listMigrationFiles(dir);
  assert.ok(files.length > 0);
  for (const file of files) {
    assert.match(file, /^\d{4}_[a-z0-9][a-z0-9_]*\.sql$/);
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

test('upgrading a Contract A lane preserves prior move and Pilot receipts and still runs archive DDL',
  { skip: !process.env.TEST_DATABASE_URL }, async () => {
    const client = new Client({ connectionString: process.env.TEST_DATABASE_URL! });
    const schema = 'test_' + randomUUID().replaceAll('-', '');
    await client.connect();
    try {
      await client.query('CREATE SCHEMA ' + schema);
      await client.query('SET search_path TO ' + schema);
      await client.query('CREATE TABLE opendesign_schema_migrations (version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
      for (const [oldName, currentName] of [
        ['0003_design_core.sql', '0003_design_core.sql'],
        ['0004_design_project_moves.sql', '0005_design_project_moves.sql'],
        ['0005_pilot_runs.sql', '0006_pilot_runs.sql'],
      ] as const) {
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
      assert.deepEqual(history.rows.map(r => r.version), [
        '0003_design_core.sql', '0004_design_project_moves.sql', '0005_design_project_moves.sql',
        '0005_pilot_runs.sql', '0006_pilot_runs.sql',
      ]);
    } finally {
      await client.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await client.end();
    }
  });

test('0009 follows prior migrations and only applies its request ledger once', async () => {
  const name = '0009_design_mcp_requests.sql';
  const files = await listMigrationFiles();
  assert.equal(files[files.indexOf(name) - 1], '0008_design_mcp_credentials.sql');
  const applied = new Set<string>();
  let count = 0;
  const query = async (sql: string, values: string[]) => {
    if (sql.startsWith('INSERT INTO')) {
      if (values[1] || applied.has(values[0]!)) return { rowCount: 0 };
      applied.add(values[0]!);
      return { rowCount: 1 };
    }
    if (sql.includes('CREATE TABLE design_mcp_requests')) count++;
  };
  await migrate({ query: query as Client['query'] });
  await migrate({ query: query as Client['query'] });
  assert.equal(count, 1);
});

test('0008–0010 preserve 0007 comments, projects, versions and migration receipts on upgrade and rerun',
  { skip: !process.env.TEST_DATABASE_URL }, async t => {
    const previous = await mkdtemp(join(tmpdir(), 'cloud-after-0007-'));
    t.after(() => rm(previous, { recursive: true }));
    const migration = '0008_design_mcp_credentials.sql';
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
      const history = async () => (await client.query(`SELECT version, applied_at::text AS applied_at
        FROM opendesign_schema_migrations ORDER BY version`)).rows;
      const original = await history();
      assert.equal(original.at(-1)?.version, '0007_design_comments_preview_and_review.sql');
      await migrate(client);
      assert.deepEqual(await snapshot(), before);
      assert.equal((await client.query('SELECT * FROM design_mcp_requests')).rowCount, 0);
      const first = await history();
      assert.deepEqual(first.slice(0, original.length), original);
      assert.deepEqual(first.map(row => row.version), await listMigrationFiles());
      for (const table of ['design_mcp_credentials', 'design_mcp_requests', 'design_mcp_usage']) {
        assert.equal((await client.query('SELECT to_regclass($1) AS name', [table])).rows[0].name, table);
      }
      await migrate(client);
      assert.deepEqual(await history(), first);
      assert.deepEqual(await snapshot(), before);
    } finally {
      try { await client.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
      finally { await client.end(); }
    }
  });
