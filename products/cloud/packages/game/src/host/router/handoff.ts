import { gameAccount } from "../account/index.ts";
import { getPrivateAccountLeaveEpoch, getPrivateSwrIdentity } from "../storage/swrCache.ts";
import { useSyncExternalStore } from "react";
import type { SuperAgentHandoffPayload } from "../../../../../shared/capability-hub";
import { getGameHost, isCurrentGameHost } from "../binding.ts";
import type { BoundGameHost } from "../types.ts";

export type PendingSuperAgentHandoffEntry = {
  id: string;
  queuedAt: number;
  ownerEpoch: number;
  initialIdentity: string | null;
  payload: SuperAgentHandoffPayload;
};

type Slot = {
  pending: PendingSuperAgentHandoffEntry | null;
  seq: number;
  listeners: Set<() => void>;
  snapshotListeners: Set<() => void>;
};
const slots = new WeakMap<BoundGameHost, Slot>();

function notifySnapshot(state: Slot) {
  for (const listener of Array.from(state.snapshotListeners)) listener();
}

function createEntry(state: Slot, payload: SuperAgentHandoffPayload): PendingSuperAgentHandoffEntry {
  const host = getGameHost();
  const account = gameAccount();
  const ownerEpoch = getPrivateAccountLeaveEpoch();
  const initialIdentity = account.owner?.() ? getPrivateSwrIdentity() : null;
  const submission = payload.submission ?? (payload.autoSend ? account.captureChatSubmission() : undefined);
  if (submission && !submission.canDispatch) {
    payload = {
      ...payload,
      submission: {
        ...submission,
        canDispatch: draft => isCurrentGameHost(host) && !!draft.binding.owner && account.ownsChatSubmission(draft),
      },
    };
  }
  return { id: `handoff-${++state.seq}`, queuedAt: Date.now(), ownerEpoch, initialIdentity, payload };
}

export function ownsHandoff(
  { ownerEpoch, initialIdentity, payload }: Pick<PendingSuperAgentHandoffEntry, "ownerEpoch" | "initialIdentity" | "payload">,
) {
  if (ownerEpoch !== getPrivateAccountLeaveEpoch()) return false;
  const { submission } = payload;
  // The first sign-in binds the click in place. Only a bound click can dispatch a request.
  if (submission?.session) {
    const current = submission.binding.owner ? submission.canDispatch?.(submission) : gameAccount().ownsChatSubmission(submission);
    if (!current) return false;
  }
  return !initialIdentity || initialIdentity === getPrivateSwrIdentity();
}

function isEntry(
  value: SuperAgentHandoffPayload | PendingSuperAgentHandoffEntry,
): value is PendingSuperAgentHandoffEntry {
  return "payload" in value && typeof value.id === "string" && typeof value.queuedAt === "number";
}

function slot() {
  const host = getGameHost();
  const existing = slots.get(host);
  if (existing) return existing;
  const state: Slot = { pending: null, seq: 0, listeners: new Set(), snapshotListeners: new Set() };
  const unsubscribe = host.account.subscribe(() => {
    if (!state.pending || (state.pending.payload.submission?.session && ownsHandoff(state.pending))) return;
    state.pending = null;
    notifySnapshot(state);
  });
  host.signal.addEventListener("abort", () => {
    unsubscribe();
    state.listeners.clear();
    state.snapshotListeners.clear();
    state.pending = null;
    slots.delete(host);
  }, { once: true });
  slots.set(host, state);
  return state;
}

export function isOptimisticAutoSendHandoff(
  payload: SuperAgentHandoffPayload | null | undefined,
): payload is SuperAgentHandoffPayload {
  return Boolean(payload && payload.autoSend && !payload.existingChatId && !payload.gameBriefRequestId);
}

export function queueSuperAgentHandoff(
  payload: SuperAgentHandoffPayload,
  options?: { announce?: boolean },
) {
  const state = slot();
  const entry = createEntry(state, payload);
  if (!ownsHandoff(entry)) return;
  state.pending = entry;
  notifySnapshot(state);
  if (options?.announce === false) return;
  const listeners = Array.from(state.listeners);
  for (const listener of listeners) listener();
}

export function holdSuperAgentHandoff(
  payloadOrEntry: SuperAgentHandoffPayload | PendingSuperAgentHandoffEntry,
) {
  const state = slot();
  if (state.pending) return;
  const entry = isEntry(payloadOrEntry) ? payloadOrEntry : createEntry(state, payloadOrEntry);
  if (!ownsHandoff(entry)) return;
  state.pending = entry;
  notifySnapshot(state);
}

export function consumeSuperAgentHandoffEntry(): PendingSuperAgentHandoffEntry | null {
  const state = slot();
  const entry = getPendingHandoffSnapshot();
  state.pending = null;
  if (entry) notifySnapshot(state);
  return entry;
}

export function consumeSuperAgentHandoff() {
  return consumeSuperAgentHandoffEntry()?.payload ?? null;
}

export function subscribeSuperAgentHandoff(listener: () => void) {
  const { listeners } = slot();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function subscribeHandoffSnapshot(listener: () => void) {
  const { snapshotListeners } = slot();
  snapshotListeners.add(listener);
  return () => { snapshotListeners.delete(listener); };
}

function getPendingHandoffSnapshot(): PendingSuperAgentHandoffEntry | null {
  const { pending } = slot();
  return pending && ownsHandoff(pending) ? pending : null;
}

export function usePendingSuperAgentHandoff(): PendingSuperAgentHandoffEntry | null {
  return useSyncExternalStore(subscribeHandoffSnapshot, getPendingHandoffSnapshot, () => null);
}
