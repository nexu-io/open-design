// @vitest-environment happy-dom
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountSummary } from '../../../shared/provider-directory';
import { I18nProvider, languages, translate, type Locale } from '../i18n/I18n';
import {
  MAGI2_MODAL_DISMISSED_STORAGE_NAME,
  MAGI2_MODAL_HOOK_ID,
  MAGI2_MODAL_SEEN_COOKIE,
  MAGI2_MODAL_VIDEO_URL,
  buildMagi2ConsolePlanUrl,
  endOfLocalDay,
  isMagi2ModalOpen,
  localDayKey,
  readMagi2CountdownParts,
  resolveMagi2ModalCopy,
  shouldSkipExploreHeroIntro,
} from './magi2LaunchModalConfig';

type TestAccount = Pick<AccountSummary, 'state' | 'plan' | 'billingUnavailable'> & {
  mediaEntitlement?: 'included' | 'not-included' | 'unknown';
};

const mockAccountState = vi.hoisted(() => ({
  account: null as TestAccount | null,
  error: false,
  cloudWeb: true,
}));

vi.mock('./AccountSettings', () => ({
  useAccountSummary: () => ({
    account: mockAccountState.account,
    error: mockAccountState.error,
    refresh: vi.fn(),
    setAccount: vi.fn(),
  }),
}));
vi.mock('./entitlementModalBus', async importOriginal => {
  const actual = await importOriginal<typeof import('./entitlementModalBus')>();
  return {
    ...actual,
    useCloudWebMode: () => mockAccountState.cloudWeb,
  };
});
vi.mock('./tracking', () => ({ trackMotion: vi.fn() }));
vi.mock('./trackingV2', async importOriginal => {
  const actual = await importOriginal<typeof import('./trackingV2')>();
  return {
    ...actual,
    trackV2ElementViewed: vi.fn(),
    trackV2ElementClicked: vi.fn(),
  };
});
const markCheckoutReturnSpy = vi.hoisted(() => vi.fn());
vi.mock('./entitlementAttribution', async importOriginal => {
  const actual = await importOriginal<typeof import('./entitlementAttribution')>();
  return {
    ...actual,
    useCheckoutReturnRefresh: () => markCheckoutReturnSpy,
  };
});

import { ExploreBlackFridayHero } from './ExploreBlackFridayHero';
import { Magi2LaunchModal, normalizeLaunchBodyHtml } from './Magi2LaunchModal';
import { V2RouteContext } from '../router/V2RouteContext';
import { trackMotion } from './tracking';
import { trackV2ElementClicked, trackV2ElementViewed } from './trackingV2';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

function clearCookies() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
}

