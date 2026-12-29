// @vitest-environment happy-dom
import { authPrefixes, mountAuthPrefix } from './publicBaseTestUtils';
import * as accountOffer from './accountOffer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MouseEvent } from 'react';

vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn() }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));
const { gatewayRequest } = await import('./gatewayClient');
const { UPGRADE_PLANS_OPENED_EVENT, setMotionSignedIn } = await import('./trackingContext');
const { resetPendingUpgradeSignIn, routeUpgradeClick, upgradeDestination } = await import('./upgradeRouting');
const { campaignPricingUrl } = await import('./campaignAttribution');
const { setCachedCloudDisklessMode, warmCloudDisklessMode } = await import('../utils/cloudRuntime');
const { attributedEntryId, currentProductId } = await import('../../../shared/product-identity');
const { studioEvents } = await import('../../../tracking/events.ts');
const { validProperties } = await import('../../../tracking/core.ts');

const request = vi.mocked(gatewayRequest);
const entryId = '00000000-0000-4000-8000-000000000001';
function clickOn(href: string) {
  const anchor = document.createElement('a');
  anchor.href = href;
  const event = { currentTarget: anchor, defaultPrevented: false, preventDefault: vi.fn() };
  return event as unknown as MouseEvent<HTMLAnchorElement> & { preventDefault: ReturnType<typeof vi.fn> };
}
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

// A top-level browser tab: the Pricing fallback navigates the tab itself, so no popup blocker can swallow it.
let assign: ReturnType<typeof vi.fn>;
beforeEach(() => { request.mockReset(); vi.spyOn(window, 'open').mockReturnValue(null); assign = vi.fn(); vi.spyOn(window.location, 'assign').mockImplementation(assign as never); });
afterEach(() => { resetPendingUpgradeSignIn(); setMotionSignedIn(undefined); setCachedCloudDisklessMode(null); vi.useRealTimers(); vi.restoreAllMocks(); });

const signedOut = { state: 'signed-out', consoleUrl: 'https://open-design.ai' };
const authorizing = { state: 'authorizing', consoleUrl: 'https://open-design.ai', authorizationUrl: 'https://open-design.ai/activate?code=AB' };
const signedInAccount = { state: 'signed-in', consoleUrl: 'https://open-design.ai' };
const plans = { url: 'https://open-design.ai/dashboard?billing=plan', opened: true };
/** Answers each local service path from a queue; the last answer of a path repeats. */
function serve(answers: Record<string, unknown[]>) {
  request.mockImplementation(async (path: string) => {
    const queue = answers[path];
    if (!queue?.length) throw new Error('unexpected ' + path);
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (next instanceof Error) throw next;
    return next as never;
  });
}
const calls = (path: string) => request.mock.calls.filter(call => call[0] === path);

it('signs a guest in with the click attribution, then opens the plans dialog once the sign-in finishes', async () => {
  vi.useFakeTimers();
  for (const state of [false, undefined]) {
    request.mockReset();
    setMotionSignedIn(state);
    expect(upgradeDestination()).toBe('sign_in');
    // First read: signed out. Polls: still authorizing, then signed in.
    serve({
      'settings/account': [signedOut, authorizing, signedInAccount],
      'settings/account/login': [authorizing],
      'settings/account/subscription': [plans],
    });
    const changed = vi.fn();
    window.addEventListener('motion:account-changed', changed);
    const plansOpened = vi.fn();
    window.addEventListener(UPGRADE_PLANS_OPENED_EVENT, plansOpened);
    const event = clickOn(campaignPricingUrl('zh-CN', 'openmotion_header_pricing', entryId));
    const report = vi.fn();
    routeUpgradeClick(event, 'openmotion_header_pricing', entryId, { context: { studioId: 'header', modality: 'all' }, report });
    // The Pricing navigation is cancelled: nobody lands on public Pricing to sign in there.
    expect(event.preventDefault).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    // The sign-in carries the click's whole attribution, placement included.
    expect(request).toHaveBeenCalledWith('settings/account/login', 'POST', { hookId: 'header_pricing', entryId, studioId: 'header', modality: 'all' });
    expect(report).toHaveBeenCalledExactlyOnceWith('sign_in');
    expect(calls('settings/account/subscription')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1500);
    expect(calls('settings/account/subscription')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1500);
    // Same od_entry_source / od_entry_id / od_placement_id as the click: the service builds them from these fields.
    expect(request).toHaveBeenCalledWith('settings/account/subscription', 'POST', { hookId: 'header_pricing', entryId, studioId: 'header', modality: 'all' });
    expect(upgradeDestination()).toBe('amr_plans');
    expect(changed).toHaveBeenCalled();
    // Arms the entry's checkout-return refresh again, with the click's hook and entry.
    expect(plansOpened).toHaveBeenCalledOnce();
    expect((plansOpened.mock.calls[0]![0] as CustomEvent).detail).toMatchObject({ hookId: 'header_pricing', entryId, studioId: 'header' });
    // Opens once: later polls do nothing.
    await vi.advanceTimersByTimeAsync(6000);
    expect(calls('settings/account/subscription')).toHaveLength(1);
    expect(window.open).not.toHaveBeenCalled();
    window.removeEventListener('motion:account-changed', changed);
    window.removeEventListener(UPGRADE_PLANS_OPENED_EVENT, plansOpened);
  }
});

