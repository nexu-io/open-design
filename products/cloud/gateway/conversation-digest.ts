/**
 * Plain-text digest of a conversation, built locally without calling a model. Used when an Agent thread
 * restarts (compaction, new tools, a new cloud session) so the next turn can pick up the earlier context.
 *
 * This digest is informational context only (not authoritative billing, task, or clarification state).
 */
import type { SuperAgentArtifact, SuperAgentChat, SuperAgentMessage } from '../shared/super-agent.ts';

const MAX_DIGEST_CHARS = 4000;
const ARTIFACTS_BASE_BUDGET = 900;
const MESSAGES_BASE_BUDGET = 2400;
const SUMMARY_BASE_BUDGET = 700;
const MAX_RECENT_MESSAGES = 16;
const OTHER_MESSAGE_MAX_CHARS = 260;
const SUMMARY_PREFIX = 'Previous summary:\n';
const ARTIFACTS_PREFIX = 'Artifacts: ';
const ELLIPSIS = '...';

interface CleanArtifact {
  readonly title: string;
  readonly kind: string;
  readonly projectId?: string;
}

interface CleanMessage {
  readonly role: 'user' | 'assistant';
  readonly text: string;
}

function normalizeInline(value: string | undefined | null): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function sliceUtf16Head(text: string, maxChars: number): string {
  if (maxChars <= 0) return '';
  if (text.length <= maxChars) return text;
  let end = maxChars;
  const lastCode = text.charCodeAt(end - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) end -= 1;
  return text.slice(0, Math.max(0, end));
}

function sliceUtf16Tail(text: string, maxChars: number): string {
  if (maxChars <= 0) return '';
  if (text.length <= maxChars) return text;
  let start = text.length - maxChars;
  const firstCode = text.charCodeAt(start);
  if (firstCode >= 0xdc00 && firstCode <= 0xdfff) start += 1;
  return text.slice(Math.min(text.length, start));
}

function truncateHead(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= ELLIPSIS.length) return sliceUtf16Head(text, maxChars);
  const head = sliceUtf16Head(text, maxChars - ELLIPSIS.length).trimEnd();
  return `${head}${ELLIPSIS}`;
}

function truncateHeadTail(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= ELLIPSIS.length) return sliceUtf16Head(text, maxChars);
  const keep = maxChars - ELLIPSIS.length;
  const headChars = Math.ceil(keep * 0.6);
  const tailChars = keep - headChars;
  const head = sliceUtf16Head(text, headChars).trimEnd();
  const tail = sliceUtf16Tail(text, tailChars).trimStart();
  const combined = `${head}${ELLIPSIS}${tail}`;
  return combined.length <= maxChars ? combined : truncateHead(text, maxChars);
}

function cleanArtifacts(raw: readonly SuperAgentArtifact[] | undefined): CleanArtifact[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const out: CleanArtifact[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const title = normalizeInline(item.title);
    const kind = normalizeInline(item.kind) || 'artifact';
    const projectId = typeof item.projectId === 'string' && item.projectId.trim() ? item.projectId.trim() : undefined;
    if (!title && !projectId && !item.kind) continue;
    out.push({ title, kind, ...(projectId ? { projectId } : {}) });
  }
  return out;
}

function artifactSuffix(item: CleanArtifact): string {
  return item.projectId ? `(${item.kind}, id=${item.projectId})` : `(${item.kind})`;
}

function fullArtifactEntry(item: CleanArtifact): string {
  const suffix = artifactSuffix(item);
  return item.title ? `${item.title} ${suffix}` : suffix;
}

function formatArtifactsSection(items: readonly CleanArtifact[], budget: number): string {
  if (items.length === 0 || budget <= ARTIFACTS_PREFIX.length) return '';

  const fullJoined = items.map(fullArtifactEntry).join(', ');
  if (ARTIFACTS_PREFIX.length + fullJoined.length <= budget) {
    return `${ARTIFACTS_PREFIX}${fullJoined}`;
  }

  // Select the newest artifacts whose unshrinkable suffix (including full projectId) fits within budget.
  const selected: CleanArtifact[] = [];
  let minLen = ARTIFACTS_PREFIX.length;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const suffixLen = artifactSuffix(items[i]).length;
    const sepLen = selected.length > 0 ? 2 : 0;
    if (minLen + sepLen + suffixLen > budget) break;
    selected.push(items[i]);
    minLen += sepLen + suffixLen;
  }
  if (selected.length === 0) return '';
  selected.reverse();

  // Distribute remaining character slack across artifact titles without ever truncating projectIds.
  let slack = budget - minLen;
  const want = selected.map(item => (item.title ? item.title.length + 1 : 0));
  const extra = new Array<number>(selected.length).fill(0);

  while (slack > 0) {
    const active: number[] = [];
    for (let i = 0; i < selected.length; i += 1) {
      if (extra[i] < want[i]) active.push(i);
    }
    if (active.length === 0) break;
    const share = Math.floor(slack / active.length);
    if (share === 0) {
      for (let i = active.length - 1; i >= 0 && slack > 0; i -= 1) {
        const idx = active[i];
        extra[idx] += 1;
        slack -= 1;
      }
      break;
    }
    for (const idx of active) {
      const add = Math.min(share, want[idx] - extra[idx]);
      extra[idx] += add;
      slack -= add;
    }
  }

  const rendered = selected.map((item, idx) => {
    const suffix = artifactSuffix(item);
    if (!item.title || extra[idx] < 2) return suffix;
    const title = truncateHead(item.title, extra[idx] - 1);
    return title ? `${title} ${suffix}` : suffix;
  });
  return `${ARTIFACTS_PREFIX}${rendered.join(', ')}`;
}

