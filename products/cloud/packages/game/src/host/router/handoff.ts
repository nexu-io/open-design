import { useSyncExternalStore } from "react";
import type { SuperAgentHandoffPayload } from "../../../../../shared/capability-hub";
import { getGameHost } from "../binding.ts";
import type { BoundGameHost } from "../types.ts";

export type PendingSuperAgentHandoffEntry = {
  id: string;
  queuedAt: number;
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
  return { id: `handoff-${++state.seq}`, queuedAt: Date.now(), payload };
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
    if (!state.pending) return;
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
  state.pending = createEntry(state, payload);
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
  state.pending = isEntry(payloadOrEntry) ? payloadOrEntry : createEntry(state, payloadOrEntry);
  notifySnapshot(state);
}

export function consumeSuperAgentHandoffEntry(): PendingSuperAgentHandoffEntry | null {
  const state = slot();
  const entry = state.pending;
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
  return slot().pending;
}

export function usePendingSuperAgentHandoff(): PendingSuperAgentHandoffEntry | null {
  return useSyncExternalStore(subscribeHandoffSnapshot, getPendingHandoffSnapshot, () => null);
}
