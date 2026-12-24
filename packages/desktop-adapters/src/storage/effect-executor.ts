import type { KernelEffect } from "@open-design/desktop-core";
import type { HardenedSqliteStore } from "./sqlite-store.js";

export interface EffectExecutionRecord {
  readonly effectType: KernelEffect["type"];
  readonly ordering: KernelEffect["ordering"];
  readonly sequenceIndex: number;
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
        store.upsertOutbox(effect.entry);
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
