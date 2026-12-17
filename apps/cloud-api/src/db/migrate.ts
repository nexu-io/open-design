import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { Client } from 'pg';

const directory = fileURLToPath(new URL('../../migrations/', import.meta.url));
const migrationPrefixPattern = /^(\d+)(?:_|\.sql$)/;

export async function listMigrationFiles(dir = directory): Promise<string[]> {
  const files = (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort();
  if (!files.length) throw new Error('No SQL migrations found');
  const seen = new Map<bigint, string>();
  for (const name of files) {
    const match = migrationPrefixPattern.exec(name);
    if (!match) {
      throw new Error(`Invalid migration filename (expected numeric prefix): ${name}`);
    }
    const sequence = BigInt(match[1]!);
    const existing = seen.get(sequence);
    if (existing) {
      throw new Error(`Duplicate migration sequence ${match[1]}: ${existing}, ${name}`);
    }
    seen.set(sequence, name);
  }
  return files;
}

export async function migrate(db: Pick<Client, 'query'>, dir = directory) {
  const files = await listMigrationFiles(dir);
  await db.query(`CREATE TABLE IF NOT EXISTS opendesign_schema_migrations (
    version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  for (const version of files) {
    await db.query('BEGIN');
    try {
      // Earlier Domain 3 lanes applied this non-idempotent DDL before auth landed on cloud/main.
      // Keep the old receipt for older images and copy it to the new filename.
      if (version === '0003_design_core.sql') {
        await db.query(
          'INSERT INTO opendesign_schema_migrations (version, applied_at) ' +
          'SELECT $1, applied_at FROM opendesign_schema_migrations WHERE version = $2 ON CONFLICT DO NOTHING',
          [version, '0002_design_core.sql'],
        );
      }
      const result = await db.query(
        'INSERT INTO opendesign_schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING',
        [version],
      );
      if (result.rowCount) {
        const sql = await readFile(join(dir, version), 'utf8');
        if (!sql.trim()) throw new Error(`Empty migration: ${version}`);
        await db.query(sql);
      }
      await db.query('COMMIT');
      if (result.rowCount) console.log(`Applied ${version}`);
    } catch (cause) {
      await db.query('ROLLBACK');
      throw new Error(`Failed migration: ${version}`, { cause });
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required');
  const db = new Client({ connectionString, connectionTimeoutMillis: 10000 });
  try {
    await db.connect();
    await migrate(db);
  } finally {
    await db.end();
  }
}
