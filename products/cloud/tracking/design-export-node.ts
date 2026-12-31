import type { DesignExportCompletion } from '../packages/opendesign-contracts/src/analytics.ts';
import { designExportFinished, exportFinishedProps } from '../shared/design-export-tracking.ts';
import { runtimeEnv, type RuntimeEnv } from '../shared/runtime-env.ts';
import { CREATOR_TRACERT_SPM_A, normalizeTracertEnvironment, parseTracertEndpoint } from '../shared/tracking-runtime-config.ts';
import { unknownDevice } from './device.ts';
import { buildTracertEnvelope, DEFAULT_TRACERT_ENDPOINT, parseTracertSpmA, postTracertBatch, type TracertEndpoint } from './node.ts';
import { deterministicV2EventId, sanitizeAppCommit, sanitizeV2EntityId, sanitizeV2Uuid, validateV2Event } from './v2/contract.ts';
import { TRACKING_V2_PRODUCT, TRACKING_V2_SCHEMA_VERSION } from './v2/enums.ts';
import { DEFAULT_PROD_HOST_ALLOWLIST, InternalPrincipalsMatcher, ProdHostAllowlistGate, resolveTrackingEnvironmentGate } from './v2/ingest-helpers.ts';

// The gateway allowlist spans multiple products. Only the named Design hosts opt in by default.
const exportProdHosts = DEFAULT_PROD_HOST_ALLOWLIST.filter(host => host === 'open-design.ai' || host.endsWith('.open-design.ai'));

function isProductionOrigin(vars: RuntimeEnv): boolean {
  const env = vars.source;
  const hosts = new ProdHostAllowlistGate([...exportProdHosts, ...(env.APP_TRACKING_PROD_HOSTS ?? '').split(',')]);
  return [vars.get('publicOrigin'), ...(env.APP_MERGED_SITE_ORIGIN ?? '').split(',')].some(raw => {
    const url = URL.parse(raw?.trim() ?? '');
    return url?.protocol === 'https:' && !url.username && !url.password &&
      hosts.checkClientHost('production', url.origin).allowed;
  });
}

function collectorUrl(vars: RuntimeEnv, endpoint?: string, apiHost?: string): URL | undefined {
  const route = endpoint || apiHost;
  if (!route) return;
  if (endpoint?.startsWith('/')) {
    const origin = URL.parse(vars.get('publicOrigin') ?? '');
    if (!origin || !parseTracertEndpoint(origin.href) || !parseTracertEndpoint(endpoint)) return;
    const resolved = URL.parse(endpoint, origin.origin);
    return resolved?.origin === origin.origin ? resolved : undefined;
  }
  // Match the standalone API's HTTP(S) collector contract, including internal service hosts.
  // Invalid explicit routes must never fall through to a different collector.
  const url = URL.parse(route);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return;
  return endpoint ? url : new URL('/t/events', url.origin);
}

function resolveCollector(vars: RuntimeEnv, productionOrigin: boolean) {
  const env = vars.source;
  const enabled = env.TRACERT_ENABLED?.trim().toLowerCase();
  if (enabled === 'false' || enabled === '0') return;

  const endpoint = env.TRACERT_ENDPOINT?.trim() || env.LENS_TRACERT_ENDPOINT?.trim();
  const apiHost = env.TRACERT_API_HOST?.trim() || env.LENS_TRACERT_API_HOST?.trim();
  const scopeId = env.LENS_SCOPE_ID?.trim() || env.TRACERT_SCOPE_ID?.trim();
  if (scopeId && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(scopeId)) return;
  const writeKey = env.TRACERT_WRITE_KEY?.trim() || env.LENS_TRACERT_WRITE_KEY?.trim();
  if (writeKey && (writeKey.length > 512 || /[\r\n]/.test(writeKey))) return;
  if (endpoint || apiHost) {
    const url = collectorUrl(vars, endpoint, apiHost);
    return url && { url, scopeId, writeKey };
  }

  // Standalone credentials belong only to an explicitly configured standalone destination.
  const appEndpoint = vars.get('tracertEndpoint');
  if (appEndpoint) {
    if (!parseTracertEndpoint(appEndpoint)) return;
    const url = collectorUrl(vars, appEndpoint);
    return url && { url };
  }
  if (productionOrigin || enabled === 'true' || enabled === '1') return { url: new URL(DEFAULT_TRACERT_ENDPOINT) };
}

