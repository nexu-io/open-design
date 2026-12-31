import { CURATED_RANK_MAP, FEED_BATCH_SIZE, indexGameFeedPool, isGameFeedEligible, seedXoshiro128ss, selectRandomGameFeed, type GameFeedPoolIndex } from '../../../../shared/game-trial-selection';
export { computeGameQualityScore, indexGameFeedPool, isGameFeedEligible, seedXoshiro128ss, selectRandomGameFeed, type GameFeedIndexedItem, type GameFeedPoolIndex, type SelectRandomGameFeedOptions, type SelectRandomGameFeedResult } from '../../../../shared/game-trial-selection';
import { useCloudDisklessMode } from '../../utils/cloudRuntime';
import { createVisitorFeedSeed } from './visitorFeedSeed';
export { createVisitorFeedSeed } from './visitorFeedSeed';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GameCard } from '../../../../shared/game-contract';
import {
  fetchExternalPlayableCatalog,
  getExternalPlayableGamesSnapshot,
  warmExternalGameOrigins,
} from './externalPlayableGames';
import { coverUrl, formatPlays } from './gameCardMeta';
import { isTopEarningGame } from '../../../../shared/game-gallery';
import { initialLocalFeedTemplates } from './starterBundledGames';
import { readAllStoredGameReactions } from './gameReactions';
import { isDeferredP2Error } from '../p2Deferred';

const PREFETCH_THRESHOLD = 6;
export type FeedTransitionDirection = 'up' | 'down' | null;

export function buildRoundFeedSeed(
  visitorSeed: string,
  round: number,
  salt?: string,
): string {
  return salt ? `${visitorSeed}:${salt}:${round}` : `${visitorSeed}:${round}`;
}

/** Merge live service catalog with bundled templates, community games, and verified external H5 embeds. */
export function mergeCatalogIntoPool(
  liveGames: readonly GameCard[] | null | undefined,
  fallbackBundled: readonly GameCard[],
  community: readonly GameCard[],
): GameCard[] {
  const byId = new Map<string, GameCard>();
  for (const item of liveGames ?? []) {
    if (isGameFeedEligible(item)) byId.set(item.id, item);
  }
  for (const item of fallbackBundled) {
    if (!byId.has(item.id) && isGameFeedEligible(item)) {
      byId.set(item.id, item);
    }
  }
  for (const item of community) {
    if (!byId.has(item.id) && isGameFeedEligible(item)) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values());
}

/**
 * Deterministic seeded community baseline like count so every title displays active,
 * tiered engagement that ticks up organically when the player clicks Like.
 */
export function computeSeededLikeBaseline(
  game: Pick<GameCard, 'id' | 'tags' | 'plays' | 'likes' | 'source'>,
): number {
  const rng = seedXoshiro128ss(`like-baseline:v1:${game.id}`);
  const skew = rng() ** 1.35;
  const jitter = Math.floor(rng() * 19) - 9;
  const curatedRank = CURATED_RANK_MAP.get(game.id) ?? null;

  let min = 186;
  let max = 940;
  if (curatedRank !== null && curatedRank < 30) {
    min = 1850;
    max = 9640;
  } else if (curatedRank !== null || isTopEarningGame(game)) {
    min = 680;
    max = 3480;
  } else if (game.source === 'community') {
    min = 1150;
    max = 7820;
  } else if (game.source === 'mine') {
    min = 68;
    max = 340;
  }

  const raw = Math.round(min + skew * (max - min)) + jitter;
  const playBump = (game.plays || 0) >= 50 ? Math.min(600, Math.round((game.plays || 0) * 0.08)) : 0;
  return Math.max(min, raw) + playBump;
}

/** Format feed like counts with exact grouping below 10K so every +1 click ticks visibly. */
export function formatFeedLikeCount(count: number, locale: string): string {
  const safe = Math.max(0, Math.round(count));
  if (safe < 10_000) {
    return new Intl.NumberFormat(locale || 'en').format(safe);
  }
  return formatPlays(safe, locale);
}

