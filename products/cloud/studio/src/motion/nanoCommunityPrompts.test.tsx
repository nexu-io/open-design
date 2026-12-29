// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { StudioCommunityShowcase } from './StudioCommunityShowcase';
import { NanoBananaModelHubView } from './NanoBananaModelHubView';
import { findModelHub } from './modelHubs';
import { aestheticTemplates } from './model-hubs/nano-banana-3/catalog.json';

const chunk = vi.hoisted(() => Promise.withResolvers<void>());
const requested = vi.hoisted(() => vi.fn());
vi.mock('./model-hubs/nano-banana-3/prompts.zh-CN.json', async importOriginal => {
  requested();
  await chunk.promise;
  const source = await importOriginal<{ default: Record<string, string> }>();
  const prompts = { ...source.default };
  delete prompts['nb3-044'];
  return { default: prompts };
});
vi.mock('./AccountSettings', () => ({ useAccountSummary: () => ({ account: null, refresh: vi.fn() }) }));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const camera = 'nb3-084';
const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
const card = (id: string) => button(`[data-template-id="${id}"] .om-hub-showcase-cta`);
const detail = () => document.querySelector<HTMLTextAreaElement>('.om-hub-lightbox-prompt')!;

it('only loads Chinese image prompts on demand and honors the latest click during loading', async () => {
  const onRemix = vi.fn();
  const render = (locale: 'en' | 'ja' | 'zh-CN', modality: 'image' | 'video') => act(async () => {
    root.render(<I18nProvider key={locale} initialLocale={locale}>
      <StudioCommunityShowcase modality={modality} selectedHubId={null} onSelectHub={vi.fn()} onRemix={onRemix} />
    </I18nProvider>);
  });
  for (const locale of ['en', 'ja'] as const) {
    await render(locale, 'image');
    await act(async () => card(camera).click());
    expect(onRemix.mock.lastCall?.[1]).toBe(aestheticTemplates.find(item => item.id === camera)!.prompt);
  }
  await render('zh-CN', 'video');
  await vi.dynamicImportSettled();
  expect(requested).not.toHaveBeenCalled();
  onRemix.mockClear();
  await render('zh-CN', 'image');
  await act(async () => {
    card('nb3-059').click();
    card(camera).click();
  });
  expect(onRemix).not.toHaveBeenCalled();
  await act(async () => {
    chunk.resolve();
    await vi.waitFor(() => expect(onRemix).toHaveBeenCalledTimes(1));
  });
  expect(onRemix).toHaveBeenCalledTimes(1);
  const [item, prompt, hubId, , meta] = onRemix.mock.calls[0];
  expect(prompt).toContain('两台银色便携数码相机');
  expect(item).toMatchObject({ id: camera, prompt });
  expect(hubId).toBe('nano-banana-3');
  expect(meta.promptEdited).toBe(false);

  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await act(async () => button(`[data-template-id="${camera}"] .om-hub-showcase-open`).click());
  expect(detail().value).toBe(prompt);
  await act(async () => button('.om-hub-lightbox-copy').click());
  expect(write).toHaveBeenCalledWith(prompt);
  await act(async () => button('.om-hub-lightbox-cta').click());
  expect(onRemix.mock.lastCall?.[1]).toBe(prompt);
  expect(onRemix.mock.lastCall?.[4]).toMatchObject({ area: 'detail', promptEdited: false });

  await act(async () => card('nb3-044').click());
  expect(onRemix.mock.lastCall?.[1]).toBe(aestheticTemplates.find(item => item.id === 'nb3-044')!.prompt);
  await act(async () => button(`[data-template-id="${camera}"] .om-hub-showcase-open`).click());
  const edited = prompt + ' RAW';
  await act(async () => {
    const field = detail();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, edited);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => button('.om-hub-lightbox-copy').click());
  expect(write).toHaveBeenLastCalledWith(edited);
  await act(async () => button('.om-hub-lightbox-cta').click());
  expect(onRemix.mock.lastCall?.[1]).toBe(edited);
  expect(onRemix.mock.lastCall?.[4]).toMatchObject({ area: 'detail', promptEdited: true });
});

it('uses the same translated text for the dedicated model gallery, copy and draft', async () => {
  const launch = vi.fn();
  chunk.resolve();
  await act(async () => root.render(<I18nProvider initialLocale="zh-CN">
    <NanoBananaModelHubView hub={findModelHub('nano-banana-3')!} onLaunchDraft={launch} />
  </I18nProvider>));
  await act(async () => {
    button('.om-hub-showcase-open').click();
    await import('./model-hubs/nano-banana-3/prompts.zh-CN.json');
  });
  const prompt = detail().value;
  expect(prompt).toMatch(/\p{Script=Han}/u);
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await act(async () => button('.om-hub-lightbox-copy').click());
  expect(write).toHaveBeenCalledWith(prompt);
  await act(async () => button('.om-hub-lightbox-cta').click());
  expect(launch.mock.lastCall?.[1]).toMatchObject({ prompt, guideExample: { prompt } });
});
