/**
 * Pure in-memory Personal Agent store for deterministic unit & strategy tests.
 *
 * Mirrors the exact multi-tenant scoping, monotonic `seq` ordering, >200 hot/
 * archived message split, soft-delete & TTL purge with compaction-watermark
 * repair, and white-box memory budget enforcement of `pg-store.ts` with zero
 * filesystem I/O.
 */
import { randomUUID } from 'node:crypto';
import type { ChannelPlatform } from '../../shared/channels.ts';
import {
  resolvePersonalAgentIdentity,
  type PersonalAgentActivityItem,
  type PersonalAgentActivityKind,
  type PersonalAgentActivityStatus,
  type PersonalAgentBriefFeedback,
  type PersonalAgentCompactionSummary,
  type PersonalAgentHistoryHit,
  type PersonalAgentMemoryItem,
  type PersonalAgentMemoryScope,
  type PersonalAgentMessage,
  type PersonalAgentMessagesAroundResult,
  type PersonalAgentMessagesPage,
  type PersonalAgentProfile,
  type PersonalAgentScheduleCadence,
  type PersonalAgentScheduleKind,
  type PersonalAgentSchedulePatchInput,
  type PersonalAgentScheduleStatus,
  type PersonalAgentScheduledTask,
} from '../../shared/personal-agent.ts';
import { searchArchivedMessages } from './archive-search.ts';
import {
  applyBriefFeedbackToPrefs,
  assertScheduleCapacity,
  buildNormalizedProfilePatch,
  computeMessageCounts,
  computeToggledReactions,
  createDefaultPersonalAgentProfile,
  normalizeExportLimit,
  normalizeMessagesPageLimit,
  parseCutoffTimestampMs,
  validateAndCheckMemoryBudget,
} from './store-helpers.ts';
import {
  MAX_PERSONAL_AGENT_ACTIVITIES,
  MAX_PERSONAL_AGENT_AUDIT_LOGS,
  MAX_PERSONAL_AGENT_COMPACTIONS,
  MAX_PERSONAL_AGENT_MESSAGES,
  MAX_PERSONAL_AGENT_SCHEDULES,
  type PersonalAgentBriefPreferences,
  type PersonalAgentBulkPurgeResult,
  type PersonalAgentExportOptions,
  type PersonalAgentHistorySearchOptions,
  type PersonalAgentMessageCounts,
  type PersonalAgentOwner,
  type PersonalAgentProfileInternalPatch,
  type PersonalAgentRuntimeAuditEvent,
  type PersonalAgentStorePort,
} from './types.ts';

type StoredMessageRow = {
  seq: number;
  deletedAt: string | null;
  message: PersonalAgentMessage;
};

type OwnerBucket = {
  owner: PersonalAgentOwner;
  profile: PersonalAgentProfile;
  nextSeq: number;
  messages: StoredMessageRow[];
  compactions: PersonalAgentCompactionSummary[];
  memories: PersonalAgentMemoryItem[];
  activities: PersonalAgentActivityItem[];
  schedules: PersonalAgentScheduledTask[];
  briefPrefs: PersonalAgentBriefPreferences;
  auditLogs: PersonalAgentRuntimeAuditEvent[];
};

