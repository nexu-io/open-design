import { observeUpdateLifecycleStages } from '../migration/update-apply-observations.js';
import express, { type Express } from 'express';
import type Database from 'better-sqlite3';
import { SIDECAR_DEFAULTS } from '@open-design/sidecar-proto';
import { randomUUID } from 'node:crypto';
import {
  type McpAnalyticsEventRequest,
  type McpAnalyticsContextResponse,
  type ObservabilityEventRequest,
  CLIENT_EXPERIENCE_DIAGNOSTIC_EVENT,
  parseClientExperienceDiagnostic,
  type ClientExperienceDiagnostic,
  buildClientTelemetryParams,
  isClientMetricEventName,
  parseClientMetricEvent,
  isProcessExitEventName,
  processExitMetricFields,
} from '@open-design/contracts/analytics';
import {
  createAnalyticsService,
  readAnalyticsContext,
  readPublicConfigResponse,
  captureStockAnalyticsBatch,
} from '../analytics.js';
import type { AnalyticsContext } from '../analytics.js';
import { readMetricsConsent, type readAppConfig, type writeAppConfig } from '../app-config.js';
import { readCurrentAppVersionInfo, UNKNOWN_APP_VERSION, type AppVersionInfo } from '../app-version.js';
import { getDaemonHealth } from '../services/daemon-health.js';
import { createIdentityGatedQueue } from '../services/identity-gated-queue.js';

const LAUNCH_EVENT_RETENTION_LIMIT = 64;
import { readTelemetryEnvironment } from '../telemetry-environment.js';
import { reportRunFeedbackFromDaemon } from '../langfuse-bridge.js';
import { observePendingInstallerApplyAttempts } from '../migration/index.js';
import {
  OPEN_DESIGN_PLUGIN_ID,
} from '../mcp-observability.js';
import { startStockTelemetryCollector } from '../media/stock-telemetry.js';
import { readInputAggregationTrial } from '../storage/input-aggregation-config.js';
import { createInputCheckpointStore } from '../storage/input-checkpoint.js';
import { requireLocalDaemonRequest } from '../http/local-daemon-request.js';
import { jsonBodyByteLength } from '../http/json-body-size.js';

export interface DaemonTelemetry {
  analyticsService: ReturnType<typeof createAnalyticsService>;
  disposeFatalHandlers: () => void;
  flushStockTelemetry: () => Promise<void>;
  getCachedAppVersion: () => any;
  resolveAppVersion: () => Promise<any>;
  reportFeedback: (req: {
    runId: string;
    traceId?: string;
    rating: 'positive' | 'negative';
    reasonCodes: string[];
    hasCustomReason: boolean;
    customReason: string;
    scoreMetadata?: Record<string, unknown>;
  }) => ReturnType<typeof reportRunFeedbackFromDaemon>;
  /** Stability metrics produced inside the daemon (e.g. its own memory samples)
   * share the identity-gated queue so a fresh install never sends them under
   * the synthetic daemon-anon id (OPEND-4220 retest 2). */
  captureStabilityMetric: (capture: Parameters<ReturnType<typeof createAnalyticsService>['captureSafety']>[0]) => Promise<void>;
}

export interface RegisterTelemetryRoutesDeps {
  dataDir: string;
  db?: Database.Database;
  namespace?: string;
  readAppConfig: typeof readAppConfig;
  writeAppConfig: typeof writeAppConfig;
  onClientExperience?: (evidence: ClientExperienceDiagnostic) => string | null;
  onHostFault?: (event: string, properties: Record<string, unknown>) => string | null;
}

