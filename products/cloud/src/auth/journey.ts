import { randomUUID } from 'node:crypto';
import { isUuid } from '../../shared/project-validation.ts';
import { sanitizeBrowserDeviceId, sanitizeEntryId, sanitizeHookId } from '../cloud-tracking-identifiers.ts';
import type { CloudTrackingHandle, V2ServerActorContext } from '../cloud-tracking.ts';
import type { AuthKeyValueCache } from './key-value-cache.ts';
import { readBrowserSessionToken } from './session.ts';
import { sha256Hex, type MembershipResolution } from './store.ts';
import type { Context } from 'hono';
import { isProductionCloudConfig, type AppConfig } from '../infra/config.ts';
import { isSyntheticTraffic } from '../observability/metrics.ts';
import type { AuthRoutesDeps } from './routes.ts';
import { finishOidcProbe } from './oidc-diagnostics.ts';
import { readLoginInvitation } from '../../tracking/landing-attribution.ts';
import { isBotUserAgent } from '../../tracking/v2/ingest-helpers.ts';
import { V2_HEADER_NAMES, V2_COOKIE_NAMES } from '../../tracking/v2/enums.ts';
import { normalizeStudio, normalizeWorkType, sanitizeV2ShortText, sanitizeV2EntityId, sanitizeV2Uuid } from '../../tracking/v2/contract.ts';
import type { OidcJourneyStageEvent, VerifiedOidcTransaction } from './oidc.ts';

export function isAuthJourneyTrackingSuppressed(dnt: string | undefined, gpc: string | undefined, tracking: string | undefined): boolean {
  return dnt === '1' || gpc === '1' || tracking === 'off';
}

type JourneyDeps = Pick<AuthRoutesDeps, 'config' | 'cloudTracking' | 'cache'>;
type JourneyActor = Pick<V2ServerActorContext, 'accountId' | 'workspaceId' | 'workspaceType' | 'email' | 'deviceId' | 'isBot' | 'isSynthetic'>;

