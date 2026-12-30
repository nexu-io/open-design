/**
 * Pure TypeScript pre-send context budget estimation and deterministic 4-level
 * history compaction shared across the OpenDesign daemon and web BYOK API paths.
 *
 * Intentionally free of Node and browser platform APIs so it stays strictly
 * inside `@open-design/contracts`.
 */

export const CONTEXT_BUDGET_WINDOW_RATIO = 0.75;
export const CONTEXT_BUDGET_OUTPUT_HEADROOM_TOKENS = 8_192;
export const CONTEXT_BUDGET_MAX_SERIALIZED_BYTES = 4 * 1024 * 1024; // 4 MiB
export const CONTEXT_BUDGET_DEFAULT_KEEP_RECENT_TURNS = 4;
export const CONTEXT_BUDGET_DEFAULT_WINDOW_TOKENS = 128_000;
export const CONTEXT_BUDGET_LARGE_FAMILY_WINDOW_TOKENS = 200_000;
export const CONTEXT_BUDGET_MIN_BACKOFF_TOKENS = 16_000;
export const CONTEXT_BUDGET_BACKOFF_RATIO = 0.7;
export const CONTEXT_BUDGET_IMAGE_BLOCK_TOKENS = 1_600;

const HISTORICAL_BLOCK_MAX_CHARS = 1_500;
const HISTORICAL_TURN_MAX_CHARS = 4_000;
const PLACEHOLDER_PREVIEW_MAX_CHARS = 120;
const LARGE_FAMILY_MODEL_RE = /\b(?:claude|gemini|sonnet|opus|haiku)\b/i;
const TRANSCRIPT_TURN_HEADER_RE = /^## (user|assistant)\r?$/gm;
const LONG_CODE_OR_TOOL_BLOCK_RE =
  /(```[\s\S]*?```|<tool_result\b[\s\S]*?<\/tool_result>|<output\b[\s\S]*?<\/output>)/gi;
const BASE64_BLOB_RE = /data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]{512,}/gi;
// Strict image-only data URI pattern (no whitespace consumption) so non-image
// base64 payloads (PDF/HTML/text) are never discounted as vision tiles and
// trailing prose after an image URI is never swallowed.
const IMAGE_DATA_URI_RE = /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]{512,}/gi;

export type ContextBudgetAction =
  | 'pass'
  | 'compacted'
  | 'session_reset'
  | 'session_reset_and_compacted'
  | 'rejected_prompt_too_large';

export type ContextWindowSource = 'model_metadata' | 'default';

export interface ContextWindowResolution {
  windowTokens: number;
  source: ContextWindowSource;
}

export interface ContextBudgetMessageLike {
  role: string;
  content: unknown;
}

export interface ContextBudgetMetrics {
  budgetTokens: number;
  windowTokens: number;
  windowSource: ContextWindowSource;
  estimatedTokensBefore: number;
  estimatedTokensAfter: number;
  estimatedBytesBefore: number;
  estimatedBytesAfter: number;
  foldedTurnCount: number;
  truncatedToolBlockCount: number;
}

export interface MessageHistoryBudgetPassOrCompacted<T extends ContextBudgetMessageLike>
  extends ContextBudgetMetrics {
  ok: true;
  action: 'pass' | 'compacted';
  compacted: boolean;
  messages: T[];
}

export interface MessageHistoryBudgetRejected extends ContextBudgetMetrics {
  ok: false;
  action: 'rejected_prompt_too_large';
  compacted: false;
  errorCode: 'AGENT_PROMPT_TOO_LARGE';
  retryable: false;
  message: string;
}

export type MessageHistoryBudgetResult<T extends ContextBudgetMessageLike> =
  | MessageHistoryBudgetPassOrCompacted<T>
  | MessageHistoryBudgetRejected;

export interface DaemonTranscriptBudgetPassOrCompacted extends ContextBudgetMetrics {
  ok: true;
  action: 'pass' | 'compacted' | 'session_reset' | 'session_reset_and_compacted';
  compacted: boolean;
  resetNativeSession: boolean;
  transcript: string;
}

