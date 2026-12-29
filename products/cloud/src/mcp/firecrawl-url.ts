import { isIP } from 'node:net';
import { isPublicAddress } from '../../gateway/network.ts';
import { CloudError } from '../contracts/errors.ts';

export const DEFAULT_FIRECRAWL_API_URL = 'https://api.firecrawl.dev';
const COUNTRY_CODE_RE = /^[A-Z]{2}$/;

const GENERIC_URL_NOISE_TOKENS = new Set([
  'www', 'm', 'mobile', 'web', 'app', 'shop', 'shopping', 'store', 'product', 'products',
  'item', 'items', 'detail', 'details', 'view', 'page', 'pages', 'post', 'posts', 'article',
  'articles', 'p', 'dp', 'gp', 's', 'index', 'home', 'en', 'ko', 'ja', 'zh', 'com', 'net', 'org', 'co', 'io',
]);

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

export function normalizeFirecrawlApiBase(rawApiUrl: string | undefined): string {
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

export function safePublicHref(raw: unknown): string | undefined {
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

/**
 * Extracts concise, domain-agnostic literal identifiers (site label + meaningful path segments)
 * from any URL so fallback web search can use exact URL tokens instead of verbose guessed prose.
 */
export function extractLiteralUrlTokens(rawUrl: string): string[] {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    // fail-open: return empty token list for unparseable URLs.
    return [];
  }
  const tokens: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    const cleaned = raw.trim().replace(/^@+/, '').replace(/\.(?:html?|php|aspx?|jsp)$/i, '');
    if (!cleaned || cleaned.length < 2 || cleaned.length > 80) return;
    const lower = cleaned.toLowerCase();
    if (GENERIC_URL_NOISE_TOKENS.has(lower) || seen.has(lower)) return;
    seen.add(lower);
    tokens.push(cleaned);
  };

  const hostParts = parsed.hostname.toLowerCase().split('.').filter(Boolean);
  const meaningfulHost = hostParts.filter(part => !GENERIC_URL_NOISE_TOKENS.has(part) && part.length >= 2);
  const siteLabel = meaningfulHost.length > 0 ? meaningfulHost[meaningfulHost.length - 1] : undefined;

  for (const segment of parsed.pathname.split('/').filter(Boolean)) {
    let decoded = segment;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      // fail-open: keep raw path segment if percent-encoding is malformed.
    }
    push(decoded);
    if (tokens.length >= 4) break;
  }
  if (siteLabel) push(siteLabel);
  return tokens.slice(0, 5);
}

export function normalizeCountryCode(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw !== 'string') {
    throw new CloudError('INVALID_ARGUMENT', 'country must be a 2-letter ISO country code (e.g. "US", "KR").', {
      status: 400,
      applied: false,
    });
  }
  const normalized = raw.trim().toUpperCase();
  if (!COUNTRY_CODE_RE.test(normalized)) {
    throw new CloudError('INVALID_ARGUMENT', 'country must be a 2-letter ISO country code (e.g. "US", "KR").', {
      status: 400,
      applied: false,
    });
  }
  return normalized;
}
