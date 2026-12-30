// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Model } from '../../../shared/gateway';
import { I18nProvider } from '../i18n/I18n';
import { DramaImageReview } from './DramaImageReview';
import { DramaQuoteContext } from './dramaQuoteContext';
import { makeSampleRun } from './workflowAppRun.fixture';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const image: Model = {
  modelId: 'image', id: 'opendesign:image', label: 'Still', provider: 'opendesign', source: 'live',
  mode: 'text-to-image', modality: 'image', maxInputImages: 3, supportsImageReference: true,
};
const video: Model = {
  modelId: 'video', id: 'opendesign:video', label: 'Saved model', provider: 'opendesign', source: 'live',
  mode: 'text-to-video', modality: 'video', maxInputImages: 3,
  nativeOptions: { durations: [5, 8], ratios: ['9:16'], image_roles: ['reference'] },
};
const context = { scope: 'me', workspaceId: 'test', videoModels: [video], imageModels: [image] };
const scene = { assetId: 'room', versionId: '3' };
const product = { assetId: 'box', versionId: '2' };
const base = makeSampleRun();
const run = makeSampleRun({
  input: { ...base.input, imageModel: image.modelId, videoModel: video.id, sceneReference: scene, productReference: product },
  state: { ...base.state,
    turnaround: { ...base.state.turnaround!, assetId: 'cast', versionId: '4' },
    scene: { ...scene, prompt: 'Room', version: 3, status: 'succeeded' },
  },
});
const confirm = vi.fn();
const edit = vi.fn(async () => true);
const price = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
  const { items } = JSON.parse(String(init?.body));
  return Response.json({ estimates: items.map(({ id, inputImages, durationSec }: {
    id: string; inputImages: number; durationSec?: number;
  }) => ({
    id, batchCount: 1, costUsd: durationSec ? durationSec * 0.02 : 0.03 + inputImages * 0.01, exact: false, waived: false,
  })) });
});
const order = (index: number) => JSON.parse(String(price.mock.calls[index][1]?.body)).items;
const button = (name: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.includes(name))!;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(350); });
let root: Root;
let container: HTMLElement;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubGlobal('fetch', price);
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await act(async () => root.render(
    <I18nProvider><DramaQuoteContext.Provider value={context}>
      <DramaImageReview run={run} imageModel={image} onConfirm={confirm} onEdit={edit} preview={vi.fn()} />
    </DramaQuoteContext.Provider></I18nProvider>,
  ));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('quotes only videos after image approval, using the saved durations, references and model', async () => {
  await act(async () => button('Confirm & render').click());
  expect(button('Confirm and generate').disabled).toBe(true);
  await settle();
  expect(order(0)).toHaveLength(2);
  expect(order(0)).toContainEqual(expect.objectContaining({ model: 'video', durationSec: 8, inputImages: 3 }));
  expect(dialog().textContent).toContain('Est. $0.26');
  expect(confirm).not.toHaveBeenCalled();
  await act(async () => button('Confirm and generate').click());
  expect(confirm).toHaveBeenCalledExactlyOnceWith(run);
  expect(edit).not.toHaveBeenCalled();
});

it('reprices an edit with the current sheet and product, then a regeneration with just the product', async () => {
  await settle();
  await act(async () => button('Adjust or regenerate').click());
  const note = dialog().querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note, 'Keep the coat.');
    note.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(button('Confirm and generate').disabled).toBe(true);
  await settle();
  expect(order(1)).toEqual([expect.objectContaining({ model: 'image', inputImages: 2 })]);
  expect(note.value).toBe('Keep the coat.');
  expect(dialog().textContent).toContain('Est. $0.05');
  await act(async () => button('Regenerate image').click());
  expect(dialog().textContent).not.toContain('$0.05');
  await settle();
  expect(order(2)).toEqual([expect.objectContaining({ model: 'image', inputImages: 1 })]);
  expect(dialog().textContent).toContain('Est. $0.04');
  expect(edit).not.toHaveBeenCalled();
  await act(async () => button('Confirm and generate').click());
  expect(edit).toHaveBeenCalledExactlyOnceWith(run, expect.objectContaining({ action: 'regenerate', mode: 'regenerate' }));
  expect(confirm).not.toHaveBeenCalled();
});