export interface DaemonTranscriptBudgetRejected extends ContextBudgetMetrics {
  ok: false;
  action: 'rejected_prompt_too_large';
  compacted: false;
  resetNativeSession: boolean;
  errorCode: 'AGENT_PROMPT_TOO_LARGE';
  retryable: false;
  message: string;
}

export type DaemonTranscriptBudgetResult =
  | DaemonTranscriptBudgetPassOrCompacted
  | DaemonTranscriptBudgetRejected;

/** Exact UTF-8 byte count without Node `Buffer` or DOM `TextEncoder`. */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/** Matches `prompt_budget_v1` (`utf8_bytes_div_3_ceil_v1`). */
export function estimatePromptTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(utf8ByteLength(text) / 3);
}

/** Slices a string to at most `maxUnits` UTF-16 code units without splitting a surrogate pair. */
function safeHeadSlice(text: string, maxUnits: number): string {
  if (maxUnits <= 0) return '';
  if (text.length <= maxUnits) return text;
  let end = maxUnits;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) {
    end -= 1;
  }
  return text.slice(0, end);
}

/** Slices the trailing `maxUnits` UTF-16 code units without splitting a surrogate pair. */
function safeTailSlice(text: string, maxUnits: number): string {
  if (maxUnits <= 0) return '';
  if (text.length <= maxUnits) return text;
  let start = text.length - maxUnits;
  const first = text.charCodeAt(start);
  if (first >= 0xdc00 && first <= 0xdfff) {
    start += 1;
  }
  return text.slice(start);
}

export function resolveContextWindowTokens(input: {
  model?: string | null | undefined;
  agentId?: string | null | undefined;
  metadataContextWindowTokens?: number | null | undefined;
}): ContextWindowResolution {
  const meta = input.metadataContextWindowTokens;
  if (typeof meta === 'number' && Number.isFinite(meta) && meta > 0) {
    return {
      windowTokens: Math.floor(meta),
      source: 'model_metadata',
    };
  }
  const modelText = typeof input.model === 'string' ? input.model.trim() : '';
  const agentText = typeof input.agentId === 'string' ? input.agentId.trim() : '';
  if (
    LARGE_FAMILY_MODEL_RE.test(modelText) ||
    agentText === 'claude' ||
    agentText === 'gemini' ||
    agentText === 'cursor-agent' ||
    agentText === 'antigravity'
  ) {
    return {
      windowTokens: CONTEXT_BUDGET_LARGE_FAMILY_WINDOW_TOKENS,
      source: 'default',
    };
  }
  return {
    windowTokens: CONTEXT_BUDGET_DEFAULT_WINDOW_TOKENS,
    source: 'default',
  };
}

export function computeEffectiveContextBudgetTokens(
  windowTokens: number,
  overrideBudgetTokens?: number | null,
): number {
  const safeWindow =
    Number.isFinite(windowTokens) && windowTokens > 0
      ? Math.floor(windowTokens)
      : CONTEXT_BUDGET_DEFAULT_WINDOW_TOKENS;
  const baseBudget =
    safeWindow > CONTEXT_BUDGET_OUTPUT_HEADROOM_TOKENS
      ? Math.min(
          Math.floor(safeWindow * CONTEXT_BUDGET_WINDOW_RATIO),
          safeWindow - CONTEXT_BUDGET_OUTPUT_HEADROOM_TOKENS,
        )
      : Math.max(1, Math.floor(safeWindow * CONTEXT_BUDGET_WINDOW_RATIO));
  if (
    typeof overrideBudgetTokens === 'number' &&
    Number.isFinite(overrideBudgetTokens) &&
    overrideBudgetTokens > 0
  ) {
    return Math.min(baseBudget, Math.floor(overrideBudgetTokens));
  }
  return baseBudget;
}

