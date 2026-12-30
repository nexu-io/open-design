// @vitest-environment happy-dom
import { act, createRef, useImperativeHandle } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { dispatchPrivateAccountChanged } from './swrCache';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import * as yearEndTracking from './yearEndTracking';
import { resetAccountSummaryCacheForTest, syncHostedActiveWorkspace, useAccountSummary } from './AccountSettings';
import { BlackFridayTopBanner, resetBlackFridayImpression } from './BlackFridayTopBanner';
import { BLACK_FRIDAY_ENDS_AT, blackFridayActive } from './campaignAttribution';
import { PricingEntry } from './PricingEntry';
import { SidebarUpgradeCard } from './SidebarUpgradeCard';
import { MonetizationGateModal } from './monetization/MonetizationGateModal';
import { closeMonetizationGate, openBalanceGate, openConcurrencyGate } from './monetization/monetizationGateBus';
import { PRIVATE_SCOPE_STORAGE_KEY } from './privateAccountStorage';
import { loadReportingTransport } from './reporting';
import { trackMotion } from './tracking';
import { setMotionSignedIn } from './trackingContext';

vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued'), isBrowserTrackingSuppressed: () => false }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const storage = safeLocalStorage()!;

function simulateBrowserEvent(target: EventTarget, event: StorageEvent) {
  target.dispatchEvent(event);
}

let root: Root;
let host: HTMLDivElement;
let response: ReturnType<typeof Promise.withResolvers<Response>>;
const summary = (plan = 'pro', user = 'one', workspace = 'first', unavailable = false) => Response.json({
  authenticated: true,
  user: { id: user, appUserId: user },
  activeWorkspace: { id: workspace, externalWorkspaceId: workspace },
  billing: { plan, billingInterval: 'year', unavailable },
});
const links = () => [...document.querySelectorAll<HTMLAnchorElement>('a[href]')];
const views = () => vi.mocked(trackMotion).mock.calls.filter(([event]) => event === 'surface_view');
const currentPlan = () => document.querySelector('.om-mg-kv strong')?.textContent;
const refresh = async () => {
  response = Promise.withResolvers<Response>();
  await act(async () => { dispatchPrivateAccountChanged(false); });
};
const resolve = async (value: Response) => {
  await act(async () => { response.resolve(value); });
};
function expectBound(user: string, workspace: string) {
  expect(links()).toHaveLength(4);
  for (const link of links()) {
    const params = new URL(link.href).searchParams;
    expect(params.get('expectedAppUserId')).toBe(user);
    expect(params.get('expectedExternalWorkspaceId')).toBe(workspace);
  }
}

const refreshSibling = createRef<ReturnType<typeof useAccountSummary>['refresh']>();
function AccountObserver() {
  const { account, error, refresh } = useAccountSummary({ enabled: false });
  useImperativeHandle(refreshSibling, () => refresh, [refresh]);
  return <output>{error ? 'failed' : account?.state ?? 'waiting'}</output>;
}

function renderSurfaces(key = 'default') {
  root.render(<I18nProvider key={key} initialLocale="en">
    <AccountObserver />
    <SidebarUpgradeCard trackingPage="explore" />
    <PricingEntry trackingPage="explore" />
    {blackFridayActive() && <BlackFridayTopBanner trackingPage="explore" onClose={() => {}} />}
    <MonetizationGateModal />
  </I18nProvider>);
}

beforeEach(async () => {
  await loadReportingTransport();
  storage.clear();
  safeSessionStorage()!.clear();
  // OpenGame binds both IDs on pricing handoffs. OpenMotion has a separate return contract.
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  resetBlackFridayImpression();
  vi.mocked(trackMotion).mockClear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-12-15T12:00:00Z'));
  response = Promise.withResolvers<Response>();
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
    String(input).includes('account/summary') ? (await response.promise).clone() : Response.json({})));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    openConcurrencyGate();
    renderSurfaces();
  });
});

