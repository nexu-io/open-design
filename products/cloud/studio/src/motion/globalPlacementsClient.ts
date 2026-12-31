/**
 * Browser CSR client for Prism `beam/global-placements` in OpenGame Studio.
 *
 * - Single-flight deduplicated fetch shared between Top Banner and Campaign Modal.
 * - Synchronous 10-minute localStorage SWR cache read to avoid CSR layout shift (CLS).
 * - Public prod delivery origin by default with explicit runtime/build-external dev override (never bundles internal hosts).
 * - Inbound UTM / ref / gclid / landing-attribution passthrough with highest priority.
 * - Allowlist HTML + inline CSS sanitizer for safe `open` Shadow DOM rendering.
 */
import { useEffect, useState } from 'react';
import { captureLandingAttribution } from '../../../tracking/browser-attribution';
import { canonicalPricingHref, LOCALIZED_PRICING_PREFIXES } from '../../../shared/pricing-locales';

export const GLOBAL_PLACEMENTS_RESOURCE_ID = 'f76fe5c9-8406-4024-95ed-2f512d4d11e7';
export const GLOBAL_PLACEMENTS_DEFAULT_CHANNEL = 'default';
export const GLOBAL_PLACEMENTS_DEFAULT_LOCALE = 'en';
export const GLOBAL_PLACEMENTS_CACHE_PREFIX = 'opengame:beam:global-placements:v2';
export const PUBLIC_PRISM_DELIVERY_ORIGIN = 'https://r.open-design.ai';

export type PrismDeliveryEnv = 'dev' | 'prod';

export interface PlacementTracking {
  campaignId: string;
  placementId?: string;
  area?: string;
  element?: string;
  hookId?: string;
  spm?: string;
}

export interface PlacementFatigue {
  key?: string;
  trigger: 'dismiss' | 'impression';
  mode: 'none' | 'session' | 'daily' | 'hours' | 'forever';
  ttlHours?: number;
  scope?: 'surface' | 'site';
}

export interface PlacementCountdown {
  enabled: boolean;
  label?: string;
  cycleSeconds?: number;
  dayUnit?: string;
  showCentiseconds?: boolean;
  onExpire?: 'hide_item' | 'hide_countdown';
}

export interface PlacementCtaTarget {
  app: string;
  href: string;
  fallbackHref?: string;
  openInNewTab?: boolean;
  label?: string;
  defaultQuery?: Record<string, string>;
}

export interface PlacementCta {
  label: string;
  href: string;
  fallbackHref?: string;
  openInNewTab?: boolean;
  defaultQuery?: Record<string, string>;
  targets?: PlacementCtaTarget[];
}

export interface OverrideLink {
  key: string;
  href: string;
  fallbackHref?: string;
  openInNewTab?: boolean;
  defaultQuery?: Record<string, string>;
  element?: string;
  spm?: string;
}

export interface OverrideTarget {
  app: string;
  enabled?: boolean;
  html?: string;
  links?: OverrideLink[];
}

export interface OverrideContent {
  enabled: boolean;
  html?: string;
  links?: OverrideLink[];
  targets?: OverrideTarget[];
}

export interface TopNoticeItem {
  id: string;
  enabled: boolean;
  apps?: string[];
  startsAt?: string;
  endsAt?: string;
  theme?: {
    preset?: 'promo-dark' | 'announcement' | 'maintenance' | 'custom';
    backgroundDesktop?: string;
    backgroundMobile?: string;
    backgroundColor?: string;
    textColor?: string;
    accentColor?: string;
  };
  contentHtml?: string;
  countdown?: PlacementCountdown;
  cta?: PlacementCta;
  overrideContent?: OverrideContent;
  fatigue?: PlacementFatigue;
  dismissible?: boolean;
  closeLabel?: string;
  ariaLabel?: string;
  tracking: PlacementTracking;
}

