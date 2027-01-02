// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { AdsHeroKitStage, KIT_CASES } from './AdsHeroKitStage';
import { ScenarioHub } from './ScenarioHub';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe('AdsHeroKitStage media loading & poster guardrails', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('pairs every hero showcase video with a non-empty poster URL', () => {
    expect(KIT_CASES.length).toBeGreaterThanOrEqual(3);
    for (const item of KIT_CASES) {
      if (item.video) {
        expect(item.videoPoster, `${item.id} video must define videoPoster`).toMatch(/^https:\/\/r\.open-design\.ai\/files\/[a-f0-9]+$/);
      }
      if (item.pdpVideo) {
        expect(item.pdpPoster, `${item.id} pdpVideo must define pdpPoster`).toMatch(/^https:\/\/r\.open-design\.ai\/files\/[a-f0-9]+$/);
      }
    }
  });

  it('renders active Case 1 with poster, metadata video preload, and high-priority async hero images', async () => {
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <AdsHeroKitStage active />
        </I18nProvider>,
      );
    });

    const video = container.querySelector('video');
    expect(video).toBeTruthy();
    expect(video?.getAttribute('poster')).toBe(KIT_CASES[0].videoPoster);
    expect(video?.getAttribute('preload')).toBe('metadata');
    expect(playSpy).toHaveBeenCalled();

    const stageImages = [...container.querySelectorAll('.om-kit-inner img')];
    expect(stageImages.length).toBeGreaterThanOrEqual(6);
    for (const img of stageImages) {
      expect(img.getAttribute('decoding')).toBe('async');
      expect(img.getAttribute('fetchpriority')).toBe('high');
    }

    // Deactivating the stage must pause playback and avoid preload="auto"
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <AdsHeroKitStage active={false} />
        </I18nProvider>,
      );
    });

    const inactiveVideo = container.querySelector('video');
    expect(inactiveVideo?.getAttribute('preload')).toBe('none');
    expect(pauseSpy).toHaveBeenCalled();
  });

  it('does not spin requestAnimationFrame auto-cycle while inactive', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame');

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <AdsHeroKitStage active={false} />
        </I18nProvider>,
      );
    });

    expect(rafSpy).not.toHaveBeenCalled();
  });

  it('declares dns-prefetch and preconnect for r.open-design.ai in studio/index.html', () => {
    const html = readFileSync(resolve(process.cwd(), 'studio/index.html'), 'utf8');
    expect(html).toContain('<link rel="dns-prefetch" href="https://r.open-design.ai" />');
    expect(html).toMatch(/<link rel="preconnect" href="https:\/\/r\.open-design\.ai" crossorigin\s*\/?>/);
  });

  it('keeps expanded hero kit cards free of heavy dark shadow bleed, persistent filter layers, and width-driven CLS (OPEND-10332)', () => {
    const css = readFileSync(resolve(process.cwd(), 'studio/src/scenario/scenarioSumeHub.css'), 'utf8');
    expect(css).toContain('.om-kit-stage[data-phase="expanded"] .om-kit-media-box');
    expect(css).not.toMatch(/\.om-kit-stage\[data-phase="expanded"\][^{]*\{[^}]*filter:\s*brightness\(1\)/);
    expect(css).not.toMatch(/\.om-kit-media-box[^{]*\{[^}]*0 28px 60px -22px/);
    expect(css).not.toMatch(/will-change:\s*width/);
    expect(css).toMatch(/\.om-kit-stage\s*\{[^}]*width:\s*912px/);
    expect(css).toContain('.om-kit-stage::before');
    expect(css).toContain('.om-kit-stage::after');

    const composerSrc = readFileSync(resolve(process.cwd(), 'studio/src/scenario/AdsHeroComposer.tsx'), 'utf8');
    expect(composerSrc).not.toContain('<Suspense fallback={null}>');
    expect(composerSrc).toContain('om-sume-model-picker-placeholder');
  });

  it('renders ScenarioHub with a hero video poster and lazy below-the-fold template images', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ runs: [], nextOffset: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ScenarioHub
            category={null}
            active
            onCategory={vi.fn()}
            onOpenScenario={vi.fn()}
            onExplore={vi.fn()}
          />
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const heroVideo = container.querySelector('.om-kit-stage video');
    expect(heroVideo?.getAttribute('poster')).toMatch(/^https:\/\/r\.open-design\.ai\/files\/[a-f0-9]+$/);
    const templateImages = [...container.querySelectorAll('.om-ads-justified-rows img')];
    expect(templateImages.length).toBeGreaterThan(0);
    expect(templateImages.every(img => img.getAttribute('loading') === 'lazy')).toBe(true);
  });
});
