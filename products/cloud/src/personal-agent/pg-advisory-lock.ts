/**
 * Pool-safe PostgreSQL advisory lock coordinator for Personal Agent stores.
 *
 * Avoids connection-pool starvation by polling `pg_try_advisory_lock` without
 * holding a pooled client while waiting, enforcing strict per-key FIFO order
 * inside the pool, capping concurrent held lock sessions below `pool.max`, and
 * destroying the client whenever `pg_advisory_unlock` fails or returns false.
 */
import type pg from 'pg';
import {
  computePgLockRetryDelayMs,
  DEFAULT_PG_ADVISORY_LOCK_RETRY_MAX_MS,
  DEFAULT_PG_ADVISORY_LOCK_RETRY_MIN_MS,
  DEFAULT_PG_ADVISORY_LOCK_WAIT_MS,
  derivePgAdvisoryLockKeys,
} from './store-helpers.ts';

export type PgAdvisoryLockOptions = {
  /** Maximum time to wait for lock acquisition before throwing `PROCESS_LOCK_TIMEOUT`. */
  waitMs?: number;
  /** Minimum jittered backoff delay between `pg_try_advisory_lock` retries. */
  retryMinMs?: number;
  /** Maximum jittered backoff delay between `pg_try_advisory_lock` retries. */
  retryMaxMs?: number;
  /** Maximum concurrent held advisory-lock connections on this pool (defaults to `max(1, pool.max - 1)`). */
  maxHeldLocks?: number;
};

export type PgAdvisoryLockCallOptions = {
  waitMs?: number;
  retryMinMs?: number;
  retryMaxMs?: number;
  signal?: AbortSignal;
};

export type PgAdvisoryLockRunner = {
  withLock: <T>(
    namespace: string,
    resourceKey: string,
    fn: () => Promise<T>,
    callOpts?: PgAdvisoryLockCallOptions,
  ) => Promise<T>;
  tryWithLock: <T>(
    namespace: string,
    resourceKey: string,
    fn: (client: pg.PoolClient) => Promise<T>,
    callOpts?: { reservePoolSlot?: boolean },
  ) => Promise<{ acquired: true; value: T } | { acquired: false }>;
};

type PermitWaiter = {
  resolve: (granted: boolean) => void;
  cleanup: () => void;
};

type PoolLockState = {
  maxHeld: number;
  activeHeld: number;
  permitWaiters: PermitWaiter[];
  keyQueues: Map<string, Promise<unknown>>;
};

const poolLockStates = new WeakMap<pg.Pool, PoolLockState>();

function resolvePoolMaxHeld(pool: pg.Pool | null | undefined, override?: number): number {
  if (typeof override === 'number' && Number.isFinite(override) && override >= 1) {
    return Math.floor(override);
  }
  const rawMax = (pool as { options?: { max?: number } } | null | undefined)?.options?.max;
  const poolMax = typeof rawMax === 'number' && Number.isFinite(rawMax) && rawMax >= 1
    ? Math.floor(rawMax)
    : 10;
  // Reserve at least one pooled connection for queries executed while a lock is held
  // (plus non-blocking probes and unrelated API routes) whenever poolMax >= 2.
  return Math.max(1, poolMax - 1);
}

function getPoolLockState(pool: pg.Pool | null | undefined, maxHeldOverride?: number): PoolLockState {
  // Tests constructing createApiApp({ db: {} }) leave db.$client undefined; keep an isolated
  // lock state instead of crashing on WeakMap.get/set(undefined) at app startup.
  if (!pool || typeof pool !== 'object') {
    return {
      maxHeld: resolvePoolMaxHeld(pool, maxHeldOverride),
      activeHeld: 0,
      permitWaiters: [],
      keyQueues: new Map(),
    };
  }
  let state = poolLockStates.get(pool);
  if (!state) {
    state = {
      maxHeld: resolvePoolMaxHeld(pool, maxHeldOverride),
      activeHeld: 0,
      permitWaiters: [],
      keyQueues: new Map(),
    };
    poolLockStates.set(pool, state);
  } else if (typeof maxHeldOverride === 'number' && Number.isFinite(maxHeldOverride) && maxHeldOverride >= 1) {
    state.maxHeld = Math.floor(maxHeldOverride);
  }
  return state;
}

