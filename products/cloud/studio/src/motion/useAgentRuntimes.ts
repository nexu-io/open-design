import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AgentRuntimeDirectory,
  AgentRuntimeInfo,
  AgentServiceProbeResult,
  BridgeSetupBundle,
  CustomAgentServiceInput,
} from '../../../shared/agent-runtimes';
import type { LocalAgent } from '../../../shared/local-agents';
import { isInitialAccountHydrationEvent, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { getPrivateSwrIdentity } from './swrCache';
import { gatewayRequest } from './gatewayClient';

const TRANSIENT_RETRY_DELAY_MS = 1_500;
const RUNTIMES_FRESH_MS = 5_000;

let pendingRuntimesView = false;
let inflightRuntimes: { promise: Promise<AgentRuntimeDirectory | null>; cloudGuest: boolean } | null = null;
let cachedRuntimes: { data: AgentRuntimeDirectory; at: number; cloudGuest: boolean } | null = null;
let runtimesEpoch = 0;
let mountedRuntimeSubscribers = 0;
let moduleInvalidationWired = false;
const invalidatedRuntimeEvents = new WeakSet<Event>();

function invalidateAgentRuntimesCache(): void {
  runtimesEpoch++;
  inflightRuntimes = null;
  cachedRuntimes = null;
}

function invalidateAgentRuntimesForEvent(event: Event): void {
  if (invalidatedRuntimeEvents.has(event)) return;
  invalidatedRuntimeEvents.add(event);
  invalidateAgentRuntimesCache();
}

function ensureModuleRuntimesInvalidation(): void {
  if (moduleInvalidationWired || typeof window === 'undefined') return;
  moduleInvalidationWired = true;
  const invalidateOnEvent = (event: Event) => {
    invalidateAgentRuntimesForEvent(event);
  };
  const invalidateOnAccountEvent = (event: Event) => {
    if (isInitialAccountHydrationEvent(event)) return;
    invalidateAgentRuntimesForEvent(event);
  };
  window.addEventListener('motion:runtimes-changed', invalidateOnEvent);
  window.addEventListener('motion:agents-changed', invalidateOnEvent);
  window.addEventListener('motion:account-changed', invalidateOnAccountEvent);
}

export function resetAgentRuntimesCacheForTest(): void {
  invalidateAgentRuntimesCache();
}

export function peekCachedAgentRuntimes(cloudGuest: boolean): AgentRuntimeDirectory | null {
  if (cachedRuntimes && cachedRuntimes.cloudGuest === cloudGuest) {
    return cachedRuntimes.data;
  }
  return null;
}

function loadAgentRuntimes(cloudGuest: boolean): Promise<AgentRuntimeDirectory | null> {
  ensureModuleRuntimesInvalidation();
  if (cachedRuntimes && cachedRuntimes.cloudGuest === cloudGuest && Date.now() - cachedRuntimes.at < RUNTIMES_FRESH_MS) {
    return Promise.resolve(cachedRuntimes.data);
  }
  if (inflightRuntimes && inflightRuntimes.cloudGuest === cloudGuest) {
    return inflightRuntimes.promise;
  }
  const epoch = runtimesEpoch;
  let entry: { promise: Promise<AgentRuntimeDirectory | null>; cloudGuest: boolean } | null = null;
  const promise = gatewayRequest<AgentRuntimeDirectory>('agent-runtimes')
    .then(value => {
      if (!value || !Array.isArray(value.runtimes)) return null;
      if (epoch === runtimesEpoch) {
        cachedRuntimes = { data: value, at: Date.now(), cloudGuest };
      }
      return value;
    })
    .finally(() => {
      if (inflightRuntimes === entry) inflightRuntimes = null;
    });
  entry = { promise, cloudGuest };
  inflightRuntimes = entry;
  return promise;
}

export const notifyRuntimesChanged = () => {
  invalidateAgentRuntimesCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('motion:runtimes-changed'));
  }
};

// A page can mount several pickers. One listener pair keeps their refresh window in sync.
let cloudSubscribers = 0;
let lastCloudReturn = -Infinity;
function refreshOnCloudReturn() {
  if (document.visibilityState !== 'visible') return;
  const now = performance.now();
  if (now - lastCloudReturn < RUNTIMES_FRESH_MS) return;
  lastCloudReturn = now;
  notifyRuntimesChanged();
}

export function useCloudPickerReturns(open: boolean) {
  useEffect(() => {
    if (open) return observeCloudPickerReturns();
  }, [open]);
}

