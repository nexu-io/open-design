import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { classifyPreSubmitBusyError } from '../../src/workers/media-queue-policy.ts';
import { GATEWAY_ERROR_MESSAGES, GatewayError, type GatewaySubmitInput } from '../../src/services/model-gateway.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';

const options = { apiUrl: 'https://amr.example.test', linkUrl: 'https://link.example.test' };
const ctx = { workspaceId: 'ws-1', idempotencyKey: 'idem-1' };
const input: GatewaySubmitInput = {
  jobId: 'job-1',
  modality: 'video',
  mode: 'text-to-video',
  modelId: 'magi-2',
  prompt: 'Cinematic shot',
  parameters: { ratio: 'adaptive', duration: 8, resolution: '1080p', generate_audio: true },
  inputs: [{ remoteAssetId: 'med_frame_1', role: 'first_frame' }],
};
const expected = {
  ...input.parameters,
  model: input.modelId,
  prompt: input.prompt,
  images: [{ asset_id: 'med_frame_1', role: 'first_frame' }],
};

describe('OpenDesignModelGateway single video submission', () => {
  it('preserves mixed roles, repeated assets and order for upstream validation', async () => {
    const bodies: unknown[] = [];
    const gateway = new OpenDesignModelGateway({
      ...options,
      fetcher: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return Response.json({ task_id: 'video-task-1' });
      },
    });
    await gateway.submitTask(ctx, {
      ...input,
      inputs: [
        { remoteAssetId: 'med_ref_2', role: 'reference' },
        ...input.inputs,
        { remoteAssetId: 'med_frame_1', role: 'last_frame' },
      ],
    });
    assert.deepEqual(bodies, [{
      ...expected,
      images: [
        { asset_id: 'med_ref_2', role: 'reference' },
        ...expected.images,
        { asset_id: 'med_frame_1', role: 'last_frame' },
      ],
    }]);
  });

  it('never converts a rejected 9:16 reference into a second paid first-frame submission', async () => {
    const calls: unknown[] = [];
    const gateway = new OpenDesignModelGateway({
      ...options,
      fetcher: async (_url, init) => {
        calls.push(JSON.parse(String(init?.body)));
        return Response.json({ error: 'invalid_request', issues: [{ path: ['images'] }] }, { status: 400 });
      },
    });
    await assert.rejects(gateway.submitTask(ctx, {
      ...input, modelId: 'frame-only-video', parameters: { ratio: '9:16' },
      inputs: [{ remoteAssetId: 'med_turnaround_1', role: 'reference' }],
    }), { code: 'invalid_request', invalidParams: ['images'], retryable: false });
    assert.deepEqual(calls, [{
      model: 'frame-only-video', prompt: input.prompt, ratio: '9:16',
      images: [{ asset_id: 'med_turnaround_1', role: 'reference' }],
    }]);
  });

  for (const path of ['duration', ['duration'], undefined]) {
    it(`surfaces 400 with path ${JSON.stringify(path)} without changing the request or retrying`, async () => {
      const calls: unknown[] = [];
      const gateway = new OpenDesignModelGateway({
        ...options,
        fetcher: async (url, init) => {
          calls.push({ url, body: JSON.parse(String(init?.body)), key: new Headers(init?.headers).get('Idempotency-Key') });
          return Response.json({
            error: { code: 'invalid_request', message: 'private tenant details' },
            ...(path ? { issues: [{ path, message: 'private details' }] } : {}),
          }, { status: 400 });
        },
      });
      await assert.rejects(gateway.submitTask(ctx, input), (err: unknown) => {
        assert.ok(err instanceof GatewayError);
        assert.equal(err.code, 'invalid_request');
        assert.equal(err.message, GATEWAY_ERROR_MESSAGES.invalid_request);
        assert.deepEqual(err.invalidParams, path ? ['duration'] : undefined);
        assert.equal(err.retryable, false);
        return true;
      });
      assert.deepEqual(calls, [{ url: 'https://amr.example.test/api/v1/media/videos/tasks', body: expected, key: ctx.idempotencyKey }]);
    });
  }

  it('prepares the full request once with scoped identity and submits the confirmed defaults', async () => {
    const signal = new AbortController().signal;
    const calls: unknown[] = [];
    const gateway = new OpenDesignModelGateway({
      ...options,
      velaClient: (context) => ({
        async prepare({ operation, request }, opts) {
          calls.push([context.workspaceId, operation, request, opts?.signal === signal]);
          return { operation, request: { ...request, seed: 42 }, rule_version: 'v1' };
        },
      }),
      fetcher: async (_url, init) => {
        calls.push(JSON.parse(String(init?.body)));
        return Response.json({ task_id: 'task-1' });
      },
    });
    await gateway.submitTask({ ...ctx, mediaSdkEnabled: true, signal }, input);
    assert.deepEqual(calls, [[ctx.workspaceId, 'videos.tasks', expected, true], { ...expected, seed: 42 }]);
  });

  for (const failure of ['rejected', 'changed', 'missing version', 'wrong operation', 'changed role', 'provisional']) {
    it(`does not submit after prepare failure: ${failure}`, async () => {
      let submits = 0;
      const gateway = new OpenDesignModelGateway({
        ...options,
        velaClient: () => ({
          async prepare({ operation, request }) {
            if (failure === 'rejected') throw Object.assign(new Error('private detail'), { status: 400, issues: [{ path: 'duration' }] });
            if (failure === 'changed') delete request.duration;
            if (failure === 'changed role') request.images = [{ asset_id: 'med_frame_1', role: 'reference' }];
            return {
              operation: failure === 'wrong operation' ? 'images.edits' : operation,
              request,
              provisional: failure === 'provisional',
              rule_version: failure === 'missing version' ? '' : 'v1',
            };
          },
        }),
        fetcher: async () => {
          submits++;
          return Response.json({ task_id: 'unexpected' });
        },
      });
      await assert.rejects(gateway.submitTask({ ...ctx, mediaSdkEnabled: true }, input), (err: unknown) => {
        assert.ok(err instanceof GatewayError);
        assert.equal(err.status, failure === 'rejected' ? 400 : 502);
        assert.doesNotMatch(err.message, /private/);
        if (failure === 'rejected') assert.deepEqual(err.invalidParams, ['duration']);
        return true;
      });
      assert.equal(submits, 0);
    });
  }
});

