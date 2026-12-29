/**
 * Pure merged-site URL rewriter for Personal Agent (Odi) JSON API payloads.
 *
 * Persisted Personal Agent records keep canonical `APP_PUBLIC_ORIGIN` URLs so
 * external IM channels (Feishu, Slack, Discord) and standalone requests keep
 * working unchanged. When a request is forwarded from a merged host (for
 * example `https://open-design.ai/studio/odi`, where session cookies are
 * host-only on `open-design.ai` with `Path=/studio`), this helper rewrites
 * absolute `appOrigin` URLs in JSON responses to the merged host's public paths
 * while preserving:
 * - `links[].internalPath` (React Router already applies `basename="/studio"`)
 * - root-relative `artifacts[].{url,previewUrl,downloadUrl}` paths (Studio
 *   resolves them via `extractSameOriginLibraryAssetRef` / `apiPath` / `publicUrl`)
 * - third-party and non-`appOrigin` URLs
 */
import type { PublicBase } from '../../shared/public-base.ts';
import { publicLocation } from '../infra/merged-site.ts';

const TRAILING_URL_PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?', '*', '_', '~']);

function normalizeAppOrigin(appOrigin: string | null | undefined): string | null {
  const trimmed = appOrigin?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    // fail-open: invalid appOrigin disables merged-site rewriting instead of throwing.
    return null;
  }
}

/**
 * Lowercases ASCII uppercase letters (`A-Z`) only, guaranteeing 1:1 UTF-16 code-unit
 * index parity with `input` even when non-ASCII letters (such as Turkish `İ`) appear.
 */
function toAsciiLowerIndexPreserving(input: string): string {
  return input.replace(/[A-Z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 32));
}

function isAsciiAlnum(code: number): boolean {
  return (code >= 0x30 && code <= 0x39)
    || (code >= 0x41 && code <= 0x5a)
    || (code >= 0x61 && code <= 0x7a);
}

function isPrintableAsciiUrlChar(code: number): boolean {
  if (code < 0x21 || code > 0x7e) return false;
  // Stop on angle brackets, quotes, and backticks.
  return code !== 0x3c && code !== 0x3e && code !== 0x22 && code !== 0x27 && code !== 0x60;
}

function hasValidOriginBoundary(text: string, originEnd: number): boolean {
  if (originEnd >= text.length) return true;
  const code = text.charCodeAt(originEnd);
  if (code <= 0x20 || code > 0x7e) return true;
  const ch = text[originEnd]!;
  return ch === '/'
    || ch === '?'
    || ch === '#'
    || ch === ')'
    || ch === ']'
    || ch === '}'
    || ch === '<'
    || ch === '>'
    || ch === '"'
    || ch === "'"
    || ch === '`'
    || TRAILING_URL_PUNCTUATION.has(ch);
}

/**
 * Linear O(N) scan of a candidate URL token starting at `start`:
 * - consumes printable ASCII URL characters only (stops immediately on whitespace or any non-ASCII char, e.g. CJK)
 * - tracks nested `()`, `[]`, `{}` depths and stops BEFORE an unmatched closing delimiter
 */
function scanUrlTokenEnd(text: string, start: number): number {
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let i = start;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (!isPrintableAsciiUrlChar(code)) break;
    const ch = text[i]!;
    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      if (parenDepth === 0) break;
      parenDepth -= 1;
    } else if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']') {
      if (bracketDepth === 0) break;
      bracketDepth -= 1;
    } else if (ch === '{') {
      braceDepth += 1;
    } else if (ch === '}') {
      if (braceDepth === 0) break;
      braceDepth -= 1;
    }
    i += 1;
  }
  return i;
}

function rewriteAppOriginUrl(rawUrl: string, base: PublicBase, normalizedAppOrigin: string): string {
  if (!/^https?:\/\//i.test(rawUrl)) return rawUrl;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    // fail-open: leave malformed URLs unchanged.
    return rawUrl;
  }
  if (parsed.origin !== normalizedAppOrigin) return rawUrl;
  return publicLocation(rawUrl, base, normalizedAppOrigin);
}

