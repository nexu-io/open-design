import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { API_ENDPOINTS } from '../../../../packages/opentv-shared/api-environment.ts';

const W3C_TRACEPARENT_RE =
  /^00-(?!0{32})([a-f0-9]{32})-(?!0{16})([a-f0-9]{16})-([a-f0-9]{2})$/i;

interface ActiveTraceState {
  readonly traceId: string;
  readonly sampled: boolean;
  readonly allowed: () => boolean;
}

const activeTrace = new AsyncLocalStorage<ActiveTraceState>();

export interface ExternalTraceContext {
  readonly traceId?: string | null;
  readonly sampled?: boolean;
}

let externalTraceProvider: (() => ExternalTraceContext | null | undefined) | null = null;

/**
 * Registers an optional runtime trace provider (e.g. cloud NodeLens) so outbound AMR
 * requests reuse the active trace ID instead of minting a disconnected trace.
 */
export function setActiveTraceContextProvider(
  provider: (() => ExternalTraceContext | null | undefined) | null,
): void {
  externalTraceProvider = provider;
}

/**
 * Preserves the inbound W3C trace ID and sampling decision across async boundaries.
 * Sampling still honors the caller's consent/DNT predicate `allowed()`.
 */
export function withTraceSampling<T>(parent: string | null, allowed: () => boolean, run: () => T) {
  const match = parent ? W3C_TRACEPARENT_RE.exec(parent.trim()) : null;
  if (!match) return run();
  const traceId = match[1].toLowerCase();
  const sampled = (Number.parseInt(match[3], 16) & 1) === 1;
  return activeTrace.run({ traceId, sampled, allowed }, run);
}

function resolveTraceIdAndFlags(): { traceId: string; flags: string } {
  const stored = activeTrace.getStore();
  if (stored) {
    // When tracking is refused (e.g. DNT / opted-out), mint an independent unsampled trace ID
    // so inbound correlation identifiers are never forwarded upstream.
    if (!stored.allowed()) {
      return { traceId: randomBytes(16).toString('hex'), flags: '00' };
    }
    return {
      traceId: stored.traceId,
      flags: stored.sampled ? '01' : '00',
    };
  }
  const external = externalTraceProvider?.();
  if (external?.traceId && /^(?!0{32})[a-f0-9]{32}$/i.test(external.traceId)) {
    return {
      traceId: external.traceId.toLowerCase(),
      flags: external.sampled === false ? '00' : '01',
    };
  }
  return {
    traceId: randomBytes(16).toString('hex'),
    flags: '00',
  };
}

export function amrHeaders(target: string | URL): Record<string, string> {
  const url = new URL(target);
  if (url.protocol !== 'https:' || url.username || url.password ||
      (url.origin !== API_ENDPOINTS.prod.api && url.origin !== API_ENDPOINTS.prod.link)) return {};
  const { traceId, flags } = resolveTraceIdAndFlags();
  const spanId = randomBytes(8).toString('hex');
  return {
    'X-AMR-Client-Source': 'opentv',
    traceparent: `00-${traceId}-${spanId}-${flags}`,
  };
}
