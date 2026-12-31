import {
  createNodeLens,
  type NodeLensClient,
  type NodeOtlpTracesConfig,
  type StructuredLogEntry,
} from '@powerformer/lens/node';
import type { AppConfig } from './config.ts';
import type { Logger } from './logger.ts';

export type CloudLensServiceRole = 'api' | 'worker-media' | 'worker-render';

export interface CreateCloudNodeLensOptions {
  readonly role: CloudLensServiceRole;
  readonly config: Pick<
    AppConfig,
    | 'NODE_ENV'
    | 'SENTRY_ENVIRONMENT'
    | 'SENTRY_RELEASE'
    | 'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT'
    | 'OTEL_TRACES_SAMPLE_RATE'
  > & {
    readonly APP_PRODUCT?: string;
  };
  readonly version: string;
  readonly logger?: Pick<Logger, 'warn'>;
  /** Lazy logger accessor for call sites that instantiate `lens` before `logger` so OTLP export errors still surface. */
  readonly getLogger?: () => Pick<Logger, 'warn'> | undefined;
  /** Optional minimum interval between OTLP export failure warnings (defaults to 60s). */
  readonly otlpErrorLogIntervalMs?: number;
  /** Optional OTLP overrides for tests (e.g. custom `fetchImpl` or `flushIntervalMs: 0`). */
  readonly otlpOverrides?: Partial<NodeOtlpTracesConfig>;
}

const NOOP_LOG_SINK = (_entry: StructuredLogEntry): void => {};
const DEFAULT_OTLP_ERROR_LOG_INTERVAL_MS = 60_000;
const W3C_TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;
const SENTRY_TRACE_RE = /^([0-9a-f]{32})-([0-9a-f]{16})(?:-([01]))?$/i;

/**
 * Detects an unsampled W3C `traceparent` (`-00`) that originated from a browser Sentry SDK
 * with performance tracing disabled (`tracesSampleRate: 0`):
 * - Outside an active span (TWP/deferred mode): `sentry-trace` carries `<traceId>-<spanId>` with no `-0`/`-1`.
 * - Inside a non-recording span: `sentry-trace` ends with `-0` and `baggage` declares `sentry-sample_rate=0`.
 *
 * Deliberate backend S2S `-00` decisions (no `sentry-trace`) and browser traces sampled out at
 * non-zero `sentry-sample_rate` return `false` so W3C parent-based sampling is respected.
 */
export function isSentryPerformanceDisabledBrowserTrace(
  traceId: string,
  parentSpanId: string,
  sentryTrace: string | null | undefined,
  baggage: string | null | undefined,
): boolean {
  if (!sentryTrace) return false;
  const match = SENTRY_TRACE_RE.exec(sentryTrace.trim());
  if (
    !match ||
    match[1].toLowerCase() !== traceId.toLowerCase() ||
    match[2].toLowerCase() !== parentSpanId.toLowerCase()
  ) {
    return false;
  }
  const sampledFlag = match[3];
  if (sampledFlag === undefined) return true;
  if (sampledFlag === '0' && baggage) {
    for (const part of baggage.split(',')) {
      const [rawKey, rawVal] = part.split('=', 2);
      if (rawKey?.trim() === 'sentry-sample_rate' && rawVal !== undefined) {
        const rate = Number(rawVal.trim());
        if (Number.isFinite(rate) && rate === 0) return true;
      }
    }
  }
  return false;
}

/**
 * Re-samples a browser `traceparent: ...-00` header against backend `OTEL_TRACES_SAMPLE_RATE`
 * when Sentry browser performance tracing is off, keeping `<traceId>` and `<spanId>` identical
 * so frontend errors, Loki logs, and Tempo backend spans remain correlated.
 */
export function promoteSentryDisabledTraceparent(
  traceparent: string | null | undefined,
  sentryTrace: string | null | undefined,
  baggage: string | null | undefined,
  otlpSampleRate: number,
  randomFn: () => number = Math.random,
): string | undefined {
  if (!traceparent) return undefined;
  const match = W3C_TRACEPARENT_RE.exec(traceparent.trim());
  if (!match) return undefined;
  const [, traceId, spanId, flags] = match;
  if (flags.toLowerCase() !== '00') return undefined;
  if (!isSentryPerformanceDisabledBrowserTrace(traceId, spanId, sentryTrace, baggage)) return undefined;
  if (!(Number.isFinite(otlpSampleRate) && otlpSampleRate > 0)) return undefined;
  if (otlpSampleRate < 1 && randomFn() >= otlpSampleRate) return undefined;
  return `00-${traceId.toLowerCase()}-${spanId.toLowerCase()}-01`;
}

const DEFAULT_OTLP_IGNORE_PATHS: ReadonlyArray<string | RegExp> = [
  '/metrics',
  '/healthz',
  '/api/health',
  '/api/health/*',
  '/motion-api/health',
];

/**
 * Creates a cloud-side `@powerformer/lens/node` client for OpenGame API and worker runtimes.
 *
 * - Keeps `logSink` silent because OpenGame emits a single canonical structured JSON log via
 *   `createLogger({ contextProvider: lensLogContextProvider(lens) })` to avoid duplicate lines.
 * - Enables zero-dependency OTLP/HTTP JSON trace export to `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`
 *   (e.g. `refly-observability` OTel Collector -> Tempo) for `api` and `worker-media`.
 * - Keeps `worker-render` strictly network-isolated (never enables OTLP egress unless explicitly
 *   forced via `otlpOverrides` in tests).
 */
