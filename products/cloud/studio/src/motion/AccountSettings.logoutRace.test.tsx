// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, expect, it, vi } from 'vitest';

const hooks = await vi.hoisted(async () => {
  const { amrTestOrigin } = await import('../api/amrSession.testHelpers');
  // The merged host announces its public base before any module reads it.
  const meta = document.createElement('meta');
  meta.name = 'od-public-base';
  meta.content = '/studio';
  meta.dataset.origin = window.location.origin;
  meta.dataset.api = '/studio/_api/site';
  meta.dataset.auth = '/studio/_api/game';
  meta.dataset.assets = '/studio-assets/game/abc1234';
  meta.dataset.amrSignoutEnabled = '1';
  meta.dataset.amrSignoutOrigin = amrTestOrigin;
  document.head.appendChild(meta);
  // Node shares native channels across Vitest workers. Give this simulated origin its own namespace.
  const scope = crypto.randomUUID();
  const receivers = new Map<string, BroadcastChannel>();
  vi.stubGlobal('BroadcastChannel', class extends BroadcastChannel {
    constructor(name: string) {
      super(`${scope}:${name}`);
      if (!receivers.has(name)) receivers.set(name, this);
    }
  });
  return { request: vi.fn(), receivers };
});
vi.mock('../utils/motionLane', async original => ({
  ...await original<typeof import('../utils/motionLane')>(), redirectAfterLogout: vi.fn(),
}));
vi.mock('./gatewayClient', () => ({ gatewayRequest: hooks.request }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));
vi.mock('./entitlementModalBus', async importOriginal => ({
  ...await importOriginal<typeof import('./entitlementModalBus')>(),
  isCloudWebMode: () => true,
}));

import { resolveUrl, signoutUrl } from '../api/amrSession.testHelpers';
import { safeLocalStorage } from '../utils/safeStorage';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { getHostedAccountState, resetAccountSummaryCacheForTest, signOutHostedAccount, useAccountSummary } from './AccountSettings';
import { getPrivateSwrIdentity, setPrivateSwrIdentity } from './swrCache';
import { OD_SESSION_CHANNEL_NAME, resetOdSessionChannelForTest, subscribeMergedSessionChanges } from './odSessionChannel';

afterAll(() => {
  resetOdSessionChannelForTest();
  vi.unstubAllGlobals();
});

const signedIn = { authenticated: true, user: { id: 'u1', email: 'a@example.test', displayName: 'A', appUserId: 'app-a' } };
const summaryReads = () => hooks.request.mock.calls.filter(([route]) => String(route).startsWith('settings/account') || String(route).startsWith('account/summary')).length;

const logout = { type: 'od-session-changed', source: 'cloud', reason: 'logout' };
const signedOut = { type: 'signed_out', confirmedAtMs: 123 };
const guest = { authenticated: false };

async function mountSessionConsumer() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  setPrivateSwrIdentity(null);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ current: { appUserId: 'app-a', sessionId: 'S1' } })));
  hooks.request.mockReset().mockResolvedValueOnce(signedIn);
  const accounts: Array<string | undefined> = [];
  const Consumer = () => {
    const account = useAccountSummary().account;
    accounts.push(account?.userId ?? account?.state);
    return null;
  };
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(Consumer)));
  expect(accounts.at(-1)).toBe('u1');
  return { accounts, before: summaryReads(), unmount: () => act(() => root.unmount()) };
}

// Deliver to the actual subscribed channel and drain React work before the next notice.
async function deliver(channel: string, data: unknown) {
  const receiver = hooks.receivers.get(channel);
  if (!receiver) throw new Error(`No subscription for ${channel}`);
  const sender = new BroadcastChannel(channel);
  try {
    const echo = vi.fn();
    sender.addEventListener('message', echo);
    await act(async () => {
      const delivered = new Promise<void>(resolve => {
        receiver.addEventListener('message', () => resolve(), { once: true });
      });
      sender.postMessage(data);
      await delivered;
    });
    expect(echo).not.toHaveBeenCalled();
  } finally {
    sender.close();
  }
}

// Exercise each tab's mounted application in turn so their window events and account stores stay separate.
// Capture the real outbound messages before replaying them to the receiving menu in either order.
async function captureSenderLogout() {
  const { accounts, before, unmount } = await mountSessionConsumer();
  const onChange = vi.fn();
  const unsubscribe = subscribeMergedSessionChanges(onChange);
  const site = new BroadcastChannel(OD_SESSION_CHANNEL_NAME);
  const auth = new BroadcastChannel('od-auth-session');
  const nextNotice = (channel: BroadcastChannel) => new Promise<unknown>(resolve => {
    channel.addEventListener('message', event => resolve(event.data), { once: true });
  });
  try {
    const messages = Promise.all([nextNotice(site), nextNotice(auth)]);
    const fetcher = vi.fn(async (input: string) => {
      if (input === '/auth/logout') return Response.json({ ok: true });
      if (input === resolveUrl) return Response.json({ current: { appUserId: 'app-a', sessionId: 'S1' } });
      if (input === signoutUrl) return Response.json({ success: true });
      throw new Error('Unexpected session request');
    });
    vi.stubGlobal('fetch', fetcher);
    await act(async () => { await signOutHostedAccount(); });
    const [siteNotice, authNotice] = await messages;
    expect(siteNotice).toEqual({ type: 'od-session-changed', source: 'studio', reason: 'logout' });
    expect(authNotice).toEqual({ type: 'signed_out', confirmedAtMs: expect.any(Number) });
    expect(accounts.at(-1)).toBe('signed-out');
    expect(onChange).not.toHaveBeenCalled();
    expect(summaryReads()).toBe(before);

    // A real peer change must still wake the same mounted sender.
    hooks.request.mockResolvedValueOnce(guest);
    await deliver('od-auth-session', 'changed');
    expect(onChange).toHaveBeenCalledOnce();
    expect(summaryReads()).toBe(before + 1);
    return { siteNotice, authNotice };
  } finally {
    unsubscribe();
    site.close();
    auth.close();
    unmount();
  }
}

