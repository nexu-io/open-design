// @vitest-environment jsdom
import { bindVitePreloadErrorReload, preloadableLazyWithChunkReload } from '../utils/chunkReload';
import { installMotionLane } from '../utils/motionLaneTestUtils';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ cloud: true, desktop: false, dialog: false }));
vi.mock('./entitlementModalBus', () => ({ isCloudWebMode: () => env.cloud, isEntitlementModalOpen: () => env.dialog }));
vi.mock('../utils/platformHost', () => ({ isDesktopApp: () => env.desktop }));

import {
  beginLaneLogout,
  finishLaneLogout,
  isOdSilentSignInOptedOut,
  isOdSilentSignInPending,
  markOdSilentSignInResolved,
  OD_SILENT_SIGNIN_OPT_OUT_KEY,
  OD_SILENT_SIGNIN_TIMEOUT_MS,
  odSilentSignInFrame,
  odSilentSignInPage,
  OD_SILENT_SIGNIN_PAGE_FALLBACK_KEY,
  OD_SILENT_SIGNIN_PAGE_FALLBACK_WINDOW_MS,
  optOutOfOdSilentSignIn,
  resetOdSilentSignInAfterSignIn,
  resetOdSilentSignInForTest,
  silentSignInFrameUrl,
  startOdSilentSignInIfEligible,
} from './odSilentSignIn';
import { subscribePrivateAccountChanged } from './swrCache';
import { setTrackingV2Enabled } from './trackingV2';
import { getBrowserTrackingDeviceId } from './trackingDeviceId';
import { resetPublicBaseCache } from '../../../shared/public-base';
import { DRAFT_CARRY_EXPECTED_KEY } from '../../../shared/draft-carry';

const originalRun = odSilentSignInFrame.run;

beforeEach(() => {
  env.cloud = true;
  env.desktop = false;
  env.dialog = false;
  resetOdSilentSignInForTest();
  window.localStorage.clear();
});

