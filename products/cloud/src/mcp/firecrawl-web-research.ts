import { isIP } from 'node:net';
import { isPublicAddress, readCappedText, type Fetcher } from '../../gateway/network.ts';
import type { KernelToolDefinition } from '../../shared/opendesign-kernel-tools.ts';
import { validateInput } from '../../shared/phase1-tools.ts';
import type { AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { AppConfig } from '../infra/config.ts';
import { requireToolScopes } from './tool-scopes.ts';

export const FIRECRAWL_WEB_RESEARCH_TOOL_NAME = 'opendesign_web_research';
export const DEFAULT_FIRECRAWL_API_URL = 'https://api.firecrawl.dev';
export const DEFAULT_FIRECRAWL_MAX_CALLS_PER_5M = 12;
export const DEFAULT_FIRECRAWL_MAX_CALLS_PER_HOUR = 60;

const SCRAPE_TIMEOUT_MS = 35_000;
const SEARCH_TIMEOUT_MS = 25_000;
const FIRECRAWL_SCRAPE_UPSTREAM_TIMEOUT_MS = 25_000;
const MAX_UPSTREAM_BODY_BYTES = 2 * 1024 * 1024;
const MAX_SCRAPE_MARKDOWN_CHARS = 12_000;
const MAX_SCRAPE_LINKS = 30;
const MAX_SCRAPE_IMAGES = 12;
const MAX_SEARCH_LIMIT = 8;
const DEFAULT_SEARCH_LIMIT = 5;
const MAX_SEARCH_DESCRIPTION_CHARS = 600;
const MAX_SEARCH_SNIPPET_CHARS = 1_200;

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.lan',
  '.home.arpa',
  '.svc',
  '.cluster.local',
] as const;

const BLOCKED_EXACT_HOSTS = new Set([
  'localhost',
  'metadata.google.internal',
  'metadata.goog',
  'kubernetes.default',
  'kubernetes.default.svc',
]);

const CAPTCHA_OR_BOT_WALL_RE = new RegExp(
  [
    'captcha',
    'verify you are human',
    'security verification',
    'attention required!\\s*\\|\\s*cloudflare',
    'enable javascript and cookies to continue',
    'just a moment\\.\\.\\.',
    'robot check',
    'access denied',
    'too many requests',
  ].join('|'),
  'i',
);

