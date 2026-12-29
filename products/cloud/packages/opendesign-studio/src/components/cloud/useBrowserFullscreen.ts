import { useCallback, useEffect, useState, type RefObject } from 'react';

export function useBrowserFullscreen(
  targetRef: RefObject<HTMLElement | null>,
  enabled: boolean,
): { active: boolean; toggle?: () => void } {
  const [mode, setMode] = useState<'native' | 'window' | null>(null);

  useEffect(() => {
    if (!enabled || typeof document === 'undefined') {
      setMode(null);
      return;
    }
    const sync = () => {
      setMode(targetRef.current && document.fullscreenElement === targetRef.current ? 'native' : null);
    };
    sync();
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [enabled, targetRef]);

  useEffect(() => {
    if (mode !== 'window') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) setMode(null);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== 'null' || event.data?.type !== 'od:preview-escape') return;
      const frame = targetRef.current?.querySelector<HTMLIFrameElement>('iframe[data-preview-mode="interactive"]');
      if (frame?.contentWindow && event.source === frame.contentWindow) setMode(null);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('message', onMessage);
    };
  }, [mode, targetRef]);

  const toggle = useCallback(async () => {
    const target = targetRef.current;
    if (!target) return;
    if (mode === 'window') {
      setMode(null);
      return;
    }
    if (document.fullscreenElement === target) {
      await document.exitFullscreen().catch(() => { /* Already exited. */ });
      return;
    }
    // Embedded hosts can expose the API but deny the request. Expand in place to preserve the live iframe.
    if (document.fullscreenEnabled !== false && target.requestFullscreen) {
      try {
        await target.requestFullscreen();
        return;
      } catch { /* Use the window instead. */ }
    }
    if (targetRef.current === target && !document.fullscreenElement) setMode('window');
  }, [mode, targetRef]);

  return { active: mode !== null, toggle: enabled ? toggle : undefined };
}
