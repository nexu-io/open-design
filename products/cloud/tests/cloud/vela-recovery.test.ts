import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { GatewaySubmitInput } from '../../src/services/model-gateway.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import type { VelaPrepareClient } from '../../src/services/vela-prepare.ts';

const jobId = '12345678-1234-1234-1234-123456789012';
const key = { idempotencyKey: 'attempt-3', fingerprint: 'a'.repeat(64) };
const ctx = { mediaSdkEnabled: true, workspaceId: 'workspace', idempotencyKey: key.idempotencyKey };
const image: GatewaySubmitInput = {
  jobId, modelId: 'picture', modality: 'image', mode: 'text-to-image',
  prompt: 'Sunrise', parameters: {}, inputs: [], requireSignupGrant: true,
};
const video: GatewaySubmitInput = {
  ...image, modelId: 'clip', modality: 'video', mode: 'text-to-video', requireSignupGrant: false,
};
const receipt = { taskId: 'accepted-task', status: 'queued' };

function gatewayFor(client: VelaPrepareClient) {
  return new OpenDesignModelGateway({
    apiUrl: 'https://amr-api.open-design.ai', linkUrl: 'https://link.example.test',
    clientSource: 'opengame', velaClient: () => client,
    fetcher: async () => assert.fail('Unexpected fallback to direct HTTP'),
  });
}

const prepare: VelaPrepareClient['prepare'] = async input => ({ ...input, rule_version: 'v1' });

for (const [operation, input, error] of [
  ['generations', image, { code: 'network_error' }],
  ['edits', { ...image, inputs: [{ remoteAssetId: 'asset' }] }, { code: 'timeout' }],
  ['video', video, { code: 'request_in_progress', status: 409 }],
  ['video', video, { code: 'output_recovery_pending', status: 409 }],
] as const) {
  it(`recovers ${operation} after ${error.code} using the exact SDK key, grant and attribution`, async () => {
    const calls: unknown[] = [];
    const gateway = gatewayFor({
      prepare,
      async submitPrepared(_prepared, controls) {
        calls.push('submit');
        controls.onSubmissionKey?.(key);
        throw Object.assign(new Error('lost receipt'), error);
      },
      images: { async recover(sent, options) { calls.push(['images', sent, options]); return receipt; } },
      videos: { async recover(sent, options) { calls.push(['videos', sent, options]); return receipt; } },
    });
    const signal = new AbortController().signal;
    assert.deepEqual(await gateway.submitTask({ ...ctx, signal }, input), { remoteTaskId: receipt.taskId });
    assert.deepEqual(calls, ['submit', [
      operation === 'video' ? 'videos' : 'images',
      operation === 'video' ? key : { ...key, operation },
      { signal, headers: {
        'X-Source-Product': 'opengame', 'X-OpenMotion-Job-Id': jobId,
        ...(input.requireSignupGrant ? { 'x-vela-require-signup-grant': 'true' } : {}),
      } },
    ]]);
  });
}

for (const outcome of ['404', 'pending', 'invalid id', 'unavailable', 'wrong key', 'cancelled', 'busy', 'rejected']) {
  it(`keeps the original submission outcome without a second POST on ${outcome}`, async () => {
    const calls: string[] = [];
    const controller = new AbortController();
    const gateway = gatewayFor({
      prepare,
      async submitPrepared(_prepared, controls) {
        calls.push('submit');
        controls.onSubmissionKey?.(outcome === 'wrong key' ? { ...key, idempotencyKey: 'other' } : key);
        if (outcome === 'cancelled') controller.abort();
        if (outcome === 'busy') throw Object.assign(new Error(), { status: 503, code: 'server_busy' });
        if (outcome === 'rejected') throw Object.assign(new Error(), { status: 400, code: 'invalid_request' });
        throw new Error('lost response');
      },
      videos: { async recover() {
        calls.push('recover');
        if (outcome === '404') throw Object.assign(new Error(), { status: 404 });
        if (outcome === 'pending') return { ...receipt, status: 'pending' };
        if (outcome === 'invalid id') return { ...receipt, taskId: '../bad' };
        throw new Error('lookup failed');
      } },
    });
    const refused = outcome === 'busy' || outcome === 'rejected';
    await assert.rejects(gateway.submitTask({ ...ctx, signal: controller.signal }, video), {
      code: refused ? (outcome === 'busy' ? 'server_busy' : 'invalid_request') : 'request_state_unknown',
      outcomeUnknown: !refused,
    });
    assert.deepEqual(calls, refused || outcome === 'wrong key' || outcome === 'cancelled' ? ['submit'] : ['submit', 'recover']);
  });
}
