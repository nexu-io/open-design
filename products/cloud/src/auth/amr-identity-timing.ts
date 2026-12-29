import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { subscribe } from 'node:diagnostics_channel';
import type { Logger } from '../infra/logger.ts';

type DispatchTiming = { createdAt: number; queueAndConnectMs?: number; reusedConnection?: boolean };
const active = new AsyncLocalStorage<DispatchTiming>();
const pending = new WeakMap<object, DispatchTiming>();

// A pooled socket can dispatch a queued request in another async context.
// Match the Undici request object, without inspecting URLs, headers or payloads.
subscribe('undici:request:create', message => {
  const timing = active.getStore();
  if (!timing) return;
  const { request } = message as { request: object };
  timing.createdAt = performance.now();
  pending.set(request, timing);
});
subscribe('undici:client:sendHeaders', message => {
  const { request, socket } = message as { request: object; socket: { bytesWritten: number } };
  const timing = pending.get(request);
  if (!timing) return;
  pending.delete(request);
  timing.queueAndConnectMs = performance.now() - timing.createdAt;
  // Undici emits this before writing the HTTP/1 request on the socket.
  if (typeof socket?.bytesWritten === 'number') timing.reusedConnection = socket.bytesWritten > 0;
});

export function startIdentityTiming(fetcher: typeof fetch, signal: AbortSignal, logger: Partial<Pick<Logger, 'info'>>) {
  const start = performance.now();
  const dispatch: DispatchTiming = { createdAt: start };
  let responseHeadersMs: number | undefined;
  let upstreamStatus: number | undefined;
  const finish = () => {
    logger.info?.('AMR identity request timing', {
      lookupId: randomUUID(),
      queueAndConnectMs: dispatch.queueAndConnectMs,
      reusedConnection: dispatch.reusedConnection,
      // Fetch resolves after headers are available, an upper bound on time to first byte.
      responseHeadersMs,
      totalMs: performance.now() - start,
      outcome: signal.aborted ? 'timeout' : upstreamStatus === undefined ? 'transport' : 'http',
      upstreamStatus,
    });
    return { upstreamStatus };
  };
  return {
    async fetch(url: string, init: RequestInit) {
      try {
        const response = await active.run(dispatch, () => fetcher(url, init));
        responseHeadersMs = performance.now() - start;
        upstreamStatus = response.status;
        return response;
      } catch (error) {
        finish();
        throw error;
      }
    },
    finish,
  };
}
