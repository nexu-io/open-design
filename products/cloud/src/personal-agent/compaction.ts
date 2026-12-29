/**
 * Rolling LLM compaction engine for Odi's unified single-thread timeline.
 *
 * Eliminates the 15-200 message blind spot by tracking a
 * `compactedThroughMessageId` watermark and rolling older turns into a
 * structured summary plus durable white-box memories, with a clean extractive
 * fallback when no LLM driver is available.
 */
import type {
  PersonalAgentMemoryItem,
  PersonalAgentMemoryScope,
  PersonalAgentMessage,
} from '../../shared/personal-agent.ts';
import { formatMessageOrigin } from './archive-search.ts';
import { redactSensitiveSecrets } from './security.ts';
import {
  MAX_COMPACTED_DIGEST_CHARS,
  type PersonalAgentBrainPort,
  type PersonalAgentOwner,
} from './types.ts';

export const ACTIVE_VERBATIM_WINDOW = 16;
export const MAX_UNCOMPACTED_WINDOW = 28;
export const AUTO_COMPACT_EXCESS_MESSAGES = 12;
export const AUTO_COMPACT_EXCESS_CHARS = 9000;
export const MANUAL_KEEP_RECENT = 6;
export const MAX_CHAPTER_SUMMARY_CHARS = 600;
export const MAX_AUTO_PROMOTED_MEMORIES = 3;

const MAX_TRANSCRIPT_INPUT_CHARS = 24_000;

export type CompactionCandidateMemory = {
  scope: PersonalAgentMemoryScope;
  key: string;
  content: string;
};

export type CompactionBatch = {
  batch: PersonalAgentMessage[];
  remainingCount: number;
};

export type SynthesizedCompaction = {
  rollingSummary: string;
  chapterSummary: string;
  memoriesToSave: CompactionCandidateMemory[];
  mode: 'llm' | 'extractive';
  redactedSecretKinds: string[];
};

/**
 * Slices all chronological messages into compacted count and uncompacted tail
 * using `compactedThroughMessageId` as the watermark.
 */
export function sliceUncompactedMessages(
  allMessages: readonly PersonalAgentMessage[],
  compactedThroughMessageId?: string | null,
): { compactedCount: number; uncompacted: PersonalAgentMessage[] } {
  const watermark = compactedThroughMessageId?.trim();
  if (!watermark) {
    return { compactedCount: 0, uncompacted: [...allMessages] };
  }
  const idx = allMessages.findIndex((m) => m.id === watermark);
  if (idx < 0) {
    return { compactedCount: 0, uncompacted: [...allMessages] };
  }
  return {
    compactedCount: idx + 1,
    uncompacted: allMessages.slice(idx + 1),
  };
}

/**
 * Selects the oldest uncompacted batch eligible for compaction, or `null` when
 * nothing needs compaction yet.
 */
export function selectCompactionBatch(
  allMessages: readonly PersonalAgentMessage[],
  compactedThroughMessageId: string | null | undefined,
  opts: { trigger: 'auto' | 'manual'; keepRecent?: number },
): CompactionBatch | null {
  const { uncompacted } = sliceUncompactedMessages(allMessages, compactedThroughMessageId);
  if (uncompacted.length === 0) return null;

  if (opts.trigger === 'auto') {
    const keepRecent = Math.max(2, opts.keepRecent ?? ACTIVE_VERBATIM_WINDOW);
    const excessCount = uncompacted.length - keepRecent;
    if (excessCount <= 0) return null;
    const batch = uncompacted.slice(0, excessCount);
    const batchChars = batch.reduce((sum, m) => sum + m.text.length + (m.title?.length ?? 0), 0);
    if (batch.length >= AUTO_COMPACT_EXCESS_MESSAGES || (batch.length >= 4 && batchChars >= AUTO_COMPACT_EXCESS_CHARS)) {
      return { batch, remainingCount: uncompacted.length - batch.length };
    }
    return null;
  }

  // Manual trigger: require at least 2 uncompacted messages so there is something meaningful to fold.
  if (uncompacted.length < 2) return null;
  const defaultKeep = uncompacted.length > MANUAL_KEEP_RECENT
    ? MANUAL_KEEP_RECENT
    : Math.floor(uncompacted.length / 2);
  const keepRecent = Math.max(0, Math.min(uncompacted.length - 1, opts.keepRecent ?? defaultKeep));
  const batchLen = uncompacted.length - keepRecent;
  if (batchLen <= 0) return null;
  return {
    batch: uncompacted.slice(0, batchLen),
    remainingCount: keepRecent,
  };
}

