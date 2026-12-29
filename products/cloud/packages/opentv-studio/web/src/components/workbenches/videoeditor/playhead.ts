import { useLayoutEffect, useRef } from 'react';
import type { StoreApi } from 'zustand';

// Keep the ruler handle and needle in sync without reconciling the clip list.
// Reapply the current position before paint when the timeline zoom changes.
export function usePlayheadPosition(playhead: StoreApi<number>, pxPerSec: number, offset: number) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const position = (seconds: number) => {
      element.style.left = (offset + Math.round(seconds * pxPerSec)) + 'px';
    };
    position(playhead.getState());
    return playhead.subscribe(position);
  }, [playhead, pxPerSec, offset]);
  return ref;
}