/** Standalone Design API has no gateway tracking bridge or PostHog dependency. */
export async function trackDesignExport(input: DesignExportCompletion, env = runtimeEnv.source): Promise<'sent' | 'skipped' | 'invalid'> {
  const vars = runtimeEnv.with(env);
  if (env.DO_NOT_TRACK === '1' || !vars.bool('telemetry', true)) return 'skipped';
  const testRunId = sanitizeV2Uuid(vars.get('trackingTestRunId'));
  if ((env.NODE_TEST_CONTEXT || env.NODE_ENV?.trim().toLowerCase() === 'test') && !testRunId) return 'skipped';

  const productionOrigin = isProductionOrigin(vars);
  const collector = resolveCollector(vars, productionOrigin);
  if (!collector) return 'skipped';
  const { url, scopeId, writeKey } = collector;
  const spmA = parseTracertSpmA(
    vars.get('tracertSpmA') || env.TRACERT_SPMA?.trim() || env.LENS_TRACERT_SPMA?.trim() || CREATOR_TRACERT_SPM_A,
  );
  if (spmA === null) return 'invalid';

  // NODE_ENV describes the container build, not the deployment's analytics environment.
  const environment = env.TRACERT_ENVIRONMENT?.trim() || env.LENS_ENVIRONMENT?.trim() || (productionOrigin ? 'prod' : 'test');
  const gate = resolveTrackingEnvironmentGate({
    rawTrackingEnv: vars.get('trackingEnv') ?? (normalizeTracertEnvironment(environment) === 'prod' ? 'production' : 'test'),
    hasAnySinkConfigured: true,
  });
  if (!gate.enabled) return 'skipped';
  const endpoint: TracertEndpoint = {
    url, spmA, env: gate.env, tracertEnv: gate.env === 'production' ? 'prod' : 'test',
    testRunId: gate.env === 'test' ? testRunId : undefined,
  };
  const event = designExportFinished({ ...input, workId: sanitizeV2EntityId(input.workId) ?? 'unknown' });
  const eventId = deterministicV2EventId('export_finished', event.exportId, event.attemptNo);
  const occurredAt = new Date(input.finishedMs).toISOString();
  const appVersion = env.APP_VERSION || env.LENS_RELEASE || 'unknown';
  // Validation and access failures may precede authorization. Never trust request headers for attribution.
  const accountId = sanitizeV2EntityId(input.actor?.appUserId);
  const principals = new InternalPrincipalsMatcher();
  principals.addSeedFromEnv(env);
  const properties = {
    event_id: eventId, event_name: 'export_finished', schema_version: TRACKING_V2_SCHEMA_VERSION,
    occurred_at: occurredAt, received_at: occurredAt, emitter: 'server', product: TRACKING_V2_PRODUCT,
    surface: 'cloud_web', app_version: appVersion, app_commit: sanitizeAppCommit(env.APP_COMMIT ?? env.ORBIT_SOURCE_SHA),
    env: endpoint.env, ...(endpoint.testRunId ? { test_run_id: endpoint.testRunId } : {}),
    trace_id: event.exportId, account_id: accountId ?? null, distinct_id: accountId ?? event.exportId,
    workspace_id: sanitizeV2EntityId(input.actor?.workspaceId) ?? null, workspace_type: input.actor?.workspaceType ?? 'none',
    is_internal: principals.isInternal({ accountId }), is_bot: false,
    studio: event.studio, work_type: event.workType, ...exportFinishedProps(event),
  };
  if (!validateV2Event(properties).ok) return 'invalid';
  const envelope = buildTracertEnvelope({
    endpoint, event: properties.event_name, eventId, occurredAt, appVersion, properties,
    identity: { installation_id: event.exportId, created_at: occurredAt, utm_source: null },
    device: unknownDevice,
  });
  const capture = accountId
    ? { ...envelope, identity: { user_id: accountId, anonymous_id: null, session_id: null } }
    : envelope;
  const receipt = await postTracertBatch({
    endpoint, scopeId, writeKey, batch: [capture], signal: new AbortController().signal, dropRejected: true,
  });
  if (receipt === 'retry') throw new Error('Tracert export delivery failed');
  return receipt === 'accepted' ? 'sent' : 'invalid';
}
