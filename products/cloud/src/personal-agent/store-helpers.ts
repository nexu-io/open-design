/**
 * Shared validation, normalization, and budget helpers for in-memory and
 * PostgreSQL Personal Agent stores.
 */
import { createHash } from 'node:crypto';
import {
  DEFAULT_PERSONAL_AGENT_NAME,
  DEFAULT_PERSONAL_AGENT_PERSONA,
  resolvePersonalAgentIdentity,
  type PersonalAgentBriefFeedback,
  type PersonalAgentMemoryItem,
  type PersonalAgentMemoryScope,
  type PersonalAgentMessage,
  type PersonalAgentProfile,
} from '../../shared/personal-agent.ts';
import { CloudError } from '../contracts/errors.ts';
import {
  MAX_ARCHIVE_EXPORT_MESSAGES,
  MAX_PERSONAL_AGENT_MESSAGES,
  MAX_PERSONAL_AGENT_SCHEDULES,
  MAX_USER_PROFILE_CHARS,
  MAX_WORKING_MEMORY_CHARS,
  type PersonalAgentBriefPreferences,
  type PersonalAgentMessageCounts,
  type PersonalAgentProfileInternalPatch,
} from './types.ts';

export function createDefaultPersonalAgentProfile(): PersonalAgentProfile {
  return {
    name: DEFAULT_PERSONAL_AGENT_NAME,
    nameCustomized: false,
    activeWorkerChatId: null,
    compactedDigest: null,
    compactedThroughMessageId: null,
    compactedMessageCount: 0,
    compactionCount: 0,
    lastCompactedAt: null,
    paused: false,
    persona: DEFAULT_PERSONAL_AGENT_PERSONA,
    proactivePushEnabled: true,
    updatedAt: new Date().toISOString(),
  };
}

export function buildNormalizedProfilePatch(
  current: PersonalAgentProfile,
  patch: PersonalAgentProfileInternalPatch,
): {
  name: string;
  nameCustomized: boolean;
  persona: string;
  activeWorkerChatId?: string | null;
  compactedDigest?: string | null;
  compactedThroughMessageId?: string | null;
  compactedMessageCount?: number;
  compactionCount?: number;
  lastCompactedAt?: string | null;
  paused?: boolean;
  proactivePushEnabled?: boolean;
} {
  const rawName = patch.name === undefined
    ? current.name
    : patch.name.trim().slice(0, 60) || DEFAULT_PERSONAL_AGENT_NAME;
  const nameCustomized = patch.name === undefined
    ? Boolean(current.nameCustomized)
    : Boolean(patch.name.trim());
  const rawPersona = patch.persona === undefined
    ? current.persona ?? DEFAULT_PERSONAL_AGENT_PERSONA
    : patch.persona.trim().slice(0, 2000);
  const identity = resolvePersonalAgentIdentity(
    { name: rawName, nameCustomized, persona: rawPersona },
    current.name,
  );

  return {
    name: identity.name,
    nameCustomized,
    persona: identity.persona,
    ...(patch.activeWorkerChatId !== undefined
      ? { activeWorkerChatId: patch.activeWorkerChatId ? patch.activeWorkerChatId.trim() : null }
      : {}),
    ...(patch.compactedDigest !== undefined ? { compactedDigest: patch.compactedDigest } : {}),
    ...(patch.compactedThroughMessageId !== undefined
      ? { compactedThroughMessageId: patch.compactedThroughMessageId ? patch.compactedThroughMessageId.trim() : null }
      : {}),
    ...(patch.compactedMessageCount !== undefined
      ? { compactedMessageCount: Math.max(0, Math.floor(patch.compactedMessageCount)) }
      : {}),
    ...(patch.compactionCount !== undefined
      ? { compactionCount: Math.max(0, Math.floor(patch.compactionCount)) }
      : {}),
    ...(patch.lastCompactedAt !== undefined ? { lastCompactedAt: patch.lastCompactedAt } : {}),
    ...(patch.paused !== undefined ? { paused: Boolean(patch.paused) } : {}),
    ...(patch.proactivePushEnabled !== undefined
      ? { proactivePushEnabled: Boolean(patch.proactivePushEnabled) }
      : {}),
  };
}

export function computeMessageCounts(total: number): PersonalAgentMessageCounts {
  const hot = Math.min(total, MAX_PERSONAL_AGENT_MESSAGES);
  return { total, hot, archived: Math.max(0, total - hot) };
}

export function normalizeMessagesPageLimit(limit?: number): number {
  const rawLimit = typeof limit === 'number' && Number.isFinite(limit) ? Math.floor(limit) : 80;
  return Math.max(1, Math.min(200, rawLimit));
}

export function normalizeExportLimit(limit?: number): number {
  const rawLimit = typeof limit === 'number' && Number.isFinite(limit) ? Math.floor(limit) : 1000;
  return Math.max(1, Math.min(MAX_ARCHIVE_EXPORT_MESSAGES, rawLimit));
}

export function parseCutoffTimestampMs(olderThanIso: string): number {
  const cutoffMs = Date.parse(olderThanIso);
  if (Number.isNaN(cutoffMs)) {
    throw new CloudError('INVALID_ARGUMENT', 'olderThanIso must be a valid ISO-8601 timestamp.', { status: 400 });
  }
  return cutoffMs;
}

