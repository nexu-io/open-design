// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OPENTV_API_PREFIX } from '../../../packages/opentv-contracts';
import { generationOptions } from '../../../shared/generation-options';
import type { Model } from '../../../shared/gateway';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { MediaBillingNotice } from './MediaBillingNotice';

const model: Model = {
  provider: 'opendesign', id: 'opendesign:sample', modelId: 'sample', label: 'Sample',
  source: 'live', modality: 'image', mode: 'text-to-image',
  nativeOptions: { profiles: { generations: {
    profiles: [{ aspect_ratio: '1:1', resolution: '1K' }, { aspect_ratio: '1:1', resolution: '4K' }],
    default: { aspect_ratio: '1:1', resolution: '1K' },
  } } },
};
const props: ComponentProps<typeof MediaBillingNotice> = {
  model: { ...model, generationOptions: generationOptions(model) },
  account: {
    state: 'signed-in', consoleUrl: '', userId: 'viewer', imageResolutionLimits: { default: '4K' },
    activeWorkspace: { id: 'internal', externalWorkspaceId: 'workspace', role: 'owner', name: '', slug: '' },
  },
  canEstimate: true, batchCount: 2,
  draft: { advanced: '{}', values: { aspect_ratio: '1:1', resolution: '4K' } },
};
const paid = { exact: true, waived: false, batchCount: 2, costUsd: 0.125 };
const neutral = 'Resolutions outside your plan are billed per use.';
const request = vi.fn<typeof fetch>();
let root: Root;
let container: HTMLDivElement;
const render = (changes: Partial<typeof props> = {}) =>
  act(async () => root.render(<MediaBillingNotice {...props} {...changes} />));
const advance = (ms = 350) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  setCloudFeatureOverridesForTest({ opentvCloud: true });
  vi.useFakeTimers();
  vi.stubGlobal('fetch', request.mockReset());
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setCloudFeatureOverridesForTest(null);
});

it('debounces changes, sends only pricing inputs, and displays the server batch total even below the selector cap', async () => {
  request.mockResolvedValue(Response.json(paid));
  await render({ batchCount: 1 });
  await advance(200);
  await render();
  await advance(200);
  expect(request).not.toHaveBeenCalled();
  expect(container.textContent).toBe(neutral);
  await advance();
  expect(request).toHaveBeenCalledTimes(1);
  const [url, init] = request.mock.calls[0]!;
  expect(url).toBe(OPENTV_API_PREFIX + '/models/estimate');
  expect(init).toMatchObject({ method: 'POST', headers: { 'x-od-workspace-id': 'workspace' } });
  expect(JSON.parse(String(init?.body))).toEqual({
    model: 'sample', nodeType: 'image', resolution: '4K', aspectRatio: '1:1', batchCount: 2,
  });
  expect(container.textContent).toContain('Pay as you go, about $0.125 total.');
  await render({ draft: { advanced: '{}', values: {} } });
  expect(container.textContent).toBe(neutral);
  request.mockResolvedValue(Response.json({ ...paid, waived: true, costUsd: 0 }));
  await advance();
  expect(JSON.parse(String(request.mock.calls[1]![1]?.body)).resolution).toBe('1K');
  expect(container.textContent).toBe('No extra charge for this generation.');
});

