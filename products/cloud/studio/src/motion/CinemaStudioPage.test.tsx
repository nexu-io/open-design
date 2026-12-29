// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { CinemaStudioPage } from './CinemaStudioPage';
import { cinemaTemplates } from './cinemaTemplates';

describe('CinemaStudioPage', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    act(() => root?.unmount());
    vi.unstubAllGlobals();
    container?.remove();
    root = null;
    container = null;
  });

  it('stacks Cinema template card metadata vertically without the two-column gallery body grid', () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <I18nProvider initialLocale="zh-CN">
          <CinemaStudioPage onStart={vi.fn()} onTemplate={vi.fn()} />
        </I18nProvider>,
      );
    });

    const cards = [...container.querySelectorAll<HTMLButtonElement>('.om-cinema-template-card')];
    expect(cards).toHaveLength(cinemaTemplates.length);
    for (const card of cards) {
      const body = card.querySelector('.om-design-card-body');
      expect(body).toBeTruthy();
      expect(body?.classList.contains('om-design-gallery-body')).toBe(false);
      expect(body?.querySelector('.om-design-card-title')?.textContent?.trim()).toBeTruthy();
      expect(body?.querySelectorAll('.om-design-card-desc')).toHaveLength(2);
    }
  });
});
