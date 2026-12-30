import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { GatewayBillingSummary } from '../../src/services/model-gateway.ts';
import { InMemoryMediaQueueCoordinationStore, processMediaGenerateJob, type PlatformModelGateway } from '../../src/workers/media-generate.ts';
import { RedisMediaQueueCoordinationStore } from '../../src/workers/media-queue-coordination.ts';
import { InMemoryStorage } from './worker-media-fixtures.ts';
import { createStatefulJobDb, makeJobRow, SILENT_LOGGER, WID } from './media-queue-test-helpers.ts';

const funded: GatewayBillingSummary = { plan: 'plus', mediaEntitlement: 'included', hasWalletBalance: true };
const scope = { workspaceId: WID, actorId: 'member-1', modality: 'video', modelId: 'happywan-lite' } as const;

function setup(
  summary: GatewayBillingSummary | Error = funded,
  duringRefresh?: (store: InMemoryMediaQueueCoordinationStore) => Promise<void>,
) {
  const coordination = new InMemoryMediaQueueCoordinationStore();
  const row = makeJobRow();
  Object.assign(row.inputPayload, {
    billingRoute: 'platform', appUserId: scope.actorId, externalWorkspaceId: 'amr-workspace-1',
    modality: scope.modality, modelId: scope.modelId, __velaRoute: 'sdk',
  });
  const calls: unknown[] = [];
  const gateway: PlatformModelGateway = {
    providerId: 'opendesign',
    async listMediaModels() { return []; },
    async getBillingSummary(ctx, options) {
      calls.push(['billing', ctx.workspaceId, ctx.externalWorkspaceId, ctx.appUserId, options?.refresh]);
      await duringRefresh?.(coordination);
      if (summary instanceof Error) throw summary;
      return summary;
    },
    async uploadReference() { throw new Error('no references'); },
    async submitTask(ctx) {
      calls.push(['submit', ctx.workspaceId, ctx.externalWorkspaceId, ctx.appUserId]);
      return { remoteTaskId: 'paid-receipt' };
    },
    async pollTask() { return { remoteTaskId: 'paid-receipt', status: 'running' }; },
    async downloadOutput() { throw new Error('still polling'); },
  };
  const run = () => processMediaGenerateJob({
    db: createStatefulJobDb({ row }), gateway, coordination, workerId: 'topup-worker',
    storage: new InMemoryStorage(), logger: SILENT_LOGGER, delayJob: async () => {},
    eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
  }, 'generate_media', { jobId: row.id, workspaceId: WID });
  const block = () => coordination.setBalanceBlock({
    ...scope, errorCode: 'insufficient_balance', errorMessage: 'Wallet depleted', ttlMs: 45_000,
  });
  return { coordination, row, calls, run, block };
}

const refresh = ['billing', WID, 'amr-workspace-1', scope.actorId, true];
const submit = ['submit', WID, 'amr-workspace-1', scope.actorId];

it('submits a paid job inside the 45s wallet block after refreshing the same workspace', async () => {
  const { block, run, row, calls } = setup();
  await block();
  assert.equal((await run()).state, 'polling');
  assert.equal(row.remoteId, 'paid-receipt');
  assert.deepEqual(calls, [refresh, submit]);
});

for (const route of ['legacy', 'sdk']) {
  for (const code of ['billing_past_due', 'quota_exceeded']) {
    it(`honors ${code} recorded during the ${route} wallet refresh before submitting`, async () => {
      const { block, row, run, calls } = setup(funded, async store => {
        await store.setBalanceBlock({
          workspaceId: WID, actorId: scope.actorId, errorCode: code, errorMessage: 'New account restriction', ttlMs: 45_000,
        });
      });
      row.inputPayload.__velaRoute = route;
      await block();
      await assert.rejects(run(), { code, status: 402, message: 'New account restriction' });
      assert.deepEqual(calls, [refresh]);
    });
  }

  it(`allows a funded Free workspace to retry on the ${route} route`, async () => {
    const { block, row, run, calls } = setup({ ...funded, plan: 'free', mediaEntitlement: 'not-included' });
    row.inputPayload.__velaRoute = route;
    await block();
    assert.equal((await run()).state, 'polling');
    assert.deepEqual(calls, [refresh, submit]);
  });
}

