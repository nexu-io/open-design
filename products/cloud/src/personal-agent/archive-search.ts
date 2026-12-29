/**
 * Bilingual search and token estimation helpers for the full Personal Agent
 * message archive.
 *
 * Strictly erasable TypeScript with zero Node-only or browser-only imports.
 */
import type {
  PersonalAgentHistoryHit,
  PersonalAgentMessage,
  PersonalAgentMessageSource,
} from '../../shared/personal-agent.ts';

export function formatMessageOrigin(source: PersonalAgentMessageSource): string {
  if (source.kind === 'channel') {
    const base = source.platform || 'channel';
    const namePart = source.channelName ? ` (${source.channelName})` : '';
    const senderPart = source.senderName ? ` · ${source.senderName}` : '';
    return `${base}${namePart}${senderPart}`;
  }
  return source.kind;
}

/**
 * Rough bilingual token estimator: ~0.5 tokens per CJK character (2 chars/token)
 * and ~0.25 tokens per non-CJK character (4 chars/token).
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const cjkMatches = text.match(/[\u4e00-\u9fff]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjkCount = Math.max(0, text.length - cjkCount);
  return Math.ceil(cjkCount * 0.5 + nonCjkCount * 0.25);
}

type SearchTokens = {
  phrase: string;
  terms: string[];
  bigrams: string[];
  unigrams: string[];
};

function tokenizeQuery(raw: string): SearchTokens {
  const phrase = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  const terms = new Set<string>();
  const bigrams = new Set<string>();
  const unigrams = new Set<string>();

  const latinMatches = phrase.match(/[a-z0-9_]{2,}/g) ?? [];
  for (const t of latinMatches) terms.add(t);

  const cjkRuns = phrase.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length === 1) {
      unigrams.add(run);
    } else {
      for (let i = 0; i < run.length - 1; i += 1) {
        bigrams.add(run.slice(i, i + 2));
      }
      for (const ch of run) {
        unigrams.add(ch);
      }
    }
  }

  return {
    phrase,
    terms: [...terms],
    bigrams: [...bigrams],
    unigrams: [...unigrams],
  };
}

function buildHaystack(msg: PersonalAgentMessage): string {
  const parts: string[] = [];
  if (msg.title) parts.push(msg.title);
  if (msg.text) parts.push(msg.text);
  if (msg.source.channelName) parts.push(msg.source.channelName);
  if (msg.source.senderName) parts.push(msg.source.senderName);
  if (msg.source.platform) parts.push(msg.source.platform);
  for (const art of msg.artifacts ?? []) {
    if (art.title) parts.push(art.title);
  }
  for (const link of msg.links ?? []) {
    if (link.label) parts.push(link.label);
  }
  return parts.join('\n');
}

/**
 * Lowercased searchable text snapshot indexed in PostgreSQL (`search_text`)
 * so parameterized `ILIKE` pre-filtering works across titles, bodies, origins,
 * artifacts, and links.
 */
export function buildMessageSearchText(msg: PersonalAgentMessage): string {
  return buildHaystack(msg).replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 16_000);
}

/**
 * Extracts up to `maxTokens` high-signal lowercase tokens (Latin words and CJK
 * bigrams/unigrams) for safe SQL `ILIKE` pre-filtering.
 */
export function extractPreFilterTokens(raw: string, maxTokens = 6): string[] {
  const tokens = tokenizeQuery(raw);
  const picked: string[] = [];
  const seen = new Set<string>();
  const add = (tok: string) => {
    const clean = tok.trim().toLowerCase();
    if (!clean || seen.has(clean) || picked.length >= maxTokens) return;
    seen.add(clean);
    picked.push(clean);
  };
  for (const t of tokens.terms) add(t);
  for (const bg of tokens.bigrams) add(bg);
  if (picked.length === 0) {
    for (const ug of tokens.unigrams) add(ug);
  }
  return picked;
}

function extractSnippet(msg: PersonalAgentMessage, tokens: SearchTokens): string {
  const raw = (msg.text || msg.title || '').replace(/\s+/g, ' ').trim();
  const maxLen = 280;
  if (raw.length <= maxLen) return raw;

  const lower = raw.toLowerCase();
  let matchIdx = tokens.phrase ? lower.indexOf(tokens.phrase) : -1;
  if (matchIdx < 0) {
    for (const candidate of [...tokens.terms, ...tokens.bigrams, ...tokens.unigrams]) {
      const idx = lower.indexOf(candidate);
      if (idx >= 0 && (matchIdx < 0 || idx < matchIdx)) {
        matchIdx = idx;
      }
    }
  }

  if (matchIdx < 0) {
    return `${raw.slice(0, maxLen - 1)}…`;
  }

  const half = Math.floor(maxLen / 2);
  let start = Math.max(0, matchIdx - half);
  let end = Math.min(raw.length, start + maxLen);
  if (end - start < maxLen) {
    start = Math.max(0, end - maxLen);
  }
  const prefix = start > 0 ? '…' : '';
  const suffix = end < raw.length ? '…' : '';
  return `${prefix}${raw.slice(start, end).trim()}${suffix}`;
}

