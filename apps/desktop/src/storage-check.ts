import { access, constants, statfs } from "node:fs/promises";
import { storageFailure, type StorageFailure } from "@open-design/desktop-core";

// A timeout cannot cancel libuv work. Keep both the slot and the shared
// result until the actual I/O finishes, leaving threads free for Save As.
let outstanding = 0;
export function boundedProbe<T>(check: (path: string) => Promise<T>) {
  const active = new Map<string, Promise<T | undefined>>();
  return (path: string): Promise<T | undefined> | undefined => {
    const pending = active.get(path);
    if (pending) return pending;
    if (outstanding >= 2) return undefined;
    outstanding++;
    let timer: NodeJS.Timeout;
    const timeout = new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 750); });
    const work = check(path).finally(() => {
      clearTimeout(timer);
      active.delete(path);
      outstanding--;
    });
    const result = Promise.race([work, timeout]);
    active.set(path, result);
    return result;
  };
}

// Share the free byte count, not a verdict for a different download size.
const capacity = boundedProbe(async directory => {
  try {
    await access(directory, constants.W_OK | constants.X_OK);
    const stats = await statfs(directory);
    return stats.bavail * stats.bsize;
  } catch (error) { return storageFailure(error); }
});

export async function checkDestination(directory: string, bytes: number): Promise<StorageFailure | undefined> {
  const result = await capacity(directory);
  if (typeof result !== "number") return result;
  return result < Math.max(1, bytes) ? "full" : undefined;
}