it('does not refresh billing on the healthy submission path', async () => {
  const { run, calls } = setup();
  assert.equal((await run()).state, 'polling');
  assert.deepEqual(calls, [submit]);
});

it('still honors the concurrency cooldown after wallet recovery', async () => {
  const { block, coordination, run, calls } = setup();
  await block();
  await coordination.setConcurrencyCooldown(WID, scope.modality, 12_000);
  const result = await run();
  assert.equal(result.state, 'requeued');
  assert.equal(result.queueReason, 'concurrency_limit');
  assert.deepEqual(calls, [refresh]);
});

const blocked: Record<string, GatewayBillingSummary | Error> = {
  'Free grant without wallet funds': { plan: 'free', mediaEntitlement: 'not-included', hasBalance: true, hasWalletBalance: false },
  'Free wallet with unknown eligibility': { ...funded, plan: 'free', mediaEntitlement: 'unknown' },
  'unavailable Free wallet': { ...funded, plan: 'free', mediaEntitlement: 'not-included', unavailable: true },
  'zero wallet with other credits': { ...funded, hasBalance: true, hasWalletBalance: false },
  'unconfirmed wallet': { plan: 'plus', mediaEntitlement: 'included', hasBalance: true },
  'unknown entitlement': { ...funded, mediaEntitlement: 'unknown' },
  'excluded entitlement': { ...funded, mediaEntitlement: 'not-included' },
  'unavailable summary': { ...funded, unavailable: true },
  'failed refresh': new Error('billing offline'),
};
for (const [reason, summary] of Object.entries(blocked)) {
  it(`retains the original wallet refusal for ${reason}`, async () => {
    const { block, run, calls } = setup(summary);
    await block();
    await assert.rejects(run(), { code: 'insufficient_balance', status: 402, message: 'Wallet depleted' });
    assert.deepEqual(calls, [refresh]);
  });
}

it('never requests an unscoped balance when the external workspace is missing', async () => {
  const { block, row, run, calls } = setup();
  delete row.inputPayload.externalWorkspaceId;
  await block();
  await assert.rejects(run(), { code: 'insufficient_balance', status: 402 });
  assert.deepEqual(calls, []);
});

it('does not refresh a model restriction unrelated to the wallet', async () => {
  const { coordination, run, calls } = setup();
  await coordination.setBalanceBlock({ ...scope, errorCode: 'quota_exceeded', errorMessage: 'Quota reached', ttlMs: 45_000 });
  await assert.rejects(run(), { code: 'quota_exceeded', status: 402 });
  assert.deepEqual(calls, []);
});

it('keeps an account-wide restriction even when its code looks like a wallet error', async () => {
  const { coordination, run, calls } = setup();
  await coordination.setBalanceBlock({
    workspaceId: WID, actorId: scope.actorId, errorCode: 'insufficient_balance', errorMessage: 'Past due', ttlMs: 45_000,
  });
  await assert.rejects(run(), { code: 'insufficient_balance', status: 402 });
  assert.deepEqual(calls, []);
});

it('derives the Redis block scope from its key and prioritizes account restrictions', async () => {
  const entries = new Map<string, string>();
  const coordination = new RedisMediaQueueCoordinationStore({
    async set(key, value) { entries.set(key, value); },
    async get(key) { return entries.get(key) ?? null; },
    async del(key) { entries.delete(key); },
  });
  const refusal = { errorCode: 'insufficient_balance', errorMessage: 'Blocked', ttlMs: 45_000 };
  await coordination.setBalanceBlock({ ...scope, ...refusal });
  assert.equal((await coordination.getBalanceBlock(scope))?.accountWide, false);
  await coordination.setBalanceBlock({ workspaceId: WID, actorId: scope.actorId, ...refusal });
  assert.equal((await coordination.getBalanceBlock(scope))?.accountWide, true);
});