const LOGIN_WALL_RE = /(?:please\s+sign\s+in|log\s+in\s+to\s+continue|sign\s+in\s+to\s+view)/i;
const IMAGE_URL_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif)(?:[?#]|$)/i;
const MARKDOWN_IMAGE_RE = /!\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/gi;

export const firecrawlWebResearchTool: KernelToolDefinition = {
  name: FIRECRAWL_WEB_RESEARCH_TOOL_NAME,
  title: 'OpenDesign Web Research',
  description:
    'Read a public webpage or search the public web via Firecrawl Cloud. ' +
    'Use action="scrape" with url to extract rendered markdown, metadata, ogImage, imageUrls, and links. ' +
    'If scrape reports blocked=true (HTTP 429/490/403, CAPTCHA, or login wall), do NOT retry the same URL; ' +
    'switch to action="search" with a focused query (brand/store/product ID or page topic) to recover public facts. ' +
    'Read-only; rejects private/internal hosts.',
  inputSchema: {
    type: 'object',
    required: ['action'],
    additionalProperties: false,
    properties: {
      action: {
        type: 'string',
        enum: ['scrape', 'search'],
        description: '"scrape" extracts rendered content and metadata from a public URL; "search" queries public web pages.',
      },
      url: {
        type: 'string',
        minLength: 8,
        maxLength: 2048,
        description: 'Public http(s) URL to inspect (required when action="scrape").',
      },
      query: {
        type: 'string',
        minLength: 2,
        maxLength: 300,
        description: 'Focused public web search query (required when action="search").',
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: MAX_SEARCH_LIMIT,
        description: 'Max search results for action="search" (default 5, max 8).',
      },
      onlyMainContent: {
        type: 'boolean',
        description: 'For action="scrape", strip navigation and footer chrome (default true).',
      },
      waitForMs: {
        type: 'integer',
        minimum: 0,
        maximum: 5000,
        description: 'Optional JS settle delay in ms for action="scrape" (0-5000).',
      },
    },
  },
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  _meta: {
    'opendesign/shelfCommit': false,
  },
};

export type FirecrawlWebResearchAction = 'scrape' | 'search';

export interface FirecrawlWebResearchArgs {
  action: FirecrawlWebResearchAction;
  url?: string;
  query?: string;
  limit?: number;
  onlyMainContent?: boolean;
  waitForMs?: number;
}

export interface FirecrawlWebResearchOptions {
  apiKey: string;
  apiUrl?: string;
  workspaceId: string;
  rateLimiter?: FirecrawlWorkspaceRateLimiter;
  fetcher?: Fetcher;
  now?: () => number;
}

/**
 * Validates that a target URL is a public http(s) URL without embedded credentials or internal/private host targets.
 */
export function validatePublicResearchUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') {
    throw new CloudError('INVALID_ARGUMENT', 'action="scrape" requires a valid public http(s) url.', {
      status: 400,
      applied: false,
    });
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new CloudError('INVALID_ARGUMENT', 'Target url must be between 8 and 2048 characters.', {
      status: 400,
      applied: false,
    });
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new CloudError('INVALID_ARGUMENT', 'Target url is not a valid URL.', {
      status: 400,
      applied: false,
    });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new CloudError('INVALID_ARGUMENT', 'Only public http:// and https:// URLs are supported.', {
      status: 400,
      applied: false,
    });
  }
  if (parsed.username || parsed.password) {
    throw new CloudError('INVALID_ARGUMENT', 'URLs with embedded credentials are not allowed.', {
      status: 400,
      applied: false,
    });
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname) {
    throw new CloudError('INVALID_ARGUMENT', 'Target url must include a valid hostname.', {
      status: 400,
      applied: false,
    });
  }
  if (
    BLOCKED_EXACT_HOSTS.has(hostname)
    || BLOCKED_HOST_SUFFIXES.some(suffix => hostname.endsWith(suffix))
  ) {
    throw new CloudError('INVALID_ARGUMENT', 'Private, loopback, or cluster-internal hosts are not allowed.', {
      status: 400,
      applied: false,
    });
  }
  const ipFamily = isIP(hostname);
  if (ipFamily !== 0) {
    if (!isPublicAddress(hostname)) {
      throw new CloudError('INVALID_ARGUMENT', 'Non-public IP addresses are not allowed.', {
        status: 400,
        applied: false,
      });
    }
  } else if (!hostname.includes('.')) {
    throw new CloudError('INVALID_ARGUMENT', 'Target url must use a fully qualified public domain name.', {
      status: 400,
      applied: false,
    });
  }
  return parsed.href;
}

function normalizeFirecrawlApiBase(rawApiUrl: string | undefined): string {
  const candidate = (rawApiUrl?.trim() || DEFAULT_FIRECRAWL_API_URL).replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new CloudError('SERVICE_UNAVAILABLE', 'Web research provider endpoint is misconfigured.', {
      status: 503,
      applied: false,
    });
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new CloudError('SERVICE_UNAVAILABLE', 'Web research provider endpoint must use clean HTTPS.', {
      status: 503,
      applied: false,
    });
  }
  return parsed.href.replace(/\/+$/, '');
}

/**
 * In-memory per-workspace sliding-window limiter protecting Firecrawl Cloud credits from runaway loops.
 */
