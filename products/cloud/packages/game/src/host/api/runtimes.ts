import { useEffect, useSyncExternalStore } from 'react';
import type { AgentRuntimeDirectory } from '../../../../../shared/agent-runtimes.ts';
import { gameAccount } from '../account/index.ts';
import { getGameHost, isCurrentGameHost } from '../binding.ts';
import type { BoundGameHost } from '../types.ts';
import { gatewayRequest } from './client.ts';
import { applyPilotModels, shellCatalog } from './models.ts';

const FRESH_MS = 5_000;
const changes = new Set<() => void>();

export function onDirectoryChange(refresh: () => void) {
  changes.add(refresh);
  return () => { changes.delete(refresh); };
}

export function notifyRuntimesChanged() {
  for (const refresh of changes) refresh();
}

type Snapshot = { data: AgentRuntimeDirectory | null; error: boolean; loading: boolean };
const initial: Snapshot = { data: null, error: false, loading: true };
const stores = new WeakMap<BoundGameHost, ReturnType<typeof createDirectory>>();

function createDirectory(host: BoundGameHost) {
  const account = gameAccount();
  const epoch = account.epoch();
  const doc = host.root.ownerDocument;
  const listeners = new Set<() => void>();
  let snapshot = initial;
  let openPickers = 0;
  let plan = account.billing.read().plan;
  let confirming = false;
  let active: AbortController | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let freshUntil = 0;
  let nextReturn = 0;
  let detach: () => void;

  function publish(next: Snapshot) {
    snapshot = next;
    listeners.forEach(listener => listener());
  }

  function cancelRead() {
    clearTimeout(retry);
    active?.abort();
    active = undefined;
  }

  function invalidate() {
    cancelRead();
    confirming = false;
    freshUntil = nextReturn = 0;
    publish(initial);
  }

  function refresh(options?: { force?: boolean }) {
    if (!listeners.size || !isCurrentGameHost(host) || account.epoch() !== epoch) return;
    if (options?.force === false && Date.now() < freshUntil) return;
    // A plan confirmation owns both attempts. Other refreshes can supersede
    // ordinary reads, but never interrupt a confirmation or its retry delay.
    if (active && confirming) return;
    cancelRead();
    active = new AbortController();
    const { signal } = active;
    const updateCatalog = confirming || !!snapshot.data || snapshot.error;
    if (!snapshot.data) publish(initial);

    async function read(canRetry: boolean) {
      try {
        const [data, catalog] = await Promise.all([
          gatewayRequest<AgentRuntimeDirectory>('agent-runtimes', 'GET', undefined, { signal }),
          shellCatalog(host.models, updateCatalog),
        ]);
        if (signal.aborted) return;
        if (!Array.isArray(data?.runtimes)) throw new Error('Invalid Agent directory');
        applyPilotModels(data, catalog);
        if (confirming) nextReturn = performance.now() + FRESH_MS;
        confirming = false;
        freshUntil = Date.now() + FRESH_MS;
        active = undefined;
        publish({ data, loading: false, error: false });
      } catch {
        if (signal.aborted) return;
        if (canRetry) {
          retry = setTimeout(() => void read(false), 1500);
          return;
        }
        active = undefined;
        if (confirming) nextReturn = 0;
        publish({ data: snapshot.data, loading: false, error: !snapshot.data });
      }
    }
    void read(true);
  }

  function checkPlan() {
    const next = account.billing.read().plan;
    if (account.epoch() !== epoch || !account.owner() || !next || next === plan) return;
    const previous = plan;
    plan = next;
    if (!previous) return;
    // No response started under the previous plan can confirm current access.
    invalidate();
    confirming = true;
    refresh();
  }

  function resume() {
    if ((!openPickers && !confirming) || doc.visibilityState !== 'visible' || (confirming && active)) return;
    if (performance.now() < nextReturn) return;
    nextReturn = performance.now() + FRESH_MS;
    refresh();
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    if (listeners.size === 1) {
      const offChange = onDirectoryChange(refresh);
      const offOwner = account.subscribe(invalidate);
      const offPlan = account.subscribeView(checkPlan);
      const offCatalog = host.models?.on('catalogChanged', () => refresh());
      doc.defaultView?.addEventListener('focus', resume);
      doc.addEventListener('visibilitychange', resume);
      detach = () => {
        offChange();
        offOwner();
        offPlan();
        offCatalog?.();
        doc.defaultView?.removeEventListener('focus', resume);
        doc.removeEventListener('visibilitychange', resume);
      };
      plan = account.billing.read().plan;
      refresh();
    }
    return () => {
      listeners.delete(listener);
      if (!listeners.size) {
        detach();
        invalidate();
      }
    };
  }

  function watchPicker() {
    openPickers++;
    return () => { openPickers--; };
  }

  return { epoch, subscribe, read: () => snapshot, refresh, watchPicker };
}

function useDirectory() {
  const host = getGameHost();
  const account = gameAccount();
  const epoch = useSyncExternalStore(account.subscribe, account.epoch);
  let store = stores.get(host);
  if (store?.epoch !== epoch) {
    store = createDirectory(host);
    stores.set(host, store);
  }
  return store;
}

export function useAgentRuntimes() {
  const store = useDirectory();
  return { ...useSyncExternalStore(store.subscribe, store.read), refresh: store.refresh };
}

export function useCloudPickerReturns(open: boolean) {
  const store = useDirectory();
  useEffect(() => open ? store.watchPicker() : undefined, [open, store]);
}
