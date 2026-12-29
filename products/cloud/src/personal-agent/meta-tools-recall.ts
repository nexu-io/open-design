/**
 * White-box memory and untrusted archive recall Meta-Tools for the Personal Agent.
 */
import type {
  PersonalAgentCompactionSummary,
  PersonalAgentHistoryHit,
  PersonalAgentMemoryItem,
  PersonalAgentMemoryScope,
  PersonalAgentMessage,
  PersonalAgentUnifiedRecallResult,
} from '../../shared/personal-agent.ts';
import { formatMessageOrigin } from './archive-search.ts';
import type { MetaToolResult, PersonalAgentMetaToolContext } from './meta-tools.ts';
import { redactSensitiveSecrets, sanitizeRecalledTextForPrompt } from './security.ts';
import {
  computePersonalAgentMemoryLimits,
  type PersonalAgentHistorySearchOptions,
  type PersonalAgentStorePort,
} from './types.ts';

async function appendAuditBestEffort(
  ctx: PersonalAgentMetaToolContext,
  entry: Parameters<PersonalAgentStorePort['appendAuditLog']>[1],
): Promise<void> {
  try {
    await ctx.store.appendAuditLog(ctx.owner, entry);
  } catch (err) {
    console.warn('[personal-agent] Best-effort audit write failed:', err instanceof Error ? err.message : err);
  }
}

export async function toolMemoryList(
  ctx: PersonalAgentMetaToolContext,
): Promise<MetaToolResult<{ items: PersonalAgentMemoryItem[]; limits: ReturnType<typeof computePersonalAgentMemoryLimits> }>> {
  const items = await ctx.store.listMemories(ctx.owner);
  const limits = computePersonalAgentMemoryLimits(items);
  return {
    data: { items, limits },
    toolCall: {
      name: 'memory_list',
      summary: `${items.length} saved note${items.length === 1 ? '' : 's'}`,
      ok: true,
    },
  };
}

export async function toolMemoryUpsert(
  ctx: PersonalAgentMetaToolContext,
  input: { scope: PersonalAgentMemoryScope; key: string; content: string },
): Promise<MetaToolResult<PersonalAgentMemoryItem>> {
  const scrubbed = redactSensitiveSecrets(input.content);
  const saved = await ctx.store.upsertMemory(ctx.owner, {
    ...input,
    content: scrubbed.text,
  });
  if (scrubbed.redactedCount > 0) {
    await appendAuditBestEffort(ctx, {
      action: 'security.secret_redacted',
      actorSource: 'agent',
      targetId: saved.id,
      outcome: 'redacted',
      detail: { surface: 'memory', kinds: scrubbed.kinds, count: scrubbed.redactedCount },
    });
  }
  return {
    data: saved,
    toolCall: {
      name: 'memory_upsert',
      summary: scrubbed.redactedCount > 0 ? `Saved ${saved.key} (redacted)` : `Saved ${saved.key}`,
      ok: true,
    },
  };
}

export async function toolMemoryDelete(
  ctx: PersonalAgentMetaToolContext,
  idOrKey: string,
): Promise<MetaToolResult<boolean>> {
  const deleted = await ctx.store.deleteMemory(ctx.owner, idOrKey);
  return {
    data: deleted,
    toolCall: {
      name: 'memory_delete',
      summary: deleted ? `Removed "${idOrKey.slice(0, 28)}"` : 'Note not found',
      ok: deleted,
    },
  };
}

function sanitizeHitForModel(hit: PersonalAgentHistoryHit): {
  hit: PersonalAgentHistoryHit;
  flagged: boolean;
  signals: string[];
} {
  const redactedSnippet = redactSensitiveSecrets(hit.snippet);
  const sanitizedSnippet = sanitizeRecalledTextForPrompt(redactedSnippet.text);
  const titleRes = hit.title ? sanitizeRecalledTextForPrompt(redactSensitiveSecrets(hit.title).text) : null;
  const signals = [...new Set([...sanitizedSnippet.signals, ...(titleRes?.signals ?? [])])];
  return {
    hit: {
      ...hit,
      snippet: sanitizedSnippet.text,
      ...(titleRes ? { title: titleRes.text } : {}),
    },
    flagged: signals.length > 0,
    signals,
  };
}

