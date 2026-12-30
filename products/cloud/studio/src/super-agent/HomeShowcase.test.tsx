// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ensureLocaleNamespaces, I18nProvider } from '../i18n/I18n';
import { AdsPhotoHandoff } from '../scenario/AdsPhotoHandoff';
import HomeShowcase from './HomeShowcase';

it.each([
  ['en', 'Upload product image', 'Open Short Drama Studio', 'Pick a template', 'Create a set of ads', 'Help me design'],
  ['es', 'Subir foto', 'Abrir el estudio de miniseries', 'Elegir plantilla', 'Crea varios anuncios', 'Ayúdame a diseñar'],
  ['zh-CN', '上传商品图', '进入短剧工作室', '挑个模版', '参考这条广告', '帮我设计'],
] as const)('localizes the Create controls and editable drafts in %s', async (locale, upload, drama, motion, ad, app) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const remix = vi.fn();
  const prototype = vi.fn();
  try {
    await ensureLocaleNamespaces(locale, ['core', 'super-agent']);
    await act(async () => root.render(
      <I18nProvider initialLocale={locale}>
        <AdsPhotoHandoff.Provider value={vi.fn()}>
          <HomeShowcase active={false} onPrototype={prototype} onMotionRemix={remix} />
        </AdsPhotoHandoff.Provider>
      </I18nProvider>,
    ));
    expect(host.querySelector('.showcase-row .showcase-upload')?.textContent).toBe(upload);
    expect(host.querySelector('.drama-copy b')?.textContent).toBe(drama);
    expect(host.querySelector('.om-motion-gallery a')?.textContent).toBe(motion);
    await act(async () => {
      host.querySelector<HTMLButtonElement>('.motion-remix')!.click();
      host.querySelector<HTMLButtonElement>('.prototype-showcase .showcase-upload')!.click();
    });
    expect(remix.mock.calls[0][0].prompt).toContain(ad);
    expect(prototype.mock.calls[0][0]).toContain(app);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
