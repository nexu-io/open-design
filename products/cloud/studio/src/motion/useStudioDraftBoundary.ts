import { useEffect, useInsertionEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ChatSubmission } from '../../../shared/chat-submission';
import type { SkillParameters } from './skillCatalog';
import { captureChatSubmission, type StudioSubmission } from './chatOwner';
import { captureGenerationScope } from './generationOwner';
import { libraryUploadRejection } from './assetUploadError';
import type { AssetDraft } from './AssetComposer';
import { getPrivateAccountLeaveEpoch, getPrivateUserLeaveEpoch, getPrivateStorageEpoch, getPrivateSwrIdentity, isCurrentPrivateAccount, isCurrentPrivateDraft, isCurrentPrivateStorageEpoch, isVerifyingPrivateOwner, isWorkspaceHydration, logoutRevision, subscribePrivateStorageInvalidation, subscribePrivateSwrIdentity, verifiedPrivateScope, waitForPrivateOwnerVerification } from './swrCache';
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

export function useAssetUploadSession(homeMedia: boolean) {
  const owner = getPrivateAccountLeaveEpoch();
  const stopWatching = useRef<() => void>(undefined);
  const uploadSession = useRef(0);
  const pickerSession = useRef(0);
  const uploadingRef = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [extendingVideoId, setExtendingVideoId] = useState<string | null>(null);
  const interrupt = () => {
    stopWatching.current?.();
    uploadSession.current++;
    pickerSession.current++;
    uploadingRef.current = false;
    setUploading(false);
    setExtendingVideoId(null);
  };
  const beginUpload = (files?: File[]) => {
    if (!isCurrentPrivateAccount(owner)) return;
    // A selection with no usable file needs no account read.
    const submission = !files || files.some(file => !libraryUploadRejection(file)) ? captureChatSubmission() : undefined;
    const scope = captureGenerationScope(submission);
    const session = uploadSession.current;
    const isCurrent = () => session === uploadSession.current && scope.isCurrent();
    // Explicit verification interrupts uploads even when Activity already hid the mode.
    // Initial publication can finish binding the click before the upload returns.
    stopWatching.current = subscribePrivateSwrIdentity(() => {
      if (isVerifyingPrivateOwner() || scope.hasLeft()) interrupt();
    });
    uploadingRef.current = true;
    setUploading(true);
    return { session, submission, isCurrent };
  };
  const endUpload = (session: number) => {
    if (session !== uploadSession.current) return;
    stopWatching.current?.();
    uploadingRef.current = false;
    setUploading(false);
  };
  useEffect(() => () => {
    if (!homeMedia || isVerifyingPrivateOwner()) interrupt();
  }, [homeMedia]);
  return { uploading, uploadingRef, uploadSession, pickerSession, beginUpload, endUpload, extendingVideoId, setExtendingVideoId };
}

// A click can wait for the first account lookup only for guest-authored input.
export function usePrivateDraftReady(cloud: boolean, privateEpoch?: number) {
  return useSyncExternalStore(subscribePrivateSwrIdentity,
    () => !cloud || privateEpoch === undefined || (isCurrentPrivateDraft(privateEpoch) && !!verifiedPrivateScope()),
    () => !cloud || privateEpoch === undefined);
}

export function useGenerationSubmit(homeMedia = false) {
  const draftEpoch = getPrivateStorageEpoch();
  const submitRef = useRef<(autoRetry?: { submission?: ChatSubmission }) => Promise<void>>(async () => {});
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const generation = useRef<{ pending: boolean; resumedBatch: boolean } | null>(null);
  // Activity disconnects ordinary effects when hidden. Only removal stops the serial batch.
  useInsertionEffect(() => () => {
    if (generation.current?.resumedBatch) generation.current = null;
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Activity disconnects effects while verification hides the editor.
      if (homeMedia || generation.current?.resumedBatch || isVerifyingPrivateOwner()) return;
      generation.current = null;
      setBusy(false);
    };
  }, [homeMedia]);
  const beginGeneration = (submission?: StudioSubmission, retry = false, resumedBatch = false) => {
    const attempt = retry ? generation.current : { pending: false, resumedBatch };
    if (!attempt || generation.current?.pending || !isCurrentPrivateStorageEpoch(draftEpoch)) return;
    attempt.pending = true;
    generation.current = attempt;
    setBusy(true);
    const scope = captureGenerationScope(submission);
    const logout = logoutRevision();
    let interrupted = false;
    const stopWatching = subscribePrivateSwrIdentity(() => {
      if (isVerifyingPrivateOwner()) interrupted = true;
      // Actions without a submission (such as Cancel) can only check the storage transition.
      if (!scope.hasLeft() || (!submission?.workspaceHydrated && isWorkspaceHydration(draftEpoch, logout))) return;
      stopWatching();
      if (generation.current !== attempt) return;
      generation.current = null;
      setBusy(false);
    });
    const isCurrent = () => generation.current === attempt && scope.isCurrent();
    // The clicked owner was never confirmed, so nothing was sent. Say so instead of dropping the click.
    const ownerUnknown = () => generation.current === attempt && !scope.hasLeft() && Boolean(submission?.unconfirmed);
    const waitForOwner = () => {
      if (!scope.hasLeft()) return waitForPrivateOwnerVerification(getPrivateStorageEpoch());
    };
    // A Generate again click still preparing its first request hasn't submitted anything yet.
    const canStart = () => !interrupted && isCurrent();
    const finish = () => {
      stopWatching();
      attempt.pending = false;
      if (generation.current === attempt) setBusy(false);
    };
    const onRecovered = async () => {
      if (!mounted.current || attempt.pending || !isCurrent()) return;
      // A failed retry leaves this callback live for Try again. Success consumes it.
      await submitRef.current({ submission });
      if (generation.current === attempt) generation.current = null;
    };
    return { isCurrent, ownerUnknown, waitForOwner, canStart, onRecovered, draftEpoch, finish };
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
  const userEpoch = useSyncExternalStore(subscribePrivateStorageInvalidation, getPrivateUserLeaveEpoch, () => 0);
  // Replace the map on departure so callbacks on retired pages can never write into the new one.
  const ownerDrafts = useMemo(() => ({
    ownerEpoch,
    studioDrafts: { current: new Map<string, AssetDraft>() },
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
  const { studioDrafts } = ownerDrafts;
  const [studioVisit, setStudioVisit] = useState(0);
  // Opening a seeded Studio scene changes studioVisit but must preserve the library draft.
  const [assetLibraryEpoch, setAssetLibraryEpoch] = useState(0);
  // The first lookup can retire a stored workspace before this tab has a verified owner epoch.
  const skillBriefs = useMemo(() => ({ current: new Map<string, SkillParameters>() }), [ownerEpoch, userEpoch, assetLibraryEpoch]);
  useEffect(() => subscribePrivateStorageInvalidation(() => {
    for (const [key, draft] of studioDrafts.current) if (!isCurrentPrivateDraft(draft.privateEpoch)) studioDrafts.current.delete(key);
    for (const [key, brief] of skillBriefs.current) if (!isCurrentPrivateDraft(brief.privateEpoch)) skillBriefs.current.delete(key);
  }), [studioDrafts, skillBriefs]);
  useEffect(() => subscribeStudioDraftReset(() => {
    studioDrafts.current.clear();
    setAssetLibraryEpoch(epoch => epoch + 1);
    setStudioVisit(visit => visit + 1);
  }, retireUnclaimedStudioIntent), [studioDrafts]);
  return { ...ownerDrafts, skillBriefs, userEpoch, studioVisit, setStudioVisit, assetLibraryEpoch };
}
