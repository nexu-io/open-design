// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MouseEvent } from 'react';

vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn() }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));
vi.mock('./reporting', async (original) => ({ ...(await original<typeof import('./reporting')>()), send: vi.fn() }));
const { gatewayRequest } = await import('./gatewayClient');
const { send } = await import('./reporting');
const { UPGRADE_PLANS_OPENED_EVENT, setMotionSignedIn } = await import('./trackingContext');
const { installUpgradeIntentResume, peekUpgradeIntent, resetUpgradeIntent, resumeUpgradeIntent, saveUpgradeIntent, UPGRADE_INTENT_TTL_MS } = await import('./upgradeIntent');
const { resetPendingUpgradeSignIn, routeUpgradeClick } = await import('./upgradeRouting');
const { campaignPricingUrl } = await import('./campaignAttribution');
const { setCachedCloudDisklessMode } = await import('../utils/cloudRuntime');
const { studioEvents } = await import('../../../tracking/events.ts');
const { validProperties } = await import('../../../tracking/core.ts');

const request = vi.mocked(gatewayRequest);
const entryId = '00000000-0000-4000-8000-000000000002';
const attribution = { hookId: 'agent_media_gate', entryId, studioId: 'game', modality: 'image' } as const;
const plans = { url: 'https://open-design.ai/dashboard?billing=plan', opened: true };
const account = (plan?: string, extra: Record<string, unknown> = {}) => ({ state: 'signed-in', consoleUrl: 'https://open-design.ai', ...(plan ? { plan } : {}), ...extra });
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
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => { request.mockReset(); vi.mocked(send).mockReset(); resetUpgradeIntent(); });
afterEach(() => { resetUpgradeIntent(); resetPendingUpgradeSignIn(); setMotionSignedIn(undefined); setCachedCloudDisklessMode(null); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('opens the plans dialog once, with the saved attribution, when the account comes back on Free', async () => {
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  serve({ 'settings/account': [account('free')], 'settings/account/subscription': [plans] });
  const opened = vi.fn();
  window.addEventListener(UPGRADE_PLANS_OPENED_EVENT, opened);
  expect(await resumeUpgradeIntent()).toBe(true);
  expect(request).toHaveBeenCalledWith('settings/account/subscription', 'POST', attribution);
  expect((opened.mock.calls[0]![0] as CustomEvent).detail).toMatchObject({ hookId: 'agent_media_gate', entryId, studioId: 'game' });
  const [name, props] = vi.mocked(send).mock.calls.find(call => call[0] === 'upgrade_resume_open')!;
  expect(props).toMatchObject({ hook_id: 'agent_media_gate', entry_id: entryId, destination: 'plans_dialog', resume_reason: 'agent_media_sign_in', studio_id: 'game', modality: 'image' });
  expect(validProperties(studioEvents, name as string, props)).toBe(true);
  // Used once: a second sign-in event opens nothing.
  expect(peekUpgradeIntent()).toBeNull();
  expect(await resumeUpgradeIntent()).toBe(false);
  expect(calls('settings/account/subscription')).toHaveLength(1);
  window.removeEventListener(UPGRADE_PLANS_OPENED_EVENT, opened);
});

it('preserves Super Agent attribution when the picker upgrade resumes after sign-in', async () => {
  const picker = { hookId: 'header_pricing', entryId, studioId: 'super_agent', modality: 'all' } as const;
  saveUpgradeIntent(picker, 'upgrade_sign_in_retry');
  serve({ 'settings/account': [account('free')], 'settings/account/subscription': [plans] });
  expect(await resumeUpgradeIntent()).toBe(true);
  expect(request).toHaveBeenCalledWith('settings/account/subscription', 'POST', picker);
  const [name, props] = vi.mocked(send).mock.calls.find(([event]) => event === 'upgrade_resume_open')!;
  expect(props).toMatchObject({ hook_id: picker.hookId, entry_id: entryId, studio_id: 'super_agent' });
  expect(validProperties(studioEvents, name, props)).toBe(true);
});

it('reads the plan with a billing refresh when the first read has none yet', async () => {
  saveUpgradeIntent(attribution, 'upgrade_sign_in_retry');
  serve({ 'settings/account': [account()], 'settings/account?refresh=true': [account('go')], 'settings/account/subscription': [plans] });
  expect(await resumeUpgradeIntent()).toBe(true);
});

it('drops the note without opening anything for Plus and above', async () => {
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  serve({ 'settings/account': [account('plus')] });
  expect(await resumeUpgradeIntent()).toBe(false);
  expect(peekUpgradeIntent()).toBeNull();
  expect(calls('settings/account/subscription')).toHaveLength(0);
});

it('keeps the note while signed out or while billing is unavailable', async () => {
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  serve({ 'settings/account': [{ state: 'signed-out', consoleUrl: 'https://open-design.ai' }] });
  expect(await resumeUpgradeIntent()).toBe(false);
  serve({ 'settings/account': [account('free', { billingUnavailable: true })] });
  expect(await resumeUpgradeIntent()).toBe(false);
  expect(peekUpgradeIntent()).not.toBeNull();
  expect(calls('settings/account/subscription')).toHaveLength(0);
});

it('keeps the note when the plan is still unknown or the dialog fails to open, and opens it on a later sign-in event', async () => {
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  serve({ 'settings/account': [account()], 'settings/account?refresh=true': [new Error('billing read failed')] });
  expect(await resumeUpgradeIntent()).toBe(false);
  expect(peekUpgradeIntent()).not.toBeNull();
  serve({ 'settings/account': [account('free')], 'settings/account/subscription': [new Error('service down')] });
  expect(await resumeUpgradeIntent()).toBe(false);
  expect(peekUpgradeIntent()).not.toBeNull();
  serve({ 'settings/account': [account('free')], 'settings/account/subscription': [plans] });
  expect(await resumeUpgradeIntent()).toBe(true);
  expect(peekUpgradeIntent()).toBeNull();
});

it('refreshes billing on return when no entry on screen claims the opened dialog', async () => {
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  serve({ 'settings/account': [account('free')], 'settings/account/subscription': [plans], 'settings/account?refresh=true': [account('plus')] });
  expect(await resumeUpgradeIntent()).toBe(true);
  expect(calls('settings/account?refresh=true')).toHaveLength(0);
  window.dispatchEvent(new Event('focus'));
  await flush(); await flush();
  expect(calls('settings/account?refresh=true')).toHaveLength(1);
  const refresh = vi.mocked(send).mock.calls.find(call => call[0] === 'entitlement_refresh_result')!;
  expect(refresh[1]).toMatchObject({ hook_id: 'agent_media_gate', entry_id: entryId, outcome: 'success', plan_changed: true });
  // One shot.
  window.dispatchEvent(new Event('focus'));
  await flush();
  expect(calls('settings/account?refresh=true')).toHaveLength(1);
});

it('does not reuse a note another tab already used', async () => {
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  window.localStorage.removeItem('opengame.upgradeIntent.v1');
  serve({ 'settings/account': [account('free')], 'settings/account/subscription': [plans] });
  expect(await resumeUpgradeIntent()).toBe(false);
  expect(request).not.toHaveBeenCalled();
});

it('tries once more for a sign-in announced while an attempt was still reading the account', async () => {
  saveUpgradeIntent(attribution, 'upgrade_sign_in_retry');
  let release!: (value: unknown) => void;
  const first = new Promise(resolve => { release = resolve; });
  let reads = 0;
  request.mockImplementation(async (path: string) => {
    if (path === 'settings/account') return (reads++ === 0 ? first : account('free')) as never;
    if (path === 'settings/account/subscription') return plans as never;
    throw new Error('unexpected ' + path);
  });
  const attempt = resumeUpgradeIntent();
  const again = resumeUpgradeIntent();
  release({ state: 'authorizing', consoleUrl: 'https://open-design.ai' });
  expect(await attempt).toBe(true);
  expect(await again).toBe(true);
  expect(calls('settings/account/subscription')).toHaveLength(1);
});

it('keeps the in-memory note when it could not be written to storage', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  expect(peekUpgradeIntent()).toMatchObject({ reason: 'agent_media_sign_in' });
  serve({ 'settings/account': [account('free')], 'settings/account/subscription': [plans] });
  expect(await resumeUpgradeIntent()).toBe(true);
});

it('expires after 30 minutes', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  vi.setSystemTime(Date.now() + UPGRADE_INTENT_TTL_MS + 1000);
  serve({ 'settings/account': [account('free')], 'settings/account/subscription': [plans] });
  expect(await resumeUpgradeIntent()).toBe(false);
  expect(request).not.toHaveBeenCalled();
});