function cleanMessages(raw: readonly SuperAgentMessage[] | undefined): CleanMessage[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const filtered: CleanMessage[] = [];
  for (const msg of raw) {
    if (!msg || (msg.role !== 'user' && msg.role !== 'assistant')) continue;
    const text = normalizeInline(msg.text);
    if (text) filtered.push({ role: msg.role, text });
  }
  if (filtered.length <= MAX_RECENT_MESSAGES) return filtered;

  let latestUserIdx = -1;
  for (let i = filtered.length - 1; i >= 0; i -= 1) {
    if (filtered[i].role === 'user') {
      latestUserIdx = i;
      break;
    }
  }
  const tail = filtered.slice(-MAX_RECENT_MESSAGES);
  const tailStart = filtered.length - tail.length;
  if (latestUserIdx >= 0 && latestUserIdx < tailStart) {
    return [filtered[latestUserIdx], ...filtered.slice(-(MAX_RECENT_MESSAGES - 1))];
  }
  return tail;
}

function messageDesiredLength(pool: readonly CleanMessage[]): number {
  if (pool.length === 0) return 0;
  let latestUserIdx = -1;
  for (let i = pool.length - 1; i >= 0; i -= 1) {
    if (pool[i].role === 'user') {
      latestUserIdx = i;
      break;
    }
  }
  let total = 0;
  for (let i = 0; i < pool.length; i += 1) {
    const prefixLen = pool[i].role === 'user' ? '- User: '.length : '- Assistant: '.length;
    const bodyLen = i === latestUserIdx
      ? pool[i].text.length
      : Math.min(pool[i].text.length, OTHER_MESSAGE_MAX_CHARS);
    total += prefixLen + bodyLen + (i > 0 ? 1 : 0);
  }
  return total;
}

function formatMessagesSection(pool: readonly CleanMessage[], budget: number): string {
  if (pool.length === 0 || budget <= 0) return '';

  let latestUserIdx = -1;
  for (let i = pool.length - 1; i >= 0; i -= 1) {
    if (pool[i].role === 'user') {
      latestUserIdx = i;
      break;
    }
  }

  const preformatted = pool.map((msg, idx) => {
    const label = msg.role === 'user' ? 'User' : 'Assistant';
    const body = idx === latestUserIdx ? msg.text : truncateHead(msg.text, OTHER_MESSAGE_MAX_CHARS);
    return `- ${label}: ${body}`;
  });

  const selected = new Map<number, string>();
  let used = 0;

  // Prioritize the latest user request first; compress long single requests with head + `...` + tail.
  if (latestUserIdx >= 0) {
    const prefix = '- User: ';
    const fullLine = preformatted[latestUserIdx];
    if (fullLine.length <= budget) {
      selected.set(latestUserIdx, fullLine);
      used = fullLine.length;
    } else {
      const trailingIdx = pool.length - 1 > latestUserIdx ? pool.length - 1 : -1;
      const trailingLine = trailingIdx >= 0 ? preformatted[trailingIdx] : '';
      const reserveTrailing = trailingIdx >= 0 && budget >= 600 && trailingLine.length + 1 <= 280;
      const latestUserBudget = reserveTrailing ? budget - (trailingLine.length + 1) : budget;
      if (latestUserBudget > prefix.length) {
        const body = truncateHeadTail(pool[latestUserIdx].text, latestUserBudget - prefix.length);
        const line = `${prefix}${body}`;
        selected.set(latestUserIdx, line);
        used = line.length;
        if (reserveTrailing) {
          selected.set(trailingIdx, trailingLine);
          used += 1 + trailingLine.length;
        }
      }
    }
  }

  // Fill remaining message budget newest-first so recent turns win over stale turns.
  for (let i = pool.length - 1; i >= 0; i -= 1) {
    if (selected.has(i)) continue;
    const line = preformatted[i];
    const cost = line.length + (selected.size > 0 ? 1 : 0);
    if (used + cost <= budget) {
      selected.set(i, line);
      used += cost;
    } else if (latestUserIdx < 0 || i < latestUserIdx) {
      break;
    }
  }

  if (selected.size === 0) return '';
  return Array.from(selected.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, line]) => line)
    .join('\n');
}

