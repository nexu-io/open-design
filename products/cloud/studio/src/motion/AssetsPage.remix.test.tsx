// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { readStudioUrlPrefill } from './studioUrlPrefill';
import { AssetsPage } from './AssetsPage';
import type { AssetComposer } from './AssetComposer';

vi.mock('./AssetComposer', () => ({
  AssetComposer: ({ setDraft }: ComponentProps<typeof AssetComposer>) => (
    <input aria-label="Creation draft" onChange={event => {
      const prompt = event.currentTarget.value;
      setDraft(current => ({ ...current, prompt }));
    }} />
  ),
}));
vi.mock('./assetClient', () => ({ assetRequest: async () => ({ jobs: [], assets: [], total: 0, nextOffset: null }) }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: async () => ({}) }));

it.each([false, true])('applies delayed Remix only before the user edits the prompt (edited: %s)', async edited => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { guestMediaCatalog } = await import('./guestMediaCatalog');
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const original = window.location.href;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const url = '/studio/cinema/text-to-video?tab=community&hub=seedance-2-6';
  const remember = vi.fn();
  const destination = mediaEditorDestination('text-to-video', 'opendesign:doubao-seedance-2-6-261215');
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  const renderCatalog = async (ready: boolean) => {
    await act(async () => root.render(<AssetsPage active studio={{
      destination, draftKey: 'cinema/text-to-video', initialTab: 'community', communityHub: 'seedance-2-6',
      initialDraft: { modality: 'video', prompt: 'prior draft', references: [] },
      catalog: { catalog: ready ? guestMediaCatalog : undefined, failed: false, retry: vi.fn() },
      remember, chooseModel: vi.fn(), onSelectStudioTab: vi.fn(),
    }} />));
    await act(async () => { await vi.dynamicImportSettled(); });
  };
  try {
    window.history.replaceState(null, '', url + '&remix=sd26-hfl-532&prompt=Ignored&ratio=9%3A16&aspect=4%3A3&duration=7s');
    await renderCatalog(false);
    expect(container.querySelector('.om-assets-page')?.getAttribute('data-mobile-view')).toBe('library');
    if (edited) {
      const input = container.querySelector<HTMLInputElement>('[aria-label="Creation draft"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'my edit');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(remember.mock.lastCall?.[0].prompt).toBe('my edit');
    }
    await renderCatalog(true);
    if (edited) expect(remember.mock.lastCall?.[0].prompt).toBe('my edit');
    else expect(remember.mock.lastCall?.[0].source?.templateId).toBe('sd26-hfl-532');
    window.history.pushState(null, '', '/assets');
    const returned = new Promise<void>(resolve => window.addEventListener('popstate', () => resolve(), { once: true }));
    window.history.back();
    await returned;
    expect(readStudioUrlPrefill(new URLSearchParams(window.location.search), 'video')).toBeNull();
    expect(window.location.pathname + window.location.search).toBe(url);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', original);
  }
});
