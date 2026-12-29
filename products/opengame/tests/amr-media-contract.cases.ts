import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AMR_SPATIAL_FALLBACKS,
  AMR_VERIFIED_SPEECH_VOICES,
  applyAmrSpatialRowPatch,
  getAmrImageReferenceCap,
  getAmrSpatialFallbackLabel,
  getAmrSpatialMeshFaceParam,
  getAmrSpatialOperationRequirement,
  getAmrSpatialParameters,
  getAmrVerifiedSpeechVoices,
  getAmrVideoAudioFallback,
} from '../shared/amr-media-contract.ts';
import {
  assertOpenDesignMediaRequestParameters,
  generationOptions,
  knownSpeechVoiceName,
  modelDefaults,
  resolveGenerationParameters,
  usesInputImageRatio,
  validateGenerationOptions,
  videoAudioAlwaysOn,
} from '../shared/generation-options.ts';
import { modelReferenceLimit } from '../shared/gateway.ts';
import { openDesignImageReferenceCap } from '../shared/opendesign-models.ts';
import { openDesignVideoModels } from '../shared/video-features.ts';
import {
  cloudSpatialCatalog,
  extractSpatialOperations,
  OPEN_DESIGN_MEDIA_MODELS_PATH,
  parseOpenDesignMediaCatalog,
  productionApi,
} from '../gateway/opendesign.ts';

test('consolidated AMR registry is deeply frozen and retires expand=schema', () => {
  assert.equal(OPEN_DESIGN_MEDIA_MODELS_PATH, '/api/v1/media/models?include_audio=true');
  assert.equal(knownSpeechVoiceName('21m00Tcm4TlvDq8ikWAM'), 'Rachel');

  // Deep immutability checks across exported registries
  assert.equal(Object.isFrozen(AMR_VERIFIED_SPEECH_VOICES), true);
  assert.equal(Object.isFrozen(AMR_VERIFIED_SPEECH_VOICES['byteplus-tts-2']), true);
  assert.equal(Object.isFrozen(AMR_VERIFIED_SPEECH_VOICES['byteplus-tts-2'][0]), true);
  assert.equal(Object.isFrozen(AMR_SPATIAL_FALLBACKS), true);
  assert.equal(Object.isFrozen(AMR_SPATIAL_FALLBACKS['tripo-3.0'].operations), true);
  assert.equal(Object.isFrozen(AMR_SPATIAL_FALLBACKS['hy-3d-3.6'].limits), true);
  assert.equal(Object.isFrozen(AMR_SPATIAL_FALLBACKS['hy-3d-3.6'].meshFaceParam), true);
  assert.equal(Object.isFrozen(AMR_SPATIAL_FALLBACKS['hy-3d-3.6'].parameters), true);
  assert.equal(Object.isFrozen(AMR_SPATIAL_FALLBACKS['hy-3d-3.6'].operationRequirements), true);

  // Returned voice & spatial parameter arrays are fresh copies
  const voicesCopy = getAmrVerifiedSpeechVoices('byteplus-tts-2')!;
  voicesCopy.push({ value: 'mutated', label: 'Mutated' });
  assert.equal(AMR_VERIFIED_SPEECH_VOICES['byteplus-tts-2'].length, 10);
  const initialHyParamsLen = AMR_SPATIAL_FALLBACKS['hy-3d-3.6'].parameters!.length;
  const hyParamsCopy = getAmrSpatialParameters('hy-3d-3.6')!;
  hyParamsCopy.push({ key: 'mutated' });
  assert.equal(AMR_SPATIAL_FALLBACKS['hy-3d-3.6'].parameters?.length, initialHyParamsLen);
  assert.equal(initialHyParamsLen, 7);

  // Delegated image reference caps, video fallbacks & spatial mesh/preflight contracts
  assert.equal(openDesignImageReferenceCap('gpt-image-2.6-sunburst'), getAmrImageReferenceCap('gpt-image-2.6-sunburst'));
  assert.equal(openDesignImageReferenceCap('seedream-5.5'), 10);
  assert.equal(openDesignImageReferenceCap('constructor'), undefined);
  assert.equal(getAmrVideoAudioFallback('wan-2.7'), 'always_on');
  assert.equal(getAmrVideoAudioFallback('magi-2'), 'always_on');
  assert.equal(getAmrVideoAudioFallback('doubao-seedance-2-5-260628'), 'toggle_on');
  assert.equal(usesInputImageRatio({ provider: 'opendesign', modality: 'video', modelId: 'wan-2.7' }, true), true);
  assert.equal(usesInputImageRatio({ provider: 'opendesign', modality: 'video', modelId: 'happywan' }, true), false);
  assert.equal(openDesignVideoModels.find(m => m.modelId === 'magi-2')?.durations.default, 5);
  assert.deepEqual(getAmrSpatialMeshFaceParam('hy-3d-3.6'), {
    key: 'face_count',
    min: 1000,
    max: 2_000_000,
    defaultValue: 2_000_000,
  });
  assert.deepEqual(getAmrSpatialOperationRequirement('hy-3d-3.6', 'format')?.requiredParams, ['format']);
  assert.equal(getAmrSpatialOperationRequirement('hy-3d-3.6', 'constructor'), undefined);
});

