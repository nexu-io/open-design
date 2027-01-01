import assert from 'node:assert/strict';
import { it } from 'node:test';
import { GATEWAY_ERROR_MESSAGES, type GatewaySubmitInput } from '../../src/services/model-gateway.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';

const ctx = { workspaceId: 'ws', mediaSdkEnabled: false, idempotencyKey: 'idem' };
const frame = { remoteAssetId: 'a', role: 'first_frame' } as const;
const ref = { remoteAssetId: 'b', role: 'reference' } as const;
const job: GatewaySubmitInput = {
  jobId: 'job', modelId: 'magi-2', modality: 'video', mode: 'text-to-video',
  prompt: 'A boat', inputs: [frame], parameters: { duration: 8, resolution: '1080p', ratio: 'adaptive' },
};

function harness(...responses: Response[]) {
  const calls: { key: string | null; body: Record<string, unknown> }[] = [];
  const gateway = new OpenDesignModelGateway({
    apiUrl: 'https://amr.example.test', linkUrl: 'https://link.example.test',
    fetcher: async (url, init) => {
      if (String(url).includes('/media/models')) {
        return Response.json({ models: [{
          model: job.modelId, kind: 'video', enabled: true, capabilities: { max_input_images: 10 },
        }] });
      }
      calls.push({ key: new Headers(init?.headers).get('Idempotency-Key'), body: JSON.parse(String(init?.body)) });
      return responses.shift() ?? Response.json({ task_id: 'video-task' });
    },
  });
  return { calls, gateway };
}

it('reconciles legacy reference and frame roles using the catalog and preserves frame pairs', async () => {
  const { gateway, calls } = harness();
  await gateway.submitTask(ctx, { ...job, inputs: [frame, ref, frame] });
  assert.deepEqual(calls[0].body.images, [
    { asset_id: 'a', role: 'reference' }, { asset_id: 'b', role: 'reference' },
  ]);
  await gateway.submitTask({ ...ctx, idempotencyKey: 'frames' }, {
    ...job, inputs: [frame, ref, { remoteAssetId: 'c', role: 'last_frame' }],
  });
  assert.deepEqual(calls[1].body.images, [
    { asset_id: 'a', role: 'first_frame' }, { asset_id: 'c', role: 'last_frame' },
  ]);
  assert.equal(calls[1].body.ratio, undefined);
});

for (const rejection of [
  { error: { code: 'invalid_request', retryable: true } },
  { error: 'invalid_request', retryable: true },
]) {
  it('never adapts a retryable HTTP 400 video request: ' + JSON.stringify(rejection), async () => {
    const { gateway, calls } = harness(Response.json(rejection, { status: 400 }));
    const parameters = { duration: 8, resolution: '720p', generate_audio: true };
    await assert.rejects(gateway.submitTask(ctx, { ...job, parameters }), {
      status: 400, code: 'invalid_request', upstreamCode: 'invalid_request', retryable: true,
    });
    assert.deepEqual(calls.map(call => call.key), [ctx.idempotencyKey]);
    assert.partialDeepStrictEqual(calls[0].body, parameters);
  });
}

for (const path of [['duration'], 'duration', undefined]) {
  it('adapts legacy invalid_request once for ' + JSON.stringify(path), async () => {
    const { gateway, calls } = harness(Response.json({
      error: { code: 'invalid_request', message: 'private details' },
      ...(path ? { issues: [{ path }] } : {}),
    }, { status: 400 }));
    assert.deepEqual(await gateway.submitTask(ctx, job), { remoteTaskId: 'video-task' });
    assert.deepEqual(calls.map(call => call.key), ['idem', 'idem:video-adapt']);
    assert.equal(calls[0].body.duration, 8);
    assert.equal(calls[0].body.ratio, undefined);
    assert.deepEqual(calls[1].body, {
      model: job.modelId, prompt: job.prompt, images: [{ asset_id: 'a', role: 'first_frame' }],
      ...(path ? { resolution: '1080p' } : {}),
    });
  });
}

for (const [field, rejection] of [
  ['images', { issues: [{ path: 'images.1.asset_id' }] }],
  ['videos', { issues: [{ path: 'videos.0.asset_id' }] }],
  ['images', { issues: [{ path: ['request', 'images', 1, 'asset_id'] }], param: 'images' }],
  ['videos', { error: { code: 'invalid_request', param: 'parameters.videos.0.asset_id' } }],
  ['images', { issues: [{ path: 'duration' }, { path: 'images.1.role' }] }],
  ['videos', { issues: [], error: { code: 'invalid_request', issues: [{ path: 'videos[0].asset_id' }] } }],
  ['images', { issues: [...Array(16).fill({ path: 'duration' }), { path: 'images.1.asset_id' }] }],
] as const) {
  it('preserves the original video rejection for ' + JSON.stringify(rejection), async () => {
    const { gateway, calls } = harness(Response.json({ error: 'invalid_request', ...rejection }, { status: 400 }));
    const request = field === 'images'
      ? { ...job, inputs: [frame, ref] }
      : { ...job, inputs: [], parameters: { ...job.parameters, videos: [{ asset_id: 'v' }] } };
    await assert.rejects(gateway.submitTask(ctx, request), {
      code: 'invalid_request', status: 400, upstreamCode: 'invalid_request', retryable: false,
    });
    assert.deepEqual(calls.map(call => call.key), ['idem']);
    assert.deepEqual(calls[0].body[field], field === 'images'
      ? [{ asset_id: 'a', role: 'reference' }, { asset_id: 'b', role: 'reference' }]
      : [{ asset_id: 'v' }]);
  });
}

it('still adapts an explicit whole images rejection once', async () => {
  const { gateway, calls } = harness(Response.json({
    error: 'invalid_request', issues: [{ path: ['request', 'images'] }],
  }, { status: 400 }));
  await gateway.submitTask(ctx, { ...job, inputs: [frame, ref] });
  assert.deepEqual(calls.map(call => call.key), ['idem', 'idem:video-adapt']);
  assert.deepEqual(calls[1].body.images, [{ asset_id: 'a', role: 'first_frame' }]);
});

it('stops after the first adaptation and redacts upstream details', async () => {
  const reject = () => Response.json({ error: { code: 'invalid_request', message: 'private details' } }, { status: 400 });
  const { gateway, calls } = harness(reject(), reject());
  await assert.rejects(gateway.submitTask(ctx, job), { code: 'invalid_request', message: GATEWAY_ERROR_MESSAGES.invalid_request });
  assert.equal(calls.length, 2);
});

for (const [status, body] of [
  [400, { error: 'invalid_request', param: 'prompt' }],
  [400, { error: 'invalid_request', param: 'watermark' }],
  [400, { error: 'invalid_request', task_id: 'existing' }],
  [400, { error: 'bad_request' }], [400, {}], [402, { error: 'insufficient_funds' }],
  [409, { error: 'request_state_unknown' }], [503, { error: 'invalid_request' }],
] as const) {
  it('does not resubmit legacy video for ' + status + ' ' + JSON.stringify(body), async () => {
    const { gateway, calls } = harness(Response.json(body, { status }));
    await assert.rejects(gateway.submitTask(ctx, job));
    assert.equal(calls.length, 1);
  });
}

it('never changes locked parameters even when the job is on the legacy route', async () => {
  const { gateway, calls } = harness(Response.json({ error: 'invalid_request', param: 'duration' }, { status: 400 }));
  await assert.rejects(gateway.submitTask(ctx, { ...job, preserveVideoParameters: true }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.ratio, 'adaptive');
});
