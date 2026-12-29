export const DEFAULT_READ_TIMEOUT_MS = 15_000;

export type RequestTimeoutError = Error & {
  code?: string;
};

export function createRequestTimeoutError(timeoutMs: number): RequestTimeoutError {
  const error = new Error(`Request timed out after ${timeoutMs}ms`) as RequestTimeoutError;
  error.name = 'TimeoutError';
  error.code = 'REQUEST_TIMEOUT';
  return error;
}

export function isRequestTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { name?: unknown; code?: unknown };
  return candidate.code === 'REQUEST_TIMEOUT' || candidate.name === 'TimeoutError';
}

export function createTimeoutController(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  didTimeout: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = !controller.signal.aborted && timeoutMs > 0
    ? setTimeout(() => {
        timedOut = true;
        controller.abort(createRequestTimeoutError(timeoutMs));
      }, timeoutMs)
    : undefined;

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timer !== undefined) clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    },
  };
}

export async function runWithRequestTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<T> {
  const { signal, didTimeout, cleanup } = createTimeoutController(timeoutMs, externalSignal);
  let onTimeoutAbort: (() => void) | undefined;
  const timeoutPromise = timeoutMs > 0
    ? new Promise<never>((_, reject) => {
        onTimeoutAbort = () => {
          if (didTimeout()) reject(createRequestTimeoutError(timeoutMs));
        };
        if (signal.aborted && didTimeout()) {
          reject(createRequestTimeoutError(timeoutMs));
        } else {
          signal.addEventListener('abort', onTimeoutAbort, { once: true });
        }
      })
    : undefined;
  try {
    const task = run(signal);
    if (!timeoutPromise) return await task;
    // Prevent an unhandled rejection if the underlying request settles after the timeout fired.
    task.catch(() => {});
    return await Promise.race([task, timeoutPromise]);
  } catch (error) {
    if (didTimeout()) throw createRequestTimeoutError(timeoutMs);
    throw error;
  } finally {
    if (onTimeoutAbort) signal.removeEventListener('abort', onTimeoutAbort);
    cleanup();
  }
}

export async function retryOnTimeout<T>(
  run: () => Promise<T>,
  options?: { retries?: number; signal?: AbortSignal },
): Promise<T> {
  const retries = options?.retries ?? 1;
  let attempt = 0;
  while (true) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= retries || options?.signal?.aborted || !isRequestTimeoutError(error)) {
        throw error;
      }
      attempt++;
    }
  }
}