export interface ModalItem {
  id: string;
  enabled: boolean;
  apps?: string[];
  startsAt?: string;
  endsAt?: string;
  theme?: {
    layout?: 'split-media' | 'poster-only' | 'rich-body';
    preset?: 'promo-dark' | 'announcement' | 'maintenance' | 'custom';
    backgroundColor?: string;
    textColor?: string;
    accentColor?: string;
  };
  media?: {
    videoUrl?: string;
    posterUrl?: string;
    imageUrl?: string;
  };
  bodyHtml?: string;
  countdown?: PlacementCountdown;
  cta?: PlacementCta;
  overrideContent?: OverrideContent;
  fatigue?: PlacementFatigue;
  dialogLabel?: string;
  closeLabel?: string;
  tracking: PlacementTracking;
}

export interface GlobalPlacementsContent {
  topNotices?: {
    rotationMs?: number;
    items: TopNoticeItem[];
  };
  modals?: {
    items: ModalItem[];
  };
}

export interface GlobalPlacementsEnvelope {
  locale?: string;
  defaultLocale?: string;
  generation?: number;
  version?: string;
  publicationId?: string;
  content: GlobalPlacementsContent;
}

export interface ResolvedCta {
  label: string;
  href: string;
  openInNewTab: boolean;
  defaultQuery?: Record<string, string>;
}

export interface ResolvedOverrideContent {
  html: string;
  links: Record<string, OverrideLink>;
}

export interface ResolvedSpm {
  spmC: string;
  spmD: string;
  fullSpm: string;
}

const ATTRIBUTION_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'ref',
  'gclid',
  'gbraid',
  'wbraid',
  'twclid',
  'fbclid',
] as const;

const OD_ATTR_SHORT_MAP: Record<string, string> = {
  s: 'utm_source',
  m: 'utm_medium',
  c: 'utm_campaign',
  ct: 'utm_content',
  tm: 'utm_term',
  ref: 'ref',
};

const AUTH_CONTROL_KEYS = new Set([
  'auth_token',
  'token',
  'access_token',
  'id_token',
  'code',
  'state',
  'od_auth',
  'od_flow',
  'od_flow_at',
]);

const ALLOWED_TAGS = new Set([
  'div', 'span', 'p', 'h1', 'h2', 'h3', 'h4', 'strong', 'b', 'em', 'i',
  'small', 'mark', 'br', 'ul', 'ol', 'li', 'a', 'button', 'img', 'time',
]);

const VOID_TAGS = new Set(['br', 'img']);

const ALLOWED_ATTRS = new Set([
  'style', 'href', 'target', 'rel', 'type', 'src', 'alt', 'width', 'height',
  'aria-label', 'aria-hidden', 'role',
  'data-placement-link', 'data-placement-close', 'data-placement-countdown',
  'data-track-element', 'data-tracert-spm', 'data-tracert-spm-c',
  'data-tracert-spm-d', 'data-tracert-click', 'data-tracert-expo',
]);

export const GLOBAL_PLACEMENTS_SWR_TTL_MS = 10 * 60 * 1000;

interface CachedPlacementsRecord {
  cachedAt: number;
  envelope: GlobalPlacementsEnvelope;
}

const memCache = new Map<string, CachedPlacementsRecord>();
const inFlight = new Map<string, Promise<GlobalPlacementsEnvelope | null>>();

function readConfiguredPrismOrigin(): string | null {
  try {
    const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
    const fromEnv = (metaEnv?.VITE_PRISM_DELIVERY_ORIGIN ?? '').trim();
    if (/^https?:\/\//i.test(fromEnv)) return fromEnv.replace(/\/+$/, '');
  } catch {
    // ignore
  }
  if (typeof document !== 'undefined') {
    const metaTag = document.querySelector<HTMLMetaElement>('meta[name="od-prism-origin"]')?.content?.trim();
    if (metaTag && /^https?:\/\//i.test(metaTag)) return metaTag.replace(/\/+$/, '');
  }
  return null;
}

export function resolvePrismDeliveryEnv(hostname?: string): PrismDeliveryEnv {
  try {
    const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
    const explicit = (metaEnv?.VITE_PRISM_CONTENT_ENV ?? '').trim().toLowerCase();
    if (explicit === 'prod' || explicit === 'production') return 'prod';
    if (explicit === 'dev' || explicit === 'test') return 'dev';
  } catch {
    // ignore
  }
  const host = (hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '')).toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.includes('staging') ||
    host.includes('-dev.') ||
    host.includes('-test.')
  ) {
    return 'dev';
  }
  return 'prod';
}

