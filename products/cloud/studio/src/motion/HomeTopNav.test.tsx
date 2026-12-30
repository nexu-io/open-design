// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import { I18nProvider, type Locale } from '../i18n/I18n';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import * as platformHost from '../utils/platformHost';
import { HomeTopNav } from './HomeTopNav';
import * as trackingV2 from './trackingV2';
import { WorkspaceChromeContext, type WorkspaceChrome } from './WorkspaceChromeContext';

vi.mock('./ApplicationChrome', () => ({
  ApplicationAccountMenu: () => <div data-testid="account-menu" />,
}));

vi.mock('./CommunityLink', () => ({
  CommunityLink: () => <div data-testid="community-link" />,
}));

vi.mock('./GitHubLink', () => ({
  GitHubLink: () => <div data-testid="github-link" />,
}));

vi.mock('./WorkspaceSearchTrigger', () => ({
  WorkspaceSearchTrigger: () => <div data-testid="search-trigger" />,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

const mockChrome = {
  openAssets: vi.fn(),
  openHome: vi.fn(),
  assetsOpen: false,
} as unknown as WorkspaceChrome;

function renderTopNav(
  initialLocale: Locale = 'en',
  overrides?: {
    onChooseStudio?: ReturnType<typeof vi.fn>;
    onNewTask?: ReturnType<typeof vi.fn>;
    onOpenPage?: ReturnType<typeof vi.fn>;
  },
) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(
      <MemoryRouter initialEntries={['/explore']}>
        <I18nProvider initialLocale={initialLocale}>
          <WorkspaceChromeContext.Provider value={mockChrome}>
            <HomeTopNav
              currentPage="explore"
              activeChatId={null}
              activeGameId={null}
              destination={null}
              soundTab={null}
              specialty={null}
              motionActive={false}
              designActive={false}
              cinemaActive={false}
              scenarioActive={false}
              settings={null}
              trackingPage="explore"
              onNewTask={overrides?.onNewTask ?? vi.fn()}
              onSelectChat={vi.fn()}
              onOpenPage={overrides?.onOpenPage ?? vi.fn()}
              onChooseStudio={overrides?.onChooseStudio ?? vi.fn()}
              onNavigate={vi.fn()}
              onOpenScenario={vi.fn()}
              onOpenScenarioHub={vi.fn()}
              openSettings={vi.fn()}
              openAsset={vi.fn()}
              onCommunity={vi.fn()}
              onSkill={vi.fn()}
              onOpenDesignScene={vi.fn()}
              onOpenDesignProject={vi.fn()}
              onOpenMotionProject={vi.fn()}
              onOpenGame={vi.fn()}
              onOpenBrandKit={vi.fn()}
              onOpenMcp={vi.fn()}
              onNotify={vi.fn()}
            />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>
      </MemoryRouter>,
    );
  });
  return container;
}

