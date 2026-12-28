// Standalone browser-side Tracert client wrapper.
//
// Deliberately independent of `posthog-js` (never uses compat/posthog shims)
// so dual-write during migration and eventual PostHog removal stay isolated.
// Lazy-loads `@powerformer/tracert` only when `/api/analytics/config` returns
// valid `tracert: { spmA, endpoint }`.

import type { AnalyticsTracertConfig } from '@open-design/contracts/analytics';
import type { EventDraft, Tracert } from '@powerformer/tracert';
import { scrubExceptionList, scrubFilePath } from './scrub';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_PROPERTIES_KEYS = 256;
const MAX_KEY_LENGTH = 128;
const MAX_STRING_CODE_POINTS = 4096;
const MAX_ARRAY_ITEMS = 100;
const MAX_NESTING_DEPTH = 8;
const MAX_ID_LENGTH = 256;
const MAX_APP_VERSION_LENGTH = 128;

const SUPPRESSED_EVENTS = new Set<string>(['$opt_in']);

export interface WebTracertInitOptions {
  tracert: AnalyticsTracertConfig;
  telemetryEnv: string;
  deviceId: string;
  sessionId: string;
  appVersion: string;
  superProperties: Record<string, unknown>;
  userId?: string | null;
  personProperties?: Record<string, unknown> | null;
}

let instance: Tracert | null = null;
let active = false;
let currentDeviceId: string | null = null;
let lastKnownDeviceId: string | null = null;
let currentSessionId: string | null = null;
let currentUserId: string | null = null;
let superProperties: Record<string, unknown> = {};
let pendingPersonProperties: Record<string, unknown> | null = null;

export function normalizeWebTracertEnvironment(env: string | undefined): 'prod' | 'test' {
  const normalized = env?.trim().toLowerCase();
  if (normalized === 'prod' || normalized === 'production') return 'prod';
  return 'test';
}

export function normalizeWebTracertUuid(candidate: string | undefined | null): string | undefined {
  if (typeof candidate !== 'string') return undefined;
  const lowered = candidate.trim().toLowerCase();
  return UUID_RE.test(lowered) ? lowered : undefined;
}

function truncateCodePoints(value: string, max: number): string {
  const chars = [...value];
  return chars.length <= max ? value : chars.slice(0, max).join('');
}

function cleanId(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? truncateCodePoints(trimmed, MAX_ID_LENGTH) : null;
}

function scrubUrlString(url: unknown): unknown {
  if (typeof url !== 'string') return url;
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url;
  }
}

export function sanitizeWebTracertProperties(
  input: Record<string, unknown>,
): Record<string, unknown> {
  const seen = new Set<object>();

  const sanitizeValue = (value: unknown, depth: number): unknown => {
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
    if (typeof value === 'string') return truncateCodePoints(value, MAX_STRING_CODE_POINTS);
    if (value instanceof Date) {
      return Number.isFinite(value.getTime()) ? value.toISOString() : undefined;
    }
    if (typeof value !== 'object' || value === null) return undefined;
    if (depth >= MAX_NESTING_DEPTH || seen.has(value)) return undefined;

    seen.add(value);
    try {
      if (Array.isArray(value)) {
        const out: unknown[] = [];
        const limit = Math.min(value.length, MAX_ARRAY_ITEMS);
        for (let i = 0; i < limit; i += 1) {
          const item = sanitizeValue(value[i], depth + 1);
          out.push(item === undefined ? null : item);
        }
        return out;
      }
      const out: Record<string, unknown> = {};
      let count = 0;
      for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
        if (count >= MAX_PROPERTIES_KEYS) break;
        if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
        if ([...key].length > MAX_KEY_LENGTH) continue;
        const cleaned = sanitizeValue(raw, depth + 1);
        if (cleaned === undefined) continue;
        out[key] = cleaned;
        count += 1;
      }
      return out;
    } finally {
      seen.delete(value);
    }
  };

  return sanitizeValue(input, 0) as Record<string, unknown>;
}

