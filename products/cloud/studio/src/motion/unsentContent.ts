import { createContext, useContext, useInsertionEffect } from 'react';

type Check = () => boolean;
type RequestSignout = (trigger: HTMLElement | null, signOut: () => void, closeMenu?: () => void) => void;

export const UnsentContent = createContext<{
  checks: Set<Check>;
  request: RequestSignout;
} | null>(null);

export function useUnsentContent(check: Check) {
  const registry = useContext(UnsentContent);
  // Explore's Activity disconnects layout and passive effects while hidden.
  // Keep the last committed check until the editor actually unmounts.
  useInsertionEffect(() => {
    if (!registry) return;
    registry.checks.add(check);
    return () => { registry.checks.delete(check); };
  }, [registry, check]);
}

export function useRequestSignout(): RequestSignout {
  return useContext(UnsentContent)?.request ?? ((_, signOut) => signOut());
}
