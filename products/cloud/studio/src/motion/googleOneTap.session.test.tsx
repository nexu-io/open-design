// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { resetPublicBaseCache } from '../../../shared/public-base';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { dispatchPrivateAccountChanged } from './swrCache';
import { DEFAULT_READ_TIMEOUT_MS } from './requestTimeout';
import { isOneTapAccountCheckPending } from './oneTapAccountCheck';
import { getHostedAccountState, resetAccountSummaryCacheForTest, syncHostedAccountAfterSignIn, useAccountSummary } from './AccountSettings';
import {
  MotionGoogleOneTap, resetOneTapStateForTests, type GoogleAccountsIdInitializeConfig,
} from './googleOneTap';
import { OD_SILENT_SIGNIN_TIMEOUT_MS, odSilentSignInPage, odSilentSignInFrame, resetOdSilentSignInForTest } from './odSilentSignIn';

vi.mock('./entitlementModalBus', async original => ({
  ...await original<typeof import('./entitlementModalBus')>(),
  isCloudWebMode: () => true,
}));

let root: Root;
let callback: GoogleAccountsIdInitializeConfig['callback'];
let visible = false;
const prompt = vi.fn(() => { visible = true; });
const cancel = vi.fn(() => { visible = false; });
const exchange = vi.fn();
const summary = vi.fn();
const website = vi.fn(async () => Response.json({ current: null }));
const session = vi.fn(async () => Response.json({ authenticated: false }));
const challenge = vi.fn(async () => Response.json({ challengeId: 'test', nonce: 'test', clientId: 'test', expiresAt: new Date(Date.now() + 900_000).toISOString() }));
const signedIn = { authenticated: true, user: { id: 'A', displayName: 'A' } };
const age = () => 3000;

function Hosted({ pageAgeMs = age }) {
  const { account, error, refresh } = useAccountSummary();
  return <>
    <span>{account?.state}</span>
    <MotionGoogleOneTap account={account} readAccountState={getHostedAccountState} accountError={error} bfBannerVisible={false}
      pageAgeMs={pageAgeMs} refreshAccount={refresh} />
  </>;
}

function visibility(state: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  document.body.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
}

function notifyFromSibling(target: EventTarget = window) {
  const key = 'om:account-change';
  const newValue = JSON.stringify({ revision: crypto.randomUUID(), signedOut: false });
  const storageArea = safeLocalStorage()!;
  storageArea.setItem(key, newValue);
  target.dispatchEvent(new StorageEvent('storage', { key, newValue, storageArea }));
}

beforeEach(() => {
  // Node broadcasts across Vitest threads. Only sibling tabs in this test should share logout events.
  const browser = crypto.randomUUID();
  vi.stubGlobal('BroadcastChannel', class extends BroadcastChannel {
    constructor(name: string) { super(browser + ':' + name); }
  });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  vi.clearAllMocks();
  summary.mockReset();
  safeLocalStorage()?.clear();
  safeSessionStorage()?.clear();
  resetOdSilentSignInForTest();
  resetAccountSummaryCacheForTest();
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('guest');
  document.head.insertAdjacentHTML('beforeend', '<meta name="openmotion-auth" content="guest" data-one-tap-account-origin="https://account.example.test">');
  visible = false;
  window.google = { accounts: { id: {
    initialize(config) { callback = config.callback; }, prompt, cancel,
  } } };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('account/summary')) return summary();
    if (url === 'https://account.example.test/api/auth/account/resolve') return website();
    if (url === '/auth/session') return session();
    if (url === '/auth/one-tap/challenge') return challenge();
    if (url === '/auth/one-tap') {
      exchange();
      return Response.json({ authenticated: true });
    }
    return new Response(null, { status: 404 });
  }));
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  document.querySelector('meta[data-one-tap-account-origin]')?.remove();
  resetOneTapStateForTests();
  resetOdSilentSignInForTest();
  resetAccountSummaryCacheForTest();
  setCachedCloudDisklessMode(null);
  delete window.google;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('holds the automatic prompt between iframe success and account publication', async () => {
  const frame = Promise.withResolvers<boolean>();
  const account = Promise.withResolvers<Response>();
  vi.spyOn(odSilentSignInFrame, 'run').mockReturnValue(frame.promise);
  summary.mockReturnValueOnce(account.promise);
  await act(async () => root.render(<Hosted />));
  expect(prompt).not.toHaveBeenCalled();
  await act(async () => frame.resolve(true));
  expect(summary).toHaveBeenCalledTimes(1);
  const attempts = prompt.mock.calls.length;
  await act(async () => account.resolve(Response.json(signedIn)));
  expect(document.body.textContent).toBe('signed-in');
  expect(attempts).toBe(0);
  expect(prompt).not.toHaveBeenCalled();
});

