import { useCallback, useEffect, useRef } from 'react';
import {
  getCachedCloudDisklessMode,
  isCloudAuthHintHydrating,
  isKnownCloudGuest,
  useCloudDisklessMode,
  useIsCloudAuthHydrating,
  useIsKnownCloudGuest,
} from '../../utils/cloudRuntime';
import { getHostedAccountState, useAccountSummary } from '../AccountSettings';
import { isOdSilentSignInPending, useOdSilentSignInPending } from '../odSilentSignIn';

/** Synchronous cloud auth snapshot for event handlers and fetch guards. */
export function readCloudAuthGate(): { guest: boolean; hydrating: boolean; blocked: boolean } {
  const silent = isOdSilentSignInPending();
  const cloud = getCachedCloudDisklessMode();
  const hostedState = cloud ? getHostedAccountState() : null;
  const guest = isKnownCloudGuest() || hostedState === 'signed-out' || hostedState === 'reauth-required';
  const hydrating = silent || (cloud && !guest && hostedState !== 'signed-in' && isCloudAuthHintHydrating());
  return { guest, hydrating, blocked: guest || hydrating };
}

/** Reactive cloud auth gate shared by Odi (/odi) and Channels (/channels). */
export function useCloudAuthGate() {
  const cloudDiskless = useCloudDisklessMode();
  const knownGuest = useIsKnownCloudGuest();
  const hintHydrating = useIsCloudAuthHydrating();
  const { account } = useAccountSummary({ eager: false, enabled: false });
  const silentSignInPending = useOdSilentSignInPending();
  const hostedSignedOut = Boolean(
    cloudDiskless
    && account
    && (account.state === 'signed-out' || account.state === 'reauth-required')
    && account.authMode !== 'dev',
  );
  const guest = knownGuest || hostedSignedOut;
  const hydrating = silentSignInPending || (hintHydrating && account?.state !== 'signed-in' && !guest);
  return { cloudDiskless, silentSignInPending, guest, hydrating, initialGuest: guest && !silentSignInPending };
}

/** Manages sequenced single-flight AbortController loads and unmount cleanup. */
export function useSequencedLoadAbort() {
  const mountedRef = useRef(true);
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const abortInflightLoad = useCallback(() => {
    seqRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortInflightLoad();
    };
  }, [abortInflightLoad]);

  const beginLoad = useCallback((externalSignal?: AbortSignal) => {
    abortInflightLoad();
    const seq = seqRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
        return null;
      }
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
    return {
      signal: controller.signal,
      isCurrent: () => mountedRef.current && seq === seqRef.current && !controller.signal.aborted,
      isLatest: () => mountedRef.current && seq === seqRef.current,
      release: () => {
        externalSignal?.removeEventListener('abort', onExternalAbort);
        if (abortRef.current === controller) abortRef.current = null;
      },
    };
  }, [abortInflightLoad]);

  return { mountedRef, abortInflightLoad, beginLoad };
}
