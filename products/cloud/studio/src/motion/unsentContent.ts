import { createContext, useContext, useInsertionEffect } from 'react';
import type { ConversationDraft } from '../super-agent/ConversationStream';
import type { AttachedTarget } from './personal-agent/personalAgentHelpers';

// The route can unmount before the account menu is opened. Keep only the
// unsent fields, scoped to the same workspace lifetime as the media drafts.
export type OdiDraft = { text: string; target: AttachedTarget | null };
export type RouteBriefs = {
  epoch: number;
  conversations?: Map<string, ConversationDraft>;
  explore?: string;
  odi?: OdiDraft;
  odiSend?: symbol;
  restoreOdi?: (draft: OdiDraft) => void;
};
export const RouteBriefsContext = createContext<RouteBriefs | null>(null);

type Check = () => boolean;
type RequestSignout = (trigger: HTMLElement | null, signOut: () => void | Promise<void>, closeMenu?: () => void) => void;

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