it('retires a resumed guest prompt on sign-in and ignores its late callback', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(false);
  await act(async () => root.render(<Hosted />));
  expect(visible).toBe(true);
  await act(async () => visibility('hidden'));
  await act(async () => visibility('visible'));
  expect(prompt).toHaveBeenCalledTimes(2);
  summary.mockResolvedValueOnce(Response.json(signedIn));
  await act(async () => { dispatchPrivateAccountChanged(false); });
  expect(document.body.textContent).toBe('signed-in');
  await act(async () => callback({ credential: 'fixture' }));
  expect(exchange).not.toHaveBeenCalled();
  expect(visible).toBe(false);
});

it.each([500, 2500])('does not prompt when silent confirmation takes %i ms', async ms => {
  const started = Date.now();
  const pageAgeMs = () => Date.now() - started;
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(true);
  summary.mockImplementationOnce(() => new Promise(resolve => {
    setTimeout(() => resolve(Response.json(signedIn)), ms);
  }));
  await act(async () => root.render(<Hosted pageAgeMs={pageAgeMs} />));
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(document.body.textContent).toBe('signed-in');
  expect(prompt).not.toHaveBeenCalled();
});

it.each(['error', 'timeout'])('recovers a confirmed guest after a summary %s', async reason => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(true);
  if (reason === 'error') summary.mockRejectedValueOnce(new Error('Offline'));
  else summary.mockReturnValueOnce(new Promise(() => {}));
  summary.mockResolvedValueOnce(Response.json({ authenticated: false }));
  await act(async () => root.render(<Hosted />));
  if (reason === 'timeout') {
    expect(prompt).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(DEFAULT_READ_TIMEOUT_MS));
  }
  expect(summary).toHaveBeenCalledTimes(2);
  expect(isOneTapAccountCheckPending()).toBe(false);
  expect(prompt).toHaveBeenCalledTimes(1);
});

it('releases a failed confirmation without treating an unknown session as a guest', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(true);
  summary.mockRejectedValue(new Error('Offline'));
  await act(async () => root.render(<Hosted />));
  expect(isOneTapAccountCheckPending()).toBe(false);
  expect(prompt).not.toHaveBeenCalled();
  summary.mockResolvedValueOnce(Response.json(signedIn));
  await act(async () => { dispatchPrivateAccountChanged(false); });
  expect(document.body.textContent).toBe('signed-in');
  expect(prompt).not.toHaveBeenCalled();
});

it('bounds silent sign-in for a fresh guest without prompting while the frame is pending', async () => {
  await act(async () => root.render(<Hosted />));
  await act(async () => vi.advanceTimersByTimeAsync(1499));
  expect(prompt).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTimeAsync(501));
  expect(document.querySelector('iframe')).toBeNull();
  expect(prompt).toHaveBeenCalledOnce();
});

it.each(['active', 'offline', 'invalid', 'unknown'] as const)('preserves the full sync window for a markerless %s site session', async state => {
  if (state === 'active') website.mockResolvedValueOnce(Response.json({ current: { appUserId: 'A', sessionId: 'session' } }));
  if (state === 'offline') website.mockResolvedValueOnce(new Response(null, { status: 404 }));
  if (state === 'invalid') website.mockResolvedValueOnce(Response.json({}));
  if (state === 'unknown') document.querySelector('meta[data-one-tap-account-origin]')?.remove();
  await act(async () => root.render(<Hosted />));
  await act(async () => vi.advanceTimersByTimeAsync(2900));
  expect(prompt).not.toHaveBeenCalled();
  const frame = document.querySelector('iframe')!;
  expect(frame).not.toBeNull();
  summary.mockResolvedValueOnce(Response.json(signedIn));
  Object.defineProperty(frame, 'contentWindow', { value: { location: { pathname: '/auth/silent-complete', search: '' } } });
  await act(async () => { frame.dispatchEvent(new Event('load')); });
  expect(document.body.textContent).toBe('signed-in');
  expect(challenge).not.toHaveBeenCalled();
});

