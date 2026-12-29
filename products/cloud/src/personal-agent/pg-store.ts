/**
 * PostgreSQL-backed Personal Agent store using Drizzle ORM.
 *
 * Every query is strictly scoped to `(workspaceId, ownerId)` for multi-tenant
 * isolation. Message archive queries, pagination, search, soft deletion, and
 * 90-day TTL purge live in `pg-store-messages.ts`.
 */
import { randomUUID } from 'node:crypto';
import {
  and,
  asc,
  desc,
  eq,
  or,
  sql,
} from 'drizzle-orm';
import type { ChannelPlatform } from '../../shared/channels.ts';
import {
  DEFAULT_PERSONAL_AGENT_PERSONA,
  resolvePersonalAgentIdentity,
  type PersonalAgentActivityItem,
  type PersonalAgentActivityKind,
  type PersonalAgentActivityStatus,
  type PersonalAgentAuditAction,
  type PersonalAgentBriefFeedback,
  type PersonalAgentCompactionSummary,
  type PersonalAgentMemoryItem,
  type PersonalAgentMemoryScope,
  type PersonalAgentProfile,
  type PersonalAgentScheduleCadence,
  type PersonalAgentScheduleKind,
  type PersonalAgentSchedulePatchInput,
  type PersonalAgentScheduleStatus,
  type PersonalAgentScheduledTask,
} from '../../shared/personal-agent.ts';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import {
  personalAgentActivities,
  personalAgentAuditLogs,
  personalAgentCompactions,
  personalAgentMemories,
  personalAgentProfiles,
  personalAgentSchedules,
} from '../db/schema/personal-agent.ts';
import {
  createPgAdvisoryLockRunner,
  type PgAdvisoryLockOptions,
} from './pg-advisory-lock.ts';
import { createPgPersonalAgentMessageOps } from './pg-store-messages.ts';
import {
  applyBriefFeedbackToPrefs,
  assertScheduleCapacity,
  buildNormalizedProfilePatch,
  createDefaultPersonalAgentProfile,
  validateAndCheckMemoryBudget,
} from './store-helpers.ts';
import {
  MAX_PERSONAL_AGENT_ACTIVITIES,
  MAX_PERSONAL_AGENT_AUDIT_LOGS,
  MAX_PERSONAL_AGENT_COMPACTIONS,
  MAX_PERSONAL_AGENT_SCHEDULES,
  type PersonalAgentBriefPreferences,
  type PersonalAgentExtendedAuditAction,
  type PersonalAgentOwner,
  type PersonalAgentProfileInternalPatch,
  type PersonalAgentRuntimeAuditEvent,
  type PersonalAgentStorePort,
} from './types.ts';

function iso(date: Date | string | null | undefined): string | null {
  if (!date) return null;
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

function toProfile(row: typeof personalAgentProfiles.$inferSelect): PersonalAgentProfile {
  return {
    ...resolvePersonalAgentIdentity({ name: row.name, nameCustomized: row.nameCustomized, persona: row.persona }),
    nameCustomized: row.nameCustomized,
    activeWorkerChatId: row.activeWorkerChatId ?? null,
    compactedDigest: row.compactedDigest ?? null,
    compactedThroughMessageId: row.compactedThroughMessageId ?? null,
    compactedMessageCount: row.compactedMessageCount ?? 0,
    compactionCount: row.compactionCount ?? 0,
    lastCompactedAt: iso(row.lastCompactedAt),
    paused: Boolean(row.paused),
    proactivePushEnabled: row.proactivePushEnabled !== false,
    updatedAt: iso(row.updatedAt) ?? new Date().toISOString(),
  };
}

function toCompaction(row: typeof personalAgentCompactions.$inferSelect): PersonalAgentCompactionSummary {
  return {
    id: row.id,
    summary: row.summary,
    coveredCount: row.coveredCount,
    fromMessageId: row.fromMessageId,
    toMessageId: row.toMessageId,
    fromCreatedAt: iso(row.fromCreatedAt) ?? new Date().toISOString(),
    toCreatedAt: iso(row.toCreatedAt) ?? new Date().toISOString(),
    mode: row.mode,
    trigger: row.trigger,
    ...(row.focus ? { focus: row.focus } : {}),
    createdAt: iso(row.createdAt) ?? new Date().toISOString(),
  };
}

function toMemory(row: typeof personalAgentMemories.$inferSelect): PersonalAgentMemoryItem {
  return {
    id: row.id,
    scope: row.scope,
    key: row.key,
    content: row.content,
    origin: row.origin,
    ...(row.sourceLabel ? { sourceLabel: row.sourceLabel } : {}),
    updatedAt: iso(row.updatedAt) ?? new Date().toISOString(),
  };
}

function toActivity(row: typeof personalAgentActivities.$inferSelect): PersonalAgentActivityItem {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    summary: row.summary,
    status: row.status,
    ...(row.chatId ? { chatId: row.chatId } : {}),
    ...(row.platform ? { platform: row.platform } : {}),
    createdAt: iso(row.createdAt) ?? new Date().toISOString(),
    updatedAt: iso(row.updatedAt) ?? new Date().toISOString(),
  };
}