export function isTrustedSynthetic(c: Context, config: AppConfig): boolean {
  // Standalone auth routes can run without the API middleware that classifies the request.
  return c.get('isSynthetic') ?? isSyntheticTraffic({
    url: c.req.url,
    headers: c.req.raw.headers,
    remoteAddress: (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress,
    authToken: config.SYNTHETIC_PROBE_TOKEN,
    allowUntrustedMarkers: !isProductionCloudConfig(config),
  });
}

export type AuthJourneyEmitter = (
  event: OidcJourneyStageEvent,
  context?: JourneyActor,
) => void;

export function createAuthJourneyEmitter(deps: JourneyDeps, c: Context): AuthJourneyEmitter {
  const isBot = isBotUserAgent(c.req.header('user-agent'));
  const isSynthetic = isTrustedSynthetic(c, deps.config);
  return (event, context) => {
    try {
      emitAuthJourneyStage(deps.cloudTracking, event, {
        ...context,
        ...(isBot ? { isBot: true } : {}),
        ...(isSynthetic ? { isSynthetic: true } : {}),
      });
    } catch {
      // fail-open: telemetry failures must never interrupt authentication.
    }
  };
}

export function resolveAuthJourneyId(
  trackingSuppressed: boolean,
  requested: string | undefined,
  entryId: string | undefined,
): string | undefined {
  if (trackingSuppressed) return undefined;
  return sanitizeV2Uuid(requested) ?? sanitizeV2Uuid(entryId) ?? randomUUID();
}

export function createOidcLoginJourney(
  emit: AuthJourneyEmitter,
  trackingSuppressed: boolean,
  requested: string | undefined,
  entryId: string | undefined,
  hookId: string | undefined,
  attemptId: string | undefined,
  deviceId: string | undefined,
  transport: OidcJourneyStageEvent['transport'],
): { journeyId: string | undefined; transport: OidcJourneyStageEvent['transport']; onJourneyStage: (event: OidcJourneyStageEvent) => void } {
  const journeyId = resolveAuthJourneyId(trackingSuppressed, requested, entryId);
  if (journeyId) emit({ journeyId, transport, hookId, entryId, attemptId, stage: 'entry_start' }, { deviceId });
  return { journeyId, transport, onJourneyStage: event => emit(event, { deviceId }) };
}

export function emitAuthJourneyStage(
  tracking: CloudTrackingHandle | undefined,
  event: OidcJourneyStageEvent,
  context: JourneyActor = {},
): void {
  if (!tracking || !isUuid(event.journeyId)) return;
  const hookId = sanitizeHookId(event.hookId);
  const entryId = sanitizeV2EntityId(event.entryId);
  const attemptId = sanitizeV2EntityId(event.attemptId);
  tracking.trackAuthJourneyStage(
    {
      ...context,
      ...(!context.accountId && !context.deviceId ? { anonymousKey: event.journeyId } : {}),
    },
    {
      journey_id: event.journeyId,
      stage: event.stage,
      transport: event.transport,
      ...(hookId ? { hook_id: hookId } : {}),
      ...(entryId ? { entry_id: entryId } : {}),
      ...(attemptId ? { attempt_id: attemptId } : {}),
    },
  );
}

export function suppressed(c: Context): boolean {
  return isAuthJourneyTrackingSuppressed(c.req.header('dnt'), c.req.header('sec-gpc'), c.req.query('tracking'));
}

type Journey = Omit<OidcJourneyStageEvent, 'stage'>;

export function verifiedJourney(c: Context, meta: VerifiedOidcTransaction): Journey | undefined {
  if (!meta.journeyId || meta.trackingSuppressed || suppressed(c)) return;
  const { journeyId, transport } = meta;
  const { hookId, entryId, attemptId } = meta.journeyMetadata ?? meta;
  return { journeyId, transport, hookId, entryId, attemptId };
}

// Keep correlation server-side. Existing session and diagnostic cookies remain unchanged.
export function established(
  cache: AuthKeyValueCache | undefined, emit: AuthJourneyEmitter, journey: Journey | undefined,
  sessionHash: string, membership: MembershipResolution,
): void {
  if (!journey) return;
  emit({ ...journey, stage: 'session_established' }, {
    accountId: membership.user.appUserId ?? membership.user.id,
    workspaceId: membership.workspace.externalWorkspaceId ?? undefined,
    workspaceType: membership.workspace.workspaceType === 'team' ? 'team' : 'personal',
    // Only the server-side internal account matcher needs the email. Keep it out of journey data.
    email: membership.user.email ?? null,
  });
  void saveJourney(cache, sessionHash, journey, 60);
}

export async function saveJourney(cache: AuthKeyValueCache | undefined, key: string, journey: Journey, ttl: number) {
  try {
    await cache?.set('om:journey:' + key, JSON.stringify(journey), ttl);
  } catch {
    // fail-open: a missed probe is preferable to failing login.
  }
}

export async function takeJourney(cache: AuthKeyValueCache | undefined, key: string): Promise<Journey | undefined> {
  try {
    const raw = await cache?.getdel?.('om:journey:' + key);
    if (raw) return JSON.parse(raw);
  } catch {
    // fail-open: optional telemetry may be unavailable.
  }
}

export async function probe(
  c: Context, deps: JourneyDeps, cookies: Record<string, string>, authenticated: boolean,
) {
  const { cache, cloudTracking: tracking } = deps;
  if (!tracking || tracking.isEnabled?.() === false || !authenticated || c.req.header('authorization')) return;
  const token = readBrowserSessionToken(cookies);
  if (!token) return;
  const journey = await takeJourney(cache, sha256Hex(token));
  if (journey && !suppressed(c)) createAuthJourneyEmitter(deps, c)({ ...journey, stage: 'first_probe_succeeded' });
}

export function htmlProbe(
  c: Context, config: AppConfig, cache: AuthKeyValueCache, tracking: CloudTrackingHandle | undefined,
  cookies: Record<string, string>, authenticated: boolean,
) {
  if (authenticated) void probe(c, { config, cache, cloudTracking: tracking }, cookies, true);
  return finishOidcProbe(config, cookies, authenticated);
}

export function loginHandoff(c: Context, cookies: Record<string, string>) {
  const dntSuppressed = suppressed(c);
  // A query entry must not borrow the other half of a pair from a different source.
  const queryEntry = c.req.query('hook_id') !== undefined || c.req.query('entry_id') !== undefined;
  const hookId = dntSuppressed ? undefined : sanitizeHookId(
    queryEntry ? c.req.query('hook_id') : c.req.header(V2_HEADER_NAMES.hookId),
  );
  const entryId = hookId ? sanitizeEntryId(
    queryEntry ? c.req.query('entry_id') : c.req.header(V2_HEADER_NAMES.entryId),
  ) ?? randomUUID() : undefined;
  const traceId = dntSuppressed ? undefined :
    sanitizeV2EntityId(c.req.query('trace_id') ?? c.req.header(V2_HEADER_NAMES.traceId) ?? c.req.header('x-request-id'));
  const deviceId = dntSuppressed
    ? undefined
    : (sanitizeBrowserDeviceId(c.req.query('device_id')) ??
      sanitizeBrowserDeviceId(c.req.header(V2_HEADER_NAMES.deviceId)) ??
      sanitizeBrowserDeviceId(cookies[V2_COOKIE_NAMES.deviceId]));
  // Build Tracking v2 login handoff parameters forwarded to AMR (AMR owns `signin_finished`).
  const v2Handoff: Record<string, string> = { surface: 'cloud_web', ...(!dntSuppressed && readLoginInvitation(new URL(c.req.url).searchParams)) };
  if (deviceId) v2Handoff.device_id = deviceId;
  if (hookId && entryId) {
    v2Handoff.hook_id = hookId;
    v2Handoff.entry_id = entryId;
    v2Handoff.attempt_id = randomUUID();
  }
  if (traceId) v2Handoff.trace_id = traceId;
  const rawStudio = c.req.query('studio') ?? c.req.header(V2_HEADER_NAMES.studio);
  if (rawStudio) v2Handoff.studio = normalizeStudio(rawStudio);
  const rawWorkType = c.req.query('work_type') ?? c.req.header(V2_HEADER_NAMES.workType);
  if (rawWorkType) v2Handoff.work_type = normalizeWorkType(rawWorkType);
  if (!dntSuppressed) {
    for (const key of ['od_ref_share', 'od_ref_work'] as const) {
      const val = sanitizeV2EntityId(c.req.query(key));
      if (val) v2Handoff[key] = val;
    }
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const) {
      const val = sanitizeV2ShortText(c.req.query(key), 256);
      if (val) v2Handoff[key] = val;
    }
  }
  const testRunId =
    sanitizeV2Uuid(c.req.query('test_run_id')) ??
    sanitizeV2Uuid(c.req.header(V2_HEADER_NAMES.testRunId)) ??
    sanitizeV2Uuid(cookies[V2_COOKIE_NAMES.testRunId]);
  if (testRunId) v2Handoff.test_run_id = testRunId;
  return { dntSuppressed, hookId, entryId, deviceId, v2Handoff };
}