function trimToNewestLines(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const tail = trimmed.slice(trimmed.length - maxChars);
  const newlineIdx = tail.indexOf('\n');
  if (newlineIdx >= 0 && newlineIdx < Math.floor(maxChars * 0.35)) {
    return tail.slice(newlineIdx + 1).trim();
  }
  return tail.trim();
}

function compactSingleMessageLine(msg: PersonalAgentMessage): string {
  const datePart = msg.createdAt ? msg.createdAt.slice(0, 16).replace('T', ' ') : '';
  const origin = formatMessageOrigin(msg.source);
  const roleLabel = msg.role === 'user' ? 'User' : msg.role === 'event' ? 'Event' : 'Assistant';
  const titlePart = msg.title ? `${msg.title}: ` : '';
  const body = msg.text.replace(/\s+/g, ' ').trim().slice(0, 180);
  const extras: string[] = [];
  for (const art of (msg.artifacts ?? []).slice(0, 2)) {
    if (art.title) extras.push(`artifact="${art.title}"`);
  }
  for (const link of (msg.links ?? []).slice(0, 2)) {
    if (link.url && !link.internalPath?.startsWith('/agent/')) {
      extras.push(`${link.label}: ${link.url}`);
    }
  }
  const extraPart = extras.length > 0 ? ` [${extras.join(', ')}]` : '';
  return `- [${datePart} · ${origin} · ${roleLabel}] ${titlePart}${body}${extraPart}`.trim();
}

/**
 * Deterministic structured extractive compaction used when no LLM is configured
 * or when the LLM request fails. Always preserves the newest lines up to
 * `MAX_COMPACTED_DIGEST_CHARS`.
 */
export function buildExtractiveCompaction(
  existingDigest: string | null | undefined,
  batch: readonly PersonalAgentMessage[],
  focus?: string,
): { rollingSummary: string; chapterSummary: string } {
  const header = focus?.trim() ? `Focus: ${focus.trim().slice(0, 80)}\n` : '';
  const lines = batch.map(compactSingleMessageLine).filter(Boolean);
  const rawChapter = `${header}${lines.join('\n')}`.trim();
  const chapterSummary = rawChapter.length > MAX_CHAPTER_SUMMARY_CHARS
    ? `${rawChapter.slice(0, MAX_CHAPTER_SUMMARY_CHARS - 1).trim()}…`
    : rawChapter;

  const combinedParts: string[] = [];
  if (existingDigest?.trim()) combinedParts.push(existingDigest.trim());
  if (chapterSummary) combinedParts.push(chapterSummary);
  const rollingSummary = trimToNewestLines(combinedParts.join('\n\n'), MAX_COMPACTED_DIGEST_CHARS);

  return { rollingSummary, chapterSummary };
}