it('cancels the expired prompt and ignores late credentials even with a skewed clock', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(false);
  const serverNow = Date.parse('2035-01-01T00:00:00Z');
  challenge.mockResolvedValueOnce(Response.json({
    challengeId: 'test', nonce: 'test', clientId: 'test', expiresAt: new Date(serverNow + 900_000).toISOString(),
  }, { headers: { Date: new Date(serverNow).toUTCString() } }));
  await act(async () => root.render(<Hosted />));
  await act(async () => vi.advanceTimersByTimeAsync(840_000));
  expect(visible).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(60_001));
  expect(visible).toBe(false);
  await act(async () => callback({ credential: 'late' }));
  expect(exchange).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledOnce();
});

it('uses server time when the client is ahead and clears the deadline on pagehide', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(false);
  const serverNow = Date.parse('2020-01-01T00:00:00Z');
  challenge.mockResolvedValueOnce(Response.json({
    challengeId: 'short', nonce: 'test', clientId: 'test', expiresAt: new Date(serverNow + 20_000).toISOString(),
  }, { headers: { Date: new Date(serverNow).toUTCString() } }));
  await act(async () => root.render(<Hosted />));
  expect(visible).toBe(true);
  const timers = vi.getTimerCount();
  await act(async () => { document.body.dispatchEvent(new PageTransitionEvent('pagehide', { bubbles: true })); });
  expect(vi.getTimerCount()).toBeLessThan(timers);
  await act(async () => vi.advanceTimersByTimeAsync(20_000));
  expect(cancel).toHaveBeenCalledOnce();
  await act(async () => callback({ credential: 'late' }));
  expect(exchange).not.toHaveBeenCalled();
});

it('checks expiry again after a pending session probe even when timers have not fired', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(false);
  const probe = Promise.withResolvers<Response>();
  session.mockReturnValueOnce(probe.promise);
  await act(async () => root.render(<Hosted />));
  await act(async () => callback({ credential: 'fixture' }));
  vi.setSystemTime(Date.now() + 901_000);
  await act(async () => probe.resolve(Response.json({ authenticated: false })));
  expect(exchange).not.toHaveBeenCalled();
});

it.each([
  ['local', 'om:account-change'], ['local', 'om:swr:v1:private-scope'], ['local', 'od-first-login-menu:prior'],
  ['local', 'od.session.lastAccount.v1'], ['session', 'openmotion.auth.had-session.v1'], ['session', 'od-cloud-accepted-account'],
])('keeps the full iframe timeout with a %s marker %s', async (storage, key) => {
  (storage === 'local' ? safeLocalStorage() : safeSessionStorage())?.setItem(key, '1');
  await act(async () => root.render(<Hosted />));
  await act(async () => vi.advanceTimersByTimeAsync(OD_SILENT_SIGNIN_TIMEOUT_MS - 1));
  expect(prompt).not.toHaveBeenCalled();
  expect(website).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(prompt).toHaveBeenCalledTimes(1);
});

it('keeps the full window when storage cannot be read', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  await act(async () => root.render(<Hosted />));
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  expect(prompt).not.toHaveBeenCalled();
  expect(document.querySelector('iframe')).not.toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(document.querySelector('iframe')).toBeNull();
});

it('ignores a duplicate credential and lets an accepted exchange finish after expiry', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(false);
  const response = Promise.withResolvers<Response>();
  const originalFetch = window.fetch;
  vi.stubGlobal('fetch', async (url: string) => {
    if (url !== '/auth/one-tap') return originalFetch(url);
    exchange();
    return response.promise;
  });
  await act(async () => root.render(<Hosted />));
  // Cross the binding deadline while staying within the exchange request timeout.
  await act(async () => vi.advanceTimersByTimeAsync(899_000));
  await act(async () => {
    callback({ credential: 'first' });
    callback({ credential: 'duplicate' });
  });
  expect(exchange).toHaveBeenCalledOnce();
  await act(async () => vi.advanceTimersByTimeAsync(1_001));
  expect(cancel).not.toHaveBeenCalled();
  summary.mockResolvedValueOnce(Response.json(signedIn));
  await act(async () => response.resolve(Response.json({ authenticated: true, planTier: 'plus' })));
  expect(document.body.textContent).toBe('signed-in');
});