export async function acceptClientExperienceDiagnostic(
  deps: RegisterTelemetryRoutesDeps, value: unknown,
): Promise<{ ok: false } | { ok: true; accepted: boolean; retryable?: true }> {
  const evidence = parseClientExperienceDiagnostic(value);
  if (!evidence) return { ok: false };
  try {
    const config = await deps.readAppConfig(deps.dataDir);
    if (config.telemetry?.metrics !== true || config.telemetry?.content !== true) {
      return { ok: true, accepted: false };
    }
    const accepted = (deps.onClientExperience?.(evidence) ?? null) !== null;
    return accepted ? { ok: true, accepted: true } : { ok: true, accepted: false, retryable: true };
  } catch { return { ok: true, accepted: false }; }
}

export function resolveInstallerObservationNamespace(namespace: string | undefined): string {
  return namespace ?? SIDECAR_DEFAULTS.namespace;
}

export async function resolveMcpAnalyticsContext(
  deps: RegisterTelemetryRoutesDeps,
): Promise<McpAnalyticsContextResponse> {
  const disabled: McpAnalyticsContextResponse = {
    enabled: false,
    deviceId: null,
    locale: 'en',
  };
  try {
    let appCfg = await deps.readAppConfig(deps.dataDir);
    if (appCfg.telemetry?.metrics !== true) return disabled;
    let installationId =
      typeof appCfg.installationId === 'string' && appCfg.installationId
        ? appCfg.installationId
        : null;
    if (!installationId) {
      installationId = randomUUID();
      appCfg = await deps.writeAppConfig(deps.dataDir, { installationId });
      installationId =
        typeof appCfg.installationId === 'string' && appCfg.installationId
          ? appCfg.installationId
          : null;
    }
    return {
      enabled: installationId !== null,
      deviceId: installationId,
      locale: 'en',
    };
  } catch {
    return disabled;
  }
}

/**
 * Treat analytics headers as correlation hints, never as identity authority.
 * The accepted device id must be the installation id currently stored under
 * the daemon's resolved data root, and metrics consent must still be enabled.
 */
export async function resolveTrustedMcpEventContext(
  deps: RegisterTelemetryRoutesDeps,
  context: AnalyticsContext | null,
): Promise<AnalyticsContext | null> {
  if (!context || context.clientType !== 'external_mcp') return null;
  try {
    const appCfg = await deps.readAppConfig(deps.dataDir);
    const installationId =
      typeof appCfg.installationId === 'string' && appCfg.installationId
        ? appCfg.installationId
        : null;
    if (
      appCfg.telemetry?.metrics !== true
      || !installationId
      || context.deviceId !== installationId
    ) {
      return null;
    }
    return context;
  } catch {
    return null;
  }
}

