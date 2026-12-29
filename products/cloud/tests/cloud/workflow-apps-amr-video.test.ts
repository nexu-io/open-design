import assert from 'node:assert/strict';
import test from 'node:test';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import { parseMediaGenerationInput } from '../../src/workers/media-claim-lifecycle.ts';

const job = {
  jobId: 'template-clip',
  modality: 'video',
  mode: 'text-to-video',
  modelId: 'doubao-seedance-2-6-261215',
  prompt: 'A live action scene',
  parameters: { duration: 9, ratio: '9:16', resolution: '1080p', generate_audio: true },
  inputs: [{ remoteAssetId: 'cast-sheet', role: 'reference' }],
} as const;

test('the media worker keeps exact video submission policy separate from model parameters', () => {
  const parsed = parseMediaGenerationInput({ ...job, preserveVideoParameters: true });
  assert.equal(parsed.preserveVideoParameters, true);
  assert.deepEqual(parsed.parameters, job.parameters);
  assert.equal(parseMediaGenerationInput(job).preserveVideoParameters, undefined);
  assert.equal(parseMediaGenerationInput({ ...job, preserveVideoParameters: 'true' }).preserveVideoParameters, undefined);
  assert.equal(parseMediaGenerationInput({ ...job, modality: 'image', preserveVideoParameters: true }).preserveVideoParameters, undefined);
});

test('a template video rejection never retries with the sheet as a frame or fewer parameters', async () => {
  for (const field of ['images', 'ratio', 'duration', 'resolution', 'generate_audio', undefined]) {
    const calls: string[] = [];
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr.example.test',
      linkUrl: 'https://link.example.test',
      fetcher: async (_, init) => {
        calls.push(new Headers(init?.headers).get('Idempotency-Key') ?? '');
        const body = JSON.parse(String(init?.body));
        assert.equal(body.preserveVideoParameters, undefined);
        assert.deepEqual(body.images, [{ asset_id: 'cast-sheet', role: 'reference' }]);
        for (const [key, value] of Object.entries(job.parameters)) assert.equal(body[key], value);
        return Response.json({
          error: 'invalid_request',
          ...(field ? { issues: [{ path: [field], message: 'Unsupported' }] } : {}),
        }, { status: 400 });
      },
    });
    const idempotencyKey = 'clip-' + (field ?? 'unknown');
    await assert.rejects(
      gateway.submitTask({ workspaceId: 'ws', idempotencyKey }, { ...job, preserveVideoParameters: true }),
      { code: 'invalid_request', status: 400 },
    );
    assert.deepEqual(calls, [idempotencyKey]);
  }
});

test('ordinary video rejections keep the requested reference and never start a second paid submission', async () => {
  const calls: string[] = [];
  const gateway = new OpenDesignModelGateway({
    apiUrl: 'https://amr.example.test',
    linkUrl: 'https://link.example.test',
    fetcher: async (_, init) => {
      calls.push(new Headers(init?.headers).get('Idempotency-Key') ?? '');
      const body = JSON.parse(String(init?.body));
      assert.deepEqual(body.images, [{ asset_id: 'cast-sheet', role: 'reference' }]);
      for (const [key, value] of Object.entries(job.parameters)) assert.equal(body[key], value);
      return Response.json({
        error: 'invalid_request', issues: [{ path: ['images'], message: 'Unsupported' }],
      }, { status: 400 });
    },
  });
  await assert.rejects(
    gateway.submitTask({ workspaceId: 'ws', idempotencyKey: 'ordinary' }, job),
    { code: 'invalid_request', status: 400, invalidParams: ['images'], retryable: false },
  );
  assert.deepEqual(calls, ['ordinary']);
});
