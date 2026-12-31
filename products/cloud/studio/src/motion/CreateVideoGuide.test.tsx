// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { CreateVideoGuide, resolveVideoGuideLayout } from './CreateVideoGuide';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe('CreateVideoGuide responsive layout & prompt delivery', () => {
  let host: HTMLDivElement;
  let root: Root;
  let resizeCallback: ResizeObserverCallback | null = null;
  let galleryWidth = 1200;
  let galleryHeight = 720;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    resizeCallback = null;
    galleryWidth = 1200;
    galleryHeight = 720;
    host = document.createElement('div');
    Object.defineProperty(host, 'clientWidth', { configurable: true, get: () => galleryWidth });
    Object.defineProperty(host, 'clientHeight', { configurable: true, get: () => galleryHeight });
    document.body.appendChild(host);
    root = createRoot(host);

    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('classifies short galleries inside tall windows as scrollable stack layouts', () => {
    expect(resolveVideoGuideLayout(626, 300)).toEqual({ layout: 'stack', compact: false });
    expect(resolveVideoGuideLayout(1100, 350)).toEqual({ layout: 'stack', compact: false });
    expect(resolveVideoGuideLayout(750, 400)).toEqual({ layout: 'stack', compact: false });
    expect(resolveVideoGuideLayout(625, 600)).toEqual({ layout: 'stack', compact: false });
    expect(resolveVideoGuideLayout(1100, 450)).toEqual({ layout: 'fit', compact: true });
    expect(resolveVideoGuideLayout(1200, 720)).toEqual({ layout: 'fit', compact: false });
  });

  it.each([
    [626, 300, 'stack', 'false'],
    [1100, 350, 'stack', 'false'],
    [1100, 450, 'fit', 'true'],
    [1200, 720, 'fit', 'false'],
  ] as const)(
    'applies %ix%i gallery dimensions and delivers the example prompt on click',
    async (width, height, expectedLayout, expectedCompact) => {
      galleryWidth = width;
      galleryHeight = height;
      const onPrompt = vi.fn();

      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <CreateVideoGuide active onPrompt={onPrompt} />
          </I18nProvider>,
        );
      });

      const section = host.querySelector('section')!;
      expect(section.dataset.guideLayout).toBe(expectedLayout);
      expect(section.dataset.guideCompact).toBe(expectedCompact);
      expect(section.style.getPropertyValue('--guide-vh')).toBe(`${height}px`);

      const button = host.querySelector('button')!;
      expect(button.textContent).toContain('Recreate this shot');
      await act(async () => {
        button.click();
      });
      expect(onPrompt).toHaveBeenCalledOnce();
      expect(onPrompt.mock.calls[0][0]).toContain('@Character reference');
      expect(onPrompt.mock.calls[0][0]).toContain('@Scene reference');
    },
  );

  it('subtracts gallery padding so a 650x450 padded container classifies as stack instead of hybrid fit', async () => {
    galleryWidth = 650;
    galleryHeight = 450;
    host.style.padding = '12px 24px 24px';
    const onPrompt = vi.fn();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <CreateVideoGuide active onPrompt={onPrompt} />
        </I18nProvider>,
      );
    });

    const section = host.querySelector('section')!;
    // Content box is 602x414 (650 - 48, 450 - 36) -> matches @container content-box width <= 625.
    expect(section.dataset.guideLayout).toBe('stack');
    expect(section.dataset.guideCompact).toBe('false');
    expect(section.style.getPropertyValue('--guide-vh')).toBe('414px');
  });

  it('switches from fit to stack when ResizeObserver reports a shorter gallery height', async () => {
    const onPrompt = vi.fn();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <CreateVideoGuide active onPrompt={onPrompt} />
        </I18nProvider>,
      );
    });

    const section = host.querySelector('section')!;
    expect(section.dataset.guideLayout).toBe('fit');

    galleryWidth = 1100;
    galleryHeight = 350;
    await act(async () => {
      resizeCallback?.([], {} as ResizeObserver);
    });
    expect(section.dataset.guideLayout).toBe('stack');
    expect(section.style.getPropertyValue('--guide-vh')).toBe('350px');
  });
});