it('opens the plans dialog at once when the account is signed in but the page had not learned it yet', async () => {
  setMotionSignedIn(false);
  serve({ 'settings/account': [signedInAccount], 'settings/account/subscription': [plans] });
  const report = vi.fn();
  const changed = vi.fn();
  window.addEventListener('motion:account-changed', changed);
  routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'opengame_studio_free_gate', entryId, { report });
  await flush();
  window.removeEventListener('motion:account-changed', changed);
  // The header and provider state catch up with the sign-in the click found.
  expect(changed).toHaveBeenCalled();
  expect(calls('settings/account/login')).toHaveLength(0);
  expect(calls('settings/account/subscription')).toHaveLength(1);
  expect(report).toHaveBeenCalledExactlyOnceWith('amr_plans');
});

it('opens nothing when the sign-in is cancelled, and lets a newer click replace a waiting one', async () => {
  vi.useFakeTimers();
  setMotionSignedIn(false);
  serve({ 'settings/account': [signedOut, authorizing, signedOut], 'settings/account/login': [authorizing], 'settings/account/subscription': [plans] });
  routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'openmotion_bf_banner', entryId);
  await vi.advanceTimersByTimeAsync(4500);
  await vi.advanceTimersByTimeAsync(6000);
  expect(calls('settings/account/subscription')).toHaveLength(0);
  expect(window.open).not.toHaveBeenCalled();

  // Two clicks while authorizing: only the newer click's attribution reaches the plans dialog.
  request.mockReset();
  const newer = '00000000-0000-4000-8000-000000000002';
  serve({ 'settings/account': [authorizing, authorizing, authorizing, signedInAccount], 'settings/account/login': [authorizing], 'settings/account/subscription': [plans] });
  routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'openmotion_bf_banner', entryId);
  await vi.advanceTimersByTimeAsync(0);
  routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'openmotion_bf_banner', newer);
  await vi.advanceTimersByTimeAsync(6000);
  expect(calls('settings/account/subscription')).toHaveLength(1);
  expect(calls('settings/account/subscription')[0]![2]).toMatchObject({ entryId: newer });
});

it('falls back to Pricing when the account turns out signed in but the plans dialog cannot open', async () => {
  setMotionSignedIn(false);
  serve({ 'settings/account': [signedInAccount], 'settings/account/subscription': [new Error('offline')] });
  const report = vi.fn();
  routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'openmotion_bf_banner', entryId, { report });
  await flush();
  expect(assign).toHaveBeenCalledExactlyOnceWith('https://open-design.ai/pricing/');
  expect(window.open).not.toHaveBeenCalled();
  expect(report).toHaveBeenCalledExactlyOnceWith('landing_pricing');
});

