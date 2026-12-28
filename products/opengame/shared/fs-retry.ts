import { rename } from 'node:fs/promises';

export const WIN_BUSY_FS_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);

export type RetryBusyFsOptions = {
  platform?: NodeJS.Platform;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  deadlineMs?: number;
  retrySyntaxError?: boolean;
  delay?: (ms: number) => Promise<void>;
};

export type RenameRetryOptions = RetryBusyFsOptions & {
  renameFn?: typeof rename;
};

export function isWinBusyFsError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return typeof code === 'string' && WIN_BUSY_FS_CODES.has(code);
}

const defaultDelay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * Single shared retry helper for transient Windows NTFS file-lock / sharing-violation errors
 * (EBUSY, EPERM, EACCES) and optional partial-read JSON SyntaxErrors during concurrent read/replace.
 * On non-Windows platforms, executes once with zero overhead.
 */
export async function retryBusyFs<T>(
  work: () => Promise<T>,
  options: RetryBusyFsOptions = {},
): Promise<T> {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32') return work();

  const sleep = options.delay ?? defaultDelay;
  const hasDeadline = typeof options.deadlineMs === 'number';
  const deadline = hasDeadline ? Date.now() + Math.max(0, options.deadlineMs!) : Infinity;
  const maxAttempts = hasDeadline && options.maxAttempts === undefined
    ? Infinity
    : Math.max(1, options.maxAttempts ?? 6);
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? (hasDeadline ? 60 : 25));
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? (hasDeadline ? baseDelayMs : 250));

  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      const retryable = isWinBusyFsError(error)
        || (Boolean(options.retrySyntaxError) && error instanceof SyntaxError);
      if (!retryable || attempt >= maxAttempts || Date.now() >= deadline) throw error;
      const waitMs = hasDeadline && options.maxDelayMs === undefined
        ? baseDelayMs
        : Math.min(maxDelayMs, baseDelayMs * (2 ** (attempt - 1)));
      if (waitMs > 0) await sleep(waitMs);
    }
  }
}

export async function renameWithWinRetry(
  from: string,
  to: string,
  options: RenameRetryOptions = {},
): Promise<void> {
  const renameOp = options.renameFn ?? rename;
  await retryBusyFs(() => renameOp(from, to), options);
}
