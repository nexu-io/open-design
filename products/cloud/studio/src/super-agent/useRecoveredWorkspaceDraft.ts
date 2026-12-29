import { useEffect, useState } from 'react';
import {
  clearRecoveredWorkspaceDraft,
  extractDraftOwnerUserId,
  readRecoveredWorkspaceDraft,
  stashRecoveredWorkspaceDraft,
  subscribeRecoveredWorkspaceDraft,
  type RecoveredWorkspaceDraft,
} from '../../../shared/workspace-switch-guard';

export function resolveDraftAccountUserId(
  draftOwner: string | undefined,
  draftAccountUserId: string | null | undefined,
): string | null {
  return draftAccountUserId !== undefined ? draftAccountUserId : extractDraftOwnerUserId(draftOwner);
}

/**
 * Subscribe to the workspace-switch recovered draft strictly scoped to the verified
 * current account user ID so signed-out guests or another account never see prior drafts.
 */
export function useRecoveredWorkspaceDraft(currentUserId: string | null) {
  const [recoveredWorkspaceDraft, setRecoveredWorkspaceDraft] = useState<RecoveredWorkspaceDraft | null>(() =>
    readRecoveredWorkspaceDraft({ currentUserId }),
  );
  const [copiedRecoveredDraft, setCopiedRecoveredDraft] = useState(false);

  useEffect(() => {
    const sync = () => {
      setRecoveredWorkspaceDraft(readRecoveredWorkspaceDraft({ currentUserId }));
    };
    sync();
    return subscribeRecoveredWorkspaceDraft(() => {
      sync();
      setCopiedRecoveredDraft(false);
    });
  }, [currentUserId]);

  return { recoveredWorkspaceDraft, copiedRecoveredDraft, setCopiedRecoveredDraft };
}

/**
 * Only stash unsent drafts for a verified same-account workspace switch.
 * Sign-out, cross-account switches, and unverified owners purge any recovered draft instead.
 */
export function handleDraftOwnerTransition(params: {
  previousUserId: string | null;
  nextUserId: string | null;
  previousOwner: string | undefined;
  attachmentCount: number;
  readManualText: () => string;
}): void {
  const { previousUserId, nextUserId, previousOwner, attachmentCount, readManualText } = params;
  const sameAccountWorkspaceSwitch = Boolean(previousUserId && nextUserId && previousUserId === nextUserId);
  if (!sameAccountWorkspaceSwitch) {
    clearRecoveredWorkspaceDraft();
    return;
  }
  const manualText = readManualText();
  if (manualText || attachmentCount > 0) {
    stashRecoveredWorkspaceDraft({
      text: manualText,
      attachmentCount,
      sourceOwner: previousOwner ?? '',
      ownerUserId: previousUserId!,
    });
  }
}
