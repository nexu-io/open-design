import { use, useEffect } from 'react';
import { getHost, nativeCanvasFlush } from '../host';
import { useBlocker } from 'react-router';
import type { canvasSaves } from '../store/canvasSaves';
import { PortalContainer } from '../productRoot';
import { confirmCanvasLeave, useAppStore } from '../store/useAppStore';

declare global {
  interface Window {
    flushCanvasSaves?: typeof canvasSaves.flushAll;
    discardCanvasDrafts?: typeof canvasSaves.nativePageHide;
    hasUnsavedCanvas?: () => boolean;
  }
}

export function useCanvasLeaveGuard() {
  const hosted = Boolean(use(PortalContainer));
  const saves = useAppStore(state => state.canvasSaves);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (!saves.hasUnsavedChanges()) return false;
    if (currentLocation.pathname !== nextLocation.pathname) return true;
    const currentStory = new URLSearchParams(currentLocation.search).get('story');
    const nextStory = new URLSearchParams(nextLocation.search).get('story');
    return currentStory !== nextStory;
  });

  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    let cancelled = false;
    void confirmCanvasLeave().then(leave => {
      if (cancelled) return;
      if (leave) blocker.proceed();
      else blocker.reset();
    });
    return () => { cancelled = true; };
  }, [blocker]);

  useEffect(() => {
    const native = !hosted && getHost().available(nativeCanvasFlush);
    if (!hosted) window.flushCanvasSaves = native ? saves.flushForNativeLeave : saves.flushAll;
    // The Studio page that embeds this app reports canvas saves to the desktop client.
    if (!hosted) window.hasUnsavedCanvas = () => saves.hasUnsavedChanges();
    // Page lifecycle events carry no confirmation of a native discard.
    if (native) window.discardCanvasDrafts = saves.nativePageHide;
    window.addEventListener('beforeunload', saves.beforeUnload);
    return () => {
      if (!hosted) {
        delete window.flushCanvasSaves;
        delete window.hasUnsavedCanvas;
      }
      if (native) delete window.discardCanvasDrafts;
      window.removeEventListener('beforeunload', saves.beforeUnload);
    };
  }, [hosted, saves]);
}
