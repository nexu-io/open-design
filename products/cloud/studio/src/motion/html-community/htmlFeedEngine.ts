import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { HtmlCommunityCategory, HtmlCommunityItem } from '../../../../shared/html-community';
import { seedXoshiro128ss } from '../../../../shared/game-trial-selection';
import { safeSessionStorage } from '../../utils/safeStorage';

const HTML_FEED_SEED_KEY = 'om.html-feed.seed.v1';
const HTML_FEED_BATCH_SIZE = 24;
const PREFETCH_REMAINING_THRESHOLD = 5;

export type HtmlFeedTransitionDirection = 'up' | 'down' | null;

function readHtmlFeedSeed(): string {
  const store = safeSessionStorage();
  const existing = store?.getItem(HTML_FEED_SEED_KEY)?.trim();
  if (existing) return existing;
  const bytes = typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
    ? crypto.getRandomValues(new Uint8Array(12))
    : null;
  const seed = bytes
    ? Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  try {
    store?.setItem(HTML_FEED_SEED_KEY, seed);
  } catch {
    // fail-open: sessionStorage may be unavailable or full in private browsing
  }
  return seed;
}

function buildHtmlRoundSeed(visitorSeed: string, round: number, salt?: string): string {
  return salt ? `${visitorSeed}:html:${salt}:${round}` : `${visitorSeed}:html:${round}`;
}

/**
 * Deterministic Xoshiro128** shuffled batch selection with anti-clump category/author penalty.
 */
export function selectShuffledHtmlBatch(
  pool: readonly HtmlCommunityItem[],
  options: {
    limit?: number;
    seed: string;
    excludeIds?: ReadonlySet<string>;
    currentId?: string | null;
    currentCategory?: HtmlCommunityCategory | null;
    currentAuthorId?: string | null;
  },
): { items: HtmlCommunityItem[]; cycled: boolean } {
  const limit = Math.max(1, options.limit ?? HTML_FEED_BATCH_SIZE);
  const exclude = options.excludeIds ?? new Set<string>();
  const eligible = pool.filter((item) => item.id && !exclude.has(item.id) && item.id !== options.currentId);
  if (eligible.length === 0) {
    return { items: [], cycled: pool.length > 1 };
  }

  const rng = seedXoshiro128ss(options.seed);
  const scored = eligible.map((item) => {
    const engagementBoost = Math.min(1, Math.log1p((item.stats.likes || 0) + (item.stats.remixes || 0) * 2) / 10);
    const qualityBase = (item.qualityScore || 75) / 100;
    const score = qualityBase * 0.35 + engagementBoost * 0.25 + rng() * 0.85;
    return { item, score };
  });
  scored.sort((a, b) => b.score - a.score);

  const selected: HtmlCommunityItem[] = [];
  const remaining = [...scored];
  let prevCat: HtmlCommunityCategory | null = options.currentCategory ?? null;
  let prevAuthor: string | null = options.currentAuthorId ?? null;

  while (remaining.length > 0 && selected.length < limit) {
    let bestIdx = 0;
    let bestEffective = -Infinity;
    const windowSize = Math.min(remaining.length, 10);
    for (let i = 0; i < windowSize; i++) {
      const candidate = remaining[i]!;
      let penalty = 1;
      if (prevCat && candidate.item.category === prevCat) penalty *= 0.65;
      if (prevAuthor && candidate.item.authorId === prevAuthor) penalty *= 0.55;
      const effective = candidate.score * penalty;
      if (effective > bestEffective) {
        bestEffective = effective;
        bestIdx = i;
      }
    }
    const [picked] = remaining.splice(bestIdx, 1);
    if (!picked) break;
    selected.push(picked.item);
    prevCat = picked.item.category;
    prevAuthor = picked.item.authorId;
  }

  return { items: selected, cycled: false };
}

