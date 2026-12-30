import { link, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createTracker, uuid } from './core.ts';
import type { Entry, Registry, PendingEvent, Receipt } from './core.ts';
import { unknownHost } from './host.ts';
import { unknownDevice } from './device.ts';
import type { DeviceIdentity } from './device.ts';
import { currentProductId } from '../shared/product-identity.ts';

export type Identity = { installation_id: string; utm_source: string | null; created_at: string };
const sourcePattern = /^[A-Za-z0-9_.-]{1,64}$/;
const appCommitPattern = /^[0-9a-f]{7,40}$/i;

export const DEFAULT_TRACERT_ENDPOINT = 'https://tracert-analytics.com/t/events';
export const TRACERT_BATCH_BYTES = 48 * 1024;
export const TRACERT_EVENT_BYTES = 16 * 1024;
export const TRACERT_MAX_BATCH_EVENTS = 100;
export const TRACERT_SDK_NAME = 'tracert-node';
export const TRACERT_SDK_VERSION = '0.8.0';
// Hard protocol limits enforced by Tracert Collector v1 (`validateEnvelope`); exceeding any
// limit causes the collector to reject the event with `INVALID_EVENT`. In dual-write mode,
// the Tracert copy caps individual string properties at 4,096 Unicode code points while
// PostHog keeps its larger producer caps (e.g. 8,000 / 6,000 chars on `$ai_generation` turns).
const MAX_OBJECT_KEYS = 256;
const MAX_ARRAY_LENGTH = 100;
const MAX_STRING_CHARS = 4096;
const MAX_KEY_CHARS = 128;
const MAX_DEPTH = 8;

function normalizeAppCommit(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return appCommitPattern.test(trimmed) ? trimmed.slice(0, 7).toLowerCase() : undefined;
}

export async function loadIdentity(directory: string, source?: string): Promise<Identity> {
  if (source !== undefined && (typeof source !== 'string' || !sourcePattern.test(source))) throw new Error('INVALID_SOURCE');
  const file = path.join(directory, 'identity.json');
  async function read(): Promise<Identity> {
    const value = JSON.parse(await readFile(file, 'utf8'));
    if (typeof value.installation_id !== 'string' || !uuid.test(value.installation_id)
      || (value.utm_source !== null && (typeof value.utm_source !== 'string' || !sourcePattern.test(value.utm_source)))
      || !Number.isFinite(Date.parse(value.created_at))) throw new Error('INVALID_IDENTITY');
    return value;
  }
  try { return await read(); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const identity: Identity = { installation_id: crypto.randomUUID(), utm_source: source ?? null, created_at: new Date().toISOString() };
  const temporary = file + '.' + crypto.randomUUID();
  try {
    await writeFile(temporary, JSON.stringify(identity), { mode: 0o600, flag: 'wx' });
    // Publish a complete file exclusively; concurrent processes read the winning identity.
    try { await link(temporary, file); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    return await read();
  } finally { await rm(temporary, { force: true }); }
}

// Only an explicit installation updates attribution; ordinary startup retains it.
export async function saveInstallationSource(directory: string, source?: string): Promise<Identity> {
  const identity = await loadIdentity(directory, source);
  if (source === undefined || source === identity.utm_source) return identity;
  const updated = { ...identity, utm_source: source };
  const temporary = path.join(directory, 'identity.' + crypto.randomUUID() + '.tmp');
  try {
    await writeFile(temporary, JSON.stringify(updated), { mode: 0o600, flag: 'wx' });
    await rename(temporary, path.join(directory, 'identity.json'));
  } finally { await rm(temporary, { force: true }); }
  return updated;
}

export type PosthogEndpoint = {
  url: URL;
  token: string;
  geoip: boolean;
  env: 'development' | 'test' | 'production';
  testRunId?: string;
};

export function parsePosthogEndpoint(options: {
  host: string;
  token: string;
  env: string;
  testRunId?: string;
  geoip?: boolean;
}): PosthogEndpoint {
  if (options.env !== 'development' && options.env !== 'test' && options.env !== 'production') {
    throw new Error('INVALID_TRACKING_ENV');
  }
  const url = new URL(options.host);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('INVALID_INGEST_HOST');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname))) throw new Error('INVALID_INGEST_HOST');
  if (!/^phc_[A-Za-z0-9_]+$/.test(options.token)) throw new Error('PUBLIC_PROJECT_TOKEN_REQUIRED');
  if (options.testRunId && (!uuid.test(options.testRunId) || options.env !== 'test')) throw new Error('INVALID_TEST_RUN');
  return {
    url,
    token: options.token,
    geoip: Boolean(options.geoip),
    env: options.env,
    ...(options.testRunId ? { testRunId: options.testRunId } : {}),
  };
}