export function computeContextBackoffBudgetTokens(lastFailedEstimate: number): number {
  const safeEstimate =
    Number.isFinite(lastFailedEstimate) && lastFailedEstimate > 0
      ? Math.floor(lastFailedEstimate)
      : CONTEXT_BUDGET_MIN_BACKOFF_TOKENS;
  return Math.max(
    CONTEXT_BUDGET_MIN_BACKOFF_TOKENS,
    Math.floor(safeEstimate * CONTEXT_BUDGET_BACKOFF_RATIO),
  );
}

function serializeContentForBudget(content: unknown): string {
  if (typeof content === 'string') return content;
  if (content === null || content === undefined) return '';
  try {
    return JSON.stringify(content) ?? '';
  } catch {
    return String(content);
  }
}

function isStructuredImageBlock(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    rec.type === 'image' ||
    rec.type === 'image_url' ||
    rec.type === 'input_image'
  );
}

function measureContentForBudget(content: unknown): { bytes: number; tokens: number } {
  if (typeof content === 'string') {
    const bytes = utf8ByteLength(content);
    let imageBlocks = 0;
    const stripped = content.replace(IMAGE_DATA_URI_RE, () => {
      imageBlocks += 1;
      return '';
    });
    if (imageBlocks === 0) {
      return {
        bytes,
        tokens: bytes === 0 ? 0 : Math.ceil(bytes / 3),
      };
    }
    const textBytes = utf8ByteLength(stripped);
    return {
      bytes,
      tokens:
        (textBytes === 0 ? 0 : Math.ceil(textBytes / 3)) +
        imageBlocks * CONTEXT_BUDGET_IMAGE_BLOCK_TOKENS,
    };
  }
  if (content === null || content === undefined) {
    return { bytes: 0, tokens: 0 };
  }
  if (Array.isArray(content)) {
    let bytes = 2; // []
    let tokens = 0;
    for (const block of content) {
      const serialized = serializeContentForBudget(block);
      const blockBytes = utf8ByteLength(serialized);
      bytes += blockBytes + 1;
      if (isStructuredImageBlock(block)) {
        // Vision models bill images per tile/pixel rather than raw base64
        // character length; keep real wire bytes for the transport cap while
        // charging a bounded per-image token estimate.
        tokens += CONTEXT_BUDGET_IMAGE_BLOCK_TOKENS;
      } else if (
        block &&
        typeof block === 'object' &&
        (block as Record<string, unknown>).type === 'text' &&
        typeof (block as Record<string, unknown>).text === 'string'
      ) {
        const textMetrics = measureContentForBudget((block as Record<string, unknown>).text);
        const wrapperBytes = Math.max(0, blockBytes - textMetrics.bytes);
        tokens += textMetrics.tokens + (wrapperBytes === 0 ? 0 : Math.ceil(wrapperBytes / 3));
      } else {
        tokens += blockBytes === 0 ? 0 : Math.ceil(blockBytes / 3);
      }
    }
    return { bytes, tokens };
  }
  const serialized = serializeContentForBudget(content);
  const bytes = utf8ByteLength(serialized);
  return {
    bytes,
    tokens: bytes === 0 ? 0 : Math.ceil(bytes / 3),
  };
}

function measureMessagesPayload(
  systemPrompt: string,
  messages: ReadonlyArray<ContextBudgetMessageLike>,
): { bytes: number; tokens: number } {
  const sysBytes = utf8ByteLength(systemPrompt);
  let bytes = sysBytes;
  let tokens = sysBytes === 0 ? 0 : Math.ceil(sysBytes / 3);
  for (const message of messages) {
    const roleBytes = utf8ByteLength(message.role) + 8;
    const contentMetrics = measureContentForBudget(message.content);
    bytes += roleBytes + contentMetrics.bytes;
    tokens += Math.ceil(roleBytes / 3) + contentMetrics.tokens;
  }
  return { bytes, tokens };
}

