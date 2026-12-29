import type { ServerType } from '@hono/node-server';

type Phase = 'workers' | 'resources';
type Hook = (drainTimeoutMs: number) => void | Promise<void>;

export class CloudShutdownRegistry {
  private readonly hooks: Record<Phase, Hook[]> = { workers: [], resources: [] };
  private phaseIndex = 0;

  register(phase: Phase, hook: Hook) {
    const target = phase === 'workers' ? 1 : 2;
    if (this.phaseIndex > target) {
      void Promise.resolve().then(() => hook(0)).catch(() => {});
      return;
    }
    this.hooks[phase].push(hook);
  }

  async drain(workerMs: number, cleanup: () => void | Promise<void>) {
    const errors: unknown[] = [];
    const runPhase = async (phase: Phase, index: number) => {
      this.phaseIndex = index;
      while (this.hooks[phase].length > 0) {
        const batch = this.hooks[phase].splice(0);
        const results = await Promise.allSettled(batch.map(async hook => hook(workerMs)));
        for (const result of results) if (result.status === 'rejected') errors.push(result.reason);
      }
      this.phaseIndex = index + 1;
    };
    await runPhase('workers', 1);
    await runPhase('resources', 2);
    const results = await Promise.allSettled([Promise.resolve().then(() => cleanup())]);
    for (const result of results) if (result.status === 'rejected') errors.push(result.reason);
    if (errors.length) throw new AggregateError(errors, 'Cloud shutdown failed');
  }
}

export interface CloudShutdownOptions {
  readonly registry?: CloudShutdownRegistry;
  readonly totalGraceMs?: number;
  readonly cleanupReserveMs?: number;
  readonly workerDrainTimeoutMs?: number;
  /** Maximum time to wait for in-flight HTTP/SSE responses to finish before forcing sockets closed. */
  readonly drainTimeoutMs?: number;
}

interface CloseableServer {
  closeIdleConnections?: () => void;
  closeAllConnections?: () => void;
}

export function createCloudShutdown(
  server: ServerType,
  controller: AbortController,
  cleanup: () => Promise<void> | void,
  options: CloudShutdownOptions = {},
) {
  const drainTimeoutMs = options.drainTimeoutMs ?? 10_000;
  const closeable = server as ServerType & CloseableServer;
  let sweep: NodeJS.Immediate | undefined;
  let inFlight: Promise<void> | undefined;

  const scheduleIdleClose = () => {
    if (sweep) return;
    sweep = setImmediate(() => {
      sweep = undefined;
      closeable.closeIdleConnections?.();
    });
  };

  server.prependListener('request', (_req, res) => {
    if (controller.signal.aborted && !res.headersSent) {
      res.setHeader('Connection', 'close');
    }
    const onDone = () => {
      if (controller.signal.aborted) scheduleIdleClose();
    };
    res.once('finish', onDone);
    res.once('close', onDone);
  });

  function shutdown(): Promise<void> {
    if (inFlight) return inFlight;
    const deferred = Promise.withResolvers<void>();
    inFlight = deferred.promise;
    void (async () => {
      const startedAt = performance.now();
      controller.abort();
      const stopped = server.listening
        ? new Promise<void>((resolve, reject) => {
            server.close(err => (err ? reject(err) : resolve()));
          })
        : Promise.resolve();
      closeable.closeIdleConnections?.();
      const forceTimer = setTimeout(() => {
        closeable.closeAllConnections?.();
      }, drainTimeoutMs);
      forceTimer.unref();
      try {
        await stopped;
      } finally {
        clearTimeout(forceTimer);
        if (sweep) {
          clearImmediate(sweep);
          sweep = undefined;
        }
      }
      const totalGraceMs = Number.isFinite(options.totalGraceMs) && (options.totalGraceMs ?? 0) > 0
        ? options.totalGraceMs!
        : 34_000;
      const cleanupReserveMs = Number.isFinite(options.cleanupReserveMs) && (options.cleanupReserveMs ?? 0) >= 0
        ? options.cleanupReserveMs!
        : 4_000;
      const remaining = Math.max(0, startedAt + totalGraceMs - cleanupReserveMs - performance.now());
      const workerMs = options.workerDrainTimeoutMs !== undefined
        && Number.isFinite(options.workerDrainTimeoutMs)
        && options.workerDrainTimeoutMs >= 0
        ? options.workerDrainTimeoutMs
        : remaining;
      const registry = options.registry ?? new CloudShutdownRegistry();
      await registry.drain(workerMs, cleanup);
    })().then(deferred.resolve, deferred.reject);
    return inFlight;
  }

  return {
    signal: controller.signal,
    shutdown,
  };
}
