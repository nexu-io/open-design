import { useEffect, useRef, type MutableRefObject } from 'react';
import {
  getPrivateSwrIdentity,
  isPrivateAccountSignOutDispatch,
  subscribePrivateAccountChanged,
  subscribePrivateSwrIdentity,
} from '../swrCache';
import { readCloudAuthGate } from './cloudAuthGate';

export function useChannelWorkspaceSync(params: {
  mountedRef: MutableRefObject<boolean>;
  editingIdRef: MutableRefObject<string | null | undefined>;
  activeWorkspaceId: string | null;
  cloudDiskless: boolean;
  authRequired: boolean;
  cloudGuestBlocked: boolean;
  cloudAuthHydrating: boolean;
  abortInflightLoad: () => void;
  handleAuthRequired: () => void;
  resetWorkspaceScopedState: () => void;
  resetFormState: () => void;
  onSignedOut: () => void;
  onWorkspaceReset: (blocked: boolean) => void;
  onTriggerReload: () => void;
  refreshHostedAccount: (billing?: boolean, coalesce?: boolean) => Promise<unknown>;
}) {
  const {
    mountedRef,
    editingIdRef,
    activeWorkspaceId,
    cloudDiskless,
    authRequired,
    cloudGuestBlocked,
    cloudAuthHydrating,
    abortInflightLoad,
    handleAuthRequired,
    resetWorkspaceScopedState,
    resetFormState,
    onSignedOut,
    onWorkspaceReset,
    onTriggerReload,
    refreshHostedAccount,
  } = params;

  const lastAccountIdentityRef = useRef<string | null>(getPrivateSwrIdentity());
  const prevWorkspaceIdRef = useRef<string | null>(activeWorkspaceId);

  useEffect(() => {
    const handleAccountOrWorkspaceBoundary = () => {
      if (!mountedRef.current) return;
      const authGate = readCloudAuthGate();
      const signedOut = isPrivateAccountSignOutDispatch();
      const nextIdentity = getPrivateSwrIdentity();
      const identityChanged = nextIdentity !== lastAccountIdentityRef.current;
      lastAccountIdentityRef.current = nextIdentity;
      if (signedOut || authGate.guest) {
        abortInflightLoad();
        handleAuthRequired();
        resetFormState();
        onSignedOut();
        return;
      }
      if (identityChanged) {
        abortInflightLoad();
        resetWorkspaceScopedState();
        resetFormState();
        onWorkspaceReset(authGate.blocked);
      } else if (editingIdRef.current) {
        resetFormState();
      }
      if (authGate.blocked) return;
      onTriggerReload();
    };
    const unsubAccount = subscribePrivateAccountChanged(handleAccountOrWorkspaceBoundary);
    const unsubIdentity = subscribePrivateSwrIdentity(handleAccountOrWorkspaceBoundary);
    return () => {
      unsubAccount();
      unsubIdentity();
    };
  }, [
    abortInflightLoad,
    editingIdRef,
    handleAuthRequired,
    mountedRef,
    onSignedOut,
    onTriggerReload,
    onWorkspaceReset,
    resetFormState,
    resetWorkspaceScopedState,
  ]);

  useEffect(() => {
    const previous = prevWorkspaceIdRef.current;
    prevWorkspaceIdRef.current = activeWorkspaceId;
    if (!previous || !activeWorkspaceId || previous === activeWorkspaceId) return;
    if (!mountedRef.current) return;
    abortInflightLoad();
    resetWorkspaceScopedState();
    resetFormState();
    onWorkspaceReset(false);
    onTriggerReload();
  }, [
    abortInflightLoad,
    activeWorkspaceId,
    mountedRef,
    onTriggerReload,
    onWorkspaceReset,
    resetFormState,
    resetWorkspaceScopedState,
  ]);

  useEffect(() => {
    if (!cloudDiskless || authRequired || cloudGuestBlocked || cloudAuthHydrating) return;
    const syncWorkspaceOnReturn = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void refreshHostedAccount(false, true);
    };
    document.addEventListener('visibilitychange', syncWorkspaceOnReturn);
    return () => document.removeEventListener('visibilitychange', syncWorkspaceOnReturn);
  }, [authRequired, cloudAuthHydrating, cloudDiskless, cloudGuestBlocked, refreshHostedAccount]);
}
