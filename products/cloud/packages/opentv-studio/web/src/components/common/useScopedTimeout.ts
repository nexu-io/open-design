import { useCallback, useEffect, useRef } from 'react';

// A clipboard promise can resolve after its view has already unmounted.
export function useScopedTimeout() {
  const pending = useRef<Set<number> | null>(null);
  useEffect(() => {
    const timers = new Set<number>();
    pending.current = timers;
    return () => {
      pending.current = null;
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, []);
  return useCallback((callback: () => void, delay: number) => {
    const timers = pending.current;
    if (!timers) return;
    const timer = window.setTimeout(() => {
      timers.delete(timer);
      callback();
    }, delay);
    timers.add(timer);
  }, []);
}
