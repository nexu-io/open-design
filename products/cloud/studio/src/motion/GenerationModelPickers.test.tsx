// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { Model } from '../../../shared/gateway';
import { I18nProvider } from '../i18n/I18n';
import { CreationModelPicker } from './GenerationModelPickers';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const videoModels: Model[] = [
  'Seedance 2.0', 'Kling 4.5 Preview', 'PixVerse V7', 'Wan 2.7', 'HappyWan', 'MiniMax H3', 'Veo 3.1',
].map(label => {
  const modelId = label.toLowerCase().replaceAll(' ', '-');
  return { id: 'opendesign:' + modelId, modelId, label, provider: 'opendesign', modality: 'video', mode: 'text-to-video', source: 'live' };
});

async function openPicker(layout: 'default' | 'video-hero') {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  await act(async () => root.render(<I18nProvider initialLocale="en">
    <CreationModelPicker models={videoModels} selected={videoModels[0]} layout={layout}
      providers={[{ id: 'opendesign', label: 'OpenDesign', available: true, configured: true, enabled: true,
        credentialSource: 'environment', verification: 'verified', reason: 'Test catalog' }]}
      hideProvider modelHeading="Model" disabled={false} onChoose={vi.fn()} />
  </I18nProvider>));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Generation model"]')!.click());
}

it.each(['default', 'video-hero'] as const)('filters a long %s model list with one search field', async layout => {
  await openPicker(layout);
  const inputs = document.querySelectorAll<HTMLInputElement>('.om-picker-popover input');
  expect(inputs).toHaveLength(1);
  expect(inputs[0].getAttribute('aria-label')).toBe('Search models');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(inputs[0], 'PixVerse');
    inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
  });
  const options = document.querySelectorAll('.om-picker-popover [role="option"]');
  expect(options).toHaveLength(1);
  expect(options[0].textContent).toContain('PixVerse V7');
});

it('adapts monochrome provider fallbacks without inverting color model artwork', async () => {
  await openPicker('video-hero');
  const rows = [...document.querySelectorAll('.om-picker-popover [role="option"]')];
  const mark = (name: string) => rows.find(row => row.textContent?.includes(name))!
    .querySelector('.om-provider-avatar[data-mark="true"]')!;
  for (const label of ['Kling 4.5 Preview', 'PixVerse V7']) {
    expect(mark(label).getAttribute('data-monochrome')).toBe('true');
  }
  expect(mark('Seedance').hasAttribute('data-monochrome')).toBe(false);
});