it('resumes on a sign-in announced anywhere once installed, and only once for both announcers', async () => {
  serve({ 'settings/account': [{ state: 'signed-out', consoleUrl: 'https://open-design.ai' }] });
  installUpgradeIntentResume();
  await flush();
  saveUpgradeIntent(attribution, 'upgrade_sign_in_retry');
  serve({ 'settings/account': [account('free')], 'settings/account/subscription': [plans] });
  // The header and the sidebar both announce the same sign-in.
  window.dispatchEvent(new Event('motion:account-changed'));
  window.dispatchEvent(new Event('motion:account-changed'));
  await flush(); await flush(); await flush();
  expect(calls('settings/account/subscription')).toHaveLength(1);
});

it('remembers an upgrade click whose sign-in was cancelled, and a newer upgrade click replaces it', async () => {
  vi.useFakeTimers();
  setMotionSignedIn(false);
  serve({
    'settings/account': [{ state: 'signed-out', consoleUrl: 'https://open-design.ai' }, { state: 'authorizing', consoleUrl: 'https://open-design.ai' }, { state: 'signed-out', consoleUrl: 'https://open-design.ai' }],
    'settings/account/login': [{ state: 'authorizing', consoleUrl: 'https://open-design.ai' }],
  });
  const anchor = () => {
    const a = document.createElement('a');
    a.href = campaignPricingUrl('en', 'openmotion_header_pricing', entryId);
    return { currentTarget: a, preventDefault: vi.fn() } as unknown as MouseEvent<HTMLAnchorElement>;
  };
  routeUpgradeClick(anchor(), 'openmotion_header_pricing', entryId, { context: { studioId: 'header', modality: 'all' } });
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(1500);
  await vi.advanceTimersByTimeAsync(1500);
  // Nothing opened behind the visitor's back, but the upgrade is remembered with the click's own attribution.
  expect(calls('settings/account/subscription')).toHaveLength(0);
  expect(peekUpgradeIntent()).toMatchObject({ reason: 'upgrade_sign_in_retry', attribution: { hookId: 'header_pricing', entryId } });
  // A newer upgrade click lands by itself: the remembered one gives way.
  serve({ 'settings/account': [{ state: 'signed-out', consoleUrl: 'https://open-design.ai' }], 'settings/account/login': [{ state: 'authorizing', consoleUrl: 'https://open-design.ai' }] });
  routeUpgradeClick(anchor(), 'openmotion_header_pricing', entryId, { context: { studioId: 'header', modality: 'all' } });
  expect(peekUpgradeIntent()).toBeNull();
});