it.each(['od:session', 'od-auth-session'])('ODSM-139 refreshes once with %s first while logout is pending', async first => {
  const { siteNotice, authNotice } = await captureSenderLogout();
  const { ApplicationAccountMenu } = await import('./ApplicationChrome');
  const { I18nProvider } = await import('../i18n/I18n');
  resetAccountSummaryCacheForTest();
  hooks.request.mockReset().mockResolvedValue({ ...signedIn, authMode: 'oidc' });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const toggle = async () => {
    const trigger = host.querySelector<HTMLElement>('[aria-label="Account menu"]');
    expect(trigger).not.toBeNull();
    await act(async () => { trigger!.click(); });
  };
  const items = () => Array.from(document.querySelectorAll('[role="menuitem"]'), item => item.textContent);
  const pending = Promise.withResolvers<typeof guest>();
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <ApplicationAccountMenu settings={null} openSettings={vi.fn()} />
      </I18nProvider>,
    ));
    await toggle();
    expect(items()).toContain('Sign out');
    expect(items()).toContain('A');
    await toggle();
    expect(items()).toHaveLength(0);
    const before = summaryReads();
    const lastAccount = 'od.session.lastAccount.v1';
    const storage = safeLocalStorage()!;
    expect(storage.getItem(lastAccount)).toBe('u1');
    hooks.request.mockReturnValue(pending.promise);
    const siteFirst = first === OD_SESSION_CHANNEL_NAME;
    await deliver(first, siteFirst ? siteNotice : authNotice);
    expect(summaryReads()).toBe(before + 1);
    expect(getHostedAccountState()).toBeNull();
    await deliver(siteFirst ? 'od-auth-session' : OD_SESSION_CHANNEL_NAME, siteFirst ? authNotice : siteNotice);
    expect(summaryReads()).toBe(before + 1);
    await act(async () => pending.resolve(guest));
    await toggle();
    expect(items()).toContain('Account');
    expect(items()).not.toContain('A');
    expect(items()).not.toContain('Sign out');
    expect(storage.getItem(lastAccount)).toBeNull();
    expect(getHostedAccountState()).toBe('signed-out');
    expect(getPrivateSwrIdentity()).toBeNull();
    expect(summaryReads()).toBe(before + 1);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it.each(['od:session', 'od-auth-session'])('ODSM-140 rejects the late B login after a second logout on %s', async channel => {
  const { accounts, before, unmount } = await mountSessionConsumer();
  const loginB = Promise.withResolvers<typeof signedIn>();
  const secondLogout = Promise.withResolvers<typeof guest>();
  hooks.request.mockResolvedValueOnce(guest).mockReturnValueOnce(loginB.promise).mockReturnValueOnce(secondLogout.promise);
  try {
    await deliver(OD_SESSION_CHANNEL_NAME, logout);
    expect(summaryReads()).toBe(before + 1);
    expect(accounts.at(-1)).toBe('signed-out');
    await deliver('od-auth-session', 'changed');
    expect(summaryReads()).toBe(before + 2);
    await deliver(channel, channel === OD_SESSION_CHANNEL_NAME ? logout : signedOut);
    expect(summaryReads()).toBe(before + 3);
    await act(async () => secondLogout.resolve(guest));
    expect(accounts.at(-1)).toBe('signed-out');
    await act(async () => loginB.resolve({
      authenticated: true, user: { id: 'u2', displayName: 'B', appUserId: 'app-b', email: 'b@example.test' },
    }));
    expect(accounts).not.toContain('u2');
    expect(accounts.at(-1)).toBe('signed-out');
    expect(getPrivateSwrIdentity()).toBeNull();
    expect(summaryReads()).toBe(before + 3);
  } finally {
    unmount();
  }
});

it('ODSM-140 re-reads both independent same-channel logouts while the first read is pending', async () => {
  const { before, accounts, unmount } = await mountSessionConsumer();
  const first = Promise.withResolvers<typeof signedIn>();
  hooks.request.mockReturnValueOnce(first.promise).mockResolvedValueOnce(guest);
  try {
    await deliver(OD_SESSION_CHANNEL_NAME, logout);
    expect(summaryReads()).toBe(before + 1);
    await deliver(OD_SESSION_CHANNEL_NAME, logout);
    expect(summaryReads()).toBe(before + 2);
    await act(async () => first.resolve(signedIn));
    expect(accounts.at(-1)).toBe('signed-out');
  } finally {
    unmount();
  }
});
