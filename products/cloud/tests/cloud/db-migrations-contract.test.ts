import assert from 'node:assert/strict';
import { getTableName } from 'drizzle-orm';
import * as communitySchema from '../../src/db/schema/html-community.ts';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { STUDIO_PRODUCT_LIMITS, type StudioProduct } from '../../shared/studio-products.ts';
import type { CloudError } from '../../src/contracts/errors.ts';
import { createPgHtmlCommunityStore } from '../../src/services/html-community/pg-store.ts';
import { createDb, createDbHandle, createDbPool } from '../../src/db/client.ts';
import { createMigrationPool, runMigrations } from '../../src/db/migrate.ts';
import { createPgStudioProductStore } from '../../src/services/studio-products.ts';
import { createBrowserSession, resolveBrowserSession, revokeSessionLineage } from '../../src/auth/session.ts';
import { registerQuotaMigrationTests } from './quota-migration-cases.ts';
import { sessionLineageRoot } from '../../src/auth/session-lineage-store.ts';
import { createPgAuthStore, InMemoryAuthCache } from '../../src/auth/store.ts';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../src/db/migrations', import.meta.url));
const JOURNAL_PATH = path.join(MIGRATIONS_DIR, 'meta', '_journal.json');
const ONLINE_DB_URL = process.env.OPENMOTION_TEST_DATABASE_URL || process.env.TEST_DATABASE_URL;

registerQuotaMigrationTests(ONLINE_DB_URL);

const CORE_CLOUD_TABLES = [
  'users',
  'workspaces',
  'workspace_members',
  'projects',
  'project_files',
  'project_versions',
  'assets',
  'asset_versions',
  'upload_tickets',
  'jobs',
  'idempotency_receipts',
  'agent_turns',
  'agent_chats',
  'agent_chat_messages',
  'games',
  'game_web_publications',
  'game_interaction_stats',
  'user_feedback',
  'studio_products',
  'workflow_apps',
  'workflow_app_runs',
  'html_community_submissions',
  'html_community_deployments',
  'html_community_profiles',
  'html_community_comments',
  'html_community_stats',
  'html_community_moderation_log',
  'html_review_cards',
  'html_review_receipts',
  'media_threads',
];

function stripSqlComments(sqlText: string): string {
  return sqlText
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/-->\s*statement-breakpoint/g, ' ');
}

