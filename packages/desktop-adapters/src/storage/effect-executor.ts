import type { KernelEffect, OutboxEntry } from "@open-design/desktop-core";
import { StaleOutboxWriteError, type HardenedSqliteStore } from "./sqlite-store.js";

export interface EffectExecutionRecord {
  readonly effectType: KernelEffect["type"];
  readonly ordering: KernelEffect["ordering"];
  readonly sequenceIndex: number;
  readonly reloadedOutbox?: OutboxEntry;
}

/**
 * Band 1 (storage): Real L2 Effect executor bridging pure desktop-core KernelEffect[]
 * to live node:sqlite storage while strictly honoring ordering: 'serial' vs 'concurrent'.
 */
export async function executeStorageEffects(
  effects: readonly KernelEffect[],
  store: HardenedSqliteStore,
): Promise<readonly EffectExecutionRecord[]> {
  const executed: EffectExecutionRecord[] = [];
  let sequenceIndex = 0;

  for (const effect of effects) {
    if (effect.ordering === "serial") {
      if (effect.type === "PERSIST_OUTBOX") {
        try {
          store.upsertOutbox(effect.entry, effect.expectedRowVersion);
        } catch (error) {
          if (!(error instanceof StaleOutboxWriteError)) throw error;
          // The transaction rolled back. Return the durable row to the dispatcher
          // so it can reconcile the projection without retrying the stale write.
          const reloadedOutbox = store.getOutbox(effect.outboxId);
          if (!reloadedOutbox || reloadedOutbox.accountId !== effect.entry.accountId) throw error;
          // A rejected START must still stop the caller from launching an executor.
          if (effect.entry.phase === "EXECUTING") throw Object.assign(error, { reloadedOutbox });
          executed.push({ effectType: effect.type, ordering: effect.ordering, sequenceIndex, reloadedOutbox });
          sequenceIndex += 1;
          continue;
        }
      } else if (effect.type === "FLUSH_SQLITE") {
        const checkpoint = store.checkpointWal(effect.budgetMs);
        if (checkpoint.busy !== 0) {
          throw new Error(
            `SQLite WAL checkpoint busy (${String(checkpoint.busy)}): ${String(checkpoint.checkpointed)}/${String(checkpoint.log)} frames checkpointed`,
          );
        }
      }
      executed.push({
        effectType: effect.type,
        ordering: effect.ordering,
        sequenceIndex,
      });
      sequenceIndex += 1;
    } else {
      executed.push({
        effectType: effect.type,
        ordering: effect.ordering,
        sequenceIndex,
      });
      sequenceIndex += 1;
    }
  }

  return executed;
}