function truncateHistoricalTextBlocks(text: string): { text: string; truncatedCount: number } {
  let truncatedCount = 0;
  let updated = text.replace(BASE64_BLOB_RE, () => {
    truncatedCount += 1;
    return '[historical embedded media omitted to fit context budget]';
  });
  updated = updated.replace(LONG_CODE_OR_TOOL_BLOCK_RE, (block) => {
    if (block.length <= HISTORICAL_BLOCK_MAX_CHARS) return block;
    truncatedCount += 1;
    const head = safeHeadSlice(block, 600);
    const tail = safeTailSlice(block, 300);
    return `${head}\n...[truncated historical output (${block.length} chars)]...\n${tail}`;
  });
  if (updated.length > HISTORICAL_TURN_MAX_CHARS) {
    truncatedCount += 1;
    const head = safeHeadSlice(updated, 2_000);
    const tail = safeTailSlice(updated, 800);
    updated = `${head}\n...[truncated earlier message (${updated.length} chars)]...\n${tail}`;
  }
  return { text: updated, truncatedCount };
}

function compactHistoricalMessageContent(content: unknown): {
  content: unknown;
  truncatedCount: number;
} {
  if (typeof content === 'string') {
    const res = truncateHistoricalTextBlocks(content);
    return { content: res.text, truncatedCount: res.truncatedCount };
  }
  if (Array.isArray(content)) {
    let truncatedCount = 0;
    const nextBlocks = content.map((block) => {
      if (!block || typeof block !== 'object') return block;
      const rec = block as Record<string, unknown>;
      if (isStructuredImageBlock(block)) {
        truncatedCount += 1;
        return {
          type: 'text',
          text: '[historical image omitted to fit context budget]',
        };
      }
      if (rec.type === 'text' && typeof rec.text === 'string') {
        const res = truncateHistoricalTextBlocks(rec.text);
        truncatedCount += res.truncatedCount;
        return res.truncatedCount > 0 ? { ...rec, text: res.text } : block;
      }
      const serialized = serializeContentForBudget(block);
      if (serialized.length > HISTORICAL_BLOCK_MAX_CHARS) {
        truncatedCount += 1;
        return {
          type: 'text',
          text: `${safeHeadSlice(serialized, 600)}...[truncated historical block]...`,
        };
      }
      return block;
    });
    return { content: nextBlocks, truncatedCount };
  }
  return { content, truncatedCount: 0 };
}

function singleLinePlaceholderForContent(role: string, content: unknown): string {
  let rawText = '';
  if (typeof content === 'string') {
    rawText = content;
  } else if (Array.isArray(content)) {
    const parts: string[] = [];
    let imageCount = 0;
    for (const block of content) {
      if (block && typeof block === 'object') {
        const rec = block as Record<string, unknown>;
        if (rec.type === 'text' && typeof rec.text === 'string') {
          parts.push(rec.text);
        } else if (isStructuredImageBlock(block)) {
          imageCount += 1;
        }
      }
    }
    if (imageCount > 0) parts.push(`[${imageCount} image(s)]`);
    rawText = parts.join(' ');
  } else {
    rawText = serializeContentForBudget(content);
  }
  const oneLine = rawText.replace(/\s+/g, ' ').trim();
  const preview =
    oneLine.length > PLACEHOLDER_PREVIEW_MAX_CHARS
      ? `${safeHeadSlice(oneLine, PLACEHOLDER_PREVIEW_MAX_CHARS)}…`
      : oneLine || '(empty)';
  return `[Earlier ${role} turn omitted: ${preview}]`;
}

/**
 * Group historical messages into conversation turns so folding keeps paired
 * user+assistant exchanges together instead of splitting mid-turn.
 */
function groupIndicesIntoTurns(
  messages: ReadonlyArray<ContextBudgetMessageLike>,
  endExclusive: number,
): number[][] {
  const turns: number[][] = [];
  for (let i = 0; i < endExclusive; i += 1) {
    const role = messages[i]?.role;
    if (turns.length === 0 || role === 'user') {
      turns.push([i]);
    } else {
      turns[turns.length - 1]!.push(i);
    }
  }
  return turns;
}

function promptTooLargeMessage(estimatedTokens: number, budgetTokens: number): string {
  return (
    `The current prompt and system context (~${estimatedTokens} tokens) exceed the safe context budget ` +
    `(${budgetTokens} tokens). Shorten the current message, reduce attached images/files, or start a new conversation.`
  );
}

