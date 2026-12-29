import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GATEWAY_ERROR_MESSAGES, GatewayError } from '../../src/services/model-gateway.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';

describe('OpenDesignModelGateway Cloud OpenTV video alignment', () => {
  it('omits adaptive/auto ratio on first_frame video requests and reconciles mixed frame + reference inputs', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr.example.test',
      linkUrl: 'https://link.example.test',
      fetcher: async (url, init) => {
        if (String(url).includes('/media/models')) {
          return Response.json({
            models: [
              {
                model: 'magi-2',
                kind: 'video',
                enabled: true,
                capabilities: {
                  max_input_images: 10,
                  durations: { default: 5, values: [5, 4] },
                  resolutions: { default: '1080p', values: ['1080p'] },
                  ratios: { default: '16:9', values: ['16:9', '9:16', 'adaptive'] },
                },
              },
            ],
          });
        }
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return Response.json({ task_id: 'video-task-1' });
      },
    });

    const ctx = { workspaceId: 'ws-1' };
    await gateway.submitTask(ctx, {
      jobId: 'job-1',
      modality: 'video',
      mode: 'text-to-video',
      modelId: 'magi-2',
      prompt: 'Cinematic shot',
      parameters: { ratio: 'adaptive', resolution: '1080p', duration: 5 },
      inputs: [{ remoteAssetId: 'med_frame_1', role: 'first_frame' }],
    });

    assert.equal(bodies.length, 1);
    assert.equal(bodies[0].ratio, undefined);
    assert.deepEqual(bodies[0].images, [{ asset_id: 'med_frame_1', role: 'first_frame' }]);

    // Mixed first_frame + reference on a multi-ref model (max_input_images=10) promotes to references cleanly.
    await gateway.submitTask(ctx, {
      jobId: 'job-2',
      modality: 'video',
      mode: 'text-to-video',
      modelId: 'magi-2',
      prompt: 'Multi-ref shot',
      parameters: {},
      inputs: [
        { remoteAssetId: 'med_frame_1', role: 'first_frame' },
        { remoteAssetId: 'med_ref_2', role: 'reference' },
      ],
    });
    assert.equal(bodies.length, 2);
    assert.deepEqual(bodies[1].images, [
      { asset_id: 'med_frame_1', role: 'reference' },
      { asset_id: 'med_ref_2', role: 'reference' },
    ]);
  });

  it('self-heals structured pre-billing HTTP 400 duration rejections once with a rotated Idempotency-Key', async () => {
    const calls: Array<{ body: Record<string, unknown>; idempotencyKey: string | null }> = [];
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr.example.test',
      linkUrl: 'https://link.example.test',
      fetcher: async (url, init) => {
        if (String(url).includes('/media/models')) {
          return Response.json({
            models: [
              {
                model: 'magi-2',
                kind: 'video',
                enabled: true,
                capabilities: {
                  max_input_images: 10,
                  durations: { default: 5, values: [5, 4, 8] },
                  resolutions: { default: '1080p', values: ['720p', '1080p'] },
                  ratios: { default: '16:9', values: ['16:9', '9:16', 'adaptive'] },
                },
              },
            ],
          });
        }
        const headers = new Headers(init?.headers);
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        calls.push({ body, idempotencyKey: headers.get('Idempotency-Key') });
        if (calls.length === 1) {
          return Response.json(
            { error: 'invalid_request', issues: [{ path: ['duration'], message: 'duration exceeds limit' }] },
            { status: 400 },
          );
        }
        return Response.json({ task_id: 'video-task-healed' });
      },
    });

    const result = await gateway.submitTask(
      { workspaceId: 'ws-1', idempotencyKey: 'idem-magi-1' },
      {
        jobId: 'job-heal',
        modality: 'video',
        mode: 'text-to-video',
        modelId: 'magi-2',
        prompt: 'Heal duration cap',
        parameters: { duration: 8, resolution: '1080p' },
        inputs: [{ remoteAssetId: 'med_frame_1', role: 'first_frame' }],
      },
    );

    assert.equal(result.remoteTaskId, 'video-task-healed');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].idempotencyKey, 'idem-magi-1');
    assert.equal(calls[0].body.duration, 8);
    assert.equal(calls[1].idempotencyKey, 'idem-magi-1:video-adapt');
    assert.equal(calls[1].body.duration, undefined);
    assert.equal(calls[1].body.resolution, '1080p');
  });

  it('self-heals generic sanitized vela-link 400 rejections by falling back to minimal payload', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr.example.test',
      linkUrl: 'https://link.example.test',
      fetcher: async (url, init) => {
        if (String(url).includes('/media/models')) {
          return Response.json({
            models: [
              {
                model: 'magi-2',
                kind: 'video',
                enabled: true,
                capabilities: {
                  max_input_images: 10,
                  durations: { default: 5, values: [5, 4, 8] },
                  resolutions: { default: '1080p', values: ['1080p'] },
                  ratios: { default: '16:9', values: ['16:9', '9:16', 'adaptive'] },
                },
              },
            ],
          });
        }
        calls.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        if (calls.length === 1) {
          return Response.json(
            { error: { code: 'invalid_request', message: '[code=invalid_request] The request is invalid.' } },
            { status: 400 },
          );
        }
        return Response.json({ task_id: 'video-task-minimal' });
      },
    });

    const result = await gateway.submitTask(
      { workspaceId: 'ws-1', idempotencyKey: 'idem-magi-2' },
      {
        jobId: 'job-minimal',
        modality: 'video',
        mode: 'text-to-video',
        modelId: 'magi-2',
        prompt: 'Fallback to minimal payload',
        parameters: { duration: 8, resolution: '1080p', ratio: '9:16' },
        inputs: [{ remoteAssetId: 'med_frame_1', role: 'first_frame' }],
      },
    );

    assert.equal(result.remoteTaskId, 'video-task-minimal');
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1], {
      model: 'magi-2',
      prompt: 'Fallback to minimal payload',
      images: [{ asset_id: 'med_frame_1', role: 'first_frame' }],
    });
  });

  it('never leaks raw upstream 400 error message in public GatewayError.message when retry also fails', async () => {
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr.example.test',
      linkUrl: 'https://link.example.test',
      fetcher: async (url) => {
        if (String(url).includes('/media/models')) {
          return Response.json({ models: [] });
        }
        return Response.json(
          { error: { code: 'invalid_request', message: 'private detail for internal-tenant-xyz' } },
          { status: 400 },
        );
      },
    });

    await assert.rejects(
      gateway.submitTask(
        { workspaceId: 'ws-1' },
        {
          jobId: 'job-fail',
          modality: 'video',
          mode: 'text-to-video',
          modelId: 'magi-2',
          prompt: 'Bad request',
          parameters: {},
          inputs: [],
        },
      ),
      (err: unknown) => {
        assert.ok(err instanceof GatewayError);
        assert.equal(err.code, 'invalid_request');
        assert.equal(err.message, GATEWAY_ERROR_MESSAGES.invalid_request);
        return true;
      },
    );
  });
});
