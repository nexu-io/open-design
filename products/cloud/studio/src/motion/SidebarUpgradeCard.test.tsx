// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider, languages, translate, type Locale } from '../i18n/I18n';
import { preloadAllLocales } from '../i18n/messages';
import { studioEvents } from '../../../tracking/events.ts';
import { validProperties } from '../../../tracking/core.ts';
import { BLACK_FRIDAY_ENDS_AT } from './campaignAttribution';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { V2RouteContext } from '../router/V2RouteContext';
import { resetAccountSummaryCacheForTest } from './AccountSettings';
import { SidebarLoginBonusCard, resetSignupGrantActiveCardDismissal } from './SidebarLoginBonusCard';
import { SidebarUpgradeCard } from './SidebarUpgradeCard';
import * as upgradeRouting from './upgradeRouting';
import { trackMotion } from './tracking';

vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

beforeEach(async () => {
  safeLocalStorage()!.clear();
  resetSignupGrantActiveCardDismissal();
  resetAccountSummaryCacheForTest();
  await preloadAllLocales();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-12-15T12:00:00+08:00'));
  vi.mocked(trackMotion).mockClear();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-out' })));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  setCachedCloudDisklessMode(false);
  resetSignupGrantActiveCardDismissal();
  resetAccountSummaryCacheForTest();
  window.history.replaceState(null, '', '/');
  safeSessionStorage()!.clear();
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const render = async (node: ReactNode, locale: Locale = 'zh-CN') => {
  await act(async () => {
    root.render(<I18nProvider initialLocale={locale}>{node}</I18nProvider>);
  });
};

it('renders Year-End annual-first upgrade card with clear price discount badge, 2 concise perks, and attributed CTA during campaign window', async () => {
  await render(<SidebarUpgradeCard trackingPage="explore" />);

  const card = container.querySelector('section[data-campaign="year-end"][data-strategy="non-annual-free"]');
  expect(card).toBeTruthy();
  expect(card?.querySelector('h3')?.textContent).toBe('升级会员');
  expect(card?.textContent?.match(/低至 4 折/g)).toHaveLength(1);
  expect(card?.querySelectorAll('li').length).toBe(2);

  const link = card?.querySelector('a') as HTMLAnchorElement | null;
  expect(link).toBeTruthy();
  expect(link?.textContent).toBe('立即开通会员');
  expect(link?.querySelector('svg')).toBeNull();
  const url = new URL(link!.href);
  expect(url.searchParams.get('od_entry_source')).toBe('header_pricing');
  expect(url.searchParams.get('od_placement_id')).toBe('gui__studio__sidebar__all');
  expect(url.searchParams.get('od_campaign_id')).toBe('year_end_2026');

  await act(async () => {
    link!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  const calls = vi.mocked(trackMotion).mock.calls;
  for (const [eventName, props] of calls) expect(validProperties(studioEvents, eventName, props as Record<string, unknown>)).toBe(true);
  // Touchpoint 04: one exposure per entry, one Pricing click, both split by touchpoint and the annual-first offer.
  // The click rotates in a new entry that stays on screen, so it gets its own exposure.
  const views = calls.filter(([name]) => name === 'surface_view');
  const view = ['surface_view', expect.objectContaining({ area: 'sidebar', element: 'upgrade', touchpoint_id: 'ye_04', billing_cycle: 'yearly', campaign_id: 'year_end_2026' })];
  expect(views).toEqual([view, view]);
  expect((views[1][1] as { entry_id: string }).entry_id).not.toBe((views[0][1] as { entry_id: string }).entry_id);
  const clicks = calls.filter(([name]) => name === 'ui_click');
  expect(clicks).toHaveLength(1);
  expect(clicks[0][1]).toMatchObject({ area: 'sidebar', element: 'open_pricing', touchpoint_id: 'ye_04', billing_cycle: 'yearly', hook_id: 'header_pricing',
    entry_id: (views[0][1] as { entry_id: string }).entry_id });
});

it('renders standard annual pricing card outside the campaign window', async () => {
  vi.setSystemTime(BLACK_FRIDAY_ENDS_AT + 60_000);
  await render(<SidebarUpgradeCard trackingPage="explore" />);

  const card = container.querySelector('section[data-campaign="standard"]');
  expect(card).toBeTruthy();
  expect(card?.querySelector('h3')?.textContent).toBe('升级会员');
  expect(card?.textContent).toContain('$7/月起');

  const link = card?.querySelector('a') as HTMLAnchorElement | null;
  expect(link?.textContent).toBe('查看会员方案');
  expect(link?.querySelector('svg')).toBeNull();
  const url = new URL(link!.href);
  expect(url.searchParams.has('od_campaign_id')).toBe(false);
});

it('promotes annual plans for non-annual subscribers and upgrades annual lower tiers to higher annual tiers while hiding annual Ultra', async () => {
  // Non-annual Free -> membership upgrade
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-in', plan: 'free' })));
  await render(<SidebarUpgradeCard key="free" trackingPage="explore" />);
  expect(container.querySelector('section')?.getAttribute('data-strategy')).toBe('non-annual-free');
  expect(container.querySelector('h3')?.textContent).toBe('升级会员');
  expect(container.textContent?.match(/低至 4 折/g)).toHaveLength(1);
  expect(container.textContent).toContain('10 款旗舰最高 365 天无限用');
  expect(container.textContent).toContain('Go $7/月起');
  expect(container.querySelector('a')?.textContent).toBe('立即开通会员');

  // Non-annual monthly Go / Plus / Pro / Max / Ultra -> unified Switch to Annual
  for (const plan of ['go', 'plus', 'pro', 'max', 'ultra']) {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-in', plan, billingInterval: 'month' })));
    await render(<SidebarUpgradeCard key={`monthly-${plan}`} trackingPage="explore" />);
    expect(container.querySelector('section')?.getAttribute('data-strategy')).toBe('non-annual-paid');
    expect(container.querySelector('h3')?.textContent).toBe('转为年付');
    expect(container.textContent?.match(/低至 4 折/g)).toHaveLength(1);
    expect(container.querySelectorAll('li').length).toBe(2);
    expect(container.querySelector('a')?.textContent).toBe('转为年付');
  }

  // Annual lower tiers -> higher Annual tier (discount shown once in the header badge)
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-in', plan: 'plus', billingInterval: 'year' })));
  await render(<SidebarUpgradeCard key="annual-plus" trackingPage="explore" />);
  expect(container.querySelector('section')?.getAttribute('data-strategy')).toBe('annual-low');
  expect(container.querySelector('h3')?.textContent).toBe('升级年付 Pro');
  expect(container.textContent?.match(/6 折/g)).toHaveLength(1);
  expect(container.textContent).toContain('10 款旗舰最高 365 天无限用');
  expect(container.textContent).toContain('高速队列');
  expect(container.querySelector('a')?.textContent).toBe('升级年付 Pro');

  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-in', plan: 'pro', billingInterval: 'year' })));
  await render(<SidebarUpgradeCard key="annual-pro" trackingPage="explore" />);
  expect(container.querySelector('section')?.getAttribute('data-strategy')).toBe('annual-pro');
  expect(container.querySelector('h3')?.textContent).toBe('升级年付 Max');
  expect(container.textContent?.match(/5 折/g)).toHaveLength(1);
  expect(container.textContent).toContain('Nano Banana 3 2K 无限用');
  expect(container.querySelector('a')?.textContent).toBe('升级年付 Max');

  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-in', plan: 'max', billingInterval: 'year' })));
  await render(<SidebarUpgradeCard key="annual-max" trackingPage="explore" />);
  expect(container.querySelector('section')?.getAttribute('data-strategy')).toBe('annual-max');
  expect(container.querySelector('h3')?.textContent).toBe('升级年付 Ultra');
  expect(container.textContent?.match(/4 折/g)).toHaveLength(1);
  expect(container.textContent).toContain('Nano Banana 3 4K 无限用');
  expect(container.querySelector('a')?.textContent).toBe('升级年付 Ultra');

  // Annual Ultra (and Ultra without interval) -> hidden
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-in', plan: 'ultra', billingInterval: 'year' })));
  await render(<SidebarUpgradeCard key="annual-ultra" trackingPage="explore" />);
  expect(container.querySelector('section')).toBeNull();

  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-in', plan: 'ultra' })));
  await render(<SidebarUpgradeCard key="ultra-unknown" trackingPage="explore" />);
  expect(container.querySelector('section')).toBeNull();
});

for (const hosted of [true, false]) {
  it.each([
    ['go', 'year', 'pro', 'yearly'],
    ['plus', 'year', 'pro', 'yearly'],
    ['pro', 'year', 'max', 'yearly'],
    ['max', 'year', 'ultra', 'yearly'],
    ['go', 'month', null, 'yearly'],
    ['plus', 'month', 'plus', 'yearly'],
    ['pro', 'month', 'pro', 'yearly'],
    ['max', 'month', 'max', 'yearly'],
    ['ultra_400', 'month', 'ultra', 'yearly'],
    ['free', undefined, null, null],
    ['guest', undefined, null, null],
    ['pro', undefined, null, null],
  ])(`keeps the sidebar offer on the ${hosted ? 'hosted' : 'direct'} link and click for %s (%s)`, async (plan, billingInterval, target, cycle) => {
    vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
    setCachedCloudDisklessMode(hosted);
    const signedIn = plan !== 'guest';
    const account = hosted
      ? {
          authenticated: signedIn,
          user: { id: 'user', appUserId: 'user' },
          activeWorkspace: { id: 'ws', externalWorkspaceId: 'ws' },
          billing: { plan, billingInterval },
        }
      : { state: signedIn ? 'signed-in' : 'signed-out', plan, billingInterval };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(account)));
    await render(<SidebarUpgradeCard trackingPage="explore" />);

    const link = container.querySelector('a')!;
    const checkLink = () => {
      const { pathname, searchParams } = new URL(link.href);
      expect(pathname).toBe(hosted ? '/auth/upgrade-handoff' : '/zh/pricing/');
      expect(searchParams.get('targetPath')).toBe(hosted ? '/zh/pricing' : null);
      expect(searchParams.get('expectedAppUserId')).toBe(hosted && signedIn ? 'user' : null);
      expect(searchParams.get('expectedExternalWorkspaceId')).toBe(hosted && signedIn ? 'ws' : null);
      expect(searchParams.get('plan')).toBe(target);
      expect(searchParams.get('interval')).toBe(cycle);
    };
    checkLink();

    const route = vi.spyOn(upgradeRouting, 'routeUpgradeClick').mockImplementation(() => {});
    try {
      link.addEventListener('click', event => event.preventDefault());
      // Check the href rewritten by open() before the next entry renders.
      link.href = '/';
      act(() => { link.click(); });
      checkLink();
      if (!hosted) {
        const context = route.mock.calls[0][3]?.context;
        expect(context?.recommendedPlan).toBe(target ?? undefined);
        expect(context?.billingCycle).toBe(cycle ?? undefined);
      }
    } finally {
      route.mockRestore();
    }
  });
}

it('respects and updates the saved collapse preference while billing is unavailable', async () => {
  const key = 'openmotion.sidebar-upgrade.collapsed';
  safeLocalStorage()!.setItem(key, '1');
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-in', plan: 'max', billingUnavailable: true })));
  await render(<SidebarUpgradeCard trackingPage="explore" />, 'en');

  const card = () => container.querySelector('[data-upgrade-state="generic"]');
  expect(card()?.getAttribute('data-collapsed')).toBe('true');
  expect(card()?.textContent).toBe('View plans');
  await act(async () => { card()!.querySelector<HTMLButtonElement>('button[aria-label="Expand"]')!.click(); });
  expect(card()?.getAttribute('data-collapsed')).toBe('false');
  expect(safeLocalStorage()!.getItem(key)).toBe('0');
  expect(card()?.querySelector('a')?.textContent).toBe('View plans');
  expect(card()?.querySelector('li')).toBeNull();
  await act(async () => { card()!.querySelector<HTMLButtonElement>('button[aria-label="Collapse"]')!.click(); });
  expect(safeLocalStorage()!.getItem(key)).toBe('1');
  expect(vi.mocked(trackMotion).mock.calls.some(([event]) => event === 'ui_click')).toBe(false);
});

it('collapses into a single-row bar and expands back while persisting preference', async () => {
  await render(<SidebarUpgradeCard trackingPage="explore" />);

  const collapseBtn = container.querySelector('button[aria-expanded="true"]') as HTMLButtonElement | null;
  expect(collapseBtn).toBeTruthy();

  await act(async () => {
    collapseBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });

  const collapsedCard = container.querySelector('section[data-collapsed="true"]');
  expect(collapsedCard).toBeTruthy();
  expect(collapsedCard?.querySelectorAll('li').length).toBe(0);
  expect(collapsedCard?.textContent).toContain('升级会员');
  expect(collapsedCard?.textContent?.match(/低至 4 折/g)).toHaveLength(1);
  expect(safeLocalStorage()!.getItem('openmotion.sidebar-upgrade.collapsed')).toBe('1');

  const compactLink = collapsedCard?.querySelector('a') as HTMLAnchorElement | null;
  expect(compactLink).toBeTruthy();
  await act(async () => {
    compactLink!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  const clicks = () => vi.mocked(trackMotion).mock.calls.filter(([name]) => name === 'ui_click').map(([, props]) => props as { element: string });
  expect(clicks().map(props => props.element)).toEqual(['open_pricing']);

  const expandBtn = container.querySelector('button[aria-expanded="false"]') as HTMLButtonElement | null;
  expect(expandBtn).toBeTruthy();
  await act(async () => {
    expandBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });

  expect(container.querySelector('section[data-collapsed="false"]')).toBeTruthy();
  expect(container.querySelectorAll('li').length).toBe(2);
  expect(safeLocalStorage()!.getItem('openmotion.sidebar-upgrade.collapsed')).toBe('0');
  // Collapsing / expanding is a layout preference: no click of its own.
  expect(clicks().map(props => props.element)).toEqual(['open_pricing']);
});

it('keeps the Create upgrade card expanded beyond one minute', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const card = () => container.querySelector('section')?.getAttribute('data-collapsed');
  const create = <SidebarUpgradeCard trackingPage="home" />;

  const pending = Promise.withResolvers<Response>();
  vi.stubGlobal('fetch', vi.fn(async () => (await pending.promise).clone()));
  const hidden = <SidebarUpgradeCard trackingPage="home" visible={false} />;
  await render(hidden);
  await advance(5_000);
  expect(container.querySelector('section, a, button')).toBeNull();
  await act(async () => { pending.resolve(Response.json({ state: 'signed-out' })); });
  await advance(60_000);
  await render(create);
  expect(card()).toBe('false');
  await advance(30_000);
  await render(hidden);
  await advance(60_000);
  await render(create);
  await advance(59_999);
  expect(card()).toBe('false');
  await render(<SidebarUpgradeCard trackingPage="studio" />);
  await advance(60_000);
  expect(card()).toBe('false');

  await render(create);
  await advance(120_000);
  expect(card()).toBe('false');
  expect(safeLocalStorage()!.getItem('openmotion.sidebar-upgrade.collapsed')).toBeNull();
});

it('opens Pricing in a new tab under Cloud Web in both expanded and collapsed states', async () => {
  setCachedCloudDisklessMode(true);
  await render(<SidebarUpgradeCard trackingPage="explore" />);

  const expandedLink = container.querySelector('section[data-collapsed="false"] a') as HTMLAnchorElement | null;
  expect(expandedLink?.getAttribute('target')).toBe('_blank');
  expect(expandedLink?.getAttribute('rel')).toBe('noopener noreferrer');

  const collapseBtn = container.querySelector('button[aria-expanded="true"]') as HTMLButtonElement | null;
  await act(async () => {
    collapseBtn!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });

  const collapsedLink = container.querySelector('section[data-collapsed="true"] a') as HTMLAnchorElement | null;
  expect(collapsedLink?.getAttribute('target')).toBe('_blank');
  expect(collapsedLink?.getAttribute('rel')).toBe('noopener noreferrer');
});

it('suppresses ghost exposure on redirecting routes while V2RouteContext is suppressed', async () => {
  await render(
    <V2RouteContext.Provider value={{ arrival: null, suppressed: true }}>
      <SidebarUpgradeCard trackingPage="explore" />
    </V2RouteContext.Provider>,
  );

  expect(vi.mocked(trackMotion).mock.calls.filter(([name]) => name === 'surface_view')).toHaveLength(0);

  await render(
    <V2RouteContext.Provider
      value={{
        arrival: { arrivalKey: 'studio:game', page: 'studio', scene: 'game', studio: 'game', workType: 'game' },
        suppressed: false,
      }}
    >
      <SidebarUpgradeCard trackingPage="skills" />
    </V2RouteContext.Provider>,
  );

  expect(vi.mocked(trackMotion).mock.calls.filter(([name]) => name === 'surface_view')).toHaveLength(1);
});

it('suppresses the free-tier upgrade card on Cloud Web while account summary fetch is pending (OPEND-8532)', async () => {
  setCachedCloudDisklessMode(true);
  let resolveFetch!: (res: Response) => void;
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { resolveFetch = resolve; })));

  await render(<SidebarUpgradeCard trackingPage="explore" />);
  // Must stay hidden during cold hydration so paid users never see a Go $7/mo flash.
  expect(container.querySelector('section[data-campaign="year-end"]')).toBeNull();

  await act(async () => {
    resolveFetch(Response.json({ state: 'signed-in', plan: 'ultra_400', billingInterval: 'year', user: { email: 'ultra@example.test' } }));
    await Promise.resolve();
  });
  // Ultra annual stays hidden with zero flash.
  expect(container.querySelector('section[data-campaign="year-end"]')).toBeNull();
});

