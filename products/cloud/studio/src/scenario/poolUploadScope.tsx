import { createContext, useCallback, useContext, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { captureScenarioUpload } from './scenarioUpload';
import {
  getPrivateAccountLeaveEpoch, isCurrentPrivateAccount, subscribePrivateStorageInvalidation,
} from '../motion/swrCache';

const PoolScope = createContext<{
  signal: RefObject<AbortSignal | null>;
  sameWorkspace?: () => boolean;
} | null>(null);

export function usePoolOwner() {
  return useSyncExternalStore(subscribePrivateStorageInvalidation, getPrivateAccountLeaveEpoch);
}

// A retained editor may belong to a different workspace than a new file selection.
export function usePoolUpload() {
  const scope = useContext(PoolScope);
  const owner = usePoolOwner();
  const sameWorkspace = scope?.sameWorkspace;
  const isCurrent = useCallback(() => isCurrentPrivateAccount(owner) && (sameWorkspace?.() ?? true), [owner, sameWorkspace]);
  return {
    owner,
    sameWorkspace: sameWorkspace?.() ?? true,
    isCurrent,
    capture: () => captureScenarioUpload(isCurrent, scope?.signal.current ?? undefined),
  };
}

export function PoolUploadScope({ children, sameWorkspace }: { children: ReactNode; sameWorkspace?: () => boolean }) {
  const owner = usePoolOwner();
  const signal = useRef<AbortSignal | null>(null);
  // Both presentation modes belong to the same workspace and can replace their panels mid-upload.
  useLayoutEffect(() => {
    const controller = new AbortController();
    signal.current = controller.signal;
    return () => controller.abort();
  }, [owner]);
  return <PoolScope.Provider value={{ signal, sameWorkspace }}>{children}</PoolScope.Provider>;
}
