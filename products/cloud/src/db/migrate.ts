import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { isMain } from '../../shared/entry.ts';
import { createDbPool } from './client.ts';

const MIGRATION_LOCK_KEY = 'openmotion:db:migrate';
const DEFAULT_MIGRATIONS_FOLDER = fileURLToPath(new URL('./migrations', import.meta.url));

export interface RunMigrationsOptions {
  connectionString?: string;
  migrationsFolder?: string;
  /**
   * PostgreSQL statement timeout in ms for the migration pool.
   * Defaults to `0` (disabled) so `pg_advisory_lock` waits and long DDL statements
   * use `MIGRATION_TIMEOUT_MS` rather than the 30s request-pool default.
   */
  statementTimeoutMs?: number;
}

/**
 * Build the dedicated migration pool with `statement_timeout` disabled (`0`) by default
 * so `pg_advisory_lock` waits and long DDL statements follow `MIGRATION_TIMEOUT_MS`.
 */
export function createMigrationPool(options: {
  connectionString: string;
  statementTimeoutMs?: number;
}) {
  return createDbPool({
    connectionString: options.connectionString,
    max: 2,
    statementTimeoutMs: options.statementTimeoutMs ?? 0,
    allowExitOnIdle: true,
  });
}

/**
 * Programmatically apply SQL migrations from `src/db/migrations` under a PostgreSQL
 * session-level advisory lock so concurrent container startups serialize safely.
 */
export async function runMigrations(options: RunMigrationsOptions = {}): Promise<void> {
  const connectionString = options.connectionString ?? process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required to run database migrations.');
  }
  const migrationsFolder = path.resolve(options.migrationsFolder ?? DEFAULT_MIGRATIONS_FOLDER);
  const pool = createMigrationPool({
    connectionString,
    statementTimeoutMs: options.statementTimeoutMs,
  });
  const lockClient = await pool.connect();
  try {
    await lockClient.query('SELECT pg_advisory_lock(hashtext($1))', [MIGRATION_LOCK_KEY]);
    try {
      const client = await pool.connect();
      try {
        const { rows } = await client.query('SHOW server_version_num');
        if (Number(rows[0].server_version_num) < 140000) {
          throw new Error('PostgreSQL 14 or later is required for CREATE OR REPLACE TRIGGER.');
        }
        // Bound DDL lock waits without timing out replicas waiting for the startup advisory lock.
        await client.query("SET lock_timeout = '5s'");
        await migrate(drizzle(client), { migrationsFolder });
      } finally {
        client.release();
      }
    } finally {
      await lockClient.query('SELECT pg_advisory_unlock(hashtext($1))', [MIGRATION_LOCK_KEY]);
    }
  } finally {
    lockClient.release();
    await pool.end();
  }
}

if (isMain(import.meta.url)) {
  runMigrations()
    .then(() => {
      process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), level: 'info', msg: 'Database migrations applied' }) + '\n');
    })
    .catch((error) => {
      process.stderr.write(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: 'error',
          msg: 'Database migration failed',
          error: error instanceof Error ? error.message : String(error),
        }) + '\n',
      );
      process.exitCode = 1;
    });
}