export class FirecrawlWorkspaceRateLimiter {
  private readonly maxPer5m: number;
  private readonly maxPerHour: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(options?: { maxPer5m?: number; maxPerHour?: number }) {
    this.maxPer5m = Math.max(1, options?.maxPer5m ?? DEFAULT_FIRECRAWL_MAX_CALLS_PER_5M);
    this.maxPerHour = Math.max(this.maxPer5m, options?.maxPerHour ?? DEFAULT_FIRECRAWL_MAX_CALLS_PER_HOUR);
  }

  consume(workspaceId: string, nowMs = Date.now()): { allowed: true } | { allowed: false; retryAfterSec: number; window: '5m' | '1h' } {
    const key = workspaceId.trim() || 'default';
    const hourCutoff = nowMs - 3_600_000;
    const fiveMinCutoff = nowMs - 300_000;
    const existing = (this.buckets.get(key) ?? []).filter(ts => ts > hourCutoff);

    const recent5m = existing.filter(ts => ts > fiveMinCutoff);
    if (recent5m.length >= this.maxPer5m) {
      this.buckets.set(key, existing);
      const retryAfterSec = Math.max(1, Math.ceil((recent5m[0]! + 300_000 - nowMs) / 1000));
      return { allowed: false, retryAfterSec, window: '5m' };
    }
    if (existing.length >= this.maxPerHour) {
      this.buckets.set(key, existing);
      const retryAfterSec = Math.max(1, Math.ceil((existing[0]! + 3_600_000 - nowMs) / 1000));
      return { allowed: false, retryAfterSec, window: '1h' };
    }

    existing.push(nowMs);
    this.buckets.set(key, existing);

    // Opportunistic sweep to keep map bounded on long-lived processes.
    if (this.buckets.size > 500) {
      for (const [bucketKey, timestamps] of this.buckets) {
        const live = timestamps.filter(ts => ts > hourCutoff);
        if (live.length === 0) this.buckets.delete(bucketKey);
        else this.buckets.set(bucketKey, live);
      }
    }
    return { allowed: true };
  }
}

function truncateText(text: string, maxChars: number): { value: string; truncated: boolean } {
  if (text.length <= maxChars) return { value: text, truncated: false };
  return {
    value: `${text.slice(0, maxChars).trimEnd()}\n\n...[truncated ${text.length - maxChars} chars]`,
    truncated: true,
  };
}

function safePublicHref(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    if (parsed.username || parsed.password) return undefined;
    return parsed.href;
  } catch {
    // fail-open: invalid or malformed href entries from scraped pages are skipped.
    return undefined;
  }
}

function pickString(value: unknown, maxLen = 500): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length <= maxLen ? trimmed : trimmed.slice(0, maxLen);
}

function detectBlockedScrape(
  statusCode: number | undefined,
  title: string | undefined,
  markdown: string,
): { blocked: true; blockReason: 'captcha' | 'rate_limited' | 'forbidden' | 'login_wall' } | { blocked: false } {
  const combinedSample = `${title ?? ''}\n${markdown.slice(0, 2500)}`;
  const shortContent = markdown.trim().length < 2_500;

  if (statusCode === 429) {
    return { blocked: true, blockReason: 'rate_limited' };
  }
  if (statusCode === 490) {
    return { blocked: true, blockReason: 'captcha' };
  }
  if (statusCode === 401) {
    return { blocked: true, blockReason: 'login_wall' };
  }
  if (statusCode === 403) {
    return {
      blocked: true,
      blockReason: CAPTCHA_OR_BOT_WALL_RE.test(combinedSample) ? 'captcha' : 'forbidden',
    };
  }
  if (shortContent && CAPTCHA_OR_BOT_WALL_RE.test(combinedSample)) {
    return { blocked: true, blockReason: 'captcha' };
  }
  if (shortContent && LOGIN_WALL_RE.test(combinedSample)) {
    return { blocked: true, blockReason: 'login_wall' };
  }
  return { blocked: false };
}

