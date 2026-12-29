import { useCallback, useEffect, useState, type RefObject } from 'react';

export function useBrowserFullscreen(
  targetRef: RefObject<HTMLElement | null>,
  enabled: boolean,
): { active: boolean; toggle?: () => void } {
  const [active, setActive] = useState(false);
  const supported = enabled && typeof document !== 'undefined' && document.fullscreenEnabled !== false;

  useEffect(() => {
    if (!enabled || typeof document === 'undefined') {
      setActive(false);
      return;
    }
    const sync = () => {
      setActive(Boolean(targetRef.current && document.fullscreenElement === targetRef.current));
    };
    sync();
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [enabled, targetRef]);

  const toggle = useCallback(() => {
    if (typeof document === 'undefined') return;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {
        // fail-open: document may already have exited fullscreen
      });
      return;
    }
    const target = targetRef.current;
    if (target && typeof target.requestFullscreen === 'function') {
      void target.requestFullscreen().catch(() => {
        // fail-open: browser policy or iframe sandbox may disallow fullscreen
      });
    }
  }, [targetRef]);

  return { active, toggle: supported ? toggle : undefined };
}