async function sanitizeHitsWithAudit(
  ctx: PersonalAgentMetaToolContext,
  rawHits: readonly PersonalAgentHistoryHit[],
  toolName: 'history_search' | 'recall_unified',
): Promise<{ hits: PersonalAgentHistoryHit[]; flaggedInjectionCount: number }> {
  let flaggedInjectionCount = 0;
  const allSignals = new Set<string>();
  const hits = rawHits.map((h) => {
    const clean = sanitizeHitForModel(h);
    if (clean.flagged) {
      flaggedInjectionCount += 1;
      for (const s of clean.signals) allSignals.add(s);
    }
    return clean.hit;
  });
  if (flaggedInjectionCount > 0) {
    await appendAuditBestEffort(ctx, {
      action: 'security.injection_flagged',
      actorSource: 'agent',
      outcome: 'redacted',
      detail: { tool: toolName, count: flaggedInjectionCount, signals: [...allSignals] },
    });
  }
  return { hits, flaggedInjectionCount };
}

function serializeRecallMessage(msg: PersonalAgentMessage): {
  item: {
    messageId: string;
    createdAt: string;
    role: PersonalAgentMessage['role'];
    origin: string;
    title?: string;
    text: string;
    workerChatId?: string;
    artifacts?: Array<{ kind: string; title?: string; url?: string }>;
    links?: Array<{ label: string; url: string }>;
  };
  flagged: boolean;
  signals: string[];
} {
  const rawText = msg.text.trim();
  const maxChars = 1200;
  const clipped = rawText.length > maxChars ? `${rawText.slice(0, maxChars)}…` : rawText;
  const redacted = redactSensitiveSecrets(clipped);
  const sanitized = sanitizeRecalledTextForPrompt(redacted.text);
  const titleRes = msg.title ? sanitizeRecalledTextForPrompt(redactSensitiveSecrets(msg.title).text) : null;
  const signals = [...new Set([...sanitized.signals, ...(titleRes?.signals ?? [])])];
  return {
    item: {
      messageId: msg.id,
      createdAt: msg.createdAt,
      role: msg.role,
      origin: formatMessageOrigin(msg.source),
      ...(titleRes ? { title: titleRes.text } : {}),
      text: sanitized.text,
      ...(msg.source.workerChatId || msg.activeWorkerChatId
        ? { workerChatId: msg.source.workerChatId ?? msg.activeWorkerChatId ?? undefined }
        : {}),
      ...(msg.artifacts && msg.artifacts.length > 0
        ? { artifacts: msg.artifacts.slice(0, 4).map((a) => ({ kind: a.kind, title: a.title, url: a.url ?? a.previewUrl ?? a.downloadUrl })) }
        : {}),
      ...(msg.links && msg.links.length > 0
        ? { links: msg.links.slice(0, 4).map((l) => ({ label: l.label, url: l.url })) }
        : {}),
    },
    flagged: signals.length > 0,
    signals,
  };
}

export async function toolHistorySearch(
  ctx: PersonalAgentMetaToolContext,
  input: PersonalAgentHistorySearchOptions,
): Promise<MetaToolResult<{
  query: string;
  totalMatches: number;
  untrustedHistoricalData: true;
  flaggedInjectionCount: number;
  hits: PersonalAgentHistoryHit[];
}>> {
  const rawHits = await ctx.store.searchMessages(ctx.owner, input);
  const { hits, flaggedInjectionCount } = await sanitizeHitsWithAudit(ctx, rawHits, 'history_search');
  const label = input.query.trim() || input.platform || input.role || 'archive';
  return {
    data: {
      query: input.query,
      totalMatches: hits.length,
      untrustedHistoricalData: true,
      flaggedInjectionCount,
      hits,
    },
    toolCall: {
      name: 'history_search',
      summary: `${hits.length} match${hits.length === 1 ? '' : 'es'} for "${label.slice(0, 24)}"`,
      ok: true,
    },
  };
}

