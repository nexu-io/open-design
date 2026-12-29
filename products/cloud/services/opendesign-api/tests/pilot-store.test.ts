import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';
import { Client, Pool } from 'pg';
import { createPgDatabase } from '../src/db/types.js';
import { createPilotRunStore, type PilotRunStore } from '../src/pilot/store.js';
import { createSqlitePgDb } from './helpers/design-db.js';

const binding = {
  workspaceId: 'team', projectId: 'canvas', requestId: 'turn-1', action: 'pilot.start',
  workspaceMemberId: 'member', appUserId: 'actor', authUserId: 'subject',
  credentialKind: 'session', credentialId: 'server-session-id', credentialRevision: 'original',
} as const;
const hash = createHash('sha256').update('private user input').digest('hex');
const migration = new URL('../migrations/20261201000006_pilot_runs.sql', import.meta.url);

async function setup(t: TestContext) {
  const db = createSqlitePgDb(t);
  const sql = (await readFile(migration, 'utf8')).replaceAll('TIMESTAMPTZ', 'TEXT');
  for (const statement of sql.split(';')) {
    if (statement.trim()) await db.query(statement);
  }
  return { db, store: createPilotRunStore(db) };
}

async function race(first: PilotRunStore, second: PilotRunStore) {
  const claims = await Promise.all([first.claim(binding, hash), second.claim(binding, hash)]);
  assert.equal(claims.filter(c => c.created).length, 1);
  const original = claims[0].run;
  assert.deepEqual(claims[1].run, original);
  assert.deepEqual(original.binding, binding);
  assert.equal(original.state, 'dispatching');
  const outcomes = await Promise.allSettled([
    first.update(original, { sessionId: 's1' }),
    second.update(original, { sessionId: 's2' }),
  ]);
  assert.equal(outcomes.filter(o => o.status === 'fulfilled').length, 1);
  assert.equal(outcomes.find(o => o.status === 'rejected')?.reason.code, 'CONFLICT');
  const retry = await second.claim(binding, hash);
  assert(!retry.created);
  assert.equal(retry.run.version, original.version + 1);
  assert.match(retry.run.sessionId!, /^s[12]$/);
}

test('only one dispatcher wins and stale writers cannot replace its references', async t => {
  const { db, store } = await setup(t);
  await race(store, createPilotRunStore(db));
});

