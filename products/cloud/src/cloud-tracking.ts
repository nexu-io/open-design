import { createHash } from 'node:crypto';
import { TracertNode, type FlushResult as TracertFlushResult } from '@powerformer/lens/plugins/tracert/node';
import {
  CLOUD_ALLOWED_STUDIO_EVENTS,
  CLOUD_V2_CLIENT_EVENTS,
  buildBrowserTracertConfig,
  buildBrowserTrackingRuntimeConfig,
  isClarityDisabledValue,
  isCloudFullTrackingEnabled,
  normalizeTracertEnvironment,
  parseClarityProjectId,
  type BrowserTracertConfig,
  type BrowserTrackingRuntimeConfig,
} from '../shared/tracking-runtime-config.ts';
import { stripServerOwnedClientFields, v2AttributionContext } from './tracking-client-fields.ts';
import {
  recordMediaGenerationFinished,
  recordTrackingV2Dropped,
  recordTrackingV2Event,
  recordTurnFinishedMetric,
} from './observability/metrics.ts';
import { APP_COMMIT as BUILD_APP_COMMIT } from '../shared/build-info.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';
import {
  TRACKING_V2_PRODUCT,
  TRACKING_V2_SCHEMA_VERSION,
  V2_CLIENT_EVENT_NAMES,
} from '../tracking/v2/enums.ts';
import type {
  V2ClientEventName,
  V2Env,
  V2EventName,
  V2Studio,
  V2Surface,
  V2WorkType,
  V2WorkspaceType,
} from '../tracking/v2/enums.ts';
import {
  V2_COMMON_FIELD_SPECS,
  V2_EVENT_SPECS,
  V2_FORBIDDEN_PROPERTY_KEYS,
  V2_UUID_RE,
  deterministicV2EventId,
  generateRandomUuid,
  normalizeWorkspaceType,
  sanitizeAppCommit,
  sanitizeSearchQuery,
  sanitizeV2CapabilityId,
  sanitizeV2EntityId,
  sanitizeV2Uuid,
  validateV2Event,
} from '../tracking/v2/contract.ts';
import type {
  V2EventRecord,
  V2ExportFinishedProps,
  V2FeedbackSubmittedProps,
  V2GenerationFinishedProps,
  V2ShareCreatedProps,
  V2ToolCallFinishedProps,
  V2TurnFinishedProps,
  V2TurnLabeledProps,
  V2WorkCreatedProps,
  V2WorkUsableReachedProps,
} from '../tracking/v2/contract.ts';
import type { V2AuthJourneyStageProps } from '../tracking/v2/auth-journey.ts';
import {
  InternalPrincipalsMatcher,
  ProdHostAllowlistGate,
  extractCoarseGeoFromHeaders,
  parseClientUserAgent,
  parseProdHostList,
  resolveTrackingEnvironmentGate,
  type UnknownHostSummary,
} from '../tracking/v2/ingest-helpers.ts';

export { sanitizeBrowserDeviceId, sanitizeEntryId, sanitizeHookId } from './cloud-tracking-identifiers.ts';
export {
  CLOUD_ALLOWED_STUDIO_EVENTS,
  CLOUD_V2_CLIENT_EVENTS,
  isCloudFullTrackingEnabled,
};

const MAX_BROWSER_BATCH_SIZE = 25;
const MAX_POSTHOG_QUEUE_SIZE = 1024;
const POSTHOG_BATCH_CHUNK_SIZE = 20;
const POSTHOG_FLUSH_INTERVAL_MS = 500;
const MAX_SEEN_EVENT_IDS = 4096;
const MAX_CLIENT_FUTURE_SKEW_MS = 60_000;
const MAX_CLIENT_PAST_SKEW_MS = 24 * 60 * 60 * 1000;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const CLIENT_EVENT_SET: ReadonlySet<string> = new Set(V2_CLIENT_EVENT_NAMES);
const CLIENT_ALLOWED_ENVELOPE_KEYS: ReadonlySet<string> = new Set([
  'event',
  'event_id',
  'event_name',
  'schema_version',
  'occurred_at',
  'emitter',
  'product',
  'surface',
  'app_version',
  'app_commit',
  'env',
  'test_run_id',
  'trace_id',
  'studio',
  'work_type',
  'device_id',
  'visit_id',
  'locale',
  'timezone',
  'utc_offset_minutes',
  'properties',
]);
const CLIENT_SPOOFED_IDENTITY_KEYS: ReadonlySet<string> = new Set([
  'app_user_id',
  'user_id',
  'account_id',
  'distinct_id',
  'amr_user_id',
  'workspace_id',
  'is_internal',
  'is_bot',
]);

export interface CloudTrackingRequestContext {
  readonly traceId?: string | null;
  readonly sessionId?: string | null;
  readonly anonymousId?: string | null;
}

export interface CloudTrackingOptions {
  readonly tracertFetch?: typeof fetch;
  readonly posthogFetch?: typeof fetch;
  readonly serviceEntrypoint?: 'api' | 'worker-media' | 'worker-render' | 'worker-channels';
  readonly internalPrincipals?: InternalPrincipalsMatcher;
  readonly prodHostAllowlist?: readonly string[];
  readonly onUnregisteredEnv?: (rawEnv: string) => void;
  readonly onInferredTestOrigin?: (hostname: string) => void;
  readonly onDroppedEvent?: (reason: string, detail?: unknown) => void;
  /** Optional provider returning active Lens request/job context (`traceId`, `sessionId`, `anonymousId`). */
  readonly getRequestContext?: () => CloudTrackingRequestContext | null | undefined;
}

export interface BrowserBatchContext {
  /** Trusted request marker, never read from the browser payload. */
  readonly isSynthetic?: boolean;
  /** AMR external account ID (`app_user_id`, or fallback auth userId). */
  readonly accountId?: string | null;
  /** AMR external workspace ID (`external_workspace_id`). NEVER local DB UUID. */
  readonly externalWorkspaceId?: string | null;
  readonly workspaceType?: V2WorkspaceType | string | null;
  readonly email?: string | null;
  readonly deviceId?: string | null;
  readonly userAgent?: string | null;
  readonly origin?: string | null;
  readonly host?: string | null;
  readonly headers?: Record<string, string | string[] | undefined>;
  readonly traceId?: string | null;
  readonly surface?: V2Surface;
  readonly doNotTrack?: boolean;
}

