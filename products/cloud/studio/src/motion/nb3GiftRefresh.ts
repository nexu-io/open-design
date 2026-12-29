import { useSyncExternalStore } from 'react';
import type { GenerationJob } from '../../../shared/gateway';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { gatewayRequest, type CloudApiError } from './gatewayClient';
import { getPrivateSwrIdentity } from './swrCache';
import { notifyProvidersChanged } from './useProviderDirectory';

// Poll only jobs submitted by this browser session, not the workspace's entire
// history. Keep their billing refresh independent of the composer route.
const pendingByScope = new Map<string, Set<string>>();
const listeners = new Set<() => void>();
let version = 0;
function publish() {
  version++;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const snapshot = () => version;

export function trackNb3GiftJob(jobId: string, scope: string | null): void {
  if (!jobId || !scope || scope !== getPrivateSwrIdentity()) return;
  const pending = pendingByScope.get(scope) ?? new Set<string>();
  if (pending.has(jobId)) return;
  pending.add(jobId);
  pendingByScope.set(scope, pending);
  publish();
}

export function useNb3GiftJobRefresh(enabled: boolean, refresh: (billing: boolean) => Promise<unknown>) {
  const revision = useSyncExternalStore(subscribe, snapshot, snapshot);
  const scope = enabled ? getPrivateSwrIdentity() : null;
  const pending = scope ? pendingByScope.get(scope) : undefined;
  useVisibilityPolling(async signal => {
    if (!scope || !pending) return;
    let terminal = false;
    for (const id of [...pending]) {
      try {
        const { job } = await gatewayRequest<{ job: GenerationJob }>(`models/jobs/${encodeURIComponent(id)}`);
        if (signal.aborted || scope !== getPrivateSwrIdentity()) return;
        if (job.state === 'completed' || job.state === 'failed' || job.state === 'cancelled') {
          pending.delete(id);
          terminal = true;
        }
      } catch (error) {
        if (signal.aborted || scope !== getPrivateSwrIdentity()) return;
        // A deleted job can no longer be tracked; still re-read the shared balance.
        if ((error as CloudApiError).status !== 404) throw error;
        pending.delete(id);
        terminal = true;
      }
    }
    if (terminal) {
      await refresh(true);
      if (!signal.aborted && scope === getPrivateSwrIdentity()) notifyProvidersChanged();
      if (!pending.size) pendingByScope.delete(scope);
      publish();
    }
  }, { enabled: Boolean(scope && pending?.size), intervalMs: 2500, immediate: true, resetKey: revision });
}
