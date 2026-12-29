// Shared contract and strict runtime validator for OpenGame's external playable H5 feed.
//
// Separation boundary: external playable games live in their own lightweight JSON feed
// (served via GET /api/games/external-feed, backed by Prism/OSS or shared/external-playable-games.json)
// and are NEVER mixed into `templates.game` source archives or the Explore template grid.
import { gameGenres, type GameCard, type GameGenre } from './game-contract.ts';

export interface ExternalPlayableProbe {
  passed: boolean;
  frameLoaded: boolean;
  nonBlackCanvas: boolean;
  noLoginWall: boolean;
  staysInFrame: boolean;
  loadMs?: number;
  totalKB?: number;
  reason: string;
  probedAt: string;
}

export interface ExternalPlayableEntry {
  id: string;
  slug: string;
  title: string;
  description: string;
  genre: GameGenre;
  orientation: 'portrait' | 'landscape';
  provider: 'onlinegames' | 'playgama' | 'sausi7-mit' | 'gamedistribution' | 'famobi';
  providerLabel: string;
  embedUrl: string;
  sourceUrl: string;
  coverUrl: string | null;
  license: string;
  allowRemix: boolean;
  rank: number;
  chartName: string;
  tags: string[];
  ipClean: boolean;
  probe: ExternalPlayableProbe;
}

export interface ExternalPlayableCatalog {
  schemaVersion: 1;
  generatedAt: string;
  sourceMode: 'external-embed';
  clidBound: boolean;
  probedCount: number;
  passedCount: number;
  rejectedCount: number;
  games: ExternalPlayableEntry[];
}

/**
 * Only explicitly approved, embed-friendly providers and their verified hostnames are admitted.
 * GameMonetize (security blacklist), GamePix (paid subscription conflict), CrazyGames/Poki (XFO/CSP/sitelock)
 * are strictly rejected even if a remote feed attempts to pair an approved provider label with another host.
 */
export type ExternalPlayableProvider = ExternalPlayableEntry['provider'];

export const EXTERNAL_PLAYABLE_PROVIDER_HOSTS: Record<
  ExternalPlayableProvider,
  { embed: ReadonlySet<string>; source: ReadonlySet<string>; cover: ReadonlySet<string> }
> = {
  onlinegames: {
    embed: new Set(['www.onlinegames.io', 'onlinegames.io', 'cloud.onlinegames.io']),
    source: new Set(['www.onlinegames.io', 'onlinegames.io']),
    cover: new Set(['www.onlinegames.io', 'onlinegames.io', 'cloud.onlinegames.io']),
  },
  playgama: {
    embed: new Set(['playgama.com']),
    source: new Set(['playgama.com']),
    cover: new Set(['static.playgama.com', 'playgama.com']),
  },
  'sausi7-mit': {
    embed: new Set(['sausi-7.github.io']),
    source: new Set(['sausi-7.github.io', 'github.com']),
    cover: new Set(['sausi-7.github.io']),
  },
  gamedistribution: {
    embed: new Set(['html5.gamedistribution.com']),
    source: new Set(['gamedistribution.com', 'html5.gamedistribution.com']),
    cover: new Set(['img.gamedistribution.com']),
  },
  famobi: {
    embed: new Set(['play.famobi.com']),
    source: new Set(['famobi.com', 'play.famobi.com']),
    cover: new Set(['img.cdn.famobi.com']),
  },
};

const SHARED_EXTERNAL_COVER_HOSTS = new Set<string>(['releases.open-design.ai']);
const SHARED_EXTERNAL_COVER_PATH_PREFIX = '/open-game/feeds/covers/';
const ALL_EXTERNAL_COVER_HOSTS = new Set<string>([
  ...Object.values(EXTERNAL_PLAYABLE_PROVIDER_HOSTS).flatMap(hosts => [...hosts.cover]),
]);
const ALLOWED_PROVIDERS = new Set<string>(Object.keys(EXTERNAL_PLAYABLE_PROVIDER_HOSTS));
const EXTERNAL_ID_PATTERN = /^ext-[a-z0-9][a-z0-9-]{1,120}$/;
// Derived from the shared genre contract so a new genre never silently falls back to `casual`.
const VALID_GENRES = new Set<string>(gameGenres);

export function isSafeExternalUrl(value: unknown, allowedHosts?: ReadonlySet<string>): value is string {
  if (typeof value !== 'string') return false;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password || parsed.port) return false;
    if (allowedHosts && !allowedHosts.has(parsed.hostname.toLowerCase())) return false;
    return true;
  } catch {
    return false;
  }
}

function isAllowedSharedExternalCoverUrl(value: unknown): value is string {
  if (!isSafeExternalUrl(value, SHARED_EXTERNAL_COVER_HOSTS)) return false;
  try {
    const parsed = new URL(value);
    return parsed.pathname.startsWith(SHARED_EXTERNAL_COVER_PATH_PREFIX)
      && parsed.pathname.length > SHARED_EXTERNAL_COVER_PATH_PREFIX.length;
  } catch {
    return false;
  }
}

