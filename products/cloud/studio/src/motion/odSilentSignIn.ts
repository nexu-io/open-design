import { OD_SILENT_SIGNIN_OPT_OUT_KEY, LOGOUT_PENDING } from '../utils/accountStorage';
import { cancelHostedPopup, hostedPopupApi, hostedPopupPending, subscribeHostedPopup } from '../utils/hostedPopup';
import { beginLegacyHandoff } from '../utils/chunkLoadRecovery';
import { pauseAutomaticOneTap } from './oneTapAccountCheck';
import { motionLaneEnabled } from '../utils/motionLane';
import { dispatchPrivateAccountChanged } from './swrCache';
import { useSyncExternalStore } from 'react';
import { isDesktopApp } from '../utils/platformHost';
import { isCloudWebMode, isEntitlementModalOpen } from './entitlementModalBus';
import { resolveAmrSession } from '../api/amrSession';
import { HAD_AUTH_SESSION_KEY } from './authRecoveryStore';
import { PRIVATE_SCOPE_STORAGE_KEY, STUDIO_LOGOUT_REVISION } from './privateAccountStorage';
import { isEmbeddedAuthEnabled, isKnownCloudGuest } from '../utils/cloudRuntime';
import { isBrowserTrackingSuppressed } from './tracking';
import { isV2AttributionSuppressed } from './trackingV2';
import { getBrowserTrackingDeviceId } from './trackingDeviceId';
import { hashMessageKey } from '../../../shared/message-key';
import { apiPath, readPublicBase } from '../../../shared/public-base';
import { studioPathname } from '../utils/publicBase';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { expectDraftCarry } from '../utils/draftCarry';

/**
 * Background OpenDesign session sync for hosted Studio.
 *
 * Hosted Studio signs in through the OpenDesign account service. When the first account read of a page load
 * finds a signed-out visitor, Studio keeps the page visible, shows a syncing avatar, holds Google One Tap and
 * runs one `prompt=none` sign-in in a hidden same-origin frame:
 *
 * - With an OpenDesign session the frame's callback sets the Studio session cookie, so the next account read
 *   is signed in and the avatar appears without navigating the page.
 * - Without one (or after {@link OD_SILENT_SIGNIN_TIMEOUT_MS}) Studio shows its normal signed-out state, and
 *   Google One Tap may prompt as before.
 *
 * Product accounts stay decoupled: signing out of Studio opts this browser out of both the sync and One Tap
 * until the user signs in again.
 */

/** Set after a confirmed Studio sign-out; cleared by the next signed-in account summary. */
export { OD_SILENT_SIGNIN_OPT_OUT_KEY };
/** Lightweight same-origin landing page for the hidden frame (served by the auth routes). */
export const OD_SILENT_SIGNIN_COMPLETE_PATH = '/auth/silent-complete' as const;
export const OD_SILENT_SIGNIN_TIMEOUT_MS = 5000;
const NEW_GUEST_TIMEOUT_MS = 1500;
const AUTOMATED_AGENT_RE = /bot|crawler|spider|crawling|headless|lighthouse/i;

let initialResolutionHandled = false;
let inflight: Promise<boolean> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function readStorage(key: string): string | null | undefined {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage unavailability; the sync simply runs again next time.
  }
}

function isEligibleEnvironment(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (window.parent !== window) return false;
  if (isDesktopApp()) return false;
  if (!isCloudWebMode()) return false;
  const nav = window.navigator as Navigator & { webdriver?: boolean };
  if (nav.webdriver || AUTOMATED_AGENT_RE.test(nav.userAgent ?? '')) return false;
  return true;
}

/** True after the user signed out of Studio and has not signed in again. */
export function isOdSilentSignInOptedOut(): boolean {
  if (typeof window === 'undefined') return false;
  const flag = readStorage(OD_SILENT_SIGNIN_OPT_OUT_KEY);
  return flag === '1' || (motionLaneEnabled() && (flag === undefined || readStorage(LOGOUT_PENDING) !== null));
}

