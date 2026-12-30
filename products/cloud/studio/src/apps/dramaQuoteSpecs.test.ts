import { expect, it } from 'vitest';
import type { Model } from '../../../shared/gateway';
import { analyzeDraft, analyzeDraftsForVideoModel, type DraftProductPhoto, type PlannedDraft } from './dramaAdHelpers';
import { draftImageSpecs, draftVideoSpecs, imageQuoteSpec, runVideoSpecs, videoQuoteSpec } from './dramaQuoteSpecs';
import { makeSampleRun } from './workflowAppRun.fixture';

const video: Model = {
  id: 'opendesign:director', modelId: 'director', label: 'Director', provider: 'opendesign', source: 'live',
  modality: 'video', mode: 'text-to-video', maxInputImages: 3,
  nativeOptions: {
    ratios: ['9:16', '16:9'], durations: [4, 5, 9, 10], resolutions: ['720p', '1080P'],
    image_roles: ['reference'], audio: { values: ['on', 'off'] },
  },
};
const short: Model = {
  ...video, nativeOptions: { ...video.nativeOptions, durations: [4, 5], resolutions: ['720p'], audio: { values: ['on'] } },
};
const image: Model = {
  id: 'opendesign:still', modelId: 'still', label: 'Still', provider: 'opendesign', source: 'live',
  modality: 'image', mode: 'text-to-image', supportsImageReference: true, maxInputImages: 3,
  nativeOptions: { profiles: {
    generations: { profiles: [
      { aspect_ratio: '16:9', resolution: '1K' }, { aspect_ratio: '3:2', resolution: '1K' },
      { aspect_ratio: '3:2', resolution: '2K' },
    ] },
    edits: { profiles: [
      { aspect_ratio: '3:2', resolution: '1K' }, { aspect_ratio: '16:9', resolution: '2K' },
    ] },
  } },
};
const photo: DraftProductPhoto = {
  status: 'ready', name: 'bag', mimeType: 'image/png', sizeBytes: 140, reference: { assetId: 'bag', versionId: 'v1' },
};

it('uses the live resolution and audio controls and rejects unrenderable or off-route specs', () => {
  expect(videoQuoteSpec(video, 9, '16:9', 2)).toEqual({
    model: 'director', nodeType: 'video', durationSec: 9, aspectRatio: '16:9', inputImages: 2,
    resolution: '1080P', generateAudio: true,
  });
  expect(videoQuoteSpec(short, 5, '9:16', 1)).toEqual({
    model: 'director', nodeType: 'video', durationSec: 5, aspectRatio: '9:16', inputImages: 1,
  });
  expect(videoQuoteSpec(short, 9, '9:16', 1)).toBeUndefined();
  expect(videoQuoteSpec(video, 5, '1:1', 1)).toBeUndefined();
  expect(videoQuoteSpec(video, 5, '16:9', 4)).toBeUndefined();
  expect(videoQuoteSpec({ ...video, source: 'builtin' }, 5, '9:16', 1)).toBeUndefined();
  expect(videoQuoteSpec({ ...video, provider: 'other' }, 5, '9:16', 1)).toBeUndefined();
});

it('chooses the cast and scene output profiles independently, including adjustments and legacy sizes', () => {
  expect(imageQuoteSpec(image, 'cast', '16:9', 0)).toMatchObject({ aspectRatio: '3:2', resolution: '2K' });
  expect(imageQuoteSpec(image, 'cast', '16:9', 1)).toMatchObject({ aspectRatio: '3:2', resolution: '1K' });
  expect(imageQuoteSpec(image, 'scene', '16:9', 0)).toMatchObject({ aspectRatio: '16:9', resolution: '1K' });
  expect(imageQuoteSpec(image, 'scene', '9:16', 0)).toBeUndefined();
  expect(imageQuoteSpec(image, 'cast', '16:9', 4)).toBeUndefined();
  const flat = { ...image, nativeOptions: { sizes: ['1K', '2K'] } };
  expect(imageQuoteSpec(flat, 'cast', '16:9', 1)).toEqual({
    model: 'still', nodeType: 'image', inputImages: 1, resolution: '2K',
  });
  expect(imageQuoteSpec({ ...image, nativeOptions: { sizes: ['1024x1024'] } }, 'cast', '16:9', 0)).toBeUndefined();
});

