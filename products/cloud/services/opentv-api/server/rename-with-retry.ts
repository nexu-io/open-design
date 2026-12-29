import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

// A reader or scanner can briefly prevent Windows from replacing the destination.
// Wait at most 1,575 ms in total without ever unlinking the previous file.
const retryDelays = [25, 50, 100, 200, 400, 800];

export async function renameWithRetry(
  source: string,
  target: string,
  guards?: { beforeRename?: () => Promise<void>; assertLocked: () => void },
): Promise<void> {
  let firstError: unknown;
  for (let attempt = 0; ; attempt++) {
    // Revalidate after every wait. Guard failures must never be retried.
    if (guards) {
      await guards.beforeRename?.();
      guards.assertLocked();
    }
    try {
      return await fs.rename(source, target);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== 'win32' || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) {
        throw error;
      }
      firstError ??= error;
      if (attempt >= retryDelays.length) throw firstError;
      await delay(retryDelays[attempt]);
    }
  }
}