export function resolvePrismDeliveryOrigin(
  env: PrismDeliveryEnv,
  originOverride?: string,
): string {
  const override = (originOverride ?? '').trim();
  if (/^https?:\/\//i.test(override)) return override.replace(/\/+$/, '');
  if (env === 'dev') {
    const configured = readConfiguredPrismOrigin();
    if (configured) return configured;
  }
  return PUBLIC_PRISM_DELIVERY_ORIGIN;
}

export function normalizePlacementLocale(locale?: string): string {
  const clean = (locale ?? '').trim().toLowerCase().replace(/_/g, '-');
  if (!clean) return GLOBAL_PLACEMENTS_DEFAULT_LOCALE;
  if (clean === 'zh-cn' || clean === 'zh-hans' || clean.startsWith('zh-')) return 'zh';
  if (clean === 'pt' || clean === 'pt-br') return 'pt-br';
  const supported = new Set(['en', 'zh', 'ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt-br', 'it', 'tr']);
  if (supported.has(clean)) return clean;
  const base = clean.split('-')[0];
  return supported.has(base) ? base : GLOBAL_PLACEMENTS_DEFAULT_LOCALE;
}

export function resolveGlobalPlacementsChannel(): string {
  try {
    const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
    const ch = (metaEnv?.VITE_PRISM_GLOBAL_PLACEMENTS_CHANNEL ?? '').trim();
    if (ch) return ch;
  } catch {
    // ignore
  }
  return GLOBAL_PLACEMENTS_DEFAULT_CHANNEL;
}

export function resolveGlobalPlacementsLocaleUrl(
  env: PrismDeliveryEnv,
  locale: string,
  channel = GLOBAL_PLACEMENTS_DEFAULT_CHANNEL,
  originOverride?: string,
): string {
  const origin = resolvePrismDeliveryOrigin(env, originOverride);
  const loc = normalizePlacementLocale(locale);
  return `${origin}/resources/${GLOBAL_PLACEMENTS_RESOURCE_ID}/channels/${encodeURIComponent(channel)}/${loc}.json`;
}

function cacheKey(env: PrismDeliveryEnv, channel: string, locale: string): string {
  return `${GLOBAL_PLACEMENTS_CACHE_PREFIX}:${env}:${channel}:${normalizePlacementLocale(locale)}`;
}

function isValidPlacementsEnvelope(data: unknown): data is GlobalPlacementsEnvelope {
  if (!data || typeof data !== 'object') return false;
  const content = (data as { content?: unknown }).content;
  if (!content || typeof content !== 'object') return false;
  const c = content as Record<string, unknown>;
  return Boolean(
    (c.topNotices && typeof c.topNotices === 'object' && Array.isArray((c.topNotices as { items?: unknown }).items)) ||
    (c.modals && typeof c.modals === 'object' && Array.isArray((c.modals as { items?: unknown }).items)),
  );
}

function isFreshCacheTimestamp(cachedAt: unknown, nowMs: number): cachedAt is number {
  return (
    typeof cachedAt === 'number' &&
    Number.isFinite(cachedAt) &&
    cachedAt <= nowMs + 60_000 &&
    nowMs - cachedAt <= GLOBAL_PLACEMENTS_SWR_TTL_MS
  );
}

export function readCachedGlobalPlacements(
  locale: string,
  env = resolvePrismDeliveryEnv(),
  channel = resolveGlobalPlacementsChannel(),
  nowMs = Date.now(),
): GlobalPlacementsEnvelope | null {
  const key = cacheKey(env, channel, locale);
  const fromMem = memCache.get(key);
  if (fromMem) {
    if (isFreshCacheTimestamp(fromMem.cachedAt, nowMs)) return fromMem.envelope;
    memCache.delete(key);
  }
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { cachedAt?: unknown; envelope?: unknown } | null;
    if (
      parsed &&
      isFreshCacheTimestamp(parsed.cachedAt, nowMs) &&
      isValidPlacementsEnvelope(parsed.envelope)
    ) {
      memCache.set(key, { cachedAt: parsed.cachedAt, envelope: parsed.envelope });
      return parsed.envelope;
    }
    window.localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCachedGlobalPlacements(
  locale: string,
  env: PrismDeliveryEnv,
  channel: string,
  envelope: GlobalPlacementsEnvelope,
  nowMs = Date.now(),
): void {
  const key = cacheKey(env, channel, locale);
  const record: CachedPlacementsRecord = { cachedAt: nowMs, envelope };
  memCache.set(key, record);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(record));
  } catch {
    // ignore quota errors
  }
}

