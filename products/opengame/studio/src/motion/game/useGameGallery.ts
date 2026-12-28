import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { GameGalleryPage, GameHeroCover } from '../../../../shared/game-gallery';
import { DEFAULT_READ_TIMEOUT_MS, retryOnTimeout, runWithRequestTimeout } from '../requestTimeout';
import { getPrivateSwrIdentity, subscribePrivateCacheInvalidation } from '../swrCache';
import { motionApi } from '../useWorkspace';
import { communityGames } from './gameCatalogRuntime';
import { normalizeGameSummaries } from './gameCatalogValidation';

const covers = new Map(communityGames.map(game => [game.id, game.cover]));
const empty: GameGalleryPage = { games: [], counts: {}, total: 0, nextOffset: null };

export function useGameGallery(enabled: boolean, category: string, query: string, sort: string, locale: string) {
  // Restart gallery loading when the workspace owner binds or changes.
  const owner = useSyncExternalStore(subscribePrivateCacheInvalidation, getPrivateSwrIdentity, () => null);
  const key = new URLSearchParams({ category, query: query.trim(), sort, locale, limit: '24' }).toString();
  const [state, setState] = useState({ owner, key: '', page: empty, pending: false, error: false, settled: false });
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [hero, setHero] = useState<GameHeroCover[]>([]);
  const current = useRef<{ controller: AbortController; busy: boolean; next: number | null; page: GameGalleryPage } | null>(null);
  const fetchPage = useCallback(async (): Promise<void> => {
    const session = current.current;
    if (!session || session.busy || session.next === null) return;
    const offset = session.next;
    session.busy = true;
    setState(s => ({ ...s, pending: true, error: false }));
    try {
      const result = await retryOnTimeout(
        () => runWithRequestTimeout(
          signal => motionApi<GameGalleryPage>(`/games?${key}&offset=${offset}`, { signal }),
          DEFAULT_READ_TIMEOUT_MS,
          session.controller.signal,
        ),
        { retries: 1, signal: session.controller.signal },
      );
      if (session.controller.signal.aborted) return;
      if (!Array.isArray(result?.games)) throw new Error('Invalid game gallery');
      // A release may change between scrolls. Restart from its first page rather than mixing offsets.
      if (offset > 0 && session.page.publicationId !== result.publicationId) {
        session.next = 0;
        session.busy = false;
        return await fetchPage();
      }
      // Validate before scheduling React updates. The state updater can run outside this try block.
      const counts = result.counts && typeof result.counts === 'object' && !Array.isArray(result.counts)
        && Object.values(result.counts).every(Number.isFinite) ? result.counts : {};
      setCounts(prev => {
        const prevKeys = Object.keys(prev);
        const nextKeys = Object.keys(counts);
        if (prevKeys.length === nextKeys.length && nextKeys.every(k => prev[k] === counts[k])) {
          return prev;
        }
        return counts;
      });
      const hero = Array.isArray(result.hero) ? result.hero.filter(card =>
        typeof card?.id === 'string' && (card.cover == null || typeof card.cover === 'string')) : undefined;
      if (hero) setHero(hero.map(card => ({ ...card, cover: covers.get(card.id) ?? card.cover })));
      const previous = offset === 0 ? [] : session.page.games;
      const seen = new Set(previous.map(game => game.id));
      const added = normalizeGameSummaries(result.games).filter(game => !seen.has(game.id)).map(game => game.source === 'community'
        ? { ...game, cover: covers.get(game.id) ?? null } : game);
      const games = [...previous, ...added];
      // Keep the server's ranking within each group, including search relevance across pages.
      const dateField = category === 'mine' ? 'updatedAt' : sort === 'newest' ? 'createdAt' : null;
      if (dateField) games.sort((a, b) => Number(!a[dateField]) - Number(!b[dateField]));
      const total = Number.isSafeInteger(result.total) ? result.total : games.length;
      const nextOffset = result.nextOffset != null && Number.isSafeInteger(result.nextOffset) && result.nextOffset > offset
        ? result.nextOffset : null;
      session.page = { ...result, games, counts, hero, total, nextOffset };
      session.next = nextOffset;
      setState({ owner, key, page: session.page, pending: false, error: false, settled: true });
    } catch {
      if (!session.controller.signal.aborted) setState(s => ({ ...s, pending: false, error: true, settled: true }));
    } finally {
      session.busy = false;
    }
  }, [key, category, sort, owner]);
  useEffect(() => {
    setCounts({});
    setHero([]);
  }, [owner]);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    current.current = { controller, busy: false, next: 0, page: empty };
    setState({ owner, key, page: empty, pending: true, error: false, settled: false });
    const timer = window.setTimeout(() => { void fetchPage(); }, query.trim() ? 160 : 0);
    return () => { clearTimeout(timer); controller.abort(); current.current = null; };
  }, [enabled, key, fetchPage, query, owner]);
  const sameOwner = state.owner === owner;
  const matches = enabled && sameOwner && state.key === key;
  return {
    counts: sameOwner ? counts : empty.counts, hero: sameOwner ? hero : [], fetchPage, page: matches ? state.page : empty,
    pending: enabled && (!matches || state.pending),
    error: matches && state.error,
    settled: matches && state.settled,
  };
}
