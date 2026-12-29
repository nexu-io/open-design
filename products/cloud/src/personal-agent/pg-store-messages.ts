/**
 * Message archive query, pagination, search, soft-delete, TTL purge, and
 * reaction operations for `createPgPersonalAgentStore`.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  ilike,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { ChannelPlatform } from '../../shared/channels.ts';
import type {
  PersonalAgentHistoryHit,
  PersonalAgentMessage,
  PersonalAgentMessagesAroundResult,
  PersonalAgentMessagesPage,
  PersonalAgentProfile,
} from '../../shared/personal-agent.ts';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { personalAgentMessages } from '../db/schema/personal-agent.ts';
import {
  buildMessageSearchText,
  extractPreFilterTokens,
  searchArchivedMessages,
} from './archive-search.ts';
import {
  computeMessageCounts,
  computeToggledReactions,
  normalizeExportLimit,
  normalizeMessagesPageLimit,
  parseCutoffTimestampMs,
} from './store-helpers.ts';
import {
  MAX_PERSONAL_AGENT_MESSAGES,
  type PersonalAgentBulkPurgeResult,
  type PersonalAgentExportOptions,
  type PersonalAgentHistorySearchOptions,
  type PersonalAgentMessageCounts,
  type PersonalAgentOwner,
  type PersonalAgentProfileInternalPatch,
  type PersonalAgentRuntimeAuditEvent,
  type PersonalAgentStorePort,
} from './types.ts';

function escapeIlikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function toMessage(row: typeof personalAgentMessages.$inferSelect): PersonalAgentMessage {
  return row.dataJson;
}

export function createPgPersonalAgentMessageOps(deps: {
  db: Database;
  getProfile: (owner: PersonalAgentOwner) => Promise<PersonalAgentProfile>;
  updateProfile: (
    owner: PersonalAgentOwner,
    patch: PersonalAgentProfileInternalPatch,
  ) => Promise<PersonalAgentProfile>;
  tryWithPgAdvisoryLock: <T>(
    namespace: string,
    resourceKey: string,
    fn: (client: pg.PoolClient) => Promise<T>,
  ) => Promise<{ acquired: true; value: T } | { acquired: false }>;
}): Pick<
  PersonalAgentStorePort,
  | 'listMessages'
  | 'listAllMessages'
  | 'listUncompactedMessages'
  | 'countMessages'
  | 'listMessagesPage'
  | 'getMessageById'
  | 'listMessagesAround'
  | 'searchMessages'
  | 'deleteMessage'
  | 'purgeExpiredMessages'
  | 'purgeAllExpiredMessages'
  | 'exportMessages'
  | 'appendMessage'
  | 'toggleMessageReaction'
> {
  const { db, getProfile, updateProfile, tryWithPgAdvisoryLock } = deps;

  const ownerMsgWhere = (owner: PersonalAgentOwner) =>
    and(
      eq(personalAgentMessages.workspaceId, owner.workspaceId),
      eq(personalAgentMessages.ownerId, owner.ownerId),
    );

  const activeMsgWhere = (owner: PersonalAgentOwner) =>
    and(ownerMsgWhere(owner), isNull(personalAgentMessages.deletedAt));

  async function findMessageSeq(owner: PersonalAgentOwner, messageId: string): Promise<number | null> {
    const [row] = await db
      .select({ seq: personalAgentMessages.seq })
      .from(personalAgentMessages)
      .where(and(activeMsgWhere(owner), eq(personalAgentMessages.id, messageId)))
      .limit(1);
    return row ? Number(row.seq) : null;
  }

  async function countActiveMessages(owner: PersonalAgentOwner): Promise<number> {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(personalAgentMessages)
      .where(activeMsgWhere(owner));
    return Number(row?.count ?? 0);
  }

  async function countActiveThroughSeq(owner: PersonalAgentOwner, maxSeq: number): Promise<number> {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(personalAgentMessages)
      .where(and(activeMsgWhere(owner), lte(personalAgentMessages.seq, maxSeq)));
    return Number(row?.count ?? 0);
  }

  async function rewindWatermarkBeforeSeq(owner: PersonalAgentOwner, deletedSeq: number): Promise<void> {
    const [prevRow] = await db
      .select({ id: personalAgentMessages.id, seq: personalAgentMessages.seq })
      .from(personalAgentMessages)
      .where(and(activeMsgWhere(owner), lt(personalAgentMessages.seq, deletedSeq)))
      .orderBy(desc(personalAgentMessages.seq))
      .limit(1);
    if (prevRow) {
      const remainingCount = await countActiveThroughSeq(owner, Number(prevRow.seq));
      await updateProfile(owner, {
        compactedThroughMessageId: prevRow.id,
        compactedMessageCount: remainingCount,
      });
    } else {
      await updateProfile(owner, {
        compactedThroughMessageId: null,
        compactedMessageCount: 0,
      });
    }
  }

  async function fetchDescendingPage(
    whereClause: SQL | undefined,
    limit: number,
    totalMessages: number,
  ): Promise<PersonalAgentMessagesPage> {
    const rows = await db
      .select()
      .from(personalAgentMessages)
      .where(whereClause)
      .orderBy(desc(personalAgentMessages.seq))
      .limit(limit + 1);
    const hasMore = rows.length > limit;
    const slice = rows.slice(0, limit).reverse().map(toMessage);
    return {
      messages: slice,
      hasMore,
      totalMessages,
      oldestMessageId: slice[0]?.id ?? null,
      newestMessageId: slice[slice.length - 1]?.id ?? null,
    };
  }

  async function listMessages(owner: PersonalAgentOwner): Promise<PersonalAgentMessage[]> {
    const rows = await db
      .select()
      .from(personalAgentMessages)
      .where(activeMsgWhere(owner))
      .orderBy(desc(personalAgentMessages.seq))
      .limit(MAX_PERSONAL_AGENT_MESSAGES);
    return rows.reverse().map(toMessage);
  }

  async function listAllMessages(owner: PersonalAgentOwner): Promise<PersonalAgentMessage[]> {
    const rows = await db
      .select()
      .from(personalAgentMessages)
      .where(activeMsgWhere(owner))
      .orderBy(asc(personalAgentMessages.seq));
    return rows.map(toMessage);
  }

  async function listUncompactedMessages(
    owner: PersonalAgentOwner,
    compactedThroughMessageId?: string | null,
    limit = 500,
  ): Promise<{ compactedCount: number; uncompacted: PersonalAgentMessage[] }> {
    const safeLimit = Math.max(1, Math.min(2000, Math.floor(limit)));
    const watermark = compactedThroughMessageId?.trim() || null;
    const watermarkSeq = watermark ? await findMessageSeq(owner, watermark) : null;

    if (watermarkSeq === null) {
      const rows = await db
        .select()
        .from(personalAgentMessages)
        .where(activeMsgWhere(owner))
        .orderBy(asc(personalAgentMessages.seq))
        .limit(safeLimit);
      return {
        compactedCount: 0,
        uncompacted: rows.map(toMessage),
      };
    }

    const [compactedCount, rows] = await Promise.all([
      countActiveThroughSeq(owner, watermarkSeq),
      db
        .select()
        .from(personalAgentMessages)
        .where(and(activeMsgWhere(owner), gt(personalAgentMessages.seq, watermarkSeq)))
        .orderBy(asc(personalAgentMessages.seq))
        .limit(safeLimit),
    ]);
    return {
      compactedCount,
      uncompacted: rows.map(toMessage),
    };
  }

  async function countMessages(owner: PersonalAgentOwner): Promise<PersonalAgentMessageCounts> {
    return computeMessageCounts(await countActiveMessages(owner));
  }

  async function listMessagesPage(
    owner: PersonalAgentOwner,
    opts?: { beforeId?: string; afterId?: string; limit?: number },
  ): Promise<PersonalAgentMessagesPage> {
    const limit = normalizeMessagesPageLimit(opts?.limit);
    const totalMessages = await countActiveMessages(owner);
    const emptyPage = (): PersonalAgentMessagesPage => ({
      messages: [],
      hasMore: false,
      totalMessages,
      oldestMessageId: null,
      newestMessageId: null,
    });
    if (totalMessages === 0) return emptyPage();

    if (opts?.beforeId) {
      const targetSeq = await findMessageSeq(owner, opts.beforeId);
      if (targetSeq === null) return emptyPage();
      return fetchDescendingPage(
        and(activeMsgWhere(owner), lt(personalAgentMessages.seq, targetSeq)),
        limit,
        totalMessages,
      );
    }

    if (opts?.afterId) {
      const targetSeq = await findMessageSeq(owner, opts.afterId);
      if (targetSeq === null) return emptyPage();
      const rows = await db
        .select()
        .from(personalAgentMessages)
        .where(and(activeMsgWhere(owner), gt(personalAgentMessages.seq, targetSeq)))
        .orderBy(asc(personalAgentMessages.seq))
        .limit(limit + 1);
      const hasMore = rows.length > limit;
      const slice = rows.slice(0, limit).map(toMessage);
      return {
        messages: slice,
        hasMore,
        totalMessages,
        oldestMessageId: slice[0]?.id ?? null,
        newestMessageId: slice[slice.length - 1]?.id ?? null,
      };
    }

    return fetchDescendingPage(activeMsgWhere(owner), limit, totalMessages);
  }

  async function getMessageById(
    owner: PersonalAgentOwner,
    messageId: string,
  ): Promise<PersonalAgentMessage | null> {
    const [row] = await db
      .select()
      .from(personalAgentMessages)
      .where(and(activeMsgWhere(owner), eq(personalAgentMessages.id, messageId.trim())))
      .limit(1);
    return row ? toMessage(row) : null;
  }

  async function listMessagesAround(
    owner: PersonalAgentOwner,
    messageId: string,
    radius = 6,
  ): Promise<PersonalAgentMessagesAroundResult> {
    const totalMessages = await countActiveMessages(owner);
    const safeRadius = Math.max(1, Math.min(20, Math.floor(radius)));
    const [targetRow] = await db
      .select()
      .from(personalAgentMessages)
      .where(and(activeMsgWhere(owner), eq(personalAgentMessages.id, messageId.trim())))
      .limit(1);
    if (!targetRow) {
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
    const targetSeq = Number(targetRow.seq);
    const [beforeRows, afterRows] = await Promise.all([
      db
        .select()
        .from(personalAgentMessages)
        .where(and(activeMsgWhere(owner), lt(personalAgentMessages.seq, targetSeq)))
        .orderBy(desc(personalAgentMessages.seq))
        .limit(safeRadius + 1),
      db
        .select()
        .from(personalAgentMessages)
        .where(and(activeMsgWhere(owner), gt(personalAgentMessages.seq, targetSeq)))
        .orderBy(asc(personalAgentMessages.seq))
        .limit(safeRadius + 1),
    ]);
    const hasBefore = beforeRows.length > safeRadius;
    const hasAfter = afterRows.length > safeRadius;
    const messages = [
      ...beforeRows.slice(0, safeRadius).reverse().map(toMessage),
      toMessage(targetRow),
      ...afterRows.slice(0, safeRadius).map(toMessage),
    ];
    return {
      targetFound: true,
      messages,
      hasBefore,
      hasAfter,
      oldestMessageId: messages[0]?.id ?? null,
      newestMessageId: messages[messages.length - 1]?.id ?? null,
      totalMessages,
    };
  }

  function applyCommonFilterConditions(
    conditions: Array<SQL | undefined>,
    opts?: { platform?: string; since?: string; until?: string },
  ): void {
    if (opts?.platform?.trim()) {
      const p = opts.platform.trim().toLowerCase();
      conditions.push(or(
        eq(personalAgentMessages.sourcePlatform, p as ChannelPlatform),
        eq(personalAgentMessages.sourceKind, p as PersonalAgentMessage['source']['kind']),
      ));
    }
    if (opts?.since && !Number.isNaN(Date.parse(opts.since))) {
      conditions.push(gte(personalAgentMessages.createdAt, new Date(opts.since)));
    }
    if (opts?.until && !Number.isNaN(Date.parse(opts.until))) {
      conditions.push(lte(personalAgentMessages.createdAt, new Date(opts.until)));
    }
  }

  async function searchMessages(
    owner: PersonalAgentOwner,
    opts: PersonalAgentHistorySearchOptions,
  ): Promise<PersonalAgentHistoryHit[]> {
    const conditions: Array<SQL | undefined> = [activeMsgWhere(owner)];
    if (opts.role) {
      conditions.push(eq(personalAgentMessages.role, opts.role));
    }
    applyCommonFilterConditions(conditions, opts);
    if (opts.workerChatId?.trim()) {
      conditions.push(eq(personalAgentMessages.workerChatId, opts.workerChatId.trim()));
    }
    if (opts.hasArtifacts !== undefined) {
      conditions.push(eq(personalAgentMessages.hasArtifacts, opts.hasArtifacts));
    }

    const preTokens = extractPreFilterTokens(opts.query ?? '', 6);
    if (preTokens.length > 0) {
      const tokenPreds = preTokens.map((tok) =>
        ilike(personalAgentMessages.searchText, `%${escapeIlikePattern(tok)}%`),
      );
      conditions.push(or(...tokenPreds));
    } else if ((opts.query ?? '').trim()) {
      const escaped = escapeIlikePattern(opts.query.trim().toLowerCase());
      conditions.push(ilike(personalAgentMessages.searchText, `%${escaped}%`));
    }

    const rows = await db
      .select()
      .from(personalAgentMessages)
      .where(and(...conditions))
      .orderBy(desc(personalAgentMessages.seq))
      .limit(500);
    return searchArchivedMessages(rows.reverse().map(toMessage), opts);
  }

  async function deleteMessage(owner: PersonalAgentOwner, messageId: string): Promise<boolean> {
    const id = messageId.trim();
    const [target] = await db
      .select({ id: personalAgentMessages.id, seq: personalAgentMessages.seq })
      .from(personalAgentMessages)
      .where(and(activeMsgWhere(owner), eq(personalAgentMessages.id, id)))
      .limit(1);
    if (!target) return false;

    const now = new Date();
    await db
      .update(personalAgentMessages)
      .set(asUpdate(personalAgentMessages, { deletedAt: now, updatedAt: now }))
      .where(and(ownerMsgWhere(owner), eq(personalAgentMessages.id, id)));

    const profile = await getProfile(owner);
    if (profile.compactedThroughMessageId === id) {
      await rewindWatermarkBeforeSeq(owner, Number(target.seq));
    }
    return true;
  }

  async function purgeExpiredMessages(owner: PersonalAgentOwner, olderThanIso: string): Promise<number> {
    const cutoffDate = new Date(parseCutoffTimestampMs(olderThanIso));
    const expiredRows = await db
      .select({ id: personalAgentMessages.id, seq: personalAgentMessages.seq })
      .from(personalAgentMessages)
      .where(and(activeMsgWhere(owner), lt(personalAgentMessages.createdAt, cutoffDate)));

    if (expiredRows.length === 0) return 0;

    const now = new Date();
    await db
      .update(personalAgentMessages)
      .set(asUpdate(personalAgentMessages, { deletedAt: now, updatedAt: now }))
      .where(and(activeMsgWhere(owner), lt(personalAgentMessages.createdAt, cutoffDate)));

    const profile = await getProfile(owner);
    if (profile.compactedThroughMessageId) {
      const expiredWatermark = expiredRows.find((row) => row.id === profile.compactedThroughMessageId);
      if (expiredWatermark) {
        await rewindWatermarkBeforeSeq(owner, Number(expiredWatermark.seq));
      } else {
        const watermarkSeq = await findMessageSeq(owner, profile.compactedThroughMessageId);
        if (watermarkSeq !== null) {
          const remainingCount = await countActiveThroughSeq(owner, watermarkSeq);
          if (remainingCount !== (profile.compactedMessageCount ?? 0)) {
            await updateProfile(owner, { compactedMessageCount: remainingCount });
          }
        }
      }
    }

    return expiredRows.length;
  }

  async function purgeAllExpiredMessages(
    olderThanIso: string,
    opts?: {
      retentionDays?: number;
      actorSource?: PersonalAgentRuntimeAuditEvent['actorSource'];
    },
  ): Promise<PersonalAgentBulkPurgeResult> {
    const cutoffDate = new Date(parseCutoffTimestampMs(olderThanIso));
    const retentionDays = Math.max(1, Math.floor(opts?.retentionDays ?? 90));
    const actorSource = opts?.actorSource ?? 'system';

    const lockResult = await tryWithPgAdvisoryLock('pa:archive-ttl-purge', 'global', async (client) => {
      const now = new Date();
      await client.query('BEGIN');
      try {
        const purgedRes = await client.query<{
          workspace_id: string;
          owner_id: string;
          purged_count: number;
        }>(
          `WITH purged AS (
             UPDATE personal_agent_messages
             SET deleted_at = $1, updated_at = $1
             WHERE deleted_at IS NULL
               AND created_at < $2
             RETURNING workspace_id, owner_id
           )
           SELECT workspace_id, owner_id, count(*)::int AS purged_count
           FROM purged
           GROUP BY workspace_id, owner_id`,
          [now, cutoffDate],
        );

        const affectedRows = purgedRes.rows;
        if (affectedRows.length === 0) {
          await client.query('COMMIT');
          return { purgedCount: 0, affectedOwners: 0 };
        }

        const workspaceIds = affectedRows.map((row) => row.workspace_id);
        const ownerIds = affectedRows.map((row) => row.owner_id);
        const counts = affectedRows.map((row) => Number(row.purged_count));
        const purgedCount = counts.reduce((sum, n) => sum + n, 0);

        await client.query(
          `WITH affected AS (
             SELECT workspace_id, owner_id
             FROM unnest($2::uuid[], $3::uuid[]) AS ao(workspace_id, owner_id)
           ),
           resolved AS (
             SELECT
               p.workspace_id,
               p.owner_id,
               CASE
                 WHEN wm.id IS NOT NULL AND wm.deleted_at IS NULL THEN wm.id
                 ELSE prev.id
               END AS next_wm_id,
               CASE
                 WHEN wm.id IS NOT NULL AND wm.deleted_at IS NULL THEN wm.seq
                 ELSE prev.seq
               END AS next_wm_seq
             FROM personal_agent_profiles p
             INNER JOIN affected a
               ON a.workspace_id = p.workspace_id AND a.owner_id = p.owner_id
             LEFT JOIN personal_agent_messages wm
               ON wm.workspace_id = p.workspace_id
              AND wm.owner_id = p.owner_id
              AND wm.id = p.compacted_through_message_id
             LEFT JOIN LATERAL (
               SELECT m.id, m.seq
               FROM personal_agent_messages m
               WHERE m.workspace_id = p.workspace_id
                 AND m.owner_id = p.owner_id
                 AND m.deleted_at IS NULL
                 AND wm.seq IS NOT NULL
                 AND m.seq < wm.seq
               ORDER BY m.seq DESC
               LIMIT 1
             ) prev ON wm.id IS NOT NULL AND wm.deleted_at IS NOT NULL
             WHERE p.compacted_through_message_id IS NOT NULL
           )
           UPDATE personal_agent_profiles p
           SET
             compacted_through_message_id = r.next_wm_id,
             compacted_message_count = CASE
               WHEN r.next_wm_seq IS NULL THEN 0
               ELSE (
                 SELECT count(*)::int
                 FROM personal_agent_messages m
                 WHERE m.workspace_id = p.workspace_id
                   AND m.owner_id = p.owner_id
                   AND m.deleted_at IS NULL
                   AND m.seq <= r.next_wm_seq
               )
             END,
             updated_at = $1
           FROM resolved r
           WHERE p.workspace_id = r.workspace_id
             AND p.owner_id = r.owner_id`,
          [now, workspaceIds, ownerIds],
        );

        await client.query(
          `INSERT INTO personal_agent_audit_logs
             (workspace_id, owner_id, action, actor_source, target_id, outcome, detail_json, created_at)
           SELECT
             ao.workspace_id,
             ao.owner_id,
             'archive.ttl_purge',
             $4,
             NULL,
             'allowed',
             jsonb_build_object(
               'retentionDays', $5::int,
               'cutoffIso', $6::text,
               'purgedCount', ao.purged_count,
               'scope', 'all_workspaces'
             ),
             $7
           FROM unnest($1::uuid[], $2::uuid[], $3::int4[]) AS ao(workspace_id, owner_id, purged_count)`,
          [workspaceIds, ownerIds, counts, actorSource, retentionDays, cutoffDate.toISOString(), now],
        );

        await client.query('COMMIT');
        return { purgedCount, affectedOwners: affectedRows.length };
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackErr) {
          // fail-open: rollback failure is handled by destroying the client during advisory unlock
          void rollbackErr;
        }
        throw err;
      }
    });

    if (!lockResult.acquired) {
      return { acquired: false, purgedCount: 0, affectedOwners: 0 };
    }
    return {
      acquired: true,
      purgedCount: lockResult.value.purgedCount,
      affectedOwners: lockResult.value.affectedOwners,
    };
  }

  async function exportMessages(
    owner: PersonalAgentOwner,
    opts?: PersonalAgentExportOptions,
  ) {
    const limit = normalizeExportLimit(opts?.limit);
    const conditions: Array<SQL | undefined> = [activeMsgWhere(owner)];
    applyCommonFilterConditions(conditions, opts);

    const [totalRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(personalAgentMessages)
      .where(and(...conditions));
    const totalMessages = Number(totalRow?.count ?? 0);

    if (opts?.afterId) {
      const afterSeq = await findMessageSeq(owner, opts.afterId);
      if (afterSeq !== null) {
        conditions.push(gt(personalAgentMessages.seq, afterSeq));
      }
    }

    const rows = await db
      .select()
      .from(personalAgentMessages)
      .where(and(...conditions))
      .orderBy(asc(personalAgentMessages.seq))
      .limit(limit + 1);
    const hasMore = rows.length > limit;
    const messages = rows.slice(0, limit).map(toMessage);
    return {
      messages,
      hasMore,
      totalMessages,
      nextAfterMessageId: hasMore ? (messages[messages.length - 1]?.id ?? null) : null,
    };
  }

  async function appendMessage(
    owner: PersonalAgentOwner,
    message: Omit<PersonalAgentMessage, 'id' | 'createdAt'> & { id?: string; createdAt?: string },
  ): Promise<PersonalAgentMessage> {
    const id = message.id ?? randomUUID();
    const createdAtIso = message.createdAt ?? new Date().toISOString();
    const record: PersonalAgentMessage = {
      ...message,
      id,
      createdAt: createdAtIso,
    };
    const now = new Date();
    const createdAtDate = Number.isNaN(Date.parse(createdAtIso)) ? now : new Date(createdAtIso);
    const workerChatId = record.source.workerChatId ?? record.activeWorkerChatId ?? null;
    await db
      .insert(personalAgentMessages)
      .values(asInsert(personalAgentMessages, {
        workspaceId: owner.workspaceId,
        ownerId: owner.ownerId,
        id: record.id,
        role: record.role,
        title: record.title ?? null,
        text: record.text,
        sourceKind: record.source.kind,
        sourcePlatform: record.source.platform ?? null,
        workerChatId,
        proactive: Boolean(record.proactive),
        hasArtifacts: Boolean(record.artifacts && record.artifacts.length > 0),
        dataJson: record,
        searchText: buildMessageSearchText(record),
        deletedAt: null,
        createdAt: createdAtDate,
        updatedAt: now,
      }));
    return record;
  }

  async function toggleMessageReaction(
    owner: PersonalAgentOwner,
    messageId: string,
    rawEmoji: string,
    by: 'user' | 'assistant' = 'user',
  ): Promise<PersonalAgentMessage | null> {
    const [row] = await db
      .select()
      .from(personalAgentMessages)
      .where(and(activeMsgWhere(owner), eq(personalAgentMessages.id, messageId)))
      .limit(1);
    const nextReactions = computeToggledReactions(row?.dataJson.reactions, rawEmoji, by);
    if (!row) return null;

    const target: PersonalAgentMessage = {
      ...row.dataJson,
      reactions: nextReactions,
    };
    await db
      .update(personalAgentMessages)
      .set(asUpdate(personalAgentMessages, {
        dataJson: target,
        updatedAt: new Date(),
      }))
      .where(and(ownerMsgWhere(owner), eq(personalAgentMessages.id, messageId)));
    return target;
  }

  return {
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
    appendMessage,
    toggleMessageReaction,
  };
}
