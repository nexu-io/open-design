import { MEDIA_STOCK_BATCH_LIMITS } from '@open-design/contracts/analytics';
// Daemon-side PostHog capture. Mirrors apps/daemon/src/langfuse-trace.ts in
// its env-gating discipline: without POSTHOG_KEY in the env every entry point
// is a no-op, so dev builds and third-party forks impose zero overhead.
//
// Web-side captures (apps/web/src/analytics) carry the matching identity in
// HTTP headers (see x-od-analytics-* constants in @open-design/contracts);
// daemon reads those headers off the request and reuses the same
// device_id as the PostHog distinct_id so events from both sides land on
// the same person. (v2: renamed from `anonymous_id`.)

import crypto from 'node:crypto';
import os from 'node:os';
import { PostHog } from 'posthog-node';
import type { Request } from 'express';
import {
  ANALYTICS_HEADER_DEVICE_ID,
  ANALYTICS_HEADER_CLIENT_TYPE,
  ANALYTICS_HEADER_ATTRIBUTION_QUALITY,
  ANALYTICS_HEADER_DISTRIBUTION_MECHANISM,
  ANALYTICS_HEADER_ENTRY_SURFACE,
  ANALYTICS_HEADER_EXTERNAL_PLUGIN_ID,
  ANALYTICS_HEADER_EXTERNAL_PLUGIN_VERSION,
  ANALYTICS_HEADER_HOST_PRODUCT,
  ANALYTICS_HEADER_LOCALE,
  ANALYTICS_HEADER_MCP_SESSION_ID,
  ANALYTICS_HEADER_PUBLISHER_CLASS,
  ANALYTICS_HEADER_REQUEST_ID,
  ANALYTICS_HEADER_SESSION_ID,
  anonymizeArtifactId as anonymizeArtifactIdShared,
  type AnalyticsClientType,
  type AnalyticsAttributionQuality,
  type AnalyticsConfigResponse,
  type AnalyticsDistributionMechanism,
  type AnalyticsEntrySurface,
  type AnalyticsHostProduct,
  type AnalyticsPublisherClass,
  EVENT_SCHEMA_VERSION,
  buildClientTelemetryParams,
  isClientMetricEventName,
  parseClientMetricEvent,
  isProcessExitEventName,
  processExitMetricFields,
} from '@open-design/contracts/analytics';
import { readAppConfig } from './app-config.js';
import { readTelemetryEnvironment } from './telemetry-environment.js';
import { inferReleaseChannelFromVersion, normalizeTelemetryAppVersion, readCurrentAppVersionInfo, resolveAppVersionInfo } from './app-version.js';
import {
  captureStockBatchToTracert,
  createDaemonTracertClient,
  readTracertConfig,
} from './tracert.js';
import type { MediaStockTelemetryEvent } from '@open-design/contracts/analytics';

const DEFAULT_HOST = 'https://us.i.posthog.com';

// The daemon runs on the user's own machine, so `process.platform` IS the
// user's OS. posthog-node — unlike posthog-js, which parses `$os` from the
// User-Agent — does NOT auto-enrich device properties, so every
// daemon-emitted event (all `result` / backend events: run_created,
// run_finished, project_create_result, file_upload_result, …) would land in
// the null/unknown bucket on any OS breakdown. Stamp the canonical PostHog
// `$os` values here so daemon events merge into the same OS segmentation as
// the web client's posthog-js events instead of fragmenting the dashboard.
const DAEMON_OS_NAME =
  process.platform === 'darwin'
    ? 'Mac OS X'
    : process.platform === 'win32'
      ? 'Windows'
      : process.platform === 'linux'
        ? 'Linux'
        : process.platform;
const DAEMON_OS_VERSION = os.release();

export interface AnalyticsContext {
  deviceId: string;
  sessionId: string;
  clientType: AnalyticsClientType;
  locale: string;
  requestId: string | null;
  entrySurface?: AnalyticsEntrySurface;
  hostProduct?: AnalyticsHostProduct;
  externalPluginId?: string;
  externalPluginVersion?: string;
  distributionMechanism?: AnalyticsDistributionMechanism;
  publisherClass?: AnalyticsPublisherClass;
  attributionQuality?: AnalyticsAttributionQuality;
  mcpSessionId?: string;
}