function extractImageUrls(ogImage: string | undefined, markdown: string, links: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (raw: unknown) => {
    if (out.length >= MAX_SCRAPE_IMAGES) return;
    const href = safePublicHref(raw);
    if (!href || seen.has(href)) return;
    seen.add(href);
    out.push(href);
  };
  if (ogImage) push(ogImage);
  for (const match of markdown.matchAll(MARKDOWN_IMAGE_RE)) {
    push(match[1]);
    if (out.length >= MAX_SCRAPE_IMAGES) break;
  }
  for (const link of links) {
    if (IMAGE_URL_EXT_RE.test(link)) push(link);
    if (out.length >= MAX_SCRAPE_IMAGES) break;
  }
  return out;
}

async function callFirecrawlJson(
  fetcher: Fetcher,
  endpoint: string,
  apiKey: string,
  body: Record<string, unknown>,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetcher(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const errName = error instanceof Error ? error.name : '';
    if (errName === 'TimeoutError' || errName === 'AbortError') {
      throw new CloudError('TIMEOUT', 'Web research request timed out.', {
        status: 504,
        applied: false,
        retryable: true,
      });
    }
    throw new CloudError('SERVICE_UNAVAILABLE', 'Web research provider request failed.', {
      status: 503,
      applied: false,
      retryable: true,
    });
  }

  if (!response.ok) {
    // Discard body without echoing upstream error details that could reflect tokens.
    await response.body?.cancel().catch(() => {});
    if (response.status === 401 || response.status === 403) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Web research provider credentials were rejected.', {
        status: 503,
        applied: false,
      });
    }
    if (response.status === 402) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Web research provider credit quota is exhausted.', {
        status: 503,
        applied: false,
      });
    }
    if (response.status === 429) {
      throw new CloudError(
        'RATE_LIMITED',
        'Web research provider rate limit reached. Ask the user for a screenshot or retry shortly.',
        { status: 429, applied: false, retryable: true },
      );
    }
    if (response.status === 408 || response.status === 504) {
      throw new CloudError('TIMEOUT', 'Web research upstream request timed out.', {
        status: 504,
        applied: false,
        retryable: true,
      });
    }
    throw new CloudError('SERVICE_UNAVAILABLE', `Web research provider returned HTTP ${response.status}.`, {
      status: 502,
      applied: false,
      retryable: response.status >= 500,
    });
  }

  const rawText = await readCappedText(response, MAX_UPSTREAM_BODY_BYTES);
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new CloudError('SERVICE_UNAVAILABLE', 'Web research provider returned invalid JSON.', {
      status: 502,
      applied: false,
    });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CloudError('SERVICE_UNAVAILABLE', 'Web research provider returned an unexpected response.', {
      status: 502,
      applied: false,
    });
  }
  return parsed as Record<string, unknown>;
}

function enforceRateLimit(
  rateLimiter: FirecrawlWorkspaceRateLimiter | undefined,
  workspaceId: string,
  nowMs: number,
): void {
  const rate = rateLimiter?.consume(workspaceId, nowMs);
  if (rate && 'retryAfterSec' in rate) {
    throw new CloudError(
      'RATE_LIMITED',
      `Web research workspace rate limit reached (${rate.window} cap). Retry in ${rate.retryAfterSec}s or ask the user for a screenshot/details.`,
      { status: 429, applied: false, retryable: true, details: { retryAfterSec: rate.retryAfterSec } },
    );
  }
}