it('does not prompt on the outgoing legacy handoff page and recovers after abandoned navigation', async () => {
  const meta = document.createElement('meta');
  meta.name = 'od-public-base';
  meta.content = '/studio';
  Object.assign(meta.dataset, { origin: location.origin, api: '/studio/_api/site', auth: '/studio/_api/game', assets: '/studio-assets/game/abc1234' });
  document.head.append(meta);
  resetPublicBaseCache();
  try {
    vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(false);
    const navigate = vi.spyOn(odSilentSignInPage, 'navigate').mockImplementation(() => {});
    await act(async () => root.render(<Hosted />));
    expect(navigate).toHaveBeenCalledOnce();
    expect(prompt).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(30000));
    expect(prompt).toHaveBeenCalledOnce();
  } finally {
    meta.remove();
    resetPublicBaseCache();
  }
});

it.each(['pagehide', 'hidden', 'unmount'])('cancels only the current prompt on %s', async event => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(false);
  await act(async () => root.render(<Hosted />));
  expect(visible).toBe(true);
  await act(async () => {
    if (event === 'unmount') root.render(null);
    else if (event === 'hidden') visibility('hidden');
    else document.body.dispatchEvent(new PageTransitionEvent('pagehide', { bubbles: true }));
  });
  expect(cancel).toHaveBeenCalledOnce();
  expect(visible).toBe(false);
  await act(async () => callback({ credential: 'fixture' }));
  expect(exchange).not.toHaveBeenCalled();
});

it('keeps a signed-in reload quiet across visibility changes', async () => {
  setCloudAuthHint('unknown');
  summary.mockResolvedValueOnce(Response.json(signedIn));
  await act(async () => root.render(<Hosted />));
  await act(async () => visibility('hidden'));
  await act(async () => visibility('visible'));
  expect(document.body.textContent).toBe('signed-in');
  expect(prompt).not.toHaveBeenCalled();
});

it('rechecks a returning tab through the challenge and refreshes a newly active session', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(false);
  await act(async () => root.render(<Hosted />));
  await act(async () => visibility('hidden'));
  challenge.mockResolvedValueOnce(Response.json({ code: 'SESSION_ACTIVE' }, { status: 409 }));
  summary.mockResolvedValueOnce(Response.json(signedIn));
  await act(async () => visibility('visible'));
  expect(document.body.textContent).toBe('signed-in');
  expect(prompt).toHaveBeenCalledOnce();
  expect(visible).toBe(false);
});

it('keeps a session conflict settled across alternating summary failures and guest responses', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(false);
  await act(async () => root.render(<Hosted />));
  await act(async () => visibility('hidden'));
  challenge.mockClear();
  for (let i = 0; i < 5; i++) {
    challenge.mockResolvedValueOnce(Response.json({ code: 'SESSION_ACTIVE' }, { status: 409 }));
  }
  summary.mockImplementation(async () => summary.mock.calls.length % 2
    ? Response.json({}, { status: 503 }) : Response.json({ authenticated: false }));
  try {
    await act(async () => visibility('visible'));
    await act(async () => vi.advanceTimersByTimeAsync(3500));
    expect([challenge.mock.calls.length, summary.mock.calls.length]).toEqual([1, 2]);
    expect(visible).toBe(false);
  } finally {
    challenge.mockReset();
  }
  await act(async () => visibility('hidden'));
  await act(async () => visibility('visible'));
  expect(visible).toBe(true);
});