export function isSignInTrackingSuppressed(): boolean {
  return isBrowserTrackingSuppressed() || isV2AttributionSuppressed() ||
    (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tracking') === 'off');
}

export function silentSignInFrameUrl(popupId?: string, trackingSuppressed = false): string {
  const params = new URLSearchParams({ returnTo: OD_SILENT_SIGNIN_COMPLETE_PATH, prompt: 'none', hook_id: 'silent_sync' });
  if (popupId) params.set('returnTo', OD_SILENT_SIGNIN_COMPLETE_PATH + '?popup_id=' + encodeURIComponent(popupId));
  // Omitting device_id alone lets the login route recover an existing device cookie.
  if (trackingSuppressed || isSignInTrackingSuppressed()) params.set('tracking', 'off');
  else if (typeof window !== 'undefined') params.set('device_id', getBrowserTrackingDeviceId());
  // On the merged host the sign-in routes sit under its sign-in prefix; elsewhere this is the same path.
  return apiPath(`/auth/login?${params.toString()}`);
}

// A guest shell says nothing about the website session. Preserve the full
// window for prior Studio and landing sign-ins, and when evidence is unavailable.
function isNewGuest(): boolean {
  if (!isKnownCloudGuest()) return false;
  try {
    const session = safeSessionStorage();
    const local = safeLocalStorage();
    if (!session || !local) return false;
    const sessionKeys = [
      HAD_AUTH_SESSION_KEY, 'od-cloud-accepted-account', 'od-auth-flow', 'od_onetap_suppressed_once',
      OD_SILENT_SIGNIN_PAGE_FALLBACK_KEY, targetsKey,
    ];
    const localKeys = [
      PRIVATE_SCOPE_STORAGE_KEY, STUDIO_LOGOUT_REVISION, 'om:account-change', 'om_onetap_logout_sync',
      LOGOUT_PENDING, 'od.session.lastAccount.v1', 'auth.pending-revocation',
    ];
    if (sessionKeys.some(key => session.getItem(key) !== null) || localKeys.some(key => local.getItem(key) !== null)) {
      return false;
    }
    // The website also leaves a per-account marker across tabs. Only inspect key names.
    for (let i = 0; i < local.length; i++) {
      if (local.key(i)?.startsWith('od-first-login-menu:')) return false;
    }
    return true;
  } catch {
    // fail-open: A blocked storage read leaves the full five-second sync in place.
    return false;
  }
}

// The iframe remains authoritative. A slow redirect alone cannot distinguish
// a first visit from a website session whose local storage was cleared.
function scheduleGuestTimeout(finish: () => void): (() => void) | undefined {
  const origin = document.head.querySelector('meta[data-one-tap-account-origin]')?.getAttribute('data-one-tap-account-origin');
  if (!origin || !URL.canParse?.(origin) || !isNewGuest()) return;
  const account = new URL(origin);
  if (account.protocol !== 'https:' || account.origin !== origin) return;
  const controller = new AbortController();
  let confirmedGuest = false;
  // Do not make an extra request when the frame resolves promptly.
  const probe = window.setTimeout(async () => {
    const result = await resolveAmrSession(fetch, origin, 'binding', controller.signal);
    confirmedGuest = result.absent === true;
  }, 500);
  const deadline = window.setTimeout(() => {
    if (confirmedGuest && isNewGuest()) finish();
    else controller.abort();
  }, NEW_GUEST_TIMEOUT_MS);
  const stop = () => {
    window.clearTimeout(probe);
    window.clearTimeout(deadline);
    controller.abort();
    window.removeEventListener('pagehide', stop);
  };
  window.addEventListener('pagehide', stop);
  return stop;
}

/** Loads the silent sign-in in a hidden frame; settles when the frame finishes or the timeout elapses. */
export const odSilentSignInFrame = {
  run(url: string, timeoutMs: number, signal?: AbortSignal, popupId?: string): Promise<boolean> {
    return new Promise(resolve => {
      if (signal?.aborted) return resolve(false);
      const frame = document.createElement('iframe');
      frame.hidden = true;
      frame.tabIndex = -1;
      frame.title = 'OpenDesign session sync';
      frame.setAttribute('aria-hidden', 'true');
      let timer: number | undefined;
      const finish = (authenticated: boolean) => {
        stopGuestTimeout?.();
        signal?.removeEventListener('abort', abort);
        window.clearTimeout(timer);
        frame.remove();
        resolve(authenticated);
      };
      const stopGuestTimeout = timeoutMs === OD_SILENT_SIGNIN_TIMEOUT_MS
        ? scheduleGuestTimeout(() => finish(false)) : undefined;
      const abort = () => finish(false);
      signal?.addEventListener('abort', abort, { once: true });
      // Redirect hops never fire `load`; it fires once the frame reaches the final landing (or an error) page.
      frame.addEventListener('load', () => {
        try {
          const location = frame.contentWindow?.location;
          const query = new URLSearchParams(location?.search);
          finish(location?.pathname === apiPath(OD_SILENT_SIGNIN_COMPLETE_PATH) && !query.has('od_sso') &&
            (!popupId || (location.origin === window.location.origin && query.get('popup_id') === popupId)));
        } catch {
          finish(false);
        }
      }, { once: true });
      timer = window.setTimeout(() => finish(false), timeoutMs);
      frame.src = url;
      document.body.appendChild(frame);
    });
  },
};

/**
 * Merged host only: when the hidden sync does not sign the visitor in, the page navigates once to the sign-in hand-off
 * from the application host. It carries the visitor's application-host session (and local drafts) over to the merged
 * host without asking for credentials; only when the application host has no session either does it end in the
 * normal sign-in. A per-tab record limits this to one navigation per {@link OD_SILENT_SIGNIN_PAGE_FALLBACK_WINDOW_MS},
 * so a miss leaves the visitor on the page. Single-prefix passthrough limits each destination separately and
 * coordinates tabs during the round trip because the host-only state cookie is shared.
 */
export const OD_SILENT_SIGNIN_PAGE_FALLBACK_KEY = 'od.silentSignInPageFallback.v1' as const;
export const OD_SILENT_SIGNIN_PAGE_FALLBACK_WINDOW_MS = 10 * 60 * 1000;
/** Internal path of the hand-off start route; the page reaches it under the merged host's sign-in prefix. */
const OD_LEGACY_HANDOFF_START_PATH = '/auth/legacy-handoff/start' as const;

export const odSilentSignInPage = {
  navigate(url: string): void {
    window.location.assign(url);
  },
};

const handoffLeaseKey = OD_SILENT_SIGNIN_PAGE_FALLBACK_KEY + '.inFlight';
const handoffLeaseMs = 15_000;
const HANDOFF_CHECK_TIMEOUT_MS = 3000;
const targetsKey = OD_SILENT_SIGNIN_PAGE_FALLBACK_KEY + '.targets';

function isPassthrough(): boolean {
  const base = readPublicBase();
  return Boolean(base && base.pagePrefix === base.authPrefix);
}

// Only the tab returning from this round trip may release its shared state-cookie guard.
function finishHandoff(signedIn: boolean): boolean {
  if (!isPassthrough()) return false;
  const storage = safeSessionStorage();
  try {
    const lease = storage?.getItem(handoffLeaseKey);
    if (lease && lease === readStorage(handoffLeaseKey)) writeStorage(handoffLeaseKey, null);
    storage?.removeItem(handoffLeaseKey);
    if (signedIn) storage?.removeItem(targetsKey);
    if (!storage || !lease || signedIn) return false;
    const [, attempt, target] = lease.split(':');
    if (!attempt || !target) return false;
    if (document.cookie.split('; ').includes('om_handoff_failed_' + attempt + '=1')) {
      const attempts: Record<string, number> = JSON.parse(storage.getItem(targetsKey) ?? '{}');
      attempts[target] = Date.now();
      storage.setItem(targetsKey, JSON.stringify(attempts));
    }
    // A skipped or interrupted round trip suppresses only this landing, never the next visit.
    return target === String(hashMessageKey(window.location.pathname + window.location.search));
  } catch {
    // fail-open: Stay on the guest page if the pending navigation cannot be checked.
    return true;
  }
}

// Another tab owns the navigation. Refresh the account once it returns, without starting another handoff.
function watchHandoff(lease: string, remaining: number): void {
  const stop = () => {
    window.clearTimeout(timer);
    window.removeEventListener('storage', onRelease);
  };
  const onRelease = (event: StorageEvent) => {
    if (event.key !== handoffLeaseKey || event.oldValue !== lease) return;
    stop();
    if (!event.newValue && !isOdSilentSignInOptedOut()) {
      dispatchPrivateAccountChanged(false, true);
    }
  };
  const timer = window.setTimeout(stop, remaining);
  window.addEventListener('storage', onRelease);
}

/**
 * The page cannot recover once it has left for a route that fails, so first confirm that the redirect reaches the
 * browser through every proxy on the way.
 */
async function handoffRedirects(): Promise<boolean> {
  const base = readPublicBase();
  if (!base) return false;
  const params = new URLSearchParams({ check: '1', returnTo: window.location.pathname + window.location.search });
  try {
    const response = await fetch(apiPath(OD_LEGACY_HANDOFF_START_PATH + '?' + params, base), {
      cache: 'no-store', credentials: 'omit', redirect: 'manual', signal: AbortSignal.timeout(HANDOFF_CHECK_TIMEOUT_MS),
    });
    return response.type === 'opaqueredirect';
  } catch {
    // fail-open: Stay on the guest page when the hand-off cannot be reached.
    return false;
  }
}

/** True while another tab runs the hand-off; this tab then refreshes its account when that one returns. */
function watchActiveHandoff(): boolean {
  const lease = readStorage(handoffLeaseKey);
  const remaining = Number(lease?.split(':')[0]) - Date.now();
  if (!lease || !(remaining > 0 && remaining <= handoffLeaseMs)) return false;
  watchHandoff(lease, remaining);
  return true;
}

async function startSilentSignInPageFallback(signal?: AbortSignal): Promise<void> {
  // `/asset-access` already renders an explicit sign-in CTA carrying `returnTo`; never hijack it
  // into a full-page legacy hand-off (which under split-prefix rejects encoded `%2F` in `returnTo`).
  if (studioPathname(window.location.pathname) === '/asset-access') return;
  if (!isPassthrough()) {
    navigateToHandoff(false);
    return;
  }
  if (navigator.onLine === false || watchActiveHandoff() || !(await handoffRedirects())) return;
  const start = () => {
    // An explicit sign-in may have started, or even finished, during the check.
    if (signal?.aborted || (hostedPopupApi && isEntitlementModalOpen()) || isOdSilentSignInOptedOut() || watchActiveHandoff()) return;
    navigateToHandoff(true);
  };
  if (!navigator.locks) return start();
  // fail-open: If browser policy blocks locking, stay on the guest page instead of racing another tab.
  await navigator.locks.request(handoffLeaseKey, start).catch(() => {});
}

function navigateToHandoff(passthrough: boolean): void {
  if (hostedPopupPending()) return;
  const base = readPublicBase();
  const storage = safeSessionStorage();
  if (!base || !storage) return;
  const returnTo = window.location.pathname + window.location.search;
  const now = Date.now();
  const params = new URLSearchParams({ returnTo });
  try {
    if (passthrough) {
      // Keep query values out of storage and remember A across an A → B → A redirect.
      const target = String(hashMessageKey(returnTo));
      const attempts: Record<string, number> = JSON.parse(storage.getItem(targetsKey) ?? '{}');
      for (const [key, time] of Object.entries(attempts)) {
        if (!(time <= now && now - time < OD_SILENT_SIGNIN_PAGE_FALLBACK_WINDOW_MS)) delete attempts[key];
      }
      if (attempts[target] !== undefined) return;
      storage.setItem(targetsKey, JSON.stringify(attempts));
      // A normal return releases immediately. Bound the delay for abandoned navigations.
      const attempt = crypto.randomUUID().replaceAll('-', '');
      params.set('attempt', attempt);
      const lease = [now + handoffLeaseMs, attempt, target].join(':');
      storage.setItem(handoffLeaseKey, lease);
      writeStorage(handoffLeaseKey, lease);
    } else {
      const last = Number(storage.getItem(OD_SILENT_SIGNIN_PAGE_FALLBACK_KEY));
      if (last > 0 && now - last < OD_SILENT_SIGNIN_PAGE_FALLBACK_WINDOW_MS) return;
      storage.setItem(OD_SILENT_SIGNIN_PAGE_FALLBACK_KEY, String(now));
    }
  } catch {
    // fail-open: Without a per-tab record the fallback could repeat, so it does not run at all.
    return;
  }
  // Only this tab accepts the drafts the hand-off brings back (`applyDraftCarry` consumes the marker).
  expectDraftCarry(storage);
  const release = beginLegacyHandoff(pauseAutomaticOneTap);
  try {
    odSilentSignInPage.navigate(apiPath(`${OD_LEGACY_HANDOFF_START_PATH}?${params}`, base));
  } catch (error) {
    release();
    throw error;
  }
}

/**
 * Called when the account summary reports a signed-out visitor. On the first resolution of an eligible page
 * load it starts the background sync and returns a promise that settles when the caller should read the
 * account again. Returns null when Studio should publish the signed-out state right away.
 */
export function startOdSilentSignInIfEligible(): Promise<boolean> | null {
  if (hostedPopupPending() || (hostedPopupApi && isEntitlementModalOpen())) return null;
  if (inflight) return inflight;
  if (initialResolutionHandled) return null;
  initialResolutionHandled = true;
  if (!isEligibleEnvironment() || isOdSilentSignInOptedOut() || (isEmbeddedAuthEnabled() && isEntitlementModalOpen())) return null;
  const returning = finishHandoff(false);
  const controller = hostedPopupApi ? new AbortController() : null;
  const unsubscribe = subscribeHostedPopup(() => { if (hostedPopupPending()) controller?.abort(); });
  const frame = controller
    ? odSilentSignInFrame.run(silentSignInFrameUrl(), OD_SILENT_SIGNIN_TIMEOUT_MS, controller.signal)
    : odSilentSignInFrame.run(silentSignInFrameUrl(), OD_SILENT_SIGNIN_TIMEOUT_MS);
  inflight = frame.then(async authenticated => {
    if (controller?.signal.aborted || hostedPopupPending()) return false;
    // Recheck: another tab may have signed out while the frame ran.
    if (!authenticated && !returning && !isOdSilentSignInOptedOut()) await startSilentSignInPageFallback(controller?.signal);
    return authenticated;
  }).finally(() => {
    unsubscribe();
    inflight = null;
    notify();
  });
  notify();
  return inflight;
}

/** Records the first account resolution of this page so later 401s (expired sessions) never start a sync. */
export function markOdSilentSignInResolved(): void {
  initialResolutionHandled = true;
}

/** A signed-in summary re-enables the sync for the next time this browser is signed out of Studio. */
export function resetOdSilentSignInAfterSignIn(pending?: ReturnType<typeof pendingGameLogout>, userId?: string): void {
  if (typeof window === 'undefined') return;
  if (pending?.userId && userId && pending.userId !== userId) finishLaneLogout(pending.raw);
  if (motionLaneEnabled() && readStorage(LOGOUT_PENDING) !== null) return;
  finishHandoff(true);
  writeStorage(OD_SILENT_SIGNIN_OPT_OUT_KEY, null);
}


/** A failed or superseded logout must not re-enable automatic sign-in. */
export function beginLaneLogout(userId?: string): string | null {
  if (!motionLaneEnabled()) return null;
  const pending = JSON.stringify({ revision: crypto.randomUUID(), startedAt: Date.now(), from: 'game', userId });
  optOutOfOdSilentSignIn();
  writeStorage(LOGOUT_PENDING, pending);
  return pending;
}

// Snapshot before the account request. Its result must not settle a later logout or a Motion logout.
export function pendingGameLogout(): { raw: string; userId?: string } | null {
  if (!motionLaneEnabled()) return null;
  const raw = readStorage(LOGOUT_PENDING);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (value?.from !== 'game' || typeof value.revision !== 'string') return null;
    return { raw, userId: typeof value.userId === 'string' ? value.userId : undefined };
  } catch {
    // fail-open: Leave malformed markers in storage to keep automatic sign-in disabled.
    return null;
  }
}

export function finishLaneLogout(pending: string | null): void {
  if (pending && readStorage(LOGOUT_PENDING) === pending) writeStorage(LOGOUT_PENDING, null);
}

/** Sign-out must not immediately sign the user back in. */
export function optOutOfOdSilentSignIn(): void {
  if (typeof window === 'undefined') return;
  cancelHostedPopup();
  writeStorage(OD_SILENT_SIGNIN_OPT_OUT_KEY, '1');
}

export function isOdSilentSignInPending(): boolean {
  return inflight !== null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useOdSilentSignInPending(): boolean {
  return useSyncExternalStore(subscribe, isOdSilentSignInPending, () => false);
}

/** Test hook: restore module state between isolated tests. */
export function resetOdSilentSignInForTest(): void {
  initialResolutionHandled = false;
  inflight = null;
  listeners.clear();
}
