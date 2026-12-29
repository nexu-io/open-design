import { Pool } from 'pg';
import { CloudError } from '../contracts/errors.js';
import { createPgDatabase, type TransactionalDb } from './types.js';

const MIN_PG_POOL_MAX = 4;

export function poolMax(value: string | undefined) {
  if (value === undefined) return 16;
  if (!/^[1-9]\d*$/.test(value) || Number(value) < MIN_PG_POOL_MAX || Number(value) > 100) {
    throw new Error(`PG_POOL_MAX must be an integer from ${MIN_PG_POOL_MAX} to 100`);
  }
  return Number(value);
}

export function createPool(env: NodeJS.ProcessEnv, onError = () => console.error('PostgreSQL pool connection lost')) {
  if (!env.DATABASE_URL?.trim()) throw new Error('DATABASE_URL is required');
  const pool = new Pool({ connectionString: env.DATABASE_URL, max: poolMax(env.PG_POOL_MAX), connectionTimeoutMillis: 10000 });
  pool.on('error', onError);
  return pool;
}

// Project transactions can recheck session liveness before they commit. Leave
// one connection for those reads, even when Pilot also holds advisory locks.
export function runtimeDatabases(pool: Pool) {
  const capacity = pool.options.max - 1;
  const waiting = new Set<() => void>();
  let active = 0;
  async function enter(ms: number) {
    if (active < capacity) {
      active++;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const grant = () => { clearTimeout(timer); resolve(); };
      const timer = setTimeout(() => {
        waiting.delete(grant);
        reject(new CloudError('SERVICE_UNAVAILABLE', 'Database transaction queue timed out'));
      }, ms);
      waiting.add(grant);
    });
  }
  function bounded(db: TransactionalDb, ms: number): TransactionalDb {
    return {
      ...db,
      async withTransaction(fn) {
        await enter(ms);
        try { return await db.withTransaction(fn); }
        finally {
          const next = waiting.values().next().value;
          if (next) { waiting.delete(next); next(); }
          else active--;
        }
      },
    };
  }

  // Pilot checkpoints commit independently of the lock transaction. At least
  // one transaction slot must stay available for them.
  const locks = bounded(createPgDatabase(pool, { acquireMs: 5000 }), 5000);
  const limit = Math.min(4, capacity - 1);
  let pilots = 0;
  const pilotLocks: TransactionalDb = {
    ...locks,
    async withTransaction(fn) {
      if (pilots >= limit) throw new CloudError('SERVICE_UNAVAILABLE', 'Pilot lock capacity exhausted');
      pilots++;
      try { return await locks.withTransaction(fn); }
      finally { pilots--; }
    },
  };
  return { db: bounded(createPgDatabase(pool), 10000), pilotLocks };
}

export function sessionDatabase(pool: Pool) {
  return createPgDatabase(pool, { acquireMs: 3000, queryMs: 5000 });
}