it('drops superseded replies and clears an expired price', async () => {
  const late = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(late.promise);
  await render();
  await advance();
  await render({ account: { ...props.account!, userId: 'other' } });
  expect(request.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  request.mockResolvedValue(Response.json({ ...paid, expiresAt: new Date(Date.now() + 1000).toISOString() }));
  await advance();
  await act(async () => late.resolve(Response.json({ ...paid, costUsd: 9 })));
  expect(container.textContent).toContain('$0.125');
  await advance(1000);
  expect(container.textContent).toBe(neutral);
});

it.each([
  { error: 'estimate_unavailable' }, { ...paid, exact: false }, { ...paid, waived: true },
  { ...paid, expiresAt: '2000-01-01T00:00:00Z' }, { ...paid, batchCount: 1 }, { ...paid, costUsd: null },
])('keeps a conditional notice for an unusable estimate %j', async quote => {
  request.mockResolvedValue(Response.json(quote));
  await render();
  await advance();
  expect(request).toHaveBeenCalledOnce();
  expect(container.textContent).toBe(neutral);
});

it('does not estimate unsupported parameters, edits, missing accounts or deployments without the route', async () => {
  await render({ draft: { ...props.draft, values: { ...props.draft.values, quality: 'high' } } });
  await advance();
  await render({ canEstimate: false });
  await advance();
  await render({ account: null });
  await advance();
  setCloudFeatureOverridesForTest({ opentvCloud: false });
  await render();
  await advance();
  expect(request).not.toHaveBeenCalled();
  expect(container.textContent).toBe(neutral);
});

function liveImage(modelId: string, nativeOptions?: Model['nativeOptions']): Model {
  const image = { ...model, id: 'opendesign:' + modelId, modelId, nativeOptions };
  return { ...image, generationOptions: generationOptions(image) };
}

const emptyDraft = { advanced: '{}', values: {} };

it.each(['seedream-5.0-flash', 'seedream-5.5'])('quotes the omitted size for %s and respects explicit sizes', async modelId => {
  const image = liveImage(modelId);
  request.mockImplementation(async () => Response.json(paid));
  await render({ model: image, draft: emptyDraft });
  await advance();
  expect(request).toHaveBeenCalledOnce();
  expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).toEqual({
    model: modelId, nodeType: 'image', resolution: '1K', batchCount: 2,
  });
  expect(container.textContent).toContain('$0.125');
  await render({ model: image, draft: { ...emptyDraft, values: { size: '2K' } } });
  await advance();
  expect(JSON.parse(String(request.mock.calls[1]![1]?.body)).resolution).toBe('2K');
});

it('uses the generation profile default even when the first size differs', async () => {
  const profile = { aspect_ratio: '1:1', resolution: '1.5K' };
  const image = liveImage('seedream-5.0-flash', {
    sizes: ['1K', '1.5K'], profiles: { generations: { profiles: [profile], default: profile } },
  });
  request.mockResolvedValue(Response.json(paid));
  await render({ model: image, draft: emptyDraft });
  await advance();
  expect(request).toHaveBeenCalledOnce();
  expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).toEqual({
    model: image.modelId, nodeType: 'image', resolution: '1.5K', aspectRatio: '1:1', batchCount: 2,
  });
});

it.each(['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'])('keeps the notice when %s submits non-default quality', async modelId => {
  await render({ model: liveImage(modelId, { quality: { values: ['low', 'medium'], default: 'low' } }), draft: emptyDraft });
  await advance();
  expect(request).not.toHaveBeenCalled();
  expect(container.textContent).toBe(neutral);
});

it('quotes a fixed model when Studio submits the published default quality', async () => {
  const image = liveImage('gpt-image-2.6-sunburst', { quality: { values: ['medium', 'high'], default: 'medium' } });
  request.mockResolvedValue(Response.json(paid));
  await render({ model: image, draft: emptyDraft });
  await advance();
  expect(request).toHaveBeenCalledOnce();
  expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).toEqual({
    model: image.modelId, nodeType: 'image', resolution: '1K', batchCount: 2,
  });
});

it.each(['nano-banana-3', 'nano-banana-3-pro', 'nano-banana-3-lite'])('preserves the default output pair for %s', async modelId => {
  const image = liveImage(modelId, model.nativeOptions);
  request.mockResolvedValue(Response.json(paid));
  await render({ model: image, draft: emptyDraft });
  await advance();
  expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).toEqual({
    model: modelId, nodeType: 'image', resolution: '1K', aspectRatio: '1:1', batchCount: 2,
  });
});