function createLockTimeoutError(namespace: string, resourceKey: string): Error & { code: string } {
  return Object.assign(
    new Error(`Timed out waiting for PostgreSQL advisory lock (${namespace}:${resourceKey}).`),
    { code: 'PROCESS_LOCK_TIMEOUT' },
  );
}

function createAbortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) return signal.reason;
  return Object.assign(new Error('Advisory lock acquisition aborted.'), { name: 'AbortError' });
}

function tryAcquirePermit(state: PoolLockState): boolean {
  if (state.activeHeld < state.maxHeld && state.permitWaiters.length === 0) {
    state.activeHeld += 1;
    return true;
  }
  return false;
}

function releasePermit(state: PoolLockState): void {
  const next = state.permitWaiters.shift();
  if (next) {
    next.cleanup();
    // Transfer slot directly to the next FIFO waiter without decrementing activeHeld.
    next.resolve(true);
    return;
  }
  state.activeHeld = Math.max(0, state.activeHeld - 1);
}

function acquirePermit(
  state: PoolLockState,
  namespace: string,
  resourceKey: string,
  deadline: number,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal));
  }
  if (tryAcquirePermit(state)) {
    return Promise.resolve();
  }
  const remainingMs = deadline - Date.now();
  if (remainingMs <= 0) {
    return Promise.reject(createLockTimeoutError(namespace, resourceKey));
  }
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const removeWaiter = () => {
      const idx = state.permitWaiters.indexOf(waiter);
      if (idx >= 0) state.permitWaiters.splice(idx, 1);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      removeWaiter();
      cleanup();
      reject(createAbortError(signal!));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      removeWaiter();
      cleanup();
      reject(createLockTimeoutError(namespace, resourceKey));
    }, remainingMs);
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const waiter: PermitWaiter = {
      resolve(granted: boolean) {
        if (settled) {
          if (granted) releasePermit(state);
          return;
        }
        settled = true;
        cleanup();
        resolve();
      },
      cleanup,
    };
    state.permitWaiters.push(waiter);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function sleepBackoff(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal));
  }
  if (delayMs <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError(signal!));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function waitForTurnOrCancel(
  prev: Promise<unknown>,
  namespace: string,
  resourceKey: string,
  deadline: number,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return Promise.reject(createAbortError(signal));
  const remainingMs = deadline - Date.now();
  if (remainingMs <= 0) {
    return Promise.reject(createLockTimeoutError(namespace, resourceKey));
  }
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(createAbortError(signal!));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      reject(createLockTimeoutError(namespace, resourceKey));
    }, remainingMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    prev.then(
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve();
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve();
      },
    );
  });
}

export async function releaseAdvisoryLockClient(
  client: pg.PoolClient,
  key1: number,
  key2: number,
  acquired: boolean,
): Promise<void> {
  let destroy: boolean | Error = false;
  if (acquired) {
    try {
      const unlockRes = await client.query<{ unlocked: boolean }>(
        'SELECT pg_advisory_unlock($1::int4, $2::int4) AS unlocked',
        [key1, key2],
      );
      if (unlockRes.rows[0]?.unlocked !== true) {
        destroy = true;
      }
    } catch (unlockError) {
      // Closing the connection ends its session so PostgreSQL releases the advisory lock.
      destroy = unlockError instanceof Error ? unlockError : true;
    }
  }
  client.release(destroy);
}

