import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  dramaVideoResolution, incompatibleDramaClip, retryDramaSplits, supportsDramaFrame,
} from '../../shared/drama-ad-video.ts';
import type { Model } from '../../shared/gateway.ts';
import { resolveGenerationParameters, validateGenerationOptions } from '../../shared/generation-options.ts';
import type { WorkflowAppRunRecord } from '../../shared/workflow-apps.ts';
import { buildAmrVideoSubmitPayload } from '../../src/services/amr-video-adaptation.ts';

const magi: Model = {
  id: 'opendesign:magi-2', provider: 'opendesign', modelId: 'magi-2', label: 'Magi 2',
  modality: 'video', mode: 'text-to-video', source: 'live', maxInputImages: 2,
  nativeOptions: {
    durations: [4, 5], ratios: { default: '16:9', values: ['16:9', '9:16', 'adaptive'] },
    image_roles: ['reference_image'], resolutions: { default: '720p', values: ['720p', '1080p'] },
  },
};
const flash: Model = { ...magi, id: 'opendesign:flash', modelId: 'doubao-seedance-2-5-flash-261115' };
const run: WorkflowAppRunRecord = {
  runId: 'demo', batchId: 'demo', appSlug: 'drama-ad', workspaceId: 'w', userId: 'u', title: 'Demo',
  mode: 'auto', status: 'failed', currentStep: 'shots', errorMessage: 'Interrupted', creditsCharged: 0,
  createdAtMs: 0, updatedAtMs: 0, createdAt: '', updatedAt: '',
  input: { title: 'Demo', productReference: { assetId: 'product', versionId: 'v1' } },
  state: {
    steps: [], outputs: {}, traces: [],
    plan: { title: 'Demo', sourceTimeline: true, characters: [], beats: [], visualStyle: 'film', srt: '' },
    shots: [{ index: 1, slot: 'shot_01', label: 'A', version: 1, durationSec: 9, status: 'failed', dialogue: '', visualPrompt: '' }],
  },
};

describe('Drama ad reference video formats', () => {
  it('checks the actual reference geometry on both initial submission and retry', () => {
    const shots = run.state.shots!;
    const split = [{ index: 1, firstSec: 4 }];
    assert.equal(incompatibleDramaClip(flash, shots), 0);
    assert.equal(retryDramaSplits(run, flash), undefined);
    assert.equal(incompatibleDramaClip(magi, shots), 9);
    assert.deepEqual(retryDramaSplits(run, magi), split);
    assert.throws(() => resolveGenerationParameters(flash, { ratio: '9:16' }, [{ role: 'reference' }]), /input image ratio/);
  });

  it('honors the published first-frame policy and reference roles without hardcoding a model blacklist', () => {
    assert.equal(supportsDramaFrame({ ...magi, modelId: 'doubao-seedance-2-6-261215' }), true);
    for (const policy of [true, false]) {
      const adapted = { ...flash, nativeOptions: { ...flash.nativeOptions, first_frame_requires_adaptive_ratio: policy } };
      assert.equal(supportsDramaFrame(adapted), true);
    }
    assert.equal(supportsDramaFrame({ ...magi, maxInputImages: 1 }), true);
    assert.equal(supportsDramaFrame({ ...magi, maxInputImages: 0 }), false);
    assert.equal(supportsDramaFrame({ ...magi, nativeOptions: { image_roles: ['first_frame'] } }), false);
    assert.equal(supportsDramaFrame({ ...magi, nativeOptions: { ratios: ['adaptive', '16:9'] } }), false);
    assert.equal(supportsDramaFrame({ ...magi, nativeOptions: { ratios: ['16:9'] } }, '16:9'), true);
  });

  it('requests 1080p only when the published resolution supports that canvas', () => {
    assert.equal(dramaVideoResolution(undefined), undefined);
    assert.equal(dramaVideoResolution({ ...magi, nativeOptions: {} }), undefined);
    assert.equal(dramaVideoResolution({ ...magi, nativeOptions: { resolutions: ['720p', '1080p-SR'] } }), undefined);
    assert.equal(dramaVideoResolution({ ...magi, nativeOptions: { resolutions: ['1080P'] } }), '1080P');
    const restricted: Model = {
      ...magi, nativeOptions: {}, generationOptions: { delivery: 'provider', fields: [
        { key: 'resolution', label: 'Resolution', kind: 'choice',
          choices: [{ label: '1080p', value: '1080p', requires: { ratio: '16:9' } }] },
      ] },
    };
    assert.equal(dramaVideoResolution(restricted), undefined);
    assert.equal(dramaVideoResolution(restricted, '16:9'), '1080p');
  });

  it('keeps portrait geometry, timing and separate image references in the AMR wire payload', async () => {
    for (const count of [1, 2]) {
      const inputs = ['cast', 'product'].slice(0, count).map(remoteAssetId => ({ remoteAssetId, role: 'reference' as const }));
      const parameters = { ratio: '9:16', resolution: dramaVideoResolution(magi), duration: 5 };
      const resolved = resolveGenerationParameters(magi, parameters, inputs);
      validateGenerationOptions(magi, resolved, true);
      const payload = await buildAmrVideoSubmitPayload({
        input: { jobId: 'job', modality: 'video', mode: 'text-to-video', modelId: magi.modelId, prompt: 'Demo', parameters, inputs },
        resolved, modelForValidation: magi, hydrateVideoModel: async () => undefined,
      });
      assert.equal(payload.ratio, '9:16');
      assert.equal(payload.resolution, '1080p');
      assert.equal(payload.duration, 5);
      assert.deepEqual(payload.images, inputs.map(input => ({ role: 'reference', asset_id: input.remoteAssetId })));
    }
  });
});
