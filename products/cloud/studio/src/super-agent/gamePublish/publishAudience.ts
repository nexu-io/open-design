/**
 * Audience-aware visibility and featured ordering for Game Studio publishing platforms.
 *
 * Overseas users make up the majority of traffic; showing five China-only mini-game
 * platforms under the composer and six China platforms at the top of the Publish panel
 * creates a severe mismatch. This helper combines:
 *   1. Explicit Simplified Chinese UI (`zh-CN` chosen by the user or matched from browser
 *      languages, never the `readLocale()` unsupported-language fallback) -> `'cn'`;
 *   2. Cloud/CDN IP country injected by the server (`window.__OM_IP_COUNTRY__`, e.g. `CF-IPCountry`);
 *   3. Browser IANA timezone (`Intl.DateTimeFormat().resolvedOptions().timeZone`);
 *   4. Browser language tags (`navigator.languages`) as a final fallback when timezone is UTC/unknown.
 *
 * When resolved to `'global'`, China-only store channels (`group === 'China'`) are hidden
 * from the homepage platform strip and collapsed out of the default Publish picker so global
 * platforms and playable ad networks sit directly above the fold, while leaving a subtle
 * recovery toggle in the Publish panel in case a user is misclassified.
 */
import { isSimplifiedChineseLocale } from '../../../../shared/game-publish-locale';
import { ENABLED_PUBLISH_PLATFORMS, gamePublishPlatform, type GamePublishPlatformId } from './platforms';

export type PublishMarket = 'cn' | 'global';

export interface PublishAudienceEnv {
  /** Whether `locale` came from an explicit user/browser preference rather than the deployment default. */
  localeExplicit?: boolean;
  ipCountry?: string | null;
  timeZone?: string | null;
  languages?: readonly string[] | null;
}

const ISO_COUNTRY_RE = /^[A-Z]{2}$/;
const IGNORED_COUNTRIES = new Set(['XX', 'T1']);

const CHINA_MAINLAND_TIMEZONES = new Set([
  'asia/shanghai',
  'asia/chongqing',
  'asia/chungking',
  'asia/harbin',
  'asia/kashgar',
  'asia/urumqi',
  'prc',
]);

const NEUTRAL_UTC_TIMEZONES = new Set(['utc', 'etc/utc', 'etc/gmt', 'gmt', 'etc/gmt+0', 'etc/gmt-0', 'etc/gmt0', 'etc/greenwich', 'greenwich', 'etc/uct', 'uct', 'etc/universal', 'universal', 'etc/zulu', 'zulu']);

/** Featured 5 marks shown directly beneath the Game Studio composer. */
export const FEATURED_PUBLISH_TARGETS: Record<PublishMarket, readonly string[]> = {
  cn: ['wechat', 'douyin-minigame', 'qq', 'taptap', 'xiaohongshu'],
  global: ['itch', 'telegram', 'google', 'meta', 'tiktok'],
};

function normalizeCountryCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  if (!ISO_COUNTRY_RE.test(code) || IGNORED_COUNTRIES.has(code)) return null;
  return code;
}

/** Reads an optional server/edge-injected 2-letter IP country code (`window.__OM_IP_COUNTRY__`). */
export function readWindowIpCountry(): string | null {
  const host = globalThis as { __OM_IP_COUNTRY__?: unknown };
  return normalizeCountryCode(host.__OM_IP_COUNTRY__);
}

function extractBcp47Region(tag: string): string | null {
  const parts = tag.trim().replaceAll('_', '-').split('-');
  for (let i = 1; i < parts.length; i += 1) {
    const part = parts[i];
    if (/^[a-z]{2}$/i.test(part)) return part.toUpperCase();
  }
  return null;
}

/** Resolves whether the current user should see China store channels (`'cn'`) or Global-only channels (`'global'`). */
export function resolvePublishMarket(locale: string, env?: PublishAudienceEnv): PublishMarket {
  // 1. Explicit Simplified Chinese UI (saved preference or matched browser language) keeps China
  //    platforms visible even over an overseas VPN. Do NOT take this shortcut when `zh-CN` is only
  //    the fallback for unsupported browser languages (nl, pl, vi, th, id, etc.).
  const localeExplicit = env?.localeExplicit !== false;
  if (localeExplicit && isSimplifiedChineseLocale(locale)) return 'cn';

  // 2. Server/CDN IP country header (`CF-IPCountry`, `X-Vercel-IP-Country`, etc.) when available.
  const ipCountry = env?.ipCountry !== undefined ? normalizeCountryCode(env.ipCountry) : readWindowIpCountry();
  if (ipCountry) return ipCountry === 'CN' ? 'cn' : 'global';

  // 3. Browser IANA timezone.
  let timeZone = env?.timeZone;
  if (timeZone === undefined) {
    try {
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      timeZone = null;
    }
  }
  const normalizedZone = typeof timeZone === 'string' ? timeZone.trim().toLowerCase() : '';
  if (normalizedZone && !NEUTRAL_UTC_TIMEZONES.has(normalizedZone)) {
    return CHINA_MAINLAND_TIMEZONES.has(normalizedZone) ? 'cn' : 'global';
  }

  // 4. Fallback to browser preferred languages when timezone is UTC/unavailable.
  const languages = env?.languages !== undefined
    ? env.languages
    : (typeof navigator !== 'undefined'
        ? (navigator.languages?.length ? navigator.languages : (navigator.language ? [navigator.language] : []))
        : []);
  if (languages) {
    for (const tag of languages) {
      if (!tag) continue;
      if (isSimplifiedChineseLocale(tag)) return 'cn';
      const region = extractBcp47Region(tag);
      if (region) return region === 'CN' ? 'cn' : 'global';
    }
  }

  return 'global';
}

/** Ordered publish platform IDs visible by default for the resolved market (China channels are hidden for `'global'`). */
export function visiblePublishPlatformIds(market: PublishMarket): GamePublishPlatformId[] {
  if (market === 'cn') return [...ENABLED_PUBLISH_PLATFORMS];
  return ENABLED_PUBLISH_PLATFORMS.filter(id => gamePublishPlatform(id)?.group !== 'China');
}

/** China-only store platform IDs offered behind the optional recovery toggle for `'global'` users. */
export function chinaPublishPlatformIds(): GamePublishPlatformId[] {
  return ENABLED_PUBLISH_PLATFORMS.filter(id => gamePublishPlatform(id)?.group === 'China');
}