function scrubDraft(draft: EventDraft): EventDraft | null {
  if (draft.type === 'capture' && draft.event && SUPPRESSED_EVENTS.has(draft.event)) {
    return null;
  }

  // Keep Tracert identity pinned to OpenDesign's canonical installationId /
  // sessionId / AMR userId so browser events join seamlessly with daemon and
  // historical PostHog records without rotating existing device_ids.
  const effectiveDeviceId = currentDeviceId ?? lastKnownDeviceId;
  if (effectiveDeviceId) {
    draft.identity.deviceId = effectiveDeviceId;
    draft.identity.anonymousId = effectiveDeviceId;
  }
  if (currentSessionId) {
    draft.identity.sessionId = currentSessionId;
  }
  draft.identity.userId = currentUserId;

  if (draft.context.page?.url) {
    const cleaned = scrubUrlString(draft.context.page.url);
    if (typeof cleaned === 'string') draft.context.page.url = cleaned;
  }

  const props = { ...draft.properties };
  if (typeof props.$current_url === 'string') {
    props.$current_url = scrubUrlString(props.$current_url);
  }
  if (typeof props.$referrer === 'string') {
    props.$referrer = scrubUrlString(props.$referrer);
  }
  if (draft.event === '$exception') {
    if (Array.isArray(props.$exception_list)) {
      props.$exception_list = scrubExceptionList(
        props.$exception_list as Array<Record<string, unknown>>,
      );
    }
    if (typeof props.$exception_source === 'string') {
      props.$exception_source = scrubFilePath(props.$exception_source);
    }
  }
  if (draft.event === '$set' && props.$set && typeof props.$set === 'object' && !Array.isArray(props.$set)) {
    const cleanSet = sanitizeWebTracertProperties(props.$set as Record<string, unknown>);
    if (Object.keys(cleanSet).length > 0) {
      draft.person = {
        ...draft.person,
        processing: true,
        set: cleanSet,
      };
    }
  }
  draft.properties = sanitizeWebTracertProperties(props);
  return draft;
}

export function isValidTracertConfig(
  tracert: AnalyticsTracertConfig | null | undefined,
): tracert is AnalyticsTracertConfig {
  if (!tracert) return false;
  const spmA = typeof tracert.spmA === 'string' ? tracert.spmA.trim() : '';
  const endpoint = typeof tracert.endpoint === 'string' ? tracert.endpoint.trim() : '';
  if (!spmA || !endpoint) return false;
  try {
    const parsed = new URL(endpoint);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.search && !parsed.hash;
  } catch {
    return false;
  }
}

export async function initWebTracert(options: WebTracertInitOptions): Promise<boolean> {
  if (!isValidTracertConfig(options.tracert)) return false;

  currentDeviceId = cleanId(options.deviceId);
  if (currentDeviceId) lastKnownDeviceId = currentDeviceId;
  currentSessionId = cleanId(options.sessionId);
  if (options.userId !== undefined) {
    currentUserId = cleanId(options.userId);
  }
  superProperties = {
    ...superProperties,
    ...options.superProperties,
    ...(currentDeviceId ? { device_id: currentDeviceId } : {}),
    ...(currentUserId ? { user_id: currentUserId } : {}),
  };
  if (options.personProperties) {
    pendingPersonProperties = {
      ...(pendingPersonProperties ?? {}),
      ...options.personProperties,
    };
  }

  if (instance) {
    try {
      instance.setConsent('granted');
      active = true;
      flushWebTracertPersonProperties();
      return true;
    } catch {
      return false;
    }
  }

  try {
    const { Tracert: TracertCtor } = await import('@powerformer/tracert');
    const client = new TracertCtor();
    const cleanVersion = options.appVersion.trim()
      ? truncateCodePoints(options.appVersion.trim(), MAX_APP_VERSION_LENGTH)
      : undefined;
    client.init({
      spmA: options.tracert.spmA.trim(),
      endpoint: options.tracert.endpoint.trim().replace(/\/+$/, ''),
      environment: normalizeWebTracertEnvironment(options.telemetryEnv),
      ...(cleanVersion ? { appVersion: cleanVersion } : {}),
      consent: { initial: 'granted' },
      identity: { storage: 'localStorage' },
      queueStorage: 'sessionStorage',
      beforeSend: scrubDraft,
    });
    // Explicitly assert granted consent so a prior session's persisted
    // 'denied' value in localStorage cannot override a fresh daemon opt-in.
    client.setConsent('granted');
    instance = client;
    active = true;
    flushWebTracertPersonProperties();
    return true;
  } catch {
    return false;
  }
}

export function isWebTracertActive(): boolean {
  return instance !== null && active;
}