test('server-first ADR 0005 precedence + dirty-data shields (max_input_images, happywan -1, GPT 3K/4K aliases)', () => {
  for (const provider of ['opendesign', 'account'] as const) {
    const [zeroRef] = parseOpenDesignMediaCatalog([
      { model: 'gpt-image-2.6-sunburst', kind: 'image', capabilities: { edits: true, max_input_images: 0 } },
    ], provider);
    assert.equal(zeroRef.supportsImageReference, false, `${provider}: explicit max_input_images=0 disables image references`);
    assert.equal(zeroRef.maxInputImages, 0);
    assert.equal(modelReferenceLimit(zeroRef), 0);
    assert.throws(
      () => assertOpenDesignMediaRequestParameters(zeroRef, { images: ['ma_1'] }, 'edit'),
      /pinned references|does not accept reference images/i,
    );

    // Explicit server max_input_images always wins (e.g. live seedream-5.5 = 10, or a future upgrade to 12)
    const [seedream] = parseOpenDesignMediaCatalog([
      { model: 'seedream-5.5', kind: 'image', capabilities: { edits: true, max_input_images: 10 } },
    ], provider);
    assert.equal(seedream.maxInputImages, 10, `${provider}: explicit server max_input_images=10 on seedream-5.5 must be honored`);
    assert.equal(modelReferenceLimit(seedream), 10);

    const [seedreamRestricted] = parseOpenDesignMediaCatalog([
      { model: 'seedream-5.5', kind: 'image', capabilities: { edits: true, max_input_images: 1 } },
    ], provider);
    assert.equal(seedreamRestricted.maxInputImages, 1, `${provider}: explicit server max_input_images=1 must still restrict to 1`);
    assert.equal(modelReferenceLimit(seedreamRestricted), 1);
  }

  // Happywan with dirty `-1` leaked into capabilities.durations:
  // - UI choices strip `-1` and default cleanly to 5s (matching AMR video.ts:347)
  // - explicit `{ duration: -1 }` is rejected locally instead of letting AMR return HTTP 400
  // - first-frame ratio 16:9 is NOT blocked by adaptive-only override
  const [hw] = parseOpenDesignMediaCatalog([
    {
      model: 'happywan',
      kind: 'video',
      capabilities: {
        ratios: ['16:9', '9:16', 'adaptive'],
        resolutions: ['480p', '720p', '1080p'],
        durations: { values: [-1, 5, 10], default: -1 },
        max_input_images: 5,
      },
    },
  ], 'opendesign');
  const hwDurationField = generationOptions(hw)?.fields.find(f => f.key === 'duration');
  assert.deepEqual(hwDurationField?.choices?.map(c => c.value), [5, 10]);
  assert.equal(hwDurationField?.default, 5);
  assert.equal(usesInputImageRatio(hw, true), false);
  const hwResolved = resolveGenerationParameters(hw, { ratio: '16:9', resolution: '720p', duration: 5 }, true);
  assert.equal(hwResolved.ratio, '16:9');
  assert.doesNotThrow(() => validateGenerationOptions(hw, hwResolved, true));
  assert.throws(() => validateGenerationOptions(hw, { ratio: '16:9', resolution: '720p', duration: -1 }), /duration/i);
  assert.throws(() => assertOpenDesignMediaRequestParameters(hw, { duration: -1 }, 'Ocean'), /duration must be a positive integer/);

  // GPT Image 2 full server profiles keep 3K/4K legacy aliases & edits boundaries intact
  const [gpt2] = parseOpenDesignMediaCatalog([
    {
      model: 'gpt-image-2',
      kind: 'image',
      capabilities: {
        edits: true,
        max_input_images: 10,
        sizes: ['1K', '2K', '3K', '4K'],
        quality: { values: ['low', 'medium', 'high'], default: 'low' },
        profiles: {
          generations: {
            profiles: [
              { aspect_ratio: '1:1', resolution: '1K' },
              { aspect_ratio: '16:9', resolution: '2K' },
              { aspect_ratio: '4:3', resolution: '3K' },
              { aspect_ratio: '16:9', resolution: '4K' },
            ],
            default: { aspect_ratio: '16:9', resolution: '2K' },
            legacyAliases: {
              '1K': { aspect_ratio: '1:1', resolution: '1K' },
              '2K': { aspect_ratio: '16:9', resolution: '2K' },
              '3K': { aspect_ratio: '4:3', resolution: '3K' },
              '4K': { aspect_ratio: '16:9', resolution: '4K' },
            },
          },
          edits: {
            profiles: [{ aspect_ratio: '1:1', resolution: '1K' }],
            default: { aspect_ratio: '1:1', resolution: '1K' },
          },
        },
      },
    },
  ], 'opendesign');
  assert.equal(gpt2.maxInputImages, 10);
  assert.doesNotThrow(() => validateGenerationOptions(gpt2, { size: '3K' }));
  assert.doesNotThrow(() => validateGenerationOptions(gpt2, { size: '4K' }));
  assert.throws(
    () => validateGenerationOptions(gpt2, { aspect_ratio: '4:3', resolution: '3K' }, true),
    /aspect ratio|resolution|profile|supported/i,
  );
});

