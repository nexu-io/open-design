// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OPENTV_API_PREFIX, OPENTV_WORKSPACE_HEADER } from '../../../packages/opentv-contracts';
import type { Model } from '../../../shared/gateway';
import { I18nProvider } from '../i18n/I18n';
import { DramaAdModals } from './DramaAdModals';
import type { ComparisonInput } from './DramaPricingTable';
import { analyzeDraft, analyzeDraftsForVideoModel, buildPricingComparisonRows, type DraftScriptItem } from './dramaAdHelpers';
import { shouldGenerateScene } from './dramaProduction';
import { DramaQuoteContext } from './dramaQuoteContext';
import type { DramaQuoteSpec } from './useDramaQuotes';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const camera: Model = {
  id: 'opendesign:camera', modelId: 'camera', provider: 'opendesign', source: 'live', label: 'Camera',
  modality: 'video', mode: 'text-to-video', maxInputImages: 2,
  nativeOptions: {
    durations: [4, 5, 9, 10], resolutions: ['720p', '1080p'], ratios: ['16:9', '9:16'],
    image_roles: ['reference'], audio: { values: ['on', 'off'] },
  },
};
const short: Model = {
  ...camera, id: 'opendesign:short', modelId: 'short', label: 'Short',
  nativeOptions: { ...camera.nativeOptions, durations: [4, 5], resolutions: ['720p'] },
};
const missing: Model = { ...camera, id: 'opendesign:magi-2', modelId: 'magi-2', label: 'Magi' };
const image: Model = {
  id: 'opendesign:still', modelId: 'still', provider: 'opendesign', source: 'live', label: 'Still',
  modality: 'image', mode: 'text-to-image', nativeOptions: { profiles: { generations: { profiles: [
    { aspect_ratio: '3:2', resolution: '2K' }, { aspect_ratio: '16:9', resolution: '1K' },
  ] } } },
};
const draft: DraftScriptItem = {
  id: 'a', selected: true, script: 'Host: Welcome!', title: 'Private', aspectRatio: '16:9', targetDurationSec: 9,
};
const input: ComparisonInput = {
  image, production: true, hasScripts: true, ratio: '16:9',
  plan: model => {
    const drafts = [draft, { ...draft, id: 'b', selected: false, targetDurationSec: 10 }];
    return analyzeDraftsForVideoModel(drafts, drafts.map(value => analyzeDraft(value)), model)
      .map(planned => ({ ...planned, generateScene: shouldGenerateScene(planned, image, model) }));
  },
};

type Item = DramaQuoteSpec & { id: string };
const request = vi.fn<typeof fetch>();
const items = (init?: RequestInit): Item[] => JSON.parse(String(init?.body)).items;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', request.mockReset().mockImplementation(async (_url, init) => {
    const multiplier = new Headers(init?.headers).get(OPENTV_WORKSPACE_HEADER) === 'second' ? 2 : 1;
    return Response.json({ estimates: items(init).map(({ model, id, durationSec, aspectRatio }) => {
      if (model === missing.modelId) return { id, error: 'estimate_unavailable' };
      const credits = multiplier * (model === image.modelId ? (aspectRatio === '3:2' ? 220 : 380)
        : model === camera.modelId ? (durationSec === 9 ? 1234 : 1300) : (durationSec === 4 ? 400 : 850));
      return { id, batchCount: 1, waived: false, exact: false, credits, costUsd: credits / 10_000 };
    }).reverse() });
  }));
  root = createRoot(document.createElement('div'));
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function render({ open = true, comparison = input, models = [camera, short, missing], workspaceId = 'first' } = {}) {
  const rows = buildPricingComparisonRows(models, undefined, camera.modelId, '');
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <DramaQuoteContext.Provider value={{ workspaceId, scope: workspaceId, videoModels: models, imageModels: [image] }}>
        <DramaAdModals activeSlug="drama-ad" selectedRun={null} comparison={comparison}
          concurrencyLimit={3} pricingRows={rows} pricingModalOpen={open}
          exportModalOpen={false} exportIncludes={[]} lightboxUrl={null} onCloseLightbox={vi.fn()}
          onExportModalOpenChange={vi.fn()} onToggleExportInclude={vi.fn()} onPricingModalOpenChange={vi.fn()} />
      </DramaQuoteContext.Provider>
    </I18nProvider>,
  ));
}
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(350); });
const table = () => document.querySelector('[aria-label="Compare pricing"] table')!;
function cells(model: Model) {
  const row = [...table().querySelectorAll('tbody tr')].find(tr => tr.querySelector('strong')?.textContent === model.label);
  return Array.from(row!.querySelectorAll('td'), td => td.textContent);
}