function formatBatchForPrompt(batch: readonly PersonalAgentMessage[]): string {
  const lines: string[] = [];
  let totalChars = 0;
  for (const msg of batch) {
    const datePart = msg.createdAt ? msg.createdAt.slice(0, 19).replace('T', ' ') : '';
    const origin = formatMessageOrigin(msg.source);
    const titlePart = msg.title ? ` (${msg.title})` : '';
    const body = msg.text.replace(/\s+/g, ' ').trim().slice(0, 900);
    const artifacts = (msg.artifacts ?? [])
      .slice(0, 4)
      .map((a) => `${a.kind}${a.title ? `:${a.title}` : ''}${a.url ? `(${a.url})` : ''}`)
      .join(', ');
    const links = (msg.links ?? [])
      .slice(0, 4)
      .map((l) => `${l.label}:${l.url}`)
      .join(', ');
    const entry = [
      `[${datePart} | ${origin} | ${msg.role}${titlePart}]`,
      body,
      artifacts ? `Artifacts: ${artifacts}` : '',
      links ? `Links: ${links}` : '',
    ].filter(Boolean).join('\n');

    if (totalChars + entry.length > MAX_TRANSCRIPT_INPUT_CHARS) {
      lines.push('…(earlier items truncated for summary budget)');
      break;
    }
    lines.push(entry);
    totalChars += entry.length + 2;
  }
  return lines.join('\n\n');
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(trimmed);
  return match ? match[1]!.trim() : trimmed;
}

function parseMemories(raw: unknown): CompactionCandidateMemory[] {
  if (!Array.isArray(raw)) return [];
  const out: CompactionCandidateMemory[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawScope = obj.scope;
    const scope: PersonalAgentMemoryScope = rawScope === 'working_memory' ? 'working_memory' : 'user_profile';
    const key = typeof obj.key === 'string' ? obj.key.trim().slice(0, 60) : '';
    const content = typeof obj.content === 'string' ? obj.content.trim().slice(0, 200) : '';
    if (!key || !content) continue;
    out.push({ scope, key, content });
    if (out.length >= MAX_AUTO_PROMOTED_MEMORIES) break;
  }
  return out;
}

function parseLlmCompactionOutput(
  rawText: string,
  existingDigest: string | null | undefined,
  batch: readonly PersonalAgentMessage[],
  focus?: string,
): Omit<SynthesizedCompaction, 'redactedSecretKinds'> {
  const cleaned = stripCodeFences(rawText);
  try {
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    const rollingRaw = typeof parsed.rollingSummary === 'string' ? parsed.rollingSummary.trim() : '';
    const chapterRaw = typeof parsed.chapterSummary === 'string' ? parsed.chapterSummary.trim() : '';
    if (rollingRaw || chapterRaw) {
      const rollingSummary = trimToNewestLines(
        rollingRaw || [existingDigest?.trim(), chapterRaw].filter(Boolean).join('\n\n'),
        MAX_COMPACTED_DIGEST_CHARS,
      );
      const chapterSummary = (chapterRaw || rollingRaw).slice(0, MAX_CHAPTER_SUMMARY_CHARS).trim();
      return {
        rollingSummary,
        chapterSummary,
        memoriesToSave: parseMemories(parsed.memories),
        mode: 'llm',
      };
    }
  } catch (parseErr) {
    // Non-JSON LLM response: treat cleaned prose as the new chapter summary.
    void parseErr;
  }

  const prose = cleaned.trim();
  if (prose.length > 0) {
    const chapterSummary = prose.slice(0, MAX_CHAPTER_SUMMARY_CHARS).trim();
    const combined = [existingDigest?.trim(), chapterSummary].filter(Boolean).join('\n\n');
    return {
      rollingSummary: trimToNewestLines(combined, MAX_COMPACTED_DIGEST_CHARS),
      chapterSummary,
      memoriesToSave: [],
      mode: 'llm',
    };
  }

  const fallback = buildExtractiveCompaction(existingDigest, batch, focus);
  return { ...fallback, memoriesToSave: [], mode: 'extractive' };
}

function scrubCompactionSecrets(result: Omit<SynthesizedCompaction, 'redactedSecretKinds'>): SynthesizedCompaction {
  const kinds = new Set<string>();
  const rolling = redactSensitiveSecrets(result.rollingSummary);
  for (const k of rolling.kinds) kinds.add(k);
  const chapter = redactSensitiveSecrets(result.chapterSummary);
  for (const k of chapter.kinds) kinds.add(k);
  const memoriesToSave = result.memoriesToSave.map((mem) => {
    const cleaned = redactSensitiveSecrets(mem.content);
    for (const k of cleaned.kinds) kinds.add(k);
    return { ...mem, content: cleaned.text };
  });
  return {
    ...result,
    rollingSummary: rolling.text,
    chapterSummary: chapter.text,
    memoriesToSave,
    redactedSecretKinds: [...kinds],
  };
}

