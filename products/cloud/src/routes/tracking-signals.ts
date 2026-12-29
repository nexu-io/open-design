import type { Context, Env, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { isEditorDraftLostContext } from '../../shared/editor-stability.ts';
import type { Logger } from '../infra/logger.ts';
import { resolveTrustedClientIp } from '../infra/request-rate-limit.ts';
import {
  initBrowserMemorySignals,
  isAllowedBrowserMemorySignalTuple,
  isBrowserMemoryProductDomain,
  isBrowserMemorySignal,
  isBrowserMemorySurface,
  recordBrowserMemorySignal,
} from '../observability/browser-memory-metrics.ts';
import {
  initBrowserStabilitySignals,
  isBrowserStabilitySignal,
  recordBrowserStabilitySignal,
} from '../observability/metrics.ts';

const SYNTHETIC_HEADERS = [
  'x-od-synthetic',
  'x-synthetic',
  'x-is-synthetic',
  'x-vision-synthetic',
] as const;

export interface TrackingSignalRoutesDeps {
  readonly appProduct: string;
  readonly appPublicOrigin?: string;
  readonly trustProxyHops: number;
  readonly stabilitySurface: string;
  readonly isTrackingEnabled: () => boolean;
  readonly allowsBrowserOrigin: (origin: string) => boolean;
  readonly checkTrackingRateLimit: (ip: string) => Promise<boolean>;
  readonly stabilityLogger?: Logger;
}

type SignalPreflightOutcome =
  | { readonly kind: 'response'; readonly response: Response }
  | { readonly kind: 'ready'; readonly record: Record<string, unknown>; readonly synthetic: boolean };

function hasSyntheticSignalHeader(c: Context, headers: readonly string[]): boolean {
  return headers.some((headerName) => {
    const val = (c.req.header(headerName) ?? '').trim().toLowerCase();
    return val === '1' || val === 'true';
  });
}

async function preflightBrowserSignal(
  c: Context,
  deps: TrackingSignalRoutesDeps,
  invalidMessage: string,
  syntheticHeaders: readonly string[],
): Promise<SignalPreflightOutcome> {
  if (!/^application\/json(?:\s*;|$)/i.test(c.req.header('content-type') ?? '')) {
    return { kind: 'response', response: c.json({ error: 'Content-Type must be application/json' }, 415) };
  }
  const origin = c.req.header('origin');
  const requestOrigin = new URL(c.req.url).origin;
  const expectedOrigin = deps.appPublicOrigin ? new URL(deps.appPublicOrigin).origin : requestOrigin;
  if (c.req.header('sec-fetch-site') !== 'same-origin' || (origin && origin !== expectedOrigin)) {
    return { kind: 'response', response: c.json({ error: 'Same-origin browser fetch required' }, 403) };
  }
  if (
    !deps.isTrackingEnabled() ||
    c.req.header('dnt') === '1' ||
    c.req.header('sec-gpc') === '1' ||
    !deps.allowsBrowserOrigin(origin ?? c.req.header('host') ?? requestOrigin)
  ) {
    return { kind: 'response', response: c.body(null, 204) };
  }
  const ip = resolveTrustedClientIp(c.req.raw.headers, {
    trustProxyHops: deps.trustProxyHops,
    fallback: 'local',
  });
  if (!(await deps.checkTrackingRateLimit(ip))) {
    return { kind: 'response', response: c.json({ error: 'Too many tracking requests' }, 429) };
  }
  // fail-open: malformed JSON returns null for explicit 400 validation below
  const raw = await c.req.json().catch(() => null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { kind: 'response', response: c.json({ error: invalidMessage }, 400) };
  }
  return {
    kind: 'ready',
    record: raw as Record<string, unknown>,
    synthetic: hasSyntheticSignalHeader(c, syntheticHeaders),
  };
}

export function initTrackingSignalMetrics(
  appProduct: string,
  stabilitySurface: string,
): void {
  initBrowserStabilitySignals(appProduct, stabilitySurface);
  initBrowserMemorySignals();
}

export function registerTrackingSignalRoutesForPrefix<E extends Env>(
  app: Hono<E>,
  prefix: string,
  deps: TrackingSignalRoutesDeps,
): void {
  const signalBodyLimit = bodyLimit({
    maxSize: 256,
    onError: (c) => c.json({ error: 'Payload too large' }, 413),
  });

  app.post(`${prefix}/tracking/stability-signal`, signalBodyLimit, async (c) => {
    const outcome = await preflightBrowserSignal(c, deps, 'Invalid stability signal', ['x-od-synthetic']);
    if (outcome.kind === 'response') return outcome.response;
    const keys = Object.keys(outcome.record);
    const signal = outcome.record.signal;
    // Older clients and auth beacons send only the signal. Only draft loss can add context.
    const context = outcome.record.context;
    const legacy = keys.length === 1 && keys[0] === 'signal';
    const enriched =
      keys.length === 2 &&
      Object.hasOwn(outcome.record, 'signal') &&
      Object.hasOwn(outcome.record, 'context') &&
      signal === 'editor_draft_lost' &&
      isEditorDraftLostContext(context);
    if (!isBrowserStabilitySignal(signal) || (!legacy && !enriched)) {
      return c.json({ error: 'Invalid stability signal' }, 400);
    }
    if (!outcome.synthetic) {
      recordBrowserStabilitySignal({
        signal,
        product: deps.appProduct,
        surface: deps.stabilitySurface,
      });
      if (enriched) deps.stabilityLogger?.info('editor_draft_lost', context);
    }
    return c.body(null, 204);
  });

  app.post(`${prefix}/tracking/memory-signal`, signalBodyLimit, async (c) => {
    const outcome = await preflightBrowserSignal(c, deps, 'Invalid memory signal', SYNTHETIC_HEADERS);
    if (outcome.kind === 'response') return outcome.response;
    const keys = Object.keys(outcome.record);
    if (
      keys.length !== 3 ||
      !Object.hasOwn(outcome.record, 'signal') ||
      !Object.hasOwn(outcome.record, 'product_domain') ||
      !Object.hasOwn(outcome.record, 'surface')
    ) {
      return c.json({ error: 'Invalid memory signal' }, 400);
    }
    const { signal, product_domain: productDomain, surface } = outcome.record;
    if (
      !isBrowserMemorySignal(signal) ||
      !isBrowserMemoryProductDomain(productDomain) ||
      !isBrowserMemorySurface(surface) ||
      !isAllowedBrowserMemorySignalTuple(signal, productDomain, surface)
    ) {
      return c.json({ error: 'Invalid memory signal' }, 400);
    }
    if (!outcome.synthetic) {
      recordBrowserMemorySignal({ signal, product_domain: productDomain, surface });
    }
    return c.body(null, 204);
  });
}
