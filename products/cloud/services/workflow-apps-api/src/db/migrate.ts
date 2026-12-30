import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from 'pg';

function resolveMigrationsDir(): string {
  const candidates = [
    fileURLToPath(new URL('../../migrations', import.meta.url)),
    fileURLToPath(new URL('../../../../migrations', import.meta.url)),
    path.resolve(process.cwd(), 'services/workflow-apps-api/migrations'),
    path.resolve(process.cwd(), 'migrations'),
  ];
  for (const dir of candidates) {
    if (existsSync(dir)) return dir;
  }
  throw new Error('Could not locate workflow-apps-api SQL migrations directory');
}

export async function runMigrations(databaseUrl: string, migrationsDir = resolveMigrationsDir()): Promise<string[]> {
  if (!databaseUrl.trim()) {
    throw new Error('DATABASE_URL is required to run workflow-apps-api migrations');
  }
  const files = (await readdir(migrationsDir))
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .sort();
  if (files.length === 0) {
    throw new Error(`No SQL migration files found in ${migrationsDir}`);
  }

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  const appliedNow: string[] = [];
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS workflow_apps_schema_migrations (
        filename VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    const existingRes = await client.query<{ filename: string }>(
      'SELECT filename FROM workflow_apps_schema_migrations',
    );
    const applied = new Set(existingRes.rows.map((r) => r.filename));

    for (const filename of files) {
      if (applied.has(filename)) continue;
      const sql = await readFile(path.join(migrationsDir, filename), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO workflow_apps_schema_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING',
          [filename],
        );
        await client.query('COMMIT');
        appliedNow.push(filename);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
  } finally {
    await client.end();
  }
  return appliedNow;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  runMigrations(process.env.DATABASE_URL ?? '')
    .then((applied) => {
      console.log(
        JSON.stringify({
          service: 'workflow-apps-migrate',
          status: 'ok',
          appliedCount: applied.length,
          applied,
        }),
      );
    })
    .catch((error) => {
      console.error('workflow-apps migration failed:', error);
      process.exit(1);
    });
}
