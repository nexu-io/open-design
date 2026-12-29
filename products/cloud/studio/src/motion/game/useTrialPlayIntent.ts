import { useCallback, useEffect, useMemo, useRef, type FocusEvent, type PointerEvent } from 'react';
import type { GameCard } from '../../../../shared/game-contract';
import type { TrialPlayer } from './gameCatalogRuntime';
import { prefetchGameEntry } from './gameEntryPrefetch';

const TRIAL_DWELL_MS = 120;

function useDwell(active: boolean, player: TrialPlayer, preloadViewer?: () => void) {
  const pending = useRef<{ element: Element; timer: number } | null>(null);
  const cancel = useCallback(() => {
    window.clearTimeout(pending.current?.timer);
    pending.current = null;
  }, []);
  useEffect(() => cancel, [active, cancel]);

  const start = useCallback((game: GameCard, element: Element) => {
    if (!active || pending.current?.element === element) return;
    cancel();
    const timer = window.setTimeout(() => {
      if (element.isConnected) void prefetchGameEntry(game, preloadViewer, player);
    }, TRIAL_DWELL_MS);
    pending.current = { element, timer };
  }, [active, cancel, player, preloadViewer]);
  return useMemo(() => ({ start, cancel }), [start, cancel]);
}

/** Hover and keyboard focus can overlap. Ending one should not cancel the other. */
export function useTrialPlayIntent(preloadViewer?: () => void, active = true, player: TrialPlayer = 'feed') {
  const pointer = useDwell(active, player, preloadViewer);
  const focus = useDwell(active, player, preloadViewer);
  const cancel = useCallback(() => {
    pointer.cancel();
    focus.cancel();
  }, [pointer, focus]);

  const bind = (game: GameCard) => ({
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType !== 'touch') pointer.start(game, event.currentTarget);
    },
    onPointerLeave: pointer.cancel,
    onPointerCancel: pointer.cancel,
    onFocus: (event: FocusEvent) => focus.start(game, event.currentTarget),
    onBlur: focus.cancel,
    onClickCapture: cancel,
  });
  return { pointer, focus, bind, cancel };
}