// Read context from an incoming request. Returns null when the web client did
// not include analytics headers (likely because analytics is disabled on the
// web side too). Daemon-internal capture sites (e.g. background sweeps with
// no request) should not invoke this path.
export function readAnalyticsContext(req: Request): AnalyticsContext | null {
  const deviceId = headerString(req, ANALYTICS_HEADER_DEVICE_ID);
  if (!deviceId) return null;
  const sessionId = headerString(req, ANALYTICS_HEADER_SESSION_ID) ?? deviceId;
  const clientHeader = headerString(req, ANALYTICS_HEADER_CLIENT_TYPE);
  const clientType: AnalyticsClientType =
    clientHeader === 'desktop'
      ? 'desktop'
      : clientHeader === 'external_mcp'
        ? 'external_mcp'
        : 'web';
  const locale = headerString(req, ANALYTICS_HEADER_LOCALE) ?? 'en';
  const requestId = headerString(req, ANALYTICS_HEADER_REQUEST_ID);
  const entrySurface = boundedHeader(
    req,
    ANALYTICS_HEADER_ENTRY_SURFACE,
    ['open_design_ui', 'od_cli', 'external_mcp'] as const,
  );
  const hostProduct = boundedHeader(
    req,
    ANALYTICS_HEADER_HOST_PRODUCT,
    ['codex_desktop', 'codex_cli', 'codex_unknown', 'claude_code', 'unknown'] as const,
  );
  const distributionMechanism = boundedHeader(
    req,
    ANALYTICS_HEADER_DISTRIBUTION_MECHANISM,
    ['git_marketplace', 'local_repo', 'manual', 'unknown'] as const,
  );
  const publisherClass = boundedHeader(
    req,
    ANALYTICS_HEADER_PUBLISHER_CLASS,
    ['open_design_first_party', 'third_party', 'unknown'] as const,
  );
  const attributionQuality = boundedHeader(
    req,
    ANALYTICS_HEADER_ATTRIBUTION_QUALITY,
    ['self_reported', 'session_correlated'] as const,
  );
  const externalPluginId = boundedFreeTextHeader(
    req,
    ANALYTICS_HEADER_EXTERNAL_PLUGIN_ID,
  );
  const externalPluginVersion = boundedFreeTextHeader(
    req,
    ANALYTICS_HEADER_EXTERNAL_PLUGIN_VERSION,
  );
  const mcpSessionId = boundedFreeTextHeader(
    req,
    ANALYTICS_HEADER_MCP_SESSION_ID,
  );
  return {
    deviceId,
    sessionId,
    clientType,
    locale,
    requestId,
    ...(entrySurface ? { entrySurface } : {}),
    ...(hostProduct ? { hostProduct } : {}),
    ...(externalPluginId ? { externalPluginId } : {}),
    ...(externalPluginVersion ? { externalPluginVersion } : {}),
    ...(distributionMechanism ? { distributionMechanism } : {}),
    ...(publisherClass ? { publisherClass } : {}),
    ...(attributionQuality ? { attributionQuality } : {}),
    ...(mcpSessionId ? { mcpSessionId } : {}),
  };
}

function headerString(req: Request, name: string): string | null {
  const raw = req.headers[name];
  if (Array.isArray(raw)) return raw[0]?.trim() || null;
  if (typeof raw === 'string') return raw.trim() || null;
  return null;
}

function boundedHeader<const Values extends readonly string[]>(
  req: Request,
  name: string,
  values: Values,
): Values[number] | undefined {
  const value = headerString(req, name);
  return value && values.includes(value) ? value : undefined;
}

function boundedFreeTextHeader(req: Request, name: string): string | undefined {
  const value = headerString(req, name);
  if (!value || value.length > 128 || !/^[A-Za-z0-9._:@/-]+$/u.test(value)) {
    return undefined;
  }
  return value;
}

export interface PosthogConfig {
  key: string;
  host: string;
  env: string;
}

export function readPosthogConfig(
  env: NodeJS.ProcessEnv = process.env,
  packagedRuntime?: boolean,
): PosthogConfig | null {
  const key = env.POSTHOG_KEY?.trim();
  if (!key) return null;
  const host = (env.POSTHOG_HOST?.trim() || DEFAULT_HOST).replace(/\/+$/, '');
  return { key, host, env: readTelemetryEnvironment(env, packagedRuntime) };
}

