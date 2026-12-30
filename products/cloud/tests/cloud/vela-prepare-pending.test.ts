import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  preflightVelaReferences,
  prepareVelaRequest,
  type VelaPrepareClient,
} from '../../src/services/vela-prepare.ts';

const request = {
  model: 'video-model',
  prompt: 'Continue the scene',
  images: [{ asset_id: 'ready' }, { asset_id: 'frame' }],
  videos: [{ asset_id: 'clip' }],
  audios: [{ asset_id: 'sound' }],
};
const pending = ['clip', 'sound', 'frame'];
const mediaPrepareInput: NonNullable<VelaPrepareClient['mediaPrepareInput']> = (operation, body, ids) => {
  assert.deepEqual(ids, pending);
  return { operation, request: body, pending_assets: [
    { asset_id: 'clip', kind: 'video' }, { asset_id: 'sound', kind: 'audio' }, { asset_id: 'frame', kind: 'image' },
  ] };
};
const options = { headers: { 'x-job-id': 'job-1' } };
const prepared = { operation: 'videos.tasks', request, rule_version: 'v1', provisional: true } as const;
const invalid = { code: 'provider_error', status: 502 };

test('reference preflight sends only pending IDs with their media kinds and returns no submission payload', async () => {
  const signal = new AbortController().signal;
  const calls: unknown[] = [];
  const result = await preflightVelaReferences({
    mediaPrepareInput,
    async preflight(input, context) {
      calls.push(input);
      assert.equal(context?.signal, signal);
      assert.deepEqual(context.headers, options.headers);
      assert.notEqual(input.request.images, request.images);
      return { ok: true, prepared };
    },
  }, '/videos/tasks', request, { ...options, signal }, pending);
  assert.equal(result, undefined);
  assert.deepEqual(calls, [{
    operation: 'videos.tasks',
    request,
    pending_assets: [
      { asset_id: 'clip', kind: 'video' },
      { asset_id: 'sound', kind: 'audio' },
      { asset_id: 'frame', kind: 'image' },
    ],
  }]);
});

test('pending references require SDK preflight and never fall back to prepare', async () => {
  let calls = 0;
  await assert.rejects(preflightVelaReferences({
    mediaPrepareInput,
    async prepare() { calls++; return prepared; },
  }, '/videos/tasks', request, options, pending), invalid);
  assert.equal(calls, 0);
});

test('missing or blank pending IDs fail before SDK preflight', async () => {
  let calls = 0;
  for (const ids of [[], ['clip', '   ']]) {
    await assert.rejects(preflightVelaReferences({
      mediaPrepareInput,
      async preflight() { calls++; return { ok: true, prepared }; },
    }, '/videos/tasks', request, options, ids), invalid);
  }
  assert.equal(calls, 0);
});

test('reference preflight preserves SDK entitlement blocks', async () => {
  await assert.rejects(preflightVelaReferences({
    mediaPrepareInput,
    async preflight() {
      return { ok: false, code: 'media_tier_not_included', action: 'upgrade', alternatives: [] };
    },
  }, '/videos/tasks', request, options, pending), { status: 403, upstreamCode: 'media_tier_not_included' });
});

for (const [name, response] of Object.entries({
  'null response': null,
  'unknown outcome': { ok: 'yes', prepared },
  'missing payload': { ok: true },
  'final payload': { ok: true, prepared: { ...prepared, provisional: false } },
  'non-boolean flag': { ok: true, prepared: { ...prepared, provisional: 1 } },
  'wrong operation': { ok: true, prepared: { ...prepared, operation: 'images.edits' } },
  'blank rule version': { ok: true, prepared: { ...prepared, rule_version: ' ' } },
  'changed reference': { ok: true, prepared: { ...prepared, request: { ...request, videos: [{ asset_id: 'other' }] } } },
})) {
  test(`reference preflight rejects a malformed or unexpected SDK result (${name})`, async () => {
    const client = { mediaPrepareInput, preflight: async () => response } as VelaPrepareClient;
    await assert.rejects(preflightVelaReferences(client, '/videos/tasks', request, options, pending), invalid);
  });
}

for (const timing of ['before', 'during success', 'during failure']) {
  test(`reference preflight honors cancellation ${timing} without mapping it to a provider error`, async () => {
    const controller = new AbortController();
    const reason = new Error('cancelled');
    if (timing === 'before') controller.abort(reason);
    let calls = 0;
    await assert.rejects(preflightVelaReferences({
      mediaPrepareInput,
      async preflight() {
        calls++;
        controller.abort(reason);
        if (timing === 'during failure') throw new Error('SDK failure');
        return { ok: true, prepared };
      },
    }, '/videos/tasks', request, { ...options, signal: controller.signal }, pending), error => error === reason);
    assert.equal(calls, timing === 'before' ? 0 : 1);
  });
}

for (const result of [
  prepared,
  { ...prepared, provisional: false, pending_assets: [{ asset_id: 'frame', kind: 'image' }] } as const,
]) {
  test(`final preparation rejects ${result.provisional ? 'provisional output' : 'unresolved pending assets'}`, async () => {
    for (const client of [
      { preflight: async () => ({ ok: true as const, prepared: result }) },
      { prepare: async () => result },
    ]) {
      await assert.rejects(prepareVelaRequest(client, '/videos/tasks', request, options), invalid);
    }
  });
}