/**
 * Enforce context budget over structured chat messages (pure BYOK API & proxy paths).
 * Never mutates or truncates the system prompt or the current user message.
 */
export function enforceMessageHistoryContextBudget<T extends ContextBudgetMessageLike>(input: {
  systemPrompt: string;
  messages: ReadonlyArray<T>;
  model?: string | null | undefined;
  agentId?: string | null | undefined;
  metadataContextWindowTokens?: number | null | undefined;
  overrideBudgetTokens?: number | null | undefined;
  maxBytes?: number | undefined;
  keepRecentTurns?: number | undefined;
}): MessageHistoryBudgetResult<T> {
  const window = resolveContextWindowTokens({
    model: input.model,
    agentId: input.agentId,
    metadataContextWindowTokens: input.metadataContextWindowTokens,
  });
  const budgetTokens = computeEffectiveContextBudgetTokens(
    window.windowTokens,
    input.overrideBudgetTokens,
  );
  const maxBytes =
    typeof input.maxBytes === 'number' && input.maxBytes > 0
      ? Math.floor(input.maxBytes)
      : CONTEXT_BUDGET_MAX_SERIALIZED_BYTES;
  const keepRecentTurns =
    typeof input.keepRecentTurns === 'number' && input.keepRecentTurns >= 0
      ? Math.floor(input.keepRecentTurns)
      : CONTEXT_BUDGET_DEFAULT_KEEP_RECENT_TURNS;

  const initial = measureMessagesPayload(input.systemPrompt, input.messages);
  const fits = (m: { bytes: number; tokens: number }) =>
    m.tokens <= budgetTokens && m.bytes <= maxBytes;

  if (fits(initial)) {
    return {
      ok: true,
      action: 'pass',
      compacted: false,
      messages: [...input.messages],
      budgetTokens,
      windowTokens: window.windowTokens,
      windowSource: window.source,
      estimatedTokensBefore: initial.tokens,
      estimatedTokensAfter: initial.tokens,
      estimatedBytesBefore: initial.bytes,
      estimatedBytesAfter: initial.bytes,
      foldedTurnCount: 0,
      truncatedToolBlockCount: 0,
    };
  }

  // Locate the current user message (last user message in the list). Everything
  // from `currentStartIndex` onward is preserved verbatim; only earlier history
  // may be compacted.
  let currentStartIndex = input.messages.length - 1;
  for (let i = input.messages.length - 1; i >= 0; i -= 1) {
    if (input.messages[i]?.role === 'user') {
      currentStartIndex = i;
      break;
    }
  }
  if (currentStartIndex < 0) currentStartIndex = 0;

  const currentMessages = input.messages.slice(currentStartIndex);
  const currentOnly = measureMessagesPayload(input.systemPrompt, currentMessages);
  if (!fits(currentOnly)) {
    return {
      ok: false,
      action: 'rejected_prompt_too_large',
      compacted: false,
      errorCode: 'AGENT_PROMPT_TOO_LARGE',
      retryable: false,
      message: promptTooLargeMessage(currentOnly.tokens, budgetTokens),
      budgetTokens,
      windowTokens: window.windowTokens,
      windowSource: window.source,
      estimatedTokensBefore: initial.tokens,
      estimatedTokensAfter: currentOnly.tokens,
      estimatedBytesBefore: initial.bytes,
      estimatedBytesAfter: currentOnly.bytes,
      foldedTurnCount: 0,
      truncatedToolBlockCount: 0,
    };
  }

  // Level 1: truncate bulky historical tool outputs / large blocks / historical images.
  let truncatedToolBlockCount = 0;
  const level1Messages: T[] = input.messages.map((msg, index) => {
    if (index >= currentStartIndex) return msg;
    const compacted = compactHistoricalMessageContent(msg.content);
    truncatedToolBlockCount += compacted.truncatedCount;
    return compacted.truncatedCount > 0 ? ({ ...msg, content: compacted.content } as T) : msg;
  });
  const afterLevel1 = measureMessagesPayload(input.systemPrompt, level1Messages);
  if (fits(afterLevel1)) {
    return {
      ok: true,
      action: 'compacted',
      compacted: true,
      messages: level1Messages,
      budgetTokens,
      windowTokens: window.windowTokens,
      windowSource: window.source,
      estimatedTokensBefore: initial.tokens,
      estimatedTokensAfter: afterLevel1.tokens,
      estimatedBytesBefore: initial.bytes,
      estimatedBytesAfter: afterLevel1.bytes,
      foldedTurnCount: 0,
      truncatedToolBlockCount,
    };
  }

  // Level 2 & Level 3: group historical messages into turns. Keep the last
  // `keepRecentTurns` full turns (Level 2), and if still over budget, fold from
  // the oldest kept turn down to 0 kept historical turns (Level 3).
  const historicalTurns = groupIndicesIntoTurns(level1Messages, currentStartIndex);
  const startKeep = Math.min(keepRecentTurns, historicalTurns.length);

  for (let kept = startKeep; kept >= 0; kept -= 1) {
    const foldCount = historicalTurns.length - kept;
    const foldedSet = new Set<number>();
    for (let t = 0; t < foldCount; t += 1) {
      for (const idx of historicalTurns[t]!) foldedSet.add(idx);
    }
    const candidate: T[] = level1Messages.map((msg, idx) => {
      if (idx >= currentStartIndex || !foldedSet.has(idx)) return msg;
      return {
        ...msg,
        content: singleLinePlaceholderForContent(msg.role, msg.content),
      } as T;
    });
    const measured = measureMessagesPayload(input.systemPrompt, candidate);
    if (fits(measured)) {
      return {
        ok: true,
        action: 'compacted',
        compacted: true,
        messages: candidate,
        budgetTokens,
        windowTokens: window.windowTokens,
        windowSource: window.source,
        estimatedTokensBefore: initial.tokens,
        estimatedTokensAfter: measured.tokens,
        estimatedBytesBefore: initial.bytes,
        estimatedBytesAfter: measured.bytes,
        foldedTurnCount: foldCount,
        truncatedToolBlockCount,
      };
    }
  }

  // Extreme case: hundreds of folded single-line placeholders themselves exceed
  // budget, even though system + current input fits. Drop historical placeholders
  // and keep only the current user message(s).
  return {
    ok: true,
    action: 'compacted',
    compacted: true,
    messages: [...currentMessages],
    budgetTokens,
    windowTokens: window.windowTokens,
    windowSource: window.source,
    estimatedTokensBefore: initial.tokens,
    estimatedTokensAfter: currentOnly.tokens,
    estimatedBytesBefore: initial.bytes,
    estimatedBytesAfter: currentOnly.bytes,
    foldedTurnCount: historicalTurns.length,
    truncatedToolBlockCount,
  };
}

