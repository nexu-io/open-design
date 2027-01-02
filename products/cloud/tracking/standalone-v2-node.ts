import { createHash } from 'node:crypto';
import { runtimeEnv, type RuntimeEnv } from '../shared/runtime-env.ts';
import {
  CREATOR_TRACERT_SPM_A,
  parseTracertEndpoint,
} from '../shared/tracking-runtime-config.ts';
import {
  deterministicV2EventId,
  normalizeWorkspaceType,
  sanitizeAppCommit,
  sanitizeV2EntityId,
  sanitizeV2Uuid,
  validateV2Event,
  type V2ExportFinishedProps,
  type V2ShareCreatedProps,
  type V2WorkCreatedProps,
  type V2WorkUsableReachedProps,
} from './v2/contract.ts';
import {
  TRACKING_V2_PRODUCT,
  TRACKING_V2_SCHEMA_VERSION,
  type V2Env,
  type V2Studio,
  type V2Surface,
  type V2WorkType,
  type V2WorkspaceType,
} from './v2/enums.ts';
import {
  DEFAULT_PROD_HOST_ALLOWLIST,
  InternalPrincipalsMatcher,
  ProdHostAllowlistGate,
  parseProdHostList,
  resolveTrackingEnvironmentGate,
} from './v2/ingest-helpers.ts';

const DEFAULT_TRACERT_ENDPOINT = 'https://tracert-analytics.com/t/events';
const DEFAULT_POSTHOG_HOST = 'https://us.i.posthog.com';
const TRACERT_SDK_NAME = 'tracert-node';
const TRACERT_SDK_VERSION = '0.8.0';
const TRACERT_BATCH_BYTES = 48 * 1024;
const POSTHOG_BATCH_BYTES = 64 * 1024;
const MAX_STRING_CHARS = 4096;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

const standaloneProdHosts = DEFAULT_PROD_HOST_ALLOWLIST.filter(
  (host) => host === 'open-design.ai' || host.endsWith('.open-design.ai'),
);

export type StandaloneV2Outcome = 'sent' | 'skipped' | 'invalid';

export interface StandaloneV2Actor {
  readonly accountId?: string | null;
  readonly workspaceId?: string | null;
  readonly workspaceType?: V2WorkspaceType | string | null;
  readonly email?: string | null;
  readonly surface?: V2Surface;
  readonly traceId?: string | null;
  readonly studio: V2Studio;
  readonly workType: V2WorkType;
}

export type StandaloneV2ServerEvent =
  | {
      readonly eventName: 'work_created';
      readonly props: V2WorkCreatedProps;
      readonly occurredAt?: Date | string;
      readonly eventId?: string;
    }
  | {
      readonly eventName: 'work_usable_reached';
      readonly props: V2WorkUsableReachedProps;
      readonly occurredAt?: Date | string;
      readonly eventId?: string;
    }
  | {
      readonly eventName: 'export_finished';
      readonly props: V2ExportFinishedProps;
      readonly occurredAt?: Date | string;
      readonly eventId?: string;
    }
  | {
      readonly eventName: 'share_created';
      readonly props: V2ShareCreatedProps;
      readonly occurredAt?: Date | string;
      readonly eventId?: string;
    };

export interface StandaloneV2SendOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

export type BuiltStandaloneV2Event =
  | {
      readonly ok: true;
      readonly eventId: string;
      readonly occurredAt: string;
      readonly accountId: string | null;
      readonly distinctId: string;
      readonly record: Record<string, unknown>;
    }
  | {
      readonly ok: false;
      readonly errors: readonly string[];
    };

type TracertJsonValue =
  | string
  | number
  | boolean
  | null
  | TracertJsonValue[]
  | { [key: string]: TracertJsonValue };

function sanitizeTracertValue(value: unknown, depth = 1): TracertJsonValue | undefined {
  if (value === null) return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') {
    if (value.length <= MAX_STRING_CHARS) return value;
    const chars = [...value];
    return chars.length <= MAX_STRING_CHARS ? value : chars.slice(0, MAX_STRING_CHARS).join('');
  }
  if (typeof value !== 'object' || depth > 8) return undefined;
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((item) => sanitizeTracertValue(item, depth + 1) ?? null);
  }
  const out: Record<string, TracertJsonValue> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const cleaned = sanitizeTracertValue(item, depth + 1);
    if (cleaned !== undefined) out[key] = cleaned;
  }
  return out;
}