it('prepares image generation, edit and speech with the same operation and body used by the paid endpoint', async () => {
  const prepared: unknown[] = [];
  const submitted: unknown[] = [];
  const gateway = new OpenDesignModelGateway({
    ...options,
    velaClient: () => ({
      async prepare(envelope) {
        prepared.push(envelope);
        return { ...envelope, rule_version: 'v1' };
      },
    }),
    fetcher: async (url, init) => {
      const operation = String(url).split('/media/')[1].replace('/', '.');
      submitted.push({ operation, request: JSON.parse(String(init?.body)) });
      return Response.json({ task_id: 'task-1' });
    },
  });
  const image: GatewaySubmitInput = {
    ...input, modality: 'image', mode: 'text-to-image', modelId: 'picture', inputs: [], parameters: { size: '1792x1024' },
  };
  await gateway.submitTask({ ...ctx, mediaSdkEnabled: true }, image);
  await gateway.submitTask({ ...ctx, mediaSdkEnabled: true, idempotencyKey: 'idem-2' }, {
    ...image, inputs: [{ remoteAssetId: 'ref' }], parameters: { aspect_ratio: '16:9' },
  });
  await gateway.submitTask({ ...ctx, mediaSdkEnabled: true, idempotencyKey: 'idem-3' }, {
    ...input, modality: 'audio', mode: 'text-to-speech', modelId: 'elevenlabs-v3', inputs: [], parameters: { voice: 'custom' },
  });
  assert.deepEqual(submitted, [
    { operation: 'images.generations', request: { model: 'picture', prompt: input.prompt, size: '1792x1024' } },
    { operation: 'images.edits', request: { model: 'picture', prompt: input.prompt, images: ['ref'], output: { aspect_ratio: '16:9' } } },
    { operation: 'audio.speech', request: { model: 'elevenlabs-v3', voice: 'custom', parameters: { text: input.prompt } } },
  ]);
  assert.deepEqual(prepared, submitted);
});