export function computeToggledReactions(
  existingReactions: PersonalAgentMessage['reactions'],
  rawEmoji: string,
  by: 'user' | 'assistant',
): PersonalAgentMessage['reactions'] {
  const emoji = rawEmoji.trim();
  if (!emoji || emoji.length > 16) {
    throw new CloudError('INVALID_ARGUMENT', 'A valid reaction emoji is required.', { status: 400 });
  }
  const existing = Array.isArray(existingReactions) ? [...existingReactions] : [];
  const matchIndex = existing.findIndex((item) => item.emoji === emoji && item.by === by);
  if (matchIndex >= 0) {
    existing.splice(matchIndex, 1);
  } else {
    existing.push({ emoji, by, createdAt: new Date().toISOString() });
    if (existing.length > 8) existing.splice(0, existing.length - 8);
  }
  return existing.length > 0 ? existing : undefined;
}

export function validateAndCheckMemoryBudget(
  items: readonly PersonalAgentMemoryItem[],
  input: { scope: PersonalAgentMemoryScope; key: string; content: string },
): {
  key: string;
  keyLower: string;
  content: string;
  existing?: PersonalAgentMemoryItem;
  existingIdx: number;
} {
  const key = input.key.trim().slice(0, 80);
  const content = input.content.trim();
  if (!key) throw new CloudError('INVALID_ARGUMENT', 'Memory key is required.', { status: 400 });
  if (!content) throw new CloudError('INVALID_ARGUMENT', 'Memory content is required.', { status: 400 });

  const keyLower = key.toLowerCase();
  const existingIdx = items.findIndex(
    (m) => m.scope === input.scope && m.key.toLowerCase() === keyLower,
  );
  const existing = existingIdx >= 0 ? items[existingIdx] : undefined;
  const limit = input.scope === 'user_profile' ? MAX_USER_PROFILE_CHARS : MAX_WORKING_MEMORY_CHARS;
  const otherUsed = items.reduce((sum, item) => {
    if (item.scope !== input.scope || item.id === existing?.id) return sum;
    return sum + item.key.length + item.content.length;
  }, 0);
  const nextUsed = otherUsed + key.length + content.length;
  if (nextUsed > limit) {
    const scopeLabel = input.scope === 'user_profile' ? 'About you' : 'Working notes';
    throw new CloudError(
      'INVALID_ARGUMENT',
      `${scopeLabel} memory exceeds the ${limit}-character budget (${nextUsed}/${limit}). Remove or shorten an existing note first.`,
      { status: 400 },
    );
  }
  return { key, keyLower, content, existing, existingIdx };
}

export function assertScheduleCapacity(currentCount: number): void {
  if (currentCount >= MAX_PERSONAL_AGENT_SCHEDULES) {
    throw new CloudError(
      'INVALID_ARGUMENT',
      `You can keep up to ${MAX_PERSONAL_AGENT_SCHEDULES} follow-up routines. Remove one before adding another.`,
      { status: 400 },
    );
  }
}

export function applyBriefFeedbackToPrefs(
  prefs: PersonalAgentBriefPreferences,
  briefId: string,
  feedback: PersonalAgentBriefFeedback,
): PersonalAgentBriefPreferences {
  const dismissedIds = [...prefs.dismissedIds];
  const nextFeedback = { ...prefs.feedback };
  if (feedback === 'dismiss') {
    if (!dismissedIds.includes(briefId)) {
      dismissedIds.push(briefId);
      if (dismissedIds.length > 200) {
        dismissedIds.splice(0, dismissedIds.length - 200);
      }
    }
  } else {
    nextFeedback[briefId] = feedback;
  }
  return { dismissedIds, feedback: nextFeedback };
}

/**
 * Derives a deterministic pair of signed 32-bit integers for PostgreSQL
 * `pg_advisory_lock(int4, int4)` / `pg_try_advisory_lock(int4, int4)` calls.
 */
export function derivePgAdvisoryLockKeys(namespace: string, resourceKey: string): [number, number] {
  const digest = createHash('sha256').update(`${namespace}\0${resourceKey}`).digest();
  return [digest.readInt32BE(0), digest.readInt32BE(4)];
}

export const DEFAULT_PG_ADVISORY_LOCK_WAIT_MS = 60_000;
export const DEFAULT_PG_ADVISORY_LOCK_RETRY_MIN_MS = 15;
export const DEFAULT_PG_ADVISORY_LOCK_RETRY_MAX_MS = 100;

/**
 * Computes a bounded exponential backoff delay with jitter for polling
 * `pg_try_advisory_lock` without holding a pooled client while waiting.
 */
export function computePgLockRetryDelayMs(
  attempt: number,
  minMs = DEFAULT_PG_ADVISORY_LOCK_RETRY_MIN_MS,
  maxMs = DEFAULT_PG_ADVISORY_LOCK_RETRY_MAX_MS,
  random: () => number = Math.random,
): number {
  const safeMin = Math.max(1, minMs);
  const safeMax = Math.max(safeMin, maxMs);
  const expCap = Math.min(safeMax, safeMin * Math.pow(1.5, Math.max(0, attempt)));
  const span = expCap - safeMin;
  const jitter = Math.max(0, Math.min(1, random()));
  return Math.round(safeMin + span * jitter);
}
