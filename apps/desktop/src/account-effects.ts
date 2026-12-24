import { executeStorageEffects } from "@open-design/desktop-adapters";
import type { KernelEffect, KernelState, OutboxEntry } from "@open-design/desktop-core";
import type { DesktopShellRuntime } from "./main.js";

export type AccountEffect = Extract<KernelEffect, { type: "HYDRATE_ACCOUNT" | "PERSIST_OUTBOX" }>;

export async function runAccountEffect(
  runtime: DesktopShellRuntime,
  effect: AccountEffect,
  publish: (state: Readonly<KernelState>) => void,
): Promise<readonly KernelEffect[]> {
  if (effect.type === "HYDRATE_ACCOUNT") {
    // Capture both values from the request, never from the session at completion.
    const { accountId, hydrationId } = effect;
    const outbox = await runtime.shellStore.loadOutbox(accountId);
    return runtime.dispatch({
      type: "SESSION_HYDRATED", accountId, hydrationId, outbox, monotonicNowMs: Math.round(performance.now()),
    });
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
