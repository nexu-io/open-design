import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { GameCard } from '../../../../shared/game-contract';
import { getCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { getPrivateCacheEpoch, getPrivateSwrIdentity, subscribePrivateCacheInvalidation } from '../swrCache';
import { communityGames, gameApi, isMarketGame, loadBundledGames } from './gameCatalogRuntime';

const MAX_ABORT_RETRIES = 3;

function isAbortLikeError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  return (error as { name?: unknown }).name === 'AbortError';
}

function dedupeMarketGames(entries: readonly GameCard[]): GameCard[] {
  const byId = new Map<string, GameCard>();
  for (const game of entries) {
    if (isMarketGame(game) && !byId.has(game.id)) byId.set(game.id, game);
  }
  return [...byId.values()];
}

const defaultLocalFallback = async (): Promise<GameCard[]> => [
  ...communityGames,
  ...(await loadBundledGames()),
];

export interface UseExploreMarketGameCatalogOptions {
  active?: boolean;
  loadLocalFallback?: () => Promise<GameCard[]>;
}

/**
 * Load public market games (official templates + community games) for Explore shelves and
 * leaderboards. Recovers automatically when initial account hydration or a concurrent guest 401
 * aborts an in-flight `/games` read, while letting repeated `/games` 401s settle cleanly to
 * fallback without retrying in a loop.
 */
export function useExploreMarketGameCatalog(
  locale: string,
  options: UseExploreMarketGameCatalogOptions = {},
): GameCard[] | null {
  const { active = true, loadLocalFallback = defaultLocalFallback } = options;
  const [catalog, setCatalog] = useState<GameCard[] | null>(null);
  const loadedLocaleRef = useRef<string | null>(null);
  const inFlightRef = useRef(false);
  const abortRetriesRef = useRef<{ locale: string; count: number }>({ locale, count: 0 });
  const prevActiveRef = useRef(active);
  const loadLocalFallbackRef = useRef(loadLocalFallback);
  loadLocalFallbackRef.current = loadLocalFallback;
  const [retryNonce, setRetryNonce] = useState(0);

  // Track account identity (not raw cache epoch) so sign-in/out or account switches trigger a
  // fresh read immediately, whereas repeated guest 401 cache clears cannot create a retry loop.
  const identity = useSyncExternalStore(
    subscribePrivateCacheInvalidation,
    getPrivateSwrIdentity,
    () => null,
  );

  useEffect(() => {
    const becameActive = active && !prevActiveRef.current;
    prevActiveRef.current = active;
    if (becameActive && !inFlightRef.current && loadedLocaleRef.current !== locale) {
      abortRetriesRef.current = { locale, count: 0 };
      setRetryNonce(count => count + 1);
    }
  }, [active, locale]);

  useEffect(() => {
    if (loadedLocaleRef.current === locale) return;
    if (abortRetriesRef.current.locale !== locale) {
      abortRetriesRef.current = { locale, count: 0 };
    }

    let isCurrent = true;
    const requestEpoch = getPrivateCacheEpoch();
    inFlightRef.current = true;

    const updateCatalog = (entries: readonly GameCard[], preserveSameLocaleTemplates = false) => {
      if (!isCurrent) return;
      const next = dedupeMarketGames(entries);
      const keepSameLocale = preserveSameLocaleTemplates && loadedLocaleRef.current === locale;
      if (!keepSameLocale && preserveSameLocaleTemplates) {
        loadedLocaleRef.current = null;
      }
      setCatalog(prev => (
        keepSameLocale && prev?.some(game => game.source === 'template')
          ? prev
          : next
      ));
    };

    const applyFallback = () => {
      if (getCachedCloudDisklessMode()) {
        updateCatalog(communityGames, true);
        return;
      }
      void loadLocalFallbackRef.current()
        .then(entries => updateCatalog(entries, true))
        .catch(() => updateCatalog(communityGames, true));
    };

    void gameApi.catalog(locale).then(({ games, templateSource }) => {
      if (!isCurrent) return;
      inFlightRef.current = false;
      abortRetriesRef.current = { locale, count: 0 };
      const marketGames = games.filter(isMarketGame);
      if (marketGames.length || templateSource === 'prism') {
        loadedLocaleRef.current = locale;
        updateCatalog([...communityGames, ...marketGames]);
      } else {
        applyFallback();
      }
    }).catch((error: unknown) => {
      if (!isCurrent) return;
      inFlightRef.current = false;
      if (isAbortLikeError(error) && getPrivateCacheEpoch() !== requestEpoch) {
        // Another request's 401 or account transition superseded this read while in flight.
        // Schedule a bounded retry instead of locking the leaderboard onto community-only fallback.
        if (abortRetriesRef.current.count < MAX_ABORT_RETRIES) {
          abortRetriesRef.current = { locale, count: abortRetriesRef.current.count + 1 };
          setRetryNonce(count => count + 1);
          return;
        }
      }
      applyFallback();
    });

    return () => {
      isCurrent = false;
      inFlightRef.current = false;
    };
  }, [locale, identity, retryNonce]);

  return catalog;
}