function ownerKey(owner: PersonalAgentOwner): string {
  return `${owner.workspaceId}::${owner.ownerId}`;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

export function createMemoryPersonalAgentStore(): PersonalAgentStorePort {
  const buckets = new Map<string, OwnerBucket>();
  let purgingAll = false;

  function getBucket(owner: PersonalAgentOwner): OwnerBucket {
    const key = ownerKey(owner);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        owner: { workspaceId: owner.workspaceId, ownerId: owner.ownerId },
        profile: createDefaultPersonalAgentProfile(),
        nextSeq: 1,
        messages: [],
        compactions: [],
        memories: [],
        activities: [],
        schedules: [],
        briefPrefs: { dismissedIds: [], feedback: {} },
        auditLogs: [],
      };
      buckets.set(key, bucket);
    }
    return bucket;
  }

  function activeRows(bucket: OwnerBucket): StoredMessageRow[] {
    return bucket.messages.filter((row) => row.deletedAt === null);
  }

  async function getProfile(owner: PersonalAgentOwner): Promise<PersonalAgentProfile> {
    const bucket = buckets.get(ownerKey(owner));
    if (!bucket) return createDefaultPersonalAgentProfile();
    return clone({
      ...bucket.profile,
      ...resolvePersonalAgentIdentity({
        name: bucket.profile.name,
        nameCustomized: bucket.profile.nameCustomized,
        persona: bucket.profile.persona,
      }),
    });
  }

  async function updateProfile(
    owner: PersonalAgentOwner,
    patch: PersonalAgentProfileInternalPatch,
  ): Promise<PersonalAgentProfile> {
    const bucket = getBucket(owner);
    const normalized = buildNormalizedProfilePatch(bucket.profile, patch);
    bucket.profile = {
      ...bucket.profile,
      ...normalized,
      updatedAt: new Date().toISOString(),
    };
    return getProfile(owner);
  }

  async function listMessages(owner: PersonalAgentOwner): Promise<PersonalAgentMessage[]> {
    const rows = activeRows(getBucket(owner));
    return rows.slice(-MAX_PERSONAL_AGENT_MESSAGES).map((row) => clone(row.message));
  }

  async function listAllMessages(owner: PersonalAgentOwner): Promise<PersonalAgentMessage[]> {
    return activeRows(getBucket(owner)).map((row) => clone(row.message));
  }

  async function listUncompactedMessages(
    owner: PersonalAgentOwner,
    compactedThroughMessageId?: string | null,
    limit = 500,
  ): Promise<{ compactedCount: number; uncompacted: PersonalAgentMessage[] }> {
    const safeLimit = Math.max(1, Math.min(2000, Math.floor(limit)));
    const rows = activeRows(getBucket(owner));
    const watermark = compactedThroughMessageId?.trim() || null;
    const idx = watermark ? rows.findIndex((row) => row.message.id === watermark) : -1;
    if (idx < 0) {
      return {
        compactedCount: 0,
        uncompacted: rows.slice(0, safeLimit).map((row) => clone(row.message)),
      };
    }
    return {
      compactedCount: idx + 1,
      uncompacted: rows.slice(idx + 1, idx + 1 + safeLimit).map((row) => clone(row.message)),
    };
  }

  async function countMessages(owner: PersonalAgentOwner): Promise<PersonalAgentMessageCounts> {
    return computeMessageCounts(activeRows(getBucket(owner)).length);
  }

  async function listMessagesPage(
    owner: PersonalAgentOwner,
    opts?: { beforeId?: string; afterId?: string; limit?: number },
  ): Promise<PersonalAgentMessagesPage> {
    const limit = normalizeMessagesPageLimit(opts?.limit);
    const rows = activeRows(getBucket(owner));
    const totalMessages = rows.length;
    const emptyPage = (): PersonalAgentMessagesPage => ({
      messages: [],
      hasMore: false,
      totalMessages,
      oldestMessageId: null,
      newestMessageId: null,
    });
    if (totalMessages === 0) return emptyPage();

    const toPage = (sliceRows: StoredMessageRow[], hasMore: boolean): PersonalAgentMessagesPage => {
      const slice = sliceRows.map((row) => clone(row.message));
      return {
        messages: slice,
        hasMore,
        totalMessages,
        oldestMessageId: slice[0]?.id ?? null,
        newestMessageId: slice[slice.length - 1]?.id ?? null,
      };
    };

    if (opts?.beforeId) {
      const idx = rows.findIndex((row) => row.message.id === opts.beforeId);
      if (idx <= 0) return emptyPage();
      const start = Math.max(0, idx - limit);
      return toPage(rows.slice(start, idx), start > 0);
    }

    if (opts?.afterId) {
      const idx = rows.findIndex((row) => row.message.id === opts.afterId);
      if (idx < 0 || idx >= rows.length - 1) return emptyPage();
      const end = Math.min(rows.length, idx + 1 + limit);
      return toPage(rows.slice(idx + 1, end), end < rows.length);
    }

    const start = Math.max(0, rows.length - limit);
    return toPage(rows.slice(start), start > 0);
  }

  async function getMessageById(
    owner: PersonalAgentOwner,
    messageId: string,
  ): Promise<PersonalAgentMessage | null> {
    const id = messageId.trim();
    const row = activeRows(getBucket(owner)).find((r) => r.message.id === id);
    return row ? clone(row.message) : null;
  }

  async function listMessagesAround(
    owner: PersonalAgentOwner,
    messageId: string,
    radius = 6,
  ): Promise<PersonalAgentMessagesAroundResult> {
    const rows = activeRows(getBucket(owner));
    const totalMessages = rows.length;
    const safeRadius = Math.max(1, Math.min(20, Math.floor(radius)));
    const idx = rows.findIndex((r) => r.message.id === messageId.trim());
    if (idx < 0) {
      return {
        targetFound: false,
        messages: [],
        hasBefore: false,
        hasAfter: false,
        oldestMessageId: null,
        newestMessageId: null,
        totalMessages,
      };
    }
    const start = Math.max(0, idx - safeRadius);
    const end = Math.min(rows.length, idx + safeRadius + 1);
    const messages = rows.slice(start, end).map((r) => clone(r.message));
    return {
      targetFound: true,
      messages,
      hasBefore: start > 0,
      hasAfter: end < rows.length,
      oldestMessageId: messages[0]?.id ?? null,
      newestMessageId: messages[messages.length - 1]?.id ?? null,
      totalMessages,
    };
  }

  async function searchMessages(
    owner: PersonalAgentOwner,
    opts: PersonalAgentHistorySearchOptions,
  ): Promise<PersonalAgentHistoryHit[]> {
    const candidates = activeRows(getBucket(owner)).map((r) => r.message);
    return searchArchivedMessages(candidates, opts);
  }

  function repairWatermarkAfterDeletion(bucket: OwnerBucket, deletedWatermarkSeq: number | null): void {
    const watermarkId = bucket.profile.compactedThroughMessageId;
    if (!watermarkId) return;

    const remaining = activeRows(bucket);
    if (deletedWatermarkSeq !== null) {
      const prev = remaining.filter((r) => r.seq < deletedWatermarkSeq).at(-1);
      bucket.profile = {
        ...bucket.profile,
        compactedThroughMessageId: prev ? prev.message.id : null,
        compactedMessageCount: prev ? remaining.filter((r) => r.seq <= prev.seq).length : 0,
        updatedAt: new Date().toISOString(),
      };
      return;
    }

    const surviving = remaining.find((r) => r.message.id === watermarkId);
    if (surviving) {
      const count = remaining.filter((r) => r.seq <= surviving.seq).length;
      if (count !== (bucket.profile.compactedMessageCount ?? 0)) {
        bucket.profile = {
          ...bucket.profile,
          compactedMessageCount: count,
          updatedAt: new Date().toISOString(),
        };
      }
    }
  }

  async function deleteMessage(owner: PersonalAgentOwner, messageId: string): Promise<boolean> {
    const bucket = getBucket(owner);
    const id = messageId.trim();
    const target = bucket.messages.find((r) => r.deletedAt === null && r.message.id === id);
    if (!target) return false;

    target.deletedAt = new Date().toISOString();
    repairWatermarkAfterDeletion(
      bucket,
      bucket.profile.compactedThroughMessageId === id ? target.seq : null,
    );
    return true;
  }

  async function purgeExpiredMessages(owner: PersonalAgentOwner, olderThanIso: string): Promise<number> {
    const cutoffMs = parseCutoffTimestampMs(olderThanIso);
    const bucket = getBucket(owner);
    const nowIso = new Date().toISOString();
    let purgedCount = 0;
    let expiredWatermarkSeq: number | null = null;

    for (const row of bucket.messages) {
      if (row.deletedAt !== null) continue;
      const createdMs = Date.parse(row.message.createdAt);
      if (!Number.isNaN(createdMs) && createdMs < cutoffMs) {
        row.deletedAt = nowIso;
        purgedCount += 1;
        if (row.message.id === bucket.profile.compactedThroughMessageId) {
          expiredWatermarkSeq = row.seq;
        }
      }
    }

    if (purgedCount > 0) {
      repairWatermarkAfterDeletion(bucket, expiredWatermarkSeq);
    }
    return purgedCount;
  }

  async function purgeAllExpiredMessages(
    olderThanIso: string,
    opts?: {
      retentionDays?: number;
      actorSource?: PersonalAgentRuntimeAuditEvent['actorSource'];
    },
  ): Promise<PersonalAgentBulkPurgeResult> {
    const cutoffIso = new Date(parseCutoffTimestampMs(olderThanIso)).toISOString();
    if (purgingAll) {
      return { acquired: false, purgedCount: 0, affectedOwners: 0 };
    }
    purgingAll = true;
    try {
      const retentionDays = Math.max(1, Math.floor(opts?.retentionDays ?? 90));
      const actorSource = opts?.actorSource ?? 'system';
      let totalPurged = 0;
      let affectedOwners = 0;
      for (const bucket of buckets.values()) {
        const count = await purgeExpiredMessages(bucket.owner, cutoffIso);
        if (count > 0) {
          totalPurged += count;
          affectedOwners += 1;
          await appendAuditLog(bucket.owner, {
            action: 'archive.ttl_purge',
            actorSource,
            outcome: 'allowed',
            detail: {
              retentionDays,
              cutoffIso,
              purgedCount: count,
              scope: 'all_workspaces',
            },
          });
        }
      }
      return { acquired: true, purgedCount: totalPurged, affectedOwners };
    } finally {
      purgingAll = false;
    }
  }

  async function exportMessages(
    owner: PersonalAgentOwner,
    opts?: PersonalAgentExportOptions,
  ) {
    const limit = normalizeExportLimit(opts?.limit);
    const sinceMs = opts?.since && !Number.isNaN(Date.parse(opts.since)) ? Date.parse(opts.since) : null;
    const untilMs = opts?.until && !Number.isNaN(Date.parse(opts.until)) ? Date.parse(opts.until) : null;
    const platformFilter = opts?.platform?.trim().toLowerCase() || null;

    const filtered = activeRows(getBucket(owner)).filter(({ message }) => {
      if (platformFilter) {
        const p = (message.source.platform ?? '').toLowerCase();
        const k = message.source.kind.toLowerCase();
        if (p !== platformFilter && k !== platformFilter) return false;
      }
      const createdMs = Date.parse(message.createdAt);
      if (sinceMs !== null && !Number.isNaN(createdMs) && createdMs < sinceMs) return false;
      if (untilMs !== null && !Number.isNaN(createdMs) && createdMs > untilMs) return false;
      return true;
    });

    const totalMessages = filtered.length;
    let startIdx = 0;
    if (opts?.afterId) {
      const afterIdx = filtered.findIndex((r) => r.message.id === opts.afterId);
      if (afterIdx >= 0) startIdx = afterIdx + 1;
    }

    const slice = filtered.slice(startIdx, startIdx + limit).map((r) => clone(r.message));
    const hasMore = startIdx + limit < filtered.length;
    return {
      messages: slice,
      hasMore,
      totalMessages,
      nextAfterMessageId: hasMore ? (slice[slice.length - 1]?.id ?? null) : null,
    };
  }

  async function appendMessage(
    owner: PersonalAgentOwner,
    message: Omit<PersonalAgentMessage, 'id' | 'createdAt'> & { id?: string; createdAt?: string },
  ): Promise<PersonalAgentMessage> {
    const bucket = getBucket(owner);
    const record: PersonalAgentMessage = clone({
      ...message,
      id: message.id ?? randomUUID(),
      createdAt: message.createdAt ?? new Date().toISOString(),
    });
    bucket.messages.push({
      seq: bucket.nextSeq++,
      deletedAt: null,
      message: record,
    });
    return clone(record);
  }

  async function toggleMessageReaction(
    owner: PersonalAgentOwner,
    messageId: string,
    rawEmoji: string,
    by: 'user' | 'assistant' = 'user',
  ): Promise<PersonalAgentMessage | null> {
    const nextReactions = computeToggledReactions(
      activeRows(getBucket(owner)).find((r) => r.message.id === messageId)?.message.reactions,
      rawEmoji,
      by,
    );
    const row = activeRows(getBucket(owner)).find((r) => r.message.id === messageId);
    if (!row) return null;
    row.message.reactions = nextReactions;
    return clone(row.message);
  }

  async function listCompactions(owner: PersonalAgentOwner): Promise<PersonalAgentCompactionSummary[]> {
    return getBucket(owner).compactions.slice(-MAX_PERSONAL_AGENT_COMPACTIONS).map(clone);
  }

  async function appendCompaction(
    owner: PersonalAgentOwner,
    entry: Omit<PersonalAgentCompactionSummary, 'id' | 'createdAt'> & { id?: string; createdAt?: string },
  ): Promise<PersonalAgentCompactionSummary> {
    const bucket = getBucket(owner);
    const record: PersonalAgentCompactionSummary = {
      ...entry,
      id: entry.id ?? randomUUID(),
      createdAt: entry.createdAt ?? new Date().toISOString(),
    };
    bucket.compactions.push(record);
    if (bucket.compactions.length > MAX_PERSONAL_AGENT_COMPACTIONS) {
      bucket.compactions = bucket.compactions.slice(-MAX_PERSONAL_AGENT_COMPACTIONS);
    }
    return clone(record);
  }

  async function listMemories(owner: PersonalAgentOwner): Promise<PersonalAgentMemoryItem[]> {
    return getBucket(owner).memories.map(clone);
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
    const bucket = getBucket(owner);
    const { key, content, existing, existingIdx } = validateAndCheckMemoryBudget(bucket.memories, input);
    const sourceLabel = input.sourceLabel ?? existing?.sourceLabel;
    const record: PersonalAgentMemoryItem = {
      id: existing?.id ?? randomUUID(),
      scope: input.scope,
      key,
      content,
      origin: input.origin ?? existing?.origin ?? 'manual',
      ...(sourceLabel ? { sourceLabel } : {}),
      updatedAt: new Date().toISOString(),
    };
    if (existingIdx >= 0) {
      bucket.memories[existingIdx] = record;
    } else {
      bucket.memories.push(record);
    }
    return clone(record);
  }

  async function deleteMemory(owner: PersonalAgentOwner, idOrKey: string): Promise<boolean> {
    const bucket = getBucket(owner);
    const needle = idOrKey.trim().toLowerCase();
    if (!needle) return false;
    const before = bucket.memories.length;
    bucket.memories = bucket.memories.filter(
      (m) => m.id.toLowerCase() !== needle && m.key.toLowerCase() !== needle,
    );
    return bucket.memories.length < before;
  }

  async function listActivities(owner: PersonalAgentOwner): Promise<PersonalAgentActivityItem[]> {
    return getBucket(owner)
      .activities.toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .slice(0, MAX_PERSONAL_AGENT_ACTIVITIES)
      .map(clone);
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
    const bucket = getBucket(owner);
    const id = input.id ?? randomUUID();
    const nowIso = new Date().toISOString();
    const title = input.title.trim().slice(0, 80) || 'Activity';
    const summary = input.summary.trim().slice(0, 220);
    const existingIdx = bucket.activities.findIndex((a) => a.id === id);
    const record: PersonalAgentActivityItem = {
      id,
      kind: input.kind,
      title,
      summary,
      status: input.status,
      ...(input.chatId ? { chatId: input.chatId } : {}),
      ...(input.platform ? { platform: input.platform as ChannelPlatform } : {}),
      createdAt: existingIdx >= 0 ? bucket.activities[existingIdx]!.createdAt : nowIso,
      updatedAt: nowIso,
    };
    if (existingIdx >= 0) {
      bucket.activities[existingIdx] = record;
    } else {
      bucket.activities.unshift(record);
      if (bucket.activities.length > MAX_PERSONAL_AGENT_ACTIVITIES) {
        bucket.activities = bucket.activities.slice(0, MAX_PERSONAL_AGENT_ACTIVITIES);
      }
    }
    return clone(record);
  }

  async function listSchedules(owner: PersonalAgentOwner): Promise<PersonalAgentScheduledTask[]> {
    return getBucket(owner)
      .schedules.toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .slice(0, MAX_PERSONAL_AGENT_SCHEDULES)
      .map(clone);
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
    const bucket = getBucket(owner);
    assertScheduleCapacity(bucket.schedules.length);
    const nowIso = new Date().toISOString();
    const record: PersonalAgentScheduledTask = {
      id: randomUUID(),
      ...(input.presetId ? { presetId: input.presetId } : {}),
      title: input.title.trim().slice(0, 80) || 'Follow-up task',
      description: input.description.trim().slice(0, 240),
      prompt: input.prompt.trim().slice(0, 2000),
      kind: input.kind,
      cadence: input.cadence,
      scheduleLabel: input.scheduleLabel.trim().slice(0, 60) || input.cadence,
      status: input.status ?? 'active',
      ...(input.targetPlatform ? { targetPlatform: input.targetPlatform as ChannelPlatform } : {}),
      nextRunAt: input.nextRunAt ?? null,
      runCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    bucket.schedules.unshift(record);
    return clone(record);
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
    const bucket = getBucket(owner);
    const idx = bucket.schedules.findIndex((s) => s.id === id);
    if (idx < 0) return null;
    const prev = bucket.schedules[idx]!;
    const updated: PersonalAgentScheduledTask = {
      ...prev,
      ...(patch.title !== undefined ? { title: patch.title.trim().slice(0, 80) || prev.title } : {}),
      ...(patch.description !== undefined ? { description: patch.description.trim().slice(0, 240) } : {}),
      ...(patch.prompt !== undefined ? { prompt: patch.prompt.trim().slice(0, 2000) || prev.prompt } : {}),
      ...(patch.cadence !== undefined ? { cadence: patch.cadence } : {}),
      ...(patch.scheduleLabel !== undefined ? { scheduleLabel: patch.scheduleLabel.trim().slice(0, 60) || prev.scheduleLabel } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.targetPlatform === null
        ? { targetPlatform: undefined }
        : patch.targetPlatform !== undefined
          ? { targetPlatform: patch.targetPlatform as ChannelPlatform }
          : {}),
      ...(patch.lastRunAt !== undefined ? { lastRunAt: patch.lastRunAt } : {}),
      ...(patch.nextRunAt !== undefined ? { nextRunAt: patch.nextRunAt } : {}),
      ...(patch.runCount !== undefined ? { runCount: patch.runCount } : {}),
      ...(patch.lastWorkerChatId !== undefined ? { lastWorkerChatId: patch.lastWorkerChatId } : {}),
      ...(patch.lastResultSummary !== undefined ? { lastResultSummary: patch.lastResultSummary.slice(0, 260) } : {}),
      updatedAt: new Date().toISOString(),
    };
    bucket.schedules[idx] = updated;
    return clone(updated);
  }

  async function deleteSchedule(owner: PersonalAgentOwner, id: string): Promise<boolean> {
    const bucket = getBucket(owner);
    const before = bucket.schedules.length;
    bucket.schedules = bucket.schedules.filter((s) => s.id !== id);
    return bucket.schedules.length < before;
  }

  async function getBriefPreferences(owner: PersonalAgentOwner): Promise<PersonalAgentBriefPreferences> {
    return clone(getBucket(owner).briefPrefs);
  }

  async function recordBriefFeedback(
    owner: PersonalAgentOwner,
    briefId: string,
    feedback: PersonalAgentBriefFeedback,
  ): Promise<PersonalAgentBriefPreferences> {
    const bucket = getBucket(owner);
    bucket.briefPrefs = applyBriefFeedbackToPrefs(bucket.briefPrefs, briefId, feedback);
    return clone(bucket.briefPrefs);
  }

  async function appendAuditLog(
    owner: PersonalAgentOwner,
    entry: Omit<PersonalAgentRuntimeAuditEvent, 'id' | 'createdAt'> & { id?: string; createdAt?: string },
  ): Promise<PersonalAgentRuntimeAuditEvent> {
    const bucket = getBucket(owner);
    const record: PersonalAgentRuntimeAuditEvent = {
      ...entry,
      id: entry.id ?? randomUUID(),
      createdAt: entry.createdAt ?? new Date().toISOString(),
    };
    bucket.auditLogs.unshift(record);
    if (bucket.auditLogs.length > MAX_PERSONAL_AGENT_AUDIT_LOGS) {
      bucket.auditLogs = bucket.auditLogs.slice(0, MAX_PERSONAL_AGENT_AUDIT_LOGS);
    }
    return clone(record);
  }

  async function listAuditLogs(owner: PersonalAgentOwner, limit = 100): Promise<PersonalAgentRuntimeAuditEvent[]> {
    const safeLimit = Math.max(1, Math.min(MAX_PERSONAL_AGENT_AUDIT_LOGS, Math.floor(limit)));
    return getBucket(owner).auditLogs.slice(0, safeLimit).map(clone);
  }

  return {
    getProfile,
    updateProfile,
    listMessages,
    listAllMessages,
    listUncompactedMessages,
    countMessages,
    listMessagesPage,
    getMessageById,
    listMessagesAround,
    searchMessages,
    deleteMessage,
    purgeExpiredMessages,
    purgeAllExpiredMessages,
    exportMessages,
    appendAuditLog,
    listAuditLogs,
    listCompactions,
    appendCompaction,
    appendMessage,
    toggleMessageReaction,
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
