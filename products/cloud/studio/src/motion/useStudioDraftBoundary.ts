import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { SkillParameters } from './skillCatalog';
import type { AssetDraft } from './AssetComposer';
import { getPrivateSwrIdentity } from './swrCache';
import { clearGuestStudioAutoSubmit, retireUnclaimedStudioIntent } from './authRecoveryStore';
import { deferGuestLoginReturn, guestActionStore, verifyGuestLoginReturn } from './guestAction';
import type { useAccountSummary } from './AccountSettings';
import { subscribeStudioDraftReset } from './studioDraftSession';

export function useGuestAction() {
  return useSyncExternalStore(guestActionStore.subscribe, guestActionStore.approved, () => null);
}

export function useGuestLoginStatus() {
  return useSyncExternalStore(guestActionStore.subscribe, guestActionStore.status, () => null);
}

export function useGuestLoginReturn(status: ReturnType<typeof useGuestLoginStatus>, summary: ReturnType<typeof useAccountSummary>) {
  const { account, error, refresh } = summary;
  useEffect(() => {
    if (status !== 'checking') return;
    const timeout = window.setTimeout(deferGuestLoginReturn, 10_000);
    return () => window.clearTimeout(timeout);
  }, [status]);
  useEffect(() => {
    if (!status) return;
    if (account || error) void verifyGuestLoginReturn(error ? null : account);
    if (status !== 'deferred' || !error) return;
    const retry = window.setTimeout(() => { void refresh(false, true); }, 1000);
    return () => window.clearTimeout(retry);
  }, [status, account, error, refresh]);
  return status === 'checking';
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
  const skillBriefs = useRef(new Map<string, SkillParameters>());
  const studioDrafts = useRef(new Map<string, AssetDraft>());
  const [studioVisit, setStudioVisit] = useState(0);
  // Opening a seeded Studio scene changes studioVisit but must preserve the library draft.
  const [assetLibraryEpoch, setAssetLibraryEpoch] = useState(0);
  useEffect(() => subscribeStudioDraftReset(() => {
    studioDrafts.current.clear();
    skillBriefs.current.clear();
    setAssetLibraryEpoch(epoch => epoch + 1);
    setStudioVisit(visit => visit + 1);
  }, retireUnclaimedStudioIntent), []);
  return { studioDrafts, skillBriefs, studioVisit, setStudioVisit, assetLibraryEpoch };
}
