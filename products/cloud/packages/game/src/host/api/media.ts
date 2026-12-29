import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getGameHost, isCurrentGameHost } from '../binding.ts';
import { gatewayRequest, loadGateway } from './client.ts';

type Catalog = Awaited<ReturnType<typeof loadGateway>>;

type Host = ReturnType<typeof getGameHost>;
const pendingPlans = new WeakMap<Host, { generation: number; request: Promise<Catalog> }>();

function resolveAccountCatalog(host: Host) {
  const generation = host.storage.generation();
  const pending = pendingPlans.get(host);
  if (pending?.generation === generation) return pending.request;

  // A consumer can unmount while another still needs the same plan.
  const request = gatewayRequest('settings/account?refresh=true', 'GET', undefined, { signal: host.signal, timeoutMs: 8000 })
    .then(() => {
      if (!isCurrentGameHost(host) || host.storage.generation() !== generation) {
        throw new DOMException('Game account changed', 'AbortError');
      }
      return loadGateway({ refresh: true });
    })
    .finally(() => {
      if (pendingPlans.get(host)?.request === request) pendingPlans.delete(host);
    });
  pendingPlans.set(host, { generation, request });
  return request;
}

export function useMediaCatalog(active: boolean, resolveAccountPlan = false) {
  const host = getGameHost();
  const { account, root, models } = host;
  const owner = useSyncExternalStore(account.subscribe, account.owner);
  const previous = useRef(owner);
  const [state, setState] = useState<{ owner: string | null; catalog?: Catalog; failed: boolean }>({ owner, failed: false });
  const [attempt, bump] = useState(0);
  const retry = useCallback(() => bump(value => value + 1), []);
  useEffect(() => {
    setState({ owner, failed: false });
    if (!active) return;
    const changed = previous.current !== owner;
    previous.current = owner;
    const controller = new AbortController();
    const { signal } = controller;
    const current = () => !signal.aborted && account.owner() === owner;
    const read = async (refresh: boolean) => {
      try {
        let catalog = await loadGateway({ refresh });
        if (!current()) return;
        const needsPlan = (resolveAccountPlan || changed) && !account.diskless() && catalog.status.providers.some(provider =>
          provider.id === 'account' && provider.available &&
          provider.mediaEntitlement !== 'included' && provider.mediaEntitlement !== 'not-included');
        if (needsPlan) {
          catalog = await resolveAccountCatalog(host).catch(() => catalog);
        }
        if (current()) setState({ owner, catalog, failed: false });
      } catch {
        if (current()) setState({ owner, failed: true });
      }
    };
    void read(changed || attempt > 0);
    const doc = root.ownerDocument;
    const off = models?.on('catalogChanged', retry);
    const resume = () => { if (!doc.hidden && current()) void read(false); };
    doc.defaultView?.addEventListener('focus', resume);
    doc.addEventListener('visibilitychange', resume);
    return () => {
      controller.abort();
      off?.();
      doc.defaultView?.removeEventListener('focus', resume);
      doc.removeEventListener('visibilitychange', resume);
    };
  }, [host, active, owner, account, attempt, resolveAccountPlan, root, models, retry]);
  return { catalog: active && state.owner === owner ? state.catalog : undefined, failed: state.failed, retry };
}
