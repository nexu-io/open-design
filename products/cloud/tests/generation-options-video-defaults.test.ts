import test from 'node:test';
import assert from 'node:assert/strict';
import { generationOptions } from '../shared/generation-options.ts';
import type { Model } from '../shared/gateway.ts';

test('OPEND-8393: video capability envelopes without explicit default resolve the first valid default for happywan and Seedance 2.6', () => {
  const happywanEnvelope: Model = {
    id: 'opendesign:happywan',
    provider: 'opendesign',
    modelId: 'happywan',
    label: 'HappyWan',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    nativeOptions: {
      durations: { values: [5, -1, 2, 3, 4, 6, 7, 8, 9, 10], default: null },
      resolutions: { values: ['720p', '480p', '1080p'], default: null },
      ratios: { values: ['16:9', '9:16'], default: null },
    },
  };
  const happywanFields = generationOptions(happywanEnvelope)!.fields;
  assert.equal(happywanFields.find(f => f.key === 'duration')?.default, 5);
  assert.equal(happywanFields.find(f => f.key === 'resolution')?.default, '720p');
  assert.equal(happywanFields.find(f => f.key === 'ratio')?.default, '16:9');

  const seedanceEnvelope: Model = {
    id: 'opendesign:doubao-seedance-2-6-261215',
    provider: 'opendesign',
    modelId: 'doubao-seedance-2-6-261215',
    label: 'Seedance 2.6',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    nativeOptions: {
      durations: { values: [5, 4, 6, 7, 8, 9, 10], default: null },
      resolutions: { values: ['720p', '1080p', '4K'], default: null },
      ratios: { values: ['16:9', '9:16', 'adaptive'], default: null },
    },
  };
  const seedanceFields = generationOptions(seedanceEnvelope)!.fields;
  assert.equal(seedanceFields.find(f => f.key === 'duration')?.default, 5);
  assert.equal(seedanceFields.find(f => f.key === 'resolution')?.default, '720p');
  assert.equal(seedanceFields.find(f => f.key === 'ratio')?.default, '16:9');
});
