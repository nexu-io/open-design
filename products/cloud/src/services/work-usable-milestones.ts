import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { trackingWorks, workUsableMilestones } from '../db/schema/tracking-v2.ts';
import type {
  V2CreateMode,
  V2Studio,
  V2UsableVerification,
  V2WorkSubCategory,
  V2WorkType,
} from '../../tracking/v2/enums.ts';

export interface RecordCreatedWorkInput {
  workId: string;
  workType: V2WorkType;
  workSubCategory?: V2WorkSubCategory | null;
  studio: V2Studio;
  authorAccountId?: string | null;
  workspaceId?: string | null;
  createMode: V2CreateMode;
  templateId?: string | null;
  sourceWorkId?: string | null;
  createdAt?: Date;
}

export interface RecordWorkUsableInput {
  workId: string;
  workType: V2WorkType;
  workSubCategory?: V2WorkSubCategory | null;
  /** Deterministic per-version dedup key (e.g. exportId, revision hash, delivery id). */
  dedupKey: string;
  verification: V2UsableVerification;
  hasManualEdit?: boolean;
  chatId?: string | null;
  turnId?: string | null;
  workCreatedAt?: Date | null;
  now?: Date;
}

export interface RecordWorkUsableResult {
  inserted: boolean;
  usableSeq: number;
  sinceCreatedMs: number;
}

interface MemoryWorkState {
  createdAt: Date;
  usableSeq: number;
  dedupKeys: Map<string, number>;
  hasManualEdit: boolean;
  workSubCategory: V2WorkSubCategory | null;
}

/**
 * Durable, concurrency-safe milestone sequencer for `work_usable_reached`.
 *
 * Uses a PostgreSQL transaction + `pg_advisory_xact_lock` when backed by DB,
 * and falls back to an in-process map when DB is unavailable (e.g. isolated tests).
 * Guarantees:
 * - Atomic sequential `usable_seq` per `work_id` (1 = first usable)
 * - Idempotent `(work_id, dedup_key)` so retries / concurrent triggers never double-count
 * - Maintains `tracking_works` dimension (`first_usable_at`, `usable_count`, `has_manual_edit`)
 */
export class WorkUsableMilestoneService {
  private readonly db: Database | null;
  private readonly memory = new Map<string, MemoryWorkState>();

  constructor(db?: Database | null) {
    this.db = db ?? null;
  }

  async recordWorkCreated(input: RecordCreatedWorkInput): Promise<void> {
    const createdAt = input.createdAt ?? new Date();
    if (!this.db) {
      const existing = this.memory.get(input.workId);
      if (!existing) {
        this.memory.set(input.workId, {
          createdAt,
          usableSeq: 0,
          dedupKeys: new Map(),
          hasManualEdit: false,
          workSubCategory: input.workSubCategory ?? null,
        });
      } else if (!existing.workSubCategory && input.workSubCategory) {
        existing.workSubCategory = input.workSubCategory;
      }
      return;
    }

    await this.db
      .insert(trackingWorks)
      .values(asInsert(trackingWorks, {
        workId: input.workId,
        workType: input.workType,
        workSubCategory: input.workSubCategory ?? null,
        studio: input.studio,
        authorAccountId: input.authorAccountId ?? null,
        workspaceId: input.workspaceId ?? null,
        createMode: input.createMode,
        templateId: input.templateId ?? null,
        sourceWorkId: input.sourceWorkId ?? null,
        createdAt,
        updatedAt: createdAt,
      }))
      .onConflictDoNothing({ target: trackingWorks.workId });
  }

  getMemoryWorkSubCategory(workId: string): V2WorkSubCategory | null {
    return this.memory.get(workId)?.workSubCategory ?? null;
  }

  async markManualEdit(workId: string): Promise<void> {
    if (!this.db) {
      const state = this.memory.get(workId);
      if (state) state.hasManualEdit = true;
      return;
    }
    await this.db
      .update(trackingWorks)
      .set(asUpdate(trackingWorks, { hasManualEdit: true, updatedAt: new Date() }))
      .where(eq(trackingWorks.workId, workId));
  }

  async isWorkUsable(workId: string): Promise<boolean> {
    if (!workId) return false;
    if (!this.db) {
      return (this.memory.get(workId)?.usableSeq ?? 0) > 0;
    }
    const [row] = await this.db
      .select({ usableCount: trackingWorks.usableCount })
      .from(trackingWorks)
      .where(eq(trackingWorks.workId, workId))
      .limit(1);
    if (row && row.usableCount > 0) return true;
    const [milestone] = await this.db
      .select({ id: workUsableMilestones.id })
      .from(workUsableMilestones)
      .where(eq(workUsableMilestones.workId, workId))
      .limit(1);
    return Boolean(milestone);
  }

