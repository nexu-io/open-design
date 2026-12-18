import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { Client } from 'pg';
import { resolveWebDistDir, syncImmutableStaticAssetsToS3 } from '../static-web.js';
import { createS3Client, s3Options } from '../storage/s3.js';

const directory = fileURLToPath(new URL('../../migrations/', import.meta.url));
const migrationPrefixPattern = /^(\d+)(?:_|\.sql$)/;

// Match only known renames. A numeric prefix can also belong to unrelated DDL.
const previousNames = new Map([
  ['0003_design_core.sql', '0002_design_core.sql'],
  ['0005_design_project_moves.sql', '0004_design_project_moves.sql'],
  ['0006_pilot_runs.sql', '0005_pilot_runs.sql'],
]);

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
      // Retain the original receipt so previously deployed images can still start.
      const previous = previousNames.get(version);
      if (previous) {
        await db.query(
          'INSERT INTO opendesign_schema_migrations (version, applied_at) ' +
          'SELECT $1, applied_at FROM opendesign_schema_migrations WHERE version = $2 ON CONFLICT DO NOTHING',
          [version, previous],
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

export async function syncStaticAssetsOnMigrate(
  env: NodeJS.ProcessEnv = process.env,
  deps: {
    createS3?: typeof createS3Client;
    syncAssets?: typeof syncImmutableStaticAssetsToS3;
  } = {},
) {
  if (!env.S3_BUCKET) return null;
  const s3 = (deps.createS3 ?? createS3Client)(s3Options(env));
  const webDistDir = resolveWebDistDir(env);
  return (deps.syncAssets ?? syncImmutableStaticAssetsToS3)(webDistDir, s3);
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
  const synced = await syncStaticAssetsOnMigrate(process.env);
  if (synced) {
    console.log(JSON.stringify({ event: 'migrate_static_assets_s3', ...synced }));
  }
}