export interface GameFeedController {
  preparePool: () => Promise<void>;
  poolIndex: GameFeedPoolIndex;
  currentGame: GameCard | null;
  nextGame: GameCard | null;
  nextGames: GameCard[];
  previousGame: GameCard | null;
  canGoPrevious: boolean;
  totalPoolCount: number;
  transitionDirection: FeedTransitionDirection;
  cycledNotice: boolean;
  syncExternalGame: (game: GameCard) => void;
  pickSurpriseGame: (avoidGameId?: string | null) => Promise<GameCard | null>;
  goNext: () => GameCard | null;
  goPrevious: () => GameCard | null;
  updateGameRecord: (updated: GameCard) => void;
}

export function useGameFeedPreload(preloadViewer: () => Promise<unknown>, preparePool: GameFeedController['preparePool']) {
  return useCallback((target?: 'surprise') => {
    void preloadViewer().catch(() => {
      // fail-open: opening the viewer retries a failed speculative chunk load.
    });
    // A specific card only needs its own entry. Surprise me also needs the random queue.
    if (target === 'surprise') void preparePool();
  }, [preloadViewer, preparePool]);
}

export function useGameFeedController({
  enabled,
  currentGameId,
}: {
  enabled: boolean;
  currentGameId: string | null;
}): GameFeedController {
  const cloud = useCloudDisklessMode();
  const [poolGames, setPoolGames] = useState<GameCard[]>(() =>
    cloud ? [] : mergeCatalogIntoPool(null, initialLocalFeedTemplates, []),
  );
  const poolIndex = useMemo(() => indexGameFeedPool(poolGames), [poolGames]);
  const poolIndexRef = useRef(poolIndex);
  poolIndexRef.current = poolIndex;

  const visitorSeedRef = useRef<string | null>(null);
  if (!visitorSeedRef.current) {
    visitorSeedRef.current = createVisitorFeedSeed();
  }

  const roundRef = useRef(1);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const forwardQueueRef = useRef<GameCard[]>([]);
  const historyRef = useRef<GameCard[]>([]);
  const historyIndexRef = useRef<number>(-1);
  const cycledTimerRef = useRef<number | null>(null);

  const [transitionDirection, setTransitionDirection] = useState<FeedTransitionDirection>(null);
  const [cycledNotice, setCycledNotice] = useState(false);
  const [serviceDeferred, setServiceDeferred] = useState(false);
  const [adjacentGames, setAdjacentGames] = useState<{
    prev: GameCard | null;
    next: GameCard | null;
    nextGames: GameCard[];
  }>({
    prev: null,
    next: null,
    nextGames: [],
  });

  const syncAdjacentGames = useCallback(() => {
    const index = poolIndexRef.current;
    const resolveFresh = (candidate: GameCard | null | undefined): GameCard | null =>
      candidate ? (index.byId.get(candidate.id)?.game ?? candidate) : null;

    const activeId =
      historyIndexRef.current >= 0
        ? historyRef.current[historyIndexRef.current]?.id
        : undefined;
    const rawPrev =
      historyIndexRef.current > 0
        ? historyRef.current[historyIndexRef.current - 1]
        : null;

    const upcomingRaw: GameCard[] = [];
    const seenNext = new Set<string>(activeId ? [activeId] : []);
    if (historyIndexRef.current >= 0 && historyIndexRef.current < historyRef.current.length - 1) {
      for (const candidate of historyRef.current.slice(historyIndexRef.current + 1)) {
        if (!candidate || seenNext.has(candidate.id)) continue;
        seenNext.add(candidate.id);
        upcomingRaw.push(candidate);
        if (upcomingRaw.length >= 2) break;
      }
    }
    if (upcomingRaw.length < 2) {
      for (const candidate of forwardQueueRef.current) {
        if (!candidate || seenNext.has(candidate.id)) continue;
        seenNext.add(candidate.id);
        upcomingRaw.push(candidate);
        if (upcomingRaw.length >= 2) break;
      }
    }

    const prev = resolveFresh(rawPrev);
    const nextGames = upcomingRaw
      .map(resolveFresh)
      .filter((item): item is GameCard => item !== null);
    const next = nextGames[0] ?? null;

    setAdjacentGames(cur => {
      const curNextKey = cur.nextGames.map(item => item.id).join('\0');
      const nextKey = nextGames.map(item => item.id).join('\0');
      if (cur.prev?.id === prev?.id && cur.next?.id === next?.id && curNextKey === nextKey) {
        return cur;
      }
      return { prev, next, nextGames };
    });
  }, []);

  const flashCycledNotice = useCallback(() => {
    setCycledNotice(true);
    if (cycledTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(cycledTimerRef.current);
    }
    if (typeof window !== 'undefined') {
      cycledTimerRef.current = window.setTimeout(() => {
        setCycledNotice(false);
        cycledTimerRef.current = null;
      }, 3200);
    }
  }, []);

  useEffect(() => () => {
    if (cycledTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(cycledTimerRef.current);
    }
  }, []);

  const hydration = useRef<Promise<void> | null>(null);
  const generation = useRef(0);
  const [cloudTotal, setCloudTotal] = useState(0);
  const fetchCloudPicks = useCallback((limit: number, anchorId?: string | null) => {
    if (hydration.current) return hydration.current;
    const request = generation.current;
    const excluded = new Set([...seenIdsRef.current, ...forwardQueueRef.current.map(game => game.id)]);
    if (anchorId) excluded.add(anchorId);
    const params = {
      seed: buildRoundFeedSeed(visitorSeedRef.current!, roundRef.current++),
      limit, currentId: anchorId,
      excludeIds: [...excluded].slice(-1024),
      reactions: Object.fromEntries(Object.entries(readAllStoredGameReactions()).slice(-512)),
    };
    const pending = import('./gameCatalogRuntime').then(({ gameApi }) => gameApi.randomTrial(params)).then(result => {
      if (request !== generation.current) return;
      setCloudTotal(result.totalAvailable);
      if (result.cycled) {
        if (forwardQueueRef.current.length) return;
        if (result.totalAvailable > 1) flashCycledNotice();
        seenIdsRef.current.clear();
        if (anchorId) seenIdsRef.current.add(anchorId);
      }
      const queued = new Set(forwardQueueRef.current.map(game => game.id));
      const fresh = result.items.filter(game => !queued.has(game.id) && (game.id !== anchorId || result.totalAvailable === 1));
      forwardQueueRef.current.push(...fresh);
      const retained = new Map([...historyRef.current, ...forwardQueueRef.current].map(game => [game.id, game]));
      const cards = [...retained.values()];
      poolIndexRef.current = indexGameFeedPool(cards);
      setPoolGames(cards);
      syncAdjacentGames();
    }).catch((error: unknown) => {
      if (request === generation.current && isDeferredP2Error(error)) setServiceDeferred(true);
    }).finally(() => {
      if (request === generation.current) hydration.current = null;
    });
    hydration.current = pending;
    return pending;
  }, [flashCycledNotice, syncAdjacentGames]);
  const preparePool = useCallback(() => {
    if (cloud) {
      if (forwardQueueRef.current.length) return Promise.resolve();
      const current = historyRef.current[historyIndexRef.current]?.id;
      return fetchCloudPicks(current ? PREFETCH_THRESHOLD : 1, current);
    }
    if (hydration.current) return hydration.current;
    const request = generation.current;
    hydration.current = import('./gameCatalogRuntime').then(async ({ gameApi, loadBundledGames, communityGames }) => {
      if (request !== generation.current) return;
      const [catalog, , bundledResult] = await Promise.allSettled([
        gameApi.catalog(),
        fetchExternalPlayableCatalog(),
        loadBundledGames(),
      ]);
      if (request !== generation.current) return;
      const games = catalog.status === 'fulfilled' && Array.isArray(catalog.value?.games) ? catalog.value.games : null;
      const bundled = bundledResult.status === 'fulfilled' && bundledResult.value.length > 0
        ? bundledResult.value
        : initialLocalFeedTemplates;
      const merged = mergeCatalogIntoPool(games, bundled, [...communityGames, ...getExternalPlayableGamesSnapshot()]);
      poolIndexRef.current = indexGameFeedPool(merged);
      setPoolGames(merged);
      const byId = new Map(merged.map(g => [g.id, g]));
      historyRef.current = historyRef.current.map(item => byId.get(item.id) ?? item);
      forwardQueueRef.current = forwardQueueRef.current.map(item => byId.get(item.id) ?? item);
      syncAdjacentGames();
    }).catch((error: unknown) => {
      if (request !== generation.current) return;
      hydration.current = null;
      if (isDeferredP2Error(error)) setServiceDeferred(true);
    });
    return hydration.current;
  }, [cloud, fetchCloudPicks, syncAdjacentGames]);
  useEffect(() => {
    return () => { generation.current++; hydration.current = null; };
  }, [enabled, preparePool]);
  useEffect(() => {
    if (enabled && (!cloud || currentGameId)) void preparePool();
  }, [enabled, cloud, currentGameId, preparePool]);

  const refillForwardQueue = useCallback(
    (anchorId?: string | null) => {
      if (cloud) {
        void fetchCloudPicks(PREFETCH_THRESHOLD, anchorId);
        return false;
      }
      const index = poolIndexRef.current;
      if (index.totalCount === 0) return false;
      const queuedIds = new Set(forwardQueueRef.current.map(g => g.id));
      const exclude = new Set<string>([...seenIdsRef.current, ...queuedIds]);
      if (anchorId) exclude.add(anchorId);

      const batch = selectRandomGameFeed(index, {
        limit: FEED_BATCH_SIZE,
        seed: buildRoundFeedSeed(visitorSeedRef.current!, roundRef.current),
        excludeIds: exclude,
        currentId: anchorId ?? historyRef.current[historyIndexRef.current]?.id ?? null,
        reactions: readAllStoredGameReactions(),
      });

      if (batch.cycled) {
        roundRef.current += 1;
        seenIdsRef.current.clear();
        const activeId = anchorId ?? historyRef.current[historyIndexRef.current]?.id;
        if (activeId) seenIdsRef.current.add(activeId);
        const freshBatch = selectRandomGameFeed(index, {
          limit: FEED_BATCH_SIZE,
          seed: buildRoundFeedSeed(visitorSeedRef.current!, roundRef.current),
          excludeIds: seenIdsRef.current,
          currentId: activeId ?? null,
          reactions: readAllStoredGameReactions(),
        });
        forwardQueueRef.current.push(...freshBatch.items.filter(g => !queuedIds.has(g.id)));
        return true;
      }

      forwardQueueRef.current.push(...batch.items.filter(g => !queuedIds.has(g.id)));
      return false;
    },
    [cloud, fetchCloudPicks],
  );

  const currentGame = useMemo(() => {
    if (currentGameId) {
      return (
        poolIndex.byId.get(currentGameId)?.game ??
        historyRef.current.find(g => g.id === currentGameId) ??
        null
      );
    }
    const idx = historyIndexRef.current;
    if (idx >= 0 && historyRef.current[idx]) {
      const candidate = historyRef.current[idx];
      return poolIndex.byId.get(candidate.id)?.game ?? candidate;
    }
    return null;
  }, [currentGameId, poolIndex]);

  const syncExternalGame = useCallback(
    (game: GameCard) => {
      seenIdsRef.current.add(game.id);
      setTransitionDirection(null);

      const existingIdx = historyRef.current.findIndex(item => item.id === game.id);
      if (existingIdx >= 0) {
        historyRef.current[existingIdx] = poolIndexRef.current.byId.get(game.id)?.game ?? game;
        historyIndexRef.current = existingIdx;
      } else {
        const sliced = historyRef.current.slice(0, historyIndexRef.current + 1);
        sliced.push(poolIndexRef.current.byId.get(game.id)?.game ?? game);
        historyRef.current = sliced;
        historyIndexRef.current = sliced.length - 1;
      }

      forwardQueueRef.current = forwardQueueRef.current.filter(g => g.id !== game.id);

      if (forwardQueueRef.current.length < PREFETCH_THRESHOLD) {
        refillForwardQueue(game.id);
      }
      syncAdjacentGames();
    },
    [refillForwardQueue, syncAdjacentGames],
  );

  const pickSurpriseGame = useCallback(
    async (avoidGameId?: string | null): Promise<GameCard | null> => {
      if (cloud && !forwardQueueRef.current.some(game => game.id !== (avoidGameId ?? currentGameId))) {
        await fetchCloudPicks(1, avoidGameId ?? currentGameId);
      }
      const index = poolIndexRef.current;
      if (index.totalCount === 0) return null;
      const avoidId = avoidGameId ?? currentGameId ?? null;
      if (avoidId) seenIdsRef.current.add(avoidId);

      if (!cloud && forwardQueueRef.current.length < PREFETCH_THRESHOLD) {
        const didCycle = refillForwardQueue(avoidId);
        if (didCycle) flashCycledNotice();
      }

      let nextIdx = forwardQueueRef.current.findIndex(g => g.id !== avoidId);
      if (!cloud && nextIdx === -1) {
        const didCycle = refillForwardQueue(avoidId);
        if (didCycle) flashCycledNotice();
        nextIdx = forwardQueueRef.current.findIndex(g => g.id !== avoidId);
      }

      let picked: GameCard | null = null;
      if (nextIdx >= 0) {
        picked = forwardQueueRef.current.splice(nextIdx, 1)[0] ?? null;
      }
      if (cloud && !picked) return null;
      if (!picked) {
        const fallback = index.items.find(item => item.id !== avoidId) ?? index.items[0];
        picked = fallback?.game ?? null;
      }
      if (!picked) return null;

      picked = index.byId.get(picked.id)?.game ?? picked;
      seenIdsRef.current.add(picked.id);
      const nextHistory = historyRef.current.slice(0, historyIndexRef.current + 1);
      nextHistory.push(picked);
      historyRef.current = nextHistory;
      historyIndexRef.current = nextHistory.length - 1;
      setTransitionDirection('down');

      if (forwardQueueRef.current.length < PREFETCH_THRESHOLD) {
        refillForwardQueue(picked.id);
      }
      syncAdjacentGames();
      return picked;
    },
    [cloud, fetchCloudPicks, currentGameId, flashCycledNotice, refillForwardQueue, syncAdjacentGames],
  );

  const goNext = useCallback((): GameCard | null => {
    const index = poolIndexRef.current;
    if (index.totalCount === 0) return null;

    if (historyIndexRef.current >= 0 && historyIndexRef.current < historyRef.current.length - 1) {
      historyIndexRef.current += 1;
      const target = historyRef.current[historyIndexRef.current];
      setTransitionDirection('down');
      syncAdjacentGames();
      return target ? (index.byId.get(target.id)?.game ?? target) : null;
    }

    const activeId = historyRef.current[historyIndexRef.current]?.id ?? currentGameId ?? null;
    if (forwardQueueRef.current.length === 0) {
      const didCycle = refillForwardQueue(activeId);
      if (didCycle) flashCycledNotice();
    }

    let nextIdx = forwardQueueRef.current.findIndex(g => g.id !== activeId);
    if (nextIdx === -1) {
      const didCycle = refillForwardQueue(activeId);
      if (didCycle) flashCycledNotice();
      nextIdx = forwardQueueRef.current.findIndex(g => g.id !== activeId);
    }

    if (cloud && nextIdx < 0) return null;
    const popped =
      nextIdx >= 0
        ? forwardQueueRef.current.splice(nextIdx, 1)[0] ?? null
        : index.items.find(item => item.id !== activeId)?.game ?? index.items[0]?.game ?? null;
    if (!popped) return null;

    const fresh = index.byId.get(popped.id)?.game ?? popped;
    seenIdsRef.current.add(fresh.id);
    if (historyRef.current.length === 0 && currentGameId) {
      const anchorGame = index.byId.get(currentGameId)?.game;
      if (anchorGame && anchorGame.id !== fresh.id) {
        historyRef.current = [anchorGame, fresh];
      } else {
        historyRef.current = [fresh];
      }
    } else {
      historyRef.current = [...historyRef.current, fresh];
    }
    historyIndexRef.current = historyRef.current.length - 1;
    setTransitionDirection('down');

    if (forwardQueueRef.current.length < PREFETCH_THRESHOLD) {
      const didCycle = refillForwardQueue(fresh.id);
      if (didCycle) flashCycledNotice();
    }
    syncAdjacentGames();
    return fresh;
  }, [cloud, currentGameId, flashCycledNotice, refillForwardQueue, syncAdjacentGames]);

  const goPrevious = useCallback((): GameCard | null => {
    const index = poolIndexRef.current;
    if (index.totalCount === 0 || historyIndexRef.current <= 0) return null;

    historyIndexRef.current -= 1;
    const target = historyRef.current[historyIndexRef.current];
    setTransitionDirection('up');
    syncAdjacentGames();
    return target ? (index.byId.get(target.id)?.game ?? target) : null;
  }, [syncAdjacentGames]);

  const updateGameRecord = useCallback((updated: GameCard) => {
    setPoolGames(prev => {
      const idx = prev.findIndex(item => item.id === updated.id);
      if (idx === -1) return [...prev, updated];
      const next = prev.slice();
      next[idx] = updated;
      return next;
    });
    historyRef.current = historyRef.current.map(item => (item.id === updated.id ? updated : item));
    forwardQueueRef.current = forwardQueueRef.current.map(item =>
      item.id === updated.id ? updated : item,
    );
    syncAdjacentGames();
  }, [syncAdjacentGames]);

  // Seed the forward queue on landing so even the first Surprise Me click opens a warmed game.
  useEffect(() => {
    if (!enabled || cloud || poolIndex.totalCount === 0) return;
    if (forwardQueueRef.current.length === 0 && historyRef.current.length === 0) {
      refillForwardQueue(null);
      syncAdjacentGames();
    }
  }, [enabled, cloud, poolIndex.totalCount, refillForwardQueue, syncAdjacentGames]);

  // Idle preload cover images, server ZIP caches (?warm=1), and external origins for upcoming feed games.
  useEffect(() => {
    if (!enabled || serviceDeferred || typeof window === 'undefined') return;
    const seen = new Set<string>(currentGameId ? [currentGameId] : []);
    const candidates: GameCard[] = [];
    const pushUnique = (item: GameCard | null | undefined) => {
      if (!item || seen.has(item.id)) return;
      seen.add(item.id);
      candidates.push(item);
    };

    if (!currentGameId) {
      for (const item of forwardQueueRef.current.slice(0, 2)) {
        pushUnique(item);
      }
    } else {
      const aheadLimit = 4;
      const futureHistory =
        historyIndexRef.current >= 0 && historyIndexRef.current < historyRef.current.length - 1
          ? historyRef.current.slice(historyIndexRef.current + 1)
          : [];
      for (const item of [...futureHistory, ...forwardQueueRef.current]) {
        if (candidates.length >= aheadLimit) break;
        pushUnique(item);
      }
      const prevCandidate =
        historyIndexRef.current > 0
          ? historyRef.current[historyIndexRef.current - 1]
          : null;
      pushUnique(prevCandidate);
    }
    if (candidates.length === 0) return;

    const preload = () => {
      for (const candidate of candidates) {
        const imgUrl = coverUrl(candidate);
        if (imgUrl && typeof Image !== 'undefined') {
          const img = new Image();
          img.decoding = 'async';
          img.src = imgUrl;
        }
        if (candidate.external?.embeddable) {
          warmExternalGameOrigins(candidate.external.url, { includeGameSubdomain: candidate === candidates[0] });
        } else {
          void import('./gameCatalogRuntime').then(runtime => runtime.prefetchPublicTrialFrame(candidate)).catch(() => {
            // fail-open: selecting a game retries the speculative preload.
          });
        }
      }
    };

    const delayMs = currentGameId ? 350 : 600;
    if ('requestIdleCallback' in window && typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(preload, { timeout: currentGameId ? 800 : 1200 });
      return () => window.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(preload, delayMs);
    return () => window.clearTimeout(timer);
  }, [enabled, serviceDeferred, currentGameId, poolIndex.totalCount, adjacentGames.next?.id, adjacentGames.prev?.id]);

  return {
    poolIndex,
    currentGame,
    nextGame: adjacentGames.next,
    nextGames: adjacentGames.nextGames,
    previousGame: adjacentGames.prev,
    canGoPrevious: adjacentGames.prev !== null,
    totalPoolCount: cloud ? cloudTotal : poolIndex.totalCount,
    transitionDirection,
    cycledNotice,
    syncExternalGame,
    preparePool,
    pickSurpriseGame,
    goNext,
    goPrevious,
    updateGameRecord,
  };
}
