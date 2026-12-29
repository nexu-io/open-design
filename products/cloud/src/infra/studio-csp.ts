import type { AppConfig } from './config.ts';
import { communityGames } from '../../shared/community-games.ts';
import { EXTERNAL_PLAYABLE_PROVIDER_HOSTS } from '../../shared/external-playable-feed.ts';

export function studioCspEnforced(config: Pick<AppConfig, 'STUDIO_CSP_ENFORCE' | 'STUDIO_CSP_ENFORCE_ORIGIN'>, publicOrigin: string): boolean {
  return config.STUDIO_CSP_ENFORCE_ORIGIN
    ? config.STUDIO_CSP_ENFORCE_ORIGIN === publicOrigin
    : config.STUDIO_CSP_ENFORCE === true;
}

// Reject whitespace, CSP delimiters, quotes, controls, wildcards, backslashes, userinfo, query/hash, and `%`.
const UNSAFE_CSP_ORIGIN_CHARS_RE = /[\s;,"'\x00-\x1f\x7f*\\@?#%]/;
const UNSAFE_GAME_URL_CHARS_RE = /[\s;,"'\x00-\x1f\x7f*\\]/;

export interface ParsedCspFrameOrigins {
  readonly origins: string[];
  readonly rejected: string[];
}

/** Strictly validate and normalize an exact `https://` origin for CSP `frame-src`. */
export function normalizeStrictHttpsCspOrigin(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed || UNSAFE_CSP_ORIGIN_CHARS_RE.test(trimmed) || !/^https:\/\//i.test(trimmed)) return null;
  const authority = trimmed.slice('https://'.length);
  const slashIndex = authority.indexOf('/');
  if (!authority || authority === '/' || (slashIndex !== -1 && slashIndex !== authority.length - 1)) return null;
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password
      || parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== ''
      || parsed.origin === 'null' || UNSAFE_CSP_ORIGIN_CHARS_RE.test(parsed.origin)
    ) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/** Parse comma/whitespace-separated or array-supplied extra CSP `frame-src` HTTPS origins. */
export function parseStudioCspExtraFrameOrigins(
  raw: string | readonly string[] | null | undefined,
): ParsedCspFrameOrigins {
  if (!raw) return { origins: [], rejected: [] };
  const tokens = typeof raw === 'string'
    ? raw.split(/[\s,]+/).filter(Boolean)
    : raw.map((item) => item.trim()).filter(Boolean);
  const seen = new Set<string>();
  const rejected: string[] = [];
  for (const token of tokens) {
    const normalized = normalizeStrictHttpsCspOrigin(token);
    if (normalized) seen.add(normalized);
    else rejected.push(token);
  }
  return { origins: [...seen], rejected };
}

function extractHttpsOriginFromGameUrl(rawUrl: string | null | undefined): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed || UNSAFE_GAME_URL_CHARS_RE.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) return null;
    return normalizeStrictHttpsCspOrigin(parsed.origin);
  } catch {
    return null;
  }
}

/** Derive default embeddable game frame origins from embeddable community games and approved external H5 embed hosts. */
export function deriveDefaultEmbeddableGameFrameOrigins(): string[] {
  const seen = new Set<string>();
  const add = (origin: string | null): void => { if (origin) seen.add(origin); };
  for (const game of communityGames) {
    if (game.external?.embeddable === true) add(extractHttpsOriginFromGameUrl(game.playUrl));
  }
  for (const hosts of Object.values(EXTERNAL_PLAYABLE_PROVIDER_HOSTS)) {
    for (const host of hosts.embed) add(normalizeStrictHttpsCspOrigin(`https://${host.trim().toLowerCase()}`));
  }
  return [...seen];
}

export const DEFAULT_EMBEDDABLE_GAME_FRAME_ORIGINS: readonly string[] = Object.freeze(
  deriveDefaultEmbeddableGameFrameOrigins(),
);