export function createCloudNodeLens(options: CreateCloudNodeLensOptions): NodeLensClient {
  const { role, config, version, logger, getLogger, otlpErrorLogIntervalMs, otlpOverrides } = options;
  const product = config.APP_PRODUCT?.trim() || 'opengame';
  const app = role === 'api' ? `${product}-api` : `${product}-${role}`;
  const environment = config.SENTRY_ENVIRONMENT || config.NODE_ENV || 'production';
  const release = config.SENTRY_RELEASE || version;
  const errorLogIntervalMs = otlpErrorLogIntervalMs ?? DEFAULT_OTLP_ERROR_LOG_INTERVAL_MS;
  let lastOtlpWarnAt = 0;
  let suppressedOtlpErrors = 0;

  const configuredEndpoint =
    otlpOverrides?.tracesEndpoint !== undefined
      ? otlpOverrides.tracesEndpoint
      : role === 'worker-render'
        ? undefined
        : config.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;

  const otlp: NodeOtlpTracesConfig | undefined = configuredEndpoint
    ? {
        tracesEndpoint: configuredEndpoint,
        sampleRate: otlpOverrides?.sampleRate ?? config.OTEL_TRACES_SAMPLE_RATE ?? 1,
        ignorePaths: otlpOverrides?.ignorePaths ?? DEFAULT_OTLP_IGNORE_PATHS,
        onError:
          otlpOverrides?.onError ??
          ((error) => {
            const activeLogger = getLogger?.() ?? logger;
            if (!activeLogger) return;
            const now = Date.now();
            if (lastOtlpWarnAt > 0 && now - lastOtlpWarnAt < errorLogIntervalMs) {
              suppressedOtlpErrors += 1;
              return;
            }
            const suppressed = suppressedOtlpErrors;
            suppressedOtlpErrors = 0;
            lastOtlpWarnAt = now;
            activeLogger.warn('OTLP trace export failed', {
              error,
              ...(suppressed > 0 ? { suppressedCount: suppressed } : {}),
            });
          }),
        ...otlpOverrides,
      }
    : undefined;

  const lens = createNodeLens({
    app,
    environment,
    release,
    scopeId: product,
    logSink: NOOP_LOG_SINK,
    ...(otlp ? { otlp } : {}),
  });

  const otlpSampleRate = otlp?.sampleRate ?? 0;
  if (!(otlp && otlpSampleRate > 0)) {
    return lens;
  }

  const baseHonoMiddleware = lens.honoMiddleware.bind(lens);
  return {
    ...lens,
    honoMiddleware() {
      const inner = baseHonoMiddleware();
      return async (c, next) => {
        const promoted = promoteSentryDisabledTraceparent(
          c.req.header('traceparent'),
          c.req.header('sentry-trace'),
          c.req.header('baggage'),
          otlpSampleRate,
        );
        if (!promoted) {
          return inner(c, next);
        }
        const origHeader = c.req.header.bind(c.req);
        const reqProxy = new Proxy(c.req, {
          get(target, prop) {
            if (prop === 'header') {
              return (name?: string) => {
                if (typeof name === 'string' && name.toLowerCase() === 'traceparent') {
                  return promoted;
                }
                return origHeader(name as never);
              };
            }
            const value = Reflect.get(target, prop, target);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        const ctxProxy = new Proxy(c, {
          get(target, prop) {
            if (prop === 'req') return reqProxy;
            const value = Reflect.get(target, prop, target);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        return inner(ctxProxy, next);
      };
    },
  };
}

/**
 * Logger `contextProvider` that injects active Lens correlation IDs (`trace_id`, `span_id`,
 * `request_id`, `session_id`) into every structured JSON log line emitted during an HTTP
 * request or BullMQ job execution.
 */
export function lensLogContextProvider(lens: NodeLensClient): () => Record<string, unknown> {
  return () => {
    const snap = lens.getContext();
    const fields: Record<string, unknown> = {};
    if (snap.traceId) fields.trace_id = snap.traceId;
    if (snap.spanId) fields.span_id = snap.spanId;
    if (snap.requestId) fields.request_id = snap.requestId;
    if (snap.sessionId) fields.session_id = snap.sessionId;
    return fields;
  };
}

/**
 * Request-context provider for `createCloudTracking` so server-emitted Tracking v2 events
 * automatically inherit active `traceId`, `sessionId`, and `anonymousId` when available.
 */
export function lensRequestContextProvider(
  lens: NodeLensClient,
): () => { traceId?: string | null; sessionId?: string | null; anonymousId?: string | null } {
  return () => {
    const snap = lens.getContext();
    return {
      traceId: snap.traceId,
      sessionId: snap.sessionId,
      anonymousId: snap.anonymousId,
    };
  };
}

/** Keep account paths, workspace queries and raw transport exceptions out of outbound spans. */
export function createIdentityFetch(lens: NodeLensClient, base: typeof fetch = fetch): typeof fetch {
  const spanNamePrefix = 'amr-identity';
  const oneTapFetch = lens.createFetch({
    spanNamePrefix,
    fetchImpl: async (input, init) => {
      try {
        return await base(input, init);
      } catch {
        throw new Error('Authentication request failed.');
      }
    },
  });
  return (input, init) => {
    if (init?.method === 'POST') return oneTapFetch(input, init);
    const origin = new URL(input instanceof Request ? input.url : input).origin;
    // Lens records its input URL. Only the underlying transport receives the actual lookup URL.
    const traced = lens.createFetch({
      spanNamePrefix,
      fetchImpl: async (_origin, propagated) => {
        try {
          return await base(input, propagated);
        } catch {
          throw new Error('Account service request failed.');
        }
      },
    });
    return traced(origin, init);
  };
}

export { createIdentityFetch as createAmrIdentityFetch };