// Cloud builds have no local account service (`settings/account` does not exist there): the note is resumed from
// `/motion-api/account/summary` behind the guest-safe `/auth/session` probe, and the plans page opens through the
// same-origin upgrade handoff.
function cloudSession(authenticated: boolean) {
  const probe = vi.fn(async () => new Response(JSON.stringify({ authenticated }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  }));
  vi.stubGlobal('fetch', probe);
  return probe;
}

function openedCloudHandoffUrl(): URL {
  const call = vi.mocked(window.open).mock.calls[0];
  expect(call?.[1]).toBe('_blank');
  return new URL(String(call?.[0]));
}

it('resumes a cloud note from the account summary and opens the upgrade handoff on Free', async () => {
  setCachedCloudDisklessMode(true);
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  const probe = cloudSession(true);
  serve({ 'account/summary': [{ authenticated: true, billing: { plan: 'free' } }] });
  vi.spyOn(window, 'open').mockReturnValue({} as Window);
  const opened = vi.fn();
  window.addEventListener(UPGRADE_PLANS_OPENED_EVENT, opened);
  expect(await resumeUpgradeIntent()).toBe(true);
  expect(probe).toHaveBeenCalledWith('/auth/session', expect.objectContaining({ method: 'GET' }));
  expect(calls('account/summary')).toHaveLength(1);
  expect(calls('settings/account')).toHaveLength(0);
  const handoff = openedCloudHandoffUrl();
  expect(handoff.pathname).toBe('/auth/upgrade-handoff');
  expect(handoff.searchParams.get('requireAuth')).toBe('1');
  expect(handoff.searchParams.get('od_entry_source')).toBe('agent_media_gate');
  expect(handoff.searchParams.get('od_placement_id')).toBe('gui__studio__game__image');
  expect((opened.mock.calls[0]![0] as CustomEvent).detail).toMatchObject({ hookId: 'agent_media_gate', entryId, studioId: 'game' });
  // Used once: the handoff opened, so the note is gone.
  expect(peekUpgradeIntent()).toBeNull();
  window.removeEventListener(UPGRADE_PLANS_OPENED_EVENT, opened);
});

