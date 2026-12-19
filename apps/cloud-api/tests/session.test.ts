import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Client } from 'pg';
import { digest } from '../src/auth/common.js';
import { postgresSessions } from '../src/auth/session.js';
import { listMigrationFiles, migrate } from '../src/db/migrate.js';

const migration = new URL('../migrations/0002_auth_sessions.sql', import.meta.url);

test('auth migration is repeatable and independent of application mirror tables', async () => {
  const sql = await readFile(migration, 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS design_auth_sessions/);
  assert.match(sql, /token_hash TEXT NOT NULL UNIQUE/);
  assert.doesNotMatch(sql, /REFERENCES|opengame/i);
  for (const field of ['app_user_id', 'expires_at']) {
    assert(sql.includes('ON design_auth_sessions (' + field + ')'));
  }
});

const database = process.env.TEST_DATABASE_URL;
test('Postgres migration, hashed persistent sessions, expiry and revocation', { skip: !database }, async () => {
  const url = new URL(database!);
  const schema = 'test_' + randomUUID().replaceAll('-', '');
  const db = new Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('CREATE SCHEMA ' + schema);
    await db.query('SET search_path TO ' + schema);
    await migrate(db);
    await migrate(db);
    await db.query(await readFile(migration, 'utf8'));
    url.searchParams.set('options', '-c search_path=' + schema);
    const sessions = postgresSessions({ DATABASE_URL: url.href });
    try {
      const identity = {
        authUserId: 'auth', appUserId: 'app', email: 'a@example.test', name: null, image: null,
        workspace: null, workspaces: [],
      };
      const token = await sessions.create(identity);
      const session = await sessions.read(token);
      assert(session);
      const row = (await db.query('SELECT * FROM design_auth_sessions')).rows[0];
      assert.equal(row.token_hash, digest(token));
      assert(!JSON.stringify(row).includes(token));
      assert.equal(row.expires_at - row.created_at, 604800000);
      await sessions.select(session.id, 'w1');
      assert.equal((await sessions.read(token))?.activeWorkspaceId, 'w1');
      await assert.rejects(sessions.select(session.id, 'personal', 'removed'), /SESSION_CHANGED/);
      assert.equal((await sessions.read(token))?.activeWorkspaceId, 'w1');
      await sessions.select(session.id, 'personal', 'w1');
      await sessions.select(session.id, 'personal', 'w1');
      assert.equal((await sessions.read(token))?.activeWorkspaceId, 'personal');
      await sessions.revoke(session.id);
      assert.equal(await sessions.read(token), null);
      const other = await sessions.create(identity);
      assert.notEqual((await sessions.read(other))?.credentialRevision, session.credentialRevision);
      await db.query('UPDATE design_auth_sessions SET expires_at = NOW()');
      assert.equal(await sessions.read(other), null);
    } finally {
      await sessions.close();
    }
  } finally {
    await db.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await db.end();
  }
});

test('existing Domain 3 lanes adopt the new migration number without rebuilding design tables', { skip: !database }, async () => {
  const schema = 'test_' + randomUUID().replaceAll('-', '');
  const db = new Client({ connectionString: database! });
  await db.connect();
  try {
    await db.query('CREATE SCHEMA ' + schema);
    await db.query('SET search_path TO ' + schema);
    await db.query(await readFile(new URL('../migrations/0003_design_core.sql', import.meta.url), 'utf8'));
    await db.query(`CREATE TABLE opendesign_schema_migrations (
      version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await db.query("INSERT INTO opendesign_schema_migrations (version) VALUES ('0002_design_core.sql')");
    const table = "SELECT 'design_projects'::regclass::oid AS id";
    const before = (await db.query(table)).rows;
    await migrate(db);
    await migrate(db);
    assert.deepEqual((await db.query(table)).rows, before);
    assert.equal((await db.query('SELECT * FROM design_auth_sessions')).rowCount, 0);
    const history = await db.query('SELECT version FROM opendesign_schema_migrations ORDER BY version');
    const files = await listMigrationFiles();
    assert.deepEqual(history.rows.map(row => row.version), [...files, '0002_design_core.sql'].sort());
    assert.deepEqual(files.slice(0, 13), [
      '0001_init.sql', '0002_auth_sessions.sql', '0003_design_core.sql',
      '0004_archive_upload_tokens.sql', '0005_design_project_moves.sql', '0006_pilot_runs.sql',
      '0007_design_comments_preview_and_review.sql',
      '0008_design_mcp_credentials.sql',
      '0009_design_mcp_requests.sql', '0010_design_mcp_usage.sql',
      '0011_design_mcp_quarantine.sql', '0012_design_platform_sessions.sql',
      '0013_design_platform_member_removals.sql',
    ]);
    // Verify 0007 status CHECK + preview_png BYTEA work end-to-end on real Postgres.
    await db.query(`INSERT INTO design_projects
      (project_id, workspace_id, owner_app_user_id, owner_member_id, visibility, title, shelf_project_id, shelf_scope_path, head_revision)
      VALUES ('p-pg', 'w-pg', 'u-pg', 'm-pg', 'private', 'PG Check', 's-pg', 'workspaces/w-pg/design/p-pg', 1)`);
    await db.query(`INSERT INTO design_project_comments
      (comment_id, project_id, author_app_user_id, author_member_id, author_display_name, body, status, preview_png)
      VALUES ('c-pg', 'p-pg', 'u-pg', 'm-pg', 'PG User', 'Verify 0007', 'pending_review', $1)`,
    [Buffer.from([0x89, 0x50, 0x4e, 0x47])]);
    const saved = await db.query("SELECT status, (preview_png IS NOT NULL) AS has_preview FROM design_project_comments WHERE comment_id = 'c-pg'");
    assert.deepEqual(saved.rows[0], { status: 'pending_review', has_preview: true });
    await assert.rejects(
      db.query(`INSERT INTO design_project_comments
        (comment_id, project_id, author_app_user_id, author_member_id, author_display_name, body, status)
        VALUES ('c-bad', 'p-pg', 'u-pg', 'm-pg', 'PG User', 'Invalid status', 'invalid_status')`),
      { code: '23514' },
    );
  } finally {
    await db.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await db.end();
  }
});