function parseSpmA(raw: unknown): string | number | null {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 256) return null;
    if (/^[1-9]\d*$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
    }
    return trimmed;
  }
  return null;
}

function isProductionOrigin(vars: RuntimeEnv): boolean {
  const env = vars.source;
  const hosts = new ProdHostAllowlistGate([
    ...standaloneProdHosts,
    ...(env.APP_TRACKING_PROD_HOSTS ?? '').split(','),
  ]);
  return [vars.get('publicOrigin'), ...(env.APP_MERGED_SITE_ORIGIN ?? '').split(',')].some((raw) => {
    const url = URL.parse(raw?.trim() ?? '');
    return (
      url?.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      hosts.checkClientHost('production', url.origin).allowed
    );
  });
}

function collectorUrl(vars: RuntimeEnv, endpoint?: string, apiHost?: string): URL | undefined {
  const route = endpoint || apiHost;
  if (!route) return undefined;
  if (endpoint?.startsWith('/')) {
    const origin = URL.parse(vars.get('publicOrigin') ?? '');
    if (!origin || !parseTracertEndpoint(origin.href) || !parseTracertEndpoint(endpoint)) return undefined;
    const resolved = URL.parse(endpoint, origin.origin);
    return resolved?.origin === origin.origin ? resolved : undefined;
  }
  const url = URL.parse(route);
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    return undefined;
  }
  return endpoint ? url : new URL('/t/events', url.origin);
}

function resolveTracertCollector(
  vars: RuntimeEnv,
  productionOrigin: boolean,
): { url: URL; scopeId?: string; writeKey?: string; spmA: string | number } | undefined {
  const env = vars.source;
  const enabled = env.TRACERT_ENABLED?.trim().toLowerCase();
  if (enabled === 'false' || enabled === '0') return undefined;

  const spmA = parseSpmA(
    vars.get('tracertSpmA') ||
      env.TRACERT_SPMA?.trim() ||
      env.LENS_TRACERT_SPMA?.trim() ||
      CREATOR_TRACERT_SPM_A,
  );
  if (spmA === null) return undefined;

  const endpoint = env.TRACERT_ENDPOINT?.trim() || env.LENS_TRACERT_ENDPOINT?.trim();
  const apiHost = env.TRACERT_API_HOST?.trim() || env.LENS_TRACERT_API_HOST?.trim();
  const scopeId = env.LENS_SCOPE_ID?.trim() || env.TRACERT_SCOPE_ID?.trim();
  if (scopeId && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(scopeId)) return undefined;
  const writeKey = env.TRACERT_WRITE_KEY?.trim() || env.LENS_TRACERT_WRITE_KEY?.trim();
  if (writeKey && (writeKey.length > 512 || /[\r\n]/.test(writeKey))) return undefined;

  if (endpoint || apiHost) {
    const url = collectorUrl(vars, endpoint, apiHost);
    return url ? { url, scopeId, writeKey, spmA } : undefined;
  }

  const appEndpoint = vars.get('tracertEndpoint');
  if (appEndpoint) {
    if (!parseTracertEndpoint(appEndpoint)) return undefined;
    const url = collectorUrl(vars, appEndpoint);
    return url ? { url, spmA } : undefined;
  }

  if (enabled === 'true' || enabled === '1' || (productionOrigin && env.NODE_ENV?.trim().toLowerCase() === 'production')) {
    return { url: new URL(DEFAULT_TRACERT_ENDPOINT), spmA };
  }
  return undefined;
}

function resolvePosthogCollector(vars: RuntimeEnv): { url: URL; token: string } | undefined {
  const flag = (vars.get('trackingEnabled') ?? '').toLowerCase();
  const token = vars.get('posthogToken') || vars.get('posthogKey') || '';
  if ((flag !== '1' && flag !== 'true') || !/^phc_[A-Za-z0-9_]+$/.test(token)) return undefined;
  const rawHost = (vars.isSet('posthogHost') ? (vars.raw('posthogHost') ?? '') : DEFAULT_POSTHOG_HOST).trim();
  if (!rawHost) return undefined;
  const url = URL.parse(rawHost);
  if (!url || url.username || url.password || url.search || url.hash) return undefined;
  if (url.pathname !== '/' && url.pathname !== '') return undefined;
  const allowedProtocol =
    url.protocol === 'https:' ||
    (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname.toLowerCase()));
  return allowedProtocol ? { url, token } : undefined;
}