it('keeps the camera reference count independent of the number of generated images', () => {
  const draft: PlannedDraft = {
    ...analyzeDraft({ id: 'a', title: '', selected: true, script: '(1) 5s\n店员：欢迎光临。' }),
    aspectRatio: '16:9', templateId: 'commerce-dialogue', generateScene: true,
    visualPhotos: [{ ...photo, target: 'turnaround' }, { ...photo, target: 'scene', reference: { assetId: 'set', versionId: 'v3' } }],
    productPhoto: { ...photo, reference: { assetId: 'product', versionId: 'v2' } },
  };
  expect(draftImageSpecs(draft, image)).toMatchObject([
    { aspectRatio: '3:2', resolution: '1K', inputImages: 2 },
    { aspectRatio: '16:9', resolution: '2K', inputImages: 1 },
  ]);
  const castOnly = { ...draft, visualPhotos: draft.visualPhotos?.slice(0, 1) };
  expect(draftImageSpecs(castOnly, image)).toMatchObject([
    { resolution: '1K', inputImages: 2 }, { resolution: '1K', inputImages: 0 },
  ]);
  const sceneOnly = { ...draft, productPhoto: undefined, visualPhotos: draft.visualPhotos?.slice(1) };
  expect(draftImageSpecs(sceneOnly, image)).toMatchObject([
    { resolution: '2K', inputImages: 0 }, { resolution: '2K', inputImages: 1 },
  ]);
  expect(draftVideoSpecs(draft, video)).toMatchObject([{ durationSec: 5, inputImages: 2 }]);
  const pinned = { ...draft, scenePhoto: photo, generateScene: false, templateId: undefined };
  expect(draftImageSpecs(pinned, image)).toHaveLength(1);
  expect(draftVideoSpecs(pinned, video)).toMatchObject([{ durationSec: 5, inputImages: 3 }]);
  expect(draftVideoSpecs({ ...draft, plan: { ...draft.plan, shots: [] } }, video)).toEqual([undefined]);
});

it('prices each model’s fitted timeline and keeps repeated clips for aggregation', () => {
  const input = { id: 'b', title: '', selected: true, script: 'Host: Welcome!', targetDurationSec: 10 };
  const forModel = (model: Model) => analyzeDraftsForVideoModel([input], [analyzeDraft(input)], model)[0];
  expect(draftVideoSpecs(forModel(video), video).map(item => item?.durationSec)).toEqual([10]);
  expect(draftVideoSpecs(forModel(short), short).map(item => item?.durationSec)).toEqual([5, 5]);
});

it('prices only the requested saved clips and quotes both legs of a split retry', () => {
  const base = makeSampleRun();
  const run = {
    ...base,
    input: { ...base.input, sceneReference: photo.reference, productReference: photo.reference },
    state: { ...base.state, plan: { sourceTimeline: true, title: '', visualStyle: '', characters: [], beats: [], srt: '' } },
  };
  const first = { ...run.state.shots![0], durationSec: 9 };
  expect(runVideoSpecs(run, short, [first])).toEqual([undefined]);
  expect(runVideoSpecs(run, short, [first], [{ index: first.index, firstSec: 4 }])).toMatchObject([
    { durationSec: 4, inputImages: 3 }, { durationSec: 5, inputImages: 3 },
  ]);
  expect(runVideoSpecs(run, video, [first])).toMatchObject([{ durationSec: 9, inputImages: 3 }]);
  expect(runVideoSpecs(base, short, [first])).toMatchObject([{ durationSec: 5, inputImages: 1 }]);
});

it('uses the saved speech algorithm and current lines, and omits a provider-selected retry duration', () => {
  const base = makeSampleRun();
  const model = { ...video, nativeOptions: { ...video.nativeOptions, durations: [5, 10] } };
  const lines = [{ speaker: 'Host', startSec: 0, text: 'Please send me the bill for all of the tea this evening.' }];
  const shot = { ...base.state.shots![0], durationSec: 5, dialogue: 'Short.', lines };
  const plan = { timingVersion: 2 as const, title: '', visualStyle: '', characters: [], beats: [], srt: '' };
  const current = { ...base, state: { ...base.state, plan } };
  expect(runVideoSpecs(base, model, [shot])).toMatchObject([{ durationSec: 10 }]);
  expect(runVideoSpecs(current, model, [shot])).toMatchObject([{ durationSec: 5 }]);
  expect(runVideoSpecs(base, { ...model, nativeOptions: { image_roles: ['reference'] } }, [shot])).toEqual([undefined]);
  expect(runVideoSpecs(base, model, [{ ...shot, promptEdited: true }])).toMatchObject([{ durationSec: 5 }]);
  expect(runVideoSpecs({ ...base, input: { ...base.input, targetDurationSec: 5 } }, model, [shot]))
    .toMatchObject([{ durationSec: 5 }]);
});
