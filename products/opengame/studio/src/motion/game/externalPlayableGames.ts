// Dynamic runtime client for verified single-game external H5 embeds (OnlineGames.io & Playgama).
//
// Separation boundary:
// 1. External playable games are fetched dynamically from `GET /motion-api/games/external-feed`
//    (backed by Prism/OSS or `shared/external-playable-games.json`) and are NEVER bundled into
//    the frontend JS bundle or mixed into `templates.game` / Explore's template masonry grid.
// 2. Every external embed entry is strictly play-only (`allowRemix: false`) and validated by
//    `parseExternalPlayableCatalog`, rejecting blacklisted sources (GameMonetize, GamePix,
//    CrazyGames, Poki) even if a remote feed attempts to include them.
import { useEffect, useSyncExternalStore } from 'react';
import { getGameFetch } from '../../gameHostBoundary/api';
import { preconnect } from 'react-dom';
import {
  emptyExternalPlayableCatalog,
  isAllowedExternalCoverUrl,
  parseExternalPlayableCatalog,
  toExternalPlayableGameCard,
  type ExternalPlayableCatalog,
  type ExternalPlayableEntry,
  type ExternalPlayableProbe,
} from '../../../../shared/external-playable-feed';
import { apiUrl } from '../../../../shared/api-paths';
import type { GameCard } from '../../../../shared/game-contract';
import { genreCovers } from './gameCatalogRuntime';

export {
  emptyExternalPlayableCatalog,
  parseExternalPlayableCatalog,
  type ExternalPlayableCatalog,
  type ExternalPlayableEntry,
  type ExternalPlayableProbe,
};

export const EXTERNAL_PLAYABLE_FEED_ENDPOINT = apiUrl('games/external-feed');

export function externalCoverProxyUrl(gameId: string): string {
  return apiUrl(`games/external-cover/${encodeURIComponent(gameId)}`);
}

const COVER_ORIGIN_FAILURE_THRESHOLD = 3;
const COVER_ORIGIN_DEGRADED_TTL_MS = 60 * 1000;
type CoverTransport = 'direct' | 'proxy';
interface TransportHealthState {
  failedUrls: Set<string>;
  degraded: boolean;
  hasSucceeded: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}
interface CoverOriginHealthEntry {
  direct: TransportHealthState;
  proxy: TransportHealthState;
}
const coverOriginFailures = new Map<string, CoverOriginHealthEntry>();
const coverHealthListeners = new Set<() => void>();

function createTransportState(): TransportHealthState {
  return { failedUrls: new Set(), degraded: false, hasSucceeded: false, timer: null };
}

function notifyCoverHealthListeners(): void {
  for (const listener of coverHealthListeners) listener();
}

function subscribeCoverHealth(listener: () => void): () => void {
  coverHealthListeners.add(listener);
  return () => {
    coverHealthListeners.delete(listener);
  };
}