export function resetGlobalPlacementsCacheForTests(): void {
  memCache.clear();
  inFlight.clear();
}

export async function fetchPrismJsonWithTimeout(url: string, timeoutMs = 5000): Promise<unknown> {
  if (typeof fetch !== 'function') throw new Error('fetch unavailable');
  const controller = typeof AbortController === 'function' ? new AbortController() : undefined;
  const timer = controller && typeof window !== 'undefined'
    ? window.setTimeout(() => controller.abort(), timeoutMs)
    : undefined;
  try {
    const res = await fetch(url, {
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-cache',
      signal: controller?.signal,
    });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } finally {
    if (timer !== undefined && typeof window !== 'undefined') {
      window.clearTimeout(timer);
    }
  }
}

export function loadGlobalPlacements(
  locale: string,
  env = resolvePrismDeliveryEnv(),
  channel = resolveGlobalPlacementsChannel(),
): Promise<GlobalPlacementsEnvelope | null> {
  const loc = normalizePlacementLocale(locale);
  const key = cacheKey(env, channel, loc);
  const existing = inFlight.get(key);
  if (existing) return existing;

  const primaryUrl = resolveGlobalPlacementsLocaleUrl(env, loc, channel);
  const fallbackUrl = resolveGlobalPlacementsLocaleUrl(env, GLOBAL_PLACEMENTS_DEFAULT_LOCALE, channel);

  const promise = fetchPrismJsonWithTimeout(primaryUrl)
    .catch((err: unknown) => {
      const status = (err as { status?: number } | null)?.status;
      if (loc !== GLOBAL_PLACEMENTS_DEFAULT_LOCALE && status === 404) {
        return fetchPrismJsonWithTimeout(fallbackUrl);
      }
      throw err;
    })
    .then((raw) => {
      if (!isValidPlacementsEnvelope(raw)) {
        return readCachedGlobalPlacements(loc, env, channel);
      }
      writeCachedGlobalPlacements(loc, env, channel, raw);
      return raw;
    })
    .catch(() => readCachedGlobalPlacements(loc, env, channel))
    .finally(() => {
      inFlight.delete(key);
    });

  inFlight.set(key, promise);
  return promise;
}

export function warmGlobalPlacements(locale: string): void {
  if (isVitestRuntime() || typeof window === 'undefined') return;
  const env = resolvePrismDeliveryEnv();
  const channel = resolveGlobalPlacementsChannel();
  if (readCachedGlobalPlacements(locale, env, channel)) return;
  void loadGlobalPlacements(locale, env, channel);
}

export type GlobalPlacementsLoadStatus = 'loading' | 'ready' | 'error' | 'test-fallback';

function isVitestRuntime(): boolean {
  try {
    const metaEnv = (import.meta as { env?: { MODE?: string; VITEST?: unknown } }).env;
    return Boolean(metaEnv?.MODE === 'test' || metaEnv?.VITEST);
  } catch {
    return false;
  }
}

export function useGlobalPlacementsState(locale: string): {
  content: GlobalPlacementsContent | null;
  status: GlobalPlacementsLoadStatus;
} {
  const env = resolvePrismDeliveryEnv();
  const channel = resolveGlobalPlacementsChannel();
  const [state, setState] = useState<{
    envelope: GlobalPlacementsEnvelope | null;
    status: GlobalPlacementsLoadStatus;
  }>(() => {
    const cached = readCachedGlobalPlacements(locale, env, channel);
    if (cached) return { envelope: cached, status: 'ready' };
    return { envelope: null, status: isVitestRuntime() ? 'test-fallback' : 'loading' };
  });

  useEffect(() => {
    let active = true;
    const cached = readCachedGlobalPlacements(locale, env, channel);
    // Reset or replace immediately on locale/env/channel change so previous-locale content never leaks.
    if (cached) {
      setState({ envelope: cached, status: 'ready' });
    } else if (isVitestRuntime()) {
      setState({ envelope: null, status: 'test-fallback' });
      return;
    } else {
      setState({ envelope: null, status: 'loading' });
    }
    if (isVitestRuntime()) return;
    void loadGlobalPlacements(locale, env, channel).then((fresh) => {
      if (!active) return;
      if (fresh) {
        setState({ envelope: fresh, status: 'ready' });
      } else if (!cached) {
        setState({ envelope: null, status: 'error' });
      }
    });
    return () => {
      active = false;
    };
  }, [locale, env, channel]);

  return { content: state.envelope?.content ?? null, status: state.status };
}

