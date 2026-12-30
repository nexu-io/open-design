// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Model } from '../../../shared/gateway';
import { I18nProvider, translate } from '../i18n/I18n';
import { assetRequest } from '../motion/assetClient';
import { analyzeDraft, draftRunItem } from './dramaAdHelpers';
import { copyRunDraft, visualWarning } from './dramaProduction';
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

function assets(missing: string, status: number) {
  vi.mocked(assetRequest).mockImplementation(async ({ assetId, versionId }) => {
    if (assetId === missing && status) throw Object.assign(new Error('Missing asset'), { status });
    return { asset: { id: assetId, modality: 'image', versions: assetId === missing ? []
      : [{ id: versionId, mimeType: 'image/jpeg', bytes: 100 }] } };
  });
}

it.each([404, 0])('keeps an unavailable scene source numbered behind its fixed scene (status %i)', async status => {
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

it('does not mask active inputs, legacy cast photos or other request failures', async () => {
  for (const name of ['cast', 'product', 'fixed']) {
    assets(name, 404);
    await expect(copyRunDraft(run, t)).rejects.toMatchObject({ status: 404 });
  }
  assets('source', 404);
  for (const change of [{ visualReferenceTargets: undefined }, { sceneReference: undefined, generateScene: true }]) {
    await expect(copyRunDraft({ ...run, input: { ...run.input, ...change } }, t)).rejects.toMatchObject({ status: 404 });
  }
  assets('source', 503);
  await expect(copyRunDraft(run, t)).rejects.toMatchObject({ status: 503 });
});