test('replay requires the original input, account, member and credential, even after rejoining', async t => {
  const { store } = await setup(t);
  const { run } = await store.claim(binding, hash);
  for (const change of [
    { appUserId: 'another' }, { authUserId: 'another' }, { workspaceMemberId: 'new' },
    { credentialId: 'new' }, { credentialRevision: 'rotated' }, { credentialKind: 'mcp' as const },
  ]) {
    const changed = { ...binding, ...change };
    await assert.rejects(store.claim(changed, hash), { code: 'CONFLICT' });
    await assert.rejects(store.update({ ...run, binding: changed }, { state: 'failed' }), { code: 'CONFLICT' });
  }
  await assert.rejects(store.claim(binding, 'b'.repeat(64)), { code: 'CONFLICT' });
  await assert.rejects(store.claim({ ...binding, projectId: null }, hash), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(store.claim(binding, 'private user input'), { code: 'INVALID_ARGUMENT' });
  assert.deepEqual(await store.get(binding), run);
  for (const key of ['workspaceId', 'projectId', 'requestId'] as const) {
    const different = { ...binding, [key]: 'other' };
    assert.equal(await store.get(different), null);
    assert((await store.claim(different, hash)).created);
  }
  assert.equal((await store.pending(2)).length, 2);
});

test('restart recovers pending runs, cancellation cannot be reversed and terminal receipts erase grants', async t => {
  const { db, store } = await setup(t);
  const input = { ...binding, prompt: 'private user input', token: 'secret token' };
  const { run } = await store.claim(input, hash);
  const lease = {
    grantId: 'grant', sealedGrant: randomBytes(80).toString('base64url'), grantExpiresAt: new Date('2030-01-01T00:00:00Z'),
    sessionId: 'pilot-session', commandId: 'pilot-command', answer: 'private response',
  };
  const active = await store.update(run, { ...lease, state: 'running' });
  const restored = createPilotRunStore(db);
  assert.deepEqual(await restored.pending(), [active]);
  const raw = await db.query('SELECT * FROM design_pilot_runs');
  assert.doesNotMatch(JSON.stringify(raw.rows), /private user input|secret token|private response/);
  for (const key of ['sessionId', 'commandId', 'grantId']) {
    await assert.rejects(restored.update(active, { [key]: 'other' }), { code: 'CONFLICT' });
  }
  const uncertain = await restored.update(active, { state: 'unknown' });
  assert.equal((await store.claim(binding, hash)).created, false);
  await assert.rejects(store.update(uncertain, { state: 'dispatching' }), { code: 'CONFLICT' });
  const cancelling = await restored.update(uncertain, { state: 'cancelling' });
  assert.deepEqual(await store.pending(), [cancelling]);
  await assert.rejects(store.update(cancelling, { state: 'running' }), { code: 'CONFLICT' });
  const done = await store.update(cancelling, { state: 'cancelled' });
  assert.equal(done.sealedGrant, null);
  assert.equal(done.grantExpiresAt, null);
  assert.deepEqual(await restored.pending(), []);
  assert.deepEqual(await restored.claim(binding, hash), { created: false, run: done });
  await assert.rejects(restored.update(done, { state: 'running' }), { code: 'CONFLICT' });
});

async function recoverSettlement(first: PilotRunStore, second: PilotRunStore) {
  const key = { ...binding, requestId: 'settlement' };
  const { run } = await first.claim(key, hash);
  const sealedResult = randomBytes(40).toString('base64url');
  const active = await first.update(run, {
    state: 'cancelling', grantId: 'grant', sealedGrant: randomBytes(80).toString('base64url'),
    grantExpiresAt: new Date('2030-01-01T00:00:00Z'),
  });
  await assert.rejects(first.update(active, { state: 'settling' }), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(first.update(active, { state: 'settling', sealedGrant: null, sealedResult }),
    { code: 'INVALID_ARGUMENT' });
  const receipt = await first.update(active, { state: 'settling', sealedResult });
  const recovered = (await second.pending()).find(r => r.binding.requestId === key.requestId);
  assert(recovered);
  assert.deepEqual(recovered, receipt);
  assert.equal(recovered.sealedGrant, active.sealedGrant);
  assert.deepEqual(recovered.grantExpiresAt, active.grantExpiresAt);
  assert.equal(recovered.sealedResult, sealedResult);
  assert.deepEqual(await second.claim(key, hash), { created: false, run: recovered });
  await assert.rejects(second.update(recovered, { state: 'running' }), { code: 'CONFLICT' });
  await assert.rejects(second.update(recovered, { state: 'cancelled', sealedResult: null }), { code: 'CONFLICT' });
  const terminal = await second.update(recovered, { state: 'cancelled' });
  assert.equal(terminal.sealedResult, sealedResult);
  assert.equal(terminal.sealedGrant, null);
  assert.equal(terminal.grantExpiresAt, null);
  assert.deepEqual(await first.get(key), terminal);
  assert(!(await first.pending()).some(r => r.binding.requestId === key.requestId));
  await assert.rejects(first.update(receipt, { state: 'completed' }), { code: 'CONFLICT' });
}

test('settling survives a restart with the original grant until the receipt is finalized', async t => {
  const { db, store } = await setup(t);
  await recoverSettlement(store, createPilotRunStore(db));
});

test('a sealed answer is restricted to settling and terminal runs', async t => {
  const { store } = await setup(t);
  const { run } = await store.claim(binding, hash);
  const sealedResult = randomBytes(40).toString('base64url');
  for (const state of ['dispatching', 'unknown', 'running', 'cancelling'] as const) {
    await assert.rejects(store.update(run, { state, sealedResult }), { code: 'INVALID_ARGUMENT' });
  }
  await assert.rejects(store.update(run, { state: 'completed', sealedResult: 'private reply' }), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(store.update(run, {
    grantId: 'grant', grantExpiresAt: new Date(), sealedGrant: 'amr-grant-' + 'a'.repeat(43),
  }), { code: 'INVALID_ARGUMENT' });
  const done = await store.update(run, { state: 'completed', sealedResult });
  assert.equal(done.sealedResult, sealedResult);
  assert.deepEqual((await store.get(binding)), done);
  assert.deepEqual(await store.pending(), []);
});

test('independent PostgreSQL connections contend for the same dispatch and version',
  { skip: !process.env.TEST_DATABASE_URL }, async () => {
    const url = new URL(process.env.TEST_DATABASE_URL!);
    const schema = 'pilot_test_' + randomUUID().replaceAll('-', '');
    const client = new Client({ connectionString: url.href });
    await client.connect();
    try {
      await client.query('CREATE SCHEMA ' + schema);
      await client.query('SET search_path TO ' + schema);
      await client.query(await readFile(migration, 'utf8'));
      url.searchParams.set('options', '-c search_path=' + schema);
      const pools = [new Pool({ connectionString: url.href }), new Pool({ connectionString: url.href })] as const;
      try {
        const first = createPilotRunStore(createPgDatabase(pools[0]));
        const second = createPilotRunStore(createPgDatabase(pools[1]));
        await race(first, second);
        await recoverSettlement(first, second);
      } finally {
        await Promise.all(pools.map(pool => pool.end()));
      }
    } finally {
      try { await client.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
      finally { await client.end(); }
    }
  });