  async recordUsableReached(input: RecordWorkUsableInput): Promise<RecordWorkUsableResult> {
    const now = input.now ?? new Date();
    if (!this.db) {
      return this.recordMemory(input, now);
    }

    return await this.db.transaction(async (tx) => {
      // Serialize concurrent milestone writes for the same work_id across pods.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`work_usable:${input.workId}`}))`);

      const [existing] = await tx
        .select({
          usableSeq: workUsableMilestones.usableSeq,
          sinceCreatedMs: workUsableMilestones.sinceCreatedMs,
        })
        .from(workUsableMilestones)
        .where(
          and(
            eq(workUsableMilestones.workId, input.workId),
            eq(workUsableMilestones.dedupKey, input.dedupKey),
          ),
        )
        .limit(1);

      if (existing) {
        return {
          inserted: false,
          usableSeq: existing.usableSeq,
          sinceCreatedMs: existing.sinceCreatedMs,
        };
      }

      const [seqRow] = await tx
        .select({
          maxSeq: sql<number>`COALESCE(MAX(${workUsableMilestones.usableSeq}), 0)::int`,
        })
        .from(workUsableMilestones)
        .where(eq(workUsableMilestones.workId, input.workId));

      const usableSeq = (seqRow?.maxSeq ?? 0) + 1;

      let createdAt = input.workCreatedAt ?? null;
      if (!createdAt) {
        const [workRow] = await tx
          .select({ createdAt: trackingWorks.createdAt })
          .from(trackingWorks)
          .where(eq(trackingWorks.workId, input.workId))
          .limit(1);
        createdAt = workRow?.createdAt ?? null;
      }

      const sinceCreatedMs = createdAt
        ? Math.max(0, Math.round(now.getTime() - createdAt.getTime()))
        : 0;

      await tx.insert(workUsableMilestones).values(asInsert(workUsableMilestones, {
        workId: input.workId,
        workType: input.workType,
        usableSeq,
        dedupKey: input.dedupKey,
        verification: input.verification,
        hasManualEdit: input.hasManualEdit ?? null,
        chatId: input.chatId ?? null,
        turnId: input.turnId ?? null,
        sinceCreatedMs,
        createdAt: now,
      }));

      await tx
        .insert(trackingWorks)
        .values(asInsert(trackingWorks, {
          workId: input.workId,
          workType: input.workType,
          workSubCategory: input.workSubCategory ?? null,
          studio:
            input.workType === 'game'
              ? 'game'
              : input.workType === 'motion'
                ? 'motion'
                : input.workType === 'prototype' ||
                    input.workType === 'ppt' ||
                    input.workType === 'website' ||
                    input.workType === 'design'
                  ? 'design'
                  : 'none',
          createMode: 'blank',
          firstUsableAt: now,
          usableCount: usableSeq,
          hasManualEdit: Boolean(input.hasManualEdit),
          createdAt: createdAt ?? now,
          updatedAt: now,
        }))
        .onConflictDoUpdate({
          target: trackingWorks.workId,
          set: asUpdate(trackingWorks, {
            ...(input.workSubCategory
              ? { workSubCategory: sql`COALESCE(${trackingWorks.workSubCategory}, ${input.workSubCategory})` }
              : {}),
            firstUsableAt: sql`COALESCE(${trackingWorks.firstUsableAt}, ${now})`,
            usableCount: sql`GREATEST(${trackingWorks.usableCount}, ${usableSeq})`,
            hasManualEdit:
              input.hasManualEdit === true
                ? true
                : sql`${trackingWorks.hasManualEdit}`,
            updatedAt: now,
          }),
        });

      return { inserted: true, usableSeq, sinceCreatedMs };
    });
  }

  private recordMemory(input: RecordWorkUsableInput, now: Date): RecordWorkUsableResult {
    let state = this.memory.get(input.workId);
    if (!state) {
      state = {
        createdAt: input.workCreatedAt ?? now,
        usableSeq: 0,
        dedupKeys: new Map(),
        hasManualEdit: Boolean(input.hasManualEdit),
        workSubCategory: input.workSubCategory ?? null,
      };
      this.memory.set(input.workId, state);
    } else if (!state.workSubCategory && input.workSubCategory) {
      state.workSubCategory = input.workSubCategory;
    }
    const existingSeq = state.dedupKeys.get(input.dedupKey);
    const sinceCreatedMs = Math.max(
      0,
      Math.round(now.getTime() - (input.workCreatedAt ?? state.createdAt).getTime()),
    );
    if (existingSeq !== undefined) {
      return { inserted: false, usableSeq: existingSeq, sinceCreatedMs };
    }
    state.usableSeq += 1;
    state.dedupKeys.set(input.dedupKey, state.usableSeq);
    if (input.hasManualEdit) state.hasManualEdit = true;
    return { inserted: true, usableSeq: state.usableSeq, sinceCreatedMs };
  }
}