export async function toolHistoryRead(
  ctx: PersonalAgentMetaToolContext,
  input: {
    aroundMessageId?: string;
    beforeMessageId?: string;
    afterMessageId?: string;
    limit?: number;
  },
): Promise<MetaToolResult<{
  targetFound: boolean;
  untrustedHistoricalData: true;
  flaggedInjectionCount: number;
  messages: ReturnType<typeof serializeRecallMessage>['item'][];
  hasBefore: boolean;
  hasAfter: boolean;
  oldestMessageId: string | null;
  newestMessageId: string | null;
  totalMessages: number;
}>> {
  const safeLimit = Math.max(1, Math.min(20, Math.floor(input.limit ?? 8)));
  const finalize = async (
    rawMessages: PersonalAgentMessage[],
    meta: {
      targetFound: boolean;
      hasBefore: boolean;
      hasAfter: boolean;
      oldestMessageId: string | null;
      newestMessageId: string | null;
      totalMessages: number;
    },
  ) => {
    let flaggedInjectionCount = 0;
    const allSignals = new Set<string>();
    const messages = rawMessages.map((m) => {
      const clean = serializeRecallMessage(m);
      if (clean.flagged) {
        flaggedInjectionCount += 1;
        for (const s of clean.signals) allSignals.add(s);
      }
      return clean.item;
    });
    if (flaggedInjectionCount > 0) {
      await appendAuditBestEffort(ctx, {
        action: 'security.injection_flagged',
        actorSource: 'agent',
        outcome: 'redacted',
        detail: { tool: 'history_read', count: flaggedInjectionCount, signals: [...allSignals] },
      });
    }
    return {
      data: {
        ...meta,
        untrustedHistoricalData: true as const,
        flaggedInjectionCount,
        messages,
      },
      toolCall: {
        name: 'history_read',
        summary: meta.targetFound
          ? `Loaded ${messages.length} message${messages.length === 1 ? '' : 's'}`
          : 'Message not found',
        ok: meta.targetFound,
      },
    };
  };

  if (input.aroundMessageId?.trim()) {
    const radius = Math.max(1, Math.min(10, Math.ceil(safeLimit / 2)));
    const around = await ctx.store.listMessagesAround(ctx.owner, input.aroundMessageId.trim(), radius);
    return finalize(around.messages, {
      targetFound: around.targetFound,
      hasBefore: around.hasBefore,
      hasAfter: around.hasAfter,
      oldestMessageId: around.oldestMessageId,
      newestMessageId: around.newestMessageId,
      totalMessages: around.totalMessages,
    });
  }

  const page = await ctx.store.listMessagesPage(ctx.owner, {
    beforeId: input.beforeMessageId?.trim() || undefined,
    afterId: input.afterMessageId?.trim() || undefined,
    limit: safeLimit,
  });
  return finalize(page.messages, {
    targetFound: page.messages.length > 0,
    hasBefore: input.beforeMessageId ? page.hasMore : Boolean(input.afterMessageId && page.messages.length > 0) || page.hasMore,
    hasAfter: input.afterMessageId ? page.hasMore : Boolean(input.beforeMessageId && page.messages.length > 0),
    oldestMessageId: page.oldestMessageId,
    newestMessageId: page.newestMessageId,
    totalMessages: page.totalMessages,
  });
}

