import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { useNearViewport } from '../hooks/useNearViewport';

const HOVER_INTENT_MS = 150;

export function useCardHoverVideo(
  active: boolean,
  video: string | undefined,
  card: HTMLElement | null,
) {
  const [playing, setPlaying] = useState(false);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
  );
  const [pageVisible, setPageVisible] = useState(() =>
    typeof document === 'undefined' || document.visibilityState !== 'hidden',
  );
  const near = useNearViewport(card, active && Boolean(video) && playing, {
    rootSelector: '.om-sa-messages',
    rootMargin: '0px',
  });

  const cancelHover = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const stopPlayback = useCallback(() => {
    cancelHover();
    setPlaying(false);
  }, [cancelHover]);

  useEffect(() => {
    if (!active) stopPlayback();
    return () => cancelHover();
  }, [active, cancelHover, stopPlayback]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(Boolean(query.matches));
    sync();
    query.addEventListener?.('change', sync);
    return () => query.removeEventListener?.('change', sync);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const sync = () => setPageVisible(document.visibilityState !== 'hidden');
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);

  const onPointerEnter = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== 'mouse' || !video || !active) return;
    cancelHover();
    hoverTimerRef.current = setTimeout(() => {
      hoverTimerRef.current = null;
      setPlaying(true);
    }, HOVER_INTENT_MS);
  };

  const onFocus = () => {
    if (!video || !active) return;
    cancelHover();
    setPlaying(true);
  };

  return {
    showVideo: Boolean(active && playing && video && !reducedMotion && pageVisible && near),
    stopPlayback,
    interactionProps: {
      onPointerEnter,
      onPointerLeave: stopPlayback,
      onFocus,
      onBlur: stopPlayback,
    },
  };
}
