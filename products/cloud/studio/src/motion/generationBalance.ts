import { useEffect } from 'react';
import type { GenerationJob } from '../../../shared/gateway';
import { useNb3GiftJobRefresh } from './nb3GiftRefresh';
import { subscribePrivateCacheInvalidation } from './swrCache';

const completionListeners = new Set<() => void>();

export function notifyGenerationCompletions(previous: GenerationJob[], next: GenerationJob[], includeNew: boolean) {
  if (!completionListeners.size) return;
  const states = new Map(previous.map(job => [job.id, job.state]));
  // The first history response can also contain a job submitted while it was loading.
  const completed = next.some(job => job.state === 'completed' && job.model.imageAccess !== 'grant'
    && (job.model.provider === 'opendesign' || job.model.provider === 'account')
    && (includeNew || states.has(job.id)) && states.get(job.id) !== 'completed');
  if (completed) for (const listener of completionListeners) listener();
}

/** Keep the settlement read alive when the user navigates from the generator to usage. */
export function useGenerationBalanceRefresh(enabled: boolean, refresh: (billing: boolean) => Promise<unknown>) {
  useNb3GiftJobRefresh(enabled, refresh);
  useEffect(() => {
    if (!enabled) return;
    let batch: number | undefined;
    let settlement: number | undefined;
    const cancel = () => {
      window.clearTimeout(batch);
      window.clearTimeout(settlement);
      batch = settlement = undefined;
    };
    const onCompletion = () => {
      // A batch can arrive in one snapshot or through separate submission callbacks.
      batch ??= window.setTimeout(() => {
        batch = undefined;
        void refresh(true);
      }, 250);
      // Billing can settle after the job. Make just one trailing read for the burst.
      window.clearTimeout(settlement);
      settlement = window.setTimeout(() => { void refresh(true); }, 5_000);
    };
    completionListeners.add(onCompletion);
    const unsubscribe = subscribePrivateCacheInvalidation(cancel);
    return () => {
      completionListeners.delete(onCompletion);
      unsubscribe();
      cancel();
    };
  }, [enabled, refresh]);
}