export type TracertEndpoint = {
  url: URL;
  spmA: string | number;
  env: 'development' | 'test' | 'production';
  tracertEnv: 'test' | 'prod';
  testRunId?: string;
};

export function parseTracertSpmA(raw: unknown): string | number | null {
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

export function parseTracertEndpoint(options: {
  endpoint: string;
  spmA: string | number;
  env: string;
  testRunId?: string;
}): TracertEndpoint {
  if (options.env !== 'development' && options.env !== 'test' && options.env !== 'production') {
    throw new Error('INVALID_TRACKING_ENV');
  }
  const spmA = parseTracertSpmA(options.spmA);
  if (spmA === null) throw new Error('INVALID_SPMA');
  const url = new URL(options.endpoint);
  if (url.username || url.password || url.search || url.hash) throw new Error('INVALID_INGEST_ENDPOINT');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))) {
    throw new Error('INVALID_INGEST_ENDPOINT');
  }
  if (options.testRunId && (!uuid.test(options.testRunId) || options.env !== 'test')) throw new Error('INVALID_TEST_RUN');
  return {
    url,
    spmA,
    env: options.env,
    tracertEnv: options.env === 'production' ? 'prod' : 'test',
    ...(options.testRunId ? { testRunId: options.testRunId } : {}),
  };
}

function truncateCodePoints(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  const chars = [...value];
  return chars.length <= maxChars ? value : chars.slice(0, maxChars).join('');
}

type TracertJsonValue = string | number | boolean | null | TracertJsonValue[] | { [key: string]: TracertJsonValue };

function sanitizeTracertValue(value: unknown, depth: number, seen: Set<object>): TracertJsonValue | undefined {
  if (value === null) return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') return truncateCodePoints(value, MAX_STRING_CHARS);
  if (typeof value !== 'object' || value === null || depth > MAX_DEPTH || seen.has(value)) return undefined;
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const items: TracertJsonValue[] = [];
      for (const item of value.slice(0, MAX_ARRAY_LENGTH)) {
        const cleaned = sanitizeTracertValue(item, depth + 1, seen);
        items.push(cleaned === undefined ? null : cleaned);
      }
      return items;
    }
    const obj: Record<string, TracertJsonValue> = {};
    let count = 0;
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (count >= MAX_OBJECT_KEYS) break;
      if (!key || [...key].length > MAX_KEY_CHARS) continue;
      const cleaned = sanitizeTracertValue(item, depth + 1, seen);
      if (cleaned === undefined) continue;
      obj[key] = cleaned;
      count += 1;
    }
    return obj;
  } finally {
    seen.delete(value);
  }
}

export function sanitizeTracertProperties(input: Record<string, unknown>): Record<string, TracertJsonValue> {
  const result = sanitizeTracertValue(input, 1, new Set());
  return result && typeof result === 'object' && !Array.isArray(result) ? result : {};
}