export function searchArchivedMessages(
  messages: readonly PersonalAgentMessage[],
  opts: {
    query: string;
    role?: PersonalAgentMessage['role'];
    platform?: string;
    workerChatId?: string;
    hasArtifacts?: boolean;
    since?: string;
    until?: string;
    limit?: number;
  },
): PersonalAgentHistoryHit[] {
  const rawLimit = typeof opts.limit === 'number' && Number.isFinite(opts.limit) ? Math.floor(opts.limit) : 8;
  const limit = Math.max(1, Math.min(30, rawLimit));
  const tokens = tokenizeQuery(opts.query ?? '');
  const platformFilter = opts.platform?.trim().toLowerCase() || '';
  const workerFilter = opts.workerChatId?.trim() || '';
  const sinceMs = opts.since ? Date.parse(opts.since) : Number.NaN;
  const untilMs = opts.until ? Date.parse(opts.until) : Number.NaN;
  const hasFilters = Boolean(
    opts.role
    || platformFilter
    || workerFilter
    || opts.hasArtifacts !== undefined
    || !Number.isNaN(sinceMs)
    || !Number.isNaN(untilMs),
  );

  if (!tokens.phrase && !hasFilters) return [];

  const total = messages.length;
  const hits: PersonalAgentHistoryHit[] = [];

  for (let index = 0; index < total; index += 1) {
    const msg = messages[index]!;
    if (opts.role && msg.role !== opts.role) continue;
    if (platformFilter) {
      const msgPlatform = msg.source.platform?.toLowerCase() ?? '';
      const msgKind = msg.source.kind.toLowerCase();
      if (msgPlatform !== platformFilter && msgKind !== platformFilter) continue;
    }
    if (workerFilter) {
      const linkedWorker = msg.source.workerChatId ?? msg.activeWorkerChatId ?? '';
      if (linkedWorker !== workerFilter) continue;
    }
    if (opts.hasArtifacts !== undefined) {
      const hasArts = Boolean(msg.artifacts && msg.artifacts.length > 0);
      if (hasArts !== opts.hasArtifacts) continue;
    }
    const createdMs = Date.parse(msg.createdAt);
    if (!Number.isNaN(sinceMs) && (Number.isNaN(createdMs) || createdMs < sinceMs)) continue;
    if (!Number.isNaN(untilMs) && (Number.isNaN(createdMs) || createdMs > untilMs)) continue;

    let score = 0;
    if (!tokens.phrase) {
      score = 1 + (index / Math.max(1, total)) * 0.1;
    } else {
      const haystack = buildHaystack(msg).toLowerCase();
      const phraseMatched = haystack.includes(tokens.phrase);
      let termHits = 0;
      for (const term of tokens.terms) {
        if (haystack.includes(term)) termHits += 1;
      }
      let bigramHits = 0;
      for (const bg of tokens.bigrams) {
        if (haystack.includes(bg)) bigramHits += 1;
      }
      let unigramHits = 0;
      for (const ug of tokens.unigrams) {
        if (haystack.includes(ug)) unigramHits += 1;
      }

      const weightedTotal = tokens.terms.length * 2 + tokens.bigrams.length * 2 + tokens.unigrams.length;
      const weightedHits = termHits * 2 + bigramHits * 2 + unigramHits;

      if (!phraseMatched) {
        if (tokens.terms.length > 0 || tokens.bigrams.length > 0) {
          if (termHits === 0 && bigramHits === 0) continue;
        } else if (unigramHits === 0) {
          continue;
        }
      }

      const coverage = weightedTotal > 0 ? weightedHits / weightedTotal : 0;
      score = (phraseMatched ? 5 : 0) + coverage * 3 + (index / Math.max(1, total)) * 0.15;
    }

    hits.push({
      messageId: msg.id,
      index,
      createdAt: msg.createdAt,
      role: msg.role,
      origin: formatMessageOrigin(msg.source),
      ...(msg.title ? { title: msg.title } : {}),
      snippet: extractSnippet(msg, tokens),
      score: Math.round(score * 1000) / 1000,
      ...(msg.source.workerChatId || msg.activeWorkerChatId
        ? { workerChatId: msg.source.workerChatId ?? msg.activeWorkerChatId ?? undefined }
        : {}),
      hasArtifacts: Boolean(msg.artifacts && msg.artifacts.length > 0),
    });
  }

  hits.sort((a, b) => b.score - a.score || b.index - a.index);
  return hits.slice(0, limit);
}