export function registerWebTracertProperties(properties: Record<string, unknown>): void {
  superProperties = {
    ...superProperties,
    ...properties,
  };
}

export function setWebTracertUserId(userId: string | null): void {
  currentUserId = cleanId(userId);
  if (currentUserId) {
    superProperties = { ...superProperties, user_id: currentUserId };
  } else {
    const { user_id: _dropped, ...rest } = superProperties;
    superProperties = rest;
  }
}

export function setWebTracertPersonProperties(properties: Record<string, unknown>): void {
  pendingPersonProperties = {
    ...(pendingPersonProperties ?? {}),
    ...properties,
  };
  flushWebTracertPersonProperties();
}

function flushWebTracertPersonProperties(): void {
  if (!instance || !active || !pendingPersonProperties) return;
  const props = pendingPersonProperties;
  try {
    instance.capture('$set', sanitizeWebTracertProperties({
      ...superProperties,
      ...props,
      $set: props,
    }));
    pendingPersonProperties = null;
  } catch {
    // Best-effort — capture failures must never propagate.
  }
}

export function applyWebTracertConsent(consentGranted: boolean): void {
  if (!instance) return;
  try {
    if (consentGranted) {
      instance.setConsent('granted');
      active = true;
      // Only flush queued person properties once an explicit post-opt-in
      // identity is confirmed (via applyWebTracertIdentity or initWebTracert),
      // so an opt-out -> Delete-my-data -> opt-in sequence never stamps traits
      // onto the deleted installationId.
      if (currentDeviceId) {
        flushWebTracertPersonProperties();
      }
    } else {
      active = false;
      instance.setConsent('denied');
      instance.reset();
      currentDeviceId = null;
    }
  } catch {
    // Best-effort.
  }
}

export function applyWebTracertIdentity(installationId: string | null): void {
  const cleaned = cleanId(installationId);
  if (!cleaned) return;
  lastKnownDeviceId = cleaned;
  const changed = currentDeviceId !== cleaned;
  currentDeviceId = cleaned;
  superProperties = {
    ...superProperties,
    device_id: cleaned,
  };
  if (!instance) return;
  try {
    if (changed) {
      instance.reset();
    }
    if (active) {
      flushWebTracertPersonProperties();
    }
  } catch {
    // Best-effort.
  }
}

export function captureWebTracert(args: {
  event: string;
  properties: Record<string, unknown>;
  insertId: string;
  requestId?: string | null;
}): void {
  if (!instance || !active) return;
  try {
    const uuid = normalizeWebTracertUuid(args.insertId);
    const merged = sanitizeWebTracertProperties({
      ...superProperties,
      ...args.properties,
      event_id: args.insertId,
      $insert_id: args.insertId,
      ...(args.requestId ? { request_id: args.requestId } : {}),
    });
    instance.capture(args.event, merged, uuid ? { uuid } : undefined);
  } catch {
    // Swallow — analytics failures must never propagate.
  }
}

function randomWebUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return '00000000-0000-4000-8000-000000000001';
}

const MAX_COLLECTOR_EVENT_BYTES = 16_384;
const utf8Encoder = new TextEncoder();

function utf8ByteLength(value: string): number {
  return utf8Encoder.encode(value).byteLength;
}