function observeCloudPickerReturns() {
  if (++cloudSubscribers === 1) {
    window.addEventListener('focus', refreshOnCloudReturn);
    document.addEventListener('visibilitychange', refreshOnCloudReturn);
  }
  return () => {
    if (--cloudSubscribers !== 0) return;
    window.removeEventListener('focus', refreshOnCloudReturn);
    document.removeEventListener('visibilitychange', refreshOnCloudReturn);
    lastCloudReturn = -Infinity;
  };
}

export const consumePendingRuntimesView = () => {
  const value = pendingRuntimesView;
  pendingRuntimesView = false;
  return value;
};

export const openAgentRuntimesSettings = () => {
  pendingRuntimesView = true;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('motion:agents-runtimes-open'));
    window.dispatchEvent(new Event('motion:agents-open'));
  }
};

export function useAgentRuntimes() {
  const cloudGuest = useIsKnownCloudGuest();
  const initialCached = peekCachedAgentRuntimes(cloudGuest);
  const [data, setData] = useState<AgentRuntimeDirectory | null>(() => initialCached);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(() => !initialCached);
  const [revision, setRevision] = useState(0);
  const hasDataRef = useRef(Boolean(initialCached));
  const dataRef = useRef<AgentRuntimeDirectory | null>(initialCached);
  const pendingPromiseRef = useRef<Promise<AgentRuntimeDirectory | null> | null>(null);
  const cloudGuestRef = useRef(cloudGuest);
  cloudGuestRef.current = cloudGuest;
  const refresh = useCallback((options?: { force?: boolean }) => {
    const force = options?.force !== false;
    if (force) {
      invalidateAgentRuntimesCache();
      setRevision(value => value + 1);
      return;
    }
    const guest = cloudGuestRef.current;
    if (inflightRuntimes && inflightRuntimes.cloudGuest === guest) {
      if (pendingPromiseRef.current === inflightRuntimes.promise) return;
      setRevision(value => value + 1);
      return;
    }
    if (
      cachedRuntimes
      && cachedRuntimes.cloudGuest === guest
      && Date.now() - cachedRuntimes.at < RUNTIMES_FRESH_MS
    ) {
      if (dataRef.current !== cachedRuntimes.data) {
        hasDataRef.current = true;
        dataRef.current = cachedRuntimes.data;
        setData(cachedRuntimes.data);
        setError(false);
        setLoading(false);
      }
      return;
    }
    setRevision(value => value + 1);
  }, []);

  useEffect(() => {
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    setError(false);
    const freshCached =
      cachedRuntimes
      && cachedRuntimes.cloudGuest === cloudGuest
      && Date.now() - cachedRuntimes.at < RUNTIMES_FRESH_MS
        ? cachedRuntimes.data
        : null;
    if (freshCached) {
      if (dataRef.current !== freshCached) {
        hasDataRef.current = true;
        dataRef.current = freshCached;
        setData(freshCached);
      }
      setLoading(false);
      return;
    }
    setLoading(!hasDataRef.current);

    const runFetch = (allowRetry: boolean) => {
      const request = loadAgentRuntimes(cloudGuest);
      pendingPromiseRef.current = request;
      void request
        .then(value => {
          if (!active || pendingPromiseRef.current !== request) return;
          if (value) {
            hasDataRef.current = true;
            dataRef.current = value;
            setData(value);
          }
          setError(false);
          setLoading(false);
        })
        .catch(() => {
          if (!active || pendingPromiseRef.current !== request) return;
          if (allowRetry) {
            invalidateAgentRuntimesCache();
            retryTimer = setTimeout(() => {
              if (active) runFetch(false);
            }, TRANSIENT_RETRY_DELAY_MS);
            return;
          }
          if (!hasDataRef.current) setError(true);
          setLoading(false);
        })
        .finally(() => {
          if (pendingPromiseRef.current === request) pendingPromiseRef.current = null;
        });
    };

    runFetch(true);
    return () => {
      active = false;
      pendingPromiseRef.current = null;
      if (retryTimer !== undefined) clearTimeout(retryTimer);
    };
  }, [cloudGuest, revision]);

  useEffect(() => {
    ensureModuleRuntimesInvalidation();
    mountedRuntimeSubscribers += 1;
    return () => {
      mountedRuntimeSubscribers = Math.max(0, mountedRuntimeSubscribers - 1);
      if (mountedRuntimeSubscribers === 0) {
        invalidateAgentRuntimesCache();
      }
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleEventRefresh = (event: Event) => {
      invalidateAgentRuntimesForEvent(event);
      setRevision(value => value + 1);
    };
    let scope = getPrivateSwrIdentity();
    const handleAccountChanged = (event: Event) => {
      const previousScope = scope;
      scope = getPrivateSwrIdentity();
      // Cold initial hydration of an already-authenticated session uses the same cookies;
      // skip re-fetching when this tab already loaded or requested runtimes.
      const guest = cloudGuestRef.current;
      if (
        isInitialAccountHydrationEvent(event)
        && (
          hasDataRef.current
          || inflightRuntimes?.cloudGuest === guest
          || (cachedRuntimes !== null && cachedRuntimes.cloudGuest === guest)
        )
      ) {
        return;
      }
      if (scope !== previousScope || scope === null) {
        // Discard the previous plan verdict before a failed refresh can retain it.
        pendingPromiseRef.current = null;
        if (dataRef.current?.runtimes.some(runtime => runtime.emptyModelGrant)) {
          dataRef.current = null;
          hasDataRef.current = false;
          setData(null);
        }
      }
      handleEventRefresh(event);
    };
    window.addEventListener('motion:runtimes-changed', handleEventRefresh);
    window.addEventListener('motion:agents-changed', handleEventRefresh);
    window.addEventListener('motion:account-changed', handleAccountChanged);
    return () => {
      window.removeEventListener('motion:runtimes-changed', handleEventRefresh);
      window.removeEventListener('motion:agents-changed', handleEventRefresh);
      window.removeEventListener('motion:account-changed', handleAccountChanged);
    };
  }, []);

  return { data, error, loading, refresh };
}

export async function createBridgeToken(label?: string): Promise<BridgeSetupBundle> {
  const bundle = await gatewayRequest<BridgeSetupBundle>('agent-runtimes/bridge/tokens', 'POST', { label });
  notifyRuntimesChanged();
  return bundle;
}

export async function revokeBridgeToken(tokenId: string): Promise<{ ok: boolean }> {
  const result = await gatewayRequest<{ ok: boolean }>(
    `agent-runtimes/bridge/tokens/${encodeURIComponent(tokenId)}`,
    'DELETE',
  );
  notifyRuntimesChanged();
  return result;
}

export async function inspectBridgeAgent(runtimeId: string, agentId: string): Promise<LocalAgent> {
  const bridgeId = runtimeId.startsWith('bridge:') ? runtimeId.slice('bridge:'.length) : runtimeId;
  const agent = await gatewayRequest<LocalAgent>(
    `agent-runtimes/bridge/${encodeURIComponent(bridgeId)}/inspect/${encodeURIComponent(agentId)}`,
    'POST',
    {},
  );
  notifyRuntimesChanged();
  return agent;
}

export async function createAgentService(input: CustomAgentServiceInput): Promise<AgentRuntimeInfo> {
  const runtime = await gatewayRequest<AgentRuntimeInfo>('agent-runtimes/services', 'POST', input);
  notifyRuntimesChanged();
  return runtime;
}

export async function updateAgentService(
  runtimeId: string,
  patch: Partial<CustomAgentServiceInput>,
): Promise<AgentRuntimeInfo> {
  const serviceId = runtimeId.startsWith('service:') ? runtimeId.slice('service:'.length) : runtimeId;
  const runtime = await gatewayRequest<AgentRuntimeInfo>(
    `agent-runtimes/services/${encodeURIComponent(serviceId)}`,
    'PATCH',
    patch,
  );
  notifyRuntimesChanged();
  return runtime;
}

export async function deleteAgentService(runtimeId: string): Promise<{ deleted: true }> {
  const serviceId = runtimeId.startsWith('service:') ? runtimeId.slice('service:'.length) : runtimeId;
  const result = await gatewayRequest<{ deleted: true }>(
    `agent-runtimes/services/${encodeURIComponent(serviceId)}`,
    'DELETE',
  );
  notifyRuntimesChanged();
  return result;
}

export async function testAgentService(
  idOrInput: string | Partial<CustomAgentServiceInput>,
): Promise<AgentServiceProbeResult & { runtime?: AgentRuntimeInfo }> {
  if (typeof idOrInput === 'string') {
    const serviceId = idOrInput.startsWith('service:') ? idOrInput.slice('service:'.length) : idOrInput;
    const res = await gatewayRequest<AgentServiceProbeResult & { runtime?: AgentRuntimeInfo }>(
      `agent-runtimes/services/${encodeURIComponent(serviceId)}/test`,
      'POST',
      {},
    );
    notifyRuntimesChanged();
    return res;
  }
  return gatewayRequest<AgentServiceProbeResult>('agent-runtimes/services/test', 'POST', idOrInput);
}

export async function setDefaultRuntime(runtimeId: string | null): Promise<{ defaultRuntimeId: string | null }> {
  const result = await gatewayRequest<{ defaultRuntimeId: string | null }>(
    'agent-runtimes/default',
    'PUT',
    { runtimeId },
  );
  notifyRuntimesChanged();
  return result;
}