export function useGlobalPlacements(locale: string): GlobalPlacementsContent | null {
  return useGlobalPlacementsState(locale).content;
}

export function filterActivePlacementItems<
  T extends { enabled?: boolean; apps?: string[]; startsAt?: string; endsAt?: string },
>(items: readonly T[] | undefined, appId: string, nowMs = Date.now()): T[] {
  if (!Array.isArray(items)) return [];
  return items.filter((item) => {
    if (!item || item.enabled === false) return false;
    if (Array.isArray(item.apps) && item.apps.length > 0 && !item.apps.includes(appId)) {
      return false;
    }
    if (item.startsAt) {
      const s = Date.parse(item.startsAt);
      if (Number.isFinite(s) && nowMs < s) return false;
    }
    if (item.endsAt) {
      const e = Date.parse(item.endsAt);
      if (Number.isFinite(e) && nowMs >= e) return false;
    }
    return true;
  });
}

export function resolvePlacementCta(
  cta: PlacementCta | undefined,
  appId: string,
  options: { isOwner?: boolean } = {},
): ResolvedCta | null {
  if (!cta || !cta.href) return null;
  const isOwner = options.isOwner !== false;
  const target = Array.isArray(cta.targets) ? cta.targets.find((t) => t.app === appId) : undefined;
  return {
    label: target?.label ?? cta.label,
    href: isOwner ? (target?.href ?? cta.href) : (target?.fallbackHref ?? cta.fallbackHref ?? cta.href),
    openInNewTab: target?.openInNewTab ?? cta.openInNewTab ?? false,
    defaultQuery: target?.defaultQuery ?? cta.defaultQuery,
  };
}

export function resolveOverrideContent(
  override: OverrideContent | undefined,
  appId: string,
): ResolvedOverrideContent | null {
  if (!override || override.enabled !== true) return null;
  const target = Array.isArray(override.targets) ? override.targets.find((t) => t.app === appId) : undefined;
  if (target && target.enabled === false) return null;
  const html = (target?.html ?? override.html ?? '').trim();
  if (!html) return null;
  const links: Record<string, OverrideLink> = {};
  if (Array.isArray(override.links)) {
    for (const l of override.links) if (l?.key) links[l.key] = l;
  }
  if (Array.isArray(target?.links)) {
    for (const l of target.links) if (l?.key) links[l.key] = l;
  }
  return { html, links };
}

export function resolvePlacementSpm(
  tracking: PlacementTracking | undefined,
  overrideSpm?: string,
): ResolvedSpm {
  const baseRaw = (tracking?.spm ?? '').trim();
  const [baseC = '', baseD = ''] = baseRaw.split('.').map((s) => s.trim());
  const raw = (overrideSpm ?? '').trim();
  if (!raw) {
    return { spmC: baseC, spmD: baseD, fullSpm: baseC && baseD ? `${baseC}.${baseD}` : baseC || baseD };
  }
  if (raw.includes('.')) {
    const [c = '', d = ''] = raw.split('.').map((s) => s.trim());
    return { spmC: c || baseC, spmD: d, fullSpm: c && d ? `${c}.${d}` : raw };
  }
  return { spmC: baseC, spmD: raw, fullSpm: baseC ? `${baseC}.${raw}` : raw };
}