export function registerTelemetryRoutes(app: Express, deps: RegisterTelemetryRoutesDeps): DaemonTelemetry {
  const { dataDir } = deps;
  let inputCheckpoints: ReturnType<typeof createInputCheckpointStore> | undefined;
  app.post('/api/analytics/input-checkpoint', requireLocalDaemonRequest, express.json({ limit: '3mb' }), async (req, res) => {
    try {
      if (jsonBodyByteLength(req) > 3 * 1024 * 1024) { res.status(413).json({ ok: false }); return; }
      const target = readPublicConfigResponse();
      const config = await deps.readAppConfig(dataDir);
      const trial = target.host && target.key && config.installationId
        ? await readInputAggregationTrial(dataDir, target.host, target.key) : null;
      const scope = target.host && target.key && config.installationId
        ? `${target.host.replace(/\/+$/, '')}/i/v0/e/:${target.key}:${config.installationId}` : null;
      if (!deps.db || !trial || !scope || req.body?.scope !== scope) { res.status(403).json({ ok: false }); return; }
      if (!['read', 'write'].includes(req.body?.op)) { res.status(400).json({ ok: false }); return; }
      inputCheckpoints ??= createInputCheckpointStore(deps.db);
      if (req.body.op === 'read') res.json({ ok: true, records: inputCheckpoints.read(scope), revision: inputCheckpoints.revision(scope) });
      else {
        const revision = inputCheckpoints.write(scope, req.body.put, req.body.drop, req.body.revision);
        res.json({ ok: true, revision });
      }
    } catch { res.status(503).json({ ok: false }); }
  });
  const analyticsService = createAnalyticsService({ dataDir });
  let cachedAppVersion: AppVersionInfo | null = null;
  // Launch denominators must carry the same installation identity as their
  // ready/result events. On a fresh install the renderer mints that identity
  // after the launch attempt has already been reported, so retain launch
  // events until it exists (or the user has explicitly opted out).
  const launchEventQueue = createIdentityGatedQueue<Parameters<typeof analyticsService.captureSafety>[0]>({
    limit: LAUNCH_EVENT_RETENTION_LIMIT,
    resolveIdentity: async () => {
      // An unreadable config can never yield an id, so deliver immediately
      // through captureSafety's fallback identity instead of holding.
      let appCfg: Awaited<ReturnType<typeof deps.readAppConfig>>;
      try { appCfg = await deps.readAppConfig(dataDir); } catch { return 'none'; }
      if (typeof appCfg.installationId === 'string' && appCfg.installationId) return 'ready';
      if (appCfg.telemetry?.metrics === false) return 'none';
      // Only a readable consent that is still on can produce an id later. An
      // explicit opt-out or a damaged/unreadable config never will, so those
      // deliver immediately instead of waiting on an identity that won't come.
      const consent = await readMetricsConsent(dataDir);
      return consent.status !== 'unavailable' && consent.metrics === true ? 'pending' : 'none';
    },
    deliver: (capture) => analyticsService.captureSafety(capture),
  });

  // PostHog runtime config.
  //
  // - `enabled` reflects ONLY the user's consent toggle (Privacy -> "Share
  //   usage data"). When false, posthog-js's full autocapture/$pageview/
  //   $autocapture pipeline must stay off.
  // - `key` and `host` are populated whenever the server has a build-time
  //   POSTHOG_KEY, regardless of consent, so safety/error tracking can run.
  // - Without a build-time key, every telemetry client remains a no-op.
  app.get('/api/analytics/config', async (_req, res) => {
    const baseline = readPublicConfigResponse();
    if (!baseline.enabled) {
      res.json(baseline);
      return;
    }
    try {
      const appCfg = await deps.readAppConfig(dataDir);
      const consentGranted = appCfg.telemetry?.metrics === true
        && (await readMetricsConsent(dataDir)).metrics;
      const installationId =
        typeof appCfg.installationId === 'string' && appCfg.installationId
          ? appCfg.installationId
          : null;
      res.json({
        enabled: consentGranted,
        env: baseline.env,
        key: baseline.key,
        host: baseline.host,
        tracert: baseline.tracert ?? null,
        installationId,
        inputAggregation: baseline.host && baseline.key && installationId
          ? await readInputAggregationTrial(dataDir, baseline.host, baseline.key) : null,
      });
    } catch {
      res.json({
        enabled: false,
        env: baseline.env,
        key: baseline.key,
        host: baseline.host,
        tracert: baseline.tracert ?? null,
        installationId: null,
        inputAggregation: null,
      });
    }
  });

  // Local stdio MCP needs the same anonymous install identity as the web UI,
  // including on a headless-first launch. This endpoint never returns the
  // PostHog key and never creates a plugin-specific identity. Explicit
  // telemetry opt-out is authoritative and yields no identity.
  app.post('/api/analytics/mcp/context', express.json({ limit: '1kb' }), async (_req, res) => {
    res.json(await resolveMcpAnalyticsContext(deps));
  });

  app.post('/api/analytics/mcp/event', express.json({ limit: '16kb' }), async (req, res) => {
    const body = (req.body ?? {}) as Partial<McpAnalyticsEventRequest>;
    const allowedEvents = new Set([
      'mcp_session_initialized',
      'mcp_tool_started',
      'mcp_tool_finished',
    ]);
    if (typeof body.event !== 'string' || !allowedEvents.has(body.event)) {
      res.status(400).json({ error: 'invalid MCP analytics event' });
      return;
    }
    if (
      typeof body.eventId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
        .test(body.eventId)
    ) {
      res.status(400).json({ error: 'invalid MCP analytics event id' });
      return;
    }
    const occurredAt =
      typeof body.occurredAt === 'string' ? new Date(body.occurredAt) : null;
    if (!occurredAt || !Number.isFinite(occurredAt.getTime())) {
      res.status(400).json({ error: 'invalid MCP analytics event time' });
      return;
    }
    const eventAgeMs = Date.now() - occurredAt.getTime();
    if (
      eventAgeMs < -5 * 60 * 1000
      || eventAgeMs > 24 * 60 * 60 * 1000
    ) {
      res.status(400).json({ error: 'MCP analytics event time is out of range' });
      return;
    }
    const context = await resolveTrustedMcpEventContext(
      deps,
      readAnalyticsContext(req),
    );
    if (!context) {
      res.status(400).json({ error: 'missing external MCP analytics context' });
      return;
    }
    let validatedProperties: Record<string, string | number | boolean>;
    try {
      validatedProperties = validateMcpAnalyticsEventProperties(
        body.event as McpAnalyticsEventRequest['event'],
        body.properties,
      );
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error
          ? error.message
          : 'invalid MCP analytics properties',
      });
      return;
    }
    const properties = {
      ...validatedProperties,
      occurred_at: occurredAt.toISOString(),
    };
    await analyticsService.capture({
      eventName: body.event,
      context,
      appVersion: (await appVersionPromise)?.version ?? UNKNOWN_APP_VERSION,
      properties,
      insertId: body.eventId,
    });
    res.json({ ok: true });
  });

  app.post('/api/observability/event', express.json({ limit: '64kb' }), async (req, res) => {
    const body = (req.body ?? {}) as Partial<ObservabilityEventRequest>;
    const eventName = typeof body.event === 'string' ? body.event.trim() : '';
    if (!eventName) {
      res.status(400).json({ error: 'missing or invalid `event` field' });
      return;
    }
    const properties =
      body.properties != null && typeof body.properties === 'object' && !Array.isArray(body.properties)
        ? (body.properties as Record<string, unknown>)
        : {};
    if (eventName === CLIENT_EXPERIENCE_DIAGNOSTIC_EVENT) {
      // Never falls through to consent-bypassing safety telemetry.
      const result = await acceptClientExperienceDiagnostic(deps, properties);
      res.status(!result.ok ? 400 : result.retryable ? 503 : 200).json(result);
      return;
    }
    const isFault = isProcessExitEventName(eventName)
      && !['clean-exit', 'recovery-attempt'].includes(String(processExitMetricFields(eventName, properties).reason));
    const incidentId = isFault ? deps.onHostFault?.(eventName, properties) : null;
    const metricCommon = buildClientTelemetryParams(properties, {
      eventId: randomUUID(), deviceId: null, appVersion: (await appVersionPromise)?.version ?? null,
      clientType: 'desktop', captureSource: 'desktop/observability', env: readTelemetryEnvironment(),
      platform: process.platform, arch: process.arch, reportedAt: new Date().toISOString(),
    });
    const metric = isClientMetricEventName(eventName)
      ? parseClientMetricEvent(eventName, {
        ...properties, ...metricCommon,
      }) : null;
    if (isClientMetricEventName(eventName) && !metric) {
      res.status(400).json({ error: 'invalid client metric properties' });
      return;
    }
    if (['client_launch_attempt', 'client_business_ready', 'client_launch_result'].includes(eventName) && metric && typeof metric.app_session_id === 'string') {
      getDaemonHealth()?.setLaunchContext({ app_session_id: metric.app_session_id as string, launch_attempt_id: metric.launch_attempt_id as string });
    }
    const appVersion = await appVersionPromise;
    const capture = {
      eventName,
      appVersion: appVersion?.version ?? UNKNOWN_APP_VERSION,
      properties: { ...(metric ?? properties), ...(incidentId ? { diagnostic_incident_id: incidentId } : {}) },
      ...(metric ? { insertId: metric.event_id as string } : typeof properties.event_id === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(properties.event_id) ? { insertId: properties.event_id } : {}),
    };
    if (metric && !isProcessExitEventName(eventName)) {
      // Every stability metric (launch, memory, ...) waits for the installation
      // identity so one first session never splits across device ids
      // (OPEND-4220 retest 2). Exit reports stay immediate: capture beats
      // attribution for the rare fault path.
      await launchEventQueue.submit(capture);
    } else {
      await launchEventQueue.flush();
      await analyticsService.captureSafety(capture);
    }
    res.json({ ok: true });
  });

  const disposeFatalHandlers = installFatalTelemetryHandlers({
    analyticsService,
    getAppVersion: () => cachedAppVersion,
    ...(deps.onHostFault ? { onHostFault: deps.onHostFault } : {}),
  });

  let lifecycleScanRunning = false;
  let telemetryDisposed = false;
  const scanUpdateLifecycle = async () => {
    if (telemetryDisposed || lifecycleScanRunning || cachedAppVersion == null) return;
    lifecycleScanRunning = true;
    try {
      await observeUpdateLifecycleStages({
        analytics: analyticsService, appVersion: cachedAppVersion.version,
        currentChannel: cachedAppVersion.channel, currentVersion: cachedAppVersion.version,
        dataRoot: dataDir, namespace: resolveInstallerObservationNamespace(deps.namespace),
      });
    } catch { /* Observability never gates daemon lifecycle. */ }
    finally { lifecycleScanRunning = false; }
  };
  const lifecycleTimer = setInterval(() => {
    void scanUpdateLifecycle();
    // Replays launch events retained while a fresh install had no identity.
    void launchEventQueue.flush();
  }, 10_000);
  lifecycleTimer.unref();
  const appVersionPromise = (async () => {
    try {
      cachedAppVersion = await readCurrentAppVersionInfo();
      void scanUpdateLifecycle();
      void observePendingInstallerApplyAttempts({
        analytics: analyticsService,
        appVersion: cachedAppVersion.version,
        currentChannel: cachedAppVersion.channel,
        currentVersion: cachedAppVersion.version,
        dataRoot: dataDir,
        logger: console,
        namespace: resolveInstallerObservationNamespace(deps.namespace),
      }).catch(() => {
        // Update-apply telemetry must not delay daemon version readiness.
      });
      return cachedAppVersion;
    } catch {
      // Telemetry is best-effort; appVersion is omitted when unavailable.
      return null;
    }
  })();

  const stockCollector = readPublicConfigResponse().enabled
    ? startStockTelemetryCollector({
        dataDir,
        send: async (journal, signal) => captureStockAnalyticsBatch({
          dataDir, events: journal.events,
          sessionId: journal.header.sessionId ?? journal.header.callId,
          context: journal.header.identity,
          appVersion: (await appVersionPromise)?.version ?? UNKNOWN_APP_VERSION,
          ...(signal ? { signal } : {}),
        }),
      })
    : { dispose: () => {}, flush: async () => {} };

  return {
    analyticsService,
    captureStabilityMetric: (capture) => launchEventQueue.submit(capture),
    flushStockTelemetry: stockCollector.flush,
    disposeFatalHandlers: () => {
      telemetryDisposed = true;
      clearInterval(lifecycleTimer);
      stockCollector.dispose();
      disposeFatalHandlers();
    },
    getCachedAppVersion: () => cachedAppVersion,
    resolveAppVersion: () => appVersionPromise,
    reportFeedback: (req) =>
      reportRunFeedbackFromDaemon({
        dataDir,
        ...req,
      }),
  };
}