function toSchedule(row: typeof personalAgentSchedules.$inferSelect): PersonalAgentScheduledTask {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    prompt: row.prompt,
    kind: row.kind,
    cadence: row.cadence,
    scheduleLabel: row.scheduleLabel,
    status: row.status,
    ...(row.presetId ? { presetId: row.presetId } : {}),
    ...(row.targetPlatform ? { targetPlatform: row.targetPlatform } : {}),
    ...(row.lastRunAt ? { lastRunAt: iso(row.lastRunAt) ?? undefined } : {}),
    ...(row.nextRunAt !== undefined ? { nextRunAt: iso(row.nextRunAt) } : {}),
    runCount: row.runCount ?? 0,
    ...(row.lastWorkerChatId ? { lastWorkerChatId: row.lastWorkerChatId } : {}),
    ...(row.lastResultSummary ? { lastResultSummary: row.lastResultSummary } : {}),
    createdAt: iso(row.createdAt) ?? new Date().toISOString(),
    updatedAt: iso(row.updatedAt) ?? new Date().toISOString(),
  };
}

function toAuditEvent(row: typeof personalAgentAuditLogs.$inferSelect): PersonalAgentRuntimeAuditEvent {
  return {
    id: row.id,
    action: row.action as PersonalAgentExtendedAuditAction,
    actorSource: row.actorSource,
    targetId: row.targetId ?? null,
    outcome: row.outcome,
    ...(row.detailJson ? { detail: row.detailJson } : {}),
    createdAt: iso(row.createdAt) ?? new Date().toISOString(),
  };
}

export type { PgAdvisoryLockOptions };

export type CreatePgPersonalAgentStoreOptions = {
  lockOptions?: PgAdvisoryLockOptions;
};

