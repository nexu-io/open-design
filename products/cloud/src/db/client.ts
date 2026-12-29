import pg from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  elapsedSecondsSince,
  recordDependencyOperation,
} from '../observability/metrics.ts';
import * as schema from './schema/index.ts';

const { Pool } = pg;

export type DbSchema = typeof schema;
export type Database = NodePgDatabase<DbSchema> & { $client: pg.Pool };
export type DbTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export type DbExecutor = Database | DbTransaction;

export const DEFAULT_PG_STATEMENT_TIMEOUT_MS = 30_000;

export interface DbPoolOptions {
  connectionString: string;
  max?: number;
  idleTimeoutMs?: number;
  connectionTimeoutMs?: number;
  statementTimeoutMs?: number;
  allowExitOnIdle?: boolean;
}

export interface DbHandle {
  readonly pool: pg.Pool;
  readonly db: Database;
  checkHealth(): Promise<boolean>;
  close(): Promise<void>;
}

const instrumentedPgClients = new WeakSet<object>();
const pendingPgOpOverride = new WeakMap<object, string>();

function classifyPgOperation(queryArg: unknown): string {
  const sql =
    typeof queryArg === 'string'
      ? queryArg
      : queryArg && typeof queryArg === 'object' && typeof (queryArg as { text?: unknown }).text === 'string'
        ? (queryArg as { text: string }).text
        : '';
  const verb = sql.trimStart().split(/\s+/, 1)[0]?.toUpperCase();
  switch (verb) {
    case 'SELECT':
    case 'WITH':
      return 'select';
    case 'INSERT':
      return 'insert';
    case 'UPDATE':
      return 'update';
    case 'DELETE':
      return 'delete';
    case 'BEGIN':
    case 'COMMIT':
    case 'ROLLBACK':
    case 'SAVEPOINT':
    case 'RELEASE':
      return 'tx';
    default:
      return 'query';
  }
}

function instrumentPgClient(client: pg.PoolClient): void {
  if (instrumentedPgClients.has(client)) return;
  instrumentedPgClients.add(client);

  const originalQuery = client.query.bind(client) as (...args: unknown[]) => unknown;
  (client as unknown as { query: (...args: unknown[]) => unknown }).query = (...args: unknown[]): unknown => {
    const overriddenOp = pendingPgOpOverride.get(client);
    if (overriddenOp !== undefined) {
      pendingPgOpOverride.delete(client);
    }
    const op = overriddenOp ?? classifyPgOperation(args[0]);
    const startNs = process.hrtime.bigint();
    const last = args[args.length - 1];
    if (typeof last === 'function') {
      const callback = last as (err: unknown, res?: unknown) => void;
      const wrappedArgs = [...args.slice(0, -1), (err: unknown, res?: unknown) => {
        recordDependencyOperation({
          dep: 'pg',
          op,
          outcome: err ? 'error' : 'ok',
          durationSeconds: elapsedSecondsSince(startNs),
        });
        callback(err, res);
      }];
      return originalQuery(...wrappedArgs);
    }
    const result = originalQuery(...args);
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      return (result as Promise<unknown>).then(
        (value) => {
          recordDependencyOperation({
            dep: 'pg',
            op,
            outcome: 'ok',
            durationSeconds: elapsedSecondsSince(startNs),
          });
          return value;
        },
        (error) => {
          recordDependencyOperation({
            dep: 'pg',
            op,
            outcome: 'error',
            durationSeconds: elapsedSecondsSince(startNs),
          });
          throw error;
        },
      );
    }
    return result;
  };
}

export function createDbPool(options: DbPoolOptions): pg.Pool {
  const pool = new Pool({
    connectionString: options.connectionString,
    max: options.max ?? 20,
    idleTimeoutMillis: options.idleTimeoutMs ?? 30_000,
    connectionTimeoutMillis: options.connectionTimeoutMs ?? 10_000,
    statement_timeout: options.statementTimeoutMs ?? DEFAULT_PG_STATEMENT_TIMEOUT_MS,
    allowExitOnIdle: options.allowExitOnIdle ?? false,
  });
  // Attach a default error listener so idle-client disconnects (e.g. RDS failover,
  // admin termination, or temp-database teardown) do not throw unhandled 'error' events.
  pool.on('error', () => undefined);
  pool.on('connect', (client) => {
    instrumentPgClient(client);
  });
  return pool;
}

export function createDb(pool: pg.Pool): Database {
  return drizzle(pool, { schema });
}

export function createDbHandle(options: DbPoolOptions): DbHandle {
  const pool = createDbPool(options);
  const db = createDb(pool);
  return {
    pool,
    db,
    async checkHealth(): Promise<boolean> {
      const connectStartNs = process.hrtime.bigint();
      let client: pg.PoolClient;
      try {
        client = await pool.connect();
      } catch (error) {
        recordDependencyOperation({
          dep: 'pg',
          op: 'healthcheck',
          outcome: 'error',
          durationSeconds: elapsedSecondsSince(connectStartNs),
        });
        throw error;
      }
      instrumentPgClient(client);
      pendingPgOpOverride.set(client, 'healthcheck');
      try {
        await client.query('SELECT 1');
        return true;
      } finally {
        pendingPgOpOverride.delete(client);
        client.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}