function rewriteAppOriginUrlsInText(text: string, base: PublicBase, normalizedAppOrigin: string): string {
  if (!text) return text;
  const asciiLower = toAsciiLowerIndexPreserving(text);
  const originLen = normalizedAppOrigin.length;
  let matchStart = asciiLower.indexOf(normalizedAppOrigin);
  if (matchStart < 0) return text;

  let out = '';
  let emittedCursor = 0;
  let changed = false;

  while (matchStart >= 0) {
    const originEnd = matchStart + originLen;
    const precededByAlnum = matchStart > 0 && isAsciiAlnum(text.charCodeAt(matchStart - 1));
    if (precededByAlnum || !hasValidOriginBoundary(text, originEnd)) {
      matchStart = asciiLower.indexOf(normalizedAppOrigin, originEnd);
      continue;
    }

    const rawEnd = scanUrlTokenEnd(text, matchStart);
    let candidateEnd = rawEnd;
    while (candidateEnd > originEnd && TRAILING_URL_PUNCTUATION.has(text[candidateEnd - 1]!)) {
      candidateEnd -= 1;
    }

    const candidate = text.slice(matchStart, candidateEnd);
    const rewritten = rewriteAppOriginUrl(candidate, base, normalizedAppOrigin);
    if (rewritten !== candidate) {
      out += text.slice(emittedCursor, matchStart) + rewritten;
      emittedCursor = candidateEnd;
      changed = true;
      matchStart = asciiLower.indexOf(normalizedAppOrigin, candidateEnd);
    } else {
      matchStart = asciiLower.indexOf(normalizedAppOrigin, Math.max(rawEnd, originEnd));
    }
  }

  return changed ? out + text.slice(emittedCursor) : text;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function mapArrayIfChanged<T>(items: readonly T[], mapItem: (item: T) => T): readonly T[] {
  let changed = false;
  const next = items.map((item) => {
    const mapped = mapItem(item);
    if (mapped !== item) changed = true;
    return mapped;
  });
  return changed ? next : items;
}

function rewriteLink(item: unknown, base: PublicBase, normalizedAppOrigin: string): unknown {
  if (!isRecord(item) || typeof item.url !== 'string') return item;
  const nextUrl = rewriteAppOriginUrl(item.url, base, normalizedAppOrigin);
  if (nextUrl === item.url) return item;
  // Deliberately preserve `internalPath` untouched; Studio React Router owns `basename`.
  return { ...item, url: nextUrl };
}

function rewriteArtifact(item: unknown, base: PublicBase, normalizedAppOrigin: string): unknown {
  if (!isRecord(item)) return item;
  let next: Record<string, unknown> | null = null;
  for (const field of ['url', 'previewUrl', 'downloadUrl'] as const) {
    const raw = item[field];
    if (typeof raw !== 'string') continue;
    // Root-relative paths (e.g. `/motion-api/assets/.../file`) are untouched because
    // `rewriteAppOriginUrl` only rewrites absolute `appOrigin` URLs.
    const rewritten = rewriteAppOriginUrl(raw, base, normalizedAppOrigin);
    if (rewritten !== raw) {
      next ??= { ...item };
      next[field] = rewritten;
    }
  }
  return next ?? item;
}

function rewriteMessage(item: unknown, base: PublicBase, normalizedAppOrigin: string): unknown {
  if (!isRecord(item)) return item;
  let next: Record<string, unknown> | null = null;
  if (typeof item.text === 'string') {
    const nextText = rewriteAppOriginUrlsInText(item.text, base, normalizedAppOrigin);
    if (nextText !== item.text) {
      next ??= { ...item };
      next.text = nextText;
    }
  }
  if (Array.isArray(item.links)) {
    const nextLinks = mapArrayIfChanged(item.links, (link) => rewriteLink(link, base, normalizedAppOrigin));
    if (nextLinks !== item.links) {
      next ??= { ...item };
      next.links = nextLinks;
    }
  }
  if (Array.isArray(item.artifacts)) {
    const nextArtifacts = mapArrayIfChanged(item.artifacts, (art) => rewriteArtifact(art, base, normalizedAppOrigin));
    if (nextArtifacts !== item.artifacts) {
      next ??= { ...item };
      next.artifacts = nextArtifacts;
    }
  }
  if (isRecord(item.replyTo) && typeof item.replyTo.preview === 'string') {
    const nextPreview = rewriteAppOriginUrlsInText(item.replyTo.preview, base, normalizedAppOrigin);
    if (nextPreview !== item.replyTo.preview) {
      next ??= { ...item };
      next.replyTo = { ...item.replyTo, preview: nextPreview };
    }
  }
  return next ?? item;
}

function rewriteSession(item: unknown, base: PublicBase, normalizedAppOrigin: string): unknown {
  if (!isRecord(item)) return item;
  let next: Record<string, unknown> | null = null;
  for (const field of ['digest', 'previewText'] as const) {
    const raw = item[field];
    if (typeof raw !== 'string') continue;
    const rewritten = rewriteAppOriginUrlsInText(raw, base, normalizedAppOrigin);
    if (rewritten !== raw) {
      next ??= { ...item };
      next[field] = rewritten;
    }
  }
  if (Array.isArray(item.artifacts)) {
    const nextArtifacts = mapArrayIfChanged(item.artifacts, (art) => rewriteArtifact(art, base, normalizedAppOrigin));
    if (nextArtifacts !== item.artifacts) {
      next ??= { ...item };
      next.artifacts = nextArtifacts;
    }
  }
  return next ?? item;
}

function rewriteTextField(item: unknown, field: string, base: PublicBase, normalizedAppOrigin: string): unknown {
  if (!isRecord(item) || typeof item[field] !== 'string') return item;
  const raw = item[field] as string;
  const rewritten = rewriteAppOriginUrlsInText(raw, base, normalizedAppOrigin);
  return rewritten === raw ? item : { ...item, [field]: rewritten };
}

function rewriteContextStatus(item: unknown, base: PublicBase, normalizedAppOrigin: string): unknown {
  if (!isRecord(item) || !isRecord(item.latestCompaction)) return item;
  const nextLatest = rewriteTextField(item.latestCompaction, 'summary', base, normalizedAppOrigin);
  return nextLatest === item.latestCompaction ? item : { ...item, latestCompaction: nextLatest };
}

function rewritePayloadRecord(
  record: Record<string, unknown>,
  base: PublicBase,
  normalizedAppOrigin: string,
): Record<string, unknown> {
  if (typeof record.role === 'string' && typeof record.text === 'string' && isRecord(record.source)) {
    return rewriteMessage(record, base, normalizedAppOrigin) as Record<string, unknown>;
  }

  let next: Record<string, unknown> | null = null;

  for (const field of ['memoryDigest', 'summary', 'compactedDigest'] as const) {
    const raw = record[field];
    if (typeof raw !== 'string') continue;
    const rewritten = rewriteAppOriginUrlsInText(raw, base, normalizedAppOrigin);
    if (rewritten !== raw) {
      next ??= { ...record };
      next[field] = rewritten;
    }
  }

  if (isRecord(record.profile)) {
    const mapped = rewriteTextField(record.profile, 'compactedDigest', base, normalizedAppOrigin);
    if (mapped !== record.profile) {
      next ??= { ...record };
      next.profile = mapped;
    }
  }
  if (isRecord(record.chapter)) {
    const mapped = rewriteTextField(record.chapter, 'summary', base, normalizedAppOrigin);
    if (mapped !== record.chapter) {
      next ??= { ...record };
      next.chapter = mapped;
    }
  }
  if (isRecord(record.contextStatus)) {
    const mapped = rewriteContextStatus(record.contextStatus, base, normalizedAppOrigin);
    if (mapped !== record.contextStatus) {
      next ??= { ...record };
      next.contextStatus = mapped;
    }
  }
  if (isRecord(record.userMessage)) {
    const mapped = rewriteMessage(record.userMessage, base, normalizedAppOrigin);
    if (mapped !== record.userMessage) {
      next ??= { ...record };
      next.userMessage = mapped;
    }
  }
  if (isRecord(record.assistantMessage)) {
    const mapped = rewriteMessage(record.assistantMessage, base, normalizedAppOrigin);
    if (mapped !== record.assistantMessage) {
      next ??= { ...record };
      next.assistantMessage = mapped;
    }
  }
  if (isRecord(record.state)) {
    const mapped = rewritePayloadRecord(record.state, base, normalizedAppOrigin);
    if (mapped !== record.state) {
      next ??= { ...record };
      next.state = mapped;
    }
  }
  if (Array.isArray(record.messages)) {
    const mapped = mapArrayIfChanged(record.messages, (msg) => rewriteMessage(msg, base, normalizedAppOrigin));
    if (mapped !== record.messages) {
      next ??= { ...record };
      next.messages = mapped;
    }
  }
  if (Array.isArray(record.memories)) {
    const mapped = mapArrayIfChanged(record.memories, (mem) => rewriteTextField(mem, 'content', base, normalizedAppOrigin));
    if (mapped !== record.memories) {
      next ??= { ...record };
      next.memories = mapped;
    }
  }
  if (Array.isArray(record.briefs)) {
    const mapped = mapArrayIfChanged(record.briefs, (brief) => rewriteTextField(brief, 'body', base, normalizedAppOrigin));
    if (mapped !== record.briefs) {
      next ??= { ...record };
      next.briefs = mapped;
    }
  }
  if (Array.isArray(record.compactions)) {
    const mapped = mapArrayIfChanged(record.compactions, (chapter) =>
      rewriteTextField(chapter, 'summary', base, normalizedAppOrigin),
    );
    if (mapped !== record.compactions) {
      next ??= { ...record };
      next.compactions = mapped;
    }
  }
  if (Array.isArray(record.hits)) {
    const mapped = mapArrayIfChanged(record.hits, (hit) => rewriteTextField(hit, 'snippet', base, normalizedAppOrigin));
    if (mapped !== record.hits) {
      next ??= { ...record };
      next.hits = mapped;
    }
  }
  if (isRecord(record.session)) {
    const mapped = rewriteSession(record.session, base, normalizedAppOrigin);
    if (mapped !== record.session) {
      next ??= { ...record };
      next.session = mapped;
    }
  }
  if (Array.isArray(record.sessions)) {
    const mapped = mapArrayIfChanged(record.sessions, (session) => rewriteSession(session, base, normalizedAppOrigin));
    if (mapped !== record.sessions) {
      next ??= { ...record };
      next.sessions = mapped;
    }
  }
  if (Array.isArray(record.activities)) {
    const mapped = mapArrayIfChanged(record.activities, (act) => rewriteTextField(act, 'summary', base, normalizedAppOrigin));
    if (mapped !== record.activities) {
      next ??= { ...record };
      next.activities = mapped;
    }
  }
  if (Array.isArray(record.schedules)) {
    const mapped = mapArrayIfChanged(record.schedules, (sched) =>
      rewriteTextField(sched, 'lastResultSummary', base, normalizedAppOrigin),
    );
    if (mapped !== record.schedules) {
      next ??= { ...record };
      next.schedules = mapped;
    }
  }

  return next ?? record;
}

/** Rewrites a single absolute `appOrigin` URL to the merged host's public URL; leaves all other values unchanged. */
export function rewriteAppOriginUrlForMergedSite(
  rawUrl: string,
  base: PublicBase | null | undefined,
  appOrigin: string | null | undefined,
): string {
  const normalizedAppOrigin = base ? normalizeAppOrigin(appOrigin) : null;
  if (!base || !normalizedAppOrigin) return rawUrl;
  return rewriteAppOriginUrl(rawUrl, base, normalizedAppOrigin);
}

/** Rewrites inline absolute `appOrigin` URLs in text while preserving surrounding Markdown, CJK text, and punctuation. */
export function rewriteAppOriginUrlsInTextForMergedSite(
  text: string,
  base: PublicBase | null | undefined,
  appOrigin: string | null | undefined,
): string {
  const normalizedAppOrigin = base ? normalizeAppOrigin(appOrigin) : null;
  if (!base || !normalizedAppOrigin) return text;
  return rewriteAppOriginUrlsInText(text, base, normalizedAppOrigin);
}

/**
 * Rewrites absolute `appOrigin` URLs inside a Personal Agent HTTP response payload for merged-site requests.
 * Returns the original payload reference untouched when `base` or `appOrigin` is absent or nothing changes.
 */
export function rewritePersonalAgentPayloadForMergedSite<T>(
  payload: T,
  base: PublicBase | null | undefined,
  appOrigin: string | null | undefined,
): T {
  const normalizedAppOrigin = base ? normalizeAppOrigin(appOrigin) : null;
  if (!base || !normalizedAppOrigin || !isRecord(payload)) return payload;
  return rewritePayloadRecord(payload, base, normalizedAppOrigin) as T;
}
