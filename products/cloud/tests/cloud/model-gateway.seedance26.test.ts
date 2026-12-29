import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';

describe('OpenDesignModelGateway Seedance 2.6 ratio contract', () => {
  it('sends the fixed Seedance 2.6 ratio alongside a reference role and blocks it for frames', async () => {
    const bodies: unknown[] = [];
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr.example.test',
      linkUrl: 'https://link.example.test',
      fetcher: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return Response.json({ task_id: 'video-task' });
      },
    });
    const ctx = { workspaceId: 'workspace' };
    const request = {
      jobId: 'video-job',
      modality: 'video',
      mode: 'text-to-video',
      modelId: 'doubao-seedance-2-6-261215',
      prompt: 'Move forward',
      parameters: { ratio: '9:16' },
    } as const;
    for (const role of ['first_frame', 'last_frame'] as const) {
      await assert.rejects(gateway.submitTask(ctx, { ...request, inputs: [{ remoteAssetId: 'pin', role }] }), /adaptive/);
    }
    await gateway.submitTask(ctx, { ...request, inputs: [{ remoteAssetId: 'pin', role: 'reference' }] });
    await gateway.submitTask(ctx, { ...request, inputs: [{ remoteAssetId: 'pin-a' }, { remoteAssetId: 'pin-b' }] });
    assert.deepEqual(bodies, [
      {
        model: request.modelId,
        prompt: request.prompt,
        ratio: '9:16',
        images: [{ asset_id: 'pin', role: 'reference' }],
      },
      {
        model: request.modelId,
        prompt: request.prompt,
        ratio: '9:16',
        images: [{ asset_id: 'pin-a', role: 'reference' }, { asset_id: 'pin-b', role: 'reference' }],
      },
    ]);
  });
});
