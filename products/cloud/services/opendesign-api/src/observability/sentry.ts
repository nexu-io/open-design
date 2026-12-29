import {
  NodeClient,
  Scope,
  defaultStackParser,
  eventFiltersIntegration,
  linkedErrorsIntegration,
  makeNodeTransport,
  type ErrorEvent,
} from '@sentry/node';
import type { CaptureErrorContext, PrimitiveTagValue } from '@powerformer/lens';
import type { NodeLensContextSnapshot } from '@powerformer/lens/node';
import {
  firstNonEmpty,
  isSensitiveKey,
  parseHttpUrl,
  sanitizeQueryString,
  sanitizeSensitiveRecord,
  sanitizeSensitiveText,
} from './sanitize.js';

export type CloudSentryTransport = NonNullable<ConstructorParameters<typeof NodeClient>[0]['transport']>;

const TRACE_ID_PATTERN = /^[0-9a-f]{32}$/i;
const SPAN_ID_PATTERN = /^[0-9a-f]{16}$/i;
const SENTRY_PUBLIC_KEY_PATTERN = /^\w+$/;
const SENTRY_PROJECT_PATH_PATTERN = /^\/(?:[^/]+\/)*\d+$/;

/**
 * Validates a Sentry DSN strictly matching `@sentry/core`'s `DSN_REGEX` while
 * rejecting deprecated secret-key DSNs (`parsed.password`) so credentials can
 * never be exposed publicly or rejected silently by Sentry at runtime.
 */
export function parseSentryDsn(raw: string | undefined): string | undefined {
  const parsed = parseHttpUrl(raw, { allowCredentials: true, forbidQueryOrHash: true });
  if (!parsed) return undefined;
  if (parsed.password) return undefined;
  if (!SENTRY_PUBLIC_KEY_PATTERN.test(parsed.username)) return undefined;
  if (!SENTRY_PROJECT_PATH_PATTERN.test(parsed.pathname)) return undefined;
  return parsed.href;
}

function scrubSentryEvent(event: ErrorEvent): ErrorEvent {
  if (typeof event.message === 'string') {
    event.message = sanitizeSensitiveText(event.message);
  }

  if (event.logentry) {
    if (typeof event.logentry.message === 'string') {
      event.logentry.message = sanitizeSensitiveText(event.logentry.message);
    }
    const rawLogEntry = event.logentry as Record<string, unknown>;
    if (typeof rawLogEntry.formatted === 'string') {
      rawLogEntry.formatted = sanitizeSensitiveText(rawLogEntry.formatted);
    }
    if (Array.isArray(event.logentry.params)) {
      event.logentry.params = event.logentry.params.map(param =>
        typeof param === 'string' ? sanitizeSensitiveText(param) : param,
      );
    }
  }

  if (event.exception?.values) {
    for (const ex of event.exception.values) {
      if (typeof ex.type === 'string') {
        ex.type = sanitizeSensitiveText(ex.type);
      }
      if (typeof ex.value === 'string') {
        ex.value = sanitizeSensitiveText(ex.value);
      }
      if (ex.stacktrace?.frames) {
        for (const frame of ex.stacktrace.frames) {
          if (typeof frame.filename === 'string') frame.filename = sanitizeSensitiveText(frame.filename);
          if (typeof frame.abs_path === 'string') frame.abs_path = sanitizeSensitiveText(frame.abs_path);
          if (typeof frame.context_line === 'string') frame.context_line = sanitizeSensitiveText(frame.context_line);
          if (Array.isArray(frame.pre_context)) {
            frame.pre_context = frame.pre_context.map(line => sanitizeSensitiveText(line));
          }
          if (Array.isArray(frame.post_context)) {
            frame.post_context = frame.post_context.map(line => sanitizeSensitiveText(line));
          }
          if (frame.vars) delete frame.vars;
        }
      }
    }
  }

  if (event.request) {
    delete event.request.cookies;
    delete event.request.data;
    delete event.request.env;
    if (typeof event.request.url === 'string') {
      event.request.url = sanitizeSensitiveText(event.request.url);
    }
    if (typeof event.request.query_string === 'string') {
      event.request.query_string = sanitizeQueryString(event.request.query_string);
    } else if (event.request.query_string && typeof event.request.query_string === 'object') {
      delete event.request.query_string;
    }
    if (event.request.headers) {
      const cleanHeaders: Record<string, string> = {};
      for (const [key, value] of Object.entries(event.request.headers)) {
        if (!isSensitiveKey(key)) {
          cleanHeaders[key] = sanitizeSensitiveText(String(value));
        }
      }
      event.request.headers = cleanHeaders;
    }
  }

  if (event.tags) {
    const cleanTags: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(event.tags)) {
      if (isSensitiveKey(key)) continue;
      if (typeof value === 'string') {
        cleanTags[key] = sanitizeSensitiveText(value);
      } else if (typeof value === 'number' || typeof value === 'boolean') {
        cleanTags[key] = value;
      }
    }
    event.tags = cleanTags;
  }

  if (event.extra) {
    event.extra = sanitizeSensitiveRecord(event.extra);
  }

  if (event.contexts) {
    for (const [ctxKey, ctxVal] of Object.entries(event.contexts)) {
      if (ctxKey === 'trace' || ctxKey === 'runtime') continue;
      if (ctxVal && typeof ctxVal === 'object' && !Array.isArray(ctxVal)) {
        event.contexts[ctxKey] = sanitizeSensitiveRecord(ctxVal as Record<string, unknown>);
      }
    }
  }

  if (event.breadcrumbs) {
    for (const crumb of event.breadcrumbs) {
      if (typeof crumb.message === 'string') {
        crumb.message = sanitizeSensitiveText(crumb.message);
      }
      if (crumb.data) {
        crumb.data = sanitizeSensitiveRecord(crumb.data);
      }
    }
  }

  if (event.user) {
    const id = event.user.id;
    event.user = id !== undefined ? { id: sanitizeSensitiveText(String(id)) } : {};
  }

  return event;
}