describe('Database migrations contract', () => {
  it('matches community tables across the schema, migration and live contract', async () => {
    const communityMigrations = ['0041_html_community.sql', '0042_html_community_deployments.sql'];
    const sql = stripSqlComments((await Promise.all(communityMigrations.map(file => readFile(path.join(MIGRATIONS_DIR, file), 'utf8')))).join('\n'));
    const created = [...sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?"(html_community_\w+)"/gi)].map(match => match[1]).sort();
    const expected = Object.values(communitySchema).map(table => getTableName(table)).sort();
    assert.deepEqual(created, expected);
    assert.deepEqual(CORE_CLOUD_TABLES.filter(name => name.startsWith('html_community_')).sort(), expected);
  });

  it('enforces strictly monotonic journal ordering, non-empty SQL, and rolling-deploy safety', async () => {
    const journalRaw = await readFile(JOURNAL_PATH, 'utf8');
    const journal = JSON.parse(journalRaw) as {
      dialect?: string;
      entries: Array<{ idx: number; when: number; tag: string }>;
    };
    assert.equal(journal.dialect, 'postgresql');
    assert.ok(Array.isArray(journal.entries) && journal.entries.length > 0, 'Expected at least one migration entry');

    const sqlFiles = (await readdir(MIGRATIONS_DIR))
      .filter((name) => name.endsWith('.sql'))
      .sort();
    assert.equal(sqlFiles.length, journal.entries.length, 'SQL files and journal entries must match 1:1');

    let previousWhen = -1;
    for (let i = 0; i < journal.entries.length; i += 1) {
      const entry = journal.entries[i]!;
      assert.equal(entry.idx, i, `Expected contiguous idx ${i}, got ${entry.idx}`);
      assert.ok(
        Number.isFinite(entry.when) && entry.when > previousWhen,
        `Migration ${entry.tag} timestamp ${entry.when} must be strictly greater than ${previousWhen}`,
      );
      previousWhen = entry.when;

      const expectedFile = `${entry.tag}.sql`;
      assert.ok(sqlFiles.includes(expectedFile), `Missing SQL file for journal tag: ${expectedFile}`);
      assert.equal(sqlFiles[i], expectedFile, `SQL file ordering mismatch at index ${i}`);

      const rawSql = await readFile(path.join(MIGRATIONS_DIR, expectedFile), 'utf8');
      const executableSql = stripSqlComments(rawSql).trim();
      assert.ok(executableSql.length > 0, `Migration ${expectedFile} must contain non-empty executable SQL`);

      assert.doesNotMatch(
        executableSql,
        /\bDROP\s+TABLE\b/i,
        `Migration ${expectedFile} contains destructive DROP TABLE unsafe for rolling two-replica deployments`,
      );
      assert.doesNotMatch(
        executableSql,
        /\bTRUNCATE\b(?:\s+TABLE)?/i,
        `Migration ${expectedFile} contains destructive TRUNCATE unsafe for rolling two-replica deployments`,
      );
    }
  });

  it('places the quota ledger after the site reconciliation timestamp', async () => {
    const { entries } = JSON.parse(await readFile(JOURNAL_PATH, 'utf8')) as {
      entries: Array<{ idx: number; when: number; tag: string }>;
    };
    const ledger = entries.find(entry => entry.tag === '0033_library_quota_ledger');
    assert.ok(ledger);
    assert.equal(ledger.idx, 33);
    assert.ok(ledger.when > 1798358400000, 'Drizzle skips migrations at or below the 0032 timestamp');
  });

  it('keeps both reservation keys in the installed upload ticket trigger function', async () => {
    const { entries } = JSON.parse(await readFile(JOURNAL_PATH, 'utf8'));
    for (const { tag } of entries.reverse()) {
      const sql = stripSqlComments(await readFile(path.join(MIGRATIONS_DIR, tag + '.sql'), 'utf8'));
      const definition = sql.match(/CREATE OR REPLACE FUNCTION "library_quota_sync_upload_ticket"\(\)[\s\S]*?\$\$ LANGUAGE plpgsql/i);
      if (!definition) continue;
      assert.match(definition[0], /'upload:'/);
      assert.match(definition[0], /'project-upload:'/);
      return;
    }
    assert.fail('Missing upload ticket trigger function');
  });

  it('disables the 30s statement_timeout on migration pools unless explicitly overridden', async () => {
    const connectionString = 'postgres://postgres:postgres@127.0.0.1:5432/opengame';
    const defaultMigrationPool = createMigrationPool({ connectionString });
    const overriddenMigrationPool = createMigrationPool({ connectionString, statementTimeoutMs: 300_000 });
    try {
      assert.equal(defaultMigrationPool.options.statement_timeout, 0);
      assert.equal(overriddenMigrationPool.options.statement_timeout, 300_000);
      assert.ok(
        defaultMigrationPool.listenerCount('error') >= 1,
        'Expected createDbPool to attach a default error listener for idle-client disconnects',
      );
    } finally {
      await Promise.all([defaultMigrationPool.end(), overriddenMigrationPool.end()]);
    }
  });

  it(
    'bootstraps a fresh PostgreSQL schema and runs runMigrations idempotently twice consecutively',
    { skip: !ONLINE_DB_URL },
    async () => {
      const baseUrl = ONLINE_DB_URL!;
      const adminPool = createDbPool({ connectionString: baseUrl, max: 2, allowExitOnIdle: true });
      const tempDbName = `opengame_mig_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
      let targetUrl = baseUrl;
      let createdTempDb = false;

      try {
        try {
          await adminPool.query(`CREATE DATABASE "${tempDbName}"`);
          const parsed = new URL(baseUrl);
          parsed.pathname = `/${tempDbName}`;
          targetUrl = parsed.toString();
          createdTempDb = true;
        } catch {
          // Fall back to the provided test database if the role lacks CREATEDB.
          targetUrl = baseUrl;
        }

        await runMigrations({ connectionString: targetUrl });

        const checkPool = createDbPool({ connectionString: targetUrl, max: 2, allowExitOnIdle: true });
        try {
          const history = () => checkPool.query('SELECT * FROM drizzle.__drizzle_migrations ORDER BY id');
          const migrated = await history();
          await runMigrations({ connectionString: targetUrl });
          assert.deepEqual((await history()).rows, migrated.rows);
          const { rows } = await checkPool.query<{ table_name: string }>(
            `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
          );
          const present = new Set(rows.map((row) => row.table_name));
          for (const table of CORE_CLOUD_TABLES) {
            assert.ok(present.has(table), `Expected core cloud table "${table}" to exist after migrations`);
          }
          const store = createPgHtmlCommunityStore(createDb(checkPool));
          const handle = randomUUID().slice(0, 12);
          const save = (viewerId: string) => store.withUserLock(viewerId, async tx => {
            const saved = await tx.saveProfile({
              viewerId, handle, displayName: 'Orbit', bio: '', engagements: [], updatedAt: Date.now(),
              follows: { categories: [], topics: [], authors: [] },
              likedIds: [], bookmarkedIds: [], notInterestedIds: [], reactions: {},
            });
            await tx.recordDeployment(viewerId);
            return saved.handle;
          });
          const users = [randomUUID(), randomUUID()];
          const handles = await Promise.all(users.map(save));
          assert.equal(new Set(handles).size, 2);
          assert.ok(handles.includes(handle));
          for (const id of users) {
            assert.equal(await store.countAuthorDailyDeploys(id, 0), 1);
            assert.equal(await store.countAuthorDailyDeploys(id, Date.now() + 60_000), 0);
          }
          await assert.rejects(store.withUserLock(users[0]!, async tx => {
            await tx.recordDeployment(users[0]!);
            throw new Error('Roll back deployment');
          }), /Roll back deployment/);
          assert.equal(await store.countAuthorDailyDeploys(users[0]!, 0), 1);
          const columns = await checkPool.query<{ column_name: string }>(
            `SELECT column_name FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'html_community_submissions'
               AND column_name IN ('i18n_json', 'seo_enrichment_json') AND data_type = 'jsonb'
             ORDER BY column_name`,
          );
          assert.deepEqual(columns.rows.map(row => row.column_name), ['i18n_json', 'seo_enrichment_json']);
        } finally {
          await checkPool.end();
        }
      } finally {
        if (createdTempDb) {
          // Prefer a graceful DROP DATABASE first so recently closed backends are not raced
          // with 57P01; fall back to WITH (FORCE) only if a session is still lingering.
          const droppedCleanly = await adminPool
            .query(`DROP DATABASE IF EXISTS "${tempDbName}"`)
            .then(() => true, () => false);
          if (!droppedCleanly) {
            await adminPool.query(`DROP DATABASE IF EXISTS "${tempDbName}" WITH (FORCE)`).catch(() => undefined);
          }
        }
        await adminPool.end();
      }
    },
  );
});