function fitWebCollectorEventBytes<T extends { properties: Record<string, unknown> }>(envelope: T): T {
  if (utf8ByteLength(JSON.stringify(envelope)) <= MAX_COLLECTOR_EVENT_BYTES) {
    return envelope;
  }

  // Pass 1: trim long strings and cap stack frames while keeping diagnostics.
  const pass1Props: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(envelope.properties)) {
    if (typeof v === 'string') {
      pass1Props[k] = truncateCodePoints(v, 512);
    } else if (k === '$exception_list' && Array.isArray(v)) {
      pass1Props[k] = v.slice(0, 3).map((entry) => {
        if (!entry || typeof entry !== 'object') return entry;
        const copy = { ...(entry as Record<string, unknown>) };
        const st = copy.stacktrace as { type?: unknown; frames?: unknown[] } | undefined;
        if (st && Array.isArray(st.frames)) {
          copy.stacktrace = { ...st, frames: st.frames.slice(0, 15) };
        }
        return copy;
      });
    } else {
      pass1Props[k] = v;
    }
  }
  pass1Props._tracert_truncated = true;
  const pass1 = { ...envelope, properties: pass1Props };
  if (utf8ByteLength(JSON.stringify(pass1)) <= MAX_COLLECTOR_EVENT_BYTES) {
    return pass1;
  }

  // Pass 2: drop bulky stack/tail fields while preserving error summary & context.
  const pass2Props: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(pass1Props)) {
    if (k === '$exception_list' || k === 'daemon_log_tail' || k === 'error_stack') continue;
    pass2Props[k] = typeof v === 'string' ? truncateCodePoints(v, 256) : v;
  }
  pass2Props._tracert_truncated = true;
  const pass2 = { ...envelope, properties: pass2Props };
  if (utf8ByteLength(JSON.stringify(pass2)) <= MAX_COLLECTOR_EVENT_BYTES) {
    return pass2;
  }

  // Pass 3: keep only bounded core identity/error fields.
  const minimalProps: Record<string, unknown> = { _tracert_truncated: true };
  for (const key of [
    'event_id',
    '$insert_id',
    'device_id',
    'app_version',
    'env',
    'capture_source',
    '$exception_type',
    '$exception_message',
    '$exception_source',
    'handled',
  ]) {
    const val = pass2Props[key];
    if (val !== undefined) minimalProps[key] = typeof val === 'string' ? truncateCodePoints(val, 256) : val;
  }
  return { ...envelope, properties: minimalProps };
}

/**
 * Direct Collector v1 delivery for consent-bypassed browser safety/error
 * telemetry (`$exception`, `client_*` metrics, etc.). Uses text/plain JSON
 * with keepalive and no credentials (Collector v1 §6) and swallows all errors
 * so transport failures can never create an unhandledrejection loop.
 */
export function sendWebTracertSafetyEvent(args: {
  tracert: AnalyticsTracertConfig;
  event: string;
  distinctId: string;
  sessionId?: string | null;
  appVersion?: string | null;
  telemetryEnv?: string;
  insertId?: string;
  timestamp: string;
  properties: Record<string, unknown>;
}): void {
  if (!isValidTracertConfig(args.tracert)) return;
  const cleanDeviceId = cleanId(args.distinctId);
  if (!cleanDeviceId) return;

  const parsedTime = new Date(args.timestamp);
  const occurredAt = Number.isFinite(parsedTime.getTime())
    ? parsedTime.toISOString()
    : new Date().toISOString();
  const cleanVersion =
    typeof args.appVersion === 'string' && args.appVersion.trim()
      ? truncateCodePoints(args.appVersion.trim(), MAX_APP_VERSION_LENGTH)
      : undefined;

  const envelope = fitWebCollectorEventBytes({
    schema_version: 1 as const,
    type: 'capture' as const,
    id: normalizeWebTracertUuid(args.insertId) ?? randomWebUuid(),
    event: args.event,
    event_version: 1,
    occurred_at: occurredAt,
    identity: {
      anonymous_id: cleanDeviceId,
      device_id: cleanDeviceId,
      user_id: cleanId(
        typeof args.properties.user_id === 'string' ? args.properties.user_id : currentUserId,
      ),
      session_id: cleanId(args.sessionId),
    },
    context: {
      environment: normalizeWebTracertEnvironment(args.telemetryEnv),
      sdk: {
        name: 'open-design-web-error-tracking',
        version: '1',
        behavior_version: '1',
      },
      ...(cleanVersion ? { app_version: cleanVersion } : {}),
    },
    properties: sanitizeWebTracertProperties(args.properties),
  });

  const body = JSON.stringify({
    schema_version: 1,
    spmA: args.tracert.spmA.trim(),
    batch: [envelope],
  });

  try {
    void fetch(args.tracert.endpoint.trim().replace(/\/+$/, ''), {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=UTF-8' },
      body,
      keepalive: true,
      credentials: 'omit',
    }).catch(() => {
      // Swallow network errors so safety transport never triggers unhandledrejection.
    });
  } catch {
    // Best-effort.
  }
}

/** Test-only reset helper. */
export function resetWebTracertForTests(): void {
  try {
    instance?.destroy();
  } catch {
    // Ignore destroy errors during test teardown.
  }
  instance = null;
  active = false;
  currentDeviceId = null;
  lastKnownDeviceId = null;
  currentSessionId = null;
  currentUserId = null;
  superProperties = {};
  pendingPersonProperties = null;
}