export interface CloudSentryCaptureInput {
  readonly error: Error;
  readonly level?: CaptureErrorContext['level'];
  readonly area?: string;
  readonly feature?: string;
  readonly tags?: Record<string, PrimitiveTagValue>;
  readonly extra?: Record<string, unknown>;
  readonly snapshot: NodeLensContextSnapshot;
}

export interface CloudSentryReporter {
  readonly enabled: true;
  captureException(input: CloudSentryCaptureInput): void;
  flush(timeoutMs?: number): Promise<boolean>;
  close(timeoutMs?: number): Promise<boolean>;
}

export interface CloudSentryOptions {
  readonly app: string;
  readonly environment: string;
  readonly release?: string;
  readonly scopeId?: string;
  readonly transport?: CloudSentryTransport;
  readonly onConfigWarning?: (reason: string) => void;
}

export function createCloudSentryReporter(
  env: NodeJS.ProcessEnv,
  options: CloudSentryOptions,
): CloudSentryReporter | undefined {
  if (env.SENTRY_ENABLED?.trim().toLowerCase() === 'false') return undefined;
  const rawDsn = firstNonEmpty(env.SENTRY_DSN);
  if (!rawDsn) return undefined;

  const dsn = parseSentryDsn(rawDsn);
  if (!dsn) {
    options.onConfigWarning?.('invalid_sentry_dsn');
    return undefined;
  }

  let client: NodeClient;
  try {
    // Instantiate an isolated NodeClient instead of global `Sentry.init()`:
    // - Never registers a competing global OpenTelemetry TracerProvider (`enableOpenTelemetrySetup: false`)
    // - Never installs global module/diagnostics-channel monkey-patches (`enableRuntimeChannelInjection: false`)
    // - Never starts client-report intervals (`sendClientReports: false`)
    // - Avoids `dedupeIntegration` so repeated auth/upstream safeMessage failures are never dropped
    client = new NodeClient({
      dsn,
      environment: firstNonEmpty(env.SENTRY_ENVIRONMENT) ?? options.environment,
      ...(options.release && { release: options.release }),
      sendClientReports: false,
      tracesSampleRate: 0,
      enableOpenTelemetrySetup: false,
      enableRuntimeChannelInjection: false,
      stackParser: defaultStackParser,
      transport: options.transport ?? makeNodeTransport,
      integrations: [linkedErrorsIntegration(), eventFiltersIntegration()],
      beforeSend(event) {
        return scrubSentryEvent(event);
      },
    });
    client.init();
    if (!client.getDsn()) {
      void client.close(0);
      options.onConfigWarning?.('invalid_sentry_dsn');
      return undefined;
    }
  } catch {
    options.onConfigWarning?.('sentry_init_failed');
    return undefined;
  }

  let closePromise: Promise<boolean> | undefined;

  return {
    enabled: true,

    captureException(input) {
      if (closePromise) return;
      try {
        const scope = new Scope();
        scope.setClient(client);
        scope.setLevel(input.level ?? 'error');
        scope.setTag('app', options.app);

        const scopeId = options.scopeId ?? input.snapshot.scopeId;
        if (scopeId) scope.setTag('scope_id', scopeId);
        if (input.area) scope.setTag('area', input.area);
        if (input.feature) scope.setTag('feature', input.feature);
        if (input.snapshot.traceId) scope.setTag('trace_id', input.snapshot.traceId);
        if (input.snapshot.spanId) scope.setTag('span_id', input.snapshot.spanId);
        if (input.snapshot.requestId) scope.setTag('request_id', input.snapshot.requestId);
        if (input.snapshot.sessionId) scope.setTag('session_id', input.snapshot.sessionId);

        if (input.tags) {
          for (const [key, value] of Object.entries(input.tags)) {
            if (isSensitiveKey(key)) continue;
            scope.setTag(key, typeof value === 'string' ? sanitizeSensitiveText(value) : String(value));
          }
        }

        if (input.snapshot.traceId && TRACE_ID_PATTERN.test(input.snapshot.traceId)) {
          const traceId = input.snapshot.traceId.toLowerCase();
          const spanId =
            input.snapshot.spanId && SPAN_ID_PATTERN.test(input.snapshot.spanId)
              ? input.snapshot.spanId.toLowerCase()
              : undefined;
          scope.setPropagationContext({
            traceId,
            ...(spanId && { parentSpanId: spanId }),
            sampleRand: 0,
          });
          scope.setContext('trace', {
            trace_id: traceId,
            ...(spanId && { span_id: spanId }),
          });
        }

        if (input.snapshot.userId) {
          scope.setUser({ id: sanitizeSensitiveText(input.snapshot.userId) });
        }

        if (input.extra) {
          scope.setExtras(sanitizeSensitiveRecord(input.extra));
        }

        scope.captureException(input.error);
      } catch {
        // Never allow error-reporting telemetry to throw back into application handlers.
      }
    },

    async flush(timeoutMs = 2000) {
      if (closePromise) return closePromise;
      try {
        return Boolean(await client.flush(timeoutMs));
      } catch {
        return false;
      }
    },

    async close(timeoutMs = 5000) {
      if (!closePromise) {
        closePromise = Promise.resolve()
          .then(() => client.close(timeoutMs))
          .then(Boolean)
          .catch(() => false);
        return closePromise;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          closePromise,
          new Promise<boolean>(resolve => {
            timer = setTimeout(() => resolve(false), Math.max(0, timeoutMs));
            timer.unref();
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
  };
}
