import assert from 'node:assert/strict';
import test from 'node:test';
import { Pool } from 'pg';
import { postgresSessions } from '../src/auth/session.js';
import { poolMax, runtimeDatabases, sessionDatabase } from '../src/db/pool.js';
import { createRuntimeFromEnv } from '../src/runtime.js';

test('PG_POOL_MAX reserves capacity for Pilot, projects and session revalidation', () => {
  assert.equal(poolMax(undefined), 16);
  assert.equal(poolMax('4'), 4);
  assert.equal(poolMax('100'), 100);
  for (const value of ['', ' ', '0', '1', '2', '3', '-1', '101', '1.2', '2x', '1e1']) {
    assert.throws(() => poolMax(value), /PG_POOL_MAX must be an integer from 4 to 100/);
  }
});

test('runtime owns one pool for project, session and Pilot work and ends it once', async t => {
  const env = {
    DATABASE_URL: 'postgres://localhost/unused', SHELF_BASE_URL: 'https://shelf.test',
    AUTH_MODE: 'oidc', PG_POOL_MAX: '8', AMR_API_INTERNAL_URL: 'https://amr.test',
    OPENDESIGN_INTERNAL_API_TOKEN: 'i'.repeat(40), OPENDESIGN_PILOT_SERVICE_TOKEN: 'p'.repeat(40),
    DESIGN_PILOT_SEAL_SECRET: Buffer.alloc(32, 1).toString('base64url'), PILOT_URLS: 'https://pilot.test',
  };
  const pools = new Set<Pool>();
  const queries: unknown[] = [];
  t.mock.method(Pool.prototype, 'connect', async function (this: Pool) {
    pools.add(this);
    return { release() {}, async query(sql: unknown) { queries.push(sql); return { rows: [], rowCount: 0 }; } };
  });
  const end = t.mock.method(Pool.prototype, 'end');
  const runtime = createRuntimeFromEnv(env);
  assert.ok(runtime.design?.pilotRuns);
  assert.ok(runtime.design.sessionDb);
  const sessions = postgresSessions(env, runtime.design.sessionDb);
  await runtime.design.db.withTransaction(tx => tx.query('SELECT 1'));
  await sessions.read('token');
  await sessions.close();
  assert.equal(end.mock.callCount(), 0);
  assert.equal(pools.size, 1);
  const [pool] = pools;
  assert.equal(pool!.options.max, 8);
  assert.deepEqual(queries.slice(0, 3), ['BEGIN', 'SELECT 1', 'COMMIT']);
  assert.equal((queries[3] as { query_timeout: number }).query_timeout, 5000);
  await Promise.all([runtime.close(), runtime.close()]);
  assert.equal(end.mock.callCount(), 1);
  assert.equal(end.mock.calls[0]?.this, pool);
});

test('Pilot and project transactions leave a checkout for session revalidation',
  { skip: !process.env.TEST_DATABASE_URL }, async () => {
    const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL, max: poolMax('4'), connectionTimeoutMillis: 500 });
    const { db, pilotLocks } = runtimeDatabases(pool);
    try {
      await pilotLocks.withTransaction(async () => {
        await pilotLocks.withTransaction(async () => {
          await assert.rejects(pilotLocks.withTransaction(async () => {}), /Pilot lock capacity/);
          await db.withTransaction(async () => {
            assert.equal((await sessionDatabase(pool).query('SELECT 1')).rowCount, 1);
            assert.equal(pool.totalCount, 4);
          });
        });
      });
      assert.equal(pool.idleCount, pool.totalCount);
    } finally {
      await pool.end();
    }
  });
