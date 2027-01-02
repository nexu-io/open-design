import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { processMediaGenerateJob } from '../../src/workers/media-generate.ts';
import { createStatefulJobDb, JID, makeJobRow, SILENT_LOGGER, WID, type MutableJobRow } from './media-queue-test-helpers.ts';

const STALE_MS = 90_000;
const unexpected = async (): Promise<never> => assert.fail('Cancellation recovery must not call the gateway');

/** A worker died holding the claim, then the user cancelled, which refreshed `updatedAt`. */
function cancelledAfterCrash(overrides: Partial<MutableJobRow> = {}) {
  const row = makeJobRow({
    state: 'cancelling',
    stage: 'cancelling',
    claimToken: '99999999-9999-4999-8999-999999999999',
    workerId: 'previous-worker',
    remoteId: 'accepted-task',
    updatedAt: new Date(Date.now() - 10_000),
    ...overrides,
  });
  const delays: number[] = [];
  const published: unknown[] = [];
  const released: unknown[] = [];
  const db = Object.assign(createStatefulJobDb({ row }), {
    async execute(statement: SQL) {
      const query = new PgDialect().sqlToQuery(statement);
      if (query.sql.includes('library_quota_reservations')) released.push(query.params);
      return [];
    },
  });
  const deliver = (name: 'generate_media' | 'retry_save_generation' = 'generate_media') =>
    processMediaGenerateJob({
      db,
      libraryQuotaHardBlockEnabled: true,
      storage: {} as never,
      eventBus: { publish: async (_channel, event) => { published.push((event as { state?: string }).state); return 1; }, subscribe: async () => async () => {} },
      logger: SILENT_LOGGER,
      workerId: 'replacement-worker',
      staleClaimTimeoutMs: STALE_MS,
      delayJob: async (ms) => { delays.push(ms); },
      gateway: {
        providerId: 'opendesign',
        listMediaModels: async () => [],
        uploadReference: unexpected,
        submitTask: unexpected,
        pollTask: unexpected,
        downloadOutput: unexpected,
      },
    }, name, { jobId: JID, workspaceId: WID });
  return { row, delays, deliver, published, released };
}

for (const name of ['generate_media', 'retry_save_generation'] as const) {
  it(`finishes a cancellation when ${name} is redelivered before the dead worker's claim expires`, async () => {
    const { row, delays, deliver, published, released } = cancelledAfterCrash({ savePending: name === 'retry_save_generation' });
    const before = { ...row };

    await deliver(name);
    assert.equal(delays.length, 1, 'the delivery must be kept until the claim expires');
    assert.ok(delays[0]! > STALE_MS - 15_000 && delays[0]! <= STALE_MS - 10_000);
    assert.deepEqual(row, before, 'an unexpired claim must stay untouched');

    row.updatedAt = new Date();
    await deliver(name);
    assert.equal(delays.length, 2, 'a claim its worker renewed while the delivery waited must be left alone');
    assert.equal(row.claimToken, before.claimToken);
    assert.deepEqual([published, released], [[], []]);

    row.updatedAt = new Date(Date.now() - STALE_MS - 1_000);
    assert.equal((await deliver(name)).state, 'cancelled');
    assert.equal(row.state, 'cancelled');
    assert.equal(row.claimToken, null);
    assert.equal(delays.length, 2);
    assert.deepEqual(published, ['cancelled'], 'a finished cancellation must not report a failure');
    assert.deepEqual(released, [['released', WID, `generation:${JID}`]]);
  });
}

it('does not resubmit or report a clean cancellation when the upstream request state is unknown', async () => {
  const { row, delays, deliver } = cancelledAfterCrash({ remoteId: null });
  await deliver();
  assert.equal(delays.length, 1);

  row.updatedAt = new Date(Date.now() - STALE_MS - 1_000);
  await assert.rejects(deliver(), { code: 'request_state_unknown' });
  assert.equal(row.state, 'failed');
  assert.equal(row.claimToken, null);
});

it('leaves the result alone when the original worker finishes the cancellation first', async () => {
  const { row, delays, deliver } = cancelledAfterCrash();
  await deliver();
  Object.assign(row, { state: 'cancelled', stage: 'cancelled', claimToken: null, workerId: null });
  const settled = { ...row };

  assert.equal((await deliver()).skipped, true);
  assert.equal(delays.length, 1);
  assert.deepEqual(row, settled);
});