export interface V2ServerActorContext {
  /** Request-level bot detection only affects metrics. Server analytics always retain is_bot=false. */
  readonly isBot?: boolean;
  readonly accountId?: string | null;
  /** AMR external workspace ID (`external_workspace_id`). */
  readonly workspaceId?: string | null;
  readonly workspaceType?: V2WorkspaceType | string | null;
  readonly email?: string | null;
  readonly studio?: V2Studio | string | null;
  readonly workType?: V2WorkType | string | null;
  readonly surface?: V2Surface;
  readonly traceId?: string | null;
  readonly deviceId?: string | null;
  /** Irreversible anonymous session key for offline events (e.g. `turn_labeled` from cold archive without account_id). */
  readonly anonymousKey?: string | null;
  /**
   * Trusted synthetic patrol traffic marker. Internal only: never emitted as an event property and
   * excluded from Prometheus business-counter mirroring.
   */
  readonly isSynthetic?: boolean;
  /**
   * Non-PII internal-account marker persisted onto job payloads when the submitter matched the
   * internal principals matcher (including by email domain) but the job actor no longer carries email.
   * Never emitted as an event property; drives `is_internal` on the emitted event.
   */
  readonly isInternal?: boolean;
}

export interface V2EmitMeta {
  readonly occurredAt?: Date | string;
  readonly eventId?: string;
}

export { isCloudBrowserEventAllowed } from './cloud-tracking-policy.ts';

export function cloudTrackingLockReason(
  env: NodeJS.ProcessEnv = process.env,
): 'environment' | null {
  const telemetry = (runtimeEnv.with(env).get('telemetry') ?? '').toLowerCase();
  const dnt = (env.DO_NOT_TRACK ?? '').trim();
  return ['0', 'false', 'off'].includes(telemetry) || dnt === '1' ? 'environment' : null;
}

export type McpBillingTrackingEventName =
  | 'mcp_billing_wall_shown'
  | 'mcp_billing_link_clicked';

export interface McpBillingTrackingProps {
  readonly entry_id: string;
  readonly hook_id: string;
  readonly entry_source: string;
  readonly mcp_client: string;
  readonly placement_id: string;
  readonly target_kind: 'topup' | 'upgrade';
  readonly reason?: string;
  readonly amount_usd?: number;
  readonly plan?: string;
  readonly current_balance_usd?: number | null;
  readonly estimated_cost_usd?: number;
  readonly shortfall_usd?: number | null;
  readonly modality?: string;
  readonly studio?: string;
  readonly job_id?: string;
}

export interface CloudTrackingHandle {
  isEnabled(): boolean;
  isPosthogEnabled(): boolean;
  isTracertEnabled(): boolean;
  lockReason(): 'environment' | null;
  env(): V2Env;
  isExternalProductionAccount(accountId: string, email?: string | null): boolean;
  isInternalActor(input: {
    readonly accountId?: string | null;
    readonly deviceId?: string | null;
    readonly email?: string | null;
  }): boolean;
  browserConfig(): BrowserTrackingRuntimeConfig;
  setInternalPrincipalsMatcher(matcher: InternalPrincipalsMatcher): void;
  flushUnknownHostSummary(now?: Date): UnknownHostSummary;
  allowsBrowserOrigin(origin: string | null, options?: { recordMetric?: boolean }): boolean;
  acceptBrowserBatch(payload: unknown, context?: BrowserBatchContext): number;

  // OpenDesign Server v2 Emitters (8 events — direct replacement, no legacy methods)
  trackWorkCreated(actor: V2ServerActorContext, props: V2WorkCreatedProps, meta?: V2EmitMeta): boolean;
  trackAuthJourneyStage(actor: V2ServerActorContext, props: V2AuthJourneyStageProps, meta?: V2EmitMeta): boolean;
  trackWorkUsableReached(actor: V2ServerActorContext, props: V2WorkUsableReachedProps, meta?: V2EmitMeta): boolean;
  trackTurnFinished(actor: V2ServerActorContext, props: V2TurnFinishedProps, meta?: V2EmitMeta): boolean;
  trackToolCallFinished(actor: V2ServerActorContext, props: V2ToolCallFinishedProps, meta?: V2EmitMeta): boolean;
  trackGenerationFinished(actor: V2ServerActorContext, props: V2GenerationFinishedProps, meta?: V2EmitMeta): boolean;
  trackExportFinished(actor: V2ServerActorContext, props: V2ExportFinishedProps, meta?: V2EmitMeta): boolean;
  trackShareCreated(actor: V2ServerActorContext, props: V2ShareCreatedProps, meta?: V2EmitMeta): boolean;
  trackFeedbackSubmitted(actor: V2ServerActorContext, props: V2FeedbackSubmittedProps, meta?: V2EmitMeta): boolean;

  // OpenDesign Offline v2 Emitter (1 event — emitter='offline')
  trackTurnLabeled(
    actor: V2ServerActorContext,
    props: V2TurnLabeledProps,
    meta: { readonly occurredAt: Date | string },
  ): boolean;

  // MCP in-chat monetization funnel telemetry (exposure & signed-link click)
  trackMcpBillingEvent?(
    eventName: McpBillingTrackingEventName,
    actor: V2ServerActorContext,
    props: McpBillingTrackingProps,
  ): boolean;

  flush(options?: { timeoutMs?: number }): Promise<TracertFlushResult | null>;
  shutdown(options?: { timeoutMs?: number }): Promise<void>;
}

function disabledCloudTracking(
  reason: 'environment' | null,
  envValue: V2Env,
  appVersion: string,
  appCommit: string,
  clarityProjectId: string | null = null,
): CloudTrackingHandle {
  const hostGate = new ProdHostAllowlistGate();
  const browserRuntimeConfig = buildBrowserTrackingRuntimeConfig({
    posthogEnabled: false,
    allowlistEnabled: false,
    locked: true,
    reason: reason ?? 'cloud',
    tracert: null,
    ...(reason === null && clarityProjectId ? { clarityProjectId } : {}),
    protocol: 'v2',
    env: envValue,
    surface: 'cloud_web',
    appVersion,
    appCommit,
  });
  return {
    isEnabled: () => false,
    isPosthogEnabled: () => false,
    isTracertEnabled: () => false,
    lockReason: () => reason,
    env: () => envValue,
    isExternalProductionAccount: () => false,
    isInternalActor: () => false,
    browserConfig: () => browserRuntimeConfig,
    setInternalPrincipalsMatcher: () => {},
    flushUnknownHostSummary: (now?: Date) => hostGate.flushDailySummary(now),
    allowsBrowserOrigin: () => false,
    acceptBrowserBatch: () => 0,
    trackWorkCreated: () => false,
    trackAuthJourneyStage: () => false,
    trackWorkUsableReached: () => false,
    trackTurnFinished: () => false,
    trackToolCallFinished: () => false,
    trackGenerationFinished: () => false,
    trackExportFinished: () => false,
    trackShareCreated: () => false,
    trackFeedbackSubmitted: () => false,
    trackTurnLabeled: () => false,
    trackMcpBillingEvent: () => false,
    flush: async () => null,
    shutdown: async () => {},
  };
}

