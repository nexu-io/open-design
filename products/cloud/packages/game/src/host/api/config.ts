import type { GameHost } from '../types.ts';

function backoff(ms: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const timer = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    signal.addEventListener('abort', finish, { once: true });
  });
}

// Start at mount without delaying first render. Only signed preview URLs need
// to wait for the current account's trusted origin before validation.
export function createRuntimeConfig(api: GameHost['api'], account: GameHost['account'], signal: AbortSignal) {
  const listeners = new Set<() => void>();
  let market: 'cn' | 'global' | undefined;
  let generation: AbortController;
  let pending: Promise<void> | undefined;
  const config: GameHost['config'] = {
    market: () => market,
    async ready() {
      const scope = generation.signal;
      scope.throwIfAborted();
      await (pending ??= load(scope));
      scope.throwIfAborted();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  async function load(scope: AbortSignal) {
    for (const delay of [0, 250, 500, 1000]) {
      if (delay) await backoff(delay, scope);
      if (scope.aborted) return;
      let data;
      try {
        const response = await api.request(api.url('game', '/games/runtime-config'), {
          redirect: 'error', cache: 'no-store', signal: AbortSignal.any([scope, AbortSignal.timeout(5000)]),
        });
        if (scope.aborted) return;
        if (!response.ok) continue;
        data = await response.json();
      } catch {
        if (scope.aborted) return;
        continue;
      }
      if (scope.aborted) return;
      if (typeof data?.previewOrigin === 'string') config.previewOrigin = data.previewOrigin;
      if (data?.publishMarket === 'cn' || data?.publishMarket === 'global') market = data.publishMarket;
      listeners.forEach(listener => listener());
      return;
    }
    // Keep isolation closed and allow a later preview retry to start a new load.
    pending = undefined;
  }
  function refresh() {
    generation?.abort();
    generation = new AbortController();
    market = undefined;
    config.previewOrigin = undefined;
    pending = load(generation.signal);
    listeners.forEach(listener => listener());
  }
  const off = account.subscribe(refresh);
  signal.addEventListener('abort', () => {
    off();
    generation.abort();
  }, { once: true });
  refresh();
  return config;
}