it('opens the plans dialog once when two clicks race on an account the page had not learned was signed in', async () => {
  setMotionSignedIn(false);
  serve({ 'settings/account': [signedInAccount], 'settings/account/subscription': [plans] });
  const newer = '00000000-0000-4000-8000-000000000002';
  const olderReport = vi.fn(), newerReport = vi.fn();
  routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'openmotion_bf_banner', entryId, { report: olderReport });
  routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'openmotion_bf_banner', newer, { report: newerReport });
  await flush();
  expect(calls('settings/account/subscription')).toHaveLength(1);
  expect(calls('settings/account/subscription')[0]![2]).toMatchObject({ entryId: newer });
  // One dialog, one plans landing: the replaced click does not claim it.
  expect(olderReport).toHaveBeenCalledExactlyOnceWith('sign_in');
  expect(newerReport).toHaveBeenCalledExactlyOnceWith('amr_plans');
});

it('lands on Pricing when the plans dialog cannot open after the sign-in, and keeps waiting past five minutes', async () => {
  vi.useFakeTimers();
  setMotionSignedIn(false);
  const pricing = campaignPricingUrl('en', 'opengame_studio_free_gate', entryId, { studioId: 'game', modality: 'image' });
  const waiting = Array.from({ length: 240 }, () => authorizing);
  serve({ 'settings/account': [signedOut, ...waiting, signedInAccount], 'settings/account/login': [authorizing], 'settings/account/subscription': [new Error('offline')] });
  routeUpgradeClick(clickOn(pricing), 'opengame_studio_free_gate', entryId, { context: { studioId: 'game', modality: 'image' } });
  // Six minutes of authorizing polls, then the sign-in finishes.
  await vi.advanceTimersByTimeAsync(241 * 1500 + 100);
  expect(calls('settings/account/subscription')).toHaveLength(1);
  expect(assign).toHaveBeenCalledExactlyOnceWith(pricing);
  expect(window.open).not.toHaveBeenCalled();
});

it('lets a signed-in click take over a waiting sign-in, and a replaced click that fails opens nothing', async () => {
  vi.useFakeTimers();
  setMotionSignedIn(false);
  const newer = '00000000-0000-4000-8000-000000000002';
  serve({ 'settings/account': [signedOut, signedInAccount], 'settings/account/login': [authorizing], 'settings/account/subscription': [plans] });
  routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'openmotion_bf_banner', entryId);
  await vi.advanceTimersByTimeAsync(0);
  // The header learned of the sign-in first and the visitor clicks again before the waiting click's next poll.
  setMotionSignedIn(true);
  routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'openmotion_bf_banner', newer);
  await vi.advanceTimersByTimeAsync(6000);
  expect(calls('settings/account/subscription')).toHaveLength(1);
  expect(calls('settings/account/subscription')[0]![2]).toMatchObject({ entryId: newer });

  request.mockReset(); vi.mocked(window.open).mockClear();
  setMotionSignedIn(false);
  let failOlder!: (reason: Error) => void;
  request.mockImplementationOnce(() => new Promise((_resolve, reject) => { failOlder = reject; }) as never);
  serve({ 'settings/account': [signedOut], 'settings/account/login': [authorizing] });
  const report = vi.fn();
  routeUpgradeClick(clickOn('https://open-design.ai/pricing/?older'), 'openmotion_bf_banner', entryId, { report });
  routeUpgradeClick(clickOn('https://open-design.ai/pricing/?newer'), 'openmotion_bf_banner', newer);
  failOlder(new Error('offline'));
  await vi.advanceTimersByTimeAsync(0);
  expect(window.open).not.toHaveBeenCalled();
  expect(assign).not.toHaveBeenCalled();
  expect(report).toHaveBeenCalledExactlyOnceWith('sign_in');
});

it('opens the activation page itself when the connector could not open a browser', async () => {
  vi.useFakeTimers();
  setMotionSignedIn(false);
  const blocked = { ...authorizing, browserOpened: false };
  serve({ 'settings/account': [signedOut, blocked], 'settings/account/login': [authorizing] });
  routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'openmotion_bf_banner', entryId);
  await vi.advanceTimersByTimeAsync(4500);
  expect(window.open).toHaveBeenCalledExactlyOnceWith(authorizing.authorizationUrl, '_blank', 'noopener,noreferrer');
});