export function isAllowedExternalCoverUrl(
  value: unknown,
  provider?: ExternalPlayableProvider,
): value is string {
  if (provider !== undefined && !EXTERNAL_PLAYABLE_PROVIDER_HOSTS[provider]) return false;
  if (isAllowedSharedExternalCoverUrl(value)) return true;
  const hosts = provider ? EXTERNAL_PLAYABLE_PROVIDER_HOSTS[provider].cover : ALL_EXTERNAL_COVER_HOSTS;
  return Boolean(hosts) && isSafeExternalUrl(value, hosts);
}

export function parseExternalPlayableCatalog(payload: unknown): ExternalPlayableCatalog | null {
  if (!payload || typeof payload !== 'object') return null;
  const candidate = payload as Partial<ExternalPlayableCatalog>;
  if (candidate.schemaVersion !== 1 || !Array.isArray(candidate.games)) return null;

  const seenIds = new Set<string>();
  const games: ExternalPlayableEntry[] = [];
  for (const raw of candidate.games) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Partial<ExternalPlayableEntry>;
    const provider = typeof item.provider === 'string' && ALLOWED_PROVIDERS.has(item.provider)
      ? (item.provider as ExternalPlayableProvider)
      : null;
    if (!provider) continue;
    const hosts = EXTERNAL_PLAYABLE_PROVIDER_HOSTS[provider];
    if (
      typeof item.id !== 'string'
      || !EXTERNAL_ID_PATTERN.test(item.id)
      || seenIds.has(item.id)
      || typeof item.title !== 'string'
      || !item.title.trim()
      || !isSafeExternalUrl(item.embedUrl, hosts.embed)
      || !isSafeExternalUrl(item.sourceUrl, hosts.source)
      || item.ipClean !== true
      || item.probe?.passed !== true
    ) {
      continue;
    }
    seenIds.add(item.id);
    const genre: GameGenre = VALID_GENRES.has(item.genre as GameGenre) ? (item.genre as GameGenre) : 'casual';
    games.push({
      id: item.id,
      slug: typeof item.slug === 'string' ? item.slug : item.id,
      title: item.title.trim(),
      description: typeof item.description === 'string' ? item.description : '',
      genre,
      orientation: item.orientation === 'portrait' ? 'portrait' : 'landscape',
      provider,
      providerLabel: typeof item.providerLabel === 'string' ? item.providerLabel : provider,
      embedUrl: item.embedUrl,
      sourceUrl: item.sourceUrl,
      coverUrl: isAllowedExternalCoverUrl(item.coverUrl, provider) ? item.coverUrl : null,
      license: typeof item.license === 'string' ? item.license : 'External Embed',
      // Play-only policy for external H5 feeds: never imply copying third-party art/code.
      allowRemix: false,
      rank: Number.isFinite(item.rank) ? Number(item.rank) : games.length + 1,
      chartName: typeof item.chartName === 'string' ? item.chartName : 'External H5',
      tags: Array.isArray(item.tags) ? item.tags.filter((tag): tag is string => typeof tag === 'string') : [],
      ipClean: true,
      probe: item.probe,
    });
  }

  return {
    schemaVersion: 1,
    generatedAt: typeof candidate.generatedAt === 'string' ? candidate.generatedAt : new Date(0).toISOString(),
    sourceMode: 'external-embed',
    clidBound: Boolean(candidate.clidBound),
    probedCount: Number.isFinite(candidate.probedCount) ? Number(candidate.probedCount) : games.length,
    passedCount: games.length,
    rejectedCount: Number.isFinite(candidate.rejectedCount) ? Number(candidate.rejectedCount) : 0,
    games,
  };
}

export function emptyExternalPlayableCatalog(): ExternalPlayableCatalog {
  return {
    schemaVersion: 1,
    generatedAt: new Date(0).toISOString(),
    sourceMode: 'external-embed',
    clidBound: false,
    probedCount: 0,
    passedCount: 0,
    rejectedCount: 0,
    games: [],
  };
}

export function toExternalPlayableGameCard(
  item: ExternalPlayableEntry,
  generatedAt: string,
  fallbackCover: string | null = null,
): GameCard {
  const createdAt = item.probe.probedAt || generatedAt;
  return {
    id: item.id,
    title: item.title,
    description: item.description,
    genre: item.genre,
    style: null,
    setting: null,
    multiplayer: false,
    maxPlayers: 1,
    orientation: item.orientation,
    status: 'published',
    cover: item.coverUrl ?? fallbackCover,
    playUrl: item.embedUrl,
    plays: 0,
    likes: 0,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'community',
    external: {
      url: item.embedUrl,
      author: item.providerLabel,
      postUrl: item.sourceUrl,
      model: item.license,
      embeddable: true,
    },
    remixOf: null,
    controls: 'Mouse / Touch',
    tags: item.tags,
    createdAt,
    updatedAt: createdAt,
  };
}
