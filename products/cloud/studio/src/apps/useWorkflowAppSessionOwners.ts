import { useCallback, useMemo, useRef } from 'react';
import type { WorkflowAppBootstrapInfo } from '../../../shared/workflow-apps';
import type { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18n';
import type { CloudAccountSummary } from '../motion/AccountSettings';
import { workflowRequestErrorMessage } from './workflowAppErrors';
import type { DraftScriptItem } from './dramaAdHelpers';
import {
  getWorkflowAppSessionMismatch,
  WorkflowAppSessionUnavailable,
  type WorkflowAppSessionOwner,
} from './workflowAppsClient';

interface SessionOwnerOptions {
  bootstrap: WorkflowAppBootstrapInfo | null;
  account: CloudAccountSummary | null;
  drafts: readonly DraftScriptItem[];
  adaptationNote: string;
  stageOpen: boolean;
  queueOpen: boolean;
  schemaFormDirty: boolean;
}

export function useWorkflowAppSessionOwners({
  bootstrap, account, drafts, adaptationNote, stageOpen, queueOpen, schemaFormDirty,
}: SessionOwnerOptions) {
  const dramaDraftOwnerRef = useRef<WorkflowAppSessionOwner | null>(null);
  const schemaFormOwnerRef = useRef<WorkflowAppSessionOwner | null>(null);
  const stageSessionOwnerRef = useRef<WorkflowAppSessionOwner | null>(null);
  const queueSessionOwnerRef = useRef<WorkflowAppSessionOwner | null>(null);

  const liveSessionOwner = useMemo<WorkflowAppSessionOwner | undefined>(() => {
    if (bootstrap?.userId && bootstrap?.workspaceId) {
      return { userId: bootstrap.userId, workspaceId: bootstrap.workspaceId };
    }
    if (account?.state === 'signed-in' && account.userId && account.activeWorkspace?.id) {
      return { userId: account.userId, workspaceId: account.activeWorkspace.id };
    }
    return undefined;
  }, [bootstrap?.userId, bootstrap?.workspaceId, account]);

  // Bind expected session owner to the identity that authored active drafts or opened the current
  // stage/queue drawer so cross-tab account/workspace refreshes never silently rebind old drafts
  // to the new account.
  const hasAuthoredDramaDraft = useMemo(
    () =>
      drafts.some((draft) => draft.title.trim().length > 0 || draft.script.trim().length > 0 ||
        draft.productPhoto?.status === 'ready' || draft.productPhoto?.status === 'uploading' ||
        Boolean(draft.sceneJob || draft.scenePhoto)) ||
      adaptationNote.trim().length > 0,
    [drafts, adaptationNote],
  );
  if (!hasAuthoredDramaDraft) {
    dramaDraftOwnerRef.current = liveSessionOwner ?? null;
  } else if (!dramaDraftOwnerRef.current && liveSessionOwner) {
    dramaDraftOwnerRef.current = liveSessionOwner;
  }

  if (!schemaFormDirty) {
    schemaFormOwnerRef.current = liveSessionOwner ?? null;
  } else if (!schemaFormOwnerRef.current && liveSessionOwner) {
    schemaFormOwnerRef.current = liveSessionOwner;
  }

  if (!stageOpen) {
    stageSessionOwnerRef.current = null;
  } else if (!stageSessionOwnerRef.current && liveSessionOwner) {
    stageSessionOwnerRef.current = liveSessionOwner;
  }

  if (!queueOpen) {
    queueSessionOwnerRef.current = null;
  } else if (!queueSessionOwnerRef.current && liveSessionOwner) {
    queueSessionOwnerRef.current = liveSessionOwner;
  }

  return {
    schemaFormOwnerRef,
    dramaDraftSessionOwner: dramaDraftOwnerRef.current ?? liveSessionOwner,
    schemaFormSessionOwner: schemaFormOwnerRef.current ?? liveSessionOwner,
    runActionSessionOwner: stageSessionOwnerRef.current ?? queueSessionOwnerRef.current ?? liveSessionOwner,
    queueActionSessionOwner: queueSessionOwnerRef.current ?? liveSessionOwner,
  };
}

export function useWorkflowAppActionError(showToast: ReturnType<typeof useToast>['showToast']) {
  const { t } = useI18n();
  return useCallback((error: unknown) => {
    if (error instanceof WorkflowAppSessionUnavailable) {
      showToast(t('Could not verify the account and workspace. Please try again.'), 'error', 'feedback');
      return;
    }
    const mismatch = getWorkflowAppSessionMismatch(error);
    if (!mismatch) {
      showToast(workflowRequestErrorMessage(error, t));
      return;
    }
    const message = mismatch.kind === 'workspace'
      ? t('Your workspace changed. Refresh the page before submitting; your scripts have been kept.')
      : mismatch.label
        ? t('Account switched to {account}. Refresh the page before submitting; your scripts have been kept.', {
            account: mismatch.label,
          })
        : t('The signed-in account changed. Refresh the page before submitting; your scripts have been kept.');
    showToast(message, 'error', 'feedback');
  }, [showToast, t]);
}