export function posthogCommonProperties(options: {
  endpoint: Pick<PosthogEndpoint, 'env' | 'geoip' | 'testRunId'>;
  identity: Identity;
  device: DeviceIdentity;
  appVersion: string;
  appCommit?: string;
  source: string | null;
  eventId: string;
  occurredAt: string;
  entrypoint: Entry;
  hostContext?: Record<string, unknown>;
  deviceTimezone: string | null;
  utcOffsetMinutes: number;
  channel?: string;
}) {
  const { endpoint, identity, device, appVersion, source, eventId, occurredAt, entrypoint, hostContext, deviceTimezone, utcOffsetMinutes, channel } = options;
  const appCommit = normalizeAppCommit(options.appCommit);
  return {
    event_schema_version: 1,
    schema_version: 1,
    product: currentProductId(),
    source_product: currentProductId(),
    ...(hostContext ?? unknownHost),
    app_version: appVersion,
    ...(appCommit ? { app_commit: appCommit } : {}),
    env: endpoint.env,
    channel: channel ?? 'standalone',
    ...(endpoint.testRunId ? { test_run_id: endpoint.testRunId } : {}),
    event_id: eventId,
    $insert_id: eventId,
    occurred_at: occurredAt,
    installation_id: identity.installation_id,
    ...device,
    distinct_id: identity.installation_id,
    utm_source: source,
    od_utm_source: source,
    entrypoint,
    runtime: entrypoint === 'studio' ? 'browser' : 'node',
    capture_source: 'explicit',
    client_type: entrypoint === 'studio' ? 'web' : 'local',
    platform: os.platform(),
    arch: os.arch(),
    $os: os.type(),
    $os_version: os.release(),
    locale: Intl.DateTimeFormat().resolvedOptions().locale,
    device_timezone: deviceTimezone,
    utc_offset_minutes: utcOffsetMinutes,
    // GeoIP requires an ingress that discards IP after enrichment; custom collectors default to zero-IP mode.
    ...(endpoint.geoip
      ? { location_source: 'geoip', $geoip_disable: false }
      : { location_source: 'unknown', $geoip_disable: true, $ip: '0.0.0.0' }),
    $process_person_profile: false,
  };
}

export function tracertCommonProperties(options: {
  endpoint: Pick<TracertEndpoint, 'env' | 'testRunId'>;
  identity: Identity;
  device: DeviceIdentity;
  appVersion: string;
  appCommit?: string;
  source: string | null;
  eventId: string;
  occurredAt: string;
  entrypoint: Entry;
  hostContext?: Record<string, unknown>;
  deviceTimezone: string | null;
  utcOffsetMinutes: number;
  channel?: string;
}) {
  const { endpoint, identity, device, appVersion, source, eventId, occurredAt, entrypoint, hostContext, deviceTimezone, utcOffsetMinutes, channel } = options;
  const appCommit = normalizeAppCommit(options.appCommit);
  return {
    event_schema_version: 1,
    schema_version: 1,
    product: currentProductId(),
    source_product: currentProductId(),
    ...(hostContext ?? unknownHost),
    app_version: appVersion,
    ...(appCommit ? { app_commit: appCommit } : {}),
    env: endpoint.env,
    channel: channel ?? 'standalone',
    ...(endpoint.testRunId ? { test_run_id: endpoint.testRunId } : {}),
    event_id: eventId,
    occurred_at: occurredAt,
    installation_id: identity.installation_id,
    ...device,
    utm_source: source,
    od_utm_source: source,
    entrypoint,
    runtime: entrypoint === 'studio' ? 'browser' : 'node',
    capture_source: 'explicit',
    client_type: entrypoint === 'studio' ? 'web' : 'local',
    platform: os.platform(),
    arch: os.arch(),
    os: os.type(),
    os_version: os.release(),
    locale: Intl.DateTimeFormat().resolvedOptions().locale,
    device_timezone: deviceTimezone,
    utc_offset_minutes: utcOffsetMinutes,
  };
}

export type TracertEnvelope = {
  schema_version: 1;
  type: 'capture';
  id: string;
  occurred_at: string;
  identity: {
    anonymous_id: string;
    user_id: null;
    session_id: null;
    device_id?: string;
  };
  context: {
    environment: 'test' | 'prod';
    app_version?: string;
    sdk: {
      name: string;
      version: string;
      behavior_version: string;
    };
  };
  event: string;
  event_version: 1;
  properties: Record<string, TracertJsonValue>;
};