export async function executeFirecrawlWebResearch(
  args: Record<string, unknown>,
  options: FirecrawlWebResearchOptions,
): Promise<Record<string, unknown>> {
  const apiKey = options.apiKey.trim();
  if (!apiKey) {
    throw new CloudError('SERVICE_UNAVAILABLE', 'Web research is not configured in this environment.', {
      status: 503,
      applied: false,
    });
  }

  const action = args.action;
  if (action !== 'scrape' && action !== 'search') {
    throw new CloudError('INVALID_ARGUMENT', 'action must be "scrape" or "search".', {
      status: 400,
      applied: false,
    });
  }

  const baseUrl = normalizeFirecrawlApiBase(options.apiUrl);
  const fetcher = options.fetcher ?? fetch;
  const nowMs = options.now ? options.now() : Date.now();

  if (action === 'scrape') {
    const validatedUrl = validatePublicResearchUrl(args.url);
    enforceRateLimit(options.rateLimiter, options.workspaceId, nowMs);

    const onlyMainContent = typeof args.onlyMainContent === 'boolean' ? args.onlyMainContent : true;
    const waitForMs =
      typeof args.waitForMs === 'number' && Number.isFinite(args.waitForMs)
        ? Math.min(Math.max(Math.trunc(args.waitForMs), 0), 5_000)
        : 0;

    const payload = await callFirecrawlJson(
      fetcher,
      `${baseUrl}/v2/scrape`,
      apiKey,
      {
        url: validatedUrl,
        formats: ['markdown', 'links'],
        onlyMainContent,
        timeout: FIRECRAWL_SCRAPE_UPSTREAM_TIMEOUT_MS,
        ...(waitForMs > 0 ? { waitFor: waitForMs } : {}),
      },
      SCRAPE_TIMEOUT_MS,
    );

    if (payload.success === false) {
      return {
        ok: false,
        action: 'scrape',
        url: validatedUrl,
        blocked: true,
        blockReason: 'scrape_failed',
        hint: 'Page scrape failed. Do NOT retry scraping this same URL; try action="search" with the brand/store/product ID or page topic, or ask the user for a screenshot.',
      };
    }

    const data =
      payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
        ? (payload.data as Record<string, unknown>)
        : {};
    const rawMeta =
      data.metadata && typeof data.metadata === 'object' && !Array.isArray(data.metadata)
        ? (data.metadata as Record<string, unknown>)
        : {};
    const rawMarkdown = typeof data.markdown === 'string' ? data.markdown : '';
    const statusCode =
      typeof rawMeta.statusCode === 'number' && Number.isFinite(rawMeta.statusCode)
        ? Math.trunc(rawMeta.statusCode)
        : undefined;
    const title = pickString(rawMeta.title, 300);
    const description = pickString(rawMeta.description ?? rawMeta.ogDescription, 600);
    const ogImage = safePublicHref(rawMeta.ogImage ?? rawMeta['og:image']);
    const sourceURL = safePublicHref(rawMeta.sourceURL ?? rawMeta.url) ?? validatedUrl;
    const language = pickString(rawMeta.language, 32);

    const blockCheck = detectBlockedScrape(statusCode, title, rawMarkdown);
    if (blockCheck.blocked) {
      return {
        ok: false,
        action: 'scrape',
        url: validatedUrl,
        blocked: true,
        blockReason: blockCheck.blockReason,
        ...(statusCode !== undefined ? { statusCode } : {}),
        ...(title ? { title } : {}),
        hint:
          'Target page blocked automated scraping. Do NOT retry scraping this same URL. ' +
          'Call opendesign_web_research(action="search", query="...") using the brand, store, and product ID or topic to look up public facts; ' +
          'for real-product marketing visuals, if you still lack a verified product photo, stop and ask the user for a product photo or page screenshot.',
      };
    }

    const rawLinks = Array.isArray(data.links) ? data.links : [];
    const seenLinks = new Set<string>();
    const links: string[] = [];
    for (const item of rawLinks) {
      if (links.length >= MAX_SCRAPE_LINKS) break;
      const href = safePublicHref(item);
      if (!href || seenLinks.has(href)) continue;
      seenLinks.add(href);
      links.push(href);
    }

    const imageUrls = extractImageUrls(ogImage, rawMarkdown, links);
    const trimmedMarkdown = rawMarkdown.trim();
    const { value: markdown, truncated } = truncateText(trimmedMarkdown, MAX_SCRAPE_MARKDOWN_CHARS);
    const emptyContent = trimmedMarkdown.length < 40 && !title && !description;

    return {
      ok: !emptyContent,
      action: 'scrape',
      url: validatedUrl,
      ...(statusCode !== undefined ? { statusCode } : {}),
      ...(emptyContent ? { blocked: true, blockReason: 'empty_shell' } : {}),
      metadata: {
        ...(title ? { title } : {}),
        ...(description ? { description } : {}),
        ...(ogImage ? { ogImage } : {}),
        sourceURL,
        ...(language ? { language } : {}),
      },
      imageUrls,
      links,
      markdown,
      truncated,
      ...(emptyContent
        ? {
            hint:
              'Page rendered little or no readable content (likely an empty client-side shell or gated page). ' +
              'Try opendesign_web_research(action="search", query="...") once for public facts, or ask the user for a screenshot.',
          }
        : {}),
    };
  }

  // action === 'search'
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (query.length < 2 || query.length > 300) {
    throw new CloudError('INVALID_ARGUMENT', 'action="search" requires a query between 2 and 300 characters.', {
      status: 400,
      applied: false,
    });
  }

  enforceRateLimit(options.rateLimiter, options.workspaceId, nowMs);

  const limit =
    typeof args.limit === 'number' && Number.isFinite(args.limit)
      ? Math.min(Math.max(Math.trunc(args.limit), 1), MAX_SEARCH_LIMIT)
      : DEFAULT_SEARCH_LIMIT;

  const payload = await callFirecrawlJson(
    fetcher,
    `${baseUrl}/v2/search`,
    apiKey,
    { query, limit },
    SEARCH_TIMEOUT_MS,
  );

  const rawData = payload.data;
  const rawItems: unknown[] = Array.isArray(rawData)
    ? rawData
    : rawData && typeof rawData === 'object' && Array.isArray((rawData as { web?: unknown }).web)
      ? ((rawData as { web: unknown[] }).web)
      : [];

  const results: Array<{ title?: string; url: string; description?: string; snippet?: string }> = [];
  for (const entry of rawItems) {
    if (results.length >= limit) break;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const href = safePublicHref(item.url);
    if (!href) continue;
    const title = pickString(item.title, 300);
    const description = pickString(item.description, MAX_SEARCH_DESCRIPTION_CHARS);
    const snippet =
      typeof item.markdown === 'string' && item.markdown.trim()
        ? truncateText(item.markdown.trim(), MAX_SEARCH_SNIPPET_CHARS).value
        : undefined;
    results.push({
      ...(title ? { title } : {}),
      url: href,
      ...(description ? { description } : {}),
      ...(snippet ? { snippet } : {}),
    });
  }

  return {
    ok: true,
    action: 'search',
    query,
    count: results.length,
    results,
    hint:
      results.length > 0
        ? 'Public web search results returned. Cross-check product facts across results; for real-product marketing visuals, if you still do not have a verified real product photo, stop and ask the user to upload a product photo or page screenshot rather than inventing visuals.'
        : 'No public web results matched this query. Do not fabricate product facts; ask the user for a product photo, screenshot, or key details.',
  };
}

export async function dispatchPilotWebResearch(
  auth: AuthContext,
  argsObj: Record<string, unknown>,
  config: Pick<AppConfig, 'FIRECRAWL_API_KEY' | 'FIRECRAWL_API_URL'>,
  rateLimiter: FirecrawlWorkspaceRateLimiter,
  fetcher?: Fetcher,
): Promise<{ content: Array<{ type: 'text'; text: string }>; structuredContent: Record<string, unknown> }> {
  validateInput(firecrawlWebResearchTool.inputSchema, argsObj);
  requireToolScopes(auth, ['mcp:tools']);
  const result = await executeFirecrawlWebResearch(argsObj, {
    apiKey: config.FIRECRAWL_API_KEY ?? '',
    apiUrl: config.FIRECRAWL_API_URL,
    workspaceId: auth.workspaceId,
    rateLimiter,
    ...(fetcher ? { fetcher } : {}),
  });
  return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
}