it('uses the published legacy size alias including its ratio', async () => {
  const profile = { aspect_ratio: '1:1', resolution: '2K' };
  const image = liveImage('seedream-5.5', { profiles: { generations: {
    profiles: [profile], default: profile, legacyAliases: { '2K': profile },
  } } });
  request.mockResolvedValue(Response.json(paid));
  await render({ model: image, draft: { ...emptyDraft, values: { size: '2K' } } });
  await advance();
  expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).toEqual({
    model: image.modelId, nodeType: 'image', resolution: '2K', aspectRatio: '1:1', batchCount: 2,
  });
});

const video: Model = {
  ...model, modality: 'video', mode: 'text-to-video', maxInputImages: 2,
  nativeOptions: { durations: [5, 3, 10], resolutions: ['720p', '1080p'], supports_audio_toggle: true },
};
const videoNeutral = 'Video settings outside your plan are billed per use.';

it('clears the video quote when switching to a variant priced under another ID', async () => {
  request.mockResolvedValue(Response.json(paid));
  const draft = { advanced: '{}', values: { duration: 5, resolution: '720p' } };
  await render({ model: { ...video, modelId: 'happywan' }, draft });
  await advance();
  expect(container.textContent).toContain('Estimated total: $0.125');

  await render({ model: { ...video, modelId: 'happywan-lite' }, draft });
  await advance();
  expect(request).toHaveBeenCalledTimes(1);
  expect(container.textContent).toBe(videoNeutral);
});

it('discards late video quotes and displays the server total for short clips without scaling it', async () => {
  const late = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(late.promise);
  const draft = { advanced: '{}', values: { duration: 5, resolution: '720p' } };
  await render({ model: video, draft, batchCount: 1 });
  await advance();
  await render({ model: video, draft: { ...draft, values: { duration: 10, resolution: '1080p' } }, batchCount: 1 });
  expect(request.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  await advance(200);
  request.mockResolvedValueOnce(Response.json({ ...paid, exact: false }));
  await render({
    model: { ...video, modelId: 'short-video' },
    draft: { ...draft, values: { duration: 3, resolution: '1080p', generate_audio: false } },
  });
  await advance();
  expect(request).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(request.mock.calls[1]![1]?.body))).toEqual({
    nodeType: 'video', model: 'short-video', durationSec: 3, resolution: '1080p', batchCount: 2,
    generateAudio: false, inputImages: 0,
  });
  await act(async () => late.resolve(Response.json({ ...paid, batchCount: 1, costUsd: 9 })));
  expect(container.textContent).toContain('Estimated total: $0.125');
});

it('updates video pricing inputs for references and only shows an exact waiver', async () => {
  const draft = { advanced: '{}', values: { duration: 10, resolution: '1080p' } };
  const references = [{ assetId: 'image', versionId: 'pinned', role: 'reference' as const }];
  const waiver = { ...paid, costUsd: 0, waived: true };
  request.mockResolvedValueOnce(Response.json(waiver));
  await render({ model: video, draft, references });
  await advance();
  expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).toMatchObject({ inputImages: 1 });
  expect(container.textContent).toBe('No extra charge for this generation.');

  request.mockResolvedValueOnce(Response.json({ ...waiver, exact: false }));
  const advanced = JSON.stringify({ videos: [{ asset_id: 'clip', durationSec: 4 }] });
  await render({ model: video, draft: { ...draft, advanced }, references });
  expect(container.textContent).toBe(videoNeutral);
  await advance();
  expect(JSON.parse(String(request.mock.calls[1]![1]?.body))).toEqual({
    nodeType: 'video', model: video.modelId, resolution: '1080p', durationSec: 10, batchCount: 2,
    inputImages: 1, inputVideoSeconds: 4,
  });
  expect(container.textContent).toBe(videoNeutral);

  await render({ model: video, draft: { ...draft, advanced: '{"videos":[{"asset_id":"clip"}]}' } });
  await advance();
  expect(request).toHaveBeenCalledTimes(2);
  expect(container.textContent).toBe(videoNeutral);
});