interface ParsedTranscript {
  preamble: string;
  turns: Array<{ role: string; content: string }>;
}

function parseDaemonTranscript(transcript: string): ParsedTranscript {
  const matches: Array<{ role: string; headerStart: number; bodyStart: number }> = [];
  TRANSCRIPT_TURN_HEADER_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TRANSCRIPT_TURN_HEADER_RE.exec(transcript)) !== null) {
    const headerEnd = match.index + match[0].length;
    const bodyStart =
      transcript[headerEnd] === '\n'
        ? headerEnd + 1
        : transcript[headerEnd] === '\r' && transcript[headerEnd + 1] === '\n'
          ? headerEnd + 2
          : headerEnd;
    matches.push({
      role: match[1]!,
      headerStart: match.index,
      bodyStart,
    });
  }
  if (matches.length === 0) {
    return { preamble: '', turns: [] };
  }
  const preamble = transcript.slice(0, matches[0]!.headerStart).trimEnd();
  const turns: Array<{ role: string; content: string }> = [];
  for (let i = 0; i < matches.length; i += 1) {
    const cur = matches[i]!;
    const nextStart = i + 1 < matches.length ? matches[i + 1]!.headerStart : transcript.length;
    const rawBody = transcript.slice(cur.bodyStart, nextStart);
    turns.push({
      role: cur.role,
      content: rawBody.replace(/\r?\n\r?\n$/, ''),
    });
  }
  return { preamble, turns };
}