it.each(['html', 'empty', 'state-only', '401', 'guest'] as const)('requires a confirmed guest on silent retry (%s)', async kind => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(true);
  summary.mockResolvedValueOnce(Response.json({}, { status: 503 })).mockResolvedValueOnce({
    html: new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }),
    empty: Response.json({}),
    'state-only': Response.json({ state: 'signed-out' }),
    '401': Response.json({}, { status: 401 }),
    guest: Response.json({ authenticated: false }),
  }[kind]);
  await act(async () => root.render(<Hosted />));
  expect(summary).toHaveBeenCalledTimes(2);
  expect(isOneTapAccountCheckPending()).toBe(false);
  expect(prompt).toHaveBeenCalledTimes(kind === '401' || kind === 'guest' ? 1 : 0);
});

it('requires a confirmed guest after a state-only first silent summary', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(true);
  const retry = Promise.withResolvers<Response>();
  summary.mockResolvedValueOnce(Response.json({ state: 'signed-out' })).mockReturnValueOnce(retry.promise);
  await act(async () => root.render(<Hosted />));
  expect(summary).toHaveBeenCalledTimes(2);
  expect(prompt).not.toHaveBeenCalled();
  await act(async () => retry.resolve(Response.json({ authenticated: false })));
  expect(prompt).toHaveBeenCalledOnce();
});

it.each(['html', 'empty', 'state', 'guest', '401', 'login'] as const)(
  'requires fresh guest evidence after a sibling invalidates the account (%s)', async kind => {
    vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(true);
    summary.mockResolvedValueOnce(Response.json({}, { status: 503 })).mockResolvedValueOnce(Response.json({}));
    await act(async () => root.render(<Hosted />));
    expect(summary).toHaveBeenCalledTimes(2);
    expect(prompt).not.toHaveBeenCalled();
    await act(async () => visibility('hidden'));
    challenge.mockClear();
    summary.mockImplementation(() => {
      if (kind === 'html') return new Response('<!doctype html>');
      if (kind === '401') return Response.json({}, { status: 401 });
      if (kind === 'state') return Response.json({ state: 'signed-out' });
      if (kind === 'login') return Response.json(signedIn);
      return Response.json(kind === 'guest' ? { authenticated: false } : {});
    });
    await act(async () => notifyFromSibling());
    expect(summary.mock.calls.length).toBeGreaterThan(2);
    await act(async () => visibility('visible'));
    const guest = kind === 'guest' || kind === '401';
    expect(prompt).toHaveBeenCalledTimes(guest ? 1 : 0);
    expect(challenge).toHaveBeenCalledTimes(guest ? 1 : 0);
    await act(async () => visibility('hidden'));
    await act(async () => visibility('visible'));
    expect(prompt).toHaveBeenCalledTimes(guest ? 2 : 0);
    if (!guest && kind !== 'login') {
      summary.mockImplementation(() => Response.json({ authenticated: false }));
      await act(async () => notifyFromSibling());
      expect(prompt).toHaveBeenCalledOnce();
    }
  },
);

it('requires fresh guest evidence after a same-page refresh without silent success', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(false);
  await act(async () => root.render(<Hosted />));
  expect(prompt).toHaveBeenCalledOnce();
  summary.mockImplementation(() => Response.json({}));
  await act(async () => { dispatchPrivateAccountChanged(false); });
  expect(getHostedAccountState()).toBe('signed-out');
  expect(visible).toBe(false);
  await act(async () => visibility('hidden'));
  await act(async () => visibility('visible'));
  expect(prompt).toHaveBeenCalledOnce();
});

it('requires fresh guest evidence after an unsuccessful popup sync', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(false);
  await act(async () => root.render(<Hosted />));
  expect(prompt).toHaveBeenCalledOnce();
  summary.mockImplementation(() => Response.json({}, { status: 503 }));
  await act(async () => { await syncHostedAccountAfterSignIn(); });
  await act(async () => visibility('hidden'));
  await act(async () => visibility('visible'));
  expect(prompt).toHaveBeenCalledOnce();
});

it('does not restore an obsolete document guest hint on remount', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(false);
  await act(async () => root.render(<Hosted />));
  expect(prompt).toHaveBeenCalledOnce();
  summary.mockImplementation(() => Response.json({}));
  await act(async () => { dispatchPrivateAccountChanged(false); });
  await act(async () => root.render(null));
  setCloudAuthHint('guest');
  await act(async () => root.render(<Hosted />));
  expect(prompt).toHaveBeenCalledOnce();
  expect(visible).toBe(false);
});