afterEach(() => {
  odSilentSignInFrame.run = originalRun;
  vi.useRealTimers();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

it('targets a prompt=none sign-in that lands on the lightweight same-origin page with browser device_id', () => {
  const target = new URL(silentSignInFrameUrl(), 'https://apps.example.test');
  expect(target.pathname).toBe('/auth/login');
  expect(target.searchParams.get('prompt')).toBe('none');
  expect(target.searchParams.get('hook_id')).toBe('silent_sync');
  expect(target.searchParams.get('returnTo')).toBe('/auth/silent-complete');
  expect(target.searchParams.get('device_id')).toBe(getBrowserTrackingDeviceId());
  expect(target.searchParams.has('tracking')).toBe(false);
});

it.each(['doNotTrack', 'globalPrivacyControl', 'optOut', 'tracking=off'])('suppresses silent sign-in tracking for %s despite a device cookie', signal => {
  const original = window.location.href;
  document.cookie = 'od_device_id=11111111-1111-4111-8111-111111111111; Path=/';
  if (signal === 'tracking=off') window.history.replaceState(null, '', '/?tracking=off');
  else if (signal === 'optOut') setTrackingV2Enabled(false);
  else vi.stubGlobal('navigator', { [signal]: signal === 'doNotTrack' ? '1' : true });
  try {
    const target = new URL(silentSignInFrameUrl(), 'https://apps.example.test');
    expect(target.searchParams.get('hook_id')).toBe('silent_sync');
    expect(target.searchParams.get('tracking')).toBe('off');
    expect(target.searchParams.has('device_id')).toBe(false);
  } finally {
    window.history.replaceState(null, '', original);
    setTrackingV2Enabled(true);
    document.cookie = 'od_device_id=; Max-Age=0; Path=/';
  }
});

it('runs one background sync on the first signed-out resolution and shares it with concurrent reads', async () => {
  let settle!: () => void;
  const run = vi.fn(() => new Promise<boolean>(resolve => { settle = () => resolve(true); }));
  odSilentSignInFrame.run = run;

  const first = startOdSilentSignInIfEligible();
  expect(first).not.toBeNull();
  expect(isOdSilentSignInPending()).toBe(true);
  expect(startOdSilentSignInIfEligible()).toBe(first);
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledWith(silentSignInFrameUrl(), OD_SILENT_SIGNIN_TIMEOUT_MS);

  settle();
  await first;
  expect(isOdSilentSignInPending()).toBe(false);
  // The page already had its one attempt; later 401s publish signed-out directly.
  expect(startOdSilentSignInIfEligible()).toBeNull();
});

it('never syncs after the first resolution, so an expired session mid-work keeps the page as is', () => {
  odSilentSignInFrame.run = vi.fn(() => Promise.resolve(false));
  markOdSilentSignInResolved();
  expect(startOdSilentSignInIfEligible()).toBeNull();
  expect(odSilentSignInFrame.run).not.toHaveBeenCalled();
});

it('keeps Studio signed out after a manual sign-out until the user signs in again', () => {
  odSilentSignInFrame.run = vi.fn(() => Promise.resolve(false));
  optOutOfOdSilentSignIn();
  expect(isOdSilentSignInOptedOut()).toBe(true);
  expect(startOdSilentSignInIfEligible()).toBeNull();

  resetOdSilentSignInAfterSignIn();
  resetOdSilentSignInForTest();
  expect(window.localStorage.getItem(OD_SILENT_SIGNIN_OPT_OUT_KEY)).toBeNull();
  expect(startOdSilentSignInIfEligible()).not.toBeNull();
});

it('skips local Studio and the desktop shell', () => {
  odSilentSignInFrame.run = vi.fn(() => Promise.resolve(false));
  env.cloud = false;
  expect(startOdSilentSignInIfEligible()).toBeNull();
  resetOdSilentSignInForTest();
  env.cloud = true;
  env.desktop = true;
  expect(startOdSilentSignInIfEligible()).toBeNull();
  expect(odSilentSignInFrame.run).not.toHaveBeenCalled();
});

it('loads a hidden frame and settles on load or after the timeout, removing the frame', async () => {
  vi.useFakeTimers();
  const pending = originalRun('/auth/silent-complete', 5000);
  const frame = document.body.querySelector('iframe')!;
  expect(frame).not.toBeNull();
  expect(frame.hidden).toBe(true);
  expect(frame.getAttribute('aria-hidden')).toBe('true');
  vi.advanceTimersByTime(5000);
  expect(await pending).toBe(false);
  expect(document.body.querySelector('iframe')).toBeNull();

  const loaded = originalRun('/auth/silent-complete', 5000);
  document.body.querySelector('iframe')!.dispatchEvent(new Event('load'));
  expect(await loaded).toBe(true);
  expect(document.body.querySelector('iframe')).toBeNull();
});

it('leaves the lane pending marker untouched on other hosts', () => {
  safeLocalStorage()!.setItem('ogsd.logoutPending.v1', 'pending');
  expect(beginLaneLogout()).toBeNull();
  expect(isOdSilentSignInOptedOut()).toBe(false);
});

it('does not clear a newer logout from another tab or auto-login with inaccessible storage', () => {
  installMotionLane();
  vi.stubGlobal('location', new URL('https://game-ogsd.example.test/'));
  try {
    const first = beginLaneLogout();
    const next = JSON.stringify({ from: 'motion', revision: crypto.randomUUID(), startedAt: Date.now() });
    safeLocalStorage()!.setItem('ogsd.logoutPending.v1', next);
    finishLaneLogout(first);
    expect(safeLocalStorage()!.getItem('ogsd.logoutPending.v1')).toBe(next);
    resetOdSilentSignInAfterSignIn();
    expect(isOdSilentSignInOptedOut()).toBe(true);
    safeLocalStorage()!.removeItem('ogsd.logoutPending.v1');
    resetOdSilentSignInAfterSignIn();
    expect(isOdSilentSignInOptedOut()).toBe(false);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Storage unavailable'); });
    expect(isOdSilentSignInOptedOut()).toBe(true);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

function useMergedSite(): void {
  const meta = document.createElement('meta');
  meta.name = 'od-public-base';
  meta.content = '/studio';
  meta.dataset.origin = window.location.origin;
  meta.dataset.api = '/studio/_api/site';
  meta.dataset.auth = '/studio/_api/game';
  meta.dataset.assets = '/studio-assets/game/abc1234';
  document.head.appendChild(meta);
  resetPublicBaseCache();
}

function leaveMergedSite(): void {
  document.head.querySelectorAll('meta[name="od-public-base"]').forEach(meta => meta.remove());
  resetPublicBaseCache();
}

it('targets the merged host sign-in prefix only when the page announces a public base', () => {
  try {
    useMergedSite();
    const target = new URL(silentSignInFrameUrl(), window.location.origin);
    expect(target.pathname).toBe('/studio/_api/game/auth/login');
    expect(target.searchParams.get('returnTo')).toBe('/auth/silent-complete');
  } finally {
    leaveMergedSite();
  }
  expect(new URL(silentSignInFrameUrl(), window.location.origin).pathname).toBe('/auth/login');
});

describe('merged host page fallback', () => {
  const originalNavigate = odSilentSignInPage.navigate;
  let navigations: string[] = [];

  beforeEach(() => {
    navigations = [];
    odSilentSignInPage.navigate = url => { navigations.push(url); };
    safeSessionStorage()?.clear();
    window.history.replaceState(null, '', '/studio/editor/p1?session=s1#project/p1');
  });

  afterEach(() => {
    odSilentSignInPage.navigate = originalNavigate;
    window.history.replaceState(null, '', '/');
    leaveMergedSite();
  });

  async function signedOutVisit(): Promise<boolean | null> {
    resetOdSilentSignInForTest();
    odSilentSignInFrame.run = vi.fn(async () => false);
    return await startOdSilentSignInIfEligible();
  }

  describe('chunk recovery during handoff', () => {
    const reload = vi.fn();
    let dispose: () => void;
    const preloadTarget = new EventTarget();
    const raise = () => preloadTarget.dispatchEvent(new Event('vite:preloadError', { cancelable: true }));
    const restore = () => document.body.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true, bubbles: true }));

    beforeEach(() => {
      useMergedSite();
      vi.useFakeTimers();
      reload.mockReset();
      dispose = bindVitePreloadErrorReload(preloadTarget, { reload });
    });

    afterEach(() => {
      dispose();
      restore();
    });

    it('lets a seven-second handoff finish despite four preload errors', async () => {
      const finish = vi.fn();
      odSilentSignInPage.navigate = () => {
        const navigation = window.setTimeout(finish, 7000);
        reload.mockImplementationOnce(() => window.clearTimeout(navigation));
      };
      await signedOutVisit();
      await vi.advanceTimersByTimeAsync(250);
      for (let i = 0; i < 4; i++) raise();
      await vi.advanceTimersByTimeAsync(6750);
      expect(reload).not.toHaveBeenCalled();
      expect(finish).toHaveBeenCalledOnce();
    });

    it('replays only one reload at thirty seconds if the document never leaves', async () => {
      await signedOutVisit();
      for (let i = 0; i < 4; i++) raise();
      await vi.advanceTimersByTimeAsync(29999);
      expect(reload).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(reload).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(30000);
      expect(reload).toHaveBeenCalledOnce();
    });

    it.each(['restore', 'timeout'])('defers repeated preload failures until %s and recovers once', async reason => {
      await signedOutVisit();
      expect(navigations).toHaveLength(1);
      for (let i = 0; i < 4; i++) raise();
      expect(reload).not.toHaveBeenCalled();
      if (reason === 'restore') restore();
      await vi.advanceTimersByTimeAsync(reason === 'restore' ? 0 : 30000);
      expect(reload).toHaveBeenCalledOnce();
      raise();
      expect(reload).toHaveBeenCalledOnce();
    });

    it('defers a lazy chunk failure until the abandoned handoff times out', async () => {
      await signedOutVisit();
      const component = preloadableLazyWithChunkReload(async () => { throw new Error('ChunkLoadError'); }, { reload });
      void component.preload();
      await vi.advanceTimersByTimeAsync(250);
      expect(reload).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(30000);
      expect(reload).toHaveBeenCalledOnce();
    });

    it.each(['restore', 'timeout', 'throw'])('allows new reloads after %s', async reason => {
      if (reason === 'throw') odSilentSignInPage.navigate = () => { throw new Error('blocked'); };
      if (reason === 'throw') await expect(signedOutVisit()).rejects.toThrow('blocked');
      else await signedOutVisit();
      if (reason === 'restore') restore();
      if (reason === 'timeout') await vi.advanceTimersByTimeAsync(30000);
      raise();
      raise();
      expect(reload).toHaveBeenCalledOnce();
    });
  });

  describe('single-prefix passthrough', () => {
    let now = 1_800_000_000_000;
    const check = vi.fn();
    beforeEach(() => {
      check.mockReset().mockResolvedValue({ type: 'opaqueredirect', status: 0 });
      vi.stubGlobal('fetch', check);
      useMergedSite();
      const meta = document.querySelector<HTMLMetaElement>('meta[name="od-public-base"]')!;
      meta.dataset.api = meta.dataset.auth = meta.dataset.assets = '/studio';
      resetPublicBaseCache();
      vi.spyOn(Date, 'now').mockImplementation(() => now);
    });
    afterEach(() => vi.restoreAllMocks());

    async function failedReturn() {
      const attempt = new URL(navigations.at(-1)!, location.origin).searchParams.get('attempt');
      expect(attempt).toMatch(/^[a-f0-9]{32}$/);
      document.cookie = 'om_handoff_failed_' + attempt + '=1; Path=/studio';
      await signedOutVisit();
    }

    it.each([
      ['a proxy error', () => check.mockResolvedValue(new Response(null, { status: 502 }))],
      ['a refused check', () => check.mockResolvedValue(new Response('Forbidden', { status: 403 }))],
      ['a network failure', () => check.mockRejectedValue(new TypeError('Failed to fetch'))],
    ])('keeps the guest on the page after %s', async (_name, fail) => {
      fail();
      expect(await signedOutVisit()).toBe(false);
      expect(navigations).toEqual([]);
      expect(safeLocalStorage()?.getItem(OD_SILENT_SIGNIN_PAGE_FALLBACK_KEY + '.inFlight')).toBeNull();
      const [url, init] = check.mock.calls[0];
      expect(url).toBe('/studio/auth/legacy-handoff/start?' + new URLSearchParams({
        check: '1', returnTo: location.pathname + location.search,
      }));
      expect(init).toMatchObject({ redirect: 'manual', credentials: 'omit' });
    });

    it.each(['nothing', 'a finished popup sign-in', 'an open sign-in dialog'])('leaves the page after the check only without explicit sign-in (%s)', async during => {
      const meta = document.createElement('meta');
      meta.setAttribute('data-hosted-popup-origin', 'https://id.example.test');
      meta.setAttribute('data-hosted-popup-issuer', 'https://id.example.test');
      document.head.append(meta);
      vi.resetModules();
      try {
        const fresh = await import('./odSilentSignIn');
        const { claimHostedPopup } = await import('../utils/hostedPopup');
        const navigate = vi.fn();
        fresh.odSilentSignInPage.navigate = navigate;
        fresh.odSilentSignInFrame.run = vi.fn(async () => false);
        check.mockImplementation(async () => {
          if (during === 'an open sign-in dialog') env.dialog = true;
          if (during === 'a finished popup sign-in') {
            const attempt = new AbortController();
            claimHostedPopup(() => attempt.abort(), attempt.signal);
            attempt.abort();
          }
          return { type: 'opaqueredirect' };
        });
        await fresh.startOdSilentSignInIfEligible();
        expect(check).toHaveBeenCalledOnce();
        expect(navigate).toHaveBeenCalledTimes(during === 'nothing' ? 1 : 0);
      } finally {
        meta.remove();
        vi.resetModules();
      }
    });

    it('does not navigate if the visitor signs out during the check', async () => {
      check.mockImplementation(async () => { optOutOfOdSilentSignIn(); return { type: 'opaqueredirect' }; });
      await signedOutVisit();
      expect(navigations).toEqual([]);
    });

    it('refreshes the account if another tab finishes its hand-off during the check', async () => {
      await signedOutVisit();
      const key = OD_SILENT_SIGNIN_PAGE_FALLBACK_KEY + '.inFlight';
      const lease = safeLocalStorage()!.getItem(key);
      safeSessionStorage()?.clear();
      check.mockClear();
      const refresh = vi.fn();
      const unsubscribe = subscribePrivateAccountChanged(refresh);
      try {
        await signedOutVisit();
        expect(check).not.toHaveBeenCalled();
        window.dispatchEvent(new StorageEvent('storage', { key, oldValue: lease }));
        expect(refresh).toHaveBeenCalledOnce();
        expect(navigations).toHaveLength(1);
      } finally {
        unsubscribe();
      }
    });

    it('skips only the landing when another tab abandoned authorization', async () => {
      await signedOutVisit();
      safeSessionStorage()?.clear();
      now += 16000;
      await signedOutVisit();
      expect(navigations).toHaveLength(2);
      await signedOutVisit();
      expect(navigations).toHaveLength(2);
      now += 105000;
      await signedOutVisit();
      expect(navigations).toHaveLength(3);
    });

    it('starts the cooldown at the failed callback, not at navigation', async () => {
      await signedOutVisit();
      now += 16000;
      await failedReturn();
      now += 599999;
      await signedOutVisit();
      expect(navigations).toHaveLength(1);
      now++;
      await signedOutVisit();
      expect(navigations).toHaveLength(2);
    });

    it('stays offline and retries the same destination at the ten-minute boundary', async () => {
      const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      await signedOutVisit();
      expect(navigations).toHaveLength(0);
      online.mockReturnValue(true);
      await signedOutVisit();
      await failedReturn();
      now += 599999;
      await signedOutVisit();
      expect(navigations).toHaveLength(1);
      now++;
      await signedOutVisit();
      expect(navigations).toHaveLength(2);
    });

    it('allows a new target immediately without looping back to a failed target', async () => {
      const original = window.location.href;
      await signedOutVisit();
      await failedReturn();
      window.history.replaceState(null, '', '/studio/motion?templates=1');
      await signedOutVisit();
      expect(navigations).toHaveLength(2);
      window.history.replaceState(null, '', original);
      await signedOutVisit();
      expect(navigations).toHaveLength(2);
      now += 660000;
      await signedOutVisit();
      expect(navigations).toHaveLength(3);
    });

    it('keeps logout suppression until a confirmed sign-in resets the window', async () => {
      await signedOutVisit();
      await failedReturn();
      optOutOfOdSilentSignIn();
      expect(await signedOutVisit()).toBeNull();
      resetOdSilentSignInAfterSignIn();
      await signedOutVisit();
      expect(navigations).toHaveLength(2);
    });

    it('releases the shared guard on return while retaining the failed tab cooldown', async () => {
      await signedOutVisit();
      await signedOutVisit();
      expect(navigations).toHaveLength(1);
      safeSessionStorage()?.clear();
      await signedOutVisit();
      expect(navigations).toHaveLength(2);
    });

    it('requests one account refresh when the competing tab returns', async () => {
      await signedOutVisit();
      const key = OD_SILENT_SIGNIN_PAGE_FALLBACK_KEY + '.inFlight';
      const lease = safeLocalStorage()!.getItem(key);
      safeSessionStorage()?.clear();
      const subscribe = vi.spyOn(window, 'addEventListener');
      const refresh = vi.fn();
      const unsubscribe = subscribePrivateAccountChanged(refresh);
      try {
        await signedOutVisit();
        const listener = subscribe.mock.calls.find(([type]) => type === 'storage')?.[1] as EventListener;
        listener(new StorageEvent('storage', { key, oldValue: 'other' }));
        expect(refresh).not.toHaveBeenCalled();
        listener(new StorageEvent('storage', { key, oldValue: lease }));
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(navigations).toHaveLength(1);
      } finally {
        unsubscribe();
      }
    });

    it('blocks overlapping tabs and bounds the wait after a closed tab', async () => {
      await signedOutVisit();
      safeSessionStorage()?.clear();
      now += 14999;
      await signedOutVisit();
      expect(navigations).toHaveLength(1);
      now++;
      await signedOutVisit();
      expect(navigations).toHaveLength(2);
    });
  });

  it('hands off from the application host once per tab after the hidden frame misses', async () => {
    useMergedSite();
    expect(await signedOutVisit()).toBe(false);
    expect(navigations).toHaveLength(1);
    const target = new URL(navigations[0], window.location.origin);
    expect(target.pathname).toBe('/studio/_api/game/auth/legacy-handoff/start');
    expect([...target.searchParams]).toEqual([['returnTo', '/studio/editor/p1?session=s1']]);
    expect(target.hash).toBe('');
    // The tab that starts the hand-off is the only one that accepts the drafts it carries back.
    const expected = Number(safeSessionStorage()?.getItem(DRAFT_CARRY_EXPECTED_KEY));
    expect(Date.now() - expected).toBeGreaterThanOrEqual(0);
    expect(Date.now() - expected).toBeLessThan(5_000);

    // Back on the page still signed out: the tab stays where it is.
    expect(await signedOutVisit()).toBe(false);
    expect(navigations).toHaveLength(1);
  });

  it('keeps one hand-off per tab for ten minutes', async () => {
    expect(OD_SILENT_SIGNIN_PAGE_FALLBACK_WINDOW_MS).toBe(10 * 60 * 1000);
    useMergedSite();
    safeSessionStorage()?.setItem(OD_SILENT_SIGNIN_PAGE_FALLBACK_KEY, String(Date.now() - OD_SILENT_SIGNIN_PAGE_FALLBACK_WINDOW_MS + 5000));
    await signedOutVisit();
    expect(navigations).toEqual([]);
    expect(safeSessionStorage()?.getItem(DRAFT_CARRY_EXPECTED_KEY)).toBeNull();
  });

  it('tries again only after the window has passed', async () => {
    useMergedSite();
    safeSessionStorage()?.setItem(OD_SILENT_SIGNIN_PAGE_FALLBACK_KEY, String(Date.now() - OD_SILENT_SIGNIN_PAGE_FALLBACK_WINDOW_MS - 1));
    await signedOutVisit();
    expect(navigations).toHaveLength(1);
  });

  it('does not navigate when another tab signs out while the hidden frame runs', async () => {
    useMergedSite();
    resetOdSilentSignInForTest();
    odSilentSignInFrame.run = vi.fn(async () => {
      optOutOfOdSilentSignIn();
      return false;
    });
    expect(await startOdSilentSignInIfEligible()).toBe(false);
    expect(navigations).toEqual([]);
  });

  it('never navigates on the application host, after a successful sync or when opted out', async () => {
    await signedOutVisit();
    expect(navigations).toEqual([]);
    expect(safeSessionStorage()?.getItem(DRAFT_CARRY_EXPECTED_KEY)).toBeNull();

    useMergedSite();
    resetOdSilentSignInForTest();
    odSilentSignInFrame.run = vi.fn(async () => true);
    expect(await startOdSilentSignInIfEligible()).toBe(true);
    optOutOfOdSilentSignIn();
    expect(await signedOutVisit()).toBe(null);
    expect(navigations).toEqual([]);
  });
});
