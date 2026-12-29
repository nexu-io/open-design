import test from 'node:test';
import assert from 'node:assert/strict';
import type { Model } from '../shared/gateway.ts';
import { generationOptions, resolveGenerationParameters, usesInputImageRatio, validateGenerationOptions } from '../shared/generation-options.ts';
import { modelCapabilities } from '../shared/model-capabilities.ts';
import { buildOpenDesignPreviewModels } from '../shared/opendesign-preview-catalog.ts';
import { videoModelLabel } from '../shared/video-features.ts';

test('Seedance 2.6 previews expose the public video schema and respect live audio restrictions', () => {
  const modelId = 'doubao-seedance-2-6-261215';
  const model = buildOpenDesignPreviewModels().find(entry => entry.id === `opendesign:${modelId}`)!;
  assert.equal(model.label, 'Seedance 2.6');
  assert.equal(videoModelLabel({ modelId, label: modelId }), model.label);
  assert.equal(model.mode, 'text-to-video');
  assert.deepEqual(model.recommendedCapabilities, ['text_to_video', 'image_to_video', 'long_duration', 'high_quality']);
  assert.equal(model.nativeOptions?.max_input_videos, 10);
  assert.equal(model.nativeOptions?.max_input_audios, 10);
  assert.equal(model.nativeOptions?.max_total_inputs, 50);
  assert.deepEqual(model.nativeOptions?.image_roles, ['first_frame', 'last_frame', 'reference', 'reference_image']);
  assert.deepEqual(model.nativeOptions?.omni_reference_task_type, ['auto', 'reference', 'edit', 'extend']);
  assert.equal(model.limits?.by_modality?.image?.max_file_bytes, 30 * 1024 ** 2);
  assert.equal(model.limits?.by_modality?.video?.max_file_bytes, 200 * 1024 ** 2);
  assert.equal(model.limits?.by_modality?.audio?.max_file_bytes, 15 * 1024 ** 2);
  assert.deepEqual(modelCapabilities(model).video, { textToVideo: true, firstFrame: true, lastFrame: true, maxReferences: 30 });
  assert.deepEqual(model.nativeOptions?.ratios, ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive']);
  assert.deepEqual(model.nativeOptions?.resolutions, ['720p', '1080p', '4K']);
  assert.deepEqual(model.nativeOptions?.durations, { default: 5, values: Array.from({ length: 27 }, (_, i) => i + 4) });
  assert.equal(model.generationOptions?.fields.find(field => field.key === 'generate_audio')?.default, true);
  const live = generationOptions({ ...model, nativeOptions: { ...model.nativeOptions, audio: { const: true } } });
  assert.equal(live?.fields.some(field => field.key === 'generate_audio'), false);
});

test('Seedance 2.6 validates duration, resolution and frame-specific ratios', () => {
  const model = buildOpenDesignPreviewModels().find(entry => entry.modelId === 'doubao-seedance-2-6-261215')!;
  for (const duration of [4, 5, 30]) validateGenerationOptions(model, { duration, resolution: '4K', generate_audio: false });
  for (const duration of [-1, 3, 4.5, 31]) assert.throws(() => validateGenerationOptions(model, { duration }), /Duration/);
  assert.throws(() => validateGenerationOptions(model, { resolution: '480p' }), /Resolution/);
  assert.throws(() => resolveGenerationParameters(model, { ratio: '9:16' }, true), /adaptive/);
  assert.throws(() => resolveGenerationParameters(model, { ratio: '9:16' }, [{}]), /adaptive/);
  for (const role of ['first_frame', 'last_frame']) {
    assert.throws(() => resolveGenerationParameters(model, { ratio: '9:16' }, [{ role }]), /adaptive/);
    const images = [{ asset_id: 'ma_frame', role }];
    assert.throws(() => resolveGenerationParameters(model, { images, ratio: '9:16' }), /adaptive/);
    assert.equal(resolveGenerationParameters(model, { images, ratio: 'adaptive' }).ratio, 'adaptive');
  }
  for (const role of ['reference', 'reference_image']) {
    const images = [{ asset_id: 'ma_ref', role }];
    assert.equal(resolveGenerationParameters(model, { images, ratio: '9:16' }, true).ratio, '9:16');
    assert.equal(resolveGenerationParameters(model, { ratio: '9:16' }, [{ role }]).ratio, '9:16');
  }
});

for (const provider of ['opendesign', 'account']) for (const modelId of ['wan-2.7', 'doubao-seedance-2-5-260628', 'doubao-seedance-2-6-261215']) {
  test(`${provider}:${modelId} first-frame parameters follow the image without inheriting a fixed ratio`, () => {
    const model: Model = { id: `${provider}:${modelId}`, provider, modelId, label: modelId, modality: 'video', mode: 'text-to-video', source: 'live',
      defaults: { ratio: '16:9', duration: 5 }, nativeOptions: { ratios: { default: '16:9' } } };
    const explicit = { ratio: '9:16', duration: 4 };
    const firstFrame = [{ role: 'first_frame' }];
    assert.throws(() => resolveGenerationParameters(model, explicit, firstFrame), /First-frame video.*Remove parameters.ratio.*adaptive/);
    for (const ratio of ['16:9', '', null, 1]) assert.throws(() => resolveGenerationParameters(model, { ratio }, firstFrame), /First-frame video/);
    assert.deepEqual(resolveGenerationParameters(model, {}, firstFrame), { duration: 5 });
    assert.deepEqual(resolveGenerationParameters(model, { ratio: 'adaptive' }, firstFrame), { duration: 5, ratio: 'adaptive' });
    assert.deepEqual(resolveGenerationParameters({ ...model, defaults: { ratio: 'adaptive' } }, {}, firstFrame), { ratio: 'adaptive' });
    assert.deepEqual(resolveGenerationParameters({ ...model, defaults: undefined }, {}, firstFrame), {});
    // Text-only generation keeps both saved and explicit fixed ratios, without mutating their source.
    assert.deepEqual(resolveGenerationParameters(model, {}), { ratio: '16:9', duration: 5 });
    assert.deepEqual(resolveGenerationParameters(model, explicit), explicit);
    assert.deepEqual(model.defaults, { ratio: '16:9', duration: 5 });
    assert.deepEqual(explicit, { ratio: '9:16', duration: 4 });
    const images = [{ asset_id: 'ma_frame', role: 'first_frame' }];
    assert.equal(usesInputImageRatio(model, false, { images }), true);
    assert.throws(() => resolveGenerationParameters(model, { images, ratio: '16:9' }), /First-frame video/);
    assert.deepEqual(resolveGenerationParameters(model, { images }), { duration: 5, images });
    assert.deepEqual(resolveGenerationParameters({ ...model, defaults: { ...model.defaults, images } }, {}), { duration: 5, images });
  });
}

test('first-frame ratio policy leaves other providers, models and image editing unchanged', () => {
  const base: Model = { id: 'opendesign:wan-2.7', provider: 'opendesign', modelId: 'wan-2.7', label: 'Wan', modality: 'video', mode: 'text-to-video', source: 'live', defaults: { ratio: '16:9' } };
  for (const model of [{ ...base, provider: 'fal' }, { ...base, provider: 'atlascloud' }, { ...base, modelId: 'future-video' }, { ...base, modality: 'image' as const }]) {
    assert.equal(usesInputImageRatio(model, true), false);
    assert.deepEqual(resolveGenerationParameters(model, { ratio: '4:3' }, true), { ratio: '4:3' });
  }
});

test('OPEND-8393: non-allowlisted models declaring first_frame_requires_adaptive_ratio suppress fixed ratio on first_frame only', () => {
  const flagged: Model = {
    id: 'opendesign:doubao-seedance-2-6-flash-261215',
    provider: 'opendesign',
    modelId: 'doubao-seedance-2-6-flash-261215',
    label: 'Seedance 2.6 Flash',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    defaults: { ratio: '16:9', duration: 5 },
    nativeOptions: {
      first_frame_requires_adaptive_ratio: true,
      ratios: ['16:9', '9:16', 'adaptive'],
      resolutions: ['720p', '1080p'],
      durations: [5, 10],
    },
  };
  assert.equal(usesInputImageRatio(flagged, [{ role: 'first_frame' }]), true);
  assert.equal(usesInputImageRatio(flagged, [{}]), true);
  assert.equal(usesInputImageRatio(flagged, true), true);
  assert.equal(usesInputImageRatio(flagged, false, { images: [{ asset_id: 'ma_1', role: 'first_frame' }] }), true);
  assert.equal(usesInputImageRatio(flagged, [{ role: 'reference' }]), false);
  assert.equal(usesInputImageRatio(flagged, false), false);
  assert.throws(() => resolveGenerationParameters(flagged, { ratio: '16:9' }, [{ role: 'first_frame' }]), /First-frame video/);
  assert.deepEqual(resolveGenerationParameters(flagged, {}, [{ role: 'first_frame' }]), { duration: 5 });
  assert.deepEqual(resolveGenerationParameters(flagged, { ratio: '9:16' }, [{ role: 'reference' }]), { ratio: '9:16', duration: 5 });
});
