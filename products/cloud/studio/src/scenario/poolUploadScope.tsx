import { createContext, useContext, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { captureUploadOwner } from '../motion/libraryUploadBatch';
import {
  getPrivateAccountLeaveEpoch, isCurrentPrivateAccount, subscribePrivateStorageInvalidation,
} from '../motion/swrCache';

export function guardPoolWrite(mounted: RefObject<boolean>) {
  const owner = getPrivateAccountLeaveEpoch();
  return () => {
    if (!mounted.current || !isCurrentPrivateAccount(owner)) throw new DOMException('The workspace changed.', 'AbortError');
  };
}

const PoolScope = createContext<{
  signal: RefObject<AbortSignal | null>;
  sameWorkspace?: () => boolean;
} | null>(null);

export function usePoolOwner() {
  return useSyncExternalStore(subscribePrivateStorageInvalidation, getPrivateAccountLeaveEpoch);
}

// The editor can outlive its workspace. Check both the draft and the selection before each file.
export function useCapturePoolUpload() {
  const scope = useContext(PoolScope);
  return () => {
    const signal = scope?.signal.current ?? undefined;
    const active = captureUploadOwner();
    const current = () => !signal?.aborted && active() && (scope?.sameWorkspace?.() ?? true);
    return { signal, current };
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