it('reads the cloud plan with a billing refresh when the summary has none yet', async () => {
  setCachedCloudDisklessMode(true);
  saveUpgradeIntent(attribution, 'upgrade_sign_in_retry');
  cloudSession(true);
  serve({ 'account/summary': [{ authenticated: true }], 'account/summary?refresh=true': [{ authenticated: true, billing: { plan: 'go' } }] });
  vi.spyOn(window, 'open').mockReturnValue({} as Window);
  expect(await resumeUpgradeIntent()).toBe(true);
  expect(calls('account/summary?refresh=true')).toHaveLength(1);
});

it('keeps the cloud note while the visitor has no session and never reads the summary', async () => {
  setCachedCloudDisklessMode(true);
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  cloudSession(false);
  expect(await resumeUpgradeIntent()).toBe(false);
  expect(request).not.toHaveBeenCalled();
  expect(peekUpgradeIntent()).not.toBeNull();
});

it('keeps the cloud note while billing is unavailable or the plan is still unknown', async () => {
  setCachedCloudDisklessMode(true);
  saveUpgradeIntent(attribution, 'agent_media_sign_in');
  cloudSession(true);
  serve({ 'account/summary': [{ authenticated: true, billing: { unavailable: true } }] });
  expect(await resumeUpgradeIntent()).toBe(false);
  expect(peekUpgradeIntent()).not.toBeNull();
  serve({ 'account/summary': [{ authenticated: true }], 'account/summary?refresh=true': [new Error('billing read failed')] });
  expect(await resumeUpgradeIntent()).toBe(false);
  expect(peekUpgradeIntent()).not.toBeNull();
  expect(calls('settings/account')).toHaveLength(0);
});

it('preserves billing=recharge when resuming a saved MCP balance-low intent in local and cloud modes', async () => {
  const rechargeAttribution = {
    hookId: 'mcp_balance_low' as const,
    entryId,
    studioId: 'mcp',
    modality: 'all' as const,
    placementId: 'local_app__mcp__all__media__mcp_402',
    billing: 'recharge' as const,
  };

  // 1. Local mode: resumes even when the signed-in account is already on Plus, posting billing=recharge.
  saveUpgradeIntent(rechargeAttribution, 'upgrade_sign_in_retry');
  expect(peekUpgradeIntent()).toMatchObject({ attribution: { billing: 'recharge', placementId: 'local_app__mcp__all__media__mcp_402' } });
  serve({
    'settings/account': [account('plus')],
    'settings/account/subscription': [{ url: 'https://open-design.ai/cloud/dashboard?billing=recharge', opened: true }],
  });
  expect(await resumeUpgradeIntent()).toBe(true);
  expect(request).toHaveBeenCalledWith('settings/account/subscription', 'POST', rechargeAttribution);
  expect(peekUpgradeIntent()).toBeNull();

  // 2. Cloud mode: opens /auth/upgrade-handoff with billing=recharge and explicit MCP placementId.
  setCachedCloudDisklessMode(true);
  saveUpgradeIntent(rechargeAttribution, 'upgrade_sign_in_retry');
  cloudSession(true);
  serve({ 'account/summary': [{ authenticated: true, billing: { plan: 'plus' } }] });
  vi.spyOn(window, 'open').mockReturnValue({} as Window);
  expect(await resumeUpgradeIntent()).toBe(true);
  const handoff = openedCloudHandoffUrl();
  expect(handoff.pathname).toBe('/auth/upgrade-handoff');
  expect(handoff.searchParams.get('billing')).toBe('recharge');
  expect(handoff.searchParams.get('od_entry_source')).toBe('mcp_balance_low');
  expect(handoff.searchParams.get('od_placement_id')).toBe('local_app__mcp__all__media__mcp_402');
  expect(peekUpgradeIntent()).toBeNull();
});
