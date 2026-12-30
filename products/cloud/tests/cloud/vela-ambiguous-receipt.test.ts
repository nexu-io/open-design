import assert from 'node:assert/strict';
import { it } from 'node:test';
import { GatewayError, type GatewaySubmitInput } from '../../src/services/model-gateway.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import { classifyPreSubmitBusyError } from '../../src/workers/media-queue-policy.ts';

const input: GatewaySubmitInput = {
  jobId: 'receipt-test', modality: 'video', mode: 'text-to-video', modelId: 'clip',
  prompt: 'A mountain lake', parameters: {}, inputs: [],
};
const ctx = { workspaceId: 'workspace', idempotencyKey: 'receipt-key' };
const options = { apiUrl: 'https://api.example.test', linkUrl: 'https://link.example.test' };

function assertUnknown(error: unknown) {
  assert.ok(error instanceof GatewayError);
  assert.equal(error.outcomeUnknown, true);
  assert.equal(error.retryable, false);
  assert.equal(classifyPreSubmitBusyError(error).canRequeue, false);
  return true;
}

for (const [description, response] of [
  ['non-JSON 200', () => new Response('<html>proxy</html>')],
  ['truncated 202', () => new Response('{"task_id":', { status: 202 })],
  ['empty 204', () => new Response(null, { status: 204 })],
  ['missing task ID', () => Response.json({ status: 'queued' })],
  ['invalid task ID', () => Response.json({ task_id: '../invalid' })],
  ['unrecognized provider error', () => Response.json({ error: 'provider_error' })],
  ['429 in progress with retry hints', () => Response.json(
    { error: { code: 'request_in_progress', retryable: true } },
    { status: 429, headers: { 'Retry-After': '2' } },
  )],
  ['429 unknown receipt', () => Response.json({ error: 'request_state_unknown' }, { status: 429 })],
  ['connection reset', () => { throw new TypeError('connection reset'); }],
] as const) {
  it(`treats a paid HTTP submission with ${description} as unknown without retrying`, async () => {
    let posts = 0;
    const gateway = new OpenDesignModelGateway({
      ...options,
      fetcher: async () => { posts++; return response(); },
    });
    await assert.rejects(gateway.submitTask(ctx, input), assertUnknown);
    assert.equal(posts, 1);
  });
}

for (const invalidJson of [true, false]) {
  it(`keeps an ambiguous SDK ${invalidJson ? 'non-JSON 202' : 'invalid task ID'} unknown after an inconclusive lookup`, async () => {
    const calls: string[] = [];
    const gateway = new OpenDesignModelGateway({
      ...options,
      fetcher: async () => { calls.push('unexpected HTTP fallback'); return Response.json({}); },
      velaClient: () => ({
        async prepare(envelope) { return { ...envelope, rule_version: 'v1' }; },
        async submitPrepared(_prepared, controls) {
          calls.push('submit');
          controls.onSubmissionKey?.({ idempotencyKey: controls.idempotencyKey, fingerprint: 'a'.repeat(64) });
          if (invalidJson) throw Object.assign(new Error('not JSON'), { status: 202, code: 'invalid_json_response' });
          return { taskId: '../invalid' };
        },
        videos: { async recover() {
          calls.push('recover');
          return { status: 'pending', taskId: 'unconfirmed' };
        } },
      }),
    });
    await assert.rejects(gateway.submitTask({ ...ctx, mediaSdkEnabled: true }, input), assertUnknown);
    assert.deepEqual(calls, ['submit', 'recover']);
  });
}

for (const [status, code, canRequeue] of [[400, 'invalid_request', false], [503, 'server_busy', true]] as const) {
  it(`preserves a confirmed HTTP ${code} rejection`, async () => {
    const gateway = new OpenDesignModelGateway({
      ...options,
      fetcher: async () => Response.json({ error: code }, { status }),
    });
    await assert.rejects(gateway.submitTask(ctx, input), (error: unknown) => {
      assert.ok(error instanceof GatewayError);
      assert.equal(error.code, code);
      assert.equal(error.outcomeUnknown, false);
      assert.equal(classifyPreSubmitBusyError(error).canRequeue, canRequeue);
      return true;
    });
  });
}