it('hides the sidebar upgrade card for team workspace non-owners (OPEND-9135)', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    state: 'signed-in',
    plan: 'free',
    user: { email: 'member@example.test' },
    activeWorkspace: {
      id: 'ws-team-1',
      slug: 'team-plus',
      name: 'Team plus',
      role: 'editor',
      workspaceType: 'team',
    },
  })));

  await render(<SidebarUpgradeCard trackingPage="explore" />);
  await act(async () => { await Promise.resolve(); });
  expect(container.querySelector('section[data-campaign="year-end"]')).toBeNull();
  expect(container.textContent).toBe('');
});

it('stays mutually exclusive with active post-login $0.1 signup grant card and reappears on dismiss or exhaustion', async () => {
  setCachedCloudDisklessMode(true);
  const activeAccountPayload = {
    authenticated: true,
    user: { id: 'free-grant-user', appUserId: 'usr_grant' },
    activeWorkspace: { id: 'grant', externalWorkspaceId: 'ws_grant' },
    billing: {
      plan: 'free',
      balanceUsd: '0.1',
      hasBalance: true,
      signupGrantUsage: {
        enabled: true,
        status: 'active',
        balanceUsd: '0.1',
        expiresAt: '2026-12-25T08:00:00Z',
        defaultImageModelId: 'seedream-5.5',
        models: [{ publicModelId: 'seedream-5.5', modelId: 'seedream-5.5', requestKind: 'image_generations' }],
      },
    },
  };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(activeAccountPayload)));
  const exploreRoute = {
    arrival: { arrivalKey: 'explore', page: 'explore' as const, scene: 'gallery' as const, studio: 'none' as const, workType: 'none' as const },
    suppressed: false,
  };

  await render(
    <V2RouteContext.Provider value={exploreRoute}>
      <SidebarLoginBonusCard guest={false} oneTapSettled page="explore" />
      <SidebarUpgradeCard trackingPage="explore" />
    </V2RouteContext.Provider>,
    'en',
  );

  // Active $0.1 signup grant card is shown; SidebarUpgradeCard MUST hide (zero stacking)
  expect(container.querySelector('[data-testid="sidebar-signup-grant-active-card"]')).not.toBeNull();
  expect(container.querySelector('section[aria-label="Upgrade plan"]')).toBeNull();

  // Dismissing the active $0.1 card reactively restores SidebarUpgradeCard
  const dismissBtn = container.querySelector<HTMLButtonElement>('[data-testid="sidebar-signup-grant-active-card"] button[aria-label="Dismiss"]');
  expect(dismissBtn).not.toBeNull();
  await act(async () => {
    dismissBtn!.click();
  });
  expect(container.querySelector('[data-testid="sidebar-signup-grant-active-card"]')).toBeNull();
  expect(container.querySelector('section[aria-label="Upgrade plan"]')).not.toBeNull();

  // Once the grant is exhausted, SidebarUpgradeCard renders cleanly even without dismissal
  resetSignupGrantActiveCardDismissal();
  resetAccountSummaryCacheForTest();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    ...activeAccountPayload,
    billing: {
      ...activeAccountPayload.billing,
      balanceUsd: '0.00',
      hasBalance: false,
      signupGrantUsage: {
        ...activeAccountPayload.billing.signupGrantUsage,
        status: 'exhausted',
        balanceUsd: '0.00',
      },
    },
  })));
  await render(
    <V2RouteContext.Provider value={exploreRoute}>
      <SidebarLoginBonusCard key="exhausted-bonus" guest={false} oneTapSettled page="explore" />
      <SidebarUpgradeCard key="exhausted-upgrade" trackingPage="explore" />
    </V2RouteContext.Provider>,
    'en',
  );
  expect(container.querySelector('[data-testid="sidebar-signup-grant-active-card"]')).toBeNull();
  expect(container.querySelector('section[aria-label="Upgrade plan"]')).not.toBeNull();
});

