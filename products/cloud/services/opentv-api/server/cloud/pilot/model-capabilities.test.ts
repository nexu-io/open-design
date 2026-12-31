import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  adaptImageBodyFromAmrProfileError,
  adaptVideoBodyFromAmrError,
  extractCloudModelCapabilities,
  parseAmrUnsupportedProfileError,
  pickBestImageOutputProfile,
  reconcileCloudVideoMediaInputs,
  resolveCloudImageOutput,
  resolveCloudVideoAudioParam,
  resolveCloudVideoDuration,
  resolveCloudVideoResolution,
} from './model-capabilities.ts';
import { normalizeCloudCatalogRow, prepareMediaEstimateSpec, type CloudCatalogModelEntry } from './media.ts';
import { planSteps } from '../workers/gen/plan.ts';
import {
  extractCatalogSpeechVoices,
  findSpeechVoiceMetadata,
  getSpeechVoiceMetadata,
  getSpeechVoices,
  reconcileSpeechVoiceForCatalog,
  resolveSpeechVoice,
  speechVoiceLabel,
  speechVoiceState,
} from '../../../../../packages/opentv-shared/speech-voices.ts';

describe('Dynamic AMR model capability extraction & parameter adaptation', () => {
  it('extracts structured { values, default } capabilities and nested image outputProfiles from AMR rows', () => {
    const imgCaps = extractCloudModelCapabilities({
      model: 'future-image-v9',
      kind: 'image',
      capabilities: {
        edits: true,
        max_input_images: 4,
        profiles: {
          generations: {
            profiles: [
              { aspect_ratio: '1:1', resolution: '2K' },
              { aspect_ratio: '9:16', resolution: '2K' },
              { aspect_ratio: '16:9', resolution: '2K' },
            ],
            default: { aspect_ratio: '1:1', resolution: '2K' },
          },
          edits: {
            profiles: [
              { aspect_ratio: '1:1', resolution: '2K' },
              { aspect_ratio: '3:4', resolution: '2K' },
            ],
            default: { aspect_ratio: '1:1', resolution: '2K' },
          },
        },
      },
    });
    assert.deepEqual(imgCaps.resolutions, ['2K']);
    assert.equal(imgCaps.defaultResolution, '2K');
    assert.deepEqual(imgCaps.aspectRatios, ['1:1', '9:16', '16:9', '3:4']);
    assert.equal(imgCaps.edits, true);
    assert.equal(imgCaps.maxInputImages, 4);
    assert.equal(imgCaps.outputProfiles?.generations?.profiles.length, 3);
    assert.equal(imgCaps.outputProfiles?.edits?.profiles.length, 2);

    const vidCaps = extractCloudModelCapabilities({
      model: 'future-video-v9',
      kind: 'video',
      capabilities: {
        ratios: { values: ['16:9', '9:16'], default: '16:9' },
        resolutions: { values: ['480p', '1080p'], default: '480p' },
        durations: { values: [5, 10], default: 5 },
        audio: { values: ['on'], default: 'on' },
      },
    });
    assert.deepEqual(vidCaps.resolutions, ['480p', '1080p']);
    assert.equal(vidCaps.defaultResolution, '480p');
    assert.deepEqual(vidCaps.durations, [5, 10]);
    assert.equal(vidCaps.defaultDuration, 5);
    assert.deepEqual(vidCaps.aspectRatios, ['16:9', '9:16']);
    assert.deepEqual(vidCaps.audio, { values: ['on'], default: 'on' });
  });

  it('picks published image output profiles dynamically (2K-only models & nearest vertical aspect ratio)', () => {
    const twoKOnlyProfiles = [
      { aspect_ratio: '1:1', resolution: '2K' },
      { aspect_ratio: '9:16', resolution: '2K' },
      { aspect_ratio: '16:9', resolution: '2K' },
    ];
    // Requested 9:16 with default/missing resolution -> automatically selects published 2K
    assert.deepEqual(
      pickBestImageOutputProfile('9:16', '1K', twoKOnlyProfiles),
      { aspect_ratio: '9:16', resolution: '2K' },
    );

    const noNineSixteenProfiles = [
      { aspect_ratio: '1:1', resolution: '1K' },
      { aspect_ratio: '4:3', resolution: '1K' },
      { aspect_ratio: '3:4', resolution: '1K' },
      { aspect_ratio: '2:3', resolution: '1K' },
      { aspect_ratio: '3:2', resolution: '1K' },
    ];
    // Requested 9:16 (0.5625) -> snaps to closest vertical orientation 2:3 (0.6667), never landscape 3:2
    assert.deepEqual(
      pickBestImageOutputProfile('9:16', '1K', noNineSixteenProfiles),
      { aspect_ratio: '2:3', resolution: '1K' },
    );
    // Requested 16:9 (1.778) -> snaps to closest landscape orientation 3:2 (1.5)
    assert.deepEqual(
      pickBestImageOutputProfile('16:9', '1K', noNineSixteenProfiles),
      { aspect_ratio: '3:2', resolution: '1K' },
    );
  });

  it('parses AMR synchronous 400 unpublished output profile error and adapts request body pre-billing', () => {
    const errText =
      'unpublished output profile ({ aspect_ratio: "9:16", resolution: "1K" }) for model; supported { aspect_ratio, resolution } profiles: { aspect_ratio: "1:1", resolution: "2K" }, { aspect_ratio: "4:3", resolution: "2K" }, { aspect_ratio: "3:4", resolution: "2K" }, { aspect_ratio: "9:16", resolution: "2K" }';
    const parsed = parseAmrUnsupportedProfileError(errText);
    assert.equal(parsed.length, 4);

    const originalBody = JSON.stringify({
      model: 'dynamic-model-x',
      prompt: 'rain alley',
      output: { aspect_ratio: '9:16', resolution: '1K' },
    });
    const adapted = adaptImageBodyFromAmrProfileError(originalBody, errText);
    assert.ok(adapted);
    assert.deepEqual(JSON.parse(adapted!).output, { aspect_ratio: '9:16', resolution: '2K' });

    // Non-profile errors return null
    assert.equal(adaptImageBodyFromAmrProfileError(originalBody, 'prompt too long'), null);
  });

  it('dynamically adapts planSteps and prepareMediaEstimateSpec from live catalog without hardcoded model lists', () => {
    const dynamicCatalog: CloudCatalogModelEntry[] = [
      {
        id: 'opendesign:custom-2k-img',
        name: 'Custom 2K Img',
        displayName: 'Custom 2K Img',
        providerId: 'opendesign-account',
        providerKind: 'opendesign-account',
        modality: 'image',
        categories: ['IMAGE'],
        description: '',
        supportedModes: ['text-to-image'],
        capabilities: extractCloudModelCapabilities({
          capabilities: {
            profiles: {
              generations: {
                profiles: [
                  { aspect_ratio: '1:1', resolution: '2K' },
                  { aspect_ratio: '9:16', resolution: '2K' },
                ],
                default: { aspect_ratio: '1:1', resolution: '2K' },
              },
            },
          },
        }),
        source: 'live',
      },
      {
        id: 'opendesign:custom-480p-vid',
        name: 'Custom 480p Vid',
        displayName: 'Custom 480p Vid',
        providerId: 'opendesign-account',
        providerKind: 'opendesign-account',
        modality: 'video',
        categories: ['VIDEO'],
        description: '',
        supportedModes: ['text-to-video'],
        capabilities: extractCloudModelCapabilities({
          capabilities: {
            resolutions: { values: ['480p', '1080p'], default: '480p' },
            durations: { values: [5, 10], default: 5 },
            audio: { values: ['on'], default: 'on' },
          },
        }),
        source: 'live',
      },
    ];

    // 1. Estimate dynamically picks 2K for custom-2k-img and 480p for custom-480p-vid
    const imgEst = prepareMediaEstimateSpec(
      { model: 'custom-2k-img', nodeType: 'image', aspectRatio: '9:16' },
      process.env,
      dynamicCatalog[0],
    );
    assert.equal(imgEst.amrBody?.resolution, '2K');
    assert.equal(imgEst.amrBody?.size, '2K');

    const vidEst = prepareMediaEstimateSpec(
      { model: 'custom-480p-vid', nodeType: 'video', aspectRatio: '16:9', durationSec: 4 },
      process.env,
      dynamicCatalog[1],
    );
    assert.equal(vidEst.amrBody?.resolution, '480p');
    assert.equal(vidEst.amrBody?.duration, 5);

    // 2. planSteps dynamically adapts both image output profile and video duration/resolution/audio
    const steps = planSteps(
      {
        nodes: [
          {
            id: 'img-1',
            type: 'image',
            position: { x: 0, y: 0 },
            data: { model: 'custom-2k-img', aspectRatio: '9:16', prompt: 'neon alley' },
          } as never,
          {
            id: 'vid-1',
            type: 'video',
            position: { x: 200, y: 0 },
            data: {
              model: 'custom-480p-vid',
              aspectRatio: '9:16',
              resolution: '720p',
              durationSec: 4,
              generateAudio: false,
              prompt: 'dolly in',
            },
          } as never,
        ],
        edges: [],
      },
      undefined,
      dynamicCatalog,
    );
    const imgBody = JSON.parse(steps[0].body);
    assert.deepEqual(imgBody.output, { aspect_ratio: '9:16', resolution: '2K' });
    const vidBody = JSON.parse(steps[1].body);
    assert.equal(vidBody.resolution, '480p');
    assert.equal(vidBody.duration, 5);
    assert.equal(vidBody.generate_audio, undefined); // 'off' not in audio.values ['on']

    // Direct helper sanity checks
    assert.equal(resolveCloudVideoResolution(undefined, dynamicCatalog[1].capabilities, '720p'), '480p');
    assert.equal(resolveCloudVideoDuration(8, dynamicCatalog[1].capabilities), 10);
    assert.deepEqual(resolveCloudVideoAudioParam(false, dynamicCatalog[1].capabilities), { handled: true, value: undefined });
    assert.deepEqual(
      resolveCloudImageOutput('9:16', undefined, dynamicCatalog[0].capabilities, false),
      { aspect_ratio: '9:16', resolution: '2K' },
    );
  });

  it('reconciles mixed video frame + reference inputs dynamically from catalog maxInputImages without hardcoding', () => {
    // 1. Multi-ref capable model (maxInputImages > 2) with first_frame + ref_image -> promotes first_frame to leading reference
    const multiRef = reconcileCloudVideoMediaInputs(
      [
        { asset_id: 'a-keyframe', role: 'first_frame', key: 'n-img-2' },
        { asset_id: 'a-style', role: 'reference', key: 'n-img-3' },
      ],
      [],
      { mode: 'image-to-video', maxInputImages: 10 },
    );
    assert.equal(multiRef.hasFrameInput, false);
    assert.deepEqual(
      multiRef.images.map(({ asset_id, role }) => ({ asset_id, role })),
      [
        { asset_id: 'a-keyframe', role: 'reference' },
        { asset_id: 'a-style', role: 'reference' },
      ],
    );

    // 2. Explicit first_frame + last_frame + reference -> preserves FLF anchoring and drops conflicting reference
    const flf = reconcileCloudVideoMediaInputs(
      [
        { asset_id: 'a-start', role: 'first_frame', key: 'start' },
        { asset_id: 'a-end', role: 'last_frame', key: 'end' },
        { asset_id: 'a-ref', role: 'reference', key: 'ref' },
      ],
      [],
      { mode: 'first-last-frame', maxInputImages: 9 },
    );
    assert.equal(flf.hasFrameInput, true);
    assert.deepEqual(
      flf.images.map(({ asset_id, role }) => ({ asset_id, role })),
      [
        { asset_id: 'a-start', role: 'first_frame' },
        { asset_id: 'a-end', role: 'last_frame' },
      ],
    );

    // 3. Frame-only model (maxInputImages <= 2) with first_frame + ref -> preserves first_frame and drops ref
    const frameOnly = reconcileCloudVideoMediaInputs(
      [
        { asset_id: 'a-start', role: 'first_frame', key: 'start' },
        { asset_id: 'a-ref', role: 'reference', key: 'ref' },
      ],
      [],
      { mode: 'image-to-video', maxInputImages: 2 },
    );
    assert.equal(frameOnly.hasFrameInput, true);
    assert.deepEqual(frameOnly.images.map(({ asset_id, role }) => ({ asset_id, role })), [
      { asset_id: 'a-start', role: 'first_frame' },
    ]);

    // 4. Video input + first_frame -> promotes first_frame to reference so video_ref survives
    const v2v = reconcileCloudVideoMediaInputs(
      [{ asset_id: 'a-style', role: 'first_frame', key: 'style' }],
      [{ asset_id: 'v-src', role: 'reference' }],
      { mode: 'image-to-video', maxInputImages: 5 },
    );
    assert.equal(v2v.hasFrameInput, false);
    assert.equal(v2v.images[0].role, 'reference');
    assert.equal(v2v.videos.length, 1);

    // 5. Duplicate asset on both first_frame and reference -> deduplicates cleanly keeping first_frame
    const dedup = reconcileCloudVideoMediaInputs(
      [
        { asset_id: 'same', role: 'reference', key: 'same' },
        { asset_id: 'same', role: 'first_frame', key: 'same' },
      ],
      [],
      { mode: 'image-to-video', maxInputImages: 5 },
    );
    assert.equal(dedup.hasFrameInput, true);
    assert.deepEqual(dedup.images.map(({ asset_id, role }) => ({ asset_id, role })), [
      { asset_id: 'same', role: 'first_frame' },
    ]);
  });

  it('adapts video payload pre-billing from AMR 400 error text (Layer 2) and honors planSteps SuperAgent field aliases', () => {
    const mixedBody = JSON.stringify({
      model: 'future-vid-x',
      prompt: 'pan',
      ratio: '9:16',
      images: [
        { asset_id: 'a1', role: 'first_frame' },
        { asset_id: 'a2', role: 'reference' },
      ],
    });
    const fixedMixed = adaptVideoBodyFromAmrError(
      mixedBody,
      'first_frame and last_frame cannot be combined with reference images, videos, or audios',
    );
    assert.ok(fixedMixed);
    assert.deepEqual(JSON.parse(fixedMixed!).images, [
      { asset_id: 'a1', role: 'reference' },
      { asset_id: 'a2', role: 'reference' },
    ]);

    const refRejected = adaptVideoBodyFromAmrError(
      fixedMixed!,
      'model does not support reference image role',
    );
    assert.ok(refRejected);
    assert.deepEqual(JSON.parse(refRejected!).images, [{ asset_id: 'a1', role: 'first_frame' }]);

    const badAudio = adaptVideoBodyFromAmrError(
      JSON.stringify({ model: 'future-vid-y', prompt: 'cut', generate_audio: false }),
      'generate_audio is not supported for this model',
    );
    assert.ok(badAudio);
    assert.equal(JSON.parse(badAudio!).generate_audio, undefined);

    const badRes = adaptVideoBodyFromAmrError(
      JSON.stringify({ model: 'future-vid-z', prompt: 'cut', resolution: '720p' }),
      'unsupported resolution 720p; supported resolutions: 480p, 1080p',
    );
    assert.ok(badRes);
    assert.equal(JSON.parse(badRes!).resolution, '480p');

    const opaqueFrameRatio = adaptVideoBodyFromAmrError(
      JSON.stringify({ model: 'kling-4.0', prompt: 'pan', ratio: '16:9', images: [{ asset_id: 'a1', role: 'first_frame' }] }),
      '[code=invalid_request] The request is invalid. Please check the request parameters.',
    );
    assert.ok(opaqueFrameRatio);
    assert.equal(JSON.parse(opaqueFrameRatio!).ratio, undefined);

    const requiredRatio = adaptVideoBodyFromAmrError(
      JSON.stringify({ model: 'future-strict-ratio', prompt: 'pan', images: [{ asset_id: 'a1', role: 'first_frame' }] }),
      'ratio is required for this model',
    );
    assert.ok(requiredRatio);
    assert.equal(JSON.parse(requiredRatio!).ratio, 'adaptive');

    const unsupportedVideos = adaptVideoBodyFromAmrError(
      JSON.stringify({ model: 'future-no-v2v', prompt: 'pan', videos: [{ asset_id: 'v1', role: 'reference' }] }),
      'model does not support videos input',
    );
    assert.ok(unsupportedVideos);
    assert.equal(JSON.parse(unsupportedVideos!).videos, undefined);

    // planSteps honors data.ratio, data.voice, data.text, and promotes mixed first_frame+ref_image on multi-ref video models
    const multiRefCatalog: CloudCatalogModelEntry[] = [
      {
        id: 'opendesign:future-multiref-vid',
        name: 'Future MultiRef',
        displayName: 'Future MultiRef',
        providerId: 'opendesign-account',
        providerKind: 'opendesign-account',
        modality: 'video',
        categories: ['VIDEO'],
        description: '',
        supportedModes: ['image-to-video'],
        capabilities: { maxInputImages: 10, resolutions: ['1080p'] },
        source: 'live',
      },
    ];
    const steps = planSteps(
      {
        nodes: [
          { id: 'img-kf', type: 'image', position: { x: 0, y: 0 }, data: { model: 'nano-banana-3', prompt: 'kf' } } as never,
          { id: 'img-ref', type: 'image', position: { x: 0, y: 100 }, data: { model: 'nano-banana-3', prompt: 'style' } } as never,
          {
            id: 'vid-1',
            type: 'video',
            position: { x: 200, y: 0 },
            data: { model: 'future-multiref-vid', mode: 'image-to-video', ratio: '9:16', duration: 5, prompt: 'push in' },
          } as never,
          {
            id: 'aud-1',
            type: 'audio',
            position: { x: 200, y: 200 },
            data: { model: 'byteplus-tts-2', mode: 'text-to-speech', voice: 'zh_female_xiaohe_uranus_bigtts', text: '雨停了' },
          } as never,
        ],
        edges: [
          { id: 'e1', source: 'img-kf', target: 'vid-1', targetHandle: 'first_frame' },
          { id: 'e2', source: 'img-ref', target: 'vid-1', targetHandle: 'ref_image' },
        ],
      },
      undefined,
      multiRefCatalog,
    );
    const vidStep = steps.find(s => s.nodeId === 'vid-1')!;
    assert.deepEqual(
      vidStep.mediaInputs?.map(m => [m.sourceNodeId, m.role]),
      [['img-kf', 'reference'], ['img-ref', 'reference']],
    );
    assert.equal(JSON.parse(vidStep.body).ratio, '9:16');
    const audStep = steps.find(s => s.nodeId === 'aud-1')!;
    assert.equal(JSON.parse(audStep.body).voice, 'zh_female_xiaohe_uranus_bigtts');
    assert.deepEqual(JSON.parse(audStep.body).parameters, { text: '雨停了' });

    // Fractional durationSec (e.g. 2.5s / 3.5s) is accepted and snapped cleanly in estimate & offline duration fallback
    const fracEst = prepareMediaEstimateSpec({ model: 'happywan', nodeType: 'video', durationSec: 2.5 });
    assert.equal(fracEst.amrBody?.duration, 3);
    assert.equal(resolveCloudVideoDuration(3.5, undefined), 4);

    // Empty-prompt TTS supplies default input_characters baseline; music/sfx uses audioSubKind/mode instead
    const emptyTtsEst = prepareMediaEstimateSpec({ model: 'opendesign:elevenlabs-v3', nodeType: 'audio', mode: 'text-to-speech', prompt: '' });
    assert.equal(emptyTtsEst.amrBody?.input_characters, 100);
    const musicEst = prepareMediaEstimateSpec(
      { model: 'opendesign:custom-audio-v9', nodeType: 'audio', prompt: '' },
      process.env,
      { audioSubKind: 'music' },
    );
    assert.equal(musicEst.amrBody?.input_characters, undefined);
    assert.equal(musicEst.amrBody?.duration, 5);

    // Layer 2 image adapter caps image count & strips images when edits are unsupported
    const cappedImgs = adaptImageBodyFromAmrProfileError(
      JSON.stringify({ model: 'future-img', prompt: 'edit', images: ['a1', 'a2', 'a3'] }),
      'at most 2 input images are allowed',
    );
    assert.deepEqual(JSON.parse(cappedImgs!).images, ['a1', 'a2']);
    const noEdits = adaptImageBodyFromAmrProfileError(
      JSON.stringify({ model: 'future-t2i-only', prompt: 'draw', images: ['a1'] }),
      'model does not support image edits',
    );
    assert.equal(JSON.parse(noEdits!).images, undefined);
  });

  it('OPEND-8742: reads TTS voices from both capabilities.voices and top-level model.voices fallback', () => {
    const topLevelOnlyModel = {
      id: 'byteplus-tts-2',
      name: 'BytePlus TTS 2',
      kind: 'audio',
      providerId: 'opendesign-account',
      providerKind: 'opendesign-account',
      voices: ['zh_female_xiaohe_uranus_bigtts', 'zh_male_m191_uranus_bigtts'],
      defaultVoice: 'zh_female_xiaohe_uranus_bigtts',
      capabilities: {},
    } as never;
    assert.deepEqual(getSpeechVoices(topLevelOnlyModel), [
      'zh_female_xiaohe_uranus_bigtts',
      'zh_male_m191_uranus_bigtts',
    ]);
    assert.equal(resolveSpeechVoice(topLevelOnlyModel), 'zh_female_xiaohe_uranus_bigtts');
    const st = speechVoiceState(topLevelOnlyModel, {});
    assert.equal(st.voices.length, 2);
    assert.equal(st.voice, 'zh_female_xiaohe_uranus_bigtts');
    assert.equal(st.blocked, false);
  });

  it('OPEND-8905: preserves structured TTS voice metadata across voices and capabilities.voices while keeping stable IDs for selectors and reconciliation', () => {
    const structuredVoices = [
      {
        id: 'zh_female_vv_uranus_bigtts',
        name: 'Vivi',
        language: 'zh',
        gender: 'female',
        style: 'natural, warm, conversational',
      },
      {
        id: 'opaque_new_male_01',
        name: 'Kian',
        language: 'zh',
        gender: 'male',
        style: 'calm, steady, narration',
        preview_url: 'https://cdn.example.com/kian.mp3',
      },
    ];
    const row = normalizeCloudCatalogRow(
      {
        model: 'byteplus-tts-2',
        kind: 'audio_speech',
        display_name: 'BytePlus Seed Speech',
        capabilities: {
          voices: structuredVoices,
          default_voice: 'zh_female_vv_uranus_bigtts',
        },
        input_schema: {
          properties: {
            voice: {
              enum: ['zh_female_vv_uranus_bigtts', 'opaque_new_male_01'],
              default: 'zh_female_vv_uranus_bigtts',
            },
          },
        },
      },
      {},
    );
    assert.ok(row);
    assert.deepEqual(row!.voices, structuredVoices);
    assert.deepEqual(row!.capabilities?.voices, structuredVoices);
    assert.equal(row!.defaultVoice, 'zh_female_vv_uranus_bigtts');
    assert.equal(row!.capabilities?.defaultVoice, 'zh_female_vv_uranus_bigtts');

    const model = row as never;
    assert.deepEqual(getSpeechVoices(model), ['zh_female_vv_uranus_bigtts', 'opaque_new_male_01']);
    assert.deepEqual(getSpeechVoiceMetadata(model), structuredVoices);
    assert.equal(findSpeechVoiceMetadata(model, 'opaque_new_male_01')?.style, 'calm, steady, narration');
    assert.equal(resolveSpeechVoice(model), 'zh_female_vv_uranus_bigtts');
    assert.equal(resolveSpeechVoice(model, 'opaque_new_male_01'), 'opaque_new_male_01');
    assert.equal(resolveSpeechVoice(model, 'missing_voice'), undefined);

    const state = speechVoiceState(model, {});
    assert.deepEqual(state.voices, ['zh_female_vv_uranus_bigtts', 'opaque_new_male_01']);
    assert.equal(state.voice, 'zh_female_vv_uranus_bigtts');
    assert.equal(state.blocked, false);

    assert.equal(speechVoiceLabel('opaque_new_male_01', true, model), 'Kian (中文男声)');
    assert.equal(speechVoiceLabel('opaque_new_male_01', false, model), 'Kian · ZH male');

    // Semantic reconciliation uses structured metadata even for opaque IDs without lang/gender tokens.
    assert.equal(
      reconcileSpeechVoiceForCatalog('narrator_elder', structuredVoices, 'zh_female_vv_uranus_bigtts', 'zh'),
      'opaque_new_male_01',
    );

    // Partial metadata falls back to ID/preset inference for omitted traits instead of dropping them.
    const partialMetaVoices = [
      { id: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel', language: 'en-US' },
      { id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', language: 'en-US' },
      { id: 'zh_female_vv_uranus_bigtts', name: 'Vivi', gender: 'female' },
    ];
    assert.equal(
      reconcileSpeechVoiceForCatalog('male_en', partialMetaVoices),
      'JBFqnCBsd6RMkjVDRZzb',
    );
    assert.equal(
      reconcileSpeechVoiceForCatalog('female_young', partialMetaVoices, undefined, 'zh'),
      'zh_female_vv_uranus_bigtts',
    );
    // BCP-47 region subtags render localized language prefixes cleanly.
    const regionalModel = {
      id: 'opendesign:byteplus-tts-2',
      capabilities: {
        voices: [{ id: 'zh_male_m191_uranus_bigtts', name: 'Kian', language: 'zh-CN', gender: 'male' }],
      },
    } as never;
    assert.equal(speechVoiceLabel('zh_male_m191_uranus_bigtts', true, regionalModel), 'Kian (中文男声)');
    assert.equal(speechVoiceLabel('zh_male_m191_uranus_bigtts', false, regionalModel), 'Kian · ZH male');

    // Stale/empty higher-priority input_schema.properties.voice.default falls back to valid
    // capabilities.default_voice, and blank id falls back to voice_id.
    const fallbackDefaultRow = normalizeCloudCatalogRow(
      {
        model: 'byteplus-tts-2',
        kind: 'audio_speech',
        capabilities: {
          default_voice: 'zh_male_m191_uranus_bigtts',
          voices: [
            { id: '  ', voice_id: 'zh_female_vv_uranus_bigtts', name: 'Vivi', language: 'zh', gender: 'female' },
            { id: 'zh_male_m191_uranus_bigtts', name: 'Kian', language: 'zh', gender: 'male' },
          ],
        },
        input_schema: {
          properties: {
            voice: {
              enum: ['zh_female_vv_uranus_bigtts', 'zh_male_m191_uranus_bigtts'],
              default: 'stale_removed_voice',
            },
          },
        },
      },
      {},
    );
    assert.ok(fallbackDefaultRow);
    assert.equal(fallbackDefaultRow!.defaultVoice, 'zh_male_m191_uranus_bigtts');
    assert.equal(fallbackDefaultRow!.capabilities?.defaultVoice, 'zh_male_m191_uranus_bigtts');
    assert.deepEqual(
      fallbackDefaultRow!.voices?.map(v => (typeof v === 'string' ? v : v.id)),
      ['zh_female_vv_uranus_bigtts', 'zh_male_m191_uranus_bigtts'],
    );

    // Style keyword matching uses token boundaries so 'low'/'old' never mis-match 'slow'/'bold'.
    const styleBoundaryVoices = [
      { id: 'opaque_female_slow', name: 'Soft', language: 'zh', gender: 'female', style: 'slow, warm, gentle' },
      { id: 'opaque_female_bold', name: 'Bold', language: 'zh', gender: 'female', style: 'bold, bright' },
      { id: 'opaque_male_steady', name: 'Kian', language: 'zh', gender: 'male', style: 'calm, steady, narration' },
    ];
    assert.equal(
      reconcileSpeechVoiceForCatalog('male_deep', styleBoundaryVoices, undefined, 'zh'),
      'opaque_male_steady',
    );
    assert.equal(
      reconcileSpeechVoiceForCatalog('narrator_elder', styleBoundaryVoices, undefined, 'zh'),
      'opaque_male_steady',
    );
    assert.equal(
      reconcileSpeechVoiceForCatalog(
        'male_deep',
        [
          ...styleBoundaryVoices,
          { id: 'opaque_male_low', name: 'Bass', language: 'zh', gender: 'male', style: 'low, deep, dramatic' },
        ],
        undefined,
        'zh',
      ),
      'opaque_male_low',
    );

    // Shared extractCatalogSpeechVoices keeps identical defaultVoice precedence across cloud catalog and sidecar:
    // valid input_schema.properties.voice.default wins ahead of capabilities.default_voice, and falls back when stale/blank.
    const dualDefaultRow = {
      model: 'byteplus-tts-2',
      kind: 'audio_speech',
      default_voice: 'zh_female_vv_uranus_bigtts',
      capabilities: {
        default_voice: 'zh_female_vv_uranus_bigtts',
        voices: [
          { id: 'zh_female_vv_uranus_bigtts', name: 'Vivi', language: 'zh', gender: 'female' },
          { id: 'zh_male_m191_uranus_bigtts', name: 'Kian', language: 'zh', gender: 'male' },
        ],
      },
      input_schema: {
        properties: {
          voice: {
            enum: ['zh_female_vv_uranus_bigtts', 'zh_male_m191_uranus_bigtts'],
            default: 'zh_male_m191_uranus_bigtts',
          },
        },
      },
    };
    const sharedExtracted = extractCatalogSpeechVoices(dualDefaultRow, dualDefaultRow.capabilities);
    const cloudNormalized = normalizeCloudCatalogRow(dualDefaultRow, {});
    assert.equal(sharedExtracted.defaultVoice, 'zh_male_m191_uranus_bigtts');
    assert.equal(cloudNormalized?.defaultVoice, sharedExtracted.defaultVoice);
    assert.equal(cloudNormalized?.capabilities?.defaultVoice, sharedExtracted.defaultVoice);

    const blankSchemaDefaultRow = {
      ...dualDefaultRow,
      capabilities: { ...dualDefaultRow.capabilities, default_voice: 'stale_cap_default' },
      input_schema: {
        properties: {
          voice: {
            enum: ['zh_female_vv_uranus_bigtts', 'zh_male_m191_uranus_bigtts'],
            default: '   ',
          },
        },
      },
    };
    assert.equal(
      extractCatalogSpeechVoices(blankSchemaDefaultRow, blankSchemaDefaultRow.capabilities).defaultVoice,
      'zh_female_vv_uranus_bigtts',
    );
    assert.equal(
      normalizeCloudCatalogRow(blankSchemaDefaultRow, {})?.defaultVoice,
      'zh_female_vv_uranus_bigtts',
    );
  });

  it('OPEND-9236: derives Ref2V/FLF catalog modes dynamically and preserves Chinese voice language + explicit audioTrackKind in planSteps', () => {
    const ref2vRow = normalizeCloudCatalogRow(
      {
        model: 'seedance-2.0',
        kind: 'video',
        capabilities: {
          max_input_images: 9,
          durations: { values: [5, 10], default: 5 },
          audio: { values: ['on', 'off'], default: 'on' },
        },
      },
      {},
    );
    assert.ok(ref2vRow);
    assert.equal(ref2vRow!.supportedModes.includes('first-last-frame'), true);
    assert.equal(ref2vRow!.supportedModes.includes('reference-to-video'), true);

    const frameOnlyRow = normalizeCloudCatalogRow(
      {
        model: 'basic-i2v',
        kind: 'video',
        capabilities: { max_input_images: 1 },
      },
      {},
    );
    assert.ok(frameOnlyRow);
    assert.equal(frameOnlyRow!.supportedModes.includes('image-to-video'), true);
    assert.equal(frameOnlyRow!.supportedModes.includes('reference-to-video'), false);
    assert.equal(frameOnlyRow!.supportedModes.includes('first-last-frame'), false);

    const textOnlyVideoRow = normalizeCloudCatalogRow(
      {
        model: 't2v-only',
        kind: 'video',
        capabilities: { max_input_images: 0 },
      },
      {},
    );
    assert.ok(textOnlyVideoRow);
    assert.equal(textOnlyVideoRow!.capabilities?.maxInputImages, 0);
    assert.deepEqual(textOnlyVideoRow!.supportedModes, ['text-to-video']);
    const zeroCapReconciled = reconcileCloudVideoMediaInputs(
      [{ key: 'a', role: 'first_frame' }],
      [],
      { mode: 'text-to-video', maxInputImages: 0 },
    );
    assert.deepEqual(zeroCapReconciled.images, []);

    const ttsCatalog: CloudCatalogModelEntry[] = [
      {
        id: 'opendesign:multi-tts',
        name: 'Multi TTS',
        displayName: 'Multi TTS',
        providerId: 'opendesign-account',
        providerKind: 'opendesign-account',
        modality: 'audio',
        audioSubKind: 'tts',
        voices: ['en_male_tim_uranus_bigtts', 'zh_female_vv_uranus_bigtts'],
        defaultVoice: 'en_male_tim_uranus_bigtts',
        categories: ['AUDIO'],
        description: '',
        supportedModes: ['text-to-speech'],
        source: 'live',
      },
    ];
    const steps = planSteps(
      {
        nodes: [
          {
            id: 'aud-zh',
            type: 'audio',
            position: { x: 0, y: 0 },
            data: { model: 'multi-tts', voiceId: 'zh_male_retired_uranus_bigtts', dialogueText: '夜色已深，准备行动。' },
          } as never,
          {
            id: 'aud-bgm',
            type: 'audio',
            position: { x: 0, y: 100 },
            data: { model: 'generic-audio-v1', audioTrackKind: 'bgm', prompt: 'tense strings' },
          } as never,
        ],
        edges: [],
      },
      undefined,
      ttsCatalog,
    );
    assert.equal(JSON.parse(steps[0].body).voice, 'zh_female_vv_uranus_bigtts');
    assert.deepEqual(JSON.parse(steps[1].body), { model: 'generic-audio-v1', parameters: { prompt: 'tense strings' } });
  });
});
