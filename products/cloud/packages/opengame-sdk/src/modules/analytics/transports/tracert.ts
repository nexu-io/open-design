/**
 * Lightweight Tracert Collector v1 transport (~2 KB).
 *
 * Protocol guarantees:
 * - Zero hardcoded external URLs (endpoint MUST be injected by host/config).
 * - `Content-Type: text/plain;charset=UTF-8` + `credentials: 'omit'` (CORS simple request, no cookies).
 * - Enforces <= 100 events and <= 48 KiB UTF-8 payload per batch, <= 16 KiB per single envelope.
 * - Permanent circuit breaker on 401/403/404/405 (no retries).
 * - Automatic halving split on 413.
 * - Bounded exponential backoff on 408/429/5xx, then drop.
 * - Respects `navigator.doNotTrack === '1'` and runtime `isExternalCallsSupported()`.
 * - Uses `navigator.sendBeacon` on urgent flush (pagehide/hide), falling back to `fetch(..., { keepalive: true })`.
 */
import {
  isDoNotTrackEnabled,
  sanitizeScopeId,
  TRACERT_MAX_BATCH_BYTES,
  TRACERT_MAX_BATCH_EVENTS,
  TRACERT_MAX_ENVELOPE_BYTES,
  utf8ByteLength,
} from '../sanitize.ts';
import type {
  AnalyticsBatchMeta,
  AnalyticsEventRecord,
  AnalyticsSendResult,
  AnalyticsTransport,
  TracertCollectorBatchPayload,
  TracertCollectorEnvelope,
} from '../types.ts';

export interface TracertTransportOptions {
  endpoint: string;
  spmA: number;
  /** Optional top-level `CollectRequest.scope_id` (sibling of `spmA`, e.g. `gameId` for UGC site `spmA: 5`). */
  scopeId?: string;
  globalScope?: Record<string, unknown>;
  respectDoNotTrack?: boolean;
  isExternalCallsSupported?: () => boolean;
  fetchFn?: (input: string, init?: RequestInit) => Promise<{ ok: boolean; status: number }>;
  sendBeaconFn?: (url: string, data?: BodyInit | null) => boolean;
  maxRetries?: number;
  baseRetryDelayMs?: number;
}

const CIRCUIT_BREAKER_STATUSES = new Set([401, 403, 404, 405]);
const RETRYABLE_STATUSES = new Set([408, 429]);

function isValidEndpoint(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//');
  return /^https:\/\//i.test(trimmed) || /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(trimmed);
}

export function buildTracertEnvelope(
  item: AnalyticsEventRecord,
  meta: AnalyticsBatchMeta,
): TracertCollectorEnvelope {
  return {
    schema_version: 1,
    type: 'capture',
    id: item.id,
    occurred_at: item.occurredAt,
    identity: {
      anonymous_id: meta.anonymousId,
      user_id: null,
      session_id: meta.sessionId,
    },
    context: {
      environment: meta.environment,
      sdk: {
        name: meta.sdkName,
        version: meta.sdkVersion,
        behavior_version: meta.behaviorVersion,
      },
    },
    event: item.event,
    event_version: 1,
    properties: { ...item.properties },
  };
}

export function partitionTracertEnvelopes(
  envelopes: readonly TracertCollectorEnvelope[],
  spmA: number,
  scopeId?: string,
): TracertCollectorEnvelope[][] {
  const cleanScopeId = sanitizeScopeId(scopeId);
  const wrapperOverhead = utf8ByteLength(
    JSON.stringify({
      schema_version: 1,
      spmA,
      ...(cleanScopeId ? { scope_id: cleanScopeId } : {}),
      batch: [],
    }),
  );
  const chunks: TracertCollectorEnvelope[][] = [];
  let current: TracertCollectorEnvelope[] = [];
  let currentBytes = wrapperOverhead;

  for (const env of envelopes) {
    const serialized = JSON.stringify(env);
    const itemBytes = utf8ByteLength(serialized);
    if (itemBytes > TRACERT_MAX_ENVELOPE_BYTES) {
      continue;
    }
    const separatorBytes = current.length > 0 ? 1 : 0;
    const projectedBytes = currentBytes + separatorBytes + itemBytes;
    if (
      current.length > 0
      && (current.length >= TRACERT_MAX_BATCH_EVENTS || projectedBytes > TRACERT_MAX_BATCH_BYTES)
    ) {
      chunks.push(current);
      current = [];
      currentBytes = wrapperOverhead;
    }
    if (currentBytes + itemBytes <= TRACERT_MAX_BATCH_BYTES) {
      current.push(env);
      currentBytes += (current.length > 1 ? 1 : 0) + itemBytes;
    }
  }

  if (current.length > 0) chunks.push(current);
  return chunks;
}

function waitMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function createTracertCollectorTransport(options: TracertTransportOptions): AnalyticsTransport {
  const endpoint = options.endpoint.trim();
  const spmA = Math.floor(options.spmA);
  const scopeId = sanitizeScopeId(options.scopeId);
  const scope = options.globalScope ?? (typeof globalThis !== 'undefined' ? (globalThis as Record<string, unknown>) : {});
  const maxRetries = Math.max(0, Math.min(3, options.maxRetries ?? 2));
  const baseRetryDelayMs = Math.max(0, options.baseRetryDelayMs ?? 250);
  let circuitTripped = !isValidEndpoint(endpoint) || !Number.isFinite(spmA) || spmA <= 0;

  function canSendExternal(): boolean {
    if (circuitTripped) return false;
    if (options.respectDoNotTrack !== false && isDoNotTrackEnabled(scope)) return false;
    if (typeof options.isExternalCallsSupported === 'function') {
      try {
        if (!options.isExternalCallsSupported()) return false;
      } catch {
        return false;
      }
    }
    return true;
  }

  function resolveFetch(): ((input: string, init?: RequestInit) => Promise<{ ok: boolean; status: number }>) | null {
    if (typeof options.fetchFn === 'function') return options.fetchFn;
    if (typeof scope.fetch === 'function') {
      return (scope.fetch as typeof fetch).bind(scope);
    }
    if (typeof fetch === 'function') return fetch;
    return null;
  }

  function trySendBeacon(body: string): boolean {
    try {
      const beaconFn = options.sendBeaconFn
        ?? (scope.navigator && typeof (scope.navigator as Navigator).sendBeacon === 'function'
          ? (scope.navigator as Navigator).sendBeacon.bind(scope.navigator)
          : null);
      if (!beaconFn) return false;
      const BlobCtor = (scope.Blob ?? (typeof Blob !== 'undefined' ? Blob : undefined)) as typeof Blob | undefined;
      const payload: BodyInit = BlobCtor
        ? new BlobCtor([body], { type: 'text/plain;charset=UTF-8' })
        : body;
      return Boolean(beaconFn(endpoint, payload));
    } catch {
      return false;
    }
  }

  async function postChunk(
    chunk: readonly TracertCollectorEnvelope[],
    urgent: boolean,
    allowSplitOn413: boolean,
  ): Promise<AnalyticsSendResult> {
    if (!canSendExternal()) {
      return { ok: false, dropped: true, circuitTripped, code: circuitTripped ? 'CIRCUIT_OPEN' : 'SUPPRESSED' };
    }
    const payload: TracertCollectorBatchPayload = {
      schema_version: 1,
      spmA,
      ...(scopeId ? { scope_id: scopeId } : {}),
      batch: chunk,
    };
    const body = JSON.stringify(payload);

    if (urgent && trySendBeacon(body)) {
      return { ok: true, status: 204 };
    }

    const fetchFn = resolveFetch();
    if (!fetchFn) {
      return { ok: false, dropped: true, code: 'FETCH_UNAVAILABLE' };
    }

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (!canSendExternal()) {
        return { ok: false, dropped: true, circuitTripped, code: 'CIRCUIT_OPEN' };
      }
      try {
        const res = await fetchFn(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body,
          credentials: 'omit',
          ...(urgent ? { keepalive: true } : {}),
        });

        if (res.ok || (res.status >= 200 && res.status < 300)) {
          return { ok: true, status: res.status };
        }

        if (CIRCUIT_BREAKER_STATUSES.has(res.status)) {
          circuitTripped = true;
          return { ok: false, status: res.status, dropped: true, circuitTripped: true, code: `HTTP_${res.status}` };
        }

        if (res.status === 413 && allowSplitOn413 && chunk.length > 1) {
          const mid = Math.floor(chunk.length / 2);
          const left = await postChunk(chunk.slice(0, mid), urgent, true);
          const right = await postChunk(chunk.slice(mid), urgent, true);
          return { ok: left.ok && right.ok, status: left.ok ? right.status : left.status };
        }

        const retryable = RETRYABLE_STATUSES.has(res.status) || res.status >= 500;
        if (!retryable || attempt >= maxRetries) {
          return { ok: false, status: res.status, dropped: true, code: `HTTP_${res.status}` };
        }
      } catch {
        if (attempt >= maxRetries) {
          return { ok: false, dropped: true, code: 'NETWORK_ERROR' };
        }
      }
      await waitMs(baseRetryDelayMs * Math.pow(2, attempt));
    }

    return { ok: false, dropped: true, code: 'RETRY_EXHAUSTED' };
  }

  return {
    provider: 'tracert',
    async send(events, meta, sendOpts) {
      if (events.length === 0) return { ok: true };
      if (!canSendExternal()) {
        return { ok: false, dropped: true, circuitTripped, code: circuitTripped ? 'CIRCUIT_OPEN' : 'SUPPRESSED' };
      }
      const envelopes = events.map((ev) => buildTracertEnvelope(ev, meta));
      const chunks = partitionTracertEnvelopes(envelopes, spmA, scopeId);
      let lastResult: AnalyticsSendResult = { ok: true };
      for (const chunk of chunks) {
        lastResult = await postChunk(chunk, Boolean(sendOpts?.urgent), true);
        if (lastResult.circuitTripped) break;
      }
      return lastResult;
    },
  };
}
