// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { ModelSwitcher } from './ModelSwitcher';
import { I18nProvider } from '../i18n/I18n';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it('keeps the model picker open after a failed selection and only retries on another click', async () => {
  let fail = true;
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'PUT'
    ? Response.json(fail ? { error: 'Provider unavailable' } : {}, { status: fail ? 503 : 200 })
    : Response.json({ providers: [{ id: 'codex', label: 'Codex', protocol: 'agent', available: true }],
      models: [{ id: 'codex/image', modelId: 'image', label: 'Fixture image', kind: 'image', enabled: true, provider: 'codex' }], defaults: {} }));
  vi.stubGlobal('fetch', fetcher);
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const choose = () => [...document.querySelectorAll<HTMLButtonElement>('.om-model-choice-list button')][0];
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en"><ModelSwitcher openSettings={() => {}} /></I18nProvider>));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Select model"]')!.click());
    await act(async () => choose().click());
    expect(choose().disabled).toBe(false);
    expect(document.querySelector('.motion-feedback-layer [role=alert]')?.textContent).toContain('Action not completed. Please try again.');
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
    fail = false;
    await act(async () => choose().click());
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(2);
    expect(document.querySelector('.om-model-choice-list')).toBeNull();
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it('hides the Model gateway footer button when openSettings is omitted', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    providers: [{ id: 'opendesign', label: 'OpenDesign', protocol: 'account', available: true }],
    models: [{ id: 'opendesign:image', modelId: 'image', label: 'Image Pro', kind: 'image', enabled: true, provider: 'opendesign' }],
    defaults: {},
  })));
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en"><ModelSwitcher capability="image" /></I18nProvider>));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Select model"]')!.click());
    expect(document.querySelector('.om-selection-footer')).toBeNull();
    expect(document.body.textContent).not.toContain('Model settings');
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it('resets a cloud default through the gateway while keeping the other media defaults', async () => {
  setCachedCloudDisklessMode(true);
  const defaults = { image: 'fixture:image', video: 'fixture:video', audio: 'fixture:audio' };
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/motion-api/models/catalog') return Response.json({ defaults, models: [], mode: 'mock' });
    return Response.json({});
  });
  vi.stubGlobal('fetch', fetcher);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en"><ModelSwitcher capability="image" /></I18nProvider>));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Select model"]')!.click());
    const actions = document.querySelectorAll<HTMLButtonElement>('.om-selection-footer button');
    expect([...actions].map(button => button.textContent)).toEqual(['Reset default']);
    await act(async () => actions[0].click());
    expect(fetcher).toHaveBeenCalledWith('/motion-api/models/defaults', expect.objectContaining({
      method: 'PUT', body: JSON.stringify({ video: defaults.video, audio: defaults.audio }),
    }));
  } finally {
    act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); setCachedCloudDisklessMode(null);
  }
});