export async function toolRecallUnified(
  ctx: PersonalAgentMetaToolContext,
  input: {
    query: string;
    platform?: string;
    since?: string;
    until?: string;
    limit?: number;
  },
): Promise<MetaToolResult<PersonalAgentUnifiedRecallResult>> {
  const query = input.query.trim();
  const needle = query.toLowerCase();
  const limit = Math.max(1, Math.min(15, Math.floor(input.limit ?? 6)));

  const [allMemories, sessions, allCompactions, rawHits] = await Promise.all([
    ctx.store.listMemories(ctx.owner),
    needle ? ctx.sessions.searchSessions(ctx.owner, query) : ctx.sessions.listSessions(ctx.owner),
    ctx.store.listCompactions(ctx.owner),
    ctx.store.searchMessages(ctx.owner, {
      query,
      platform: input.platform,
      since: input.since,
      until: input.until,
      limit,
    }),
  ]);

  const matchedMemories = needle
    ? allMemories.filter((m) =>
        m.key.toLowerCase().includes(needle) || m.content.toLowerCase().includes(needle),
      )
    : allMemories.slice(0, 6);

  const matchedChapters = (needle
    ? allCompactions.filter((c) =>
        c.summary.toLowerCase().includes(needle) || (c.focus?.toLowerCase().includes(needle) ?? false),
      )
    : allCompactions
  ).slice(-4).map((c) => ({
    ...c,
    summary: sanitizeRecalledTextForPrompt(redactSensitiveSecrets(c.summary).text).text,
  }));

  const { hits: messages, flaggedInjectionCount } = await sanitizeHitsWithAudit(
    ctx,
    rawHits,
    'recall_unified',
  );

  const totalMatches = matchedMemories.length + sessions.length + matchedChapters.length + messages.length;
  return {
    data: {
      query,
      ...(input.platform ? { platform: input.platform } : {}),
      memories: matchedMemories.slice(0, 6),
      sessions: sessions.slice(0, 6),
      compactionChapters: matchedChapters,
      messages,
      flaggedInjectionCount,
    },
    toolCall: {
      name: 'recall_unified',
      summary: `${totalMatches} match${totalMatches === 1 ? '' : 'es'} across memory, sessions & archive`,
      ok: true,
    },
  };
}

export async function toolHistoryTimeline(
  ctx: PersonalAgentMetaToolContext,
  limit = 12,
): Promise<MetaToolResult<{
  totalMessages: number;
  archivedMessages: number;
  hotMessages: number;
  compactedThroughMessageId: string | null;
  compactedMessageCount: number;
  oldestTimestamp: string | null;
  newestTimestamp: string | null;
  chapters: PersonalAgentCompactionSummary[];
}>> {
  const [counts, profile, compactions, newestPage] = await Promise.all([
    ctx.store.countMessages(ctx.owner),
    ctx.store.getProfile(ctx.owner),
    ctx.store.listCompactions(ctx.owner),
    ctx.store.listMessagesPage(ctx.owner, { limit: 1 }),
  ]);
  const all = counts.total > 1 ? await ctx.store.listAllMessages(ctx.owner) : newestPage.messages;
  const oldestTimestamp = all[0]?.createdAt ?? newestPage.messages[0]?.createdAt ?? null;
  const newestTimestamp = all[all.length - 1]?.createdAt ?? newestPage.messages[0]?.createdAt ?? null;
  const safeLimit = Math.max(1, Math.min(30, Math.floor(limit)));
  const chapters = compactions.slice(-safeLimit);
  return {
    data: {
      totalMessages: counts.total,
      archivedMessages: counts.archived,
      hotMessages: counts.hot,
      compactedThroughMessageId: profile.compactedThroughMessageId ?? null,
      compactedMessageCount: profile.compactedMessageCount ?? 0,
      oldestTimestamp,
      newestTimestamp,
      chapters,
    },
    toolCall: {
      name: 'history_timeline',
      summary: `${counts.total} msgs · ${chapters.length} chapter${chapters.length === 1 ? '' : 's'}`,
      ok: true,
    },
  };
}