function isValidPosthogHost(rawHost: string): boolean {
  if (!rawHost) return false;
  try {
    const parsed = new URL(rawHost);
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
    if (parsed.pathname !== '/' && parsed.pathname !== '') return false;
    const isHttps = parsed.protocol === 'https:';
    const isLoopbackHttp =
      parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
    return isHttps || isLoopbackHttp;
  } catch {
    return false;
  }
}

function resolveNodeTracertEndpoint(
  endpoint: string | undefined,
  env: NodeJS.ProcessEnv,
): string | undefined | null {
  if (!endpoint) return undefined;
  if (!endpoint.startsWith('/')) return endpoint;
  const rawOrigin = runtimeEnv.with(env).get('publicOrigin') ?? '';
  if (!rawOrigin) return null;
  try {
    const origin = new URL(rawOrigin);
    const isHttps = origin.protocol === 'https:';
    const isLoopbackHttp =
      origin.protocol === 'http:' && LOOPBACK_HOSTS.has(origin.hostname.toLowerCase());
    if (!isHttps && !isLoopbackHttp) return null;
    return new URL(endpoint, origin.origin).toString();
  } catch {
    return null;
  }
}

function toIsoTimestamp(value: Date | string | undefined, fallback: Date): string {
  if (!value) return fallback.toISOString();
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : fallback.toISOString();
}

/**
 * Clamps skewed or invalid browser-supplied `occurred_at` timestamps to `receivedAt`.
 * Preserves valid client timestamps within `[-24h, +60s]` of `receivedAt` so intra-batch
 * ordering and legitimate offline-retry batches remain intact.
 */
export function clampClientOccurredAt(raw: string | undefined, receivedAt: Date): string {
  const receivedIso = receivedAt.toISOString();
  if (!raw) return receivedIso;
  const parsed = new Date(raw);
  const ts = parsed.getTime();
  if (!Number.isFinite(ts)) return receivedIso;
  const receivedMs = receivedAt.getTime();
  if (ts > receivedMs + MAX_CLIENT_FUTURE_SKEW_MS || ts < receivedMs - MAX_CLIENT_PAST_SKEW_MS) {
    return receivedIso;
  }
  return parsed.toISOString();
}

