import assert from 'node:assert/strict';
import { it } from 'node:test';
import { UnrecoverableError } from 'bullmq';
import { jobs } from '../../src/db/schema/jobs.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { workspaceBlobKey } from '../../src/infra/storage.ts';
import { GatewayError } from '../../src/services/model-gateway.ts';
import { processMediaGenerateJob } from '../../src/workers/media-generate.ts';
import { logMediaWorkerFailure } from '../../src/workers/media-worker-logging.ts';
import { createFakeDb, InMemoryStorage, JID_A, WID_A } from './worker-media-fixtures.ts';

const refusal = { status: 402, upstreamCode: 'insufficient_balance' };

async function runFailure(error: Error, stage: 'submit' | 'poll' | 'retry-poll' | 'persistence' = 'submit') {
  const logs: Record<string, unknown>[] = [];
  const logger = createLogger({ sink: (_, line) => logs.push(JSON.parse(line)) });
  const failed: Record<string, unknown>[] = [];
  const storage = new InMemoryStorage();
  const sha256 = 'a'.repeat(64);
  const retry = stage === 'retry-poll';
  if (retry) await storage.putObject(workspaceBlobKey(WID_A, sha256), Buffer.from('image'), 'image/png');
  const db = createFakeDb({
    onUpdate(table, values) {
      const row = values as Record<string, unknown>;
      if (table === jobs && typeof row.claimToken === 'string') {
        return [{
          id: JID_A, workspaceId: WID_A, state: 'running', claimToken: row.claimToken,
          remoteId: stage === 'poll' ? 'existing' : null,
          inputPayload: {
            modality: 'video', mode: 'text-to-video', modelId: 'magi-2', parameters: {},
            prompt: 'private prompt', assetName: 'Test',
            ...(retry ? {
              references: [{ assetId: JID_A, versionId: WID_A, sha256, mimeType: 'image/png', role: 'reference' }],
              __cachedUploadedInputs: [{ remoteAssetId: 'expired', role: 'reference' }],
            } : {}),
          },
        }];
      }
      if (table === jobs && row.state === 'failed') {
        if (stage === 'persistence') throw new Error('database unavailable');
        failed.push(row);
      }
      return [{ id: JID_A }];
    },
  });
  let terminal = false;
  await assert.rejects(processMediaGenerateJob({
    db, logger, storage, workerId: 'test', pollIntervalMs: 1,
    eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
    gateway: {
      providerId: 'opendesign',
      async listMediaModels() { return []; },
      async uploadReference() {
        assert.ok(retry);
        return { remoteAssetId: 'fresh' };
      },
      async submitTask(_ctx, input) {
        if (!retry) throw error;
        if (input.inputs[0]?.remoteAssetId === 'expired') {
          throw new GatewayError('asset_not_found', 'Expired', { status: 404, upstreamCode: 'asset_not_found' });
        }
        assert.equal(input.inputs[0]?.remoteAssetId, 'fresh');
        return { remoteTaskId: 'resubmitted' };
      },
      async pollTask() { throw error; },
      async downloadOutput() { throw new Error('unexpected download'); },
    },
  }, 'generate_media', { jobId: JID_A, workspaceId: WID_A }), (thrown: unknown) => {
    terminal = thrown instanceof UnrecoverableError;
    assert.ok(thrown === error || (thrown instanceof UnrecoverableError && thrown.cause === error));
    logMediaWorkerFailure(logger, 'media-generate', { id: JID_A, name: 'generate_media' }, thrown);
    return true;
  });
  assert.equal(logs.length, 1);
  assert.equal(JSON.stringify(logs).includes('private prompt'), false);
  assert.equal(terminal, logs[0]!.level === 'warn');
  return { log: logs[0]!, failed };
}

it('warns once for an explicit balance refusal after persisting the failed job', async () => {
  const { log, failed } = await runFailure(new GatewayError('insufficient_balance', undefined, refusal));
  assert.equal(log.level, 'warn');
  assert.equal(log.upstreamErrorCode, 'insufficient_balance');
  assert.equal(log.bullJobId, JID_A);
  assert.equal(log.errorCode, 'insufficient_balance');
  assert.equal(log.jobId, JID_A);
  assert.equal(log.requestId, JID_A);
  assert.equal(failed.length, 1);
  assert.equal(failed[0]!.errorCode, 'insufficient_balance');
  assert.equal(failed[0]!.state, 'failed');
});

it('recognizes explicit gateway balance aliases without losing the upstream code', async () => {
  for (const upstreamCode of ['insufficient_credits', 'credits_exhausted', 'balance_low', 'payment_required', 'Insufficient_Balance']) {
    const { log } = await runFailure(new GatewayError('insufficient_balance', undefined, { ...refusal, upstreamCode }));
    assert.equal(log.level, 'warn', upstreamCode);
    assert.equal(log.upstreamErrorCode, upstreamCode.toLowerCase());
  }
});

it('stops explicit past-due billing refusals but keeps wallet availability failures at ERROR', async () => {
  const pastDue = new GatewayError('billing_past_due', undefined, { status: 402, upstreamCode: 'subscription_past_due' });
  assert.equal((await runFailure(pastDue)).log.level, 'warn');
  for (const status of [402, 503]) {
    const code = 'api_wallet_admission_unavailable';
    const wallet = new GatewayError(code, undefined, { status, upstreamCode: code });
    assert.equal((await runFailure(wallet)).log.level, 'error');
  }
});

it('keeps unclear, retryable, operational and post-submit failures visible to error alerts', async () => {
  for (const options of [
    { ...refusal, upstreamCode: 'http_402' },
    { ...refusal, retryable: true },
    { ...refusal, outcomeUnknown: true },
    { ...refusal, status: 503 },
  ]) {
    const { log, failed } = await runFailure(new GatewayError('insufficient_balance', undefined, options));
    assert.equal(log.level, 'error');
    assert.equal(failed[0]!.state, 'failed');
  }
  for (const stage of ['poll', 'persistence'] as const) {
    const { log, failed } = await runFailure(new GatewayError('insufficient_balance', undefined, refusal), stage);
    assert.equal(log.level, 'error');
    assert.equal(failed.length, stage === 'poll' ? 1 : 0);
  }
  assert.equal((await runFailure(new Error('connection reset'))).log.level, 'error');
});

it('keeps poll errors at ERROR after resubmitting an expired cached reference', async () => {
  const { log, failed } = await runFailure(new GatewayError('insufficient_balance', undefined, refusal), 'retry-poll');
  assert.equal(log.level, 'error');
  assert.equal(failed.length, 1);
});
