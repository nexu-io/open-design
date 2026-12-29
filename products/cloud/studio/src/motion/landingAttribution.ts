const SESSION_STORAGE_NAME = 'openmotion:landing-attribution';
const CODE_PATTERN = /^[A-Za-z0-9_.-]{1,128}$/;
const DOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

export type LandingReferrerKind =
  | 'direct'
  | 'internal'
  | 'wechat'
  | 'x'
  | 'discord'
  | 'reddit'
  | 'search'
  | 'other';

export interface LandingAttributionFields {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  referring_domain?: string;
  referrer_kind?: LandingReferrerKind;
}

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;

let cachedAttribution: LandingAttributionFields | null = null;

function sanitizeCodeValue(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  // Normalize whitespace to underscores so real campaign tags pass the strict `code` validator safely.
  const normalized = trimmed.replace(/\s+/g, '_').slice(0, 128);
  return CODE_PATTERN.test(normalized) ? normalized : undefined;
}

export function parseExternalReferringDomain(rawReferrer: string | undefined | null, currentHostname?: string | null): string | undefined {
  if (typeof rawReferrer !== 'string') return undefined;
  const trimmed = rawReferrer.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    const host = parsed.hostname.toLowerCase();
    if (!host || host.length > 128 || !DOMAIN_PATTERN.test(host)) return undefined;
    const selfHost = typeof currentHostname === 'string' ? currentHostname.trim().toLowerCase() : '';
    if (selfHost && host === selfHost) return undefined;
    return host;
  } catch {
    return undefined;
  }
}

export function classifyReferrerKind(referringDomain: string | undefined): LandingReferrerKind {
  if (!referringDomain) return 'direct';
  const host = referringDomain.toLowerCase();
  if (
    host === 'open-design.ai' ||
    host.endsWith('.open-design.ai') ||
    host === 'openmotion.ai' ||
    host.endsWith('.openmotion.ai')
  ) {
    return 'internal';
  }
  if (host.includes('weixin') || host.includes('wechat')) return 'wechat';
  if (host === 'x.com' || host.endsWith('.x.com') || host === 'twitter.com' || host.endsWith('.twitter.com') || host === 't.co') {
    return 'x';
  }
  if (host === 'discord.com' || host.endsWith('.discord.com') || host === 'discord.gg') return 'discord';
  if (host === 'reddit.com' || host.endsWith('.reddit.com') || host === 'redd.it') return 'reddit';
  if (
    host.includes('google.') ||
    host === 'bing.com' ||
    host.endsWith('.bing.com') ||
    host === 'baidu.com' ||
    host.endsWith('.baidu.com') ||
    host === 'duckduckgo.com' ||
    host.endsWith('.duckduckgo.com') ||
    host === 'yahoo.com' ||
    host.endsWith('.yahoo.com') ||
    host.includes('yandex.')
  ) {
    return 'search';
  }
  return 'other';
}

function readStoredAttribution(): LandingAttributionFields {
  if (cachedAttribution) return { ...cachedAttribution };
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.sessionStorage?.getItem(SESSION_STORAGE_NAME);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: LandingAttributionFields = {};
    for (const key of UTM_KEYS) {
      const clean = sanitizeCodeValue(parsed[key]);
      if (clean) out[key] = clean;
    }
    const domain = typeof parsed.referring_domain === 'string' && DOMAIN_PATTERN.test(parsed.referring_domain)
      ? parsed.referring_domain
      : undefined;
    if (domain) {
      out.referring_domain = domain;
      out.referrer_kind = classifyReferrerKind(domain);
    } else if (parsed.referrer_kind === 'direct') {
      out.referrer_kind = 'direct';
    }
    cachedAttribution = out;
    return { ...out };
  } catch {
    return {};
  }
}

function writeStoredAttribution(fields: LandingAttributionFields): void {
  cachedAttribution = { ...fields };
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.setItem(SESSION_STORAGE_NAME, JSON.stringify(fields));
  } catch {
    // Storage may be unavailable in private browsing or sandboxed iframes.
  }
}

/**
 * Captures real external UTM parameters and sanitized `document.referrer` hostname on Cloud Web landing,
 * persisting them across SPA navigation within the session. Never fabricates a fallback `utm_source`.
 */
export function captureLandingAttribution(options?: {
  search?: string;
  referrer?: string;
  hostname?: string;
  dnt?: boolean;
}): LandingAttributionFields {
  const dnt = options?.dnt ?? (typeof navigator !== 'undefined' && navigator.doNotTrack === '1');
  if (dnt) return {};
  if (typeof window === 'undefined' && !options) return {};

  const existing = readStoredAttribution();
  const next: LandingAttributionFields = { ...existing };

  const search = options?.search ?? (typeof window !== 'undefined' ? window.location.search : '');
  const params = new URLSearchParams(search);
  const incomingUtms: Partial<Record<(typeof UTM_KEYS)[number], string>> = {};
  let hasIncomingUtm = false;
  for (const key of UTM_KEYS) {
    const clean = sanitizeCodeValue(params.get(key));
    if (clean) {
      incomingUtms[key] = clean;
      hasIncomingUtm = true;
    }
  }
  if (hasIncomingUtm) {
    // A fresh external UTM landing updates the session UTM set cleanly without keeping stale campaign tags.
    for (const key of UTM_KEYS) {
      if (incomingUtms[key]) next[key] = incomingUtms[key];
      else delete next[key];
    }
  }

  const rawReferrer = options?.referrer ?? (typeof document !== 'undefined' ? document.referrer : '');
  const currentHost = options?.hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '');
  const externalDomain = parseExternalReferringDomain(rawReferrer, currentHost);
  if (externalDomain && !next.referring_domain) {
    next.referring_domain = externalDomain;
    next.referrer_kind = classifyReferrerKind(externalDomain);
  } else if (!next.referring_domain && !next.referrer_kind) {
    next.referrer_kind = 'direct';
  }

  writeStoredAttribution(next);
  return { ...next };
}

export function resetLandingAttributionForTests(): void {
  cachedAttribution = null;
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.removeItem(SESSION_STORAGE_NAME);
  } catch {
    // ignore
  }
}