it('falls back to the Pricing link when a guest sign-in cannot start', async () => {
  for (const login of [new Error('offline'), { ...signedOut, errorCode: 'connector_unavailable' }]) {
    request.mockReset(); assign.mockClear();
    setMotionSignedIn(false);
    serve({ 'settings/account': [signedOut], 'settings/account/login': [login] });
    const pricing = campaignPricingUrl('en', 'opengame_publish_unlisted', entryId, { studioId: 'game', modality: 'all' });
    const report = vi.fn();
    routeUpgradeClick(clickOn(pricing), 'opengame_publish_unlisted', entryId, { context: { studioId: 'game', modality: 'all' }, report });
    await flush();
    expect(assign).toHaveBeenCalledExactlyOnceWith(pricing);
  expect(window.open).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledExactlyOnceWith('landing_pricing');
  }
});

it('opens the console plans dialog for a signed-in account with the attribution of the Pricing link', async () => {
  setMotionSignedIn(true);
  request.mockResolvedValue({ url: 'https://open-design.ai/dashboard?billing=plan', opened: true });
  const pricing = campaignPricingUrl('en', 'opengame_publish_unlisted', entryId, { studioId: 'game', modality: 'all' });
  const event = clickOn(pricing);
  const report = vi.fn();
  routeUpgradeClick(event, 'opengame_publish_unlisted', entryId, { context: { studioId: 'game', modality: 'all' }, report });
  expect(event.preventDefault).toHaveBeenCalled();
  // Reported once the dialog opened, not at click time.
  expect(report).not.toHaveBeenCalled();
  await flush();
  expect(report).toHaveBeenCalledExactlyOnceWith('amr_plans');
  // Same od_entry_source / od_entry_id / od_placement_id as the Pricing link: the service builds them from these fields.
  expect(request).toHaveBeenCalledWith('settings/account/subscription', 'POST', { hookId: 'game_publish_unlisted_upgrade', entryId, studioId: 'game', modality: 'all' });
  expect(new URL(pricing).searchParams.get('od_entry_source')).toBe('game_publish_unlisted_upgrade');
  expect(window.open).not.toHaveBeenCalled();
});

it('honours an entry that knows its own sign-in state, and falls back to Pricing when the service fails', async () => {
  setMotionSignedIn(undefined);
  request.mockRejectedValue(new Error('offline'));
  const pricing = campaignPricingUrl('en', 'opengame_agent_upgrade', entryId, { studioId: 'game', modality: 'all' });
  const report = vi.fn();
  routeUpgradeClick(clickOn(pricing), 'opengame_agent_upgrade', entryId, { context: { studioId: 'game', modality: 'all' }, signedIn: true, report });
  await flush();
  expect(assign).toHaveBeenCalledWith(pricing);
  expect(window.open).not.toHaveBeenCalled();
  // The click landed on Pricing, so it reports Pricing.
  expect(report).toHaveBeenCalledExactlyOnceWith('landing_pricing');
});

it('opens the returned address in a new tab when the service could not launch a browser', async () => {
  setMotionSignedIn(true);
  request.mockResolvedValue({ url: 'https://open-design.ai/login?intentId=abc', opened: false });
  const report = vi.fn();
  routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'openmotion_bf_banner', entryId, { report });
  await flush();
  expect(window.open).toHaveBeenCalledWith('https://open-design.ai/login?intentId=abc', '_blank', 'noopener,noreferrer');
  expect(report).toHaveBeenCalledExactlyOnceWith('amr_plans');
});

it('registers destination in the closed click schema', () => {
  expect(validProperties(studioEvents, 'ui_click', { page_name: 'studio', area: 'header', element: 'open_pricing', destination: 'amr_plans' })).toBe(true);
  expect(validProperties(studioEvents, 'ui_click', { page_name: 'studio', area: 'header', element: 'open_pricing', destination: 'sign_in' })).toBe(true);
  expect(validProperties(studioEvents, 'ui_click', { page_name: 'studio', area: 'header', element: 'open_pricing', destination: 'checkout' })).toBe(false);
});

