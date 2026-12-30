import assert from 'node:assert/strict';
import { it } from 'node:test';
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
  const deliver = (name: 'generate_media' | 'retry_save_generation' = 'generate_media') =>
    processMediaGenerateJob({
      db: createStatefulJobDb({ row }),
      storage: {} as never,
      eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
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
  return { row, delays, deliver };
}

for (const name of ['generate_media', 'retry_save_generation'] as const) {
  it(`finishes a cancellation when ${name} is redelivered before the dead worker's claim expires`, async () => {
    const { row, delays, deliver } = cancelledAfterCrash({ savePending: name === 'retry_save_generation' });
    const before = { ...row };

    await deliver(name);
    assert.equal(delays.length, 1, 'the delivery must be kept until the claim expires');
    assert.ok(delays[0]! > STALE_MS - 15_000 && delays[0]! <= STALE_MS - 10_000);
    assert.deepEqual(row, before, 'an unexpired claim must stay untouched');

    row.updatedAt = new Date(Date.now() - STALE_MS - 1_000);
    assert.equal((await deliver(name)).state, 'cancelled');
    assert.equal(row.state, 'cancelled');
    assert.equal(row.claimToken, null);
    assert.equal(delays.length, 1);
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