const MCP_ANALYTICS_PROPERTY_KEYS = new Set([
  'mcp_session_id',
  'host_product',
  'external_plugin_id',
  'external_plugin_version',
  'distribution_mechanism',
  'publisher_class',
  'attribution_quality',
  'plugin_workflow_id',
  'tool_name',
  'tool_attempt_id',
  'attempt_number',
  'result',
  'duration_ms',
  'error_code',
  'failure_stage',
  'failure_source',
  'failure_category',
  'retryable',
  'user_action',
  'run_id',
  'project_id',
  'logical_request_digest',
  'logical_request_digest_version',
  'delivery_kind',
  'delivery_result',
  'deliverable_validation',
  'poll_state',
  'poll_attempt_count',
  'correlation_status',
  'artifact_type',
  'skipped_file_count',
  'truncated',
]);

const MCP_HOST_PRODUCTS = new Set([
  'codex_desktop',
  'codex_cli',
  'codex_unknown',
  'claude_code',
  'unknown',
]);
const MCP_ATTRIBUTION_QUALITIES = new Set([
  'self_reported',
  'session_correlated',
]);
const MCP_RESULTS = new Set(['success', 'failed', 'cancelled', 'blocked']);
const MCP_FAILURE_STAGES = new Set([
  'brief',
  'auth',
  'project',
  'bootstrap',
  'mcp_initialize',
  'run_accept',
  'runtime_preflight',
  'generation',
  'recharge_wait',
  'artifact_validation',
  'delivery',
  'finalize',
]);
const MCP_FAILURE_SOURCES = new Set([
  'codex_host',
  'local_mcp',
  'open_design_daemon',
  'runtime_cli',
  'vela_api',
  'model_provider',
  'artifact_store',
  'preview_delivery',
  'unknown',
]);
const MCP_FAILURE_CATEGORIES = new Set([
  'invalid_request',
  'availability',
  'invalid_output',
  'auth',
  'upstream',
  'unknown',
]);
const MCP_DELIVERY_KINDS = new Set([
  'preview_studio_reference',
  'artifact_context_bundle',
]);
const MCP_DELIVERY_RESULTS = new Set(['complete', 'partial', 'failed']);
const MCP_POLL_STATES = new Set(['non_terminal', 'terminal']);
const MCP_CORRELATION_STATUSES = new Set([
  'matched',
  'missing_workflow',
  'project_mismatch',
  'run_mismatch',
  'unknown',
]);
const MCP_DISTRIBUTION_MECHANISMS = new Set([
  'git_marketplace',
  'local_repo',
  'manual',
  'unknown',
]);
const MCP_PUBLISHER_CLASSES = new Set([
  'open_design_first_party',
  'third_party',
  'unknown',
]);
const CANONICAL_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const UUID_OR_ULID_PATTERN =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9A-HJKMNP-TV-Z]{26})$/iu;
const BOUNDED_TOKEN_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/u;
const ERROR_CODE_PATTERN = /^[A-Z0-9_]{1,64}$/u;
const SEMVER_PATTERN = /^[0-9]+(?:\.[0-9]+){2}(?:-[0-9A-Za-z.-]+)?$/u;
const DIGEST_PATTERN = /^[0-9a-f]{64}$/u;