/** One consented, bounded HTTP batch. A 2xx receipt is not indexing proof. */
export async function captureStockAnalyticsBatch(args: {
  dataDir: string;
  events: readonly MediaStockTelemetryEvent[];
  sessionId: string;
  context?: (Pick<AnalyticsContext, 'deviceId' | 'sessionId'> & Partial<Pick<AnalyticsContext, 'clientType' | 'locale'>>) | null;
  appVersion: string;
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  signal?: AbortSignal;
}): Promise<'uploaded' | 'retry' | 'disabled'> {
  const posthogCfg = readPosthogConfig(args.env);
  const tracertCfg = readTracertConfig(args.env);
  if (!posthogCfg && !tracertCfg) return 'retry';
  if (!args.events.length) return 'disabled';
  if (args.events.length > MEDIA_STOCK_BATCH_LIMITS.events) return 'retry';
  const telemetryEnv = posthogCfg?.env ?? tracertCfg?.env ?? readTelemetryEnvironment(args.env);
  try {
    const appCfg = await readAppConfig(args.dataDir);
    if (appCfg.telemetry?.metrics !== true) return 'disabled';
    // Explicit null means collection had no identity; never reassign it on retry.
    const distinctId = args.context === null ? null : args.context?.deviceId ?? appCfg.installationId;
    if (!distinctId) return 'retry';
    const resolvedSessionId = args.context?.sessionId ?? args.sessionId;
    const enrichedEvents = args.events.map(({ id, event, timestamp, properties }) => ({
      id,
      event,
      timestamp,
      properties: {
        ...properties,
        distinct_id: distinctId,
        $insert_id: id, event_id: id, event_schema_version: EVENT_SCHEMA_VERSION,
        env: telemetryEnv, app_version: args.appVersion, ui_version: args.appVersion,
        session_id: resolvedSessionId,
        device_id: distinctId, capture_source: 'daemon/stock-search',
        ...(args.context ? { client_type: args.context.clientType, locale: args.context.locale } : {}),
        $os: DAEMON_OS_NAME, $os_version: DAEMON_OS_VERSION,
      },
    }));

    const uploads: Array<Promise<'uploaded' | 'retry'>> = [];

    if (posthogCfg) {
      uploads.push((async () => {
        try {
          const batch = enrichedEvents.map(({ event, timestamp, properties }) => ({
            event,
            timestamp,
            properties,
          }));
          const body = JSON.stringify({ token: posthogCfg.key, batch });
          if (Buffer.byteLength(body) > MEDIA_STOCK_BATCH_LIMITS.bytes) return 'retry';
          const response = await (args.fetch ?? fetch)(`${posthogCfg.host}/batch/`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body,
            signal: args.signal ? AbortSignal.any([args.signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000),
          });
          if (!response.ok) return 'retry';
          const receipt = await response.json() as { quota_limited?: unknown };
          const limited = receipt.quota_limited;
          return limited && (Array.isArray(limited) ? limited.length > 0 : Object.keys(Object(limited)).length > 0)
            ? 'retry' : 'uploaded';
        } catch {
          return 'retry';
        }
      })());
    }

    if (tracertCfg) {
      uploads.push(captureStockBatchToTracert({
        cfg: tracertCfg,
        distinctId,
        sessionId: resolvedSessionId,
        appVersion: args.appVersion,
        events: enrichedEvents,
        ...(args.fetch ? { fetch: args.fetch } : {}),
        ...(args.signal ? { signal: args.signal } : {}),
      }));
    }

    const results = await Promise.all(uploads);
    return results.every((result) => result === 'uploaded') ? 'uploaded' : 'retry';
  } catch { return 'retry'; }
}

// Baseline wire response for GET /api/analytics/config — checks only the
// env-var gate. The route handler in server.ts further narrows this with
// the user's telemetry.metrics consent before sending it to the client.
export function readPublicConfigResponse(
  env: NodeJS.ProcessEnv = process.env,
  packagedRuntime?: boolean,
): AnalyticsConfigResponse {
  const posthogCfg = readPosthogConfig(env, packagedRuntime);
  const tracertCfg = readTracertConfig(env, packagedRuntime);
  const telemetryEnv = posthogCfg?.env ?? tracertCfg?.env ?? readTelemetryEnvironment(env, packagedRuntime);
  const tracert = tracertCfg ? { spmA: tracertCfg.spmA, endpoint: tracertCfg.endpoint } : null;
  if (!posthogCfg && !tracertCfg) {
    return { enabled: false, env: telemetryEnv, key: null, host: null, tracert: null };
  }
  return {
    enabled: true,
    env: telemetryEnv,
    key: posthogCfg?.key ?? null,
    host: posthogCfg?.host ?? null,
    tracert,
  };
}