function safeOriginOf(url: string | null | undefined): string | null {
  if (!url || !/^https:\/\//i.test(url)) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

// Pure snapshot reader (no Date.now() dependency) so React useSyncExternalStore stays tear-free
// and expiry transitions are driven deterministically by the per-origin recovery timer.
function coverHealthMask(url: string | null | undefined): number {
  const origin = safeOriginOf(url);
  if (!origin) return 0;
  const entry = coverOriginFailures.get(origin);
  if (!entry) return 0;
  return (entry.direct.degraded ? 1 : 0) | (entry.proxy.degraded ? 2 : 0);
}

/**
 * Per-origin cover circuit breaker: if >= 3 distinct cover URLs fail on an origin without any
 * prior success (e.g. regional CDN TCP resets), mounted and subsequent rows skip the dead
 * transport for 60s instead of stalling on every card. Healthy origins that already loaded at
 * least one image are immune to isolated 404 thumbnails.
 */
export function isExternalCoverOriginDegraded(
  url: string | null | undefined,
  via: CoverTransport = 'direct',
): boolean {
  const mask = coverHealthMask(url);
  return via === 'proxy' ? (mask & 2) !== 0 : (mask & 1) !== 0;
}

export function useExternalCoverOriginHealth(url: string | null | undefined): {
  directDegraded: boolean;
  proxyDegraded: boolean;
} {
  const mask = useSyncExternalStore(
    subscribeCoverHealth,
    () => coverHealthMask(url),
    () => 0,
  );
  return {
    directDegraded: (mask & 1) !== 0,
    proxyDegraded: (mask & 2) !== 0,
  };
}

export function reportExternalCoverOriginFailure(
  url: string | null | undefined,
  via: CoverTransport = 'direct',
): void {
  const origin = safeOriginOf(url);
  if (!origin || !url) return;
  let entry = coverOriginFailures.get(origin);
  if (!entry) {
    entry = { direct: createTransportState(), proxy: createTransportState() };
    coverOriginFailures.set(origin, entry);
  }
  const state = via === 'proxy' ? entry.proxy : entry.direct;
  if (state.hasSucceeded || state.degraded) return;
  state.failedUrls.add(url);
  if (state.failedUrls.size < COVER_ORIGIN_FAILURE_THRESHOLD) return;

  state.degraded = true;
  if (state.timer !== null) clearTimeout(state.timer);
  state.timer = setTimeout(() => {
    state.timer = null;
    if (!state.degraded) return;
    state.degraded = false;
    state.failedUrls.clear();
    notifyCoverHealthListeners();
  }, COVER_ORIGIN_DEGRADED_TTL_MS);
  notifyCoverHealthListeners();
}

export function reportExternalCoverOriginSuccess(
  url: string | null | undefined,
  via: CoverTransport = 'direct',
): void {
  const origin = safeOriginOf(url);
  if (!origin) return;
  let entry = coverOriginFailures.get(origin);
  if (!entry) {
    entry = { direct: createTransportState(), proxy: createTransportState() };
    coverOriginFailures.set(origin, entry);
  }
  const state = via === 'proxy' ? entry.proxy : entry.direct;
  const wasDegraded = state.degraded;
  state.hasSucceeded = true;
  state.degraded = false;
  state.failedUrls.clear();
  if (state.timer !== null) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  if (wasDegraded) notifyCoverHealthListeners();
}

export function resetExternalCoverOriginHealthForTest(): void {
  for (const entry of coverOriginFailures.values()) {
    if (entry.direct.timer !== null) clearTimeout(entry.direct.timer);
    if (entry.proxy.timer !== null) clearTimeout(entry.proxy.timer);
  }
  coverOriginFailures.clear();
  warmedExternalOrigins.clear();
  notifyCoverHealthListeners();
}

let activeCatalog: ExternalPlayableCatalog = emptyExternalPlayableCatalog();
let activeGames: GameCard[] = [];
let activeMetaById = new Map<string, ExternalPlayableEntry>();
let activeGameById = new Map<string, GameCard>();
let hasLoadedDefaultEndpoint = false;
let inflightDefaultFetch: Promise<ExternalPlayableCatalog> | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of listeners) listener();
}

