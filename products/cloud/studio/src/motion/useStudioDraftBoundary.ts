import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { SkillParameters } from './skillCatalog';
import type { AssetDraft } from './AssetComposer';
import { getPrivateAccountLeaveEpoch, getPrivateStorageEpoch, getPrivateSwrIdentity, isCurrentPrivateStorageEpoch, isVerifyingPrivateOwner, subscribePrivateStorageInvalidation, subscribePrivateSwrIdentity } from './swrCache';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { clearGuestStudioAutoSubmit, matchesAuthReturnPath, retireUnclaimedStudioIntent, type AuthPendingDraft } from './authRecoveryStore';
import { deferGuestLoginReturn, guestActionStore, verifyGuestLoginReturn } from './guestAction';
import { useAccountSummary } from './AccountSettings';
import { subscribeStudioDraftReset } from './studioDraftSession';

// Keep retries outside the hidden route. The session notice starts the initial coalesced read.
export function useOwnerVerification(refresh: (billing: boolean, coalesce: boolean) => Promise<unknown>) {
  const checking = useSyncExternalStore(subscribePrivateSwrIdentity, isVerifyingPrivateOwner, () => false);
  useVisibilityPolling(async () => {
    if (!isVerifyingPrivateOwner()) return;
    if (navigator.onLine === false) throw new Error('Offline');
    await refresh(false, true);
    // The summary hook reports transient failures as an empty result. Back off until verified.
    if (isVerifyingPrivateOwner()) throw new Error('Account verification pending');
  }, { enabled: checking, immediate: false, intervalMs: 2000 });
  useEffect(() => {
    if (!checking) return;
    const reconnect = () => { if (isVerifyingPrivateOwner()) void refresh(false, true); };
    window.addEventListener('online', reconnect);
    return () => window.removeEventListener('online', reconnect);
  }, [checking, refresh]);
  return checking;
}

export function useAssetUploadSession(homeMedia = false) {
  const uploadSession = useRef(0);
  const pickerSession = useRef(0);
  const uploadingRef = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [extendingVideoId, setExtendingVideoId] = useState<string | null>(null);
  const beginUpload = () => {
    uploadingRef.current = true;
    setUploading(true);
    return uploadSession.current;
  };
  const endUpload = (session: number) => {
    if (session !== uploadSession.current) return;
    uploadingRef.current = false;
    setUploading(false);
  };
  useEffect(() => () => {
    // A mode switch hides the Home editor without ending the upload.
    if (homeMedia && !isVerifyingPrivateOwner()) return;
    uploadSession.current++;
    pickerSession.current++;
    uploadingRef.current = false;
    setUploading(false);
    setExtendingVideoId(null);
  }, [homeMedia]);
  return { uploading, uploadingRef, uploadSession, pickerSession, beginUpload, endUpload, extendingVideoId, setExtendingVideoId };
}

export function useGenerationSubmit(homeMedia = false) {
  const draftEpoch = getPrivateStorageEpoch();
  const submitRef = useRef<(autoRetry?: boolean) => Promise<void>>(async () => {});
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const generation = useRef<symbol | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Keep a Home request alive across mode switches, but retire it for owner verification.
      if (homeMedia && !isVerifyingPrivateOwner()) return;
      generation.current = null;
      setBusy(false);
    };
  }, [homeMedia]);
  const beginGeneration = () => {
    const id = Symbol();
    generation.current = id;
    setBusy(true);
    const isCurrent = () => generation.current === id && (mounted.current || (homeMedia && isCurrentPrivateStorageEpoch(draftEpoch)));
    const onRecovered = () => {
      if (mounted.current && isCurrent() && isCurrentPrivateStorageEpoch(draftEpoch)) return submitRef.current(true);
    };
    // A hidden Home request may settle during verification. Release only its own button.
    const finish = () => { if (generation.current === id) setBusy(false); };
    return { isCurrent, onRecovered, draftEpoch, finish };
  };
  return { busy, setBusy, mounted, submitRef, beginGeneration };
}

export function useOpeningDraft({ pathname, search, hash }: Pick<Location, 'pathname' | 'search' | 'hash'>) {
  const [opening, setOpening] = useState<{ draft: AuthPendingDraft; epoch: number } | null>(null);
  useEffect(() => subscribePrivateStorageInvalidation(() => setOpening(null)), []);
  useEffect(() => {
    if (opening && !matchesAuthReturnPath(opening.draft.returnTo)) setOpening(null);
  }, [opening, pathname, search, hash]);
  return [opening, setOpening] as const;
}

export function useGuestAction() {
  return useSyncExternalStore(guestActionStore.subscribe, guestActionStore.approved, () => null);
}

export function useGuestLoginStatus() {
  return useSyncExternalStore(guestActionStore.subscribe, guestActionStore.status, () => null);
}

export function useGuestLoginReturn() {
  const status = useGuestLoginStatus();
  const { account, error, refresh } = useAccountSummary({ eager: Boolean(status) });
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
  return { accountError: error, checkingLogin: status === 'checking', hostedAccount: account, refreshHostedAccount: refresh };
}

/** A guest navigation into login must keep the one-shot intent until the account is known. */
function leaveSignedInPage() {
  if (getPrivateSwrIdentity()) clearGuestStudioAutoSubmit();
}

export function useStudioDraftBoundary(pathname = window.location.pathname) {
  const ownerEpoch = useSyncExternalStore(subscribePrivateStorageInvalidation, getPrivateAccountLeaveEpoch, () => 0);
  // Replace the map on departure so callbacks on retired pages can never write into the new one.
  const ownerDrafts = useMemo(() => ({
    ownerEpoch,
    studioDrafts: { current: new Map<string, AssetDraft>() },
    skillBriefs: { current: new Map<string, SkillParameters>() },
  }), [ownerEpoch]);
  const previousPath = useRef(pathname);
  useLayoutEffect(() => {
    if (previousPath.current !== pathname) leaveSignedInPage();
    previousPath.current = pathname;
  }, [pathname]);
  useEffect(() => {
    window.addEventListener('pagehide', leaveSignedInPage);
    return () => window.removeEventListener('pagehide', leaveSignedInPage);
  }, []);
  const { studioDrafts, skillBriefs } = ownerDrafts;
  const [studioVisit, setStudioVisit] = useState(0);
  // Opening a seeded Studio scene changes studioVisit but must preserve the library draft.
  const [assetLibraryEpoch, setAssetLibraryEpoch] = useState(0);
  useEffect(() => subscribeStudioDraftReset(() => {
    studioDrafts.current.clear();
    setAssetLibraryEpoch(epoch => epoch + 1);
    setStudioVisit(visit => visit + 1);
  }, retireUnclaimedStudioIntent), [studioDrafts, skillBriefs]);
  return { ...ownerDrafts, studioVisit, setStudioVisit, assetLibraryEpoch };
}