// Cloud builds have no local account service: `settings/account` and `settings/account/login` do not exist there, so
// every upgrade click must reach the same-origin handoff without touching them, inside the click gesture.
function openedHandoffUrl(): URL {
  const call = vi.mocked(window.open).mock.calls[0];
  expect(call?.[1]).toBe('_blank');
  return new URL(String(call?.[0]));
}

it('navigates the current tab to the cloud upgrade handoff inside a guest click, never the local account service', async () => {
  setCachedCloudDisklessMode(true);
  setMotionSignedIn(false);
  const report = vi.fn();
  const event = clickOn('https://open-design.ai/pricing/');
  routeUpgradeClick(event, 'openmotion_header_pricing', entryId, { context: { studioId: 'header', modality: 'all' }, report });
  // Same-tab navigation avoids popup blockers and stale guest tabs after sign-in + checkout return.
  expect(assign).toHaveBeenCalledOnce();
  expect(window.open).not.toHaveBeenCalled();
  const handoff = new URL(String(assign.mock.calls[0]?.[0]));
  expect(handoff.pathname).toBe('/auth/upgrade-handoff');
  // `requireAuth=1` signs a guest in first and still binds the landing to the visitor's own console session.
  expect(handoff.searchParams.get('requireAuth')).toBe('1');
  expect(handoff.searchParams.get('targetPath')).toBe('/dashboard');
  expect(handoff.searchParams.get('billing')).toBe('plan');
  expect(handoff.searchParams.get('od_origin')).toBe(currentProductId());
  expect(handoff.searchParams.get('od_entry_source')).toBe('header_pricing');
  expect(handoff.searchParams.get('od_entry_id')).toBe(attributedEntryId(entryId));
  expect(handoff.searchParams.get('od_placement_id')).toBe('gui__studio__header__all');
  await flush();
  expect(event.preventDefault).toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  expect(report).toHaveBeenCalledExactlyOnceWith('sign_in');
});

it('keeps the cloud handoff (never unbound Pricing) even when window.open returns null for a guest click', async () => {
  setCachedCloudDisklessMode(true);
  setMotionSignedIn(false);
  const pricing = campaignPricingUrl('en', 'opengame_publish_unlisted', entryId, { studioId: 'game', modality: 'all' });
  const report = vi.fn();
  routeUpgradeClick(clickOn(pricing), 'opengame_publish_unlisted', entryId, { context: { studioId: 'game', modality: 'all' }, report });
  await flush();
  expect(window.open).not.toHaveBeenCalled();
  expect(assign).toHaveBeenCalledOnce();
  const handoff = new URL(String(assign.mock.calls[0]?.[0]));
  expect(handoff.pathname).toBe('/auth/upgrade-handoff');
  expect(handoff.searchParams.get('requireAuth')).toBe('1');
  expect(report).toHaveBeenCalledExactlyOnceWith('sign_in');
});

it('falls back to same-tab cloud handoff instead of unbound Pricing when popup is blocked for a signed-in click', async () => {
  setCachedCloudDisklessMode(true);
  setMotionSignedIn(true);
  // window.open is mocked to return null by default in beforeEach (blocked popup)
  const report = vi.fn();
  routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'opengame_studio_free_gate', entryId, { context: { studioId: 'game', modality: 'image' }, report });
  await flush();
  expect(window.open).toHaveBeenCalledOnce();
  expect(assign).toHaveBeenCalledOnce();
  const handoff = new URL(String(assign.mock.calls[0]?.[0]));
  expect(handoff.pathname).toBe('/auth/upgrade-handoff');
  expect(handoff.searchParams.get('requireAuth')).toBe('1');
  expect(report).toHaveBeenCalledExactlyOnceWith('amr_plans');
});

it('opens the cloud handoff for a signed-in click instead of the local subscription service', async () => {
  setCachedCloudDisklessMode(true);
  setMotionSignedIn(true);
  vi.mocked(window.open).mockReturnValue({} as Window);
  const report = vi.fn();
  routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'opengame_studio_free_gate', entryId, { context: { studioId: 'game', modality: 'image' }, report });
  await flush();
  const handoff = openedHandoffUrl();
  expect(handoff.pathname).toBe('/auth/upgrade-handoff');
  expect(handoff.searchParams.get('requireAuth')).toBe('1');
  expect(handoff.searchParams.get('od_placement_id')).toBe('gui__studio__game__image');
  expect(request).not.toHaveBeenCalled();
  expect(report).toHaveBeenCalledExactlyOnceWith('amr_plans');
});

