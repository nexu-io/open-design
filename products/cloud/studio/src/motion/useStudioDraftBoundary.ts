import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { AssetDraft } from './AssetComposer';
import { getPrivateSwrIdentity } from './swrCache';
import { clearGuestStudioAutoSubmit, retireUnclaimedStudioIntent } from './authRecoveryStore';
import { guestActionStore, revokeGuestAction } from './guestAction';
import { subscribeStudioDraftReset } from './studioDraftSession';

export function useGuestAction() {
  return useSyncExternalStore(guestActionStore.subscribe, guestActionStore.approved, () => null);
}

export function useGuestLoginReturn() {
  const waiting = useSyncExternalStore(guestActionStore.subscribe, guestActionStore.waiting, () => false);
  useEffect(() => {
    if (!waiting) return;
    const timeout = window.setTimeout(revokeGuestAction, 10_000);
    return () => window.clearTimeout(timeout);
  }, [waiting]);
  return waiting;
}

/** A guest navigation into login must keep the one-shot intent until the account is known. */
function leaveSignedInPage() {
  if (getPrivateSwrIdentity()) clearGuestStudioAutoSubmit();
}

export function useStudioDraftBoundary(pathname = window.location.pathname) {
  const previousPath = useRef(pathname);
  useLayoutEffect(() => {
    if (previousPath.current !== pathname) leaveSignedInPage();
    previousPath.current = pathname;
  }, [pathname]);
  useEffect(() => {
    window.addEventListener('pagehide', leaveSignedInPage);
    return () => window.removeEventListener('pagehide', leaveSignedInPage);
  }, []);
  const studioDrafts = useRef(new Map<string, AssetDraft>());
  const [studioVisit, setStudioVisit] = useState(0);
  // Opening a seeded Studio scene changes studioVisit but must preserve the library draft.
  const [assetLibraryEpoch, setAssetLibraryEpoch] = useState(0);
  useEffect(() => subscribeStudioDraftReset(() => {
    studioDrafts.current.clear();
    setAssetLibraryEpoch(epoch => epoch + 1);
    setStudioVisit(visit => visit + 1);
  }, retireUnclaimedStudioIntent), []);
  return { studioDrafts, studioVisit, setStudioVisit, assetLibraryEpoch };
}