function stripUndefined(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/**
 * Direct-replacement OpenDesign Tracking v2 cloud collector & server/offline emitter.
 *
 * Guarantees:
 * - Strict 3-state env (production | test | development) via 3 Environment Leak Gates
 * - Fixed `product = 'opendesign'`, `schema_version = 2`
 * - Zero legacy v1 cloud events accepted or emitted (no dual-run)
 * - Strict cross-emitter isolation (server/offline never parse UA/IP/GeoIP, `is_bot = false`, `$geoip_disable = true`)
 * - Preserves array<enum> properties natively (`tool_sequence`, `attachment_kinds`, `reason_tags`)
 * - Deterministic `event_id` for every business/process/milestone/offline event
 */
export function resolveCloudTrackingAppCommit(
  env: NodeJS.ProcessEnv = process.env,
  fallbackCommit: string | null = BUILD_APP_COMMIT ?? null,
): string {
  const explicit = [
    env.APP_COMMIT,
    env.GIT_COMMIT,
    env.GIT_SHA,
    env.SOURCE_SHA,
    env.ORBIT_SOURCE_SHA,
    env.VERCEL_GIT_COMMIT_SHA,
  ]
    .map((value) => (typeof value === 'string' ? value.trim() : ''))
    .find((value) => value.length > 0);
  return sanitizeAppCommit(explicit ?? fallbackCommit ?? undefined);
}

export function createCloudTracking(
  appVersion: string,
  env: NodeJS.ProcessEnv = process.env,
  options: CloudTrackingOptions = {},
): CloudTrackingHandle {
  const appCommit = resolveCloudTrackingAppCommit(env);
  const lockReason = cloudTrackingLockReason(env);
  if (lockReason !== null) {
    return disabledCloudTracking(lockReason, 'development', appVersion, appCommit);
  }

  const vars = runtimeEnv.with(env);
  const testing =
    Boolean(env.NODE_TEST_CONTEXT) || (env.NODE_ENV ?? '').trim().toLowerCase() === 'test';
  const rawTestRunId = sanitizeV2Uuid(vars.get('trackingTestRunId'));

  // Silent during automated unit tests unless an explicit test_run_id is supplied.
  if (testing && !rawTestRunId) {
    return disabledCloudTracking(null, 'test', appVersion, appCommit);
  }

  const flag = (vars.get('trackingEnabled') ?? '').toLowerCase();
  const token = vars.get('posthogToken') || vars.get('posthogKey') || '';
  const host = (
    vars.isSet('posthogHost') ? (vars.raw('posthogHost') ?? '') : 'https://us.i.posthog.com'
  ).trim();
  const posthogRequested =
    (flag === '1' || flag === 'true') && /^phc_[A-Za-z0-9_]+$/.test(token) && isValidPosthogHost(host);
  const tracertRequested = Boolean(vars.raw('tracertSpmA')?.trim());
  const rawClarityProjectId = env.PUBLIC_CLARITY_PROJECT_ID;
  const clarityExplicitlyDisabled = isClarityDisabledValue(rawClarityProjectId);
  const explicitClarityProjectId = clarityExplicitlyDisabled
    ? null
    : parseClarityProjectId(rawClarityProjectId);

  const prodHostAllowlist = options.prodHostAllowlist ?? parseProdHostList(env.APP_TRACKING_PROD_HOSTS);

  const envGate = resolveTrackingEnvironmentGate({
    rawTrackingEnv: vars.raw('trackingEnv'),
    nodeEnv: env.NODE_ENV,
    publicOrigin: vars.raw('publicOrigin'),
    prodHostAllowlist,
    hasAnySinkConfigured: posthogRequested || tracertRequested || Boolean(explicitClarityProjectId),
    activeApiKey: posthogRequested ? token : undefined,
    prodApiKey: env.APP_TRACKING_PROD_API_KEY,
    nonProdApiKey: env.APP_TRACKING_NONPROD_API_KEY,
    onUnregisteredEnv: (rawEnv) => {
      options.onUnregisteredEnv?.(rawEnv);
      if (!options.onUnregisteredEnv) {
        console.error(`[tracking-v2] ALERT: unregistered APP_TRACKING_ENV="${rawEnv}"`);
      }
    },
    onInferredTestOrigin: (hostname) => {
      options.onInferredTestOrigin?.(hostname);
      if (!options.onInferredTestOrigin) {
        console.warn(
          `[tracking-v2] WARNING: APP_TRACKING_ENV is unset in a production container and APP_PUBLIC_ORIGIN host "${hostname}" ` +
            'is not an allowlisted production host; inferring env="test". Add it to APP_TRACKING_PROD_HOSTS ' +
            'or set APP_TRACKING_ENV=production if this is a custom production domain.',
        );
      }
    },
  });

  if (envGate.startupError || !envGate.enabled) {
    return disabledCloudTracking(null, envGate.env, appVersion, appCommit);
  }

  const trackingEnv: V2Env = envGate.env;
  const clarityProjectId = clarityExplicitlyDisabled ? null : explicitClarityProjectId;
  const effectiveTestRunId = trackingEnv === 'test' ? rawTestRunId : undefined;

  const rawScopeId = vars.get('product')?.trim();
  const tracertConfig: BrowserTracertConfig | null = buildBrowserTracertConfig({
    spmA: vars.raw('tracertSpmA'),
    endpoint: vars.raw('tracertEndpoint'),
    environment: normalizeTracertEnvironment(trackingEnv, trackingEnv === 'production' ? 'prod' : 'test'),
    appVersion,
    ...(rawScopeId ? { scopeId: rawScopeId } : {}),
  });

  let tracertNode: TracertNode | null = null;
  if (tracertConfig) {
    const nodeEndpoint = resolveNodeTracertEndpoint(tracertConfig.endpoint, env);
    if (nodeEndpoint !== null) {
      try {
        tracertNode = new TracertNode({
          spmA: tracertConfig.spmA,
          ...(nodeEndpoint ? { endpoint: nodeEndpoint } : {}),
          environment: tracertConfig.environment,
          appVersion: tracertConfig.appVersion ?? appVersion,
          defaultProperties: {
            product: TRACKING_V2_PRODUCT,
            schema_version: TRACKING_V2_SCHEMA_VERSION,
            env: trackingEnv,
          },
          ...(options.tracertFetch ? { fetch: options.tracertFetch } : {}),
        });
      } catch {
        tracertNode = null;
      }
    }
  }

  const posthogReady = posthogRequested;
  if (!posthogReady && !tracertConfig) {
    return disabledCloudTracking(null, trackingEnv, appVersion, appCommit, clarityProjectId);
  }

  const posthogFetch = options.posthogFetch ?? globalThis.fetch;
  const posthogUrl = `${host.replace(/\/+$/, '')}/batch/`;
  const hostGate = new ProdHostAllowlistGate(prodHostAllowlist);

  let principalsMatcher = options.internalPrincipals ?? new InternalPrincipalsMatcher();
  if (!options.internalPrincipals) {
    principalsMatcher.addSeedFromEnv(env);
  }

  const isActive = () => cloudTrackingLockReason(env) === null;
  const isPosthogActive = () => posthogReady && isActive();
  const isTracertActive = () => Boolean(tracertConfig) && isActive();

  const posthogQueue: V2EventRecord[] = [];
  const seenEventIds = new Set<string>();
  let flushTimer: ReturnType<typeof setInterval> | null = null;
  let flushInFlight: Promise<void> | null = null;

  const rememberSeen = (eventId: string): boolean => {
    if (seenEventIds.has(eventId)) return false;
    seenEventIds.add(eventId);
    if (seenEventIds.size > MAX_SEEN_EVENT_IDS) {
      const oldest = seenEventIds.values().next().value;
      if (oldest !== undefined) seenEventIds.delete(oldest);
    }
    return true;
  };

  async function flushPosthogOnce(): Promise<void> {
    if (!posthogReady || posthogQueue.length === 0) return;
    const chunk = posthogQueue.splice(0, POSTHOG_BATCH_CHUNK_SIZE);
    const body = JSON.stringify({
      api_key: token,
      batch: chunk.map((record) => ({
        uuid: record.event_id,
        event: record.event_name,
        distinct_id: record.distinct_id,
        timestamp: record.occurred_at,
        properties: {
          ...record,
          // Provide PostHog's ingestion deduplication key across 5xx requeues and multi-pod retries.
          $insert_id: record.event_id,
          // Always disable PostHog IP GeoIP resolution on server-forwarded batches so the
          // datacenter egress IP never overwrites edge-header geo (client) or nulls (server/offline).
          $geoip_disable: true,
        },
      })),
    });

    try {
      const response = await posthogFetch(posthogUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      });
      if (!response.ok && response.status >= 500) {
        // Best-effort single requeue on transient 5xx if buffer has room
        if (posthogQueue.length + chunk.length <= MAX_POSTHOG_QUEUE_SIZE) {
          posthogQueue.unshift(...chunk);
        }
      }
    } catch {
      // Telemetry failures must never disrupt request or worker execution.
    }
  }

  async function drainPosthog(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + Math.max(0, timeoutMs);
    while (posthogQueue.length > 0 && Date.now() < deadline) {
      const remaining = Math.max(1, deadline - Date.now());
      let timer: ReturnType<typeof setTimeout> | undefined;
      const task = flushInFlight ?? (flushInFlight = flushPosthogOnce().finally(() => {
        flushInFlight = null;
      }));
      const outcome = await Promise.race([
        task.then(() => 'done' as const),
        new Promise<'timeout'>((resolve) => {
          timer = setTimeout(() => resolve('timeout'), remaining);
          timer.unref?.();
        }),
      ]);
      if (timer) clearTimeout(timer);
      if (outcome === 'timeout') break;
    }
  }

  if (posthogReady) {
    flushTimer = setInterval(() => {
      if (posthogQueue.length > 0 && !flushInFlight) {
        flushInFlight = flushPosthogOnce().finally(() => {
          flushInFlight = null;
        });
      }
    }, POSTHOG_FLUSH_INTERVAL_MS);
    flushTimer.unref?.();
  }

  function reportDrop(
    reason: string,
    detail: { eventName?: string; event?: string; [key: string]: unknown },
    recordMetric = true,
  ) {
    if (recordMetric) recordTrackingV2Dropped({ reason, eventName: detail.eventName ?? detail.event });
    options.onDroppedEvent?.(reason, detail);
  }

  function enqueueValidated(record: V2EventRecord): boolean {
    if (!isActive()) return false;
    const validation = validateV2Event(record as unknown as Record<string, unknown>);
    if (!validation.ok) {
      reportDrop('validation_failed', {
        event: record.event_name,
        errors: validation.errors,
      });
      return false;
    }
    if (!rememberSeen(record.event_id)) {
      return false;
    }

    if (isPosthogActive()) {
      if (posthogQueue.length >= MAX_POSTHOG_QUEUE_SIZE) {
        posthogQueue.shift();
      }
      posthogQueue.push(record);
    }

    if (isTracertActive() && tracertNode) {
      try {
        const reqCtx = options.getRequestContext?.();
        const tracertProps: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(record)) {
          if (v !== null && v !== undefined) {
            tracertProps[k] = v;
          }
        }
        tracertNode.capture({
          event: record.event_name,
          uuid: record.event_id,
          timestamp: new Date(record.occurred_at),
          identity: {
            ...(record.account_id ? { userId: record.account_id } : { anonymousId: record.distinct_id }),
            ...(reqCtx?.sessionId ? { sessionId: reqCtx.sessionId } : {}),
            ...(record.account_id && reqCtx?.anonymousId ? { anonymousId: reqCtx.anonymousId } : {}),
          },
          properties: tracertProps as Record<string, string | number | boolean | string[]>,
        });
      } catch {
        recordTrackingV2Dropped({ reason: 'tracert_capture_error', eventName: record.event_name });
      }
    }

    return true;
  }

  function emitServerOrOfflineEvent<K extends V2EventName>(
    emitter: 'server' | 'offline',
    eventName: K,
    eventId: string,
    actor: V2ServerActorContext,
    props: Record<string, unknown>,
    meta?: V2EmitMeta,
    allowServerAnonymousKey = false,
  ): boolean {
    if (!isActive()) return false;
    const spec = V2_EVENT_SPECS[eventName];
    if (!spec || spec.owner === 'amr_server' || spec.emitter !== emitter) {
      reportDrop('invalid_emitter_or_owner', { eventName, emitter });
      return false;
    }

    const now = new Date();
    const accountId = sanitizeV2EntityId(actor.accountId) ?? null;
    const workspaceId = sanitizeV2EntityId(actor.workspaceId) ?? null;
    const deviceId = sanitizeV2Uuid(actor.deviceId) ?? null;
    const anonymousKey = (emitter === 'offline' || allowServerAnonymousKey)
      ? sanitizeV2EntityId(actor.anonymousKey) ?? null
      : null;
    const distinctId = accountId ?? deviceId ?? anonymousKey;
    if (!distinctId) {
      reportDrop('missing_distinct_id', { eventName });
      return false;
    }

    const activeReqCtx = options.getRequestContext?.();
    const traceId =
      sanitizeV2EntityId(actor.traceId) ??
      sanitizeV2EntityId(activeReqCtx?.traceId) ??
      (spec.requireTraceId ? generateRandomUuid() : undefined);
    const workspaceType: V2WorkspaceType = accountId
      ? normalizeWorkspaceType(actor.workspaceType ?? 'personal')
      : emitter === 'offline' && actor.workspaceType
        ? normalizeWorkspaceType(actor.workspaceType)
        : 'none';

    const record = stripUndefined({
      // Meta
      event_id: meta?.eventId && V2_UUID_RE.test(meta.eventId) ? meta.eventId : eventId,
      event_name: eventName,
      schema_version: TRACKING_V2_SCHEMA_VERSION,
      occurred_at: toIsoTimestamp(meta?.occurredAt, now),
      received_at: now.toISOString(),
      emitter,
      product: TRACKING_V2_PRODUCT,
      surface: actor.surface ?? 'cloud_web',
      app_version: appVersion,
      app_commit: appCommit,
      env: trackingEnv,
      ...(effectiveTestRunId ? { test_run_id: effectiveTestRunId } : {}),
      ...(traceId ? { trace_id: traceId } : {}),
      // Identity
      account_id: accountId,
      workspace_id: workspaceId,
      workspace_type: workspaceType,
      distinct_id: distinctId,
      is_internal:
        actor.isInternal === true ||
        principalsMatcher.isInternal({
          accountId,
          deviceId,
          email: actor.email ?? null,
        }),
      is_bot: false,
      // Context
      ...v2AttributionContext(eventName, actor.studio, actor.workType, props),
      // Client context — strictly null on server/offline events!
      device_id: deviceId,
      visit_id: null,
      locale: null,
      timezone: null,
      utc_offset_minutes: null,
      country: null,
      region: null,
      device_type: null,
      os: null,
      browser: null,
      // Private properties
      ...props,
    }) as unknown as V2EventRecord;

    const accepted = enqueueValidated(record);
    if (accepted) mirrorAcceptedEvent(record, actor);
    return accepted;
  }

  function mirrorAcceptedEvent(record: V2EventRecord, actor: Pick<V2ServerActorContext, 'isBot' | 'isSynthetic'>): void {
    if (record.is_internal || record.is_bot || actor.isBot || actor.isSynthetic === true) return;
    // Lost reconciliation events can be replayed after dedup cache eviction or a restart.
    if ('outcome' in record && record.outcome === 'lost') return;

    const { event_name: eventName, emitter, surface } = record;
    recordTrackingV2Event({ eventName, emitter, surface });
    const rec = record as unknown as Record<string, unknown>;
    if (eventName === 'generation_finished') {
      recordMediaGenerationFinished({
        surface: typeof rec.surface === 'string' ? rec.surface : undefined,
        modality: typeof rec.modality === 'string' ? rec.modality : undefined,
        outcome: typeof rec.outcome === 'string' ? rec.outcome : undefined,
        failureStage: typeof rec.failure_stage === 'string' ? rec.failure_stage : undefined,
        failureCode: typeof rec.failure_code === 'string' ? rec.failure_code : undefined,
        failureCategory: typeof rec.failure_category === 'string' ? rec.failure_category : undefined,
      });
    } else if (eventName === 'turn_finished') {
      recordTurnFinishedMetric({
        surface: typeof rec.surface === 'string' ? rec.surface : undefined,
        studio: typeof rec.studio === 'string' ? rec.studio : undefined,
        outcome: typeof rec.outcome === 'string' ? rec.outcome : undefined,
        failureCode: typeof rec.failure_code === 'string' ? rec.failure_code : undefined,
        durationMs: typeof rec.duration_ms === 'number' ? rec.duration_ms : undefined,
      });
    }
  }

  function allowsBrowserOrigin(origin: string | null, { recordMetric = true } = {}): boolean {
    const hostCheck = hostGate.checkClientHost(trackingEnv, origin);
    if (!hostCheck.allowed) {
      reportDrop('prod_host_not_allowlisted', { host: hostCheck.hostname }, recordMetric);
    }
    return hostCheck.allowed;
  }

  return {
    isEnabled: isActive,
    isPosthogEnabled: isPosthogActive,
    isTracertEnabled: isTracertActive,
    lockReason: () => cloudTrackingLockReason(env),
    env: () => trackingEnv,
    isExternalProductionAccount(accountId, email) {
      return trackingEnv === 'production' && isActive() && Boolean(sanitizeV2EntityId(accountId))
        && !principalsMatcher.isInternal({ accountId, email });
    },
    isInternalActor(input) {
      return principalsMatcher.isInternal({
        accountId: input.accountId ?? null,
        deviceId: input.deviceId ?? null,
        email: input.email ?? null,
      });
    },
    browserConfig() {
      const currentLock = cloudTrackingLockReason(env);
      if (currentLock !== null) {
        return buildBrowserTrackingRuntimeConfig({
          posthogEnabled: false,
          allowlistEnabled: false,
          locked: true,
          reason: currentLock,
          tracert: null,
          protocol: 'v2',
          env: trackingEnv,
          surface: 'cloud_web',
          appVersion,
          appCommit,
        });
      }
      return buildBrowserTrackingRuntimeConfig({
        posthogEnabled: posthogReady,
        allowlistEnabled: true,
        locked: true,
        reason: 'cloud',
        tracert: tracertConfig,
        ...(clarityProjectId ? { clarityProjectId } : {}),
        protocol: 'v2',
        env: trackingEnv,
        surface: 'cloud_web',
        appVersion,
        appCommit,
        ...(effectiveTestRunId ? { testRunId: effectiveTestRunId } : {}),
      });
    },
    setInternalPrincipalsMatcher(matcher: InternalPrincipalsMatcher) {
      principalsMatcher = matcher;
    },
    flushUnknownHostSummary(now?: Date): UnknownHostSummary {
      return hostGate.flushDailySummary(now);
    },
    allowsBrowserOrigin,
    acceptBrowserBatch(payload: unknown, context: BrowserBatchContext = {}): number {
      if (!isPosthogActive() && !(isTracertActive() && tracertNode)) return 0;
      if (context.doNotTrack || !allowsBrowserOrigin(context.origin ?? context.host ?? null)) return 0;

      const rawItems =
        payload && typeof payload === 'object' && Array.isArray((payload as { events?: unknown }).events)
          ? (payload as { events: unknown[] }).events
          : Array.isArray(payload)
            ? payload
            : [];

      if (rawItems.length === 0) return 0;

      const now = new Date();
      const uaInfo = parseClientUserAgent(context.userAgent);
      const geo = context.headers ? extractCoarseGeoFromHeaders(context.headers) : { country: null, region: null };
      const accountId = sanitizeV2EntityId(context.accountId) ?? null;
      const workspaceId = accountId ? (sanitizeV2EntityId(context.externalWorkspaceId) ?? null) : null;
      const workspaceType: V2WorkspaceType = accountId
        ? normalizeWorkspaceType(context.workspaceType ?? 'personal')
        : 'none';

      let accepted = 0;
      for (const raw of rawItems.slice(0, MAX_BROWSER_BATCH_SIZE)) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const rawItem = raw as Record<string, unknown>;

        // Support flat v2 envelope or `{ event_name, properties }` client packet shape
        const eventName =
          typeof rawItem.event_name === 'string'
            ? rawItem.event_name
            : typeof rawItem.event === 'string'
              ? rawItem.event
              : '';
        if (!CLIENT_EVENT_SET.has(eventName)) {
          reportDrop('non_v2_client_event', { eventName });
          continue;
        }
        const spec = V2_EVENT_SPECS[eventName as V2ClientEventName];

        // `attribution_scope` is server-owned: strip a client-supplied value (so the platform marker
        // cannot be forged) but keep the event, and record which event and client version sent it.
        const { item, nestedProps } = stripServerOwnedClientFields(rawItem, eventName);

        // Fail-closed privacy & identity anti-spoofing guard: reject any client event
        // claiming server-authoritative identity keys or forbidden/unknown private keys.
        const spoofedIdentityKey =
          Object.keys(item).find((k) => CLIENT_SPOOFED_IDENTITY_KEYS.has(k)) ??
          (nestedProps ? Object.keys(nestedProps).find((k) => CLIENT_SPOOFED_IDENTITY_KEYS.has(k)) : undefined);
        if (spoofedIdentityKey) {
          reportDrop('client_spoofed_identity_key', { eventName, key: spoofedIdentityKey });
          continue;
        }
        const forbiddenKey =
          Object.keys(item).find((k) => V2_FORBIDDEN_PROPERTY_KEYS.has(k)) ??
          (nestedProps ? Object.keys(nestedProps).find((k) => V2_FORBIDDEN_PROPERTY_KEYS.has(k)) : undefined);
        if (forbiddenKey) {
          reportDrop('forbidden_property_key', { eventName, key: forbiddenKey });
          continue;
        }
        if (nestedProps) {
          const unknownNestedKey = Object.keys(nestedProps).find((k) => !(k in spec.fields));
          if (unknownNestedKey) {
            reportDrop('unknown_private_property_key', { eventName, key: unknownNestedKey });
            continue;
          }
          const unknownEnvelopeKey = Object.keys(item).find((k) => !CLIENT_ALLOWED_ENVELOPE_KEYS.has(k));
          if (unknownEnvelopeKey) {
            reportDrop('unknown_envelope_property_key', { eventName, key: unknownEnvelopeKey });
            continue;
          }
        } else {
          const unknownFlatKey = Object.keys(item).find(
            (k) => !CLIENT_ALLOWED_ENVELOPE_KEYS.has(k) && !(k in spec.fields),
          );
          if (unknownFlatKey) {
            reportDrop('unknown_property_key', { eventName, key: unknownFlatKey });
            continue;
          }
        }

        // Extract only declared private fields for this event
        const privateProps: Record<string, unknown> = {};
        for (const fieldKey of Object.keys(spec.fields)) {
          const val = nestedProps && fieldKey in nestedProps ? nestedProps[fieldKey] : item[fieldKey];
          if (val !== undefined) {
            if (eventName === 'search_finished' && fieldKey === 'query_text' && typeof val === 'string') {
              privateProps[fieldKey] = sanitizeSearchQuery(val);
            } else {
              privateProps[fieldKey] = val;
            }
          }
        }

        const batchDeviceId =
          payload && typeof payload === 'object' && !Array.isArray(payload) && typeof (payload as { device_id?: unknown }).device_id === 'string'
            ? (payload as { device_id: string }).device_id
            : undefined;
        const deviceId =
          sanitizeV2Uuid(typeof item.device_id === 'string' ? item.device_id : undefined) ??
          sanitizeV2Uuid(context.deviceId) ??
          sanitizeV2Uuid(batchDeviceId);
        const visitId = sanitizeV2Uuid(typeof item.visit_id === 'string' ? item.visit_id : undefined);
        if (!deviceId || !visitId) {
          reportDrop('missing_client_device_or_visit_id', { eventName });
          continue;
        }

        const distinctId = accountId ?? deviceId;
        let eventId = sanitizeV2Uuid(typeof item.event_id === 'string' ? item.event_id : undefined);
        if (!eventId) {
          if (eventName === 'search_finished' && typeof privateProps.search_id === 'string') {
            eventId = deterministicV2EventId('search_finished', privateProps.search_id);
          } else if (eventName === 'work_load_finished' && typeof privateProps.load_id === 'string') {
            eventId = deterministicV2EventId('work_load_finished', privateProps.load_id);
          } else {
            eventId = generateRandomUuid();
          }
        }

        const rawLocale = typeof item.locale === 'string' && item.locale.trim().length <= 32 ? item.locale.trim() : null;
        const rawTimezone = typeof item.timezone === 'string' && item.timezone.trim().length <= 64 ? item.timezone.trim() : null;
        const rawOffset =
          typeof item.utc_offset_minutes === 'number' &&
          Number.isInteger(item.utc_offset_minutes) &&
          item.utc_offset_minutes >= -720 &&
          item.utc_offset_minutes <= 840
            ? item.utc_offset_minutes
            : null;
        const clientTraceId =
          sanitizeV2EntityId(typeof item.trace_id === 'string' ? item.trace_id : undefined) ??
          sanitizeV2EntityId(context.traceId);
        const clientTestRunId =
          trackingEnv === 'test'
            ? (sanitizeV2Uuid(typeof item.test_run_id === 'string' ? item.test_run_id : undefined) ??
              effectiveTestRunId)
            : undefined;
        const clientAppVersion =
          typeof item.app_version === 'string' && item.app_version.trim() && item.app_version.trim().length <= 128
            ? item.app_version.trim()
            : appVersion;
        const rawClientAppCommit =
          typeof item.app_commit === 'string' ? sanitizeAppCommit(item.app_commit) : '0000000';
        const clientAppCommit = rawClientAppCommit !== '0000000' ? rawClientAppCommit : appCommit;

        const record = stripUndefined({
          event_id: eventId,
          event_name: eventName,
          schema_version: TRACKING_V2_SCHEMA_VERSION,
          occurred_at: clampClientOccurredAt(
            typeof item.occurred_at === 'string' ? item.occurred_at : undefined,
            now,
          ),
          received_at: now.toISOString(),
          emitter: 'client',
          product: TRACKING_V2_PRODUCT,
          surface: context.surface ?? 'cloud_web',
          app_version: clientAppVersion,
          app_commit: clientAppCommit,
          env: trackingEnv,
          ...(clientTestRunId ? { test_run_id: clientTestRunId } : {}),
          ...(clientTraceId ? { trace_id: clientTraceId } : {}),
          account_id: accountId,
          workspace_id: workspaceId,
          workspace_type: workspaceType,
          distinct_id: distinctId,
          is_internal: principalsMatcher.isInternal({
            accountId,
            deviceId,
            email: context.email ?? null,
          }),
          is_bot: uaInfo.isBot,
          ...v2AttributionContext(eventName, item.studio, item.work_type, privateProps),
          device_id: deviceId,
          visit_id: visitId,
          locale: rawLocale,
          timezone: rawTimezone,
          utc_offset_minutes: rawOffset,
          country: geo.country,
          region: geo.region,
          device_type: uaInfo.deviceType,
          os: uaInfo.os,
          browser: uaInfo.browser,
          ...privateProps,
        }) as unknown as V2EventRecord;

        // Guarantee no unexpected common keys were overwritten by client payload
        for (const key of Object.keys(V2_COMMON_FIELD_SPECS)) {
          if (key === 'test_run_id' || key === 'trace_id' || key === 'attribution_scope') continue;
          if (!(key in record)) {
            (record as unknown as Record<string, unknown>)[key] = null;
          }
        }

        if (enqueueValidated(record)) {
          mirrorAcceptedEvent(record, context);
          accepted += 1;
        }
      }

      return accepted;
    },

    trackWorkCreated(actor, props, meta) {
      return emitServerOrOfflineEvent(
        'server',
        'work_created',
        deterministicV2EventId('work_created', props.work_id),
        actor,
        props as unknown as Record<string, unknown>,
        meta,
      );
    },
    trackAuthJourneyStage(actor, props, meta) {
      return emitServerOrOfflineEvent(
        'server',
        'auth_journey_stage_reached',
        deterministicV2EventId('auth_journey_stage_reached', props.journey_id, props.stage),
        actor,
        props as unknown as Record<string, unknown>,
        meta,
        true,
      );
    },
    trackWorkUsableReached(actor, props, meta) {
      return emitServerOrOfflineEvent(
        'server',
        'work_usable_reached',
        deterministicV2EventId('work_usable_reached', props.work_id, props.usable_seq),
        actor,
        props as unknown as Record<string, unknown>,
        meta,
      );
    },
    trackTurnFinished(actor, props, meta) {
      return emitServerOrOfflineEvent(
        'server',
        'turn_finished',
        props.outcome === 'lost'
          ? deterministicV2EventId('turn_finished', props.turn_id, 'lost')
          : deterministicV2EventId('turn_finished', props.turn_id),
        actor,
        props as unknown as Record<string, unknown>,
        meta,
      );
    },
    trackToolCallFinished(actor, props, meta) {
      return emitServerOrOfflineEvent(
        'server',
        'tool_call_finished',
        deterministicV2EventId('tool_call_finished', props.tool_call_id),
        actor,
        props as unknown as Record<string, unknown>,
        meta,
      );
    },
    trackGenerationFinished(actor, props, meta) {
      const capabilityId = sanitizeV2CapabilityId(props.capability_id);
      const normalizedProps: Record<string, unknown> = { ...props };
      if (capabilityId) {
        normalizedProps.capability_id = capabilityId;
      } else {
        delete normalizedProps.capability_id;
      }
      return emitServerOrOfflineEvent(
        'server',
        'generation_finished',
        props.outcome === 'lost'
          ? deterministicV2EventId('generation_finished', props.generation_id, props.attempt_no, 'lost')
          : deterministicV2EventId('generation_finished', props.generation_id, props.attempt_no),
        actor,
        normalizedProps,
        meta,
      );
    },
    trackExportFinished(actor, props, meta) {
      return emitServerOrOfflineEvent(
        'server',
        'export_finished',
        props.outcome === 'lost'
          ? deterministicV2EventId('export_finished', props.export_id, props.attempt_no, 'lost')
          : deterministicV2EventId('export_finished', props.export_id, props.attempt_no),
        actor,
        props as unknown as Record<string, unknown>,
        meta,
      );
    },
    trackShareCreated(actor, props, meta) {
      return emitServerOrOfflineEvent(
        'server',
        'share_created',
        deterministicV2EventId('share_created', props.share_id),
        actor,
        props as unknown as Record<string, unknown>,
        meta,
      );
    },
    trackFeedbackSubmitted(actor, props, meta) {
      return emitServerOrOfflineEvent(
        'server',
        'feedback_submitted',
        deterministicV2EventId('feedback_submitted', props.submission_id),
        actor,
        props as unknown as Record<string, unknown>,
        meta,
      );
    },
    trackTurnLabeled(actor, props, meta) {
      return emitServerOrOfflineEvent(
        'offline',
        'turn_labeled',
        deterministicV2EventId('turn_labeled', props.turn_id, props.label_version),
        actor,
        props as unknown as Record<string, unknown>,
        { occurredAt: meta.occurredAt },
      );
    },
    trackMcpBillingEvent(eventName, actor, props) {
      if (!isActive()) return false;
      const accountId = sanitizeV2EntityId(actor.accountId) ?? null;
      const workspaceId = sanitizeV2EntityId(actor.workspaceId) ?? null;
      const workspaceType = normalizeWorkspaceType(actor.workspaceType);
      const distinctId = accountId ?? sanitizeV2Uuid(actor.deviceId) ?? props.entry_id;
      if (!distinctId) return false;
      let eventId: string;
      if (eventName === 'mcp_billing_link_clicked') {
        // Count every genuine shortlink click instead of silently dropping repeat clicks on the same pod.
        eventId = generateRandomUuid();
      } else {
        const digest = createHash('sha256')
          .update([eventName, props.entry_id, props.job_id ?? props.target_kind].join('|'))
          .digest();
        digest[6] = (digest[6]! & 0x0f) | 0x50;
        digest[8] = (digest[8]! & 0x3f) | 0x80;
        const hex = digest.subarray(0, 16).toString('hex');
        eventId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
        if (!rememberSeen(eventId)) return false;
      }
      const now = new Date();
      const payload: Record<string, unknown> = stripUndefined({
        event_id: eventId,
        event_name: eventName,
        schema_version: TRACKING_V2_SCHEMA_VERSION,
        occurred_at: now.toISOString(),
        received_at: now.toISOString(),
        emitter: 'server',
        product: TRACKING_V2_PRODUCT,
        surface: 'external_mcp',
        app_version: appVersion,
        app_commit: appCommit,
        env: trackingEnv,
        account_id: accountId,
        workspace_id: workspaceId,
        workspace_type: workspaceType,
        distinct_id: distinctId,
        is_internal: principalsMatcher.isInternal({
          accountId,
          deviceId: sanitizeV2Uuid(actor.deviceId) ?? null,
          email: actor.email ?? null,
        }),
        is_bot: false,
        studio: actor.studio ?? 'none',
        work_type: actor.workType ?? 'none',
        device_id: sanitizeV2Uuid(actor.deviceId) ?? null,
        visit_id: null,
        locale: null,
        timezone: null,
        utc_offset_minutes: null,
        country: null,
        region: null,
        device_type: null,
        os: null,
        browser: null,
        ...props,
      });
      if (isPosthogActive()) {
        if (posthogQueue.length >= MAX_POSTHOG_QUEUE_SIZE) {
          posthogQueue.shift();
        }
        posthogQueue.push(payload as unknown as V2EventRecord);
      }
      if (isTracertActive() && tracertNode) {
        try {
          const tracertProps: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(payload)) {
            if (v !== null && v !== undefined) {
              tracertProps[k] = v;
            }
          }
          tracertNode.capture({
            event: eventName,
            uuid: eventId,
            timestamp: now,
            identity: accountId ? { userId: accountId } : { anonymousId: distinctId },
            properties: tracertProps as Record<string, string | number | boolean | string[]>,
          });
        } catch {
          recordTrackingV2Dropped({ reason: 'tracert_capture_error', eventName });
        }
      }
      return true;
    },

    async flush(flushOptions?: { timeoutMs?: number }): Promise<TracertFlushResult | null> {
      const timeoutMs = flushOptions?.timeoutMs ?? 2000;
      await drainPosthog(timeoutMs);
      if (tracertNode) {
        return await tracertNode.flush({ timeoutMs });
      }
      return null;
    },
    async shutdown(shutdownOptions?: { timeoutMs?: number }): Promise<void> {
      if (flushTimer) {
        clearInterval(flushTimer);
        flushTimer = null;
      }
      const timeoutMs = shutdownOptions?.timeoutMs ?? 3000;
      await drainPosthog(timeoutMs);
      if (tracertNode) {
        await tracertNode.shutdown({ timeoutMs });
      }
    },
  };
}