export type AnalyticsCaptureErrorType =
  | 'not_configured'
  | 'metrics_consent_disabled'
  | 'config_read_failed'
  | 'enqueue_failed';

export interface AnalyticsCaptureResult {
  status: 'queued' | 'not_expected' | 'failed';
  acknowledgement: 'local_buffer' | 'none';
  errorType: AnalyticsCaptureErrorType | null;
}

export function normalizeAnalyticsCaptureResult(value: unknown): AnalyticsCaptureResult {
  if (value && typeof value === 'object') {
    const candidate = value as Partial<AnalyticsCaptureResult>;
    if (
      (candidate.status === 'queued'
        || candidate.status === 'not_expected'
        || candidate.status === 'failed')
      && (candidate.acknowledgement === 'local_buffer'
        || candidate.acknowledgement === 'none')
    ) {
      return {
        status: candidate.status,
        acknowledgement: candidate.acknowledgement,
        errorType: candidate.errorType ?? null,
      };
    }
  }
  // Compatibility for injected/legacy capture implementations. A returned
  // call proves only local queue admission, never remote PostHog ingestion.
  return {
    status: 'queued',
    acknowledgement: 'local_buffer',
    errorType: null,
  };
}

export interface AnalyticsService {
  capture(args: {
    eventName: string;
    context: AnalyticsContext;
    appVersion: string;
    properties: Record<string, unknown>;
    insertId: string;
  }): Promise<AnalyticsCaptureResult>;
  /**
   * Safety / reliability events (renderer crashes, daemon uncaught errors,
   * SSE health, etc.) that intentionally BYPASS the user's analytics
   * consent toggle. The product policy is: we always retain ground-truth
   * stability data even for opted-out users — the user-facing consent copy
   * in Settings → Privacy must call this out.
   *
   * Falls back to a synthetic distinctId when the installationId is not
   * yet stamped (first-launch or fork builds without an app-config file).
   *
   * Returns a Promise that resolves AFTER the event has been enqueued in
   * posthog-node's local buffer. Fire-and-forget callers (e.g. the
   * /api/observability/event endpoint) can `void` it; fatal-exit paths
   * MUST await before calling `shutdown()` so the crash event actually
   * makes it into the flush.
   */
  captureSafety(args: {
    eventName: string;
    distinctId?: string;
    appVersion: string;
    properties: Record<string, unknown>;
    insertId?: string;
  }): Promise<void>;
  mergeAnonymousPerson(args: {
    anonymousDistinctId: string;
    distinctId: string;
    properties?: Record<string, unknown>;
    insertId?: string;
  }): Promise<void>;
  identifyGroup(args: {
    context: AnalyticsContext;
    groupType: 'workspace';
    groupKey: string;
    properties: Record<string, unknown>;
  }): Promise<void>;
  shutdown(): Promise<void>;
}

const NOOP_SERVICE: AnalyticsService = {
  capture: async () => ({
    status: 'not_expected',
    acknowledgement: 'none',
    errorType: 'not_configured',
  }),
  captureSafety: async () => undefined,
  mergeAnonymousPerson: async () => undefined,
  identifyGroup: async () => undefined,
  shutdown: async () => undefined,
};

const GROUP_IDENTIFY_TTL_MS = 24 * 60 * 60 * 1000;
const GROUP_IDENTIFY_CACHE_MAX = 1_000;

function stableJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableJsonStringify(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJsonStringify(v)}`).join(',')}}`;
}

