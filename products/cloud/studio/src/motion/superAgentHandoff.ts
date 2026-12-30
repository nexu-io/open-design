import { useSyncExternalStore } from 'react';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { warmModule } from '../utils/chunkLoadRecovery';
import { onStudioDraftsRetired } from './studioDraftSession';

export const SUPER_AGENT_HANDOFF_EVENT = 'motion:super-agent-handoff';

export type PendingSuperAgentHandoffEntry = {
  id: string;
  queuedAt: number;
  payload: SuperAgentHandoffPayload;
};

let pendingEntry: PendingSuperAgentHandoffEntry | null = null;
let handoffEntrySeq = 0;
const snapshotListeners = new Set<() => void>();

function notifySnapshotListeners(): void {
  for (const listener of Array.from(snapshotListeners)) {
    listener();
  }
}

function createHandoffEntry(payload: SuperAgentHandoffPayload): PendingSuperAgentHandoffEntry {
  return {
    id: `handoff-${++handoffEntrySeq}`,
    queuedAt: Date.now(),
    payload,
  };
}

function isHandoffEntry(
  value: SuperAgentHandoffPayload | PendingSuperAgentHandoffEntry,
): value is PendingSuperAgentHandoffEntry {
  return 'payload' in value && typeof value.id === 'string' && typeof value.queuedAt === 'number';
}

export function isOptimisticAutoSendHandoff(
  payload: SuperAgentHandoffPayload | null | undefined,
): payload is SuperAgentHandoffPayload {
  return Boolean(payload && payload.autoSend && !payload.existingChatId && !payload.gameBriefRequestId);
}

export function preloadSuperAgentHandoffTargets(): void {
  if (typeof window === 'undefined') return;
  void warmModule(() => import('./workspacePreload').then(module => module.preloadWorkspaceSurface('agent')));
  void warmModule(() => import('../super-agent/executionTimelinePreload').then(module => module.preloadExecutionTimeline()));
}

export function homeBriefHandoff(prompt: string, requestId: string): SuperAgentHandoffPayload {
  return { prompt, newChat: true, autoSend: true, requestId };
}

export function gameBriefHandoff(prompt: string, requestId: string): SuperAgentHandoffPayload {
  return {
    prompt,
    mode: 'game',
    newChat: true,
    autoSend: true,
    gameBriefRequestId: requestId,
    interactionTrack: 'creative-align',
    supportsChoiceCard: true,
  };
}

export function queueSuperAgentHandoff(
  payload: SuperAgentHandoffPayload,
  options?: { announce?: boolean },
): void {
  pendingEntry = createHandoffEntry(payload);
  if (payload.autoSend) {
    preloadSuperAgentHandoffTargets();
  }
  notifySnapshotListeners();
  if (options?.announce !== false && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SUPER_AGENT_HANDOFF_EVENT));
  }
}

/** Put a consumed handoff back without announcing it, so it applies once its conversation is routed. */
export function holdSuperAgentHandoff(
  payloadOrEntry: SuperAgentHandoffPayload | PendingSuperAgentHandoffEntry,
): void {
  if (pendingEntry) return;
  pendingEntry = isHandoffEntry(payloadOrEntry) ? payloadOrEntry : createHandoffEntry(payloadOrEntry);
  notifySnapshotListeners();
}

export function consumeSuperAgentHandoffEntry(): PendingSuperAgentHandoffEntry | null {
  const next = pendingEntry;
  pendingEntry = null;
  if (next) notifySnapshotListeners();
  return next;
}

onStudioDraftsRetired(consumeSuperAgentHandoffEntry);

export function consumeSuperAgentHandoff(): SuperAgentHandoffPayload | null {
  return consumeSuperAgentHandoffEntry()?.payload ?? null;
}

export function subscribeSuperAgentHandoff(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => listener();
  window.addEventListener(SUPER_AGENT_HANDOFF_EVENT, handler);
  return () => window.removeEventListener(SUPER_AGENT_HANDOFF_EVENT, handler);
}

function subscribeHandoffSnapshot(listener: () => void): () => void {
  snapshotListeners.add(listener);
  return () => {
    snapshotListeners.delete(listener);
  };
}

function getPendingHandoffSnapshot(): PendingSuperAgentHandoffEntry | null {
  return pendingEntry;
}

export function usePendingSuperAgentHandoff(): PendingSuperAgentHandoffEntry | null {
  return useSyncExternalStore(subscribeHandoffSnapshot, getPendingHandoffSnapshot, () => null);
}
