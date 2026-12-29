export { browserRequest as gameFetch } from '../motion/diagnosticRequests';

export function getGameFetch(): typeof fetch | undefined {
  return globalThis.fetch;
}

export function gameResourceUrl(url: string): string {
  return url;
}

export function createGameEventSource(url: string): EventSource {
  return new EventSource(url);
}

export function onGameApiDispose(_cleanup: () => void, _mountOnly = false): () => void {
  return () => {};
}

export function gamePageHideHandler(listener: () => void, _release: () => void) {
  let installed = false;
  return () => {
    if (installed || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    window.addEventListener('pagehide', listener);
    installed = true;
  };
}
