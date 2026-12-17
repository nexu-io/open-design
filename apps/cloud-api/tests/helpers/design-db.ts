import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { TestContext } from 'node:test';
import type { QueryResultRow, TransactionalDb } from '../../src/db/types.js';

export function createSqlitePgDb(t: TestContext): TransactionalDb {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec('PRAGMA foreign_keys = ON;');
  sql.exec(readFileSync(new URL('../../migrations/0003_design_core.sql', import.meta.url), 'utf8')
    .replace(
      "status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved'))",
      "status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending_review', 'resolved'))",
    )
    .replaceAll('TIMESTAMPTZ', 'TEXT')
    .replaceAll('JSONB', 'TEXT')
    .replaceAll('::jsonb', '')
    .replaceAll('NOW()', 'CURRENT_TIMESTAMP'));
  sql.exec('ALTER TABLE design_project_comments ADD COLUMN preview_png BLOB;');
  sql.exec(
    'CREATE INDEX IF NOT EXISTS design_comments_project_status ON design_project_comments (project_id, status, created_at ASC);',
  );
  for (const migration of ['0005_design_project_moves.sql']) {
    sql.exec(readFileSync(new URL('../../migrations/' + migration, import.meta.url), 'utf8')
      .replaceAll('TIMESTAMPTZ', 'TEXT')
      .replaceAll('JSONB', 'TEXT')
      .replaceAll('::jsonb', '')
      .replaceAll('NOW()', 'CURRENT_TIMESTAMP'));
  }

  const dateCols = new Set(['created_at', 'updated_at', 'deleted_at', 'published_at', 'stopped_at']);
  const jsonCols = new Set(['files_manifest', 'anchor']);
  const bigintCols = new Set(['head_revision', 'shelf_revision', 'source_revision', 'forked_from_revision']);

  const adapter: TransactionalDb = {
    async query<R extends QueryResultRow>(text: string, values: readonly unknown[] = []) {
      const args: unknown[] = [];
      const statement = text
        .replace(/\s+FOR\s+(UPDATE|SHARE)\b/gi, '')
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
          else if (bigintCols.has(k)) row[k] = String(v);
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
