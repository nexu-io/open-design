import { createContext, useContext, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import {
  getPrivateAccountLeaveEpoch, isCurrentPrivateAccount, subscribePrivateStorageInvalidation,
} from '../motion/swrCache';

export function guardPoolWrite(mounted: RefObject<boolean>) {
  const owner = getPrivateAccountLeaveEpoch();
  return () => {
    if (!mounted.current || !isCurrentPrivateAccount(owner)) throw new DOMException('The workspace changed.', 'AbortError');
  };
}

const PoolScope = createContext<RefObject<AbortSignal | null> | null>(null);

export function usePoolOwner() {
  return useSyncExternalStore(subscribePrivateStorageInvalidation, getPrivateAccountLeaveEpoch);
}

export function usePoolSignal() {
  return useContext(PoolScope);
}

export function PoolUploadScope({ children }: { children: ReactNode }) {
  const owner = usePoolOwner();
  const signal = useRef<AbortSignal | null>(null);
  // Both presentation modes belong to the same workspace and can replace their panels mid-upload.
  useLayoutEffect(() => {
    const controller = new AbortController();
    signal.current = controller.signal;
    return () => controller.abort();
  }, [owner]);
  return <PoolScope.Provider value={signal}>{children}</PoolScope.Provider>;
}