afterEach(() => {
  act(() => root.unmount());
  closeMonetizationGate();
  host.remove();
  window.history.replaceState(null, '', '/');
  setMotionSignedIn(undefined);
  resetAccountSummaryCacheForTest();
  setCachedCloudDisklessMode(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps pending offers inert and exposes each resolved offer once across background refreshes', async () => {
  expect(host.querySelector('[data-bf-top-banner], section, a, button, [tabindex]')).toBeNull();
  expect(links()).toHaveLength(0);
  expect(currentPlan()).toBe('—');
  expect(views()).toHaveLength(0);
  expect(vi.mocked(trackMotion).mock.calls.some(([event]) => event === 'ui_click')).toBe(false);
  await resolve(summary());
  expectBound('one', 'first');
  expect(currentPlan()).toContain('Pro');
  expect(host.querySelector('[data-bf-top-banner][data-tracert-expo] a')).not.toBeNull();
  expect(host.querySelector('[data-strategy="annual-pro"]')).toBeTruthy();
  await refresh();
  expectBound('one', 'first');
  await resolve(summary());
  expect(views().map(([, fields]) => (fields as { touchpoint_id: string }).touchpoint_id).sort())
    .toEqual(['ye_02', 'ye_03', 'ye_04', 'ye_11']);
  for (const [, fields] of views()) expect(fields).toMatchObject({ plan_tier: 'pro' });
});

it('withholds links on a 503 and only shows bound generic links on billing failure until retry', async () => {
  await resolve(new Response(null, { status: 503 }));
  expect(host.querySelector('[data-bf-top-banner]')).toBeNull();
  expect(views()).toHaveLength(0);
  expect(links()).toHaveLength(0);
  await refresh();
  await resolve(summary('cloud', 'one', 'first', true));
  expect(links().map(link => link.textContent)).toEqual(['View plans', 'View plans', 'View plans']);
  expect(currentPlan()).toBe('—');
  expect(views()).toHaveLength(3);
  expect(host.querySelector('[data-bf-top-banner]')).toBeNull();
  for (const link of links()) {
    const params = new URL(link.href).searchParams;
    expect(params.get('expectedAppUserId')).toBe('one');
    expect(params.get('expectedExternalWorkspaceId')).toBe('first');
    expect(params.has('recommendedPlan')).toBe(false);
    expect(params.has('od_campaign_id')).toBe(false);
  }
  await refresh();
  await resolve(summary('free'));
  expectBound('one', 'first');
  expect(host.querySelector('[data-strategy="non-annual-free"]')).toBeTruthy();
  // The existing dialog stays open. The other three surfaces present new offers.
  expect(views()).toHaveLength(6);
});

it.each([['two', 'first'], ['one', 'second']])('drops all prior links immediately on scope change to %s / %s', async (user, workspace) => {
  await resolve(summary());
  expectBound('one', 'first');
  response = Promise.withResolvers<Response>();
  await act(async () => {
    storage.setItem(PRIVATE_SCOPE_STORAGE_KEY, user + ':' + workspace);
    simulateBrowserEvent(window, new StorageEvent('storage', { key: PRIVATE_SCOPE_STORAGE_KEY, storageArea: storage }));
  });
  expect(links()).toHaveLength(0);
  expect(currentPlan()).toBe('—');
  await resolve(summary('max', user, workspace));
  expectBound(user, workspace);
  expect(host.querySelector('[data-strategy="annual-max"]')).toBeTruthy();
});

it.each([true, false])('keeps template attribution and live binding through a media gate (billing unavailable: %s)', async unavailable => {
  await act(async () => {
    openBalanceGate({
      reason: 'insufficient_balance', mediaFailure: true, studioId: 'game',
      gameId: 'gold-miner', subGate: 'failure_topup', recommendedPlan: 'pro', billingCycle: 'yearly',
    });
  });
  const cta = () => document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]');
  expect(cta()).toBeNull();
  await resolve(summary('free', 'live', 'workspace', unavailable));
  const link = cta()!;
  const checkLink = () => {
    const params = new URL(link.href).searchParams;
    expect(params.get('game_id')).toBe('gold-miner');
    expect(params.get('od_placement_id')).toContain('__tpl_gold-miner__failure_topup');
    expect(params.get('expectedAppUserId')).toBe('live');
    expect(params.get('expectedExternalWorkspaceId')).toBe('workspace');
    expect(params.get('billing')).toBe(unavailable ? 'plan' : 'recharge');
    for (const key of ['plan', 'plan_id', 'interval', 'billing_interval', 'billing_cycle']) expect(params.has(key)).toBe(false);
    if (unavailable) expect(params.has('od_campaign_id')).toBe(false);
  };
  checkLink();
  link.addEventListener('click', event => event.preventDefault(), { once: true });
  await act(async () => { link.click(); });
  checkLink();
});

