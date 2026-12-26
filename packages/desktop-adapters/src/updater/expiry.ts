// Allow for four 120 s signature checks, volume probes and the swap helper.
// The native helpers enforce this cap up to the irreversible install step.
export const installBudgetMs = 660_000;

export class UpdateExpiredError extends Error {
  constructor() { super("Update expired before installation"); }
}

export function requireTime(expires: number, reserve = 0): void {
  if (!(expires > Date.now() + reserve)) throw new UpdateExpiredError();
}

export function installDeadline(original: number, refreshed?: number): number {
  if (refreshed === undefined) return original;
  const deadline = Math.min(original, refreshed, Date.now() + installBudgetMs);
  requireTime(deadline);
  return deadline;
}
