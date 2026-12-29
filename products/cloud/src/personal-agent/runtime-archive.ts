import type {
  PersonalAgentCompactResult,
  PersonalAgentContextStatus,
  PersonalAgentExportResult,
  PersonalAgentMessage,
  PersonalAgentProfile,
  PersonalAgentStateSnapshot,
} from '../../shared/personal-agent.ts';
import { estimateTokens } from './archive-search.ts';
import type { OdiArchiveContextInfo } from './brain.ts';
import { selectCompactionBatch, synthesizeCompaction } from './compaction.ts';
import { redactMessageForExport, redactSensitiveSecrets } from './security.ts';
import {
  DEFAULT_STATE_MESSAGE_PAGE_SIZE,
  type PersonalAgentBrainPort,
  type PersonalAgentExportOptions,
  type PersonalAgentOwner,
  type PersonalAgentRuntimeAuditEvent,
  type PersonalAgentStorePort,
} from './types.ts';

export type RuntimeSharedControllerDeps = {
  store: PersonalAgentStorePort;
  withOwnerTurnLock: <T>(owner: PersonalAgentOwner, fn: () => Promise<T>) => Promise<T>;
  buildState: (
    owner: PersonalAgentOwner,
    options?: { locked?: boolean; locale?: string },
  ) => Promise<PersonalAgentStateSnapshot>;
  appendAuditBestEffort: (
    owner: PersonalAgentOwner,
    entry: Omit<PersonalAgentRuntimeAuditEvent, 'id' | 'createdAt'>,
  ) => Promise<PersonalAgentRuntimeAuditEvent | null>;
};

export type RuntimeArchiveControllerDeps = RuntimeSharedControllerDeps & {
  brain?: PersonalAgentBrainPort;
  cloudMode: boolean;
  defaultRetentionDays: number;
  archivePurgeIntervalMs: number;
  ownerKey: (owner: PersonalAgentOwner) => string;
};

