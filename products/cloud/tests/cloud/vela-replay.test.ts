import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { GatewaySubmitInput } from '../../src/services/model-gateway.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';

const jobId = '12345678-1234-1234-1234-123456789012';
const ctx = { workspaceId: 'ws', idempotencyKey: jobId };
const samples: Array<[GatewaySubmitInput, string]> = [
  [
    {
      jobId, modality: 'image', mode: 'text-to-image', modelId: 'image', prompt: 'test',
      parameters: { n: 1, seed: 0, watermark: false }, inputs: [],
      model: {
        id: 'opendesign:image', modelId: 'image', label: 'Image', source: 'live',
        provider: 'opendesign', modality: 'image', mode: 'text-to-image',
      },
    },
    '{"n":1,"seed":0,"watermark":false,"model":"image","prompt":"test"}',
  ],
  [
    {
      jobId, modality: 'video', mode: 'text-to-video', modelId: 'video', prompt: 'test',
      parameters: { duration: 8, resolution: '1080p', seed: 0, watermark: false },
      inputs: [{ remoteAssetId: 'ref', role: 'first_frame' }],
    },
    '{"duration":8,"resolution":"1080p","seed":0,"watermark":false,"model":"video","prompt":"test","images":[{"asset_id":"ref","role":"first_frame"}]}',
  ],
];

for (const [input, legacyBody] of samples) {
  for (const sdkFirst of [true, false]) {
    it(`replays exact legacy ${input.modality} bytes across fresh gateway instances starting with SDK ${sdkFirst}`, async () => {
      const bodies: string[] = [];
      function submit(body: string, key: string | null) {
        assert.equal(key, jobId);
        bodies.push(body);
        if (body !== bodies[0]) return { error: 'idempotency_key_reused' };
        return { task_id: 'original-task' };
      }
      const gateway = (enabled: boolean) => new OpenDesignModelGateway({
        apiUrl: 'https://api.example.test',
        linkUrl: 'https://link.example.test',
        fetcher: async (_url, init) => {
          const result = submit(String(init?.body), new Headers(init?.headers).get('Idempotency-Key'));
          return Response.json(result, { status: result.error ? 409 : 200 });
        },
        velaClient: enabled ? () => ({
          async prepare({ operation, request }) {
            // Simulate response schema parsing that emits known keys first.
            const reordered: Record<string, unknown> = { model: request.model, ...request };
            if (Array.isArray(request.images)) {
              reordered.images = request.images.map(({ role, asset_id }) => ({ role, asset_id }));
            }
            return { operation, request: reordered, rule_version: 'test' };
          },
          async submitPrepared(prepared, controls) {
            const result = submit(JSON.stringify(prepared.request), controls.idempotencyKey);
            if (!result.task_id) throw Object.assign(new Error('conflict'), { code: result.error, status: 409 });
            return { taskId: result.task_id };
          },
        }) : undefined,
      });
      for (const enabled of [sdkFirst, !sdkFirst, !sdkFirst, sdkFirst]) {
        assert.deepEqual(await gateway(enabled).submitTask({ ...ctx, mediaSdkEnabled: enabled }, structuredClone(input)), { remoteTaskId: 'original-task' });
      }
      assert.deepEqual(bodies, Array(4).fill(legacyBody));
      const changed = { ...input, parameters: { ...input.parameters, seed: 1 } };
      for (const enabled of [true, false]) {
        await assert.rejects(gateway(enabled).submitTask({ ...ctx, mediaSdkEnabled: enabled }, changed), { code: 'idempotency_key_reused', status: 409 });
      }
      assert.deepEqual(bodies.slice(4), Array(2).fill(legacyBody.replace('"seed":0', '"seed":1')));
    });
  }
}