test('BytePlus verified voices + Magi-2 always-on audio fallback remain intact without expand=schema', () => {
  const parsed = parseOpenDesignMediaCatalog([
    {
      model: 'byteplus-tts-2',
      kind: 'audio_speech',
      capabilities: {},
      limits: { max_prompt_length: 1024 },
      input_schema: {
        type: 'object',
        properties: {
          voice: { type: 'string', enum: ['en_female_candice_emo_v2_mars_bigtts'] },
        },
      },
    },
    {
      model: 'magi-2',
      kind: 'video',
      capabilities: { durations: [4, 5], resolutions: ['1080p'] },
    },
  ], 'opendesign');

  const bp = parsed.find(m => m.modelId === 'byteplus-tts-2')!;
  assert.equal(modelDefaults(bp).voice, 'zh_female_vv_uranus_bigtts');
  assert.equal(bp.limits?.max_prompt_length, 1024);

  const magi = parsed.find(m => m.modelId === 'magi-2')!;
  assert.equal(videoAudioAlwaysOn(magi), true);
  assert.equal(generationOptions(magi)?.fields.some(f => f.key === 'generate_audio'), false);
});

test('spatial contract unlocks 3D/World operations, limits, and parameters from pure ADR 0005 rows without expand=schema', async () => {
  const seenUrls: string[] = [];
  const fetcher = (async (url: unknown) => {
    seenUrls.push(String(url));
    return Response.json({
      models: [
        { model: 'tripo-3.0', kind: '3d_generations', capabilities: {} },
        { model: 'hy-3d-3.6', kind: '3d_generations', capabilities: {} },
        { model: 'worldlabs-atlas', kind: 'world_generations', capabilities: {} },
      ],
    });
  }) as never;

  const { models3d, modelsWorld } = await cloudSpatialCatalog(productionApi, 'test-key', fetcher);
  assert.deepEqual(seenUrls, [`${productionApi}/api/v1/media/models?include_audio=true`]);

  const tripo = models3d.find(m => m.modelId === 'tripo-3.0')!;
  assert.ok(tripo.operations?.includes('text_to_model'));
  assert.ok(tripo.operations?.includes('rig_retarget'));
  assert.ok(tripo.operations?.includes('smartsegment'));
  assert.equal(tripo.operations?.includes('image_to_splat'), false, 'must not advertise unexecutable Tripo operation');
  assert.equal(tripo.operations?.includes('mesh_edit'), false, 'must not advertise unexecutable Tripo operation');

  const hy = models3d.find(m => m.modelId === 'hy-3d-3.6')!;
  assert.equal(hy.label, getAmrSpatialFallbackLabel('hy-3d-3.6'));
  assert.ok(hy.operations?.includes('retopology'));
  assert.ok(hy.operations?.includes('rig'));
  assert.ok(hy.operations?.includes('motion'));
  assert.equal(hy.limits?.max_prompt_length, 1024);
  assert.equal(hy.limits?.motion_max_prompt_length, 128);
  assert.equal(hy.parameters?.find(p => p.key === 'face_count')?.max, 2_000_000);
  assert.deepEqual(hy.parameters?.find(p => p.key === 'face_level')?.enum, ['low', 'medium', 'high']);
  assert.deepEqual(hy.parameters?.find(p => p.key === 'result_format')?.enum, ['GLB']);
  assert.deepEqual(hy.parameters?.find(p => p.key === 'format')?.enum, ['GLB']);
  assert.equal('inputSchema' in hy, false);
  assert.equal('endpoints' in hy, false);

  const world = modelsWorld.find(m => m.modelId === 'worldlabs-atlas')!;
  assert.deepEqual(world.operations, [
    'atlasTextToImage',
    'images2PosedRGBD',
    'atlasGenerate',
    'atlasChisel',
    'posedImages2Splats',
    'splats2Mesh',
  ]);

  // Higher server prompt limit (2048) MUST NOT be capped down to fallback 1024
  const generousHy = applyAmrSpatialRowPatch({
    model: 'hy-3d-3.6',
    kind: '3d_generations',
    capabilities: { operations: ['retopology'] },
    limits: { max_prompt_length: 2048, max_file_bytes: 52_428_800 },
  }) as any;
  assert.equal(generousHy.limits.max_prompt_length, 2048);
  assert.equal(generousHy.limits.motion_max_prompt_length, 128);
  assert.equal(generousHy.limits.max_file_bytes, 52_428_800);
  assert.equal(generousHy.operations, undefined);
  assert.deepEqual(extractSpatialOperations(generousHy), ['retopology']);

  // Explicit empty operations array from server is authoritative (no fallback injection)
  const emptyOps = applyAmrSpatialRowPatch({
    model: 'hy-3d-3.6',
    kind: '3d_generations',
    capabilities: { operations: [] },
  }) as any;
  assert.equal(emptyOps.operations, undefined);
  assert.deepEqual(emptyOps.capabilities.operations, []);
  assert.equal(extractSpatialOperations(emptyOps), undefined);

  // Retired input_schema is ignored by extractSpatialOperations and applyAmrSpatialRowPatch
  const schemaOnlyRow = {
    model: 'hy-3d-3.6',
    kind: '3d_generations',
    capabilities: {},
    input_schema: { type: 'object', properties: { operation: { type: 'string', const: 'retopology' } } },
  };
  assert.equal(extractSpatialOperations(schemaOnlyRow), undefined);
  const patchedSchemaOnly = applyAmrSpatialRowPatch(schemaOnlyRow) as any;
  assert.ok(patchedSchemaOnly.operations.includes('text_to_model'));
});