function normalizeOccurredAt(value: string): string {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : new Date().toISOString();
}

export function buildTracertEnvelope(options: {
  endpoint: TracertEndpoint;
  event: string;
  eventId: string;
  occurredAt: string;
  identity: Identity;
  device: DeviceIdentity;
  appVersion: string;
  properties: Record<string, unknown>;
}): TracertEnvelope {
  const deviceId = options.device.device_id && options.device.device_id !== 'unknown'
    ? options.device.device_id
    : undefined;
  return {
    schema_version: 1,
    type: 'capture',
    id: options.eventId,
    occurred_at: normalizeOccurredAt(options.occurredAt),
    identity: {
      anonymous_id: options.identity.installation_id,
      user_id: null,
      session_id: null,
      ...(deviceId ? { device_id: deviceId } : {}),
    },
    context: {
      environment: options.endpoint.tracertEnv,
      ...(options.appVersion ? { app_version: options.appVersion } : {}),
      sdk: {
        name: TRACERT_SDK_NAME,
        version: TRACERT_SDK_VERSION,
        behavior_version: '1',
      },
    },
    event: options.event,
    event_version: 1,
    properties: sanitizeTracertProperties(options.properties),
  };
}

export async function postPosthogBatch(options: {
  endpoint: PosthogEndpoint;
  batch: readonly unknown[];
  signal: AbortSignal;
  maxBytes?: number;
  timeoutMs?: number;
  fetch?: typeof fetch;
  isEnabled?: () => boolean;
}): Promise<Receipt> {
  if (options.signal.aborted || (options.isEnabled && !options.isEnabled())) return 'drop';
  const body = JSON.stringify({ api_key: options.endpoint.token, batch: options.batch });
  if (Buffer.byteLength(body) > (options.maxBytes ?? 64 * 1024)) return 'drop';
  try {
    const response = await (options.fetch ?? fetch)(new URL('/batch/', options.endpoint.url), {
      method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body,
      signal: AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs ?? 1500)]),
    });
    if (!response.ok) return response.status === 429 || response.status >= 500 ? 'retry' : 'drop';
    const receipt = await response.json() as { status?: number | string; quota_limited?: unknown };
    const limited = receipt.quota_limited;
    const quotaLimited = Array.isArray(limited) ? limited.length > 0
      : limited && typeof limited === 'object' ? Object.keys(limited).length > 0 : !!limited;
    return (receipt.status === 1 || receipt.status === 'Ok') && !quotaLimited ? 'accepted' : 'retry';
  } catch {
    return options.signal.aborted ? 'drop' : 'retry';
  }
}

export type PosthogEventIdentity = {
  distinct_id?: string;
  device_id?: string;
  device_id_source?: DeviceIdentity['device_id_source'] | 'browser';
  user_id?: string;
};
export async function postTracertBatch(options: {
  /** One-shot senders need to distinguish rejection from a terminal queue acknowledgement. */
  dropRejected?: boolean;
  endpoint: TracertEndpoint;
  batch: readonly unknown[];
  scopeId?: string;
  writeKey?: string;
  signal: AbortSignal;
  maxBytes?: number;
  timeoutMs?: number;
  fetch?: typeof fetch;
  isEnabled?: () => boolean;
}): Promise<Receipt> {
  if (options.signal.aborted || (options.isEnabled && !options.isEnabled())) return 'drop';
  if (options.batch.length === 0 || options.batch.length > TRACERT_MAX_BATCH_EVENTS) return 'drop';
  const body = JSON.stringify({
    schema_version: 1,
    spmA: options.endpoint.spmA,
    ...(options.scopeId && { scope_id: options.scopeId }),
    batch: options.batch,
  });
  if (Buffer.byteLength(body) > (options.maxBytes ?? TRACERT_BATCH_BYTES)) return 'drop';
  try {
    const response = await (options.fetch ?? fetch)(options.endpoint.url, {
      method: 'POST', redirect: 'error', body,
      headers: {
        'content-type': 'application/json',
        ...(options.writeKey && { Authorization: `Bearer ${options.writeKey}` }),
      },
      signal: AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs ?? 1500)]),
    });
    if (!response.ok) return response.status === 429 || response.status >= 500 ? 'retry' : 'drop';
    const receipt = await response.json() as { results?: Array<{ status?: string }> };
    if (!Array.isArray(receipt.results) || receipt.results.length !== options.batch.length) return 'retry';
    if (receipt.results.some(item => item?.status === 'retry')) return 'retry';
    if (options.dropRejected && receipt.results.some(item => item?.status === 'rejected')) return 'drop';
    return receipt.results.every(item => item?.status === 'accepted' || item?.status === 'rejected')
      ? 'accepted'
      : 'retry';
  } catch {
    return options.signal.aborted ? 'drop' : 'retry';
  }
}

