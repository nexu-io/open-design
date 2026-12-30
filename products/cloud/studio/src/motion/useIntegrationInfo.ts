import { useEffect, useRef, useState } from 'react';
import { isIntegrationInfo } from '../../../shared/integration-info';
import type { IntegrationInfo } from '../../../shared/integration';
import { readPublicBase, toPublic } from '../../../shared/public-base';
import { isKnownCloudGuest, resolvePendingCloudDisklessMode } from '../utils/cloudRuntime';
import { getPrivateCacheEpoch, subscribePrivateCacheInvalidation } from './swrCache';
import { isClientCacheEnabled } from '../utils/clientCacheMode';

const INTEGRATION_CACHE_TTL_MS = 30_000;

let cachedIntegration: { value: IntegrationInfo; expiresAt: number } | null = null;
let inflightIntegration: { promise: Promise<IntegrationInfo>; controller: AbortController; subscribers: number } | null = null;

export function clearIntegrationInfoCache(): void {
  inflightIntegration?.controller.abort();
  inflightIntegration = null;
  cachedIntegration = null;
}

subscribePrivateCacheInvalidation(clearIntegrationInfoCache);

function freshIntegration() {
  return isClientCacheEnabled() && cachedIntegration && cachedIntegration.expiresAt > Date.now() ? cachedIntegration.value : null;
}

export function prefetchIntegrationInfo(): void {
  if (!isClientCacheEnabled()) return;
  if (cachedIntegration && cachedIntegration.expiresAt > Date.now()) return;
  void subscribeIntegration(false).promise.catch(() => {});
}

async function fetchIntegration(signal: AbortSignal): Promise<IntegrationInfo> {
  const accountEpoch = getPrivateCacheEpoch();
  const assertCurrent = () => {
    if (accountEpoch !== getPrivateCacheEpoch()) throw new DOMException('The active workspace changed.', 'AbortError');
  };
  const cloud = await resolvePendingCloudDisklessMode();
  assertCurrent();
  const endpoints = cloud
    ? isKnownCloudGuest() ? ['/connect/integration'] : ['/motion-api/account/integration', '/motion-api/integration', '/connect/integration']
    : ['/motion-api/integration', '/connect/integration'];
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, { signal: requestSignal });
      if (!response.ok) continue;
      const value = await response.json() as IntegrationInfo;
      assertCurrent();
      if (!isIntegrationInfo(value)) continue;
      return value;
    } catch {
      assertCurrent();
      requestSignal.throwIfAborted();
    }
  }
  throw new Error('Unavailable');
}

function subscribeIntegration(forceRefresh: boolean): { promise: Promise<IntegrationInfo>; cancel: () => void } {
  const cacheEnabled = isClientCacheEnabled();
  if (!cacheEnabled) {
    const controller = new AbortController();
    return { promise: fetchIntegration(controller.signal), cancel: () => controller.abort() };
  }
  if (!forceRefresh && cachedIntegration && cachedIntegration.expiresAt > Date.now()) {
    return { promise: Promise.resolve(cachedIntegration.value), cancel: () => {} };
  }
  if (forceRefresh || !inflightIntegration) {
    const controller = new AbortController();
    const entry = {
      controller,
      subscribers: 0,
      promise: fetchIntegration(controller.signal).then(value => {
        if (inflightIntegration?.controller === controller && isClientCacheEnabled()) {
          cachedIntegration = { value, expiresAt: Date.now() + INTEGRATION_CACHE_TTL_MS };
        }
        return value;
      }).finally(() => {
        if (inflightIntegration?.controller === controller) inflightIntegration = null;
      }),
    };
    inflightIntegration = entry;
  }
  const active = inflightIntegration!;
  active.subscribers++;
  let cancelled = false;
  return {
    promise: active.promise,
    cancel: () => {
      if (cancelled) return;
      cancelled = true;
      active.subscribers = Math.max(0, active.subscribers - 1);
      if (active.subscribers === 0 && inflightIntegration === active) {
        inflightIntegration = null;
        active.controller.abort();
      }
    },
  };
}

export function useIntegrationInfo() {
  const [info, setInfo] = useState<IntegrationInfo | null>(freshIntegration);
  const [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const retryLock = useRef(false);
  function retry() {
    if (retryLock.current) return;
    retryLock.current = true;
    setRetrying(true);
    setAttempt(value => value + 1);
  }
  useEffect(() => {
    let cancelled = false;
    const forceRefresh = attempt > 0;
    const staleCached = !forceRefresh ? freshIntegration() : null;
    if (staleCached) {
      setInfo(staleCached);
    } else {
      setInfo(null);
    }
    if (!retryLock.current) setFailed(false);
    const sub = subscribeIntegration(forceRefresh);
    void sub.promise
      .then(value => { if (!cancelled) { setInfo(value); setFailed(false); } })
      .catch(() => { if (!cancelled && !staleCached) setFailed(true); })
      .finally(() => {
        if (!cancelled) {
          retryLock.current = false;
          setRetrying(false);
        }
      });
    return () => {
      cancelled = true;
      sub.cancel();
    };
  }, [attempt]);
  useEffect(() => {
    const onAccountChanged = () => {
      setInfo(null);
      setAttempt(value => value + 1);
    };
    return subscribePrivateCacheInvalidation(onAccountChanged);
  }, []);
  const base = info?.deployment?.type === 'cloud' ? readPublicBase() : null;
  const setupHelpUrl = base ? base.origin + toPublic('/mcp-setup', base) : undefined;
  return { info, setupHelpUrl, failed, retry, retrying };
}