export async function synthesizeCompaction(params: {
  owner: PersonalAgentOwner;
  brain?: PersonalAgentBrainPort;
  existingDigest?: string | null;
  batch: readonly PersonalAgentMessage[];
  existingMemories: readonly PersonalAgentMemoryItem[];
  focus?: string;
  model?: string;
  requestId?: string;
}): Promise<SynthesizedCompaction> {
  const { owner, brain, existingDigest, batch, existingMemories, focus, model, requestId } = params;
  if (!brain) {
    return scrubCompactionSecrets({
      ...buildExtractiveCompaction(existingDigest, batch, focus),
      memoriesToSave: [],
      mode: 'extractive',
    });
  }

  const instructions = [
    'You are the memory compaction engine for Odi, the Personal AI Creative Agent of OpenDesign (the full-stack AI-native creative suite).',
    'Fold the previous rolling summary and the newly archived conversation slice into a crisp, high-signal continuity summary.',
    'Rules:',
    '- Preserve the user\'s primary language (Chinese for Chinese conversations, English for English conversations).',
    '- Retain concrete facts: decisions made, user preferences, active project names, Work Agent session titles, deliverable URLs/links, and unresolved questions/next steps.',
    '- Drop greetings, repetitive acknowledgments, and filler chatter.',
    '- Only extract truly durable new preferences/goals into `memories` (max 3 items) that are NOT already in existing memories.',
    '- Respond ONLY with valid JSON matching this exact shape (no extra prose):',
    '  {"rollingSummary": string (max 1400 chars), "chapterSummary": string (max 400 chars), "memories": [{"scope": "user_profile" | "working_memory", "key": string, "content": string}]}',
  ].join('\n');

  const existingMemLines = existingMemories.slice(0, 24).map((m) => `- [${m.scope}] ${m.key}: ${m.content}`).join('\n');
  const userText = [
    focus?.trim() ? `User compaction focus: ${focus.trim()}` : '',
    existingDigest?.trim()
      ? `<previous_rolling_summary>\n${trimToNewestLines(existingDigest, 2000)}\n</previous_rolling_summary>`
      : '<previous_rolling_summary>(none yet)</previous_rolling_summary>',
    existingMemLines
      ? `<existing_memories>\n${existingMemLines}\n</existing_memories>`
      : '<existing_memories>(none yet)</existing_memories>',
    `<messages_to_compact count="${batch.length}">\n${formatBatchForPrompt(batch)}\n</messages_to_compact>`,
  ].filter(Boolean).join('\n\n');

  try {
    let raw: string | null = null;
    if (brain.summarize) {
      raw = await brain.summarize({
        owner,
        instructions,
        userText,
        preferredModel: model,
        maxTokens: 1200,
        requestId,
      });
    } else if (brain.runTurn) {
      const turnRes = await brain.runTurn({
        owner,
        instructions,
        contextBlock: 'Compaction mode. Output JSON only.',
        history: [],
        userText,
        tools: [],
        async executeTool() {
          return { ok: false, output: { error: 'No tools available during compaction.' } };
        },
        preferredModel: model,
        requestId,
      });
      raw = turnRes?.text ?? null;
    }

    if (raw && raw.trim()) {
      return scrubCompactionSecrets(parseLlmCompactionOutput(raw, existingDigest, batch, focus));
    }
  } catch (err) {
    console.warn('[personal-agent] LLM compaction failed, using extractive fallback:', err instanceof Error ? err.message : err);
  }

  return scrubCompactionSecrets({
    ...buildExtractiveCompaction(existingDigest, batch, focus),
    memoriesToSave: [],
    mode: 'extractive',
  });
}
