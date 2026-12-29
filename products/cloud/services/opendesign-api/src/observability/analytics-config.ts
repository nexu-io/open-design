import type { AnalyticsConfigResponse } from '@open-design/contracts/analytics';
import { firstNonEmpty, parseHttpUrl } from './sanitize.js';
import { parseSentryDsn } from './sentry.js';

const DEFAULT_POSTHOG_HOST = 'https://us.i.posthog.com';
const SCOPE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
// Strict allowlist for PostHog public project ingestion tokens (`phc_*`).
// Rejects personal (`phx_*`), server secret (`phs_*`), OAuth (`pha_*`/`phr_*`), and other credentials.
const PUBLIC_POSTHOG_KEY_PATTERN = /^phc_[A-Za-z0-9_-]{4,252}$/;

export interface CloudWebLensPublicConfig {
  readonly app: string;
  readonly environment: string;
  readonly release?: string;
  readonly scopeId?: string;
  readonly tracker?: {
    readonly spmA: string;
    readonly endpoint?: string;
  };
  readonly monitor?: {
    readonly dsn: string;
    readonly tracesSampleRate?: number;
    readonly errorSampleRate?: number;
  };
}

export interface CloudAnalyticsConfigResponse extends AnalyticsConfigResponse {
  readonly installationId: null;
  readonly identityMode: 'browser';
  readonly lens?: CloudWebLensPublicConfig;
}

export interface CloudAnalyticsConfigDefaults {
  readonly release?: string;
  readonly onConfigWarning?: (reason: string) => void;
}

function resolveTelemetryEnv(env: NodeJS.ProcessEnv): string {
  return (
    firstNonEmpty(
      env.OD_TELEMETRY_ENV,
      env.OPEN_DESIGN_ENV,
      env.POSTHOG_ENV,
      env.LENS_ENVIRONMENT,
      env.NODE_ENV,
    ) ?? 'production'
  );
}

function parsePublicPosthogKey(raw: string | undefined): string | null {
  if (!raw) return null;
  return PUBLIC_POSTHOG_KEY_PATTERN.test(raw) ? raw : null;
}

function parseBoundedRate(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return undefined;
  return Math.min(1, Math.max(0, parsed));
}

/**
 * Builds the browser-safe response for `GET /api/analytics/config`.
 *
 * - Keeps exact `AnalyticsConfigResponse` compatibility (`enabled`, `env`, `key`, `host`,
 *   `installationId: null`, `identityMode: 'browser'`) so `apps/web/src/analytics/client.ts`
 *   captures PostHog immediately using each browser's local anonymousId without waiting for a
 *   daemon installationId or merging cloud browsers into one person.
 * - Optionally appends a browser-scoped `lens` public config (strictly from `WEB_*` /
 *   `LENS_WEB_*` / `NEXT_PUBLIC_*` vars — never server `TRACERT_WRITE_KEY` or `SENTRY_DSN`).
 */