it('quotes the same selected script with the actual duration plan for each model and includes both generated images', async () => {
  await render();
  expect(table().textContent).toContain('Est. per batch');
  expect(table().textContent).toContain('Estimating…');
  await settle();
  expect(request).toHaveBeenCalledOnce();
  const [url, init] = request.mock.calls[0];
  expect(url).toBe(OPENTV_API_PREFIX + '/models/estimate-batch');
  const specs = items(init);
  expect(specs.filter(spec => spec.nodeType === 'image')).toEqual(expect.arrayContaining([
    expect.objectContaining({ aspectRatio: '3:2', resolution: '2K' }),
    expect.objectContaining({ aspectRatio: '16:9', resolution: '1K' }),
  ]));
  expect(specs.filter(spec => spec.model === camera.modelId)).toMatchObject([
    { resolution: '1080p', durationSec: 9, aspectRatio: '16:9', generateAudio: true, inputImages: 2 },
  ]);
  expect(specs.filter(spec => spec.model === short.modelId).map(s => s.durationSec).sort()).toEqual([4, 5]);
  expect(cells(camera)).toEqual([expect.stringContaining('Clips: 1 · 9s'), '$0.1234', '$0.1834']);
  expect(cells(short)).toEqual([expect.stringContaining('Clips: 2 · 9s'), '$0.04–$0.085', '$0.185']);
  // The unquoted model has a legacy preset, which must never fill in for a missing live price.
  expect(cells(missing).slice(1)).toEqual(['—', 'Estimate unavailable']);
});

it('quotes a labelled 30-second example only while open and deduplicates repeated clips, models and rerenders', async () => {
  const plan = vi.fn(() => []);
  const comparison = { ...input, hasScripts: false, plan };
  const models = [camera, { ...camera, id: 'alternative-route' }, short];
  await render({ comparison, models, open: false });
  await settle();
  expect(request).not.toHaveBeenCalled();
  await render({ comparison, models });
  await settle();
  await render({ comparison: { ...comparison }, models: [...models] });
  await settle();
  expect(plan).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledOnce();
  expect(items(request.mock.calls[0][1])).toHaveLength(4);
  expect(table().querySelectorAll('tbody tr')).toHaveLength(2);
  expect(table().textContent).toContain('Est. per ad');
  expect(table().parentElement?.textContent).toContain('16:9');
  expect(cells(camera)).toEqual([expect.stringContaining('Clips: 3 · 30s'), '$0.13', '$0.45']);
  expect(cells(short)).toEqual([expect.stringContaining('Clips: 6 · 30s'), '$0.085', '$0.57']);
});

it('withdraws the previous workspace totals before any new estimates arrive', async () => {
  await render();
  await settle();
  expect(cells(camera)[2]).toBe('$0.1834');
  await render({ workspaceId: 'second' });
  expect(table().textContent).not.toContain('$');
  await settle();
  expect(cells(camera)[2]).toBe('$0.3668');
  expect(request).toHaveBeenCalledTimes(2);
});

it('keeps a pinned scene as a video reference without billing for another scene image', async () => {
  const scenePhoto = {
    status: 'ready' as const, name: 'Scene', mimeType: 'image/jpeg', sizeBytes: 42,
    reference: { assetId: 'saved', versionId: 'v1' },
  };
  const comparison = { ...input, plan: (model: Model) => input.plan(model)
    .map(planned => ({ ...planned, generateScene: false, scenePhoto })) };
  await render({ comparison, models: [camera] });
  await settle();
  const specs = items(request.mock.calls[0][1]);
  expect(specs.filter(spec => spec.nodeType === 'image')).toMatchObject([{ aspectRatio: '3:2' }]);
  expect(specs.find(spec => spec.nodeType === 'video')?.inputImages).toBe(2);
  expect(cells(camera)[2]).toBe('$0.1454');
});

it('never presents a total for a missing catalog, incomplete plan or incompatible frame', async () => {
  await render({ models: [] });
  await settle();
  expect(request).not.toHaveBeenCalled();
  expect(table().textContent).not.toContain('$');
  await render({ comparison: { ...input, plan: () => [] } });
  await settle();
  expect(request).not.toHaveBeenCalled();
  expect(cells(camera)[2]).toBe('Estimate unavailable');
  await render({ models: [{ ...camera, nativeOptions: { ...camera.nativeOptions, ratios: ['9:16'] } }] });
  await settle();
  expect(cells(camera)[2]).toBe('Estimate unavailable');
  expect(table().textContent).not.toContain('$');
});

it('does not price a single clip as a full example when the catalog omits durations', async () => {
  const incomplete = { ...camera, nativeOptions: { ...camera.nativeOptions, durations: undefined } };
  await render({ comparison: { ...input, hasScripts: false }, models: [incomplete] });
  await settle();
  expect(cells(camera).slice(1)).toEqual(['—', 'Estimate unavailable']);
  expect(request).not.toHaveBeenCalled();
});