export function createPosthogSender(options: {
  host: string; token: string; identity: Identity; appVersion: string; appCommit?: string; device?: () => Promise<DeviceIdentity>;
  env: 'development' | 'test' | 'production'; testRunId?: string; timeoutMs?: number; fetch?: typeof fetch; geoip?: boolean; source?: () => string | null;
  channel?: 'standalone' | 'cloud_web';
  resolveEventIdentity?: (event: PendingEvent) => PosthogEventIdentity | undefined;
  isEnabled?: () => boolean;
}) {
  const endpoint = parsePosthogEndpoint(options);
  return async (events: readonly PendingEvent[], signal: AbortSignal): Promise<Receipt> => {
    const device = options.device ? await options.device() : unknownDevice;
    if (signal.aborted || (options.isEnabled && !options.isEnabled())) return 'drop';
    const source = options.source?.() ?? options.identity.utm_source;
    const batch = events.map(event => {
      const identity = options.resolveEventIdentity?.(event);
      const utmSource = typeof event.properties.utm_source === 'string' && event.properties.utm_source
        ? event.properties.utm_source : source;
      const referringDomain =
        typeof event.properties.referring_domain === 'string' && event.properties.referring_domain
          ? event.properties.referring_domain
          : undefined;
      return {
        event: event.event,
        uuid: event.event_id,
        timestamp: event.occurred_at,
        properties: {
          ...event.properties,
          ...posthogCommonProperties({
            endpoint,
            identity: options.identity,
            device,
            appVersion: options.appVersion,
            appCommit: options.appCommit,
            source: utmSource,
            eventId: event.event_id,
            occurredAt: event.occurred_at,
            entrypoint: event.entrypoint,
            hostContext: event.host_context,
            deviceTimezone: event.device_timezone,
            utcOffsetMinutes: event.utc_offset_minutes,
            channel: options.channel ?? (typeof event.properties.channel === 'string' ? event.properties.channel : undefined),
          }),
          ...(referringDomain
            ? { $referring_domain: referringDomain, $referrer: `https://${referringDomain}/` }
            : {}),
          ...(identity?.distinct_id ? { distinct_id: identity.distinct_id } : {}),
          ...(identity?.device_id ? { device_id: identity.device_id, device_id_source: identity.device_id_source ?? 'browser' } : {}),
          ...(identity?.user_id ? { user_id: identity.user_id, amr_user_id: event.properties.amr_user_id || identity.user_id } : {}),
        },
      };
    });
    return postPosthogBatch({
      endpoint,
      batch,
      signal,
      maxBytes: 64 * 1024,
      timeoutMs: options.timeoutMs ?? 1500,
      fetch: options.fetch,
      isEnabled: options.isEnabled,
    });
  };
}

