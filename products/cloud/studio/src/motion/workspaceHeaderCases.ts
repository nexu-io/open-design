import { LEGACY_STORAGE_NAMESPACE } from '../../../shared/product-identity';
import { safeLocalStorage } from '../utils/safeStorage';
import { act } from 'react';
import { expect, it, vi } from 'vitest';

interface HeaderFixture {
  container: HTMLDivElement;
  focusWindow: () => Promise<void>;
  fetcher: ReturnType<typeof vi.fn<(input: string, init?: RequestInit) => Promise<Response>>>;
  mount: () => Promise<void>;
  click: (label: string) => Promise<void>;
  waitForMount: (query: () => unknown, message: string) => Promise<void>;
}

export function registerWorkspaceHeaderCases(getFixture: () => HeaderFixture) {
  it('keeps the workspace video header clear of breadcrumbs across scene changes from Explore', async () => {
    const { container, mount, click } = getFixture();
    history.replaceState(null, '', '/explore?entry=workspace&medium=video');
    await mount();
    const example = container.querySelector<HTMLButtonElement>('[aria-labelledby="explore-seedance"] .om-story-card')!;
    await act(async () => example.click());
    const tabs = container.querySelector('[data-media-tabs] .om-asset-tabs')!;
    expect(tabs.querySelectorAll('button')).toHaveLength(3);
    for (const label of ['Create video', 'Camera control', 'Multi-shot']) {
      if (label !== 'Create video') await click(label);
      expect(tabs.querySelector('[aria-current="page"]')?.textContent).toBe(label);
      expect(container.querySelector('.om-workspace-breadcrumb')).toBeNull();
    }
  });

  it('uses the sidebar to return from video Community without reserving a second header row', async () => {
    const { container, mount, waitForMount, click } = getFixture();
    history.replaceState(null, '', '/explore?entry=workspace');
    await mount();
    const card = () => container.querySelector<HTMLButtonElement>('.om-home-model[data-hub="seedance-2-6"]');
    await waitForMount(card, 'Seedance 2.6 card');
    await act(async () => card()!.click());
    expect(location.pathname).toBe('/create/text-to-video');
    expect(new URLSearchParams(location.search).get('tab')).toBe('community');
    expect(container.querySelector('[data-media-tabs] .om-asset-tabs')).not.toBeNull();
    expect(container.querySelector('.om-back-to-explore')).toBeNull();
    expect(container.querySelector('.om-studio-bar[data-video-bar]')?.getAttribute('data-empty')).toBe('true');
    await click('Explore inspiration');
    expect(location.pathname).toBe('/explore');
  });

  it('keeps the workspace audio header clear of breadcrumbs when opening music from Explore', async () => {
    const { container, mount } = getFixture();
    history.replaceState(null, '', '/explore?entry=workspace&medium=audio');
    await mount();
    const music = container.querySelector<HTMLButtonElement>('.om-studio-collection[data-studio="sound"] [data-scene="music"]')!;
    await act(async () => music.click());
    expect(location.pathname).toBe('/audio/music');
    expect(container.querySelector('[data-media-tabs] .om-sound-studio-tabs')).not.toBeNull();
    expect(container.querySelector('.om-workspace-breadcrumb')).toBeNull();
  });

  it('keeps the workspace sidebar when opening and returning from the Fable model hub', async () => {
    const { container, mount, waitForMount } = getFixture();
    history.replaceState(null, '', '/explore?entry=workspace');
    await mount();
    const card = () => container.querySelector<HTMLButtonElement>('.om-home-model[data-hub="fable-5-2"]');
    await waitForMount(card, 'Fable card');
    await act(async () => card()!.click());
    expect(location.pathname + location.search).toBe('/model-hub/fable-5-2?entry=workspace');
    expect(container.querySelector('.om-app-sidebar')).not.toBeNull();
    expect(container.querySelector('.om-home-topnav')).toBeNull();
    const back = () => container.querySelector<HTMLButtonElement>('.om-back-to-explore');
    await waitForMount(back, 'Back to Explore');
    await act(async () => back()!.click());
    await waitForMount(() => location.pathname === '/explore', 'workspace Explore');
    expect(location.search).toBe('?entry=workspace');
    expect(container.querySelector('.om-home-topnav')).toBeNull();
  });

  it('keeps standalone Explore navigation when opening all News and returning', async () => {
    const { container, mount, waitForMount } = getFixture();
    history.replaceState(null, '', '/explore');
    await mount();
    const viewAll = () => container.querySelector<HTMLButtonElement>('.om-home-news .om-home-link');
    await waitForMount(viewAll, 'News link');
    await act(async () => viewAll()!.click());
    await waitForMount(() => container.querySelector('.om-home-community'), 'community feed');
    expect(location.pathname + location.search).toBe('/explore/community');
    expect(container.querySelector('.om-home-topnav')).not.toBeNull();
    expect(container.querySelector('.om-app-sidebar')).toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('[data-home-community] .om-community-back')!.click());
    await waitForMount(() => location.pathname === '/explore', 'standalone Explore');
    expect(location.search).toBe('');
    expect(container.querySelector('.om-home-topnav')).not.toBeNull();
    expect(container.querySelector('.om-app-sidebar')).toBeNull();
    expect(viewAll()?.closest('main')?.hidden).toBe(false);
  });

  function observeRail() {
    const observers = new Map<Element, (ratio: number) => void>();
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {}
      observe(node: Element) {
        observers.set(node, ratio => this.callback([{ target: node, isIntersecting: ratio > 0, intersectionRatio: ratio }]));
      }
      unobserve(node: Element) { observers.delete(node); }
      disconnect() {}
    });
    return observers;
  }

  it('distinguishes the fourth studio after switching from desktop to the drawer', async () => {
    const { mount, click } = getFixture();
    const observers = observeRail();
    const tracking = await import('./trackingV2');
    const view = vi.spyOn(tracking, 'trackV2ElementViewed').mockReturnValue('queued');
    const narrow = Object.assign(new EventTarget(), {
      matches: false, media: '(max-width: 767px)', onchange: null, addListener() {}, removeListener() {},
    });
    const original = window.matchMedia.bind(window);
    vi.spyOn(window, 'matchMedia').mockImplementation(query => query === narrow.media ? narrow : original(query));
    vi.stubGlobal('innerWidth', 1280);
    history.replaceState(null, '', '/studios/game');
    await mount();
    const desktop = [...document.querySelectorAll<HTMLElement>('.om-app-sidebar-item')]
      .find(node => node.textContent?.includes('Design Studio'))!;
    observers.get(desktop)!(1);
    vi.stubGlobal('innerWidth', 700);
    narrow.matches = true;
    await act(async () => { narrow.dispatchEvent(new Event('change')); });
    await click('Open sidebar');
    const expand = [...document.querySelectorAll<HTMLButtonElement>('button.om-app-sidebar-item')]
      .find(node => node.querySelector('.om-app-sidebar-item-label')?.textContent === 'Studios')!;
    if (expand.getAttribute('aria-expanded') === 'false') await act(async () => expand.click());
    const drawer = document.querySelectorAll('.om-app-sidebar-subitem-wrap .om-app-sidebar-subitem')[3]!;
    observers.get(drawer)!(1);
    const keys = view.mock.calls.filter(([props]) => props.element === 'nav_studio' && props.position === 4)
      .map(([, ctx]) => ctx?.viewKey);
    expect(keys).toEqual(['nav_studio_4_design', 'nav_studio_4_game']);
  });

  it.each([
    [1280, 'Film & Drama', 'tv', 'nav_studio', 2, false],
    [700, 'Film & Drama', 'tv', 'nav_studio', 2, false],
    [700, 'Nano Banana 3', 'nano3', 'open_external', 1, false],
    [700, 'HappyWan', 'happywan', 'open_external', 2, true],
  ] as const)('attributes visible rail impressions and clicks for %s px / %s (case %#)', async (width, label, target, element, position, middle) => {
    const { mount, click } = getFixture();
    vi.stubGlobal('innerWidth', width);
    const tracking = await import('./trackingV2');
    const view = vi.spyOn(tracking, 'trackV2ElementViewed').mockReturnValue('queued');
    const clicked = vi.spyOn(tracking, 'trackV2ElementClicked').mockReturnValue('queued');
    const observers = observeRail();
    history.replaceState(null, '', '/studios/game');
    await mount();
    if (width === 700) await click('Open sidebar');
    const entry = [...document.querySelectorAll<HTMLElement>('.om-app-sidebar .om-app-sidebar-item')]
      .find(node => (node.getAttribute('aria-label') ?? node.querySelector('.om-app-sidebar-item-label')?.textContent) === label)!;
    const expose = observers.get(entry)!;
    view.mockClear();
    expose(0.25);
    expect(view).not.toHaveBeenCalled();
    expose(1);
    expect(view).toHaveBeenCalledTimes(1);
    const props = view.mock.calls[0]![0];
    expect(props).toMatchObject({ area: 'workspace_rail', element, position });
    const key = element === 'nav_studio' ? `${element}_${position}_${target}` : `${element}_${position}`;
    expect(view.mock.calls[0]![1]).toMatchObject({ viewKey: key });
    clicked.mockClear();
    const event = middle ? 'auxclick' : 'click';
    if (entry.tagName === 'A') entry.addEventListener(event, e => e.preventDefault(), { once: true });
    await act(async () => {
      entry.dispatchEvent(new MouseEvent(event, { bubbles: true, cancelable: true, button: middle ? 1 : 0 }));
    });
    const clicks = clicked.mock.calls.map(([value]) => value).filter(value => value.element === element);
    expect(clicks).toHaveLength(1);
    expect(clicks[0]).toMatchObject({ ...props, nav_target: target });
  });

  const pricingEntry = 'a[data-layout="sidebar"]';
  const pricingDrawer = '.om-app-sidebar-drawer';
  const sidebarPricing = () => document.querySelector<HTMLAnchorElement>(`.om-app-sidebar-upgrade ${pricingEntry}`);

  it.each([
    ['/motion', 'creative_studio', 1280, false],
    ['/agent/review-chat', 'creative_studio', 1280, false],
    ['/studios/game', 'skills', 1280, false],
    ['/studios/game?game=community-omw-castle-valley', 'skills', 700, true],
    ['/agent?mode=game&game=community-omw-castle-valley', 'skills', 1280, false],
    ['/studios/game?game=nonexistent-game-id', 'skills', 1280, false],
  ] as const)('keeps pricing in the active header on %s with source %s at %d px', async (url, trackingPage, width, drawer) => {
    const { container, fetcher, mount, click, waitForMount, focusWindow } = getFixture();
    const { getMotionSignedIn, setMotionSignedIn } = await import('./trackingContext');
    vi.stubGlobal('innerWidth', width);
    const { trackMotion } = await import('./tracking');
    const baseFetcher = fetcher.getMockImplementation()!;
    fetcher.mockImplementation((input: string, init?: RequestInit) => {
      if (String(input).includes('/settings/account/subscription')) return Promise.resolve(Response.json({ opened: true }));
      return baseFetcher(input, init);
    });
    history.replaceState(null, '', url);
    await mount();

    const pricingContext = { page_name: trackingPage, hook_id: 'header_pricing' };
    const expectPricingClick = async (link: HTMLAnchorElement) => {
      vi.mocked(trackMotion).mockClear();
      link.addEventListener('click', event => event.preventDefault(), { once: true });
      await act(async () => link.click());
      expect(trackMotion).toHaveBeenCalledWith('ui_click', expect.objectContaining({ ...pricingContext, element: 'open_pricing' }));
    };
    if (drawer) expect(sidebarPricing()).toBeNull();
    const missingGamePreview = url === '/studios/game?game=nonexistent-game-id';
    const gamePreview = url.startsWith('/studios/game?game=') && !missingGamePreview
      || url.startsWith('/agent?mode=game&game=');
    const session = url.startsWith('/agent/') || gamePreview;
    if (gamePreview) {
      await waitForMount(() => Boolean(container.querySelector('.om-sa-game-studio-bar .om-game-mcp')), 'game preview actions');
      expect(container.querySelector('.om-stage-top-right-bar, .om-app-collapsed-bar')).toBeNull();
      expect(container.querySelector('.om-sa-game-studio-bar .om-game-mcp')).toBeTruthy();
      if (drawer) {
        const toggle = container.querySelector('.om-sa-sidebar-trigger-host button[aria-label="Open sidebar"]');
        expect(toggle).toBeTruthy();
        expect(toggle?.closest('[hidden], [style*="display: none"]')).toBeNull();
      }
    }
    if (missingGamePreview) {
      expect(container.querySelector('.om-sa-game-studio-bar')).toBeNull();
      expect(container.querySelector('.om-stage-top-right-bar')).toBeTruthy();
    }
    const headerPricing = container.querySelector<HTMLAnchorElement>(session ? '.om-session-actions a[data-layout="header"]' : '[data-testid="stage-topbar-monetization"] a[data-layout="header"], .om-app-collapsed-bar a[data-layout="header"]');
    expect(container.querySelectorAll('.om-session-actions a[data-layout="header"], [data-testid="stage-topbar-monetization"] a[data-layout="header"], .om-app-collapsed-bar a[data-layout="header"]')).toHaveLength(1);
    expect(headerPricing).not.toBeNull();
    await expectPricingClick(headerPricing!);

    if (drawer) await click('Open sidebar');
    if (session) expect(container.querySelector('.om-header-action.motion-github-link, [data-testid="topbar-router-link"]')).toBeNull();
    else expect(headerPricing!.closest('[data-testid="stage-topbar-monetization"], .om-app-collapsed-bar')?.querySelector('.om-header-action.motion-github-link')).toBeTruthy();
    const sidebar = document.querySelector('.om-app-sidebar');
    expect(sidebar).not.toBeNull();
    expect(sidebar?.querySelector('[data-testid="sidebar-download-desktop"], .motion-community-link, .motion-github-link')).toBeNull();

    expect(document.querySelectorAll(pricingEntry)).toHaveLength(1);
    expect(sidebarPricing()?.closest(drawer ? pricingDrawer : '.om-app-sidebar-slot')).toBeTruthy();
    expect(sidebarPricing()?.textContent).toBe('Upgrade Now');
    const previousSignedIn = getMotionSignedIn();
    try {
      setMotionSignedIn(true);
      await expectPricingClick(sidebarPricing()!);
    } finally {
      setMotionSignedIn(previousSignedIn);
    }

    if (drawer) {
      await click('Collapse sidebar');
      await waitForMount(() => !document.querySelector(pricingDrawer), 'closed sidebar drawer');
      await focusWindow();
      expect(trackMotion).toHaveBeenCalledWith('entitlement_refresh_result', expect.objectContaining(pricingContext));
    }
  });

  it('keeps only the sidebar toggle on the left when the creation home sidebar is collapsed', async () => {
    const { container, mount, click } = getFixture();
    history.replaceState(null, '', '/agent');
    await mount();
    await click('Collapse sidebar');
    const left = container.querySelector('.om-app-collapsed-bar-left')!;
    expect(left.querySelector('[aria-label="Open sidebar"]')).not.toBeNull();
    expect(left.querySelector('.om-app-collapsed-title, .om-app-collapsed-divider, .om-app-brand')).toBeNull();
    await click('Open sidebar');
    expect(container.querySelector('.om-app-collapsed-bar')).toBeNull();
  });

  it('keeps top-right pricing visible in both collapsed and expanded Agent conversation states', async () => {
    const { container, mount, click } = getFixture();
    history.replaceState(null, '', '/agent/review-chat');
    safeLocalStorage()?.setItem(`${LEGACY_STORAGE_NAMESPACE}.app-sidebar.open`, '0');
    await mount();

    expect(container.querySelector('.om-session-actions a[data-layout="header"]')).not.toBeNull();
    await click('Open sidebar');
    expect(container.querySelector('.om-session-actions a[data-layout="header"]')).not.toBeNull();
  });

  it('opens Game Studio workspace search beside the attachment actions with the keyboard', async () => {
    const { container, mount, waitForMount } = getFixture();
    history.replaceState(null, '', '/studios/game');
    await mount();
    await act(async () => container.querySelector<HTMLButtonElement>('[data-mention-trigger="plus"]')!.click());
    await waitForMount(() => document.querySelector('.om-sa-mention-list'), 'attachment actions');
    const list = document.querySelector<HTMLElement>('.om-sa-mention-list')!;
    const press = async (target: HTMLElement, key: string) => {
      await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
    };
    await press(list, 'ArrowUp');
    await press(list, 'ArrowRight');
    expect(list.querySelectorAll('[role="option"]')).toHaveLength(3);
    const input = document.querySelector<HTMLInputElement>('.om-sa-mention-menu[data-flyout] input')!;
    expect(input).not.toBeNull();
    await press(input, 'Escape');
    expect(document.querySelector('.om-sa-mention-menu[data-flyout]')).toBeNull();
    expect(document.activeElement).toBe(list);
  });

  it('opens workspace search in place when neither side of the Game Studio menu fits', async () => {
    const { container, mount } = getFixture();
    history.replaceState(null, '', '/studios/game');
    await mount();
    const composer = container.querySelector('.om-sa-stream[data-mode="game"] .om-sa-composer')!;
    const plus = composer.querySelector<HTMLButtonElement>('[data-mention-trigger="plus"]')!;
    const menu = () => document.querySelector('.om-sa-mention-menu');
    const optionLabels = () => [...menu()!.querySelectorAll('[role="option"] strong')].map(label => label.textContent);

    await act(async () => plus.click());
    expect(optionLabels()).toEqual(['Upload files…', 'Attach folder…', 'Select from workspace']);
    expect(menu()!.querySelector('input')).toBeNull();
    vi.spyOn(menu()!, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 0, window.innerWidth - 20, 120));
    await act(async () => menu()!.querySelectorAll<HTMLButtonElement>('[role="option"]')[2]!.click());
    expect(menu()!.querySelector('input[aria-label="Search context to mention"]')).not.toBeNull();
    expect(menu()!.querySelector('[data-entry-type="command"]')).toBeNull();
    expect(menu()!.querySelector('[data-kind="action"]')).toBeNull();

    await act(async () => menu()!.querySelector<HTMLButtonElement>('[aria-label="Back to attachment options"]')!.click());
    expect(optionLabels()).toEqual(['Upload files…', 'Attach folder…', 'Select from workspace']);
    await act(async () => plus.click());
    expect(menu()).toBeNull();
  });

}