// Analytics clients (PostHog and standalone Tracert) are created lazily so
// that import-time of this module stays free in keyless dev/test environments.
// Returns the no-op service only when NEITHER destination is configured.
//
// `dataDir` is required so capture can re-read app-config and gate on the
// user's telemetry.metrics consent. This is defense in depth against PR
// #1428 reviewer (codex-connector, lefarcen): even if a stale fetch wrapper
// somehow attaches x-od-analytics-* headers to a request after the user
// opted out, the daemon will still drop the capture.
export function createAnalyticsService(args: {
  env?: NodeJS.ProcessEnv;
  packagedRuntime?: boolean;
  dataDir: string;
}): AnalyticsService {
  const env = args.env ?? process.env;
  const packagedRuntime = args.packagedRuntime;
  const posthogCfg = readPosthogConfig(env, packagedRuntime);
  const tracertCfg = readTracertConfig(env, packagedRuntime);
  if (!posthogCfg && !tracertCfg) return NOOP_SERVICE;

  const telemetryEnv = posthogCfg?.env ?? tracertCfg?.env ?? readTelemetryEnvironment(env, packagedRuntime);

  // flushAt: 1 keeps the daemon-emit-then-respond pattern simple at the cost
  // of one network round-trip per event; flushInterval: 1000 still batches
  // bursts so a streaming run doesn't fire one HTTP per event.
  //
  // disableGeoip: false REVERSES posthog-node's default (true). The library
  // assumes a server deployment where the ingestion request originates from a
  // datacenter IP, so GeoIP would mis-attribute every user to the server's
  // location — hence it stamps `$geoip_disable: true` and PostHog skips
  // country enrichment. OpenDesign's daemon runs on the USER'S OWN machine,
  // so the request's source IP is the user's real public IP, identical to what
  // posthog-js already sends. Leaving the default on stripped country from
  // every daemon-emitted event (run_created, run_finished, *_result, …) —
  // they all landed in the null bucket on any country breakdown while web
  // events were 100% enriched. Same reason we hand-stamp `$os` below:
  // posthog-node does not auto-enrich what posthog-js gets for free.
  const posthogClient = posthogCfg
    ? new PostHog(posthogCfg.key, {
        host: posthogCfg.host,
        flushAt: 1,
        flushInterval: 1000,
        disableGeoip: false,
      })
    : null;

  // Suppress posthog-node's own internal error spam — analytics failures
  // must never look like product errors. The library exposes `on('error')`.
  posthogClient?.on?.('error', () => undefined);

  // Standalone Tracert client — completely decoupled from posthog-node so
  // dual-write during migration and eventual PostHog removal stay isolated.
  const tracertClient = tracertCfg ? createDaemonTracertClient(tracertCfg) : null;

  // Deduplicate identical workspace $groupidentify calls within a 24h window.
  // GET /api/workspace/context and GET /api/projects poll frequently with
  // unchanged workspace metadata; suppressing identical repeats eliminates
  // redundant group-identify storms across both PostHog and Tracert.
  const recentGroupIdentifies = new Map<string, { fingerprint: string; expiresAt: number }>();

  const sharedProperties = async (
    properties: Record<string, unknown>, appVersion: string, eventId: string,
    deviceId: string, clientType: 'web' | 'desktop' | 'daemon' | 'external_mcp',
    sessionId: string | null, captureSource: string, preserveUnknownAppVersion = false,
  ) => {
    // Normalize placeholders only for telemetry; the public version API keeps
    // its existing resolution and packaged-runtime classification.
    const versionEnv = { ...env, OD_APP_VERSION: normalizeTelemetryAppVersion(env.OD_APP_VERSION) ?? undefined };
    const current = normalizeTelemetryAppVersion(appVersion)
      ? resolveAppVersionInfo({ env: versionEnv, packageMetadata: { version: appVersion } })
      : await readCurrentAppVersionInfo({ env: versionEnv });
    // Without an explicit or version-inferred channel, classify by this
    // service's packaged flag rather than execPath heuristics.
    const channel = !env.OD_RELEASE_CHANNEL?.trim() && !env.OD_APP_CHANNEL?.trim()
      && inferReleaseChannelFromVersion(current.version) === null
      ? (normalizeTelemetryAppVersion(env.OD_APP_VERSION) || packagedRuntime ? 'stable' : 'development')
      : current.channel;
    return buildClientTelemetryParams(properties, {
      eventId, deviceId, appSessionId: sessionId, appVersion: current.version,
      ...(preserveUnknownAppVersion ? {} : { channel }), preserveUnknownAppVersion, clientType, captureSource, env: telemetryEnv,
      platform: process.platform,
      // os.release() is a kernel release on macOS/Linux, not the product OS
      // version. Preserve the legacy $os_version below, but leave the new
      // dimension unknown until a producer supplies the actual product version.
      osVersion: process.platform === 'win32' ? DAEMON_OS_VERSION : null,
      arch: process.arch,
      reportedAt: new Date().toISOString(),
    });
  };

  return {
    capture: async ({ eventName, context, appVersion, properties, insertId }) => {
      // Defense-in-depth consent re-check. The route handler already gates
      // on header presence, but a future header leak or a Settings toggle
      // mid-request would still let events through without this. Reading
      // app-config.json adds one small file read per event; the daemon is
      // not on a hot critical path here.
      let appCfg;
      try {
        appCfg = await readAppConfig(args.dataDir);
      } catch {
        return {
          status: 'failed',
          acknowledgement: 'none',
          errorType: 'config_read_failed',
        };
      }
      if (appCfg.telemetry?.metrics !== true) {
        return {
          status: 'not_expected',
          acknowledgement: 'none',
          errorType: 'metrics_consent_disabled',
        };
      }
      try {
        const common = await sharedProperties({
          ...properties, event_id: insertId, device_id: context.deviceId,
          client_type: context.clientType,
        }, appVersion, insertId, context.deviceId, context.clientType,
        context.sessionId === context.deviceId ? null : context.sessionId, 'daemon/analytics');
        const metric = isClientMetricEventName(eventName)
          ? parseClientMetricEvent(eventName, { ...properties, ...common }) : null;
        if (isClientMetricEventName(eventName) && !metric) {
          return { status: 'failed', acknowledgement: 'none', errorType: 'enqueue_failed' };
        }
        const eventProperties: Record<string, unknown> = metric ? { ...metric, $insert_id: common.event_id } : {
          ...properties,
          ui_version: common.app_version,
          session_id: context.sessionId,
          ...(context.entrySurface
            ? { entry_surface: context.entrySurface }
            : {}),
          ...(context.hostProduct
            ? { host_product: context.hostProduct }
            : {}),
          ...(context.externalPluginId
            ? { external_plugin_id: context.externalPluginId }
            : {}),
          ...(context.externalPluginVersion
            ? { external_plugin_version: context.externalPluginVersion }
            : {}),
          ...(context.distributionMechanism
            ? { distribution_mechanism: context.distributionMechanism }
            : {}),
          ...(context.publisherClass
            ? { publisher_class: context.publisherClass }
            : {}),
          ...(context.attributionQuality
            ? { attribution_quality: context.attributionQuality }
            : {}),
          ...(context.mcpSessionId
            ? { mcp_session_id: context.mcpSessionId }
            : {}),
          locale: context.locale,
          // Canonical PostHog OS props so backend events join the same
          // OS breakdown as posthog-js (which the daemon can't auto-fill).
          $os: DAEMON_OS_NAME,
          $os_version: DAEMON_OS_VERSION,
          ...(context.requestId ? { request_id: context.requestId } : {}),
          // $insert_id is PostHog's dedup key — passing the same id
          // from web and daemon prevents the mirrored result event
          // from being counted twice.
          ...common,
          $insert_id: common.event_id,
        };

        let queuedAny = false;
        if (posthogClient) {
          try {
            posthogClient.capture({
              distinctId: context.deviceId,
              event: eventName,
              properties: eventProperties,
            });
            queuedAny = true;
          } catch {
            // Isolated from Tracert; failure handled below if no sink queued.
          }
        }
        if (tracertClient) {
          try {
            const accepted = tracertClient.capture({
              eventName,
              distinctId: context.deviceId,
              sessionId: context.sessionId,
              appVersion: common.app_version,
              properties: eventProperties,
              insertId: common.event_id,
            });
            if (accepted) queuedAny = true;
          } catch {
            // Isolated from PostHog; failure handled below if no sink queued.
          }
        }
        if (!queuedAny) {
          return {
            status: 'failed',
            acknowledgement: 'none',
            errorType: 'enqueue_failed',
          };
        }
        // Both SDKs expose local queueing here, not a per-event remote
        // ingestion acknowledgement. Keep that boundary explicit.
        return {
          status: 'queued',
          acknowledgement: 'local_buffer',
          errorType: null,
        };
      } catch {
        // Swallowed by design; capture failures must never affect the Run.
        return {
          status: 'failed',
          acknowledgement: 'none',
          errorType: 'enqueue_failed',
        };
      }
    },
    captureSafety: async ({ eventName, distinctId, appVersion, properties, insertId }) => {
      // No consent re-check here: all stability events use the safety channel.
      // We still fall back gracefully when the installationId is missing
      // (cold start before the daemon has stamped one in app-config) by
      // synthesizing an anonymous distinct id rooted at the process boot.
      //
      // Returns a Promise that resolves AFTER enqueue has run.
      // The fatal-shutdown path in server.ts awaits this before invoking
      // `shutdown()` so the event is guaranteed to be in the local queue
      // when the flush starts — otherwise a fast `shutdown()` would drain
      // an empty queue and the crash signal would be lost.
      // See codex review on PR #2527 (Siri-Ray) for the original race.
      const resolvedInsertId = insertId ?? randomInsertId();
      try {
        const resolvedDistinctId =
          distinctId && distinctId.length > 0
            ? distinctId
            : await readInstallationIdSafe(args.dataDir);
        const backfill = eventName === 'desktop_unclean_exit' || eventName === 'daemon_unclean_exit';
        const source = backfill ? { ...properties, app_version: processExitMetricFields(eventName, properties).previous_app_version,
          app_session_id: properties.app_session_id ?? properties.previous_session_id ?? null } : properties;
        const common = await sharedProperties(source, appVersion, resolvedInsertId,
          resolvedDistinctId, 'daemon', null, 'daemon/safety', backfill);
        const metric = isClientMetricEventName(eventName)
          ? parseClientMetricEvent(eventName, { ...properties, ...common }) : null;
        if (isClientMetricEventName(eventName) && !metric) return;
        const targetDistinctId = common.device_id ?? resolvedDistinctId;
        const safetyProperties: Record<string, unknown> = metric ? { ...metric, $insert_id: common.event_id } : {
          ...properties,
          ui_version: common.app_version,
          $os: DAEMON_OS_NAME,
          $os_version: DAEMON_OS_VERSION,
          ...common,
          $insert_id: common.event_id,
        };
        if (posthogClient) {
          try {
            posthogClient.capture({
              distinctId: targetDistinctId,
              event: eventName,
              properties: safetyProperties,
            });
          } catch {
            // Isolated per sink.
          }
        }
        if (tracertClient) {
          try {
            tracertClient.capture({
              eventName,
              distinctId: targetDistinctId,
              sessionId: common.app_session_id ?? null,
              appVersion: common.app_version,
              properties: safetyProperties,
              insertId: common.event_id,
            });
          } catch {
            // Isolated per sink.
          }
        }
        if (isProcessExitEventName(eventName)) {
          const exitId = `${common.event_id}:exit`;
          const exit = parseClientMetricEvent('client_process_exit', {
            ...common, ...processExitMetricFields(eventName, properties), event_id: exitId,
            device_id: common.device_id === SYNTHETIC_DISTINCT_ID ? null : common.device_id,
          });
          if (exit) {
            const exitProperties = { ...exit, $insert_id: exitId };
            if (posthogClient) {
              try {
                posthogClient.capture({
                  distinctId: targetDistinctId,
                  event: 'client_process_exit',
                  properties: exitProperties,
                });
              } catch {
                // Isolated per sink.
              }
            }
            if (tracertClient) {
              try {
                tracertClient.capture({
                  eventName: 'client_process_exit',
                  distinctId: targetDistinctId,
                  sessionId: common.app_session_id ?? null,
                  appVersion: common.app_version,
                  properties: exitProperties,
                  insertId: exitId,
                });
              } catch {
                // Isolated per sink.
              }
            }
          }
        }
      } catch {
        // Capture failures must never propagate. The whole point of this
        // path is best-effort observability into a degraded state.
      }
    },
    mergeAnonymousPerson: async ({ anonymousDistinctId, distinctId, properties, insertId }) => {
      try {
        const appCfg = await readAppConfig(args.dataDir);
        if (appCfg.telemetry?.metrics !== true) return;
        if (!anonymousDistinctId || !distinctId || anonymousDistinctId === distinctId) return;
        const setProperties = cleanPosthogPersonProperties(properties ?? {});
        const resolvedInsertId = insertId ?? `identify-${crypto.randomUUID()}`;
        if (posthogClient) {
          try {
            posthogClient.capture({
              distinctId,
              event: '$identify',
              properties: {
                distinct_id: distinctId,
                $anon_distinct_id: anonymousDistinctId,
                ...(Object.keys(setProperties).length > 0 ? { $set: setProperties } : {}),
                event_schema_version: EVENT_SCHEMA_VERSION,
                env: telemetryEnv,
                $insert_id: resolvedInsertId,
              },
            });
          } catch {
            // Isolated per sink.
          }
        }
        if (tracertClient) {
          try {
            tracertClient.identify({
              anonymousDistinctId,
              distinctId,
              properties: {
                $anon_distinct_id: anonymousDistinctId,
                event_schema_version: EVENT_SCHEMA_VERSION,
                env: telemetryEnv,
                event_id: resolvedInsertId,
              },
              ...(Object.keys(setProperties).length > 0 ? { personSet: setProperties } : {}),
              insertId: resolvedInsertId,
            });
          } catch {
            // Isolated per sink.
          }
        }
      } catch {
        // Attribution merge failures must not block app startup or consent.
      }
    },
    identifyGroup: async ({ context, groupType, groupKey, properties }) => {
      try {
        const appCfg = await readAppConfig(args.dataDir);
        if (appCfg.telemetry?.metrics !== true) return;
        const cleanProperties = cleanPosthogPersonProperties(properties);
        if (!groupKey || Object.keys(cleanProperties).length === 0) return;

        const cacheKey = `${groupType}:${groupKey}:${context.deviceId}`;
        const fingerprint = stableJsonStringify(cleanProperties);
        const now = Date.now();
        const cached = recentGroupIdentifies.get(cacheKey);
        if (cached && cached.expiresAt > now && cached.fingerprint === fingerprint) {
          return;
        }
        if (recentGroupIdentifies.size >= GROUP_IDENTIFY_CACHE_MAX && !recentGroupIdentifies.has(cacheKey)) {
          const oldestKey = recentGroupIdentifies.keys().next().value;
          if (oldestKey !== undefined) recentGroupIdentifies.delete(oldestKey);
        }
        recentGroupIdentifies.set(cacheKey, { fingerprint, expiresAt: now + GROUP_IDENTIFY_TTL_MS });

        if (posthogClient) {
          try {
            posthogClient.groupIdentify({
              groupType,
              groupKey,
              distinctId: context.deviceId,
              properties: cleanProperties,
            });
          } catch {
            // Isolated per sink.
          }
        }
        if (tracertClient) {
          try {
            tracertClient.capture({
              eventName: 'workspace_group_identify',
              distinctId: context.deviceId,
              sessionId: context.sessionId,
              properties: {
                group_type: groupType,
                group_key: groupKey,
                ...cleanProperties,
                device_id: context.deviceId,
                session_id: context.sessionId,
                client_type: context.clientType,
                locale: context.locale,
                env: telemetryEnv,
                event_schema_version: EVENT_SCHEMA_VERSION,
                capture_source: 'daemon/analytics',
                $os: DAEMON_OS_NAME,
                $os_version: DAEMON_OS_VERSION,
              },
            });
          } catch {
            // Isolated per sink.
          }
        }
      } catch {
        // Group updates are best-effort and must never affect product reads.
      }
    },
    shutdown: async () => {
      await Promise.allSettled([
        posthogClient ? posthogClient.shutdown() : Promise.resolve(),
        tracertClient ? tracertClient.shutdown() : Promise.resolve(),
      ]);
    },
  };
}