function parseOdAttrCookie(cookieHeader: string): Record<string, string> {
  if (!cookieHeader) return {};
  try {
    const part = cookieHeader.split(';').map((s) => s.trim()).find((s) => s.startsWith('od_attr='));
    if (!part) return {};
    const parsed = JSON.parse(decodeURIComponent(part.slice('od_attr='.length)));
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, string> = {};
    for (const [shortKey, fullKey] of Object.entries(OD_ATTR_SHORT_MAP)) {
      const value = (parsed as Record<string, unknown>)[shortKey];
      if (typeof value === 'string' && value.trim()) out[fullKey] = value.trim().slice(0, 200);
    }
    return out;
  } catch {
    return {};
  }
}

const HANDOFF_ONLY_PARAMS = new Set([
  'targetPath',
  'requireAuth',
  'expectedAppUserId',
  'expectedExternalWorkspaceId',
  'expectedWorkspaceId',
  'expectedSession',
  'studioReturnPage',
  'unavailable',
  'reauth',
  'prompt',
  'auth_cancelled',
]);

// Must stay aligned with `UPGRADE_ALLOWED_TARGET_PREFIXES` in `src/auth/routes.ts`.
const UPGRADE_HANDOFF_ALLOWED_PREFIXES = ['/dashboard', '/cloud/dashboard', '/pricing', '/plans', ...LOCALIZED_PRICING_PREFIXES] as const;

function isUpgradeHandoffAllowedPath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  return UPGRADE_HANDOFF_ALLOWED_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

export function mergeAttributedPlacementHref(
  rawHref: string,
  options: {
    currentUrl?: string;
    cookieHeader?: string;
    defaultQuery?: Record<string, string>;
    fallbackAttributedUrl?: string;
  } = {},
): string {
  const trimmed = (rawHref ?? '').trim();
  if (!trimmed) return options.fallbackAttributedUrl ?? '#';
  const currentUrl = options.currentUrl ?? (typeof window !== 'undefined' ? window.location.href : 'https://apps.open-design.ai/');
  const cookieHeader = options.cookieHeader ?? (typeof document !== 'undefined' ? document.cookie : '');

  try {
    const base = new URL(currentUrl);
    const cmsTarget = new URL(trimmed, base.origin);
    if (cmsTarget.protocol !== 'https:' && cmsTarget.protocol !== 'http:') return '#';

    let target = cmsTarget;
    if (options.fallbackAttributedUrl) {
      try {
        const refUrl = new URL(options.fallbackAttributedUrl, base.origin);
        const isHostedUpgradeHandoff =
          refUrl.origin === base.origin &&
          (refUrl.pathname === '/auth/upgrade-handoff' || refUrl.pathname.endsWith('/auth/upgrade-handoff'));
        const isOpenDesignHost =
          cmsTarget.origin === base.origin || /(^|\.)open-design\.ai$/i.test(cmsTarget.hostname);

        if (isHostedUpgradeHandoff && isOpenDesignHost && isUpgradeHandoffAllowedPath(cmsTarget.pathname)) {
          // Preserve hosted cloud `/auth/upgrade-handoff` as the navigation target for server-accepted
          // billing/pricing/dashboard paths so account/workspace binding and guest sign-in handoff stay intact.
          target = refUrl;
          // Preserve the localized pricing targetPath when CMS points at generic `/pricing`,
          // while forwarding explicit allowed paths such as `/plans`, `/dashboard`, or `/zh/pricing`.
          if (!/^\/pricing\/?$/i.test(cmsTarget.pathname)) {
            target.searchParams.set('targetPath', cmsTarget.pathname);
          }
          for (const [key, value] of cmsTarget.searchParams) {
            if (AUTH_CONTROL_KEYS.has(key) || HANDOFF_ONLY_PARAMS.has(key)) continue;
            target.searchParams.set(key, value);
          }
        } else {
          // Copy non-handoff attribution/protocol params (od_entry_id, od_origin, etc.) onto direct targets.
          for (const [key, value] of refUrl.searchParams) {
            if (AUTH_CONTROL_KEYS.has(key) || HANDOFF_ONLY_PARAMS.has(key)) continue;
            if (!target.searchParams.has(key)) {
              target.searchParams.set(key, value);
            }
          }
        }
      } catch {
        // ignore malformed fallback
      }
    }

    const incoming = base.searchParams;
    const storedLanding = captureLandingAttribution() as Record<string, string | undefined>;
    const cookieAttrs = parseOdAttrCookie(cookieHeader);

    const inboundAttr: Record<string, string> = {};
    for (const key of ATTRIBUTION_KEYS) {
      const fromUrl = incoming.get(key)?.trim();
      const fromSession = storedLanding[key]?.trim();
      const fromCookie = cookieAttrs[key];
      const chosen = fromUrl || fromSession || fromCookie;
      if (chosen) inboundAttr[key] = chosen.slice(0, 512);
    }

    // Inbound attribution ALWAYS wins over CMS href and defaultQuery
    for (const [key, value] of Object.entries(inboundAttr)) {
      target.searchParams.set(key, value);
    }

    // Apply CMS defaultQuery ONLY when inbound did not supply that key
    if (options.defaultQuery) {
      for (const [key, value] of Object.entries(options.defaultQuery)) {
        if (!key || !value || AUTH_CONTROL_KEYS.has(key) || HANDOFF_ONLY_PARAMS.has(key) || inboundAttr[key]) continue;
        if (!target.searchParams.has(key)) target.searchParams.set(key, value);
      }
    }

    return canonicalPricingHref(target);
  } catch {
    return options.fallbackAttributedUrl ?? '#';
  }
}

