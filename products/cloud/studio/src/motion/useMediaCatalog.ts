import { useCallback, useEffect, useRef, useState } from 'react';
import { getCachedCloudDisklessMode, subscribeStudioWindowEvent } from '../utils/cloudRuntime';
import { gatewayRequest, invalidateGatewayCache, loadGateway } from './gatewayClient';
import { getFreshCachedGateway, peekCachedMediaGateway } from './gatewayCache';

const ACCOUNT_PLAN_REFRESH_TIMEOUT_MS = 8_000;
const REFRESH_FOLLOW_UP_DELAYS_MS = [1500, 3000, 5000] as const;

let pendingAccountCatalog: ReturnType<typeof loadGateway> | undefined;
function resolveAccountCatalog() {
  // The navigation menu and the generation panel can open against the same cold account.
  pendingAccountCatalog ??= gatewayRequest('settings/account?refresh=true', 'GET', undefined, {
    timeoutMs: ACCOUNT_PLAN_REFRESH_TIMEOUT_MS,
  })
    .then(() => {
      invalidateGatewayCache();
      return loadGateway();
    })
    .finally(() => { pendingAccountCatalog = undefined; });
  return pendingAccountCatalog;
}

/** Both navigation and generation read the executable gateway catalog. */
export function useMediaCatalog(active: boolean, resolveAccountPlan = false) {
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof loadGateway>> | undefined>(() =>
    active ? peekCachedMediaGateway() : undefined,
  );
  const [failed, setFailed] = useState(false), [settled, setSettled] = useState(false), [attempt, setAttempt] = useState(0);
  const sequence = useRef(0);
  // Marks the single reload that follows `motion:account-changed`, so that reload also resolves
  // the new account's plan instead of publishing the catalog without it.
  const accountChanged = useRef(false);
  const refreshRequested = useRef(false);
  const retry = useCallback(() => {
    sequence.current++;
    refreshRequested.current = true;
    setCatalog(undefined);
    setFailed(false);
    setSettled(false);
    setAttempt(value => value + 1);
  }, []);
  const reloadAccount = useCallback(() => {
    // A sign-in or in-place sign-out changes the account behind the same gateway catalog, so the
    // panel reloads instead of showing the guest or previous user's models, providers and billing.
    accountChanged.current = true;
    retry();
  }, [retry]);
  useEffect(() => {
    const unsubGateway = subscribeStudioWindowEvent('motion:gateway-changed', retry);
    const unsubAccount = subscribeStudioWindowEvent('motion:account-changed', reloadAccount);
    return () => {
      unsubGateway();
      unsubAccount();
    };
  }, [retry, reloadAccount]);
  useEffect(() => {
    setFailed(false);
    setSettled(false);
    if (!active) {
      setCatalog(undefined);
      return;
    }
    const cached = attempt === 0 ? peekCachedMediaGateway() : undefined;
    if (cached) {
      setCatalog(cached);
    } else {
      setCatalog(undefined);
    }
    let refreshTimer: number | undefined;
    const clearRefreshTimer = () => {
      if (refreshTimer !== undefined && typeof window !== 'undefined') {
        window.clearTimeout(refreshTimer);
        refreshTimer = undefined;
      }
    };
    const fetchCatalog = (request: number, followUpAttempt: number) => {
      void loadGateway(refreshRequested.current ? { refresh: true } : undefined).then(async value => {
        if (sequence.current !== request) return;
        // Resolve a restored sign-in before choosing a default provider. An account change must
        // never publish available account models with unknown billing either: that drops the
        // sign-in and upgrade guidance, which owns the plan resolution of the new account.
        // The gateway reports 'unknown' or omits the hint while billing has not been read yet.
        const resolvePlan = resolveAccountPlan || accountChanged.current;
        accountChanged.current = false;
        refreshRequested.current = false;
        // Cloud models/status already carries billing. Only the local gateway has settings/account.
        const needsPlan = resolvePlan && !getCachedCloudDisklessMode() && value.status.providers.some(provider =>
          provider.id === 'account' && provider.available
          && provider.mediaEntitlement !== 'included' && provider.mediaEntitlement !== 'not-included');
        // If billing is unreachable, the original catalog still offers the available providers.
        const resolved = needsPlan ? await resolveAccountCatalog().catch(() => value) : value;
        if (sequence.current !== request) return;
        setCatalog(resolved);
        setFailed(false);
        // If the backend returned cached rows while refreshing Cloud models in the background,
        // re-read with bounded backoff so open pickers pick up added or removed models without reloading.
        const nextDelay = REFRESH_FOLLOW_UP_DELAYS_MS[followUpAttempt];
        if (nextDelay !== undefined && resolved.catalogRefreshing && typeof window !== 'undefined') {
          setSettled(false);
          clearRefreshTimer();
          refreshTimer = window.setTimeout(() => {
            refreshTimer = undefined;
            if (sequence.current !== request) return;
            invalidateGatewayCache();
            fetchCatalog(request, followUpAttempt + 1);
          }, nextDelay);
        } else {
          setSettled(true);
        }
      })
        .catch(() => {
          if (sequence.current !== request) return;
          if (!cached && followUpAttempt === 0) {
            setFailed(true);
            setSettled(true);
            return;
          }
          const nextDelay = REFRESH_FOLLOW_UP_DELAYS_MS[followUpAttempt];
          if (nextDelay !== undefined && typeof window !== 'undefined') {
            setSettled(false);
            clearRefreshTimer();
            refreshTimer = window.setTimeout(() => {
              refreshTimer = undefined;
              if (sequence.current !== request) return;
              invalidateGatewayCache();
              fetchCatalog(request, followUpAttempt + 1);
            }, nextDelay);
          } else {
            setSettled(true);
          }
        });
    };
    fetchCatalog(++sequence.current, 0);
    const onResume = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!getFreshCachedGateway()) {
        clearRefreshTimer();
        setSettled(false);
        refreshRequested.current = true;
        fetchCatalog(++sequence.current, 0);
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onResume);
      document.addEventListener('visibilitychange', onResume);
    }
    return () => {
      sequence.current++;
      clearRefreshTimer();
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onResume);
        document.removeEventListener('visibilitychange', onResume);
      }
    };
  }, [active, attempt, resolveAccountPlan]);
  return { catalog, failed, settled, retry };
}