export function createTracertSender(options: {
  endpoint: string; spmA: string | number; identity: Identity; appVersion: string; appCommit?: string; device?: () => Promise<DeviceIdentity>;
  env: 'development' | 'test' | 'production'; testRunId?: string; timeoutMs?: number; fetch?: typeof fetch; source?: () => string | null;
  isEnabled?: () => boolean;
}) {
  const endpoint = parseTracertEndpoint(options);
  return async (events: readonly PendingEvent[], signal: AbortSignal): Promise<Receipt> => {
    const device = options.device ? await options.device() : unknownDevice;
    if (signal.aborted || (options.isEnabled && !options.isEnabled())) return 'drop';
    const source = options.source?.() ?? options.identity.utm_source;
    const batch = events.map(event => buildTracertEnvelope({
      endpoint,
      event: event.event,
      eventId: event.event_id,
      occurredAt: event.occurred_at,
      identity: options.identity,
      device,
      appVersion: options.appVersion,
      properties: {
        ...event.properties,
        ...tracertCommonProperties({
          endpoint,
          identity: options.identity,
          device,
          appVersion: options.appVersion,
          appCommit: options.appCommit,
          source,
          eventId: event.event_id,
          occurredAt: event.occurred_at,
          entrypoint: event.entrypoint,
          hostContext: event.host_context,
          deviceTimezone: event.device_timezone,
          utcOffsetMinutes: event.utc_offset_minutes,
          channel: typeof event.properties.channel === 'string' ? event.properties.channel : undefined,
        }),
      },
    }));
    return postTracertBatch({
      endpoint,
      batch,
      signal,
      maxBytes: TRACERT_BATCH_BYTES,
      timeoutMs: options.timeoutMs ?? 1500,
      fetch: options.fetch,
      isEnabled: options.isEnabled,
    });
  };
}

export function createDualWriteSender(options: {
  posthog?: ((events: readonly PendingEvent[], signal: AbortSignal) => Promise<Receipt>) | null;
  tracert?: ((events: readonly PendingEvent[], signal: AbortSignal) => Promise<Receipt>) | null;
}) {
  const { posthog, tracert } = options;
  if (posthog && !tracert) return posthog;
  if (tracert && !posthog) return tracert;
  if (!posthog && !tracert) return async () => 'drop' as const;
  return async (events: readonly PendingEvent[], signal: AbortSignal): Promise<Receipt> => {
    const [posthogReceipt] = await Promise.all([
      posthog!(events, signal),
      tracert!(events, signal).catch(() => 'drop' as const),
    ]);
    return posthogReceipt;
  };
}

export function createNodeTracking<const R extends Registry>(options: {
  registry: R; identity: Identity; host?: string; token?: string; tracert?: { endpoint: string; spmA: string | number } | null;
  appVersion: string; appCommit?: string; device?: () => Promise<DeviceIdentity>;
  env: 'development' | 'test' | 'production'; testRunId?: string; entrypoint: Entry;
  enabled: boolean; timeoutMs?: number; flushIntervalMs?: number; maxQueue?: number; geoip?: boolean; source?: () => string | null;
  resolveEventIdentity?: (event: PendingEvent) => PosthogEventIdentity | undefined; isEnabled?: () => boolean;
  fetch?: typeof fetch;
}) {
  const posthogEnabled = options.enabled && Boolean(options.host) && Boolean(options.token);
  const tracertEnabled = options.enabled && Boolean(options.tracert?.endpoint) && options.tracert?.spmA !== undefined && options.tracert?.spmA !== '';
  const enabled = posthogEnabled || tracertEnabled;
  const posthogSender = posthogEnabled
    ? createPosthogSender({ ...options, host: options.host!, token: options.token! })
    : null;
  const tracertSender = tracertEnabled
    ? createTracertSender({ ...options, endpoint: options.tracert!.endpoint, spmA: options.tracert!.spmA })
    : null;
  const send = enabled ? createDualWriteSender({ posthog: posthogSender, tracert: tracertSender }) : async () => 'drop' as const;
  return createTracker({ ...options, enabled, send });
}