export function createRuntimeArchiveController(deps: RuntimeArchiveControllerDeps) {
  const autoCompactingOwners = new Map<string, Promise<void>>();
  let maintenanceTimer: ReturnType<typeof setInterval> | null = null;
  let maintenanceInFlight = false;

  async function buildArchiveContextInfo(
    owner: PersonalAgentOwner,
    profile: PersonalAgentProfile,
    uncompactedCount: number,
    compactedCount: number,
  ): Promise<OdiArchiveContextInfo> {
    const [counts, compactions] = await Promise.all([
      deps.store.countMessages(owner),
      deps.store.listCompactions(owner),
    ]);
    return {
      totalMessages: counts.total,
      archivedMessages: counts.archived,
      compactedCount: Math.max(profile.compactedMessageCount ?? 0, compactedCount),
      compactionChapters: compactions.length,
      uncompactedCount,
      lastCompactedAt: profile.lastCompactedAt ?? compactions.at(-1)?.createdAt ?? null,
    };
  }

  async function commitCompactionLocked(params: {
    owner: PersonalAgentOwner;
    expectedWatermark: string | null;
    batch: readonly PersonalAgentMessage[];
    synthesized: Awaited<ReturnType<typeof synthesizeCompaction>>;
    trigger: 'auto' | 'manual';
    focus?: string;
    sourceLabel?: string;
  }) {
    const { owner, expectedWatermark, batch, synthesized, trigger, focus, sourceLabel } = params;
    const latestProfile = await deps.store.getProfile(owner);
    const currentWatermark = latestProfile.compactedThroughMessageId ?? null;
    if (trigger === 'auto' && currentWatermark !== expectedWatermark) {
      return null;
    }
    const lastMsg = batch[batch.length - 1]!;
    const firstMsg = batch[0]!;
    const chapter = await deps.store.appendCompaction(owner, {
      summary: synthesized.chapterSummary,
      coveredCount: batch.length,
      fromMessageId: firstMsg.id,
      toMessageId: lastMsg.id,
      fromCreatedAt: firstMsg.createdAt,
      toCreatedAt: lastMsg.createdAt,
      mode: synthesized.mode,
      trigger,
      ...(focus?.trim() ? { focus: focus.trim().slice(0, 120) } : {}),
    });

    let promotedMemories = 0;
    for (const mem of synthesized.memoriesToSave) {
      try {
        const scrubbed = redactSensitiveSecrets(mem.content);
        await deps.store.upsertMemory(owner, {
          scope: mem.scope,
          key: mem.key,
          content: scrubbed.text,
          origin: 'auto',
          sourceLabel: sourceLabel ?? 'Auto compaction',
        });
        promotedMemories += 1;
      } catch (err) {
        // fail-open: never fail compaction if white-box memory budget is full
        void err;
      }
    }

    const nowIso = new Date().toISOString();
    await deps.store.updateProfile(owner, {
      compactedDigest: synthesized.rollingSummary,
      compactedThroughMessageId: lastMsg.id,
      compactedMessageCount: (latestProfile.compactedMessageCount ?? 0) + batch.length,
      compactionCount: (latestProfile.compactionCount ?? 0) + 1,
      lastCompactedAt: nowIso,
    });

    await deps.store.upsertActivity(owner, {
      kind: 'memory',
      title: 'Compacted context',
      summary: `${batch.length} messages folded (${synthesized.mode}${promotedMemories > 0 ? `, ${promotedMemories} notes saved` : ''})`,
      status: 'completed',
    });

    await deps.appendAuditBestEffort(owner, {
      action: 'context.compact',
      actorSource: trigger === 'manual' ? 'web' : 'system',
      targetId: chapter.id,
      outcome: synthesized.redactedSecretKinds.length > 0 ? 'redacted' : 'allowed',
      detail: {
        coveredCount: batch.length,
        mode: synthesized.mode,
        trigger,
        promotedMemories,
        ...(focus?.trim() ? { focus: focus.trim().slice(0, 80) } : {}),
      },
    });

    if (synthesized.redactedSecretKinds.length > 0) {
      await deps.appendAuditBestEffort(owner, {
        action: 'security.secret_redacted',
        actorSource: 'system',
        targetId: chapter.id,
        outcome: 'redacted',
        detail: { surface: 'compaction', kinds: synthesized.redactedSecretKinds },
      });
    }

    try {
      await deps.brain?.resetSession?.(owner);
    } catch (err) {
      // fail-open: session reset is strictly best-effort
      void err;
    }

    return { chapter, promotedMemories };
  }

  async function runCompactionCore(
    owner: PersonalAgentOwner,
    opts?: { trigger?: 'auto' | 'manual'; focus?: string; keepRecent?: number; model?: string },
  ): Promise<Omit<PersonalAgentCompactResult, 'state'>> {
    const trigger = opts?.trigger ?? 'manual';
    const [profile, memories] = await Promise.all([
      deps.store.getProfile(owner),
      deps.store.listMemories(owner),
    ]);
    const { uncompacted } = await deps.store.listUncompactedMessages(
      owner,
      profile.compactedThroughMessageId,
      400,
    );
    const selected = selectCompactionBatch(uncompacted, null, {
      trigger,
      keepRecent: opts?.keepRecent,
    });
    if (!selected) {
      return {
        compacted: false,
        coveredCount: 0,
        mode: 'none',
        trigger,
        promotedMemories: 0,
        summary: profile.compactedDigest,
        chapter: null,
      };
    }
    const synthesized = await synthesizeCompaction({
      owner,
      brain: deps.brain,
      existingDigest: profile.compactedDigest,
      batch: selected.batch,
      existingMemories: memories,
      focus: opts?.focus,
      model: opts?.model,
    });
    const committed = await commitCompactionLocked({
      owner,
      expectedWatermark: profile.compactedThroughMessageId ?? null,
      batch: selected.batch,
      synthesized,
      trigger,
      focus: opts?.focus,
      sourceLabel: trigger === 'manual' ? 'Manual compact' : 'Auto compaction',
    });
    if (!committed) {
      return {
        compacted: false,
        coveredCount: 0,
        mode: 'none',
        trigger,
        promotedMemories: 0,
        summary: (await deps.store.getProfile(owner)).compactedDigest,
        chapter: null,
      };
    }
    return {
      compacted: true,
      coveredCount: selected.batch.length,
      mode: synthesized.mode,
      trigger,
      promotedMemories: committed.promotedMemories,
      summary: synthesized.rollingSummary,
      chapter: committed.chapter,
    };
  }

  async function compactNow(
    owner: PersonalAgentOwner,
    opts?: { trigger?: 'auto' | 'manual'; focus?: string; keepRecent?: number; model?: string; locked?: boolean; locale?: string },
  ): Promise<PersonalAgentCompactResult> {
    if (opts?.locked) {
      const res = await runCompactionCore(owner, opts);
      const state = await deps.buildState(owner, { locked: true, locale: opts?.locale });
      return { ...res, state };
    }
    return deps.withOwnerTurnLock(owner, async () => {
      const res = await runCompactionCore(owner, opts);
      const state = await deps.buildState(owner, { locked: true, locale: opts?.locale });
      return { ...res, state };
    });
  }

  function scheduleAutoCompaction(owner: PersonalAgentOwner, model?: string): void {
    const key = deps.ownerKey(owner);
    if (autoCompactingOwners.has(key)) return;
    const runAutoCompactionBody = async () => {
      const [profile, memories] = await Promise.all([
        deps.store.getProfile(owner),
        deps.store.listMemories(owner),
      ]);
      const { uncompacted } = await deps.store.listUncompactedMessages(
        owner,
        profile.compactedThroughMessageId,
        400,
      );
      const selected = selectCompactionBatch(uncompacted, null, {
        trigger: 'auto',
      });
      if (!selected) return;

      // Run LLM synthesis outside the turn lock so user replies stay snappy.
      const synthesized = await synthesizeCompaction({
        owner,
        brain: deps.brain,
        existingDigest: profile.compactedDigest,
        batch: selected.batch,
        existingMemories: memories,
        model,
      });

      await deps.withOwnerTurnLock(owner, async () => {
        await commitCompactionLocked({
          owner,
          expectedWatermark: profile.compactedThroughMessageId ?? null,
          batch: selected.batch,
          synthesized,
          trigger: 'auto',
          sourceLabel: 'Auto compaction',
        });
      });
    };
    const job = (async () => {
      if (deps.store.tryWithCompactionLock) {
        await deps.store.tryWithCompactionLock(owner, runAutoCompactionBody);
      } else {
        await runAutoCompactionBody();
      }
    })()
      .catch((err) => {
        console.warn('[personal-agent] Auto compaction failed:', err instanceof Error ? err.message : err);
      })
      .finally(() => {
        if (autoCompactingOwners.get(key) === job) {
          autoCompactingOwners.delete(key);
        }
      });
    autoCompactingOwners.set(key, job);
  }

  async function waitForIdleCompactions(): Promise<void> {
    while (autoCompactingOwners.size > 0) {
      await Promise.allSettled(autoCompactingOwners.values());
    }
  }

  async function listCompactions(owner: PersonalAgentOwner) {
    const [compactions, profile, counts] = await Promise.all([
      deps.store.listCompactions(owner),
      deps.store.getProfile(owner),
      deps.store.countMessages(owner),
    ]);
    const { compactedCount, uncompacted } = await deps.store.listUncompactedMessages(
      owner,
      profile.compactedThroughMessageId,
      200,
    );
    const contextStatus: PersonalAgentContextStatus = {
      totalMessages: counts.total,
      archivedMessages: counts.archived,
      activeWindowMessages: Math.min(counts.total, DEFAULT_STATE_MESSAGE_PAGE_SIZE),
      uncompactedMessages: uncompacted.length,
      compactedThroughMessageId: profile.compactedThroughMessageId ?? null,
      compactedMessageCount: Math.max(profile.compactedMessageCount ?? 0, compactedCount),
      compactionCount: profile.compactionCount ?? compactions.length,
      lastCompactedAt: profile.lastCompactedAt ?? compactions.at(-1)?.createdAt ?? null,
      hasMoreOlderMessages: counts.total > DEFAULT_STATE_MESSAGE_PAGE_SIZE,
      estimatedActiveTokens: estimateTokens(
        (profile.compactedDigest ?? '') + '\n' + uncompacted.slice(-28).map((m) => m.text).join('\n'),
      ),
      latestCompaction: compactions.at(-1) ?? null,
    };
    return {
      compactions,
      compactedDigest: profile.compactedDigest,
      contextStatus,
    };
  }

  async function purgeExpiredArchive(
    owner: PersonalAgentOwner,
    opts?: {
      retentionDays?: number;
      now?: Date;
      actorSource?: PersonalAgentRuntimeAuditEvent['actorSource'];
    },
  ): Promise<{ purgedCount: number; cutoffIso: string; retentionDays: number }> {
    const retentionDays = Math.max(1, Math.floor(opts?.retentionDays ?? deps.defaultRetentionDays));
    const now = opts?.now ?? new Date();
    const cutoffIso = new Date(now.getTime() - retentionDays * 86_400_000).toISOString();
    return deps.withOwnerTurnLock(owner, async () => {
      const purgedCount = deps.store.purgeExpiredMessages
        ? await deps.store.purgeExpiredMessages(owner, cutoffIso)
        : 0;
      await deps.appendAuditBestEffort(owner, {
        action: 'archive.ttl_purge',
        actorSource: opts?.actorSource ?? 'system',
        outcome: 'allowed',
        detail: {
          retentionDays,
          cutoffIso,
          purgedCount,
        },
      });
      return { purgedCount, cutoffIso, retentionDays };
    });
  }

  async function exportMessages(
    owner: PersonalAgentOwner,
    opts?: PersonalAgentExportOptions & {
      redactSecrets?: boolean;
      actorSource?: PersonalAgentRuntimeAuditEvent['actorSource'];
    },
  ): Promise<PersonalAgentExportResult> {
    // Cloud mode unconditionally enforces secret redaction regardless of caller flags.
    const shouldRedact = deps.cloudMode ? true : opts?.redactSecrets !== false;
    const exported = await deps.store.exportMessages(owner, opts);
    let redactedTotal = 0;
    const redactedKinds = new Set<string>();
    const messages = shouldRedact
      ? exported.messages.map((msg) => {
          const res = redactMessageForExport(msg);
          redactedTotal += res.redactedCount;
          for (const k of res.kinds) redactedKinds.add(k);
          return res.message;
        })
      : exported.messages;

    await deps.appendAuditBestEffort(owner, {
      action: 'archive.export',
      actorSource: opts?.actorSource ?? 'web',
      outcome: redactedTotal > 0 ? 'redacted' : 'allowed',
      detail: {
        returnedCount: messages.length,
        totalMessages: exported.totalMessages,
        redactedSecrets: shouldRedact,
        redactedCount: redactedTotal,
        ...(opts?.platform ? { platform: opts.platform } : {}),
      },
    });
    if (redactedTotal > 0) {
      await deps.appendAuditBestEffort(owner, {
        action: 'security.secret_redacted',
        actorSource: 'system',
        outcome: 'redacted',
        detail: { surface: 'export', count: redactedTotal, kinds: Array.from(redactedKinds) },
      });
    }

    return {
      exportedAt: new Date().toISOString(),
      totalMessages: exported.totalMessages,
      returnedCount: messages.length,
      hasMore: exported.hasMore,
      nextAfterMessageId: exported.nextAfterMessageId,
      redactedSecrets: shouldRedact,
      messages,
    };
  }

  async function purgeAllExpiredArchives(
    opts?: number | {
      retentionDays?: number;
      now?: Date;
      actorSource?: PersonalAgentRuntimeAuditEvent['actorSource'];
    },
  ): Promise<{
    acquired: boolean;
    purgedCount: number;
    affectedOwners: number;
    cutoffIso: string;
    retentionDays: number;
  }> {
    const normalized = typeof opts === 'number' ? { retentionDays: opts } : opts;
    const retentionDays = Math.max(1, Math.floor(normalized?.retentionDays ?? deps.defaultRetentionDays));
    const now = normalized?.now ?? new Date();
    const cutoffIso = new Date(now.getTime() - retentionDays * 86_400_000).toISOString();
    if (!deps.store.purgeAllExpiredMessages) {
      return { acquired: false, purgedCount: 0, affectedOwners: 0, cutoffIso, retentionDays };
    }
    const res = await deps.store.purgeAllExpiredMessages(cutoffIso, {
      retentionDays,
      actorSource: normalized?.actorSource ?? 'system',
    });
    return {
      acquired: res.acquired,
      purgedCount: res.purgedCount,
      affectedOwners: res.affectedOwners,
      cutoffIso,
      retentionDays,
    };
  }

  function startArchiveMaintenance(intervalMs = deps.archivePurgeIntervalMs): void {
    if (maintenanceTimer || !deps.store.purgeAllExpiredMessages) return;
    const safeIntervalMs = Math.max(100, Math.floor(intervalMs));
    maintenanceTimer = setInterval(() => {
      if (maintenanceInFlight) return;
      maintenanceInFlight = true;
      void purgeAllExpiredArchives({ actorSource: 'system' })
        .catch((err) => {
          console.warn(
            '[personal-agent] Archive TTL maintenance purge failed:',
            err instanceof Error ? err.message : err,
          );
        })
        .finally(() => {
          maintenanceInFlight = false;
        });
    }, safeIntervalMs);
    maintenanceTimer.unref?.();
  }

  function stopArchiveMaintenance(): void {
    if (maintenanceTimer) {
      clearInterval(maintenanceTimer);
      maintenanceTimer = null;
    }
  }

  function isArchiveMaintenanceRunning(): boolean {
    return Boolean(maintenanceTimer);
  }

  return {
    buildArchiveContextInfo,
    runCompactionCore,
    compactNow,
    scheduleAutoCompaction,
    waitForIdleCompactions,
    listCompactions,
    purgeExpiredArchive,
    purgeAllExpiredArchives,
    startArchiveMaintenance,
    stopArchiveMaintenance,
    isArchiveMaintenanceRunning,
    exportMessages,
  };
}
