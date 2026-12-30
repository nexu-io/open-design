import { sql } from 'drizzle-orm';

export function retryDelay(attempt: number) {
  return sql`now() + ${30 * 2 ** Math.min(attempt - 1, 5)} * interval '1 second'`;
}

export function startDeliveryLoop(next: () => Promise<boolean>, onFailure: () => void) {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let active: Promise<void>;
  const tick = async () => {
    let busy = false;
    try {
      busy = await next();
    } catch {
      // A lost database connection leaves the row eligible for lease recovery.
      onFailure();
    }
    if (!stopped) timer = setTimeout(() => { active = tick(); }, busy ? 500 : 15_000).unref();
  };
  active = tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await active;
  };
}
