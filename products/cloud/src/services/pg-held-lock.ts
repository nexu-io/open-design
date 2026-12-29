import { AsyncLocalStorage } from 'node:async_hooks';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Database, DbExecutor } from '../db/client.ts';
import * as schema from '../db/schema/index.ts';

/**
 * Advisory locks held across work that also reads and writes PostgreSQL (OPEND-6399, OPEND-6489). The holder keeps
 * the lock, and its transaction's connection, until the work ends; the work's queries made through `executor()` use
 * that connection, so it holds no second one across slower calls such as Shelf. A request that finds the lock taken
 * gives its connection back while it waits.
 */
export function heldAdvisoryLocks(pool: Database, timing: { waitMs: number; retryMs: number }) {
  const holding = new AsyncLocalStorage<{ tx: DbExecutor; open: boolean }>();
  return {
    executor(): DbExecutor {
      const held = holding.getStore();
      return held?.open ? held.tx : pool;
    },
    async withLock<T>(lock: string, work: () => Promise<T>, timeoutMessage: string): Promise<T> {
      const deadline = Date.now() + timing.waitMs;
      for (;;) {
        const done = await pool.transaction(async tx => {
          const { rows } = await tx.execute<{ acquired: boolean }>(
            sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${lock}, 0)) AS acquired`,
          );
          if (!rows[0]?.acquired) return undefined;
          const held = { tx, open: true };
          try {
            return { result: await holding.run(held, work) };
          } finally {
            // Anything the work left running uses the pool after the transaction ends.
            held.open = false;
          }
        });
        if (done) return done.result;
        if (Date.now() >= deadline) throw Object.assign(new Error(timeoutMessage), { code: 'PROCESS_LOCK_TIMEOUT' });
        await new Promise(resolve => setTimeout(resolve, timing.retryMs));
      }
    },
  };
}

/**
 * Advisory locks held on one connection of their own, across work whose writes must each land as they are made
 * (OPEND-6489): a design change stores files in Shelf between record writes, and a record must not roll back after
 * its files were stored. The holder takes a session lock on a connection from the pool; the work's queries made
 * through `executor()` run on that same connection, each committing on its own, so a change holds one connection
 * however many people change their projects at once. A request that finds the lock taken gives its connection back
 * while it waits.
 */
export function sessionAdvisoryLocks(pool: Database, timing: { waitMs: number; retryMs: number }) {
  const holding = new AsyncLocalStorage<{ db: Database; open: boolean }>();
  return {
    /** Inside the lock, one connection: await its queries one at a time, or they may run inside another's transaction. */
    executor(): Database {
      const held = holding.getStore();
      return held?.open ? held.db : pool;
    },
    async withLock<T>(lock: string, work: () => Promise<T>, timeoutMessage: string): Promise<T> {
      const deadline = Date.now() + timing.waitMs;
      for (;;) {
        const client = await pool.$client.connect();
        let acquired: boolean;
        try {
          const { rows } = await client.query<{ acquired: boolean }>(
            'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS acquired', [lock],
          );
          acquired = rows[0]?.acquired === true;
        } catch (error) {
          client.release(error as Error);
          throw error;
        }
        if (acquired) {
          const held = { db: drizzle(client, { schema }) as unknown as Database, open: true };
          try {
            return await holding.run(held, work);
          } finally {
            // Anything the work left running uses the pool once the lock is given back.
            held.open = false;
            try {
              await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [lock]);
              client.release();
            } catch (error) {
              // Closing the connection ends its session, which gives the lock back.
              client.release(error as Error);
            }
          }
        }
        client.release();
        if (Date.now() >= deadline) throw Object.assign(new Error(timeoutMessage), { code: 'PROCESS_LOCK_TIMEOUT' });
        await new Promise(resolve => setTimeout(resolve, timing.retryMs));
      }
    },
  };
}