describe('SDK paid submission', () => {
  for (const outcome of ['accepted', 'rejected', 'timeout', 'invalid receipt', 'checkpoint_failed']) {
    it(`uses one paid SDK call and no HTTP fallback on ${outcome}`, async () => {
      const calls: unknown[] = [];
      const signal = new AbortController().signal;
      const gateway = new OpenDesignModelGateway({
        ...options,
        apiUrl: 'https://amr-api.open-design.ai',
        clientSource: 'opengame',
        velaClient: () => ({
          async prepare(envelope) {
            return { ...envelope, rule_version: 'v1' };
          },
          async submitPrepared(prepared, controls) {
            calls.push([prepared, controls.idempotencyKey, controls.headers, controls.signal === signal]);
            if (outcome === 'rejected') throw { status: 400, code: 'invalid_request', issues: [{ path: 'duration' }] };
            if (outcome === 'timeout') throw { code: 'timeout' };
            if (outcome === 'checkpoint_failed') throw { code: 'checkpoint_failed', taskId: 'task-1' };
            return { taskId: outcome === 'invalid receipt' ? '' : 'task-1' };
          },
        }),
        fetcher: async () => {
          calls.push('unexpected HTTP fallback');
          return Response.json({ task_id: 'unexpected' });
        },
      });
      const attempt = gateway.submitTask({ ...ctx, mediaSdkEnabled: true, signal }, input);
      if (outcome === 'accepted' || outcome === 'checkpoint_failed') {
        assert.deepEqual(await attempt, { remoteTaskId: 'task-1' });
      } else {
        await assert.rejects(attempt, (error: unknown) => {
          assert.ok(error instanceof GatewayError);
          assert.equal(error.outcomeUnknown, outcome !== 'rejected');
          assert.equal(error.retryable, false);
          if (outcome === 'rejected') assert.deepEqual(error.invalidParams, ['duration']);
          return true;
        });
      }
      assert.deepEqual(calls, [[
        { operation: 'videos.tasks', request: expected, rule_version: 'v1' },
        ctx.idempotencyKey,
        { 'X-Source-Product': 'opengame', 'X-OpenMotion-Job-Id': input.jobId },
        true,
      ]]);
    });
  }
});

for (const sdk of [false, true]) {
  for (const [status, code, unknown] of [
    [409, 'request_in_progress', true],
    [409, 'output_recovery_pending', true],
    [503, 'service_unavailable', true],
    [503, 'provider_concurrency_exceeded', false],
    [503, 'server_busy', false],
  ] as const) {
    it(`preserves submission state for ${code} with SDK ${sdk ? 'enabled' : 'disabled'}`, async () => {
      let submissions = 0;
      const gateway = new OpenDesignModelGateway({
        ...options,
        velaClient: sdk ? () => ({
          async prepare(envelope) { return { ...envelope, rule_version: 'v1' }; },
          async submitPrepared() {
            submissions++;
            throw Object.assign(new Error('upstream'), { status, code, retryAfterMs: 3000 });
          },
        }) : undefined,
        fetcher: async () => {
          submissions++;
          return Response.json({ error: code }, { status, headers: { 'Retry-After': '3' } });
        },
      });
      await assert.rejects(gateway.submitTask({ ...ctx, mediaSdkEnabled: sdk }, input), (error: unknown) => {
        assert.ok(error instanceof GatewayError);
        assert.equal(error.outcomeUnknown, unknown);
        assert.equal(error.status, status);
        assert.equal(error.upstreamCode, code);
        assert.equal(error.retryAfterMs, 3000);
        assert.equal(classifyPreSubmitBusyError(error).canRequeue, !unknown);
        if (unknown) assert.equal(error.retryable, false);
        return true;
      });
      assert.equal(submissions, 1);
    });
  }
}