function invalidMcpAnalytics(message: string): never {
  throw new Error(`invalid MCP analytics properties: ${message}`);
}

function requireMcpString(
  properties: Record<string, string | number | boolean>,
  key: string,
  pattern: RegExp = BOUNDED_TOKEN_PATTERN,
): string {
  const value = properties[key];
  if (typeof value !== 'string' || !pattern.test(value)) {
    invalidMcpAnalytics(`${key} is invalid`);
  }
  return value;
}

function requireMcpEnum(
  properties: Record<string, string | number | boolean>,
  key: string,
  values: Set<string>,
): string {
  const value = properties[key];
  if (typeof value !== 'string' || !values.has(value)) {
    invalidMcpAnalytics(`${key} is invalid`);
  }
  return value;
}

function validateOptionalMcpEnum(
  properties: Record<string, string | number | boolean>,
  key: string,
  values: Set<string>,
): void {
  if (properties[key] === undefined) return;
  requireMcpEnum(properties, key, values);
}

function validateOptionalNonNegativeInteger(
  properties: Record<string, string | number | boolean>,
  key: string,
  { minimum = 0, maximum = 1_000_000 } = {},
): void {
  const value = properties[key];
  if (value === undefined) return;
  if (
    typeof value !== 'number'
    || !Number.isInteger(value)
    || value < minimum
    || value > maximum
  ) {
    invalidMcpAnalytics(`${key} is invalid`);
  }
}