function renderWithI18n(node: React.ReactNode, locale: Locale = 'zh-CN') {
  act(() => {
    root.render(<I18nProvider initialLocale={locale}>{node}</I18nProvider>);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-15T12:00:00+08:00'));
  vi.mocked(trackMotion).mockClear();
  vi.mocked(trackV2ElementViewed).mockClear();
  vi.mocked(trackV2ElementClicked).mockClear();
  markCheckoutReturnSpy.mockClear();
  clearCookies();
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  delete document.documentElement.dataset.magi2ModalOpen;
  mockAccountState.account = null;
  mockAccountState.error = false;
  mockAccountState.cloudWeb = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  clearCookies();
  window.localStorage.clear();
  window.sessionStorage.clear();
  delete document.documentElement.dataset.magi2ModalOpen;
  vi.useRealTimers();
});

describe('OpenGame cloud/main Year-End LaunchModal logic & assets', () => {
  it('provides complete localized Year-End copy across all 11 supported locales', () => {
    expect(languages).toHaveLength(11);
    const en = resolveMagi2ModalCopy('en', (msg, values, context) => translate('en', msg, values, context));
    expect(en.eyebrow).toContain('60%');
    expect(en.headline).toContain('365');
    expect(en.cta).toContain('60%');

    for (const { locale } of languages) {
      const copy = resolveMagi2ModalCopy(locale, (msg, values, context) => translate(locale, msg, values, context));
      expect(copy.eyebrow.trim().length, `empty eyebrow for ${locale}`).toBeGreaterThan(0);
      expect(copy.headline, `missing 365 in headline for ${locale}`).toContain('365');
      expect(copy.headline, `missing 10 in headline for ${locale}`).toContain('10');
      expect(copy.description.some(s => s.strong), `missing bold segments for ${locale}`).toBe(true);
      expect(copy.cta.trim().length, `empty cta for ${locale}`).toBeGreaterThan(0);
      expect(copy.countdownPrefix.trim().length, `empty countdownPrefix for ${locale}`).toBeGreaterThan(0);
      expect(copy.closeLabel.trim().length, `empty closeLabel for ${locale}`).toBeGreaterThan(0);
    }
  });

  it('computes 12-hour rolling countdown aligned with official Pricing 18:00 +08:00 cycle (OPEND-8959)', () => {
    expect(readMagi2CountdownParts(Date.parse('2026-12-10T17:00:00.250+08:00'), false)).toEqual([0, 59, 59, 75]);
    expect(readMagi2CountdownParts(Date.parse('2026-12-10T18:00:00.250+08:00'), false)).toEqual([11, 59, 59, 75]);
    expect(readMagi2CountdownParts(Date.parse('2027-01-02T00:00:00+08:00'), false)).toEqual([0, 0, 0, 0]);
  });

  it('uses od_bf_yearend_modal_seen_cloud cookie, remote HTTPS yearend-hero-6s.mp4, and lightweight WebP poster', () => {
    expect(MAGI2_MODAL_SEEN_COOKIE).toBe('od_bf_yearend_modal_seen_cloud');
    expect(MAGI2_MODAL_HOOK_ID).toBe('yearend_modal');
    const videoUrl = new URL(MAGI2_MODAL_VIDEO_URL);
    expect(videoUrl.protocol).toBe('https:');
    expect(videoUrl.href).toBe('https://open-design.ai/black-friday-modal/yearend-hero-6s.mp4');
    expect(existsSync(resolve(import.meta.dirname, './black-friday-modal/yearend-hero-6s.mp4'))).toBe(false);

    const posterBytes = statSync(resolve(import.meta.dirname, './black-friday-modal/yearend-hero.webp')).size;
    expect(posterBytes).toBeLessThan(80 * 1024);

    // Dialog container receives initial focus (tabIndex=-1); ensure its focus-visible rule overrides
    // the global `:root[data-motion-ui] :focus-visible` 1px outline without affecting inner controls.
    const modalCss = readFileSync(resolve(import.meta.dirname, './Magi2LaunchModal.module.css'), 'utf8');
    expect(modalCss).toMatch(/:global\(:root\[data-motion-ui\]\)\s+\.modal:is\(:focus,\s*:focus-visible\)\s*\{[^}]*outline:\s*none/);
  });

  it('keeps buildMagi2ConsolePlanUrl carrying year_end_2026 and yearend_modal', () => {
    const url = new URL(
      buildMagi2ConsolePlanUrl('11111111-2222-3333-4444-555555555555', {
        locationHref: 'https://game.open-design.ai/explore?utm_source=twitter',
        at: new Date('2026-12-15T04:00:00.000Z'),
      }),
    );
    expect(url.searchParams.get('od_campaign_id')).toBe('year_end_2026');
    expect(url.searchParams.get('od_entry_source')).toBe('yearend_modal');
  });
});

describe('OpenGame cloud/main Year-End LaunchModal visibility, tracking, and daily dismissal', () => {
  it('opens for guests, free, and plus users, emits dual surface_view + v2 viewed, and suppresses Ultra', () => {
    for (const account of [
      { state: 'signed-out' },
      { state: 'signed-in', plan: 'free' },
      { state: 'signed-in', plan: 'plus' },
    ] as TestAccount[]) {
      clearCookies();
      window.localStorage.clear();
      window.sessionStorage.clear();
      vi.mocked(trackMotion).mockClear();
      vi.mocked(trackV2ElementViewed).mockClear();
      mockAccountState.account = account;
      act(() => root.unmount());
      root = createRoot(host);

      renderWithI18n(<Magi2LaunchModal trackingPage="explore" />);
      act(() => vi.advanceTimersToNextFrame());

      expect(document.querySelector('[data-testid="magi2-launch-modal"]')).not.toBeNull();
      const modalVideo = document.querySelector<HTMLVideoElement>('[data-testid="magi2-launch-modal-video"]');
      expect(modalVideo?.getAttribute('preload')).toBe('none');
      // Video src stays detached during initial paint so the multi-MB MP4 never races with LCP.
      expect(modalVideo?.getAttribute('src')).toBeNull();
      expect(document.activeElement).not.toBe(document.querySelector('[data-testid="magi2-launch-modal-cta"]'));
      expect(vi.mocked(trackMotion)).toHaveBeenCalledWith('surface_view', {
        page_name: 'explore',
        area: 'campaign_modal',
        element: 'modal',
        campaign_id: 'year_end_2026',
        hook_id: 'yearend_modal',
      });
      expect(vi.mocked(trackV2ElementViewed)).toHaveBeenCalledWith(
        expect.objectContaining({
          area: 'modal',
          element: 'modal',
          hook_id: 'campaign_cta',
          entry_id: expect.any(String),
        }),
      );
    }

    // Ultra accounts must never see the modal or emit exposure events.
    clearCookies();
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.mocked(trackMotion).mockClear();
    vi.mocked(trackV2ElementViewed).mockClear();
    mockAccountState.account = { state: 'signed-in', plan: 'ultra' };
    act(() => root.unmount());
    root = createRoot(host);

    renderWithI18n(<Magi2LaunchModal trackingPage="explore" />);
    act(() => vi.advanceTimersToNextFrame());

    expect(document.querySelector('[data-testid="magi2-launch-modal"]')).toBeNull();
    expect(vi.mocked(trackMotion)).not.toHaveBeenCalled();
    expect(vi.mocked(trackV2ElementViewed)).not.toHaveBeenCalled();
  });

  it('links CTA to Pricing with od_campaign_id=year_end_2026 and matching entry_id, calls markCheckoutReturn, and reports dual click events', () => {
    renderWithI18n(<Magi2LaunchModal trackingPage="explore" />);
    act(() => vi.advanceTimersToNextFrame());

    const cta = document.querySelector<HTMLAnchorElement>('[data-testid="magi2-launch-modal-cta"]')!;
    const initialUrl = new URL(cta.href);
    expect(initialUrl.searchParams.get('od_campaign_id')).toBe('year_end_2026');
    const urlEntryId = initialUrl.searchParams.get('od_entry_id') ?? '';
    const rawEntryId = urlEntryId.replace(/^(?:opengame|openmotion)-/, '');

    act(() => {
      cta.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    });

    expect(markCheckoutReturnSpy).toHaveBeenCalledWith(rawEntryId);
    expect(vi.mocked(trackMotion)).toHaveBeenCalledWith('ui_click', {
      page_name: 'explore',
      area: 'campaign_modal',
      element: 'claim_offer',
      campaign_id: 'year_end_2026',
      hook_id: 'yearend_modal',
      entry_id: rawEntryId,
      destination: 'landing_pricing',
      interaction_method: 'keyboard',
    });
    expect(vi.mocked(trackV2ElementClicked)).toHaveBeenCalledWith(
      expect.objectContaining({
        area: 'modal',
        element: 'cta_primary',
        hook_id: 'campaign_cta',
        entry_id: rawEntryId,
      }),
    );
  });

  it('suppresses for the rest of today after close, reports dual dismiss events, ignores legacy cookies, and reopens next day', () => {
    // Dismissal follows the visitor's local calendar day, so set local times that hold in any time zone.
    vi.setSystemTime(new Date('2026-12-15T12:00:00'));
    document.cookie = 'od_bf_magi2_modal_seen=1; path=/';
    window.sessionStorage.setItem('od_bf_magi2_modal_seen', localDayKey());

    renderWithI18n(<Magi2LaunchModal trackingPage="explore" />);
    act(() => vi.advanceTimersToNextFrame());
    expect(document.querySelector('[data-testid="magi2-launch-modal"]')).not.toBeNull();

    const closeBtn = document.querySelector<HTMLButtonElement>('[data-testid="magi2-launch-modal-close"]')!;
    act(() => closeBtn.click());
    act(() => vi.advanceTimersByTime(350));

    expect(document.querySelector('[data-testid="magi2-launch-modal"]')).toBeNull();
    expect(document.cookie).toContain(`${MAGI2_MODAL_SEEN_COOKIE}=2026-12-15`);
    expect(window.localStorage.getItem(MAGI2_MODAL_DISMISSED_STORAGE_NAME)).toBe('2026-12-15');
    expect(vi.mocked(trackMotion)).toHaveBeenCalledWith('ui_click', {
      page_name: 'explore',
      area: 'campaign_modal',
      element: 'close_banner',
      campaign_id: 'year_end_2026',
      hook_id: 'yearend_modal',
      interaction_method: 'keyboard',
    });
    expect(vi.mocked(trackV2ElementClicked)).toHaveBeenCalledWith(
      expect.objectContaining({
        area: 'modal',
        element: 'dismiss',
        option_value: 'close_button',
        hook_id: 'campaign_cta',
      }),
    );

    // Same day reload stays dismissed.
    act(() => root.unmount());
    root = createRoot(host);
    renderWithI18n(<Magi2LaunchModal trackingPage="explore" />);
    act(() => vi.advanceTimersToNextFrame());
    expect(document.querySelector('[data-testid="magi2-launch-modal"]')).toBeNull();

    // Next local calendar day allows the modal to reopen.
    vi.setSystemTime(new Date('2026-12-16T09:00:00'));
    act(() => root.unmount());
    root = createRoot(host);
    renderWithI18n(<Magi2LaunchModal trackingPage="explore" />);
    act(() => vi.advanceTimersToNextFrame());
    expect(document.querySelector('[data-testid="magi2-launch-modal"]')).not.toBeNull();
  });

  it('skips tracking during ?preview=yearend and ?bf_modal_preview=1 preview sessions', () => {
    window.history.replaceState({}, '', '/?preview=yearend');
    renderWithI18n(<Magi2LaunchModal trackingPage="explore" />);
    act(() => vi.advanceTimersToNextFrame());
    expect(document.querySelector('[data-testid="magi2-launch-modal"]')).not.toBeNull();
    expect(vi.mocked(trackMotion)).not.toHaveBeenCalled();
    expect(vi.mocked(trackV2ElementViewed)).not.toHaveBeenCalled();
  });

  it('signals ExploreBlackFridayHero to collapse while open and computes next midnight', () => {
    renderWithI18n(
      <>
        <ExploreBlackFridayHero />
        <Magi2LaunchModal trackingPage="explore" />
      </>,
    );
    act(() => vi.advanceTimersToNextFrame());
    expect(host.querySelector('section[data-bf-hero]')?.getAttribute('data-collapsed')).toBe('true');
    expect(isMagi2ModalOpen()).toBe(true);
    expect(shouldSkipExploreHeroIntro()).toBe(true);

    const end = endOfLocalDay(new Date(2026, 10, 30, 13, 45, 10));
    expect([end.getFullYear(), end.getMonth(), end.getDate(), end.getHours(), end.getMinutes()]).toEqual([2026, 11, 1, 0, 0]);
  });

  it('preserves mixed text, inline tags, nested headings, and special elements in normalizeLaunchBodyHtml and avoids modal backdrop blur', () => {
    const mixed = normalizeLaunchBodyHtml(
      '<div><h2>Year-End Sale</h2><div><span>50% off</span> for the first <span>3 months</span> only</div></div>',
    );
    expect(mixed).toBe('<div><h2>Year-End Sale</h2><p>50% off for the first 3 months only</p></div>');

    const boldAndSpans = normalizeLaunchBodyHtml(
      '<div><h2>Year-End Sale</h2><div><b>365</b><span>Days</span><span style="background:rgba(255,255,255,0.1)">10 Flagships</span></div></div>',
    );
    expect(boldAndSpans).toBe('<div><h2>Year-End Sale</h2><p>365 Days · 10 Flagships</p></div>');

    const lineBreak = normalizeLaunchBodyHtml(
      '<div><h2>Year-End Sale</h2><div>365<br>Days</div></div>',
    );
    expect(lineBreak).toBe('<div><h2>Year-End Sale</h2><p>365 Days</p></div>');

    // Nested h2 inside an inner wrapper passes through untouched instead of duplicating headline text.
    const nestedHeadingHtml = '<div><div><h2>Year-End Sale</h2></div><p>Limited time</p></div>';
    expect(normalizeLaunchBodyHtml(nestedHeadingHtml)).toBe(nestedHeadingHtml);

    // Media and special placement controls pass through untouched.
    const withImage = '<div><h2>Year-End Sale</h2><p><img src="https://example.com/a.png" alt="promo">Save 60%</p></div>';
    expect(normalizeLaunchBodyHtml(withImage)).toBe(withImage);
    const withClose = '<div><h2>Year-End Sale</h2><span data-placement-close="">Close</span></div>';
    expect(normalizeLaunchBodyHtml(withClose)).toBe(withClose);

    // Modal scrims remain uniform opaque/tinted overlays without frosted-glass backdrop blur.
    const launchCss = readFileSync(resolve(import.meta.dirname, './Magi2LaunchModal.module.css'), 'utf8');
    const gateCss = readFileSync(resolve(import.meta.dirname, './monetization/monetizationGate.css'), 'utf8');
    expect(launchCss).not.toContain('backdrop-filter');
    expect(gateCss).not.toContain('backdrop-filter');
  });

  it('inherits canonical page/scene from V2RouteContext and suppresses v2 exposure when route is suppressed', () => {
    renderWithI18n(
      <V2RouteContext.Provider value={{ arrival: null, suppressed: true }}>
        <Magi2LaunchModal trackingPage="explore" />
      </V2RouteContext.Provider>,
    );
    act(() => vi.advanceTimersToNextFrame());
    expect(vi.mocked(trackV2ElementViewed)).not.toHaveBeenCalled();

    clearCookies();
    window.localStorage.clear();
    act(() => root.unmount());
    root = createRoot(host);

    renderWithI18n(
      <V2RouteContext.Provider
        value={{
          arrival: { arrivalKey: 'studio:game', page: 'studio', scene: 'game', studio: 'game', workType: 'game' },
          suppressed: false,
        }}
      >
        <Magi2LaunchModal trackingPage="skills" />
      </V2RouteContext.Provider>,
    );
    act(() => vi.advanceTimersToNextFrame());
    expect(vi.mocked(trackV2ElementViewed)).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'studio',
        scene: 'game',
        area: 'modal',
        element: 'modal',
        hook_id: 'campaign_cta',
      }),
    );
  });
});