for (const clientSource of ['opengame', 'openmotion'] as const) {
  it(`uses ${clientSource} consistently on official AMR without changing custom gateway idempotency`, async () => {
    const jobId = '12345678-1234-1234-1234-123456789012';
    for (const official of [true, false]) {
      const gateway = new OpenDesignModelGateway({
        ...options,
        apiUrl: official ? 'https://amr-api.open-design.ai' : options.apiUrl,
        clientSource,
        fetcher: async (_url, init) => {
          const headers = new Headers(init?.headers);
          assert.equal(headers.get('X-AMR-Client-Source'), clientSource);
          assert.equal(headers.get('X-Source-Product'), official ? clientSource : null);
          assert.equal(headers.get('X-OpenMotion-Job-Id'), official ? jobId : null);
          return Response.json({ task_id: 'task-1' });
        },
      });
      await gateway.submitTask(ctx, { ...input, jobId });
    }
  });
}

for (const requireSignupGrant of [true, false]) {
  it(`shares signup grant policy (${requireSignupGrant}) and attribution across preparation and submission, with a submit-only key`, async () => {
    const jobId = '12345678-1234-1234-1234-123456789012';
    const calls: unknown[] = [];
    const gateway = new OpenDesignModelGateway({
      ...options,
      apiUrl: 'https://amr-api.open-design.ai',
      clientSource: 'opengame',
      velaClient: () => ({
        async prepare(envelope, controls) {
          calls.push(controls);
          return { ...envelope, rule_version: 'v1' };
        },
        async submitPrepared(_prepared, { onSubmissionKey, ...controls }) {
          assert.equal(typeof onSubmissionKey, 'function');
          calls.push(controls);
          return { taskId: 'task-1' };
        },
      }),
    });
    await gateway.submitTask({ ...ctx, mediaSdkEnabled: true }, {
      jobId, requireSignupGrant, modality: 'image', mode: 'text-to-image', modelId: 'picture',
      prompt: 'Sunrise', inputs: [], parameters: {},
    });
    const headers = {
      'X-Source-Product': 'opengame',
      'X-OpenMotion-Job-Id': jobId,
      ...(requireSignupGrant ? { 'x-vela-require-signup-grant': 'true' } : {}),
    };
    assert.deepEqual(calls, [
      { headers, signal: undefined },
      { headers, signal: undefined, idempotencyKey: ctx.idempotencyKey },
    ]);
  });
}

it('keeps standalone resolution flat for AMR size matching and preserves explicit image profiles', async () => {
  const requests: unknown[] = [];
  const gateway = new OpenDesignModelGateway({
    ...options,
    velaClient: () => ({
      async prepare(envelope) {
        requests.push(envelope.request);
        return { ...envelope, rule_version: 'v1' };
      },
      async submitPrepared(prepared) {
        requests.push(prepared.request);
        return { taskId: 'image-1' };
      },
    }),
  });
  const profile = { aspect_ratio: '16:9', resolution: '1K' };
  const cases = [
    [{ resolution: '1K' }, { resolution: '1K' }],
    [profile, { output: profile }],
    [{ output: { resolution: '1K' } }, { output: { resolution: '1K' } }],
  ] as const;
  for (const [parameters, expectedParameters] of cases) {
    await gateway.submitTask({ ...ctx, mediaSdkEnabled: true }, {
      jobId: 'image-1', modality: 'image', mode: 'text-to-image', modelId: 'picture',
      prompt: 'Sunrise', inputs: [], parameters,
    });
    const request = { model: 'picture', prompt: 'Sunrise', ...expectedParameters };
    assert.deepEqual(requests.splice(0), [request, request]);
  }
});