describe('auth_sessions.lineage_root (merged-site sign-in lineage)', () => {
  it('links, counts, detects and revokes lineage members with the PG store', { skip: !ONLINE_DB_URL }, async () => {
    await runMigrations({ connectionString: ONLINE_DB_URL! });
    const handle = createDbHandle({ connectionString: ONLINE_DB_URL!, max: 6 });
    try {
      const store = createPgAuthStore(handle.db);
      const lineage = store.sessionLineage!;
      const cache = new InMemoryAuthCache();
      const sub = `ba_usr_lineage_${randomUUID()}`;
      const { user, workspace } = await store.projectAmrUserAndWorkspace({
        oidcSub: sub, appUserId: `app_${sub}`, email: null, displayName: 'Lineage', avatarUrl: null,
        externalWorkspaceId: `ws_${sub}`, workspaceName: 'Personal', role: 'owner',
      });
      const ids = { userId: user.id, workspaceId: workspace.id };
      const lone = await createBrowserSession(store, ids);
      assert.equal(sessionLineageRoot((await store.findActiveSessionByTokenHash(lone.tokenHash))!), null, 'no lineage by default');
      assert.deepEqual(await lineage.revokeByTokenHash(lone.tokenHash), { revoked: true, lineageRoot: null });

      const root = await createBrowserSession(store, ids);
      assert.equal(await lineage.markRoot(root.sessionId), root.sessionId);
      assert.equal(await lineage.markRoot(root.sessionId), root.sessionId, 'idempotent');
      const child = await createBrowserSession(store, { ...ids, ttlSec: 60 });
      assert.equal(await lineage.link(child.sessionId, root.sessionId, 16), true);
      assert.equal(await lineage.link(child.sessionId, root.sessionId, 16), false, 'a linked session is not relinked');
      assert.equal(sessionLineageRoot((await store.findActiveSessionByTokenHash(child.tokenHash))!), root.sessionId);
      assert.equal(await lineage.countActive(root.sessionId), 2);
      assert.equal(await lineage.isRevoked(root.sessionId), false);
      assert.deepEqual(await lineage.listPartners(child.tokenHash), [root.tokenHash]);

      // Concurrent joins are serialized on the root row: with a cap of 4, only two of five racing joins succeed.
      const racers = await Promise.all(Array.from({ length: 5 }, () => createBrowserSession(store, ids)));
      const joined = await Promise.all(racers.map(racer => lineage.link(racer.sessionId, root.sessionId, 4)));
      assert.equal(joined.filter(Boolean).length, 2);
      assert.equal(await lineage.countActive(root.sessionId), 4);
      for (const racer of racers) await handle.pool.query('UPDATE auth_sessions SET lineage_root = NULL WHERE id = $1', [racer.sessionId]);

      // Signing the child out ends the root; an unrelated session of the same person stays.
      const other = await createBrowserSession(store, ids);
      assert.deepEqual(await revokeSessionLineage(store, cache, { tokenHash: child.tokenHash }), [root.tokenHash]);
      assert.equal(await store.findActiveSessionByTokenHash(root.tokenHash), null);
      assert.ok(await store.findActiveSessionByTokenHash(other.tokenHash));
      assert.equal(await lineage.isRevoked(root.sessionId), true);
      assert.equal(await lineage.markRoot(root.sessionId), null, 'a revoked session cannot become a root');

      // A member revoked directly in the database ends the other at its next authoritative lookup.
      const root2 = await createBrowserSession(store, ids);
      const child2 = await createBrowserSession(store, ids);
      await lineage.link(child2.sessionId, (await lineage.markRoot(root2.sessionId))!, 16);
      await handle.pool.query('UPDATE auth_sessions SET revoked_at = now() WHERE id = $1', [root2.sessionId]);
      assert.equal(await resolveBrowserSession(store, child2.token, { authMode: 'oidc', cache }), null);
      assert.equal(await store.findActiveSessionByTokenHash(child2.tokenHash), null);

      const { rows } = await handle.pool.query<{ indexdef: string }>(
        `SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_auth_sessions_lineage_root'`);
      assert.match(rows[0]!.indexdef, /WHERE \(lineage_root IS NOT NULL\)/);
    } finally {
      await handle.close();
    }
  });
});

