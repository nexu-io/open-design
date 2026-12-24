import { executeStorageEffects, fireAndLog } from "@open-design/desktop-adapters";
import type { KernelEffect, KernelInput, KernelState, OutboxEntry } from "@open-design/desktop-core";
import type { DesktopShellRuntime } from "./main.js";

export type AccountEffect = Extract<KernelEffect, { type: "HYDRATE_ACCOUNT" | "PERSIST_OUTBOX" }>;

// Read an existing request's status. This port cannot submit an artifact or rebind it.
export type LookupBinding = (
  request: Pick<OutboxEntry, "accountId" | "outboxId" | "bindRequestId" | "expectedRevision">,
) => Promise<number>;

async function recoverConflict(
  runtime: DesktopShellRuntime, entry: OutboxEntry, hydrationId: number, lookup: LookupBinding,
): Promise<void> {
  const { accountId, outboxId, bindRequestId, expectedRevision } = entry;
  function current(): boolean {
    const { session, quit, boot, outbox } = runtime.getState();
    return session.phase === "Active" && session.activeAccountId === accountId &&
      session.hydrationId === hydrationId && outbox.entries[outboxId] === entry &&
      quit.phase === "Idle" && !boot.safeModeActive;
  }
  if (!current()) return;
  // A failed lookup is inconclusive. Leave the durable request for the next load.
  const status = await lookup({ accountId, outboxId, bindRequestId, expectedRevision }).catch(() => undefined);
  if (status !== 409 || !current()) return;
  const effects = runtime.dispatch({
    type: "OUTBOX_EVENT", outboxId, event: { kind: "BIND_409_CONFLICT", accountId, bindRequestId },
    monotonicNowMs: Math.round(performance.now()),
  });
  for (const effect of effects) {
    if (effect.type === "PERSIST_OUTBOX") await runtime.runAccountEffect(effect);
  }
}

type Hydration = Extract<KernelInput, { type: "SESSION_HYDRATED" }>;

async function recoverBindings(runtime: DesktopShellRuntime, load: Hydration, lookup: LookupBinding): Promise<void> {
  const { session, quit } = runtime.getState();
  if (quit.phase !== "Idle" || session.phase !== "Active" || session.activeAccountId !== load.accountId ||
      session.hydrationId !== load.hydrationId) return;
  for (const row of load.outbox) {
    if (row.phase === "BINDING") await recoverConflict(runtime, row, load.hydrationId, lookup);
  }
}

// dispatchKernel consumes the deferred completion synchronously on cancellation.
// Start the same read-only recovery only after the replayed state is published.
export function resumeBindingRecovery(
  runtime: DesktopShellRuntime, pending: KernelState["deferredCompletion"], lookup?: LookupBinding,
): void {
  if (lookup && pending?.input.type === "SESSION_HYDRATED" && runtime.getState().deferredCompletion === null) {
    fireAndLog(recoverBindings(runtime, pending.input, lookup), "binding-recovery");
  }
}

export async function runAccountEffect(
  runtime: DesktopShellRuntime,
  effect: AccountEffect,
  publish: (state: Readonly<KernelState>) => void,
  lookupBinding?: LookupBinding,
): Promise<readonly KernelEffect[]> {
  if (effect.type === "HYDRATE_ACCOUNT") {
    // Capture both values from the request, never from the session at completion.
    const { accountId, hydrationId } = effect;
    const outbox = await runtime.shellStore.loadOutbox(accountId);
    const load: Hydration = {
      type: "SESSION_HYDRATED", accountId, hydrationId, outbox, monotonicNowMs: Math.round(performance.now()),
    };
    const effects = runtime.dispatch(load);
    if (lookupBinding) await recoverBindings(runtime, load, lookupBinding);
    return effects;
  }

  const { entry, outboxId } = effect;
  function reconcile(row: OutboxEntry): void {
    const state = runtime.getState();
    // A newer transition or account switch may have superseded this write.
    if (state.quit.phase === "Terminated" || state.session.activeAccountId !== entry.accountId ||
        state.outbox.entries[outboxId] !== entry || row.accountId !== entry.accountId || row.outboxId !== outboxId) return;
    publish({ ...state, outbox: { entries: { ...state.outbox.entries, [outboxId]: row } } });
  }

  try {
    const [record] = await executeStorageEffects([effect], runtime.shellStore);
    if (record?.reloadedOutbox) reconcile(record.reloadedOutbox);
  } catch (error) {
    // A rejected START carries the durable row but must still stop the executor.
    const row = (error as { reloadedOutbox?: OutboxEntry } | null)?.reloadedOutbox;
    if (row) reconcile(row);
    throw error;
  }
  return [];
}