it('ignores a late guest result after a sibling supersedes a pending confirmation', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(true);
  const previous = Promise.withResolvers<Response>();
  const current = Promise.withResolvers<Response>();
  summary.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
    .mockImplementation(() => Response.json({}));
  await act(async () => root.render(<Hosted />));
  await act(async () => notifyFromSibling());
  expect(summary).toHaveBeenCalledTimes(2);
  await act(async () => previous.resolve(Response.json({ authenticated: false })));
  expect(prompt).not.toHaveBeenCalled();
  await act(async () => current.resolve(Response.json({})));
  expect(prompt).not.toHaveBeenCalled();
  expect(isOneTapAccountCheckPending()).toBe(false);
});

it('preserves the two-second threshold for an explicit guest shell without a summary read', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(false);
  const start = Date.now();
  await act(async () => root.render(<Hosted pageAgeMs={() => Date.now() - start} />));
  await act(async () => vi.advanceTimersByTimeAsync(1999));
  expect(prompt).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(prompt).toHaveBeenCalledOnce();
  expect(summary).not.toHaveBeenCalled();
});

it('keeps account A when a stale guest tab receives a Google credential for B', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(false);
  await act(async () => root.render(<Hosted />));
  session.mockResolvedValueOnce(Response.json({ authenticated: true }));
  summary.mockResolvedValueOnce(Response.json(signedIn));
  await act(async () => callback({ credential: 'fixture-B' }));
  expect(session).toHaveBeenCalledOnce();
  expect(exchange).not.toHaveBeenCalled();
  expect(document.body.textContent).toBe('signed-in');
  expect(visible).toBe(false);
});

it('drops a pending credential probe when a popup confirms another session', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(false);
  const probe = Promise.withResolvers<Response>();
  session.mockReturnValueOnce(probe.promise);
  await act(async () => root.render(<Hosted />));
  await act(async () => callback({ credential: 'fixture-B' }));
  expect(session).toHaveBeenCalledOnce();
  summary.mockResolvedValueOnce(Response.json(signedIn));
  await act(async () => { await syncHostedAccountAfterSignIn(); });
  await act(async () => probe.resolve(Response.json({ authenticated: false })));
  expect(document.body.textContent).toBe('signed-in');
  expect(exchange).not.toHaveBeenCalled();
  expect(visible).toBe(false);
});

it('checks the current account again after the page-entry delay', async () => {
  const readAccountState = vi.fn<() => 'signed-in' | 'signed-out'>(() => 'signed-out');
  await act(async () => root.render(<MotionGoogleOneTap
    account={{ state: 'signed-out', consoleUrl: '', authMode: 'oidc' }}
    accountError={false} bfBannerVisible={false} refreshAccount={vi.fn()}
    pageAgeMs={() => 0} readAccountState={readAccountState}
  />));
  expect(challenge).toHaveBeenCalledOnce();
  readAccountState.mockReturnValue('signed-in');
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  expect(prompt).not.toHaveBeenCalled();
});

it('keeps a newly rendered Google button active when the old prompt unmounts', async () => {
  const button = document.createElement('div');
  const renderButton = vi.fn();
  const success = vi.fn();
  window.google!.accounts!.id!.renderButton = renderButton;
  const props = {
    account: { state: 'signed-out', consoleUrl: '', authMode: 'oidc' } as const,
    accountError: false, bfBannerVisible: false, refreshAccount: vi.fn(), pageAgeMs: age,
  };
  const explicit = <MotionGoogleOneTap key="button" {...props} explicitButton={button} onSuccess={success} />;
  await act(async () => root.render(<MotionGoogleOneTap {...props} />));
  const oldCallback = callback;
  await act(async () => root.render(<><MotionGoogleOneTap {...props} />{explicit}</>));
  expect(renderButton).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledOnce();
  await act(async () => root.render(<>{explicit}</>));
  expect(cancel).toHaveBeenCalledOnce();
  await act(async () => oldCallback({ credential: 'old' }));
  expect(exchange).not.toHaveBeenCalled();
  await act(async () => callback({ credential: 'selected' }));
  expect(exchange).toHaveBeenCalledOnce();
  expect(session).not.toHaveBeenCalled();
  expect(success).toHaveBeenCalledOnce();
});
