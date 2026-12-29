import {
  isDeviceIdRotationDisabled,
  rotateBrowserTrackingDeviceId,
} from './trackingDeviceId.ts';
import {
  isTracertEnabled,
  resetTracertIdentity,
  syncTracertIdentity,
  type TrackingUserIdentity,
} from './tracertClient.ts';
import { clearTrackingV2Queue, setTrackingV2SessionIdentity } from './trackingV2.ts';

export type { TrackingUserIdentity };

interface TrackingIdentityHooks {
  readonly onBeforeSync?: () => void;
  readonly onReset?: () => void;
}

let hasSyncedIdentity = false;
let lastSyncedIdentityKey: string | null = null;
let hooks: TrackingIdentityHooks = {};

export function registerTrackingIdentityHooks(nextHooks: TrackingIdentityHooks): void {
  hooks = nextHooks;
}

function identityKeyFor(identity: TrackingUserIdentity): string | null {
  if (!identity.signedIn) return null;
  const trimmedUser = typeof identity.userId === 'string' ? identity.userId.trim() : '';
  const trimmedWorkspace = typeof identity.workspaceId === 'string' ? identity.workspaceId.trim() : '';
  const userPart = trimmedUser || '__signed_in__';
  return trimmedWorkspace ? `${userPart}::${trimmedWorkspace}` : userPart;
}

export function syncMotionTrackingIdentity(identity: TrackingUserIdentity): void {
  hooks.onBeforeSync?.();
  const nextIdentityKey = identityKeyFor(identity);
  const signedInAfterGuest = hasSyncedIdentity && nextIdentityKey !== null && lastSyncedIdentityKey === null;
  const signedOutAfterSignIn = nextIdentityKey === null && lastSyncedIdentityKey !== null;
  const switchedAccountOrWorkspace =
    nextIdentityKey !== null &&
    lastSyncedIdentityKey !== null &&
    nextIdentityKey !== lastSyncedIdentityKey;
  hasSyncedIdentity = true;
  lastSyncedIdentityKey = nextIdentityKey;

  if (signedInAfterGuest || signedOutAfterSignIn || switchedAccountOrWorkspace) {
    clearTrackingV2Queue({ guestSignIn: signedInAfterGuest });
  }
  setTrackingV2SessionIdentity({
    signedIn: identity.signedIn,
    accountId: identity.signedIn ? (identity.userId ?? null) : null,
    workspaceId: identity.signedIn ? (identity.workspaceId ?? null) : null,
  });

  if (isDeviceIdRotationDisabled()) {
    // Cloud Web v2: keep od_device_id persistent across sign-in / sign-out / account or workspace switch,
    // while still syncing browser WebLens / Tracert identity (tracertClient guards od_device_id rotation).
    if (signedInAfterGuest || signedOutAfterSignIn || switchedAccountOrWorkspace) {
      hooks.onReset?.();
    }
    syncTracertIdentity(identity);
    return;
  }

  if (signedOutAfterSignIn || switchedAccountOrWorkspace) {
    // Discard pending browser batches and abort in-flight retries before
    // identity or device_id changes so queued events never cross accounts or workspaces.
    hooks.onReset?.();
  }
  syncTracertIdentity(identity);
  if (signedOutAfterSignIn && !isTracertEnabled()) {
    rotateBrowserTrackingDeviceId();
  }
}

export function resetMotionTrackingIdentity(): void {
  hasSyncedIdentity = true;
  lastSyncedIdentityKey = null;
  clearTrackingV2Queue();
  setTrackingV2SessionIdentity({ signedIn: false, accountId: null, workspaceId: null });
  if (isDeviceIdRotationDisabled()) {
    // Cloud Web v2: clear pending queue and reset WebLens / Tracert user identity,
    // while keeping od_device_id persistent on sign-out.
    hooks.onReset?.();
    resetTracertIdentity();
    return;
  }
  hooks.onReset?.();
  resetTracertIdentity();
}

export function resetMotionTrackingIdentityStateForTests(): void {
  hasSyncedIdentity = false;
  lastSyncedIdentityKey = null;
}