function renderDaemonTranscript(
  preamble: string,
  turns: ReadonlyArray<{ role: string; content: string }>,
): string {
  const body = turns.map((turn) => `## ${turn.role}\n${turn.content}`).join('\n\n');
  return preamble ? `${preamble}\n\n${body}` : body;
}

/**
 * Enforce context budget for Daemon chat runs (both native-session resume turns
 * and full-transcript turns).
 */
export function enforceDaemonTranscriptContextBudget(input: {
  /** Stable + per-turn system instructions that will be sent on a fresh session. */
  systemPrompt: string;
  /** Per-turn instruction overhead when resuming an existing native session. */
  resumeSystemOverhead?: string | undefined;
  /** Full transcript (`message` from POST /api/runs). */
  transcript: string;
  /** Latest user prompt (`currentPrompt`, if supplied separately). */
  currentPrompt?: string | null | undefined;
  /** Whether the daemon intends to resume a native upstream session. */
  isResuming: boolean;
  /** Last recorded effective input tokens from `agent_sessions`. */
  storedInputTokens?: number | null | undefined;
  model?: string | null | undefined;
  agentId?: string | null | undefined;
  metadataContextWindowTokens?: number | null | undefined;
  overrideBudgetTokens?: number | null | undefined;
  maxBytes?: number | undefined;
  keepRecentTurns?: number | undefined;
}): DaemonTranscriptBudgetResult {
  const window = resolveContextWindowTokens({
    model: input.model,
    agentId: input.agentId,
    metadataContextWindowTokens: input.metadataContextWindowTokens,
  });
  const budgetTokens = computeEffectiveContextBudgetTokens(
    window.windowTokens,
    input.overrideBudgetTokens,
  );
  const maxBytes =
    typeof input.maxBytes === 'number' && input.maxBytes > 0
      ? Math.floor(input.maxBytes)
      : CONTEXT_BUDGET_MAX_SERIALIZED_BYTES;

  const parsed = parseDaemonTranscript(input.transcript);

  let resetNativeSession = false;
  let resumeTriggerTokens = 0;

  if (input.isResuming) {
    const resumeOverhead = input.resumeSystemOverhead ?? '';
    // Match `composeChatUserRequestForAgent`: when `currentPrompt` is a string
    // (even empty, which renders the short placeholder), only it is sent; when
    // omitted (`null`/`undefined`), the daemon sends the full `transcript`.
    const resumeUserText =
      typeof input.currentPrompt === 'string'
        ? (input.currentPrompt.trim() ? input.currentPrompt : '(No extra typed instruction.)')
        : input.transcript;
    const overheadMetrics = measureContentForBudget(resumeOverhead);
    const userMetrics = measureContentForBudget(resumeUserText);
    const turnBytes = overheadMetrics.bytes + userMetrics.bytes;
    const turnTokens = overheadMetrics.tokens + userMetrics.tokens;
    const stored =
      typeof input.storedInputTokens === 'number' &&
      Number.isFinite(input.storedInputTokens) &&
      input.storedInputTokens >= 0
        ? Math.floor(input.storedInputTokens)
        : 0;
    const totalResumeTokens = stored + turnTokens;
    if (totalResumeTokens <= budgetTokens && turnBytes <= maxBytes) {
      return {
        ok: true,
        action: 'pass',
        compacted: false,
        resetNativeSession: false,
        transcript: input.transcript,
        budgetTokens,
        windowTokens: window.windowTokens,
        windowSource: window.source,
        estimatedTokensBefore: totalResumeTokens,
        estimatedTokensAfter: totalResumeTokens,
        estimatedBytesBefore: turnBytes,
        estimatedBytesAfter: turnBytes,
        foldedTurnCount: 0,
        truncatedToolBlockCount: 0,
      };
    }
    // Native session + current turn exceeds budget: clear old session and
    // fall through to fresh-session compaction over the full transcript.
    resetNativeSession = true;
    resumeTriggerTokens = totalResumeTokens;
  }

  if (parsed.turns.length === 0) {
    // Raw single-turn prompt without `## user` / `## assistant` headers.
    const sysMetrics = measureContentForBudget(input.systemPrompt);
    const transcriptMetrics = measureContentForBudget(input.transcript);
    const totalBytes = sysMetrics.bytes + transcriptMetrics.bytes;
    const totalTokens = sysMetrics.tokens + transcriptMetrics.tokens;
    if (totalTokens <= budgetTokens && totalBytes <= maxBytes) {
      return {
        ok: true,
        action: resetNativeSession ? 'session_reset_and_compacted' : 'pass',
        compacted: resetNativeSession,
        resetNativeSession,
        transcript: input.transcript,
        budgetTokens,
        windowTokens: window.windowTokens,
        windowSource: window.source,
        estimatedTokensBefore: resetNativeSession
          ? Math.max(totalTokens, resumeTriggerTokens)
          : totalTokens,
        estimatedTokensAfter: totalTokens,
        estimatedBytesBefore: totalBytes,
        estimatedBytesAfter: totalBytes,
        foldedTurnCount: 0,
        truncatedToolBlockCount: 0,
      };
    }
    return {
      ok: false,
      action: 'rejected_prompt_too_large',
      compacted: false,
      resetNativeSession,
      errorCode: 'AGENT_PROMPT_TOO_LARGE',
      retryable: false,
      message: promptTooLargeMessage(totalTokens, budgetTokens),
      budgetTokens,
      windowTokens: window.windowTokens,
      windowSource: window.source,
      estimatedTokensBefore: totalTokens,
      estimatedTokensAfter: totalTokens,
      estimatedBytesBefore: totalBytes,
      estimatedBytesAfter: totalBytes,
      foldedTurnCount: 0,
      truncatedToolBlockCount: 0,
    };
  }

  const systemWithPreamble = parsed.preamble
    ? `${input.systemPrompt}\n\n${parsed.preamble}`
    : input.systemPrompt;

  const historyResult = enforceMessageHistoryContextBudget({
    systemPrompt: systemWithPreamble,
    messages: parsed.turns,
    model: input.model,
    agentId: input.agentId,
    metadataContextWindowTokens: input.metadataContextWindowTokens,
    overrideBudgetTokens: input.overrideBudgetTokens,
    maxBytes,
    keepRecentTurns: input.keepRecentTurns,
  });

  if (!historyResult.ok) {
    return {
      ...historyResult,
      resetNativeSession,
    };
  }

  const nextTranscript = historyResult.compacted
    ? renderDaemonTranscript(parsed.preamble, historyResult.messages)
    : input.transcript;

  const action: DaemonTranscriptBudgetPassOrCompacted['action'] = resetNativeSession
    ? 'session_reset_and_compacted'
    : historyResult.compacted
      ? 'compacted'
      : 'pass';

  return {
    ok: true,
    action,
    compacted: historyResult.compacted || resetNativeSession,
    resetNativeSession,
    transcript: nextTranscript,
    budgetTokens: historyResult.budgetTokens,
    windowTokens: historyResult.windowTokens,
    windowSource: historyResult.windowSource,
    estimatedTokensBefore: resetNativeSession
      ? Math.max(historyResult.estimatedTokensBefore, resumeTriggerTokens)
      : historyResult.estimatedTokensBefore,
    estimatedTokensAfter: historyResult.estimatedTokensAfter,
    estimatedBytesBefore: historyResult.estimatedBytesBefore,
    estimatedBytesAfter: historyResult.estimatedBytesAfter,
    foldedTurnCount: historyResult.foldedTurnCount,
    truncatedToolBlockCount: historyResult.truncatedToolBlockCount,
  };
}