describe('HomeTopNav navigation & top-right monetization cluster', () => {
  afterEach(() => {
    if (root) {
      act(() => {
        root!.unmount();
      });
      root = null;
    }
    if (container) {
      container.remove();
      container = null;
    }
    setCloudFeatureOverridesForTest(null);
    setCachedCloudDisklessMode(null);
    document.querySelector('meta[name="od-public-base"]')?.remove();
    resetPublicBaseCache();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('hides the HTML Hub destination when the service is disabled', () => {
    const runtime = document.createElement('meta');
    vi.stubEnv('HTML_COMMUNITY_ENABLED', 'true');
    runtime.content = 'cloud-diskless';
    runtime.dataset.htmlCommunityDisabled = '1';
    document.head.append(runtime);
    try {
      const nav = renderTopNav().querySelector('.om-home-topnav-links')!;
      expect(nav.textContent).toContain('MCP');
      expect(nav.textContent).not.toContain('HTML Hub');
    } finally {
      runtime.remove();
    }
  });

  it.each([false, true])('keeps external product links out of the header and More (hosted: %s)', hosted => {
    vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
    setCachedCloudDisklessMode(hosted);
    const products = (parent: ParentNode) => Array.from(parent.querySelectorAll('[data-external-product]'), link => link.getAttribute('data-external-product'));
    const callbacks = new Set<() => void>();
    vi.stubGlobal('ResizeObserver', class {
      constructor(private callback: () => void) {}
      observe(target: Element) { if (target.matches('.om-home-topnav-links')) callbacks.add(this.callback); }
      disconnect() { callbacks.delete(this.callback); }
    });
    const el = renderTopNav();
    const nav = el.querySelector<HTMLElement>('.om-home-topnav-links')!;
    expect(products(nav)).toEqual([]);
    let width = 650;
    Object.defineProperties(nav, {
      clientWidth: { get: () => width },
      scrollWidth: { get: () => nav.querySelector('.om-home-topnav-more') ? width : Math.max(width, 980) },
    });
    const resize = () => act(() => { for (const update of callbacks) update(); });
    resize();
    resize();
    expect(nav.querySelector('[data-external-product]')).toBeNull();
    act(() => { nav.querySelector<HTMLButtonElement>('.om-home-topnav-more')!.click(); });
    const more = document.querySelector('.om-home-topnav-more-links')!;
    expect(more.textContent).toContain('MCP');
    expect(products(more)).toEqual([]);
    width = 1100;
    resize();
    expect(nav.querySelector('.om-home-topnav-more')).toBeNull();
    expect(products(nav)).toEqual([]);
  });

  it('omits Nano Banana 3 and HappyWan from Explore top navigation', () => {
    const el = renderTopNav('en');
    expect(el.querySelector('a[data-external-product="nano3"]')).toBeNull();
    expect(el.querySelector('a[data-external-product="happywan"]')).toBeNull();
  });

  it.each([
    ['en', 'https://router.example', 'https://router.example/?od_locale=en'],
    ['zh-CN', 'https://router.example', 'https://router.example/zh/?od_locale=zh'],
    ['en', undefined, null],
    ['zh-CN', '', null],
  ] as const)('resolves the merged Explore Router entry for %s with origin %s', (locale, origin, expected) => {
    document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta({
      origin: 'https://test.example', pagePrefix: '/studio', apiPrefix: '/studio/_api/site',
      authPrefix: '/studio/_api/game', assetPrefix: '/studio-assets/game/build',
    }));
    resetPublicBaseCache();
    vi.stubEnv('VITE_ROUTER_ORIGIN', origin);
    const link = renderTopNav(locale).querySelector<HTMLAnchorElement>('[data-testid="topbar-router-link"]');
    if (expected === null) expect(link).toBeNull();
    else expect(link?.href).toBe(expected);
  });

  it('renders localized Router link in top-right actions and keeps search trigger on the left', () => {
    const enEl = renderTopNav('en');
    const enRouter = enEl.querySelector('[data-testid="topbar-router-link"]') as HTMLAnchorElement;
    expect(enRouter).not.toBeNull();
    expect(enRouter.getAttribute('href')).toBe('https://router.open-design.ai/?od_locale=en');
    expect(enEl.querySelector('.om-home-topnav-actions [data-testid="github-link"]')).not.toBeNull();
    expect(enEl.querySelector('.om-home-topnav-actions .motion-community-link')).toBeNull();

    act(() => {
      root!.unmount();
    });
    root = null;
    container!.remove();
    container = null;

    const zhEl = renderTopNav('zh-CN');
    const zhRouter = zhEl.querySelector('[data-testid="topbar-router-link"]') as HTMLAnchorElement;
    expect(zhRouter).not.toBeNull();
    expect(zhRouter.getAttribute('href')).toBe('https://router.open-design.ai/zh/?od_locale=zh');
  });

  it('tracks Router click and uses openExternalUrl on desktop', () => {
    const trackSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked').mockReturnValue('queued');
    vi.spyOn(platformHost, 'isDesktopApp').mockReturnValue(true);
    const openExternalSpy = vi.spyOn(platformHost, 'openExternalUrl').mockResolvedValue(undefined);

    const el = renderTopNav('en');
    const routerLink = el.querySelector('[data-testid="topbar-router-link"]') as HTMLAnchorElement;

    act(() => {
      routerLink.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    expect(trackSpy).toHaveBeenCalledWith(expect.objectContaining({
      page: 'explore',
      area: 'header',
      element: 'nav_item',
      nav_target: 'router',
    }));
    expect(openExternalSpy).toHaveBeenCalledWith('https://router.open-design.ai/?od_locale=en');
  });

  it.each([false, true])('gates the TV destination in cloud navigation (enabled: %s)', enabled => {
    setCachedCloudDisklessMode(true);
    setCloudFeatureOverridesForTest({ opentvCloud: enabled });
    expect(Boolean(renderTopNav().querySelector('[data-studio="tv"]'))).toBe(enabled);
  });

  it('shows Marketing Studio and Short Drama Studio in the primary studios top bar when enabled and hides Marketing Studio when gated off', () => {
    const onChooseStudio = vi.fn();
    const el = renderTopNav('en', { onChooseStudio });
    const adsBtn = el.querySelector<HTMLButtonElement>('.om-home-topnav-links button[data-studio="ads"]');
    expect(adsBtn?.textContent?.trim()).toBe('Marketing Studio');
    const tvBtn = el.querySelector<HTMLButtonElement>('.om-home-topnav-links button[data-studio="tv"]');
    expect(tvBtn?.textContent?.trim()).toBe('Short Drama Studio');

    act(() => {
      adsBtn!.click();
    });
    expect(onChooseStudio).toHaveBeenCalledWith(expect.objectContaining({ id: 'ads', title: 'Marketing Studio' }));

    act(() => {
      root!.unmount();
    });
    root = null;
    container!.remove();
    container = null;

    setCloudFeatureOverridesForTest({ openAds: false });
    const gatedEl = renderTopNav('en');
    expect(gatedEl.querySelector('.om-home-topnav-links button[data-studio="ads"]')).toBeNull();
    expect(gatedEl.querySelector('.om-home-topnav-links [data-studio="tv"]')).not.toBeNull();
  });

  it('routes top-bar brand logo to default home (/agent) via openHome without resetting drafts while Explore link stays on /explore', () => {
    const trackSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked').mockReturnValue('queued');
    const onNewTask = vi.fn();
    const onOpenPage = vi.fn();
    vi.mocked(mockChrome.openHome).mockClear();
    const el = renderTopNav('en', { onNewTask, onOpenPage });

    act(() => {
      el.querySelector<HTMLButtonElement>('.om-home-topnav-brand')!.click();
    });
    expect(mockChrome.openHome).toHaveBeenCalledOnce();
    expect(onNewTask).not.toHaveBeenCalled();
    expect(onOpenPage).not.toHaveBeenCalled();
    expect(trackSpy).toHaveBeenCalledWith(expect.objectContaining({
      page: 'explore',
      area: 'header',
      element: 'brand_logo',
      nav_target: 'home',
    }));

    const exploreBtn = [...el.querySelectorAll<HTMLButtonElement>('.om-home-topnav-link')].find(
      btn => btn.textContent?.trim() === 'Explore',
    )!;
    act(() => {
      exploreBtn.click();
    });
    expect(onOpenPage).toHaveBeenCalledWith('explore');
  });
});