function applyCatalog(catalog: ExternalPlayableCatalog) {
  activeCatalog = catalog;
  const nextMeta = new Map<string, ExternalPlayableEntry>();
  const nextGameById = new Map<string, GameCard>();
  const nextGames: GameCard[] = [];
  for (const item of catalog.games) {
    const card = toExternalPlayableGameCard(item, catalog.generatedAt, genreCovers[item.genre] ?? null);
    if (isAllowedExternalCoverUrl(item.coverUrl, item.provider)) {
      card.cover = externalCoverProxyUrl(item.id);
    }
    nextMeta.set(item.id, item);
    nextGameById.set(item.id, card);
    nextGames.push(card);
  }
  activeMetaById = nextMeta;
  activeGameById = nextGameById;
  activeGames = nextGames;
  notifyListeners();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getExternalPlayableCatalogSnapshot(): ExternalPlayableCatalog {
  return activeCatalog;
}

export function getExternalPlayableGamesSnapshot(): GameCard[] {
  return activeGames;
}

export function getExternalPlayableGameById(gameId: string): GameCard | undefined {
  return activeGameById.get(gameId);
}

export function getExternalPlayableMetaById(gameId: string): ExternalPlayableEntry | undefined {
  return activeMetaById.get(gameId);
}

/**
 * External H5 embed feeds are strictly play-only and must never expose a "Remix" action that
 * implies copying third-party art or code. Fails closed on the `ext-` prefix even before the
 * dynamic feed resolves.
 */
export function isExternalEmbedRemixBlocked(gameId: string): boolean {
  const meta = activeMetaById.get(gameId);
  if (meta) return !meta.allowRemix;
  return gameId.startsWith('ext-');
}

export async function fetchExternalPlayableCatalog(
  endpointUrl = EXTERNAL_PLAYABLE_FEED_ENDPOINT,
  fetcher: typeof fetch = getGameFetch()!,
): Promise<ExternalPlayableCatalog> {
  const isDefault = endpointUrl === EXTERNAL_PLAYABLE_FEED_ENDPOINT && fetcher === getGameFetch();
  if (isDefault && hasLoadedDefaultEndpoint) return activeCatalog;
  if (isDefault && inflightDefaultFetch) return inflightDefaultFetch;

  const task = (async () => {
    try {
      const response = await fetcher(endpointUrl, { headers: { Accept: 'application/json' } });
      if (!response.ok) return activeCatalog;
      const parsed = parseExternalPlayableCatalog(await response.json());
      if (!parsed) return activeCatalog;
      if (isDefault) hasLoadedDefaultEndpoint = true;
      applyCatalog(parsed);
      return parsed;
    } catch {
      return activeCatalog;
    } finally {
      if (isDefault) inflightDefaultFetch = null;
    }
  })();

  if (isDefault) inflightDefaultFetch = task;
  return task;
}

/** Subscribe to the dynamically loaded external playable H5 feed when Game mode is active. */
export function useExternalPlayableGames(enabled = true): GameCard[] {
  const games = useSyncExternalStore(subscribe, getExternalPlayableGamesSnapshot, getExternalPlayableGamesSnapshot);
  useEffect(() => {
    if (!enabled) return;
    void fetchExternalPlayableCatalog();
  }, [enabled]);
  return games;
}

const PLAYGAMA_EXPORT_SLUG_RE = /^\/export\/game\/([a-z0-9][a-z0-9-]{0,120})\/?$/i;
const warmedExternalOrigins = new Set<string>();

function isPlaygamaHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'playgama.com' || lower.endsWith('.playgama.com');
}

function preconnectOriginOnce(origin: string): void {
  if (!origin || warmedExternalOrigins.has(origin)) return;
  warmedExternalOrigins.add(origin);
  preconnect(origin);
}

/**
 * Derive the inner Playgama game bundle subdomain (`https://<slug>.games.playgama.com`) from
 * a `/export/game/<slug>` embed URL so hover/active preconnect warms the gameplay host too.
 */
export function playgamaGameSubdomainOrigin(embedUrl: string | null | undefined): string | null {
  if (!embedUrl) return null;
  try {
    const parsed = new URL(embedUrl);
    if (parsed.protocol !== 'https:' || !isPlaygamaHostname(parsed.hostname)) return null;
    const match = PLAYGAMA_EXPORT_SLUG_RE.exec(parsed.pathname);
    return match ? `https://${match[1].toLowerCase()}.games.playgama.com` : null;
  } catch {
    return null;
  }
}

/**
 * Warm non-CORS DNS + TLS connections to external H5 game hosts (and companion asset CDNs)
 * before iframe navigation. Pass `includeGameSubdomain` on hover/focus or active lookahead so
 * per-game subdomains are warmed on intent without opening a burst of connections on mount.
 */
export function warmExternalGameOrigins(
  embedUrl: string | null | undefined,
  options?: { includeGameSubdomain?: boolean },
): void {
  if (!embedUrl) return;
  try {
    const parsed = new URL(embedUrl);
    if (parsed.protocol !== 'https:') return;
    preconnectOriginOnce(parsed.origin);
    if (isPlaygamaHostname(parsed.hostname)) {
      preconnectOriginOnce('https://static.playgama.com');
      preconnectOriginOnce('https://api.playgama.com');
      if (options?.includeGameSubdomain) {
        const gameSubdomain = playgamaGameSubdomainOrigin(embedUrl);
        if (gameSubdomain) preconnectOriginOnce(gameSubdomain);
      }
    }
  } catch {
    /* ignore malformed external urls */
  }
}

/** Deterministic test helper to populate or reset the in-memory external H5 feed store without network calls. */
export function seedExternalPlayableCatalogForTest(catalog: ExternalPlayableCatalog | null): void {
  hasLoadedDefaultEndpoint = Boolean(catalog);
  inflightDefaultFetch = null;
  applyCatalog(catalog ?? emptyExternalPlayableCatalog());
}
