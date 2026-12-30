// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Model } from '../../../shared/gateway';
import { I18nProvider, translate } from '../i18n/I18n';
import { assetRequest } from '../motion/assetClient';
import { analyzeDraft, draftRunItem, productPhotoWarning } from './dramaAdHelpers';
import { copyRunDraft, nextDraft, visualWarning } from './dramaProduction';
import { VisualReferences } from './DramaVisualFields';
import { makeSampleRun } from './workflowAppRun.fixture';

vi.mock('../motion/assetClient', () => ({ assetRequest: vi.fn() }));

const t = translate.bind(null, 'en');
const model: Model = {
  id: 'opendesign:still', modelId: 'still', label: 'Still', provider: 'opendesign', source: 'live',
  modality: 'image', mode: 'text-to-image', supportsImageReference: true, maxInputImages: 2,
};
const photo = (assetId: string) => ({ assetId, versionId: 'v1' });
const run = makeSampleRun({
  input: {
    title: 'Shop', script: 'Clerk: Welcome!', visualRequirements: 'Use image 2 for the character.',
    sceneReference: photo('fixed'), productReference: photo('product'),
    visualReferences: [photo('source'), photo('cast')], visualReferenceTargets: ['scene', 'turnaround'],
  },
});

function assets(missing: string, status: number | 'trashed') {
  vi.mocked(assetRequest).mockImplementation(async ({ assetId, versionId }) => {
    if (assetId === missing && typeof status === 'number' && status) throw Object.assign(new Error('Missing asset'), { status });
    return { asset: { id: assetId, modality: 'image', trashedAt: assetId === missing && status === 'trashed' ? 10 : undefined,
      versions: assetId === missing && status === 0 ? []
      : [{ id: versionId, mimeType: 'image/jpeg', bytes: 100 }] } };
  });
}

it.each([404, 0, 'trashed'] as const)('keeps an unavailable scene source numbered behind its fixed scene (%s)', async status => {
  assets('source', status);
  const draft = analyzeDraft(await copyRunDraft(run, t));
  expect(draft.visualPhotos?.map(p => p.status)).toEqual(['unavailable', 'ready']);
  expect(visualWarning([draft], true, model, t)).toBeUndefined();
  expect(draftRunItem(draft, 'Shop')).toMatchObject(run.input);
  const markup = renderToStaticMarkup(
    <I18nProvider initialLocale="en">
      <VisualReferences photos={draft.visualPhotos!} pinnedScene={draft.scenePhoto} chooseTargets label="Direction"
        update={vi.fn()} preview={vi.fn()} disabled={false} value="" onChange={vi.fn()} placeholder="" maxChars={500} />
    </I18nProvider>,
  );
  expect(markup).toContain('Image 1 · Scene image · Unavailable');
  expect(markup).toContain('Remove Image 1');
  expect(markup).toContain('Preview Image 2');
  expect(visualWarning([{ ...draft, scenePhoto: undefined, generateScene: true }], true, model, t))
    .toBe('Replace or remove the flagged references.');
  expect(visualWarning([{ ...draft, visualPhotos: [{ status: 'failed' }] }], true, model, t))
    .toBe('Replace or remove the flagged references.');
});

it.each([404, 'trashed'] as const)('flags a missing active image in the copy and leaves it removable (%s)', async status => {
  assets('cast', status);
  const draft = analyzeDraft(await copyRunDraft(run, t));
  expect(visualWarning([draft], true, model, t)).toBe('Replace or remove the flagged references.');
  const markup = renderToStaticMarkup(
    <I18nProvider initialLocale="en">
      <VisualReferences photos={draft.visualPhotos!} pinnedScene={draft.scenePhoto} chooseTargets label="Direction"
        update={vi.fn()} preview={vi.fn()} disabled={false} value="" onChange={vi.fn()} placeholder="" maxChars={500} />
    </I18nProvider>,
  );
  expect(markup).toContain('Image 2 · Unavailable');
  expect(markup).toContain('Remove Image 2');
  expect(markup).not.toContain('Preview Image 2');
  for (const name of ['product', 'fixed']) {
    assets(name, status);
    const changed = analyzeDraft(await copyRunDraft(run, t));
    expect(changed[name === 'product' ? 'productPhoto' : 'scenePhoto']?.status).toBe('failed');
    expect(productPhotoWarning([{ ...changed, ...(name === 'product' && { scenePhoto: undefined }) }], model, undefined, t))
      .toBe(name === 'product' ? 'Replace or remove the flagged product photo.' : 'Replace or remove the flagged scene image.');
  }
});

it('blocks missing legacy or active scene inputs and propagates unrelated failures', async () => {
  assets('source', 404);
  for (const change of [{ visualReferenceTargets: undefined }, { sceneReference: undefined, generateScene: true }]) {
    const draft = analyzeDraft(await copyRunDraft({ ...run, input: { ...run.input, ...change } }, t));
    expect(visualWarning([draft], true, model, t)).toBe('Replace or remove the flagged references.');
  }
  assets('source', 503);
  await expect(copyRunDraft(run, t)).rejects.toMatchObject({ status: 503 });
});

it.each(['source', 'none'])('does not reactivate superseded scene sources in the next draft (missing %s)', async missing => {
  assets(missing, 404);
  const copy = await copyRunDraft(run, t);
  const next = nextDraft(copy);
  expect(next.scenePhoto).toBeUndefined();
  expect(next.productPhoto).toEqual(copy.productPhoto);
  expect(next.visualPhotos).toEqual([copy.visualPhotos![1]]);
  expect(next.visualRequirements).toBeUndefined();
  expect(visualWarning([analyzeDraft({ ...next, script: 'Clerk: Hi!' })], true, model, t)).toBeUndefined();
  expect(copy.visualRequirements).toBe(run.input.visualRequirements);
  expect(copy.visualPhotos).toHaveLength(2);
});

it('keeps valid image assignments and their directions when numbering stays intact', async () => {
  assets('product', 'trashed');
  const copy = await copyRunDraft({ ...run, input: { ...run.input, sceneReference: undefined } }, t);
  const next = nextDraft(copy);
  expect(next.productPhoto).toBeUndefined();
  expect(next.visualPhotos).toEqual(copy.visualPhotos);
  expect(next.visualRequirements).toBe(run.input.visualRequirements);
});
