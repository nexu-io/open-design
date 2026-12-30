import type { DesignExportCompletion } from '../packages/opendesign-contracts/src/analytics.ts';
import { designExportFinished, exportFinishedProps } from '../shared/design-export-tracking.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';
import { CREATOR_TRACERT_SPM_A, parseTracertEndpoint as parseConfiguredEndpoint } from '../shared/tracking-runtime-config.ts';
import { unknownDevice } from './device.ts';
import { buildTracertEnvelope, DEFAULT_TRACERT_ENDPOINT, parseTracertEndpoint, postTracertBatch } from './node.ts';
import { deterministicV2EventId, sanitizeAppCommit, sanitizeV2EntityId, sanitizeV2Uuid, validateV2Event } from './v2/contract.ts';
import { TRACKING_V2_PRODUCT, TRACKING_V2_SCHEMA_VERSION } from './v2/enums.ts';
import { InternalPrincipalsMatcher, parseProdHostList, resolveTrackingEnvironmentGate } from './v2/ingest-helpers.ts';

/** Standalone Design API has no gateway tracking bridge or PostHog dependency. */
export async function trackDesignExport(input: DesignExportCompletion, env = runtimeEnv.source): Promise<void> {
  const vars = runtimeEnv.with(env);
  if (env.TRACERT_ENABLED?.trim().toLowerCase() === 'false' || env.DO_NOT_TRACK === '1' || !vars.bool('telemetry', true)) return;
  const testRunId = sanitizeV2Uuid(vars.get('trackingTestRunId'));
  if ((env.NODE_TEST_CONTEXT || env.NODE_ENV?.trim().toLowerCase() === 'test') && !testRunId) return;
  const publicOrigin = vars.get('publicOrigin');
  const tracertEnv = (env.TRACERT_ENVIRONMENT?.trim() || env.LENS_ENVIRONMENT?.trim())?.toLowerCase();
  const gate = resolveTrackingEnvironmentGate({
    rawTrackingEnv: vars.get('trackingEnv') ?? (tracertEnv === 'prod' ? 'production' : tracertEnv),
    nodeEnv: env.NODE_ENV,
    publicOrigin,
    prodHostAllowlist: parseProdHostList(env.APP_TRACKING_PROD_HOSTS),
    hasAnySinkConfigured: true,
  });
  if (!gate.enabled) return;
  let collector = parseConfiguredEndpoint(
    vars.get('tracertEndpoint') || env.TRACERT_ENDPOINT?.trim() || env.LENS_TRACERT_ENDPOINT,
  );
  if (collector === null) return;
  if (collector?.startsWith('/')) {
    const origin = URL.parse(publicOrigin ?? '');
    if (!origin || !parseConfiguredEndpoint(origin.href)) return;
    const resolved = URL.parse(collector, origin.origin);
    if (!resolved || resolved.origin !== origin.origin) return;
    collector = resolved.href;
  }
  const endpoint = parseTracertEndpoint({
    endpoint: collector ?? DEFAULT_TRACERT_ENDPOINT,
    spmA: vars.get('tracertSpmA') || env.TRACERT_SPMA?.trim() || env.LENS_TRACERT_SPMA?.trim() || CREATOR_TRACERT_SPM_A,
    env: gate.env,
    testRunId: gate.env === 'test' ? testRunId : undefined,
  });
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
  if (!validateV2Event(properties).ok) return;
  const envelope = buildTracertEnvelope({
    endpoint, event: properties.event_name, eventId, occurredAt, appVersion, properties,
    identity: { installation_id: event.exportId, created_at: occurredAt, utm_source: null },
    device: unknownDevice,
  });
  const capture = accountId
    ? { ...envelope, identity: { user_id: accountId, anonymous_id: null, session_id: null } }
    : envelope;
  await postTracertBatch({ endpoint, batch: [capture], signal: new AbortController().signal });
}
