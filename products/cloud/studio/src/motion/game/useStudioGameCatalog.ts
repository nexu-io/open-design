import { useCallback, useEffect, useRef } from 'react';
import type { GameCatalog } from '../../../../shared/game-contract';
import { useVisibilityPolling } from '../../hooks/useVisibilityPolling';
import { gameApi } from './gameCatalog';

/** The searchable catalog also supplies descriptions and controls to the game detail panel. */
export function useStudioGameCatalog(
  locale: string | undefined,
  deferred: boolean,
  onLoad: (catalog: GameCatalog) => void,
  onError: (error: unknown) => void,
) {
  const handlers = useRef({ onLoad, onError });
  handlers.current = { onLoad, onError };
  const load = useCallback((signal: AbortSignal) => gameApi.catalog(locale, 'search').then(catalog => {
    if (!signal.aborted) handlers.current.onLoad(catalog);
  }).catch((error: unknown) => {
    if (!signal.aborted) handlers.current.onError(error);
  }), [locale]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);
  // Discover drafts started from Agent chats while the page is visible.
  useVisibilityPolling(load, { intervalMs: 4000, immediate: false, enabled: !deferred, resetKey: locale });
}