it('stamps every checkout click with the active user and workspace', async () => {
  await resolve(summary());
  expectBound('one', 'first');
  for (const link of links()) {
    link.addEventListener('click', event => event.preventDefault(), { once: true });
    await act(async () => {
      link.click();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    const params = new URL(link.href).searchParams;
    expect(params.get('expectedAppUserId')).toBe('one');
    expect(params.get('expectedExternalWorkspaceId')).toBe('first');
  }
});

it.each([['one', ''], ['', 'first']])('never offers checkout with partial identity %s / %s', async (user, workspace) => {
  const report = vi.spyOn(yearEndTracking, 'reportYearEndViewV2');
  const pricingViews = () => report.mock.calls.filter(([entry]) => entry === 'pricing_entry');
  await resolve(summary('pro', user, workspace));
  expect(links()).toHaveLength(0);
  expect(views()).toHaveLength(0);
  expect(pricingViews()).toHaveLength(0);
  await refresh();
  await resolve(summary());
  expectBound('one', 'first');
  expect(pricingViews()).toHaveLength(1);
  await refresh();
  await resolve(summary());
  expect(pricingViews()).toHaveLength(1);
});

it('clears a sibling billing failure only when a working summary is published', async () => {
  const status = () => host.querySelector('output')?.textContent;
  await resolve(new Response(null, { status: 503 }));
  expect(status()).toBe('failed');
  await refresh();
  expect(status()).toBe('failed');
  await resolve(summary());
  expect(status()).toBe('signed-in');
});

it('keeps the last good offer across a transient refresh failure without repeating exposure', async () => {
  const report = vi.spyOn(yearEndTracking, 'reportYearEndViewV2');
  await resolve(summary());
  expectBound('one', 'first');
  await refresh();
  await resolve(new Response(null, { status: 503 }));
  expectBound('one', 'first');
  await refresh();
  await resolve(summary());
  expectBound('one', 'first');
  expect(report.mock.calls.filter(([entry]) => entry === 'pricing_entry')).toHaveLength(1);
});

it('dismisses a pending gate without emitting an orphan click', async () => {
  await act(async () => document.querySelector<HTMLButtonElement>('.om-mg-secondary')!.click());
  expect(document.querySelector('.om-mg-secondary')).toBeNull();
  await resolve(summary());
  expect(vi.mocked(trackMotion).mock.calls.filter(([, fields]) =>
    (fields as { touchpoint_id?: string }).touchpoint_id === 'ye_11')).toEqual([]);
});

it('keeps incoming attribution outside Year-End only while billing is complete', async () => {
  vi.setSystemTime(BLACK_FRIDAY_ENDS_AT + 60_000);
  window.history.replaceState(null, '', '/explore?od_campaign_id=incoming&utm_campaign=ad');
  await act(async () => {
    renderSurfaces('standard');
  });
  await resolve(summary());
  expect(links()).toHaveLength(3);
  expect(links().map(link => new URL(link.href).searchParams.get('od_campaign_id')))
    .toEqual(['incoming', 'incoming', 'incoming']);
  window.history.replaceState(null, '', '/explore');
  await refresh();
  await resolve(summary('pro', 'one', 'first', true));
  expect(links()).toHaveLength(3);
  for (const link of links()) {
    const params = new URL(link.href).searchParams;
    expect(params.has('od_campaign_id')).toBe(false);
    expect(params.get('utm_campaign')).toBe('ad');
  }
});

it.each(['a[data-layout="sidebar"]', 'a[data-layout="header"]', '[data-testid="monetization-gate-cta"]'])(
  'offers sign-in at %s after local credentials expire and waits for a fresh account before checkout', async selector => {
    const login = Promise.withResolvers<Response>();
    let account = { state: 'reauth-required', plan: 'max', billingInterval: 'year' };
    const requests: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input).split('settings/account')[1];
      if (path === undefined) return Response.json({});
      requests.push(path);
      if (path === '/login') return login.promise;
      if (path === '/subscription') return Response.json({ opened: true });
      return Response.json(account);
    }));
    await act(async () => {
      setCachedCloudDisklessMode(false);
      openConcurrencyGate({ recommendedPlan: 'ultra', billingCycle: 'yearly' });
      renderSurfaces('local');
    });
    expect(requests).toContain('?refresh=true');
    expect(links().map(link => link.textContent)).toEqual(['Sign in again', 'Sign in again', 'Sign in again']);
    expect(currentPlan()).toBe('—');
    expect(host.querySelector('[data-bf-top-banner]')).toBeNull();
    for (const link of links()) {
      const params = new URL(link.href).searchParams;
      for (const key of ['plan', 'interval', 'od_campaign_id']) expect(params.has(key)).toBe(false);
    }
    // A different surface may still remember the expired session as signed in.
    setMotionSignedIn(true);
    await act(async () => { document.querySelector<HTMLAnchorElement>(selector)!.click(); });
    expect(requests).toContain('/login');
    expect(requests).not.toContain('/subscription');
    account = { state: 'signed-in', plan: 'free', billingInterval: 'month' };
    await act(async () => { login.resolve(Response.json(account)); });
    expect(requests.filter(path => path === '/subscription')).toHaveLength(1);
  },
);