it('does not double-navigate to Pricing when setting opener on the opened cloud handoff tab throws under COOP', async () => {
  setCachedCloudDisklessMode(true);
  setMotionSignedIn(true);
  const coopWindow = Object.defineProperty({}, 'opener', {
    set() {
      throw new DOMException('Blocked a frame with origin from accessing a cross-origin frame.', 'SecurityError');
    },
  });
  vi.mocked(window.open).mockReturnValue(coopWindow as Window);
  const report = vi.fn();
  const pricing = campaignPricingUrl('zh-CN', 'opengame_studio_free_gate', entryId, { studioId: 'game', modality: 'image' });
  routeUpgradeClick(clickOn(pricing), 'opengame_studio_free_gate', entryId, { context: { studioId: 'game', modality: 'image' }, report });
  await flush();
  expect(window.open).toHaveBeenCalledOnce();
  expect(assign).not.toHaveBeenCalled();
  expect(report).toHaveBeenCalledExactlyOnceWith('amr_plans');
});

it('does not navigate same-tab inside an embedded iframe for cloud upgrade clicks', async () => {
  setCachedCloudDisklessMode(true);
  const originalParent = Object.getOwnPropertyDescriptor(window, 'parent');
  Object.defineProperty(window, 'parent', { value: {} as Window, configurable: true });
  try {
    // Embedded guest click: opens handoff in a new tab when allowed, never calls location.assign.
    setMotionSignedIn(false);
    const openedTab = { opener: window as Window | null };
    vi.mocked(window.open).mockReturnValueOnce(openedTab as unknown as Window);
    const guestReport = vi.fn();
    routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'openmotion_header_pricing', entryId, { context: { studioId: 'header', modality: 'all' }, report: guestReport });
    await flush();
    expect(assign).not.toHaveBeenCalled();
    expect(openedHandoffUrl().pathname).toBe('/auth/upgrade-handoff');
    expect(openedTab.opener).toBeNull();
    expect(guestReport).toHaveBeenCalledExactlyOnceWith('sign_in');

    // Embedded guest or signed-in click when popup is blocked: never falls back to same-tab location.assign.
    for (const signedIn of [false, true]) {
      vi.mocked(window.open).mockReset().mockReturnValue(null);
      assign.mockClear();
      setMotionSignedIn(signedIn);
      const pricing = campaignPricingUrl('en', 'opengame_studio_free_gate', entryId, { studioId: 'game', modality: 'image' });
      const blockedReport = vi.fn();
      routeUpgradeClick(clickOn(pricing), 'opengame_studio_free_gate', entryId, { context: { studioId: 'game', modality: 'image' }, report: blockedReport });
      await flush();
      expect(assign).not.toHaveBeenCalled();
      expect(blockedReport).toHaveBeenCalledExactlyOnceWith('landing_pricing');
      expect(vi.mocked(window.open).mock.calls[0]?.[1]).toBe('_blank');
    }
  } finally {
    if (originalParent) Object.defineProperty(window, 'parent', originalParent);
    else Reflect.deleteProperty(window, 'parent');
  }
});

it('drops a superseded guest click after an in-flight cloud probe resolves', async () => {
  let resolveProbe!: (res: Response) => void;
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
    () => new Promise<Response>(resolve => { resolveProbe = resolve; }),
  );
  try {
    setCachedCloudDisklessMode(null);
    setMotionSignedIn(false);
    warmCloudDisklessMode();
    const olderReport = vi.fn();
    const newerReport = vi.fn();
    const newer = '00000000-0000-4000-8000-000000000002';
    const openedTab = { opener: window as Window | null };
    vi.mocked(window.open).mockReturnValue(openedTab as unknown as Window);

    routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'openmotion_header_pricing', entryId, { report: olderReport });
    // Newer signed-in click arrives while the cloud probe is still in flight.
    setMotionSignedIn(true);
    routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'opengame_studio_free_gate', newer, { report: newerReport });

    resolveProbe(new Response(JSON.stringify({ mode: 'cloud-diskless', diskless: true }), { status: 200, headers: { 'content-type': 'application/json' } }));
    await flush();
    await flush();

    // The older superseded guest click must not hijack the current tab via location.assign.
    expect(assign).not.toHaveBeenCalled();
    expect(olderReport).toHaveBeenCalledExactlyOnceWith('sign_in');
    expect(newerReport).toHaveBeenCalledExactlyOnceWith('amr_plans');
    const handoff = openedHandoffUrl();
    expect(handoff.pathname).toBe('/auth/upgrade-handoff');
    expect(handoff.searchParams.get('od_entry_id')).toBe(attributedEntryId(newer));
  } finally {
    fetchSpy.mockRestore();
  }
});

