import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { TestContext } from 'node:test';
import type { QueryResultRow, TransactionalDb } from '../../src/db/types.js';

export function createSqlitePgDb(t: TestContext): TransactionalDb {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec('PRAGMA foreign_keys = ON;');
  sql.exec(readFileSync(new URL('../../migrations/20261201000003_design_core.sql', import.meta.url), 'utf8')
    .replace(
      "status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved'))",
      "status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending_review', 'resolved'))",
    )
    .replaceAll('TIMESTAMPTZ', 'TEXT')
    .replaceAll('JSONB', 'TEXT')
    .replaceAll('::jsonb', '')
    .replaceAll('NOW()', 'CURRENT_TIMESTAMP'));
  sql.exec('ALTER TABLE design_project_comments ADD COLUMN preview_png BLOB;');
  sql.exec('ALTER TABLE design_project_comments ADD COLUMN seq INTEGER NOT NULL DEFAULT 0;');
  sql.exec('ALTER TABLE design_project_comments ADD COLUMN anchored_generation INTEGER;');
  sql.exec("ALTER TABLE design_project_comments ADD COLUMN source TEXT NOT NULL DEFAULT 'editor';");
  sql.exec('ALTER TABLE design_project_comments ADD COLUMN author_avatar_url TEXT;');
  sql.exec(
    `CREATE TRIGGER design_project_comments_seq AFTER INSERT ON design_project_comments
     WHEN NEW.seq = 0 BEGIN
       UPDATE design_project_comments SET seq = NEW.rowid WHERE rowid = NEW.rowid;
     END;`,
  );
  sql.exec('ALTER TABLE design_publications ADD COLUMN stop_reason TEXT;');
  sql.exec('ALTER TABLE design_publications ADD COLUMN legacy_project_id TEXT;');
  sql.exec('ALTER TABLE design_publications ADD COLUMN legacy_slug TEXT;');
  sql.exec(
    `CREATE UNIQUE INDEX IF NOT EXISTS design_publications_legacy_redirect_idx
     ON design_publications (legacy_project_id, legacy_slug)
     WHERE legacy_project_id IS NOT NULL AND legacy_slug IS NOT NULL;`,
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS share_auth_transactions (
       id_hash TEXT PRIMARY KEY,
       state TEXT NOT NULL,
       nonce TEXT NOT NULL,
       code_verifier TEXT NOT NULL,
       return_to TEXT NOT NULL,
       created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
       expires_at TEXT NOT NULL
     );`,
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS share_auth_sessions (
       id_hash TEXT PRIMARY KEY,
       app_user_id TEXT NOT NULL,
       auth_user_id TEXT NOT NULL,
       display_name TEXT,
       avatar_url TEXT,
       issuer TEXT NOT NULL,
       subject TEXT NOT NULL,
       created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
       last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
       absolute_expires_at TEXT NOT NULL
     );`,
  );
  sql.exec(
    'CREATE INDEX IF NOT EXISTS design_comments_project_status ON design_project_comments (project_id, status, created_at ASC);',
  );
  for (const migration of [
    '20261201000005_design_project_moves.sql', '20261201000009_design_mcp_requests.sql', '20261201000012_design_platform_sessions.sql',
    '20261201000013_design_platform_member_removals.sql', '20261229093100_design_commit_inputs.sql',
  ]) {
    sql.exec(readFileSync(new URL('../../migrations/' + migration, import.meta.url), 'utf8')
      .replaceAll('TIMESTAMPTZ', 'TEXT')
      .replaceAll('JSONB', 'TEXT')
      .replaceAll('::jsonb', '')
      .replaceAll('NOW()', 'CURRENT_TIMESTAMP'));
  }

  const dateCols = new Set([
    'created_at', 'updated_at', 'deleted_at', 'published_at', 'stopped_at',
    'expires_at', 'replay_until', 'db_now', 'last_seen_at', 'absolute_expires_at',
  ]);
  const jsonCols = new Set(['files_manifest', 'anchor']);
  const bigintCols = new Set(['head_revision', 'shelf_revision', 'source_revision', 'forked_from_revision',
    'verified_generation', 'verified_head', 'expected_revision', 'design_revision']);

  const adapter: TransactionalDb = {
    async query<R extends QueryResultRow>(text: string, values: readonly unknown[] = []) {
      if (text.startsWith('SELECT pg_advisory_xact_lock(')) return { rows: [] as R[], rowCount: 1 };
      if (text.startsWith('SET LOCAL lock_timeout')) return { rows: [] as R[], rowCount: null };
      const args: unknown[] = [];
      const statement = text
        .replaceAll('clock_timestamp()', "strftime('%Y-%m-%dT%H:%M:%fZ','now')")
        .replace(/\s+FOR\s+(UPDATE|SHARE)(?:\s+NOWAIT)?\b/gi, '')
        .replaceAll('::jsonb', '')
        .replaceAll('NOW()', 'CURRENT_TIMESTAMP')
        .replace(/\$(\d+)/g, (_, n) => {
          const val = values[Number(n) - 1];
          args.push(val instanceof Date ? val.toISOString() : val ?? null);
          return '?';
        });
      const returnsRows = /^\s*SELECT\b|\bRETURNING\b/i.test(statement);
      const stmt = sql.prepare(statement);
      if (!returnsRows) {
        const info = stmt.run(...args);
        return { rows: [] as R[], rowCount: Number(info.changes ?? 0) };
      }
      const rawRows = stmt.all(...args) as Record<string, unknown>[];
      const rows = rawRows.map(raw => {
        const row: Record<string, unknown> = { ...raw };
        for (const [k, v] of Object.entries(row)) {
          if (v === null || v === undefined) continue;
          if (jsonCols.has(k) && typeof v === 'string') row[k] = JSON.parse(v);
          else if (dateCols.has(k) && typeof v === 'string') row[k] = new Date(v.endsWith('Z') ? v : v + 'Z');
          else if (bigintCols.has(k) || (k === 'generation' && statement.includes('design_mcp_requests'))) row[k] = String(v);
        }
        return row;
      });
      return { rows: rows as R[], rowCount: rows.length };
    },
    async withTransaction(fn) {
      sql.exec('BEGIN');
      try {
        const result = await fn(adapter);
        sql.exec('COMMIT');
        return result;
      } catch (error) {
        try { sql.exec('ROLLBACK'); } catch { /* already rolled back */ }
        if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) {
          throw Object.assign(error, { code: '23505' });
        }
        throw error;
      }
    },
  };
  return adapter;
}
