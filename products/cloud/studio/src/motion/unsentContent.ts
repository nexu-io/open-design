import { createContext, useContext, useInsertionEffect } from 'react';
import type { ReviewDraft } from './ReviewCommentsPanel';
import type { WorkflowDraft } from './TranscriptWorkflowBrief';
import type { AttachedTarget } from './personal-agent/personalAgentHelpers';

// The route can unmount before the account menu is opened. Keep only the
// unsent fields, scoped to the same workspace lifetime as the media drafts.
export type OdiDraft = { text: string; target: AttachedTarget | null };
export type RouteBriefs = {
  epoch: number;
  captions?: Map<string, { text: string; duration: number }>;
  reviews?: Map<string, ReviewDraft>;
  workflows?: Map<string, WorkflowDraft>;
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

// Content that reopening the same account restores. Signing out still loses it.
const restorable = new WeakSet<Check>();
export const isRestorable = (check: Check) => restorable.has(check);

export function useUnsentContent(check: Check, { restored = false } = {}) {
  const registry = useContext(UnsentContent);
  if (restored) restorable.add(check);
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
