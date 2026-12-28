/**
 * Lightweight AbortController fallback for legacy MiniGame runtimes lacking native AbortController.
 */
import type { SdkAbortControllerLike, SdkAbortSignalLike } from './types.ts';

export function createSdkAbortController(): SdkAbortControllerLike {
  if (typeof AbortController === 'function') {
    const ctrl = new AbortController();
    return {
      signal: ctrl.signal,
      abort: () => ctrl.abort(),
    };
  }

  let aborted = false;
  const listeners = new Set<() => void>();
  const signal: SdkAbortSignalLike = {
    get aborted() {
      return aborted;
    },
    addEventListener(type, listener, options) {
      if (type !== 'abort') return;
      if (aborted) {
        if (options?.once !== false) {
          try { listener(); } catch { /* ignore */ }
        }
        return;
      }
      listeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type !== 'abort') return;
      listeners.delete(listener);
    },
  };

  return {
    signal,
    abort() {
      if (aborted) return;
      aborted = true;
      for (const fn of [...listeners]) {
        listeners.delete(fn);
        try { fn(); } catch { /* ignore */ }
      }
    },
  };
}