function cleanPosthogPersonProperties(properties: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (!key || key === '__proto__' || key === 'constructor') continue;
    if (value == null) continue;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed || trimmed.toLowerCase() === 'unknown') continue;
      out[key] = trimmed;
      continue;
    }
    if (Array.isArray(value)) {
      const cleaned = value
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => item.length > 0 && item.toLowerCase() !== 'unknown');
      if (cleaned.length > 0) out[key] = cleaned;
      continue;
    }
    if (typeof value === 'number' || typeof value === 'boolean') out[key] = value;
  }
  return out;
}

const SYNTHETIC_DISTINCT_ID = `daemon-anon-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

async function readInstallationIdSafe(dataDir: string): Promise<string> {
  try {
    const cfg = await readAppConfig(dataDir);
    if (typeof cfg.installationId === 'string' && cfg.installationId.length > 0) {
      return cfg.installationId;
    }
  } catch {
    // fall through to synthetic id
  }
  return SYNTHETIC_DISTINCT_ID;
}

function randomInsertId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// Re-export so server.ts and route handlers don't need a second import
// path; the canonical hash lives in @open-design/contracts/analytics so
// the web bundle produces the same id for the same (projectId, fileName).
export const anonymizeArtifactId = anonymizeArtifactIdShared;

// Generate a fresh insert_id when the request didn't carry one. Used for
// daemon-internal events where there is no matching web emission.
export function newInsertId(): string {
  return crypto.randomUUID();
}
