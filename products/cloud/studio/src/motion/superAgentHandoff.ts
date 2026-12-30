import { hasDocumentCloudAuthMeta, isKnownCloudGuest } from '../utils/cloudRuntime';
import { getPrivateAccountLeaveEpoch, getPrivateStorageEpoch, getPrivateSwrIdentity, isCurrentPrivateStorageEpoch, subscribePrivateSwrIdentity } from './swrCache';
import { captureChatSubmission, captureHandoffSubmission } from './chatOwner';
import { useSyncExternalStore } from 'react';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { warmModule } from '../utils/chunkLoadRecovery';
import { onStudioDraftsRetired } from './studioDraftSession';

export const SUPER_AGENT_HANDOFF_EVENT = 'motion:super-agent-handoff';

export type PendingSuperAgentHandoffEntry = {
  id: string;
  queuedAt: number;
  ownerEpoch: number;
  initialIdentity: string | null;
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
  const ownerEpoch = getPrivateAccountLeaveEpoch();
  const initialIdentity = getPrivateSwrIdentity();
  if (payload.autoSend || payload.initialArtifact || payload.submission) {
    // Home captures at the click. Other hosted entry points can first capture at enqueue.
    const submission = payload.submission ?? (hasDocumentCloudAuthMeta() ? captureHandoffSubmission() : undefined);
    if (submission) {
      // Do not let a newer page summary fill the click's unresolved binding.
      payload = {
        ...payload,
        submission: {
          ...submission,
          binding: submission.initial ? {} : submission.binding,
          canDispatch: draft => ownsSubmission(ownerEpoch, initialIdentity, draft)
            && isCurrentPrivateStorageEpoch(getPrivateStorageEpoch()),
        },
      };
    } else payload = { ...payload, submission: captureChatSubmission() };
  }
  return { id: `handoff-${++handoffEntrySeq}`, queuedAt: Date.now(), ownerEpoch, initialIdentity, payload };
}

// A refresh may replace the binding for the same owner. Leaving and returning cancels auto-send.
export function ownsHandoff({ ownerEpoch, initialIdentity, payload }: Pick<PendingSuperAgentHandoffEntry, 'ownerEpoch' | 'initialIdentity' | 'payload'>) {
  // An unsuccessful click read cannot borrow an identity published while it was pending.
  if (payload.submission?.unconfirmed && initialIdentity !== getPrivateSwrIdentity()) return false;
  return payload.submission ? ownsSubmission(ownerEpoch, initialIdentity, payload.submission)
    : ownerEpoch === getPrivateAccountLeaveEpoch();
}

function ownsSubmission(ownerEpoch: number, initialIdentity: string | null, submission: NonNullable<SuperAgentHandoffPayload['submission']>) {
  const page = captureChatSubmission(true);
  if (ownerEpoch !== getPrivateAccountLeaveEpoch() || isKnownCloudGuest() || submission.session !== page?.session) return false;
  // A binding alone may be from an earlier action. The page publishes its scope through SWR.
  const identity = getPrivateSwrIdentity();
  // A persisted identity can rule out a different account, but cannot authorize a write.
  if (initialIdentity && initialIdentity !== identity) return false;
  // Only a page confirmation can carry the unsent editor draft through first hydration.
  // A storage event from another tab publishes its scope before this page has an owner.
  if (submission.unconfirmed && !initialIdentity && identity) {
    const confirmed = page?.binding.owner;
    return !!confirmed && identity === `${confirmed.user}:${confirmed.workspace ?? ''}`;
  }
  const owner = submission.binding.owner;
  return !owner || !identity || identity === `${owner.user}:${owner.workspace ?? ''}`;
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
  return { prompt, newChat: true, autoSend: true, requestId, submission: captureHandoffSubmission() };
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
  if (!isCurrentPrivateStorageEpoch(getPrivateStorageEpoch())) return;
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
  const next = getPendingHandoffSnapshot();
  if (!next) return null;
  pendingEntry = null;
  notifySnapshotListeners();
  // Bound submissions still go to the workspace, which holds rejected drafts for manual retry.
  return next.payload.submission || ownsHandoff(next) ? next : null;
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
  const unsubscribe = subscribePrivateSwrIdentity(listener);
  snapshotListeners.add(listener);
  return () => {
    unsubscribe();
    snapshotListeners.delete(listener);
  };
}

function getPendingHandoffSnapshot(): PendingSuperAgentHandoffEntry | null {
  return isCurrentPrivateStorageEpoch(getPrivateStorageEpoch()) ? pendingEntry : null;
}

export function usePendingSuperAgentHandoff(): PendingSuperAgentHandoffEntry | null {
  const entry = useSyncExternalStore(subscribeHandoffSnapshot, getPendingHandoffSnapshot, () => null);
  return entry && ownsHandoff(entry) ? entry : null;
}
