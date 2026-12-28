import type { BoundGameHost } from '../types.ts';

// A stream or polling read can live for the whole mount. Only guard requests
// that can lose an upload or a conversation edit on navigation.
export function createWriteGuard() {
  const writes = new Set<Promise<Response>>();
  const listeners = new Set<() => void>();
  function changed() {
    for (const listener of listeners) listener();
  }
  return {
    pending: () => writes.size > 0,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async track(response: Promise<Response>, signal: AbortSignal) {
      writes.add(response);
      const remove = () => {
        if (writes.delete(response)) changed();
      };
      signal.addEventListener('abort', remove, { once: true });
      changed();
      try {
        return await response;
      } finally {
        signal.removeEventListener('abort', remove);
        remove();
      }
    },
    async drain() {
      while (writes.size) {
        const results = await Promise.all(writes);
        if (results.some(response => !response.ok)) throw new Error('Game write failed');
      }
    },
  };
}

export async function flushForLeave(
  host: BoundGameHost, flush: (host: BoundGameHost) => Promise<void>, running: boolean, onSaveError: () => void,
) {
  const { writes } = host.api;
  try {
    await writes.drain();
    await flush(host);
    await writes.drain();
    host.signal.throwIfAborted();
    if (host.storage.hasChanges()) throw new Error('Game changes are still pending');
  } catch (error) {
    if (!host.signal.aborted) onSaveError();
    throw error;
  }
  // Resolving makes the SDK confirm immediately. Keep the slot unconfirmed
  // so the shell can ask after its timeout without reporting a save error.
  if (running) throw new Error('Game work is still in progress');
}
