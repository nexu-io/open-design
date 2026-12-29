import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { V2Page, V2Studio } from '../../../tracking/v2/enums.ts';
import { getCachedCloudDisklessMode, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import {
  claimAutoResumePendingDraft,
  currentReturnToPath,
  disarmAutoResumePendingDraft,
  isHomeBriefDraftAction,
  matchesAuthReturnPath,
  readAuthPendingDraft,
  retireUnclaimedStudioIntent,
} from './authRecoveryStore';
import { useGuestSendPermission } from '../gameHostBoundary/guestSend';
import { consumeGuestDraft, useGuestDraftBackup } from '../utils/guestDraftStore';
import { subscribeStudioDraftReset } from './studioDraftSession';
import { useGuestLoginStatus } from './useStudioDraftBoundary';
import { getPrivateSwrIdentity, subscribePrivateSwrIdentity } from './swrCache';
import { trackV2ElementViewed } from './trackingV2';
import type { WorkspaceChrome } from './WorkspaceChromeContext';

export function readInitialPendingBrief(enabled: boolean, homeBriefOnly = true): string {
  if (!enabled) return '';
  const pending = readAuthPendingDraft();
  if (!pending?.instruction || !matchesAuthReturnPath(pending.returnTo)) return '';
  if (homeBriefOnly ? !isHomeBriefDraftAction(pending.action) : pending.action !== 'create_brief') return '';
  return pending.instruction;
}

export function usePendingBriefAutoResume(params: {
  enabled: boolean;
  chrome: WorkspaceChrome | null;
  draft: string;
  backup?: {
    composer: 'home' | `studio:${string}`;
    active: boolean;
    setDraft: (text: string) => void;
  };
  requireCloudMode?: boolean;
  page: V2Page;
  studio: V2Studio;
  viewKeyPrefix: string;
  onResume: (prompt: string, idempotencyKey: string) => void;
}) {
  const { enabled, chrome, requireCloudMode = true, page, studio, viewKeyPrefix, onResume } = params;
  const permission = useGuestSendPermission();
  const previousDraft = useRef(params.draft);
  useEffect(() => {
    if (previousDraft.current === params.draft) return;
    previousDraft.current = params.draft;
    disarmAutoResumePendingDraft(item => item.action === 'create_brief' && item.instruction !== params.draft);
  }, [params.draft]);
  const cloudGuest = useIsKnownCloudGuest();
  const isGuest = Boolean(chrome?.guestMode || cloudGuest);
  const { draft, backup } = params;
  const { active, composer, setDraft } = backup ?? {};
  const scope = useSyncExternalStore(subscribePrivateSwrIdentity, getPrivateSwrIdentity);
  const loginStatus = useGuestLoginStatus();
  // Keep saving after sign-in: text carried over from the guest page must also survive a refresh or another sign-in.
  const clearBackup = useGuestDraftBackup(enabled && Boolean(active) && (isGuest || Boolean(scope)) && !loginStatus, draft, () => ({
    hasSavedDraft: Boolean(draft.trim()) && !readInitialPendingBrief(true, composer === 'home'),
    serializedDraft: JSON.stringify({ composer, text: draft, returnTo: currentReturnToPath(), autoSend: false, savedAt: Date.now() }),
  }));
  useEffect(() => setDraft && subscribeStudioDraftReset(() => {
    clearBackup();
    setDraft('');
  }, retireUnclaimedStudioIntent), [clearBackup, setDraft]);
  const hadInput = useRef(Boolean(draft));
  useEffect(() => {
    if (draft) hadInput.current = true;
    else clearBackup();
  }, [draft, clearBackup]);

  // Consume the backup even when Send or an edit already owns the input.
  useEffect(() => {
    if (!enabled || !active || !composer || !setDraft || loginStatus || (!isGuest && !scope)) return;
    const saved = consumeGuestDraft(composer);
    if (saved && !hadInput.current && !readInitialPendingBrief(true, composer === 'home')) setDraft(saved.text);
  }, [enabled, active, loginStatus, isGuest, scope, composer, setDraft]);

  const confirmedSignedIn = enabled && !isGuest
    && ((requireCloudMode ? true : getCachedCloudDisklessMode()) ? Boolean(chrome?.workspace.status || getPrivateSwrIdentity()) : true);
  const mountedPendingBriefRef = useRef<boolean>((() => {
    const pending = enabled ? readAuthPendingDraft() : null;
    return Boolean(pending?.autoResume && pending.action === 'create_brief' && matchesAuthReturnPath(pending.returnTo));
  })());
  const onResumeRef = useRef(onResume);
  onResumeRef.current = onResume;

  // Refresh while still signed out: preserve typed brief in input and disarm autoResume.
  useEffect(() => {
    if (!enabled || !isGuest || !mountedPendingBriefRef.current) return;
    mountedPendingBriefRef.current = false;
    disarmAutoResumePendingDraft(item => item.action === 'create_brief');
  }, [enabled, isGuest]);

  // Returned signed in after clicking Send: consume once and hand off automatically.
  useEffect(() => {
    if (!permission?.approved || !confirmedSignedIn) return;
    const claimed = claimAutoResumePendingDraft(
      item => item.action === 'create_brief' && Boolean(item.instruction?.trim()),
    );
    if (!claimed?.instruction?.trim()) return;
    if (permission.hosted && !permission.checkBalance()) return;
    trackV2ElementViewed({
      page,
      area: 'onboarding',
      element: 'handoff',
      hook_id: 'onboarding_signin',
      entry_id: claimed.idempotencyKey,
    }, { studio, viewKey: `${viewKeyPrefix}:${claimed.idempotencyKey}` });
    onResumeRef.current(claimed.instruction.trim(), claimed.idempotencyKey);
  }, [permission, confirmedSignedIn, page, studio, viewKeyPrefix]);

  // For the owner to drop the backup when it sends the text and may unmount in the same update.
  return clearBackup;
}