function resolveEventId(event: StandaloneV2ServerEvent): string {
  const explicit = sanitizeV2Uuid(event.eventId);
  if (explicit) return explicit;
  switch (event.eventName) {
    case 'work_created':
      return deterministicV2EventId('work_created', event.props.work_id);
    case 'work_usable_reached':
      return deterministicV2EventId('work_usable_reached', event.props.work_id, event.props.usable_seq);
    case 'export_finished':
      return event.props.outcome === 'lost'
        ? deterministicV2EventId('export_finished', event.props.export_id, event.props.attempt_no, 'lost')
        : deterministicV2EventId('export_finished', event.props.export_id, event.props.attempt_no);
    case 'share_created':
      return deterministicV2EventId('share_created', event.props.share_id);
  }
}

function resolveFallbackEntityId(event: StandaloneV2ServerEvent): string {
  switch (event.eventName) {
    case 'export_finished':
      return event.props.export_id || event.props.work_id;
    case 'share_created':
      return event.props.share_id || event.props.work_id;
    case 'work_created':
    case 'work_usable_reached':
      return event.props.work_id;
  }
}

function toIsoTimestamp(value: Date | string | undefined, fallback: Date): string {
  if (!value) return fallback.toISOString();
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : fallback.toISOString();
}

function stripUndefined(record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export function buildStandaloneV2EventRecord(
  actor: StandaloneV2Actor,
  event: StandaloneV2ServerEvent,
  options: {
    readonly envName: V2Env;
    readonly testRunId?: string;
    readonly appVersion?: string;
    readonly appCommit?: string;
    readonly isInternal?: boolean;
    readonly now?: Date;
  },
): BuiltStandaloneV2Event {
  const now = options.now ?? new Date();
  const occurredAt = toIsoTimestamp(event.occurredAt, now);
  const receivedAt = now.toISOString();
  const eventId = resolveEventId(event);
  const accountId = sanitizeV2EntityId(actor.accountId) ?? null;
  const fallbackEntity = sanitizeV2EntityId(resolveFallbackEntityId(event)) ?? eventId;
  const distinctId = accountId ?? fallbackEntity;
  const workspaceId = sanitizeV2EntityId(actor.workspaceId) ?? null;
  const workspaceType = normalizeWorkspaceType(actor.workspaceType);
  const traceId = sanitizeV2EntityId(actor.traceId) ?? fallbackEntity;

  const rawRecord = stripUndefined({
    event_id: eventId,
    event_name: event.eventName,
    schema_version: TRACKING_V2_SCHEMA_VERSION,
    occurred_at: occurredAt,
    received_at: receivedAt,
    emitter: 'server',
    product: TRACKING_V2_PRODUCT,
    surface: actor.surface ?? 'cloud_web',
    app_version: options.appVersion?.trim() || 'unknown',
    app_commit: sanitizeAppCommit(options.appCommit),
    env: options.envName,
    ...(options.envName === 'test' && options.testRunId ? { test_run_id: options.testRunId } : {}),
    trace_id: traceId,
    account_id: accountId,
    workspace_id: workspaceId,
    workspace_type: workspaceType,
    distinct_id: distinctId,
    is_internal: Boolean(options.isInternal),
    is_bot: false,
    studio: actor.studio,
    work_type: actor.workType,
    ...event.props,
  });

  const validated = validateV2Event(rawRecord);
  if (!validated.ok) {
    return { ok: false, errors: validated.errors };
  }
  return {
    ok: true,
    eventId,
    occurredAt,
    accountId,
    distinctId,
    record: rawRecord,
  };
}

/** Deterministic SHA-256 hex digest helper for standalone deliverable deduplication. */
export function standaloneTrackingSha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

async function postTracertEvent(options: {
  readonly url: URL;
  readonly spmA: string | number;
  readonly scopeId?: string;
  readonly writeKey?: string;
  readonly tracertEnv: 'prod' | 'test';
  readonly appVersion: string;
  readonly eventName: string;
  readonly built: Extract<BuiltStandaloneV2Event, { ok: true }>;
  readonly fetchImpl: typeof fetch;
  readonly timeoutMs: number;
}): Promise<'accepted' | 'rejected' | 'retry'> {
  const cleanedProps = sanitizeTracertValue(options.built.record);
  const capture = {
    schema_version: 1,
    type: 'capture',
    id: options.built.eventId,
    occurred_at: options.built.occurredAt,
    identity: options.built.accountId
      ? { user_id: options.built.accountId, anonymous_id: null, session_id: null }
      : { user_id: null, anonymous_id: options.built.distinctId, session_id: null },
    context: {
      environment: options.tracertEnv,
      ...(options.appVersion ? { app_version: options.appVersion } : {}),
      sdk: {
        name: TRACERT_SDK_NAME,
        version: TRACERT_SDK_VERSION,
        behavior_version: '1',
      },
    },
    event: options.eventName,
    event_version: 1,
    properties: cleanedProps && typeof cleanedProps === 'object' && !Array.isArray(cleanedProps) ? cleanedProps : {},
  };
  const body = JSON.stringify({
    schema_version: 1,
    spmA: options.spmA,
    ...(options.scopeId ? { scope_id: options.scopeId } : {}),
    batch: [capture],
  });
  if (Buffer.byteLength(body) > TRACERT_BATCH_BYTES) return 'rejected';
  try {
    const response = await options.fetchImpl(options.url, {
      method: 'POST',
      redirect: 'error',
      body,
      headers: {
        'content-type': 'application/json',
        ...(options.writeKey ? { Authorization: `Bearer ${options.writeKey}` } : {}),
      },
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    if (!response.ok) return response.status === 429 || response.status >= 500 ? 'retry' : 'rejected';
    const receipt = (await response.json()) as { results?: Array<{ status?: string }> };
    if (!Array.isArray(receipt.results) || receipt.results.length !== 1) return 'retry';
    const status = receipt.results[0]?.status;
    if (status === 'accepted') return 'accepted';
    if (status === 'rejected') return 'rejected';
    return 'retry';
  } catch {
    return 'retry';
  }
}

async function postPosthogEvent(options: {
  readonly url: URL;
  readonly token: string;
  readonly eventName: string;
  readonly built: Extract<BuiltStandaloneV2Event, { ok: true }>;
  readonly fetchImpl: typeof fetch;
  readonly timeoutMs: number;
}): Promise<'accepted' | 'rejected' | 'retry'> {
  const payload = {
    api_key: options.token,
    batch: [
      {
        event: options.eventName,
        uuid: options.built.eventId,
        timestamp: options.built.occurredAt,
        distinct_id: options.built.distinctId,
        properties: {
          ...options.built.record,
          $insert_id: options.built.eventId,
          $geoip_disable: true,
          $ip: '0.0.0.0',
          $process_person_profile: false,
        },
      },
    ],
  };
  const body = JSON.stringify(payload);
  if (Buffer.byteLength(body) > POSTHOG_BATCH_BYTES) return 'rejected';
  try {
    const response = await options.fetchImpl(new URL('/batch/', options.url), {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body,
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    if (!response.ok) return response.status === 429 || response.status >= 500 ? 'retry' : 'rejected';
    const receipt = (await response.json()) as { status?: number | string; quota_limited?: unknown };
    const limited = receipt.quota_limited;
    const quotaLimited = Array.isArray(limited)
      ? limited.length > 0
      : limited && typeof limited === 'object'
        ? Object.keys(limited).length > 0
        : Boolean(limited);
    return (receipt.status === 1 || receipt.status === 'Ok') && !quotaLimited ? 'accepted' : 'retry';
  } catch {
    return 'retry';
  }
}

/**
 * Self-contained server-side Tracking v2 sender for standalone cloud microservices
 * (`opentv-api`, `workflow-apps-api`) that are physically isolated from `src/` and `gateway/`.
 */
export async function trackStandaloneV2Event(
  actor: StandaloneV2Actor,
  event: StandaloneV2ServerEvent,
  options: StandaloneV2SendOptions = {},
): Promise<StandaloneV2Outcome> {
  const env = options.env ?? runtimeEnv.source;
  const vars = runtimeEnv.with(env);
  if (env.DO_NOT_TRACK === '1' || !vars.bool('telemetry', true)) return 'skipped';

  const testRunId = sanitizeV2Uuid(vars.get('trackingTestRunId'));
  if ((env.NODE_TEST_CONTEXT || env.NODE_ENV?.trim().toLowerCase() === 'test') && !testRunId) {
    return 'skipped';
  }

  const productionOrigin = isProductionOrigin(vars);
  const tracert = resolveTracertCollector(vars, productionOrigin);
  const posthog = resolvePosthogCollector(vars);
  if (!tracert && !posthog) return 'skipped';

  const prodHostAllowlist = parseProdHostList(env.APP_TRACKING_PROD_HOSTS);
  const rawPublicOrigin = vars.raw('publicOrigin');
  const gate = resolveTrackingEnvironmentGate({
    rawTrackingEnv: vars.raw('trackingEnv'),
    nodeEnv: env.NODE_ENV,
    publicOrigin: rawPublicOrigin,
    prodHostAllowlist,
    hasAnySinkConfigured: true,
    activeApiKey: posthog?.token,
    prodApiKey: env.APP_TRACKING_PROD_API_KEY,
    nonProdApiKey: env.APP_TRACKING_NONPROD_API_KEY,
  });
  if (gate.startupError || !gate.enabled) return 'skipped';
  // Explicit APP_TRACKING_ENV=production must still pass the production origin allowlist when APP_PUBLIC_ORIGIN is configured.
  if (gate.env === 'production' && rawPublicOrigin?.trim()) {
    const hostGate = new ProdHostAllowlistGate(prodHostAllowlist);
    const parsedOrigin = URL.parse(rawPublicOrigin.trim());
    if (
      !parsedOrigin ||
      parsedOrigin.protocol !== 'https:' ||
      parsedOrigin.username ||
      parsedOrigin.password ||
      !hostGate.checkClientHost('production', parsedOrigin.origin).allowed
    ) {
      return 'skipped';
    }
  }

  const appVersion = env.APP_VERSION?.trim() || env.LENS_RELEASE?.trim() || 'unknown';
  const appCommit = env.APP_COMMIT || env.ORBIT_SOURCE_SHA || env.GIT_COMMIT || env.GIT_SHA;
  const principals = new InternalPrincipalsMatcher();
  principals.addSeedFromEnv(env);
  const accountId = sanitizeV2EntityId(actor.accountId) ?? null;

  const built = buildStandaloneV2EventRecord(actor, event, {
    envName: gate.env,
    testRunId: gate.env === 'test' ? testRunId : undefined,
    appVersion,
    appCommit,
    isInternal: principals.isInternal({ accountId, email: actor.email ?? null }),
  });
  if (!built.ok) return 'invalid';

  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 2_000;
  const deliveries: Array<Promise<'accepted' | 'rejected' | 'retry'>> = [];
  if (tracert) {
    deliveries.push(
      postTracertEvent({
        url: tracert.url,
        spmA: tracert.spmA,
        scopeId: tracert.scopeId,
        writeKey: tracert.writeKey,
        tracertEnv: gate.env === 'production' ? 'prod' : 'test',
        appVersion,
        eventName: event.eventName,
        built,
        fetchImpl,
        timeoutMs,
      }),
    );
  }
  if (posthog) {
    deliveries.push(
      postPosthogEvent({
        url: posthog.url,
        token: posthog.token,
        eventName: event.eventName,
        built,
        fetchImpl,
        timeoutMs,
      }),
    );
  }

  const results = await Promise.all(deliveries);
  if (results.includes('accepted')) return 'sent';
  if (results.every((r) => r === 'rejected')) return 'invalid';
  return 'skipped';
}

export function fireAndForgetStandaloneV2Event(
  actor: StandaloneV2Actor,
  event: StandaloneV2ServerEvent,
  options?: StandaloneV2SendOptions,
): void {
  void Promise.resolve()
    .then(() => trackStandaloneV2Event(actor, event, options))
    .catch(() => {
      // fail-open: analytics must never disrupt standalone API responses or worker execution
    });
}