/**
 * Rollback for `0031_studio_products` (manual, after the application code that uses the table is rolled back):
 * For this isolated test only, reset the product and subsequent reconciliation rows to replay both.
 */
const ROLLBACK_SQL = [
  'DROP TABLE IF EXISTS "studio_products"',
  `DELETE FROM drizzle."__drizzle_migrations" WHERE created_at >= 1798272000000`,
];

const product = (id: string, overrides: Partial<StudioProduct> = {}): StudioProduct => ({
  id,
  name: `Product ${id}`,
  url: 'https://shop.example.test/item',
  description: 'Soft cotton tee',
  images: [{ assetId: `asset-${id}`, versionId: `version-${id}`, name: 'Front' }],
  createdAt: 1_700_000_000_000,
  ...overrides,
});

describe('studio_products table', { skip: !ONLINE_DB_URL }, () => {
  async function withTempDatabase(run: (url: string) => Promise<void>) {
    const admin = createDbPool({ connectionString: ONLINE_DB_URL!, max: 1, allowExitOnIdle: true });
    const name = `products_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    await admin.query(`CREATE DATABASE "${name}"`);
    const url = new URL(ONLINE_DB_URL!);
    url.pathname = `/${name}`;
    try {
      await run(url.toString());
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await admin.end();
    }
  }

  for (const legacy of [true, false]) {
    it(legacy ? 'repairs an earlier HTML journal and preserves takedowns' : 'does not backfill an existing deployment ledger twice', async () => {
      await withTempDatabase(async connectionString => {
        const folder = await mkdtemp(path.join(tmpdir(), 'html-upgrade-'));
        const handle = createDbHandle({ connectionString });
        try {
          const journal = JSON.parse(await readFile(JOURNAL_PATH, 'utf8'));
          // Recreate the pre-cloud HTML fork with the original timestamps and unchanged SQL.
          const html = journal.entries.splice(41, 5);
          journal.entries.length = 35;
          if (legacy) {
            html.splice(1, 1); // SEO and cards occupied the next two slots before the ledger existed.
          }
          for (const [offset, entry] of (legacy ? html.slice(0, 3) : html).entries()) {
            journal.entries.push({ ...entry, idx: 35 + offset, when: 1798617600000 + offset * 86400000 });
          }
          await mkdir(path.join(folder, 'meta'));
          for (const { tag } of journal.entries) {
            await copyFile(path.join(MIGRATIONS_DIR, tag + '.sql'), path.join(folder, tag + '.sql'));
          }
          await writeFile(path.join(folder, 'meta', '_journal.json'), JSON.stringify(journal));
          await runMigrations({ connectionString, migrationsFolder: folder });
          if (legacy) {
            // Drizzle skips the channel migrations because the fork already used their timestamps,
            // so an old fork database needs those tables before 0039 can alter them.
            for (const tag of ['0037_channels', '0038_personal_agent']) {
              await handle.pool.query(await readFile(path.join(MIGRATIONS_DIR, tag + '.sql'), 'utf8'));
            }
          }
          await handle.pool.query(`INSERT INTO html_community_submissions
            (id, slug, author_id, author_name, title, category, share_url, preview_url, moderation_status)
            VALUES ('old', 'old', 'creator', 'Creator', 'Orbit', 'other', '/old', '/old', 'taken_down')`);
          const store = createPgHtmlCommunityStore(handle.db);
          if (!legacy) await store.recordDeployment('creator');
          await runMigrations({ connectionString });
          const visibility = await handle.pool.query(`SELECT table_name FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name IN ('assets', 'games', 'projects')
              AND column_name = 'visibility' ORDER BY table_name`);
          assert.deepEqual(visibility.rows.map(row => row.table_name), ['assets', 'games', 'projects']);
          const indexes = await handle.pool.query(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public'
            AND indexname IN ('idx_games_workspace_visibility', 'uq_games_workspace_game_team')`);
          assert.equal(indexes.rowCount, 2);
          assert.equal(await store.countAuthorDailyDeploys('creator', 0), 1);
          assert.equal((await store.getSubmission('old'))?.moderationStatus, 'taken_down');
          await store.recordDeployment('creator');
          await runMigrations({ connectionString });
          assert.equal(await store.countAuthorDailyDeploys('creator', 0), 2);
        } finally {
          await handle.close();
          await rm(folder, { recursive: true, force: true });
        }
      });
    });
  }

  for (const history of ['production', 'main', 'site', 'unknown'] as const) {
    it(`preserves existing data while reconciling the ${history} migration history`, async () => {
      await withTempDatabase(async connectionString => {
        const folder = await mkdtemp(path.join(tmpdir(), 'migration-fork-'));
        const handle = createDbHandle({ connectionString });
        const query = (sql: string) => handle.pool.query(sql).then(result => result.rows);
        const journalRows = () => query('SELECT id, hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id');
        try {
          const journal = JSON.parse(await readFile(JOURNAL_PATH, 'utf8'));
          const journalTail = journal.entries.slice(-4).map((entry: { when: number }) => entry.when);
          const site = history === 'site' || history === 'unknown';
          journal.entries.length = history === 'production' ? 29 : site ? 31 : 30;
          await mkdir(path.join(folder, 'meta'));
          for (const entry of journal.entries) {
            let source = path.join(MIGRATIONS_DIR, entry.tag + '.sql');
            if (site && entry.idx === 29) {
              entry.tag = '0029_auth_session_lineage';
              source = fileURLToPath(new URL('./fixtures/legacy-site/0029_auth_session_lineage.sql', import.meta.url));
            }
            if (site && entry.idx === 30) {
              entry.tag = '0030_studio_products';
              entry.when = 1798099200000;
              source = fileURLToPath(new URL('./fixtures/legacy-site/0030_studio_products.sql', import.meta.url));
            }
            await copyFile(source, path.join(folder, entry.tag + '.sql'));
          }
          await writeFile(path.join(folder, 'meta', '_journal.json'), JSON.stringify(journal));
          await runMigrations({ connectionString, migrationsFolder: folder });
          await query("INSERT INTO users(oidc_sub,display_name) VALUES ('fixture','Owner')");
          await query(`INSERT INTO workspaces(slug,name,owner_user_id,library_shelf_project_id)
            SELECT 's'||i,'w'||i,(SELECT id FROM users),CASE WHEN i<=7 THEN 'p'||i WHEN i=8 THEN '' END
            FROM generate_series(1,59) i`);
          if (site) {
            await query(`INSERT INTO studio_products(workspace_id,user_id,product_id,name,images,created_at_ms)
              SELECT id,owner_user_id,'item','preserved','[]',42 FROM workspaces`);
            await query(`INSERT INTO auth_sessions(user_id,workspace_id,token_hash,csrf_token_hash,expires_at,lineage_root)
              SELECT owner_user_id,id,repeat('a',64),repeat('b',64),now(),id FROM workspaces LIMIT 1`);
          }
          if (history === 'main') {
            await query(`UPDATE workspaces SET library_shelf_shard_project_ids='["p1","extra"]' WHERE slug='s1'`);
          }
          if (history === 'unknown') {
            await query("UPDATE drizzle.__drizzle_migrations SET hash='unknown' WHERE created_at=1798099200000");
          }
          const original = await journalRows();
          const products = () => query('SELECT * FROM studio_products ORDER BY workspace_id');
          const existing = site ? await products() : [];
          if (history === 'unknown') {
            await assert.rejects(runMigrations({ connectionString }), /Unknown migration history/);
            assert.deepEqual(await journalRows(), original);
            assert.deepEqual(await products(), existing);
            return;
          }
          await runMigrations({ connectionString });
          const migrated = await journalRows();
          assert.deepEqual(migrated.slice(0, original.length), original);
          const appliedTimestamps = migrated.slice(original.length).map(row => Number(row.created_at));
          assert.deepEqual(appliedTimestamps.slice(-4), journalTail);
          await runMigrations({ connectionString });
          assert.deepEqual(await journalRows(), migrated);
          assert.deepEqual(await products(), existing);
          const workspaces = await query('SELECT slug, library_shelf_shard_project_ids AS shards FROM workspaces');
          assert.equal(workspaces.length, 59);
          for (const { slug, shards } of workspaces) {
            const i = Number(slug.slice(1));
            assert.deepEqual(shards, history === 'main' && i === 1 ? ['p1', 'extra'] : i <= 7 ? ['p' + i] : []);
          }
          assert.equal((await query('SELECT id FROM auth_sessions WHERE lineage_root=workspace_id')).length, site ? 1 : 0);
        } finally {
          await handle.pool.end();
          await rm(folder, { recursive: true, force: true });
        }
      });
    });
  }

  it('migrates, rolls back and migrates again', async () => {
    await withTempDatabase(async (url) => {
      await runMigrations({ connectionString: url });
      const handle = createDbHandle({ connectionString: url });
      try {
        const columns = await handle.pool.query<{ column_name: string; data_type: string; is_nullable: string }>(
          `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'studio_products' ORDER BY ordinal_position`,
        );
        assert.deepEqual(columns.rows.map(row => `${row.column_name}:${row.data_type}:${row.is_nullable}`), [
          'workspace_id:uuid:NO', 'user_id:uuid:NO', 'product_id:character varying:NO', 'name:character varying:NO',
          'url:text:NO', 'description:text:NO', 'images:jsonb:NO', 'created_at_ms:bigint:NO',
          'created_at:timestamp with time zone:NO', 'updated_at:timestamp with time zone:NO',
        ]);
        const constraints = await handle.pool.query<{ conname: string }>(
          // PostgreSQL 18 also records NOT NULL constraints, already checked above.
          `SELECT conname FROM pg_constraint WHERE conrelid = 'studio_products'::regclass AND contype <> 'n' ORDER BY conname`,
        );
        assert.deepEqual(constraints.rows.map(row => row.conname), [
          'pk_studio_products', 'studio_products_user_id_users_id_fk', 'studio_products_workspace_id_workspaces_id_fk',
        ]);
        for (const statement of ROLLBACK_SQL) await handle.pool.query(statement);
        assert.equal((await handle.pool.query(`SELECT to_regclass('studio_products') AS t`)).rows[0].t, null);
      } finally {
        await handle.pool.end();
      }
      await runMigrations({ connectionString: url });
      await runMigrations({ connectionString: url });
      const again = createDbHandle({ connectionString: url });
      try {
        assert.equal((await again.pool.query(`SELECT to_regclass('studio_products') AS t`)).rows[0].t, 'studio_products');
      } finally {
        await again.pool.end();
      }
    });
  });

  it('keeps owners apart, deduplicates imports and bounds the library', async () => {
    await runMigrations({ connectionString: ONLINE_DB_URL! });
    const handle = createDbHandle({ connectionString: ONLINE_DB_URL! });
    const store = createPgStudioProductStore(handle.db);
    const userA = randomUUID();
    const userB = randomUUID();
    const workspaceA = randomUUID();
    const workspaceB = randomUUID();
    const a = { workspaceId: workspaceA, userId: userA };
    const aElsewhere = { workspaceId: workspaceB, userId: userA };
    const b = { workspaceId: workspaceA, userId: userB };
    try {
      await handle.pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES ($1,$2,$2),($3,$4,$4)', [userA, userA, userB, userB]);
      await handle.pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES ($1,$2,$2,$5),($3,$4,$4,$5)', [workspaceA, workspaceA, workspaceB, workspaceB, userA]);

      await store.create(a, product('p1'));
      await assert.rejects(store.create(a, product('p1')), (error: CloudError) => error.status === 409);
      await store.create(b, product('p1', { name: 'B copy' }));
      await store.create(aElsewhere, product('p2'));
      assert.deepEqual((await store.list(a)).map(item => item.id), ['p1']);
      assert.deepEqual((await store.list(b)).map(item => item.name), ['B copy']);
      assert.deepEqual((await store.list(aElsewhere)).map(item => item.id), ['p2']);

      const updated = await store.update(a, { ...product('p1'), name: 'Renamed', createdAt: 1 });
      assert.equal(updated.name, 'Renamed');
      assert.equal(updated.createdAt, 1_700_000_000_000);
      await assert.rejects(store.update(b, product('p9')), (error: CloudError) => error.status === 404);
      assert.equal(await store.remove(b, 'p2'), false);

      const batch = [product('p1'), product('i1', { createdAt: 3 }), product('i2', { createdAt: 2 }), product('i1')];
      assert.deepEqual(await store.importMany(a, batch), { imported: 2, skipped: 1, overLimit: 0 });
      assert.deepEqual(await store.importMany(a, batch), { imported: 0, skipped: 3, overLimit: 0 });
      // Concurrent imports of the same list never duplicate a product.
      const concurrent = await Promise.all([1, 2, 3].map(() => store.importMany(a, [product('c1'), product('c2')])));
      assert.equal(concurrent.reduce((sum, result) => sum + result.imported, 0), 2);
      assert.equal((await store.list(a)).filter(item => item.id.startsWith('c')).length, 2);
      assert.equal((await store.list(a))[0].name, 'Renamed');

      // A full library keeps the newest imported products and reports the rest.
      const room = STUDIO_PRODUCT_LIMITS.perOwner - (await store.list(b)).length;
      const many = Array.from({ length: room + 2 }, (_, i) => product(`m${i}`, { createdAt: i }));
      const filled = await store.importMany(b, many);
      assert.deepEqual(filled, { imported: room, skipped: 0, overLimit: 2 });
      assert.equal((await store.list(b)).some(item => item.id === 'm0' || item.id === 'm1'), false);
      await assert.rejects(store.create(b, product('one-more')), (error: CloudError) => error.status === 400);
      assert.deepEqual(await store.importMany(b, [product('m5')]), { imported: 0, skipped: 1, overLimit: 0 });

      // Concurrent writers near the cap never push a library past it.
      const limit = STUDIO_PRODUCT_LIMITS.perOwner;
      const spare = Array.from({ length: limit - 3 - (await store.list(aElsewhere)).length }, (_, i) => product(`f${i}`));
      await store.importMany(aElsewhere, spare);
      const racers = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => store.create(aElsewhere, product(`race-${i}`))));
      assert.equal(racers.filter(result => result.status === 'fulfilled').length, 3);
      const batches = await Promise.all(Array.from({ length: 4 }, (_, i) => store.importMany(aElsewhere, [product(`batch-${i}-a`), product(`batch-${i}-b`)])));
      assert.equal(batches.reduce((sum, result) => sum + result.imported, 0), 0);
      const [{ owned }] = (await handle.pool.query<{ owned: string }>(
        'SELECT count(*) AS owned FROM studio_products WHERE workspace_id = $1 AND user_id = $2', [workspaceB, userA],
      )).rows;
      assert.equal(Number(owned), limit);

      await handle.pool.query('DELETE FROM users WHERE id = $1', [userB]);
      assert.deepEqual(await store.list(b), []);
    } finally {
      await handle.pool.query('DELETE FROM workspaces WHERE id = ANY($1)', [[workspaceA, workspaceB]]);
      await handle.pool.query('DELETE FROM users WHERE id = ANY($1)', [[userA, userB]]);
      await handle.pool.end();
    }
  });
});