it.each(authPrefixes.flatMap(prefix => [false, true].map(signedIn => ({ prefix, signedIn }))))(
  'preserves the same-tab upgrade handoff with auth prefix "$prefix" and signedIn=$signedIn',
  async ({ prefix, signedIn }) => {
    mountAuthPrefix(prefix);
    setCachedCloudDisklessMode(true);
    const build = vi.spyOn(accountOffer, 'buildCloudSubscriptionUrl');
    routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'opengame_studio_free_gate', entryId, { signedIn });
    await flush();
    const target = new URL(build.mock.results[0]!.value);
    expect(target.pathname).toBe('/auth/upgrade-handoff');
    expect(window.open).toHaveBeenCalledTimes(signedIn ? 1 : 0);
    expect(assign).toHaveBeenCalledExactlyOnceWith(target.origin + prefix + target.pathname + target.search);
  },
);

it.each(authPrefixes)('keeps an already public sign-in handoff intact on "%s"', async prefix => {
  mountAuthPrefix(prefix);
  setCachedCloudDisklessMode(true);
  const login = window.location.origin + prefix + '/auth/login?returnTo=%2Fauth%2Fupgrade-handoff%3FrequireAuth%3D1';
  vi.spyOn(accountOffer, 'buildCloudSubscriptionUrl').mockReturnValue(login);
  routeUpgradeClick(clickOn('https://open-design.ai/pricing/'), 'opengame_studio_free_gate', entryId, { signedIn: false });
  await flush();
  expect(assign).toHaveBeenCalledExactlyOnceWith(login);
});

it('forwards recommendedPlan and billingCycle on both local subscription POST and cloud handoff links', async () => {
  setMotionSignedIn(true);
  request.mockResolvedValue({ url: 'https://open-design.ai/dashboard?billing=plan', opened: true });
  const pricing = campaignPricingUrl('en', 'opengame_resolution_gate', entryId, {
    studioId: 'motion',
    modality: 'video',
    recommendedPlan: 'pro',
    billingCycle: 'yearly',
  });
  routeUpgradeClick(clickOn(pricing), 'opengame_resolution_gate', entryId, {
    context: {
      studioId: 'motion',
      modality: 'video',
      recommendedPlan: 'pro',
      billingCycle: 'yearly',
    },
  });
  await flush();
  expect(request).toHaveBeenCalledWith('settings/account/subscription', 'POST', {
    hookId: 'studio_res_gate',
    entryId,
    studioId: 'motion',
    modality: 'video',
    recommendedPlan: 'pro',
    billingCycle: 'yearly',
  });

  request.mockReset();
  setCachedCloudDisklessMode(true);
  vi.mocked(window.open).mockReturnValue({} as Window);
  routeUpgradeClick(clickOn(pricing), 'opengame_resolution_gate', entryId, {
    context: {
      studioId: 'motion',
      modality: 'video',
      recommendedPlan: 'pro',
      billingCycle: 'yearly',
    },
  });
  await flush();
  const handoff = openedHandoffUrl();
  expect(handoff.searchParams.get('plan')).toBe('pro');
  expect(handoff.searchParams.get('plan_id')).toBe('pro');
  expect(handoff.searchParams.get('interval')).toBe('yearly');
  expect(handoff.searchParams.get('billing_interval')).toBe('yearly');
  expect(handoff.searchParams.get('billing_cycle')).toBe('yearly');
});
