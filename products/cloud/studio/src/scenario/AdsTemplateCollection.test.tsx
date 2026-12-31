// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { AdsTemplateCollection } from './AdsTemplateCollection';
import { KIT_INDUSTRY_OPTIONS } from './adsKitStyleCatalog';
import { tiktokUgcVideoTemplates } from './tiktokUgcVideoTemplates';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const EXPECTED_PINNED_UGC_IDS = tiktokUgcVideoTemplates
  .filter(item => item.ugcTrack === 'ugc')
  .map(item => item.id);

const EXPECTED_PINNED_TIKTOK_IDS = tiktokUgcVideoTemplates
  .filter(item => item.ugcTrack === 'tiktok')
  .map(item => item.id);

describe('AdsTemplateCollection All tab ordering', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('pins UGC and TikTok vertical video templates as Rows 1-2 in All without duplicates', async () => {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <AdsTemplateCollection active onSelectSkill={vi.fn()} />
        </I18nProvider>,
      );
    });

    const rows = [...container.querySelectorAll('.om-ads-justified-row')];
    expect(rows.length).toBeGreaterThanOrEqual(3);

    const row1Ids = [...rows[0].querySelectorAll<HTMLElement>('[data-curated-template]')].map(
      el => el.dataset.curatedTemplate,
    );
    expect(row1Ids).toEqual(EXPECTED_PINNED_UGC_IDS);
    expect(rows[0].querySelector('.om-ads-justified-spacer')).toBeNull();

    const row2Ids = [...rows[1].querySelectorAll<HTMLElement>('[data-curated-template]')].map(
      el => el.dataset.curatedTemplate,
    );
    expect(row2Ids).toEqual(EXPECTED_PINNED_TIKTOK_IDS);
    expect(rows[1].querySelector('.om-ads-justified-spacer')).toBeNull();

    const row3Ids = [...rows[2].querySelectorAll<HTMLElement>('[data-curated-template]')].map(
      el => el.dataset.curatedTemplate,
    );
    expect(row3Ids).toEqual([
      'mp-prod-coral-cleanser',
      'mp-prod-cobalt-electrolyte',
      'mp-land-barrier-pdp',
    ]);

    const allCuratedIds = [...container.querySelectorAll<HTMLElement>('[data-curated-template]')].map(
      el => el.dataset.curatedTemplate,
    );
    expect(new Set(allCuratedIds).size).toBe(allCuratedIds.length);
  });

  it('keeps pinned UGC and TikTok rows intact when switching tabs and back to All', async () => {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <AdsTemplateCollection active onSelectSkill={vi.fn()} />
        </I18nProvider>,
      );
    });

    const tabButtons = [...container.querySelectorAll<HTMLButtonElement>('.om-ads-collection-tabs button')];
    const allBtn = tabButtons[0];
    const ugcBtn = tabButtons[1];
    const tiktokBtn = tabButtons[2];
    expect(allBtn).toBeTruthy();
    expect(ugcBtn).toBeTruthy();
    expect(tiktokBtn).toBeTruthy();

    await act(async () => {
      ugcBtn.click();
    });
    const ugcRow1Ids = [
      ...container.querySelectorAll('.om-ads-justified-row')[0].querySelectorAll<HTMLElement>('[data-curated-template]'),
    ].map(el => el.dataset.curatedTemplate);
    expect(ugcRow1Ids).toEqual(EXPECTED_PINNED_UGC_IDS);

    await act(async () => {
      tiktokBtn.click();
    });
    const tiktokRow1Ids = [
      ...container.querySelectorAll('.om-ads-justified-row')[0].querySelectorAll<HTMLElement>('[data-curated-template]'),
    ].map(el => el.dataset.curatedTemplate);
    expect(tiktokRow1Ids).toEqual(EXPECTED_PINNED_TIKTOK_IDS);

    await act(async () => {
      allBtn.click();
    });
    const allRows = [...container.querySelectorAll('.om-ads-justified-row')];
    expect(
      [...allRows[0].querySelectorAll<HTMLElement>('[data-curated-template]')].map(el => el.dataset.curatedTemplate),
    ).toEqual(EXPECTED_PINNED_UGC_IDS);
    expect(
      [...allRows[1].querySelectorAll<HTMLElement>('[data-curated-template]')].map(el => el.dataset.curatedTemplate),
    ).toEqual(EXPECTED_PINNED_TIKTOK_IDS);
  });

  it('omits Wellness & Home from industry filter options', () => {
    expect(KIT_INDUSTRY_OPTIONS.map(opt => opt.id)).toEqual(['all', 'beauty', 'tech', 'food', 'fashion']);
    expect(KIT_INDUSTRY_OPTIONS.some(opt => opt.labelKey === 'Wellness & Home')).toBe(false);
  });

  it('caps concurrent video previews to 2 and preserves hovered card priority when focus moves away via Tab', async () => {
    const observed = new Map<Element, IntersectionObserverCallback>();
    class MockIntersectionObserver {
      callback: IntersectionObserverCallback;
      constructor(cb: IntersectionObserverCallback) {
        this.callback = cb;
      }
      observe(el: Element) {
        observed.set(el, this.callback);
      }
      unobserve(el: Element) {
        observed.delete(el);
      }
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);

    try {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="zh-CN">
            <AdsTemplateCollection active onSelectSkill={vi.fn()} />
          </I18nProvider>,
        );
      });

      const videoCards = [...container.querySelectorAll<HTMLElement>('[data-curated-template][data-has-video="true"]')];
      expect(videoCards.length).toBeGreaterThanOrEqual(8);

      // Mark all video cards visible in the viewport simultaneously.
      await act(async () => {
        for (const el of videoCards) {
          const cb = observed.get(el);
          cb?.([{ target: el, isIntersecting: true } as unknown as IntersectionObserverEntry], {} as unknown as IntersectionObserver);
        }
      });

      expect(container.querySelectorAll('video')).toHaveLength(2);

      // Hover AND focus the 8th video card (index 7); it should preempt an ambient slot while keeping total <= 2.
      const card8 = videoCards[7];
      await act(async () => {
        card8.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        card8.focus();
      });
      expect(card8.querySelector('video')).not.toBeNull();
      expect(container.querySelectorAll('video')).toHaveLength(2);

      // Tab away (blur card 8 while pointer remains hovered): card 8 must keep its video preview.
      await act(async () => {
        videoCards[8]?.focus() ?? card8.blur();
      });
      expect(card8.querySelector('video')).not.toBeNull();
      expect(container.querySelectorAll('video')).toHaveLength(2);

      // Once the pointer leaves card 8 as well, hover priority ends cleanly and cap stays at 2.
      await act(async () => {
        card8.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
      });
      expect(container.querySelectorAll('video')).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