function sanitizeInlineStyle(raw: string): string {
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/url\s*\(\s*['"]?\s*(?:javascript|vbscript|data\s*:\s*text\/html)/gi, 'url(blocked:')
    .replace(/-moz-binding\s*:[^;]+;?/gi, '')
    .replace(/behavior\s*:[^;]+;?/gi, '')
    .trim();
}

function sanitizeUrlAttr(raw: string, attrName: 'href' | 'src'): string | null {
  const val = raw.trim();
  if (!val) return null;
  if (val.startsWith('#') || (val.startsWith('/') && !val.startsWith('//'))) return val;
  if (/^https?:\/\//i.test(val)) return val;
  if (attrName === 'href' && /^mailto:/i.test(val)) return val;
  return null;
}

export function sanitizePlacementHtml(input: string): string {
  if (!input || typeof input !== 'string') return '';
  const withoutDangerous = input.replace(
    /<\s*(script|style|iframe|object|embed|svg|math|noscript|template|form|textarea)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
    '',
  );
  return withoutDangerous.replace(
    /<!--[\s\S]*?-->|<\/?\s*([a-zA-Z][a-zA-Z0-9:-]*)([^>]*)>/g,
    (match, rawTag: string | undefined, rawAttrs: string | undefined) => {
      if (!rawTag) return '';
      const tag = rawTag.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) return '';
      if (match.startsWith('</')) return VOID_TAGS.has(tag) ? '' : `</${tag}>`;

      const safeAttrs: string[] = [];
      const attrRegex = /([a-zA-Z][a-zA-Z0-9:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
      let m: RegExpExecArray | null;
      const attrsSource = rawAttrs ?? '';
      while ((m = attrRegex.exec(attrsSource)) !== null) {
        const name = m[1].toLowerCase();
        if (name.startsWith('on') || !ALLOWED_ATTRS.has(name)) continue;
        const value = m[2] ?? m[3] ?? m[4] ?? '';
        if (name === 'style') {
          const clean = sanitizeInlineStyle(value);
          if (clean) safeAttrs.push(`style="${clean.replace(/"/g, '&quot;')}"`);
          continue;
        }
        if (name === 'href' || name === 'src') {
          const cleanUrl = sanitizeUrlAttr(value, name);
          if (cleanUrl) safeAttrs.push(`${name}="${cleanUrl.replace(/"/g, '&quot;')}"`);
          continue;
        }
        if (name === 'target') {
          if (value === '_blank' || value === '_self') safeAttrs.push(`target="${value}"`);
          continue;
        }
        safeAttrs.push(`${name}="${value.replace(/"/g, '&quot;')}"`);
      }
      if (tag === 'a' && safeAttrs.includes('target="_blank"') && !safeAttrs.some((a) => a.startsWith('rel='))) {
        safeAttrs.push('rel="noopener noreferrer"');
      }
      return `<${tag}${safeAttrs.length ? ` ${safeAttrs.join(' ')}` : ''}>`;
    },
  );
}
