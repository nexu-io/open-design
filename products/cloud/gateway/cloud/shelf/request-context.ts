import { AsyncLocalStorage } from 'node:async_hooks';

const context = new AsyncLocalStorage<Headers>();

export interface GameRequestContextBridge {
  readonly fetchImpl: typeof fetch;
  /** Returns true when a Lens request/job context is active in the current async execution. */
  readonly hasActiveContext: () => boolean;
}

let activeBridge: GameRequestContextBridge | null = null;

/**
 * Registers the active Node Lens fetch bridge so Shelf / game-service calls automatically
 * emit `CLIENT` OTLP spans and propagate child `traceparent`, `x-request-id`,
 * `X-Tracert-Session-Id`, and `X-Tracert-Anonymous-Id` alongside `x-open-design-run-id`.
 * Pass `null` to clear (e.g. in tests or shutdown).
 */
export function registerGameRequestContextBridge(
  bridge: GameRequestContextBridge | null,
): () => void {
  activeBridge = bridge;
  return () => {
    if (activeBridge === bridge) {
      activeBridge = null;
    }
  };
}

export function withGameRequestHeaders<T>(incoming: Headers, run: () => T): T {
  const headers = new Headers();
  for (const name of ['traceparent', 'x-request-id', 'x-open-design-run-id']) {
    const value = incoming.get(name);
    if (value) headers.set(name, value);
  }
  return context.run(headers, run);
}

export const gameServiceFetch: typeof fetch = (url, init) => {
  const headers = new Headers(init?.headers);
  const store = context.getStore();
  if (store) {
    const runId = store.get('x-open-design-run-id');
    if (runId && !headers.has('x-open-design-run-id')) {
      headers.set('x-open-design-run-id', runId);
    }
    if (!activeBridge?.hasActiveContext()) {
      for (const name of ['traceparent', 'x-request-id']) {
        const value = store.get(name);
        if (value && !headers.has(name)) {
          headers.set(name, value);
        }
      }
    }
  }
  const baseFetch = activeBridge?.fetchImpl ?? fetch;
  return baseFetch(url, { ...init, headers });
};
