import { useEffect, useRef } from 'react';
import type { V2Page, V2Studio } from '../../../tracking/v2/enums.ts';
import { getCachedCloudDisklessMode, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import {
  claimAutoResumePendingDraft,
  disarmAutoResumePendingDraft,
  isHomeBriefDraftAction,
  matchesAuthReturnPath,
  readAuthPendingDraft,
} from './authRecoveryStore';
import { useGuestSendPermission } from '../gameHostBoundary/guestSend';
import { getPrivateSwrIdentity } from './swrCache';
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
}