export function useHtmlFeedNavigation({
  activeItemId,
  poolItems,
  fallbackRelated,
  onNavigate,
  onNeedMore,
}: {
  activeItemId: string | null | undefined;
  poolItems: readonly HtmlCommunityItem[];
  fallbackRelated: readonly HtmlCommunityItem[];
  onNavigate: (nextId: string) => void;
  onNeedMore?: () => void;
}) {
  const mergedPool = useMemo(() => {
    const map = new Map<string, HtmlCommunityItem>();
    for (const item of poolItems) {
      if (item.id) map.set(item.id, item);
    }
    for (const item of fallbackRelated) {
      if (item.id && !map.has(item.id)) map.set(item.id, item);
    }
    return Array.from(map.values());
  }, [fallbackRelated, poolItems]);

  const byId = useMemo(() => new Map(mergedPool.map((item) => [item.id, item])), [mergedPool]);
  const poolRef = useRef<HtmlCommunityItem[]>(mergedPool);
  poolRef.current = mergedPool;
  const byIdRef = useRef(byId);
  byIdRef.current = byId;

  const visitorSeedRef = useRef<string | null>(null);
  if (!visitorSeedRef.current) {
    visitorSeedRef.current = readHtmlFeedSeed();
  }

  const roundRef = useRef(1);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const forwardQueueRef = useRef<HtmlCommunityItem[]>([]);
  const historyRef = useRef<string[]>([]);
  const historyIndexRef = useRef<number>(-1);

  const [transitionDirection, setTransitionDirection] = useState<HtmlFeedTransitionDirection>(null);
  const [cycledNotice, setCycledNotice] = useState(false);
  const [historyMeta, setHistoryMeta] = useState({ index: -1, length: 0 });

  const syncMeta = useCallback(() => {
    setHistoryMeta({ index: historyIndexRef.current, length: historyRef.current.length });
  }, []);

  const flashCycledNotice = useCallback(() => setCycledNotice(true), []);

  useEffect(() => {
    if (!cycledNotice || typeof window === 'undefined') return;
    const timer = window.setTimeout(() => setCycledNotice(false), 3200);
    return () => window.clearTimeout(timer);
  }, [cycledNotice]);

  const refillForwardQueue = useCallback((anchorId?: string | null): boolean => {
    const pool = poolRef.current;
    if (pool.length <= 1) return false;
    const anchor = anchorId ? byIdRef.current.get(anchorId) : undefined;
    const queuedIds = new Set(forwardQueueRef.current.map((i) => i.id));
    const exclude = new Set<string>([...seenIdsRef.current, ...queuedIds]);
    if (anchorId) exclude.add(anchorId);

    const runSelect = (excludeIds: ReadonlySet<string>) =>
      selectShuffledHtmlBatch(pool, {
        limit: HTML_FEED_BATCH_SIZE,
        seed: buildHtmlRoundSeed(visitorSeedRef.current!, roundRef.current),
        excludeIds,
        currentId: anchorId ?? null,
        currentCategory: anchor?.category ?? null,
        currentAuthorId: anchor?.authorId ?? null,
      });

    const batch = runSelect(exclude);
    if (batch.cycled) {
      roundRef.current += 1;
      seenIdsRef.current.clear();
      if (anchorId) seenIdsRef.current.add(anchorId);
      const freshBatch = runSelect(seenIdsRef.current);
      forwardQueueRef.current.push(...freshBatch.items.filter((item) => !queuedIds.has(item.id)));
      return freshBatch.items.length > 0;
    }

    forwardQueueRef.current.push(...batch.items.filter((item) => !queuedIds.has(item.id)));
    return false;
  }, []);

  useEffect(() => {
    // An unresolved detail is still open. Only closing it resets the session.
    if (activeItemId === undefined) return;
    if (!activeItemId) {
      historyRef.current = [];
      historyIndexRef.current = -1;
      forwardQueueRef.current = [];
      seenIdsRef.current.clear();
      setTransitionDirection(null);
      syncMeta();
      return;
    }

    seenIdsRef.current.add(activeItemId);
    const currentAtIdx = historyRef.current[historyIndexRef.current];
    if (currentAtIdx !== activeItemId) {
      const existingIdx = historyRef.current.indexOf(activeItemId);
      if (existingIdx >= 0 && existingIdx <= historyIndexRef.current) {
        historyIndexRef.current = existingIdx;
      } else {
        const sliced = historyRef.current.slice(0, historyIndexRef.current + 1);
        sliced.push(activeItemId);
        historyRef.current = sliced;
        historyIndexRef.current = sliced.length - 1;
      }
      forwardQueueRef.current = forwardQueueRef.current.filter((item) => item.id !== activeItemId);
    }

    if (forwardQueueRef.current.length < PREFETCH_REMAINING_THRESHOLD) {
      refillForwardQueue(activeItemId);
    }
    syncMeta();
  }, [activeItemId, mergedPool.length, refillForwardQueue, syncMeta]);

  const goPrevious = useCallback(() => {
    if (historyIndexRef.current <= 0) return;
    historyIndexRef.current -= 1;
    const prevId = historyRef.current[historyIndexRef.current];
    if (!prevId) return;
    setTransitionDirection('up');
    syncMeta();
    onNavigate(prevId);
  }, [onNavigate, syncMeta]);

  const popNextCandidate = useCallback((preferDistinctCategory: boolean): string | null => {
    const pool = poolRef.current;
    if (pool.length <= 1) return null;
    const currentId = activeItemId ?? historyRef.current[historyIndexRef.current] ?? null;
    const current = currentId ? byIdRef.current.get(currentId) : undefined;
    if (currentId) seenIdsRef.current.add(currentId);

    if (forwardQueueRef.current.length < PREFETCH_REMAINING_THRESHOLD) {
      onNeedMore?.();
      if (refillForwardQueue(currentId)) flashCycledNotice();
    }

    let nextIdx = -1;
    if (preferDistinctCategory && current) {
      nextIdx = forwardQueueRef.current.findIndex(
        (item) => item.id !== currentId && item.category !== current.category,
      );
    }
    if (nextIdx === -1) {
      nextIdx = forwardQueueRef.current.findIndex((item) => item.id !== currentId);
    }
    if (nextIdx === -1) {
      if (refillForwardQueue(currentId)) flashCycledNotice();
      nextIdx = forwardQueueRef.current.findIndex((item) => item.id !== currentId);
    }

    const picked = nextIdx >= 0
      ? (forwardQueueRef.current.splice(nextIdx, 1)[0] ?? null)
      : (pool.find((item) => item.id !== currentId) ?? null);
    return picked?.id ?? null;
  }, [activeItemId, flashCycledNotice, onNeedMore, refillForwardQueue]);

  const pushNextItem = useCallback((nextId: string) => {
    seenIdsRef.current.add(nextId);
    const sliced = historyRef.current.slice(0, historyIndexRef.current + 1);
    sliced.push(nextId);
    historyRef.current = sliced;
    historyIndexRef.current = sliced.length - 1;
    setTransitionDirection('down');
    syncMeta();
    onNavigate(nextId);
  }, [onNavigate, syncMeta]);

  const goNext = useCallback(() => {
    if (historyIndexRef.current >= 0 && historyIndexRef.current < historyRef.current.length - 1) {
      historyIndexRef.current += 1;
      const nextId = historyRef.current[historyIndexRef.current];
      if (!nextId) return;
      setTransitionDirection('down');
      syncMeta();
      onNavigate(nextId);
      return;
    }
    const nextId = popNextCandidate(false);
    if (nextId) pushNextItem(nextId);
  }, [onNavigate, popNextCandidate, pushNextItem, syncMeta]);

  const pickRandom = useCallback(() => {
    const nextId = popNextCandidate(true);
    if (nextId) pushNextItem(nextId);
  }, [popNextCandidate, pushNextItem]);

  return {
    canGoPrevious: historyMeta.index > 0,
    canSwitch: mergedPool.length > 1,
    transitionDirection,
    cycledNotice,
    historyPosition: historyMeta.index >= 0 ? historyMeta.index + 1 : 1,
    poolCount: mergedPool.length,
    goPrevious,
    goNext,
    pickRandom,
  };
}