it.each(['cloud', 'unknown'])('pairs generic %s clicks with neutral impressions and links', async plan => {
  window.history.replaceState(null, '', '/explore?od_campaign_id=incoming&utm_campaign=ad&utm_source=qa');
  await resolve(summary(plan, 'one', 'first', plan === 'cloud'));
  window.history.replaceState(null, '', '/explore');
  await refresh();
  await resolve(summary(plan, 'one', 'first', plan === 'cloud'));
  expect(views()).toHaveLength(3);
  for (const link of links()) {
    expect(new URL(link.href).searchParams.has('od_campaign_id')).toBe(false);
    let clickedHref = '';
    document.addEventListener('click', () => { clickedHref = link.href; }, { once: true });
    link.addEventListener('click', event => event.preventDefault(), { once: true });
    await act(async () => {
      link.click();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    const clicked = new URL(clickedHref).searchParams;
    expect(clicked.has('od_campaign_id')).toBe(false);
    expect(clicked.get('utm_campaign')).toBe('ad');
    expect(clicked.get('utm_source')).toBe('qa');
  }
  const clicks = vi.mocked(trackMotion).mock.calls.filter(([event]) => event === 'ui_click');
  expect(clicks).toHaveLength(3);
  for (const [, fields] of clicks) {
    const { entry_id, touchpoint_id } = fields as { entry_id: string; touchpoint_id: string };
    expect(entry_id).toBeTruthy();
    const matches = views().filter(([, view]) =>
      (view as { entry_id: string }).entry_id === entry_id);
    expect(matches).toHaveLength(1);
    expect(matches[0][1]).toMatchObject({ touchpoint_id, plan_tier: plan === 'cloud' ? 'unknown' : 'other' });
    expect(matches[0][1]).not.toHaveProperty('campaign_id');
    expect(matches[0][1]).not.toHaveProperty('offer_variant');
  }
});

it('waits for the gate refresh even when a bound account is already visible', async () => {
  await resolve(summary('max'));
  await act(async () => { closeMonetizationGate(); });
  response = Promise.withResolvers<Response>();
  await act(async () => { openConcurrencyGate(); });
  const gateViews = () => views().filter(([, fields]) => (fields as { touchpoint_id?: string }).touchpoint_id === 'ye_11');
  expect(document.querySelector('[data-testid="monetization-gate-cta"]')).toBeNull();
  expect(gateViews()).toHaveLength(1);
  await resolve(summary('pro', 'two', 'second'));
  expectBound('two', 'second');
  expect(gateViews()).toHaveLength(2);
  expect(gateViews()[1][1]).toMatchObject({ plan_tier: 'pro' });
});

it.each(['account', 'workspace', 'billing'])('waits for the replacement %s read when a gate refresh is superseded', async change => {
  await resolve(summary('max'));
  await act(async () => { closeMonetizationGate(); });
  response = Promise.withResolvers<Response>();
  const stale = response;
  await act(async () => { openConcurrencyGate(); });
  if (change === 'workspace') {
    await act(async () => {
      syncHostedActiveWorkspace({ id: 'second', slug: 'second', name: 'Second', role: 'owner', externalWorkspaceId: 'second' });
    });
  }
  if (change === 'billing') {
    response = Promise.withResolvers<Response>();
    await act(async () => { void refreshSibling.current!(true); });
  } else {
    await refresh();
  }
  await act(async () => { stale.resolve(summary('free')); });
  expect(currentPlan()).toBe('—');
  expect(document.querySelector('[data-testid="monetization-gate-cta"]')).toBeNull();
  const workspace = change === 'workspace' ? 'second' : 'first';
  await resolve(summary('pro', 'one', workspace));
  expectBound('one', workspace);
  expect(currentPlan()).toContain('Pro');
});

it('allows the cached offer when the current gate refresh fails', async () => {
  await resolve(summary('max'));
  for (let attempt = 0; attempt < 2; attempt++) {
    await act(async () => { closeMonetizationGate(); });
    response = Promise.withResolvers<Response>();
    await act(async () => { openConcurrencyGate(); });
    expect(currentPlan()).toBe('—');
    await resolve(new Response(null, { status: 503 }));
    expectBound('one', 'first');
    expect(currentPlan()).toContain('Max');
  }
});

it('drops the plan and billing cycle from every link while billing is unavailable', async () => {
  await act(async () => { closeMonetizationGate(); });
  await act(async () => { openConcurrencyGate({ recommendedPlan: 'ultra', billingCycle: 'yearly' }); });
  await resolve(summary('max', 'one', 'first', true));
  expect(links()).toHaveLength(3);
  for (const link of links()) {
    const params = new URL(link.href).searchParams;
    for (const key of ['plan', 'interval', 'billing_cycle', 'od_campaign_id']) expect(params.get(key)).toBeNull();
  }
});

it('sends a signed-out guest from the gate to sign in first', async () => {
  await resolve(Response.json({ authenticated: false }));
  const link = [...document.querySelectorAll<HTMLAnchorElement>('[role="dialog"] a[href]')].find(item => item.href.includes('/auth/'))!;
  expect(new URL(link.href).pathname).toMatch(/\/auth\/login$/);
});

it('offers only a neutral sidebar link when a paid interval is missing', async () => {
  await resolve(Response.json({
    authenticated: true,
    user: { id: 'one', appUserId: 'one' },
    activeWorkspace: { id: 'first', externalWorkspaceId: 'first' },
    billing: { plan: 'pro' },
  }));
  expect(host.querySelector('[data-bf-top-banner]')).toBeNull();
  const link = host.querySelector<HTMLAnchorElement>('section a')!;
  expect(link.textContent).toBe('View plans');
  expect(new URL(link.href).searchParams.has('od_campaign_id')).toBe(false);
  const sidebar = views().find(([, fields]) => (fields as { touchpoint_id?: string }).touchpoint_id === 'ye_04')!;
  expect(sidebar[1]).not.toHaveProperty('offer_variant');
  expect(sidebar[1]).not.toHaveProperty('billing_cycle');
});