function formatSummarySection(summary: string, budget: number): string {
  if (!summary || budget <= SUMMARY_PREFIX.length) return '';
  const bodyBudget = budget - SUMMARY_PREFIX.length;
  return `${SUMMARY_PREFIX}${truncateHead(summary, bodyBudget)}`;
}

/**
 * Deterministic priority-bucket digest of a conversation within a strict 4,000 UTF-16 char budget:
 * 1. Artifacts (base 900 chars, highest priority; titles shrink before omitting, full `projectId`s never truncated)
 * 2. Recent user/assistant messages (base 2,400 chars, newest-first selection emitted chronologically; latest user request prioritized with head+tail omission)
 * 3. Previous compacted summary (base 700 chars; unused budget across buckets is reclaimed cleanly)
 */
export function conversationDigest(chat: SuperAgentChat): string {
  const artifacts = cleanArtifacts(chat.artifacts);
  const messages = cleanMessages(chat.messages);
  const summary = typeof chat.compactedSummary === 'string' ? chat.compactedSummary.trim() : '';

  const hasArtifacts = artifacts.length > 0;
  const hasMessages = messages.length > 0;
  const hasSummary = summary.length > 0;
  const sectionCount = (hasArtifacts ? 1 : 0) + (hasMessages ? 1 : 0) + (hasSummary ? 1 : 0);
  if (sectionCount === 0) return '';

  const separators = sectionCount - 1;
  const totalAvailable = MAX_DIGEST_CHARS - separators;

  const wantArtifacts = hasArtifacts
    ? ARTIFACTS_PREFIX.length + artifacts.map(fullArtifactEntry).join(', ').length
    : 0;
  const wantMessages = hasMessages ? messageDesiredLength(messages) : 0;
  const wantSummary = hasSummary ? SUMMARY_PREFIX.length + summary.length : 0;

  const base = [
    hasArtifacts ? ARTIFACTS_BASE_BUDGET : 0,
    hasMessages ? MESSAGES_BASE_BUDGET : 0,
    hasSummary ? SUMMARY_BASE_BUDGET : 0,
  ];
  // Deduct section separator cost from the lowest-priority active bucket first.
  let baseExcess = base[0] + base[1] + base[2] - totalAvailable;
  for (let i = 2; i >= 0 && baseExcess > 0; i -= 1) {
    if (base[i] <= 0) continue;
    const cut = Math.min(base[i], baseExcess);
    base[i] -= cut;
    baseExcess -= cut;
  }

  const want = [wantArtifacts, wantMessages, wantSummary];
  const alloc = [
    Math.min(want[0], base[0]),
    Math.min(want[1], base[1]),
    Math.min(want[2], base[2]),
  ];

  let surplus = totalAvailable - (alloc[0] + alloc[1] + alloc[2]);
  for (let i = 0; i < 3 && surplus > 0; i += 1) {
    if (want[i] <= alloc[i]) continue;
    const grant = Math.min(surplus, want[i] - alloc[i]);
    alloc[i] += grant;
    surplus -= grant;
  }

  // Render in priority order so any residual packing slack flows cleanly to lower-priority buckets.
  const artifactsSection = hasArtifacts ? formatArtifactsSection(artifacts, alloc[0]) : '';
  const artifactsSlack = alloc[0] - artifactsSection.length;
  if (artifactsSlack > 0) {
    if (hasMessages) alloc[1] += artifactsSlack;
    else if (hasSummary) alloc[2] += artifactsSlack;
  }

  const messagesSection = hasMessages ? formatMessagesSection(messages, alloc[1]) : '';
  const messagesSlack = alloc[1] - messagesSection.length;
  if (messagesSlack > 0 && hasSummary) {
    alloc[2] += messagesSlack;
  }

  const summarySection = hasSummary ? formatSummarySection(summary, alloc[2]) : '';

  const sections: string[] = [];
  if (summarySection) sections.push(summarySection);
  if (messagesSection) sections.push(messagesSection);
  if (artifactsSection) sections.push(artifactsSection);
  return sections.join('\n');
}