export function createPgPersonalAgentStore(
  db: Database,
  options?: CreatePgPersonalAgentStoreOptions,
): PersonalAgentStorePort {
  const advisoryLocks = createPgAdvisoryLockRunner(db.$client, options?.lockOptions);

  const ownerWhere = (table: { workspaceId: any; ownerId: any }, owner: PersonalAgentOwner) =>
    and(eq(table.workspaceId, owner.workspaceId), eq(table.ownerId, owner.ownerId));

  function withOwnerLock<T>(owner: PersonalAgentOwner, fn: () => Promise<T>): Promise<T> {
    return advisoryLocks.withLock('pa:owner-turn', `${owner.workspaceId}::${owner.ownerId}`, fn);
  }

  async function tryWithCompactionLock(
    owner: PersonalAgentOwner,
    fn: () => Promise<void>,
  ): Promise<boolean> {
    const res = await advisoryLocks.tryWithLock(
      'pa:auto-compact',
      `${owner.workspaceId}::${owner.ownerId}`,
      () => fn(),
      { reservePoolSlot: true },
    );
    return res.acquired;
  }

  async function ensureProfileRow(owner: PersonalAgentOwner): Promise<typeof personalAgentProfiles.$inferSelect> {
    const [existing] = await db
      .select()
      .from(personalAgentProfiles)
      .where(ownerWhere(personalAgentProfiles, owner))
      .limit(1);
    if (existing) return existing;
    const def = createDefaultPersonalAgentProfile();
    const now = new Date();
    const [inserted] = await db
      .insert(personalAgentProfiles)
      .values(asInsert(personalAgentProfiles, {
        workspaceId: owner.workspaceId,
        ownerId: owner.ownerId,
        name: def.name,
        nameCustomized: false,
        persona: def.persona ?? DEFAULT_PERSONAL_AGENT_PERSONA,
        activeWorkerChatId: null,
        compactedDigest: null,
        compactedThroughMessageId: null,
        compactedMessageCount: 0,
        compactionCount: 0,
        lastCompactedAt: null,
        paused: false,
        proactivePushEnabled: true,
        briefPrefsJson: { dismissedIds: [], feedback: {} },
        createdAt: now,
        updatedAt: now,
      }))
      .onConflictDoNothing()
      .returning();
    if (inserted) return inserted;
    const [reloaded] = await db
      .select()
      .from(personalAgentProfiles)
      .where(ownerWhere(personalAgentProfiles, owner))
      .limit(1);
    return reloaded!;
  }

  async function getProfile(owner: PersonalAgentOwner): Promise<PersonalAgentProfile> {
    const [row] = await db
      .select()
      .from(personalAgentProfiles)
      .where(ownerWhere(personalAgentProfiles, owner))
      .limit(1);
    return row ? toProfile(row) : createDefaultPersonalAgentProfile();
  }

  async function updateProfile(
    owner: PersonalAgentOwner,
    patch: PersonalAgentProfileInternalPatch,
  ): Promise<PersonalAgentProfile> {
    const current = toProfile(await ensureProfileRow(owner));
    const normalized = buildNormalizedProfilePatch(current, patch);
    const { lastCompactedAt, ...restNormalized } = normalized;

    const [updated] = await db
      .update(personalAgentProfiles)
      .set(asUpdate(personalAgentProfiles, {
        ...restNormalized,
        ...(lastCompactedAt !== undefined
          ? { lastCompactedAt: lastCompactedAt ? new Date(lastCompactedAt) : null }
          : {}),
        updatedAt: new Date(),
      }))
      .where(ownerWhere(personalAgentProfiles, owner))
      .returning();
    return toProfile(updated!);
  }

  async function listCompactions(owner: PersonalAgentOwner): Promise<PersonalAgentCompactionSummary[]> {
    const rows = await db
      .select()
      .from(personalAgentCompactions)
      .where(ownerWhere(personalAgentCompactions, owner))
      .orderBy(desc(personalAgentCompactions.seq))
      .limit(MAX_PERSONAL_AGENT_COMPACTIONS);
    return rows.reverse().map(toCompaction);
  }

  async function appendCompaction(
    owner: PersonalAgentOwner,
    entry: Omit<PersonalAgentCompactionSummary, 'id' | 'createdAt'> & { id?: string; createdAt?: string },
  ): Promise<PersonalAgentCompactionSummary> {
    const id = entry.id ?? randomUUID();
    const createdAtIso = entry.createdAt ?? new Date().toISOString();
    const [row] = await db
      .insert(personalAgentCompactions)
      .values(asInsert(personalAgentCompactions, {
        workspaceId: owner.workspaceId,
        ownerId: owner.ownerId,
        id,
        summary: entry.summary,
        coveredCount: entry.coveredCount,
        fromMessageId: entry.fromMessageId,
        toMessageId: entry.toMessageId,
        fromCreatedAt: new Date(entry.fromCreatedAt),
        toCreatedAt: new Date(entry.toCreatedAt),
        mode: entry.mode,
        trigger: entry.trigger,
        focus: entry.focus ?? null,
        createdAt: new Date(createdAtIso),
      }))
      .returning();
    return toCompaction(row!);
  }

  async function listMemories(owner: PersonalAgentOwner): Promise<PersonalAgentMemoryItem[]> {
    const rows = await db
      .select()
      .from(personalAgentMemories)
      .where(ownerWhere(personalAgentMemories, owner))
      .orderBy(asc(personalAgentMemories.updatedAt));
    return rows.map(toMemory);
  }

  async function upsertMemory(
    owner: PersonalAgentOwner,
    input: {
      scope: PersonalAgentMemoryScope;
      key: string;
      content: string;
      origin?: 'auto' | 'manual';
      sourceLabel?: string;
    },
  ): Promise<PersonalAgentMemoryItem> {
    const items = await listMemories(owner);
    const { key, keyLower, content, existing } = validateAndCheckMemoryBudget(items, input);

    const id = existing?.id ?? randomUUID();
    const origin = input.origin ?? existing?.origin ?? 'manual';
    const sourceLabel = input.sourceLabel ?? existing?.sourceLabel ?? null;
    const now = new Date();
    const [saved] = await db
      .insert(personalAgentMemories)
      .values(asInsert(personalAgentMemories, {
        workspaceId: owner.workspaceId,
        ownerId: owner.ownerId,
        id,
        scope: input.scope,
        key,
        keyLower,
        content,
        origin,
        sourceLabel,
        updatedAt: now,
      }))
      .onConflictDoUpdate({
        target: [
          personalAgentMemories.workspaceId,
          personalAgentMemories.ownerId,
          personalAgentMemories.scope,
          personalAgentMemories.keyLower,
        ],
        set: asUpdate(personalAgentMemories, {
          key,
          content,
          origin,
          sourceLabel,
          updatedAt: now,
        }),
      })
      .returning();
    return toMemory(saved!);
  }

  async function deleteMemory(owner: PersonalAgentOwner, idOrKey: string): Promise<boolean> {
    const needle = idOrKey.trim().toLowerCase();
    if (!needle) return false;
    const deleted = await db
      .delete(personalAgentMemories)
      .where(and(
        ownerWhere(personalAgentMemories, owner),
        or(
          sql`lower(${personalAgentMemories.id}) = ${needle}`,
          eq(personalAgentMemories.keyLower, needle),
        ),
      ))
      .returning({ id: personalAgentMemories.id });
    return deleted.length > 0;
  }

  async function listActivities(owner: PersonalAgentOwner): Promise<PersonalAgentActivityItem[]> {
    const rows = await db
      .select()
      .from(personalAgentActivities)
      .where(ownerWhere(personalAgentActivities, owner))
      .orderBy(desc(personalAgentActivities.updatedAt))
      .limit(MAX_PERSONAL_AGENT_ACTIVITIES);
    return rows.map(toActivity);
  }

  async function upsertActivity(
    owner: PersonalAgentOwner,
    input: {
      id?: string;
      kind: PersonalAgentActivityKind;
      title: string;
      summary: string;
      status: PersonalAgentActivityStatus;
      chatId?: string;
      platform?: string;
    },
  ): Promise<PersonalAgentActivityItem> {
    const id = input.id ?? randomUUID();
    const now = new Date();
    const title = input.title.trim().slice(0, 80) || 'Activity';
    const summary = input.summary.trim().slice(0, 220);
    const platform = (input.platform as ChannelPlatform | undefined) ?? null;
    const [saved] = await db
      .insert(personalAgentActivities)
      .values(asInsert(personalAgentActivities, {
        workspaceId: owner.workspaceId,
        ownerId: owner.ownerId,
        id,
        kind: input.kind,
        title,
        summary,
        status: input.status,
        chatId: input.chatId ?? null,
        platform,
        createdAt: now,
        updatedAt: now,
      }))
      .onConflictDoUpdate({
        target: [
          personalAgentActivities.workspaceId,
          personalAgentActivities.ownerId,
          personalAgentActivities.id,
        ],
        set: asUpdate(personalAgentActivities, {
          kind: input.kind,
          title,
          summary,
          status: input.status,
          chatId: input.chatId ?? null,
          platform,
          updatedAt: now,
        }),
      })
      .returning();
    return toActivity(saved!);
  }

  async function listSchedules(owner: PersonalAgentOwner): Promise<PersonalAgentScheduledTask[]> {
    const rows = await db
      .select()
      .from(personalAgentSchedules)
      .where(ownerWhere(personalAgentSchedules, owner))
      .orderBy(desc(personalAgentSchedules.updatedAt))
      .limit(MAX_PERSONAL_AGENT_SCHEDULES);
    return rows.map(toSchedule);
  }

  async function createSchedule(
    owner: PersonalAgentOwner,
    input: {
      presetId?: string;
      title: string;
      description: string;
      prompt: string;
      kind: PersonalAgentScheduleKind;
      cadence: PersonalAgentScheduleCadence;
      scheduleLabel: string;
      status?: PersonalAgentScheduleStatus;
      targetPlatform?: string;
      nextRunAt?: string | null;
    },
  ): Promise<PersonalAgentScheduledTask> {
    assertScheduleCapacity((await listSchedules(owner)).length);
    const now = new Date();
    const targetPlatform = (input.targetPlatform as ChannelPlatform | undefined) ?? null;
    const [saved] = await db
      .insert(personalAgentSchedules)
      .values(asInsert(personalAgentSchedules, {
        workspaceId: owner.workspaceId,
        ownerId: owner.ownerId,
        id: randomUUID(),
        presetId: input.presetId ?? null,
        title: input.title.trim().slice(0, 80) || 'Follow-up task',
        description: input.description.trim().slice(0, 240),
        prompt: input.prompt.trim().slice(0, 2000),
        kind: input.kind,
        cadence: input.cadence,
        scheduleLabel: input.scheduleLabel.trim().slice(0, 60) || input.cadence,
        status: input.status ?? 'active',
        targetPlatform,
        nextRunAt: input.nextRunAt ? new Date(input.nextRunAt) : null,
        runCount: 0,
        createdAt: now,
        updatedAt: now,
      }))
      .returning();
    return toSchedule(saved!);
  }

  async function updateSchedule(
    owner: PersonalAgentOwner,
    id: string,
    patch: PersonalAgentSchedulePatchInput & {
      lastRunAt?: string;
      nextRunAt?: string | null;
      runCount?: number;
      lastWorkerChatId?: string;
      lastResultSummary?: string;
    },
  ): Promise<PersonalAgentScheduledTask | null> {
    const [prev] = await db
      .select()
      .from(personalAgentSchedules)
      .where(and(ownerWhere(personalAgentSchedules, owner), eq(personalAgentSchedules.id, id)))
      .limit(1);
    if (!prev) return null;

    const [updated] = await db
      .update(personalAgentSchedules)
      .set(asUpdate(personalAgentSchedules, {
        ...(patch.title !== undefined ? { title: patch.title.trim().slice(0, 80) || prev.title } : {}),
        ...(patch.description !== undefined ? { description: patch.description.trim().slice(0, 240) } : {}),
        ...(patch.prompt !== undefined ? { prompt: patch.prompt.trim().slice(0, 2000) || prev.prompt } : {}),
        ...(patch.cadence !== undefined ? { cadence: patch.cadence } : {}),
        ...(patch.scheduleLabel !== undefined ? { scheduleLabel: patch.scheduleLabel.trim().slice(0, 60) || prev.scheduleLabel } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.targetPlatform === null
          ? { targetPlatform: null }
          : patch.targetPlatform !== undefined
            ? { targetPlatform: patch.targetPlatform as ChannelPlatform }
            : {}),
        ...(patch.lastRunAt !== undefined ? { lastRunAt: new Date(patch.lastRunAt) } : {}),
        ...(patch.nextRunAt !== undefined ? { nextRunAt: patch.nextRunAt ? new Date(patch.nextRunAt) : null } : {}),
        ...(patch.runCount !== undefined ? { runCount: patch.runCount } : {}),
        ...(patch.lastWorkerChatId !== undefined ? { lastWorkerChatId: patch.lastWorkerChatId } : {}),
        ...(patch.lastResultSummary !== undefined ? { lastResultSummary: patch.lastResultSummary.slice(0, 260) } : {}),
        updatedAt: new Date(),
      }))
      .where(and(ownerWhere(personalAgentSchedules, owner), eq(personalAgentSchedules.id, id)))
      .returning();
    return updated ? toSchedule(updated) : null;
  }

  async function deleteSchedule(owner: PersonalAgentOwner, id: string): Promise<boolean> {
    const deleted = await db
      .delete(personalAgentSchedules)
      .where(and(ownerWhere(personalAgentSchedules, owner), eq(personalAgentSchedules.id, id)))
      .returning({ id: personalAgentSchedules.id });
    return deleted.length > 0;
  }

  async function getBriefPreferences(owner: PersonalAgentOwner): Promise<PersonalAgentBriefPreferences> {
    const [row] = await db
      .select({ briefPrefsJson: personalAgentProfiles.briefPrefsJson })
      .from(personalAgentProfiles)
      .where(ownerWhere(personalAgentProfiles, owner))
      .limit(1);
    const prefs = row?.briefPrefsJson;
    if (!prefs || typeof prefs !== 'object') {
      return { dismissedIds: [], feedback: {} };
    }
    return {
      dismissedIds: Array.isArray(prefs.dismissedIds) ? prefs.dismissedIds.filter((x): x is string => typeof x === 'string') : [],
      feedback: prefs.feedback && typeof prefs.feedback === 'object' ? { ...prefs.feedback } : {},
    };
  }

  async function recordBriefFeedback(
    owner: PersonalAgentOwner,
    briefId: string,
    feedback: PersonalAgentBriefFeedback,
  ): Promise<PersonalAgentBriefPreferences> {
    await ensureProfileRow(owner);
    const nextPrefs = applyBriefFeedbackToPrefs(await getBriefPreferences(owner), briefId, feedback);
    await db
      .update(personalAgentProfiles)
      .set(asUpdate(personalAgentProfiles, {
        briefPrefsJson: nextPrefs,
        updatedAt: new Date(),
      }))
      .where(ownerWhere(personalAgentProfiles, owner));
    return nextPrefs;
  }

  async function appendAuditLog(
    owner: PersonalAgentOwner,
    entry: Omit<PersonalAgentRuntimeAuditEvent, 'id' | 'createdAt'> & { id?: string; createdAt?: string },
  ): Promise<PersonalAgentRuntimeAuditEvent> {
    const createdAtIso = entry.createdAt ?? new Date().toISOString();
    const [row] = await db
      .insert(personalAgentAuditLogs)
      .values(asInsert(personalAgentAuditLogs, {
        workspaceId: owner.workspaceId,
        ownerId: owner.ownerId,
        action: entry.action as PersonalAgentAuditAction,
        actorSource: entry.actorSource,
        targetId: entry.targetId ?? null,
        outcome: entry.outcome,
        detailJson: entry.detail ?? null,
        createdAt: new Date(createdAtIso),
      }))
      .returning();
    return toAuditEvent(row!);
  }

  async function listAuditLogs(owner: PersonalAgentOwner, limit = 100): Promise<PersonalAgentRuntimeAuditEvent[]> {
    const safeLimit = Math.max(1, Math.min(MAX_PERSONAL_AGENT_AUDIT_LOGS, Math.floor(limit)));
    const rows = await db
      .select()
      .from(personalAgentAuditLogs)
      .where(ownerWhere(personalAgentAuditLogs, owner))
      .orderBy(desc(personalAgentAuditLogs.createdAt))
      .limit(safeLimit);
    return rows.map(toAuditEvent);
  }

  const messageOps = createPgPersonalAgentMessageOps({
    db,
    getProfile,
    updateProfile,
    tryWithPgAdvisoryLock: advisoryLocks.tryWithLock,
  });

  return {
    getProfile,
    updateProfile,
    withOwnerLock,
    tryWithCompactionLock,
    ...messageOps,
    appendAuditLog,
    listAuditLogs,
    listCompactions,
    appendCompaction,
    listMemories,
    upsertMemory,
    deleteMemory,
    listActivities,
    upsertActivity,
    listSchedules,
    createSchedule,
    updateSchedule,
    deleteSchedule,
    getBriefPreferences,
    recordBriefFeedback,
  };
}
