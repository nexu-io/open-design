import { useSyncExternalStore } from 'react';
import { redirectAfterLogout } from '../utils/motionLane';
import { isDesktopApp } from '../utils/platformHost';
import { confirmStudioGuest, postStudioLogout } from '../api/amrSession';
import { isRequestTimeoutError, runWithRequestTimeout } from './requestTimeout';
import type { CloudAccountSummary } from './cloudAccountTypes';
import { beginLaneLogout } from './odSilentSignIn';
import {
  AMR_SIGNOUT_NAVIGATION_TIMEOUT_MS, announceOdSessionChange, bindStudioSignoutOwner, mergedSignoutEnabled, pendingStudioSignoutOwner, studioSignoutOwner, type SignoutMode,
} from './odSessionChannel';

const BOUND_STUDIO_LOGOUT_TIMEOUT_MS = 10_000;
const STUDIO_LOGOUT_PROBE_TIMEOUT_MS = 2_000;

// Settings and the account menu share one operation per hosted login.
let active: Promise<CloudAccountSummary> | undefined;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const isSigningOut = () => active !== undefined;
export const useSigningOut = () => useSyncExternalStore(subscribe, isSigningOut, () => false);

export function releaseHostedSignout(login = false) {
  if (!active) return;
  // A new login superseding this action must establish its own binding, even
  // for the same account. Ordinary summary refreshes keep the verified owner.
  if (login) bindStudioSignoutOwner(null);
  active = undefined;
  listeners.forEach(listener => listener());
}

export function shareHostedSignout(start: () => Promise<CloudAccountSummary>) {
  if (!mergedSignoutEnabled()) return start();
  if (active) return active;
  const operation = start().finally(() => {
    // A later login may already own the controls.
    if (active === operation) releaseHostedSignout();
  });
  active = operation;
  listeners.forEach(listener => listener());
  return operation;
}

/** Wait before creating the local logout marker. Only a matching pre-click request can unblock this action. */
export async function requestStudioLogout(
  account: CloudAccountSummary | null,
  currentAppUserId: string | null | undefined,
  isCurrent: () => boolean,
) {
  let owner = studioSignoutOwner(account?.appUserId);
  // A stale menu still uses Studio's guarded account-conflict recovery.
  const switched = currentAppUserId && owner && currentAppUserId !== owner.appUserId;
  let deadline: number | undefined;
  let mode: SignoutMode = 'recheck';
  const merged = mergedSignoutEnabled();
  if (!switched && !owner?.sessionId && merged) {
    deadline = performance.now() + AMR_SIGNOUT_NAVIGATION_TIMEOUT_MS;
    mode = 'studio-only';
    if (owner) {
      const result = await pendingStudioSignoutOwner(owner.appUserId);
      if (!result || !isCurrent()) throw new Error('Could not sign out');
      if (result !== 'studio-only') {
        owner = result;
        mode = 'direct';
      }
    }
  }

  const remaining = () => deadline === undefined ? undefined : Math.max(0, Math.ceil(deadline - performance.now()));
  const budget = remaining() ?? (merged && owner?.sessionId ? BOUND_STUDIO_LOGOUT_TIMEOUT_MS : undefined);
  if (budget === 0) throw new Error('Could not sign out');
  const pending = beginLaneLogout(account?.userId);
  const post = (signal?: AbortSignal) => postStudioLogout(fetch, owner, Boolean(pending), signal);
  const outcome = budget === undefined ? await post() : await runWithRequestTimeout(post, budget).catch(async error => {
    if (budget === BOUND_STUDIO_LOGOUT_TIMEOUT_MS && isRequestTimeoutError(error) && isCurrent()) {
      const guest = await runWithRequestTimeout(signal => confirmStudioGuest(fetch, signal), STUDIO_LOGOUT_PROBE_TIMEOUT_MS)
        .catch(() => {
          // fail-open: an inconclusive probe preserves the original retry error.
          return false;
        });
      if (guest && isCurrent()) {
        mode = 'recovered';
        return 'confirmed' as const;
      }
    }
    // A late failure belongs to the old login. Only its own page state may report it.
    if (isCurrent()) throw error;
    return 'superseded' as const;
  });
  return { owner, pending, outcome, remaining, mode };
}

/** Replace the private page only after retiring local account state. */
export function finishHostedSignoutNavigation(notice: 'logout' | 'changed' | void) {
  if (notice === 'logout') announceOdSessionChange('logout');
  if (!isDesktopApp()) redirectAfterLogout();
}