export function oneTapIdentifiers(
  c: Context, rawBody: Record<string, unknown>, baseAttribution?: { hookId?: string; entryId?: string } | null,
) {
  const explicitV2HookId =
    baseAttribution?.hookId ??
    sanitizeHookId(typeof rawBody.hookId === 'string' ? rawBody.hookId : undefined) ??
    sanitizeHookId(c.req.header(V2_HEADER_NAMES.hookId));
  const v2HookId = explicitV2HookId ?? 'onetap_prompt';
  const explicitV2EntryId =
    baseAttribution?.entryId ??
    sanitizeEntryId(typeof rawBody.entryId === 'string' ? rawBody.entryId : undefined) ??
    sanitizeEntryId(c.req.header(V2_HEADER_NAMES.entryId));
  // AMR's v2 signin_finished validator strictly requires `entry_id` whenever `hook_id` is sent.
  const v2EntryId = explicitV2EntryId ?? (v2HookId ? randomUUID() : undefined);
  const v2AttemptId =
    sanitizeV2EntityId(typeof rawBody.attemptId === 'string' ? rawBody.attemptId : undefined) ??
    sanitizeV2EntityId(c.req.header(V2_HEADER_NAMES.attemptId));
  return { explicitV2HookId, explicitV2EntryId, v2HookId, v2EntryId, v2AttemptId };
}