export function validateMcpAnalyticsEventProperties(
  event: McpAnalyticsEventRequest['event'],
  raw: unknown,
): Record<string, string | number | boolean> {
  const properties = sanitizeMcpAnalyticsProperties(raw);
  requireMcpString(properties, 'mcp_session_id', CANONICAL_UUID_PATTERN);
  requireMcpEnum(properties, 'host_product', MCP_HOST_PRODUCTS);
  validateOptionalMcpEnum(
    properties,
    'attribution_quality',
    MCP_ATTRIBUTION_QUALITIES,
  );
  validateOptionalMcpEnum(
    properties,
    'distribution_mechanism',
    MCP_DISTRIBUTION_MECHANISMS,
  );
  validateOptionalMcpEnum(
    properties,
    'publisher_class',
    MCP_PUBLISHER_CLASSES,
  );
  if (properties.external_plugin_id !== undefined) {
    if (properties.external_plugin_id !== OPEN_DESIGN_PLUGIN_ID) {
      invalidMcpAnalytics('external_plugin_id is invalid');
    }
    if (properties.external_plugin_version !== undefined) {
      requireMcpString(
        properties,
        'external_plugin_version',
        SEMVER_PATTERN,
      );
    }
    requireMcpEnum(
      properties,
      'attribution_quality',
      MCP_ATTRIBUTION_QUALITIES,
    );
  }
  if (properties.plugin_workflow_id !== undefined) {
    requireMcpString(
      properties,
      'plugin_workflow_id',
      UUID_OR_ULID_PATTERN,
    );
  }
  const hasDigest = properties.logical_request_digest !== undefined;
  const hasDigestVersion =
    properties.logical_request_digest_version !== undefined;
  if (hasDigest !== hasDigestVersion) {
    invalidMcpAnalytics('logical request digest fields must be paired');
  }
  if (hasDigest) {
    requireMcpString(
      properties,
      'logical_request_digest',
      DIGEST_PATTERN,
    );
    if (properties.logical_request_digest_version !== 1) {
      invalidMcpAnalytics('logical_request_digest_version is invalid');
    }
  }
  if (event === 'mcp_session_initialized') return properties;

  requireMcpString(properties, 'tool_name');
  requireMcpString(properties, 'tool_attempt_id', CANONICAL_UUID_PATTERN);
  validateOptionalNonNegativeInteger(properties, 'attempt_number', {
    minimum: 1,
  });
  if (properties.attempt_number === undefined) {
    invalidMcpAnalytics('attempt_number is required');
  }
  if (event === 'mcp_tool_started') return properties;

  requireMcpEnum(properties, 'result', MCP_RESULTS);
  const durationMs = properties.duration_ms;
  if (
    typeof durationMs !== 'number'
    || !Number.isFinite(durationMs)
    || durationMs < 0
    || durationMs > 24 * 60 * 60 * 1000
  ) {
    invalidMcpAnalytics('duration_ms is invalid');
  }
  if (properties.error_code !== undefined) {
    requireMcpString(properties, 'error_code', ERROR_CODE_PATTERN);
  }
  validateOptionalMcpEnum(properties, 'failure_stage', MCP_FAILURE_STAGES);
  validateOptionalMcpEnum(properties, 'failure_source', MCP_FAILURE_SOURCES);
  validateOptionalMcpEnum(
    properties,
    'failure_category',
    MCP_FAILURE_CATEGORIES,
  );
  validateOptionalMcpEnum(properties, 'delivery_kind', MCP_DELIVERY_KINDS);
  validateOptionalMcpEnum(properties, 'delivery_result', MCP_DELIVERY_RESULTS);
  validateOptionalMcpEnum(properties, 'poll_state', MCP_POLL_STATES);
  validateOptionalMcpEnum(
    properties,
    'correlation_status',
    MCP_CORRELATION_STATUSES,
  );
  validateOptionalNonNegativeInteger(properties, 'poll_attempt_count', {
    minimum: 1,
  });
  validateOptionalNonNegativeInteger(properties, 'skipped_file_count');
  if (properties.user_action !== undefined) {
    requireMcpString(properties, 'user_action');
  }
  return properties;
}

