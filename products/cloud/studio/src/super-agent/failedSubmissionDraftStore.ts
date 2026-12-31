import { getPrivateAccountLeaveEpoch } from '../motion/swrCache';
import { onStudioDraftsRetired } from '../motion/studioDraftSession';
import { hasUnsentDraft, type ComposerDraft } from './composerDraftTypes';
import { superAgentCacheOwner } from './superAgentClient';

export type ParkedSubmissionDraft = ComposerDraft & {
  scopeKey?: string;
  sampleKey: string | null;
  request: { text: string; requestId: string } | null;
  firstSend: { id: string; key: string } | null;
  editingQueuedId?: string | null;
  plainHomeResetSeq?: number;
};

type OwnerRecoveryHandler = (key: string, draft: ParkedSubmissionDraft) => boolean;

const failedDraftsByOwner = new Map<string, Map<string, ParkedSubmissionDraft>>();
const plainHomeResetSeqByOwner = new Map<string, number>();
const ownerHandlers = new Map<string, Set<OwnerRecoveryHandler>>();

onStudioDraftsRetired(() => {
  failedDraftsByOwner.clear();
  plainHomeResetSeqByOwner.clear();
});

export function currentActiveDraftOwner(): string {
  return superAgentCacheOwner() === 'local' ? 'local' : `cloud:${getPrivateAccountLeaveEpoch()}`;
}

export function isDraftOwnerCurrent(owner: string | undefined): boolean {
  return owner === undefined || owner === currentActiveDraftOwner();
}

function ownerStorageKey(owner: string | undefined): string {
  return owner ?? '__default__';
}

export function getPlainHomeResetSeq(owner: string | undefined): number {
  return plainHomeResetSeqByOwner.get(ownerStorageKey(owner)) ?? 0;
}

export function bumpPlainHomeResetSeq(owner: string | undefined): number {
  const key = ownerStorageKey(owner);
  const next = (plainHomeResetSeqByOwner.get(key) ?? 0) + 1;
  plainHomeResetSeqByOwner.set(key, next);
  return next;
}

export function subscribeFailedSubmissionOwner(
  owner: string | undefined,
  handler: OwnerRecoveryHandler,
): () => void {
  const ownerKey = ownerStorageKey(owner);
  let handlers = ownerHandlers.get(ownerKey);
  if (!handlers) {
    handlers = new Set();
    ownerHandlers.set(ownerKey, handlers);
  }
  handlers.add(handler);
  return () => {
    const current = ownerHandlers.get(ownerKey);
    if (!current) return;
    current.delete(handler);
    if (current.size === 0) ownerHandlers.delete(ownerKey);
  };
}

/**
 * Persist a failed submission draft outside React component state so it survives
 * KeepAlive eviction or workspace unmount before or after failure recovery.
 */
export function saveFailedSubmissionDraft(
  owner: string | undefined,
  key: string,
  draft: ParkedSubmissionDraft,
  options?: { deliverToActive?: boolean },
): void {
  if (!isDraftOwnerCurrent(owner)) return;
  const ownerKey = ownerStorageKey(owner);
  if (key === 'create' && draft.plainHomeResetSeq !== undefined && draft.plainHomeResetSeq !== getPlainHomeResetSeq(owner)) {
    return;
  }
  if (options?.deliverToActive) {
    const handlers = ownerHandlers.get(ownerKey);
    if (handlers) {
      for (const handler of handlers) {
        if (handler(key, draft)) return;
      }
    }
  }
  let ownerDrafts = failedDraftsByOwner.get(ownerKey);
  if (!ownerDrafts) {
    ownerDrafts = new Map();
    failedDraftsByOwner.set(ownerKey, ownerDrafts);
  }
  const existing = ownerDrafts.get(key);
  if (existing && hasUnsentDraft(existing)) return;
  ownerDrafts.set(key, draft);
}

export function consumeFailedSubmissionDraft(owner: string | undefined, key: string): ParkedSubmissionDraft | undefined {
  const ownerKey = ownerStorageKey(owner);
  const ownerDrafts = failedDraftsByOwner.get(ownerKey);
  if (!ownerDrafts) return undefined;
  const entry = ownerDrafts.get(key);
  if (!entry) return undefined;
  ownerDrafts.delete(key);
  if (ownerDrafts.size === 0) failedDraftsByOwner.delete(ownerKey);
  return entry;
}

export function peekFailedSubmissionDrafts(owner: string | undefined): ReadonlyMap<string, ParkedSubmissionDraft> | undefined {
  return failedDraftsByOwner.get(ownerStorageKey(owner));
}

export function deleteFailedSubmissionDraft(owner: string | undefined, key: string): void {
  const ownerKey = ownerStorageKey(owner);
  const ownerDrafts = failedDraftsByOwner.get(ownerKey);
  if (!ownerDrafts) return;
  ownerDrafts.delete(key);
  if (ownerDrafts.size === 0) failedDraftsByOwner.delete(ownerKey);
}

export function clearFailedSubmissionDraftsForOwner(owner: string | undefined): void {
  const ownerKey = ownerStorageKey(owner);
  failedDraftsByOwner.delete(ownerKey);
  plainHomeResetSeqByOwner.delete(ownerKey);
}