it('preserves up-to-365-day duration qualification for guest, free, and monthly users across all 11 locales and keeps WCAG-AA perk contrast', async () => {
  // Guest (English)
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-out' })));
  await render(<SidebarUpgradeCard key="en-guest" trackingPage="explore" />, 'en');
  expect(container.querySelector('section')?.getAttribute('data-strategy')).toBe('non-annual-free');
  expect(container.textContent).toContain('up to 365d unlimited');
  expect(container.textContent).not.toContain('· 365d');

  // Free (English)
  resetAccountSummaryCacheForTest();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-in', plan: 'free' })));
  await render(<SidebarUpgradeCard key="en-free" trackingPage="explore" />, 'en');
  expect(container.querySelector('section')?.getAttribute('data-strategy')).toBe('non-annual-free');
  expect(container.textContent).toContain('up to 365d unlimited');

  // Monthly paid (English)
  resetAccountSummaryCacheForTest();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-in', plan: 'pro', billingInterval: 'month' })));
  await render(<SidebarUpgradeCard key="en-monthly" trackingPage="explore" />, 'en');
  expect(container.querySelector('section')?.getAttribute('data-strategy')).toBe('non-annual-paid');
  expect(container.textContent).toContain('up to 365d unlimited');

  // All 11 locales must retain a ceiling/upper-bound qualifier alongside 365.
  const qualifierPattern = /(up to|最高|最大|최대|bis|jusqu[’']à|до|hasta|até|fino a|kadar)/i;
  for (const { locale } of languages) {
    const flagshipLine = translate(locale, '**10 flagships** up to 365d unlimited');
    expect(flagshipLine, `flagship duration missing 365 in ${locale}`).toContain('365');
    expect(flagshipLine, `flagship duration missing upper-bound qualifier in ${locale}`).toMatch(qualifierPattern);
  }

  // Regular perk text must use opaque semantic text tokens (no translucent dim washout).
  const css = readFileSync(resolve(import.meta.dirname, './SidebarUpgradeCard.module.css'), 'utf8');
  expect(css).toMatch(/\.perk\s*\{[^}]*color:\s*var\(--motion-muted\);/);
  expect(css).toMatch(/:global\(\[data-theme="paper"\]\)\s+\.perk[\s\S]*?color:\s*var\(--motion-text\);/);
  expect(css).not.toMatch(/\.perk\s*\{[^}]*color-mix\(in srgb,\s*var\(--motion-dim\)/);
});