export function readCloudAnalyticsConfig(
  env: NodeJS.ProcessEnv = process.env,
  defaults: CloudAnalyticsConfigDefaults = {},
): CloudAnalyticsConfigResponse {
  const telemetryEnv = resolveTelemetryEnv(env);
  const analyticsKillSwitch = env.CLOUD_ANALYTICS_ENABLED?.trim().toLowerCase() === 'false';

  const rawKey = analyticsKillSwitch
    ? undefined
    : firstNonEmpty(env.POSTHOG_KEY, env.NEXT_PUBLIC_POSTHOG_KEY);
  const key = parsePublicPosthogKey(rawKey);
  if (rawKey && !key) {
    defaults.onConfigWarning?.('invalid_posthog_key');
  }

  const rawHost = firstNonEmpty(env.POSTHOG_HOST, env.NEXT_PUBLIC_POSTHOG_HOST) ?? DEFAULT_POSTHOG_HOST;
  const parsedHost = parseHttpUrl(rawHost, { forbidQueryOrHash: true });
  if (key && !parsedHost) {
    defaults.onConfigWarning?.('invalid_posthog_host');
  }
  const host = key && parsedHost ? parsedHost.href.replace(/\/+$/, '') : null;
  const enabled = Boolean(key && host);

  // Browser-scoped Lens config (never reads server-side `SENTRY_DSN` or `TRACERT_WRITE_KEY`).
  const rawWebSpmA = analyticsKillSwitch
    ? undefined
    : firstNonEmpty(env.WEB_TRACERT_SPMA, env.LENS_WEB_TRACERT_SPMA, env.NEXT_PUBLIC_TRACERT_SPMA);
  const webSpmA =
    rawWebSpmA && rawWebSpmA.length <= 256 && !/[\u0000-\u001f\u007f]/.test(rawWebSpmA)
      ? rawWebSpmA
      : undefined;
  if (rawWebSpmA && !webSpmA) {
    defaults.onConfigWarning?.('invalid_web_tracert_spma');
  }

  const rawWebTracertEndpoint = firstNonEmpty(
    env.WEB_TRACERT_ENDPOINT,
    env.LENS_WEB_TRACERT_ENDPOINT,
    env.NEXT_PUBLIC_TRACERT_ENDPOINT,
  );
  const webTracertEndpoint = rawWebTracertEndpoint
    ? parseHttpUrl(rawWebTracertEndpoint, { forbidQueryOrHash: true })?.href
    : undefined;
  if (rawWebTracertEndpoint && !webTracertEndpoint) {
    defaults.onConfigWarning?.('invalid_web_tracert_endpoint');
  }

  const tracker = webSpmA && (!rawWebTracertEndpoint || webTracertEndpoint)
    ? {
        spmA: webSpmA,
        ...(webTracertEndpoint && { endpoint: webTracertEndpoint }),
      }
    : undefined;

  const rawWebSentryDsn = firstNonEmpty(
    env.WEB_SENTRY_DSN,
    env.LENS_WEB_SENTRY_DSN,
    env.NEXT_PUBLIC_SENTRY_DSN,
  );
  const webSentryDsn = parseSentryDsn(rawWebSentryDsn);
  if (rawWebSentryDsn && !webSentryDsn) {
    defaults.onConfigWarning?.('invalid_web_sentry_dsn');
  }
  const webSentryTracesSampleRate = parseBoundedRate(
    firstNonEmpty(env.WEB_SENTRY_TRACES_SAMPLE_RATE, env.LENS_WEB_SENTRY_TRACES_SAMPLE_RATE),
  );
  const webSentryErrorSampleRate = parseBoundedRate(
    firstNonEmpty(env.WEB_SENTRY_ERROR_SAMPLE_RATE, env.LENS_WEB_SENTRY_ERROR_SAMPLE_RATE),
  );
  const monitor = webSentryDsn
    ? {
        dsn: webSentryDsn,
        tracesSampleRate: webSentryTracesSampleRate ?? 0,
        ...(webSentryErrorSampleRate !== undefined && { errorSampleRate: webSentryErrorSampleRate }),
      }
    : undefined;

  const rawWebScopeId = firstNonEmpty(env.WEB_TRACERT_SCOPE_ID, env.LENS_WEB_SCOPE_ID);
  const scopeId = rawWebScopeId && SCOPE_ID_PATTERN.test(rawWebScopeId) ? rawWebScopeId : undefined;
  if (rawWebScopeId && !scopeId) {
    defaults.onConfigWarning?.('invalid_web_scope_id');
  }
  const release =
    firstNonEmpty(env.WEB_LENS_RELEASE, env.LENS_RELEASE, env.APP_VERSION) ?? defaults.release;

  const lens: CloudWebLensPublicConfig | undefined = tracker || monitor
    ? {
        app: firstNonEmpty(env.WEB_LENS_APP_NAME, env.LENS_WEB_APP_NAME) ?? 'open-design-cloud-web',
        environment: telemetryEnv,
        ...(release && { release }),
        ...(scopeId && { scopeId }),
        ...(tracker && { tracker }),
        ...(monitor && { monitor }),
      }
    : undefined;

  return {
    enabled,
    env: telemetryEnv,
    key: enabled ? key : null,
    host: enabled ? host : null,
    installationId: null,
    identityMode: 'browser',
    ...(lens && { lens }),
  };
}