export function createPgAdvisoryLockRunner(
  pool: pg.Pool,
  options?: PgAdvisoryLockOptions,
): PgAdvisoryLockRunner {
  const defaultWaitMs = options?.waitMs ?? DEFAULT_PG_ADVISORY_LOCK_WAIT_MS;
  const defaultRetryMinMs = options?.retryMinMs ?? DEFAULT_PG_ADVISORY_LOCK_RETRY_MIN_MS;
  const defaultRetryMaxMs = options?.retryMaxMs ?? DEFAULT_PG_ADVISORY_LOCK_RETRY_MAX_MS;
  const lockState = getPoolLockState(pool, options?.maxHeldLocks);

  async function withLock<T>(
    namespace: string,
    resourceKey: string,
    fn: () => Promise<T>,
    callOpts?: PgAdvisoryLockCallOptions,
  ): Promise<T> {
    const [key1, key2] = derivePgAdvisoryLockKeys(namespace, resourceKey);
    const waitMs = callOpts?.waitMs ?? defaultWaitMs;
    const retryMinMs = callOpts?.retryMinMs ?? defaultRetryMinMs;
    const retryMaxMs = callOpts?.retryMaxMs ?? defaultRetryMaxMs;
    const signal = callOpts?.signal;
    const deadline = Date.now() + waitMs;
    const queueKey = `${key1}:${key2}`;

    const prev = lockState.keyQueues.get(queueKey) ?? Promise.resolve();
    let releaseQueueSlot!: () => void;
    const slotDone = new Promise<void>((resolve) => {
      releaseQueueSlot = resolve;
    });
    const tail = prev.then(() => slotDone, () => slotDone);
    lockState.keyQueues.set(queueKey, tail);

    try {
      // Enforce strict FIFO order per lock key inside this pool before touching any PG client.
      await waitForTurnOrCancel(prev, namespace, resourceKey, deadline, signal);

      let attempt = 0;
      for (;;) {
        if (signal?.aborted) {
          throw createAbortError(signal);
        }
        await acquirePermit(lockState, namespace, resourceKey, deadline, signal);

        let client: pg.PoolClient;
        try {
          client = await pool.connect();
        } catch (error) {
          releasePermit(lockState);
          throw error;
        }

        let acquired = false;
        let queryError: unknown;
        try {
          try {
            const lockRes = await client.query<{ acquired: boolean }>(
              'SELECT pg_try_advisory_lock($1::int4, $2::int4) AS acquired',
              [key1, key2],
            );
            acquired = lockRes.rows[0]?.acquired === true;
          } catch (error) {
            queryError = error;
            throw error;
          }

          if (acquired) {
            return await fn();
          }
        } finally {
          if (queryError !== undefined) {
            client.release(queryError instanceof Error ? queryError : true);
          } else {
            await releaseAdvisoryLockClient(client, key1, key2, acquired);
          }
          releasePermit(lockState);
        }

        // Immediately released client & permit above; wait with bounded jitter before retrying.
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
          throw createLockTimeoutError(namespace, resourceKey);
        }
        const delayMs = Math.min(
          remainingMs,
          computePgLockRetryDelayMs(attempt, retryMinMs, retryMaxMs),
        );
        attempt += 1;
        await sleepBackoff(delayMs, signal);
      }
    } finally {
      releaseQueueSlot();
      if (lockState.keyQueues.get(queueKey) === tail) {
        lockState.keyQueues.delete(queueKey);
      }
    }
  }

  async function tryWithLock<T>(
    namespace: string,
    resourceKey: string,
    fn: (client: pg.PoolClient) => Promise<T>,
    callOpts?: { reservePoolSlot?: boolean },
  ): Promise<{ acquired: true; value: T } | { acquired: false }> {
    const reservePoolSlot = callOpts?.reservePoolSlot ?? false;
    if (reservePoolSlot && !tryAcquirePermit(lockState)) {
      return { acquired: false };
    }
    const [key1, key2] = derivePgAdvisoryLockKeys(namespace, resourceKey);
    let client: pg.PoolClient;
    try {
      client = await pool.connect();
    } catch (error) {
      if (reservePoolSlot) releasePermit(lockState);
      throw error;
    }
    let acquired = false;
    let queryError: unknown;
    try {
      try {
        const lockRes = await client.query<{ acquired: boolean }>(
          'SELECT pg_try_advisory_lock($1::int4, $2::int4) AS acquired',
          [key1, key2],
        );
        acquired = lockRes.rows[0]?.acquired === true;
      } catch (error) {
        queryError = error;
        throw error;
      }
      if (!acquired) {
        return { acquired: false };
      }
      const value = await fn(client);
      return { acquired: true, value };
    } finally {
      if (queryError !== undefined) {
        client.release(queryError instanceof Error ? queryError : true);
      } else {
        await releaseAdvisoryLockClient(client, key1, key2, acquired);
      }
      if (reservePoolSlot) releasePermit(lockState);
    }
  }

  return { withLock, tryWithLock };
}