export function sanitizeMcpAnalyticsProperties(
  raw: unknown,
): Record<string, string | number | boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!MCP_ANALYTICS_PROPERTY_KEYS.has(key)) continue;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed && trimmed.length <= 256) out[key] = trimmed;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = value;
    } else if (typeof value === 'boolean') {
      out[key] = value;
    }
  }
  return out;
}

function installFatalTelemetryHandlers({
  analyticsService,
  getAppVersion,
  onHostFault,
}: {
  analyticsService: ReturnType<typeof createAnalyticsService>;
  getAppVersion: () => any;
  onHostFault?: (event: string, properties: Record<string, unknown>) => string | null;
}): () => void {
  const FATAL_FLUSH_TIMEOUT_MS = 1000;
  let fatalShuttingDown = false;
  const triggerFatalShutdown = (
    eventName: string,
    properties: Record<string, unknown>,
  ): void => {
    if (fatalShuttingDown) return;
    fatalShuttingDown = true;
    try {
      const incidentId = onHostFault?.(eventName, properties);
      if (incidentId) properties = { ...properties, diagnostic_incident_id: incidentId };
    } catch { /* local evidence registration must never delay fatal shutdown */ }
    const flushSequence = (async () => {
      try {
        await analyticsService.captureSafety({
          eventName,
          appVersion: getAppVersion()?.version ?? UNKNOWN_APP_VERSION,
          properties,
        });
      } catch {
        // capture must never block the exit path
      }
      await analyticsService.shutdown();
    })();
    void Promise.race([
      flushSequence,
      new Promise<void>((resolve) => {
        const handle = setTimeout(resolve, FATAL_FLUSH_TIMEOUT_MS);
        handle.unref?.();
      }),
    ]).finally(() => {
      process.exitCode = 1;
      process.exit(1);
    });
  };
  const onUncaughtException = (error: Error) => {
    triggerFatalShutdown('daemon_uncaught_exception', {
      error_message: error?.message ?? String(error),
      error_name: error?.name ?? 'Error',
      error_stack: typeof error?.stack === 'string' ? error.stack.slice(0, 8192) : undefined,
    });
  };
  const onUnhandledRejection = (reason: unknown) => {
    const asError = reason instanceof Error ? reason : null;
    triggerFatalShutdown('daemon_unhandled_rejection', {
      error_message: asError?.message ?? (typeof reason === 'string' ? reason : String(reason)),
      error_name: asError?.name ?? 'NonErrorRejection',
      error_stack: typeof asError?.stack === 'string' ? asError.stack.slice(0, 8192) : undefined,
    });
  };
  process.on('uncaughtException', onUncaughtException);
  process.on('unhandledRejection', onUnhandledRejection);
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    process.off('uncaughtException', onUncaughtException);
    process.off('unhandledRejection', onUnhandledRejection);
  };
}
