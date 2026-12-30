// Standalone daemon-side Tracert transport.
//
// Deliberately independent from PostHog (`posthog-node`) so dual-write during
// migration and eventual PostHog removal require zero changes to Tracert
// capture logic. Never embeds internal endpoints or site IDs: when either
// TRACERT_SPMA or TRACERT_ENDPOINT is absent/invalid, everything fails closed
// to a silent no-op with zero outbound network traffic.

import crypto from 'node:crypto';
import { TracertNode, type NodeIdentity } from '@powerformer/tracert/node';
import { readTelemetryEnvironment } from './telemetry-environment.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_PROPERTIES_KEYS = 256;
const MAX_KEY_LENGTH = 128;
const MAX_STRING_CODE_POINTS = 4096;
const MAX_ARRAY_ITEMS = 100;
const MAX_NESTING_DEPTH = 8;
const MAX_APP_VERSION_LENGTH = 128;
const MAX_ID_LENGTH = 256;

export interface TracertDaemonConfig {
  spmA: string;
  endpoint: string;
  /** Raw OpenDesign telemetry env (e.g. production / development / local_development / test). */
  env: string;
  /** Collector v1 environment enum ('prod' | 'test'). */
  environment: 'prod' | 'test';
}

export function normalizeTracertEnvironment(value: string | undefined): 'prod' | 'test' {
  const normalized = value?.trim().toLowerCase();
  if (normalized === 'prod' || normalized === 'production') return 'prod';
  return 'test';
}

export function readTracertConfig(
  env: NodeJS.ProcessEnv = process.env,
  packagedRuntime?: boolean,
): TracertDaemonConfig | null {
  if (env.TRACERT_ENABLED?.trim().toLowerCase() === 'false') return null;

  const spmA = env.TRACERT_SPMA?.trim();
  const rawEndpoint = env.TRACERT_ENDPOINT?.trim();
  if (!spmA || !rawEndpoint) return null;
  if (/[\s\x00-\x1f]/.test(spmA) || [...spmA].length > MAX_ID_LENGTH) return null;

  let parsed: URL;
  try {
    parsed = new URL(rawEndpoint);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.search || parsed.hash) return null;

  const telemetryEnv = readTelemetryEnvironment(env, packagedRuntime);
  const environment = normalizeTracertEnvironment(env.TRACERT_ENVIRONMENT?.trim() || telemetryEnv);
  return {
    spmA,
    endpoint: rawEndpoint.replace(/\/+$/, ''),
    env: telemetryEnv,
    environment,
  };
}

export function normalizeTracertUuid(candidate: string | undefined | null): string | undefined {
  if (typeof candidate !== 'string') return undefined;
  const lowered = candidate.trim().toLowerCase();
  return UUID_RE.test(lowered) ? lowered : undefined;
}

function truncateCodePoints(value: string, max: number): string {
  const chars = [...value];
  return chars.length <= max ? value : chars.slice(0, max).join('');
}

function cleanIdentityString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return truncateCodePoints(trimmed, MAX_ID_LENGTH);
}

/**
 * Coerce an arbitrary property bag into a Collector v1-safe JSON object so
 * oversized strings, deep objects, or non-JSON values never cause an event to
 * be rejected with INVALID_EVENT.
 */
export function sanitizeTracertProperties(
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

export interface DaemonTracertClient {
  capture(args: {
    eventName: string;
    distinctId: string;
    sessionId?: string | null;
    userId?: string | null;
    appVersion?: string | null;
    properties: Record<string, unknown>;
    insertId?: string;
  }): boolean;
  identify(args: {
    anonymousDistinctId: string;
    distinctId: string;
    properties?: Record<string, unknown>;
    personSet?: Record<string, unknown>;
    insertId?: string;
  }): boolean;
  shutdown(): Promise<void>;
}

export function createDaemonTracertClient(
  cfg: TracertDaemonConfig,
  options?: { fetch?: typeof fetch },
): DaemonTracertClient {
  const client = new TracertNode({
    spmA: cfg.spmA,
    endpoint: cfg.endpoint,
    environment: cfg.environment,
    sdkName: 'open-design-daemon',
    transport: {
      flushIntervalMs: 1000,
      batchSize: 20,
    },
    ...(options?.fetch ? { fetch: options.fetch } : {}),
  });

  return {
    capture({ eventName, distinctId, sessionId, userId, appVersion, properties, insertId }) {
      const cleanDeviceId = cleanIdentityString(distinctId);
      const cleanUserId =
        cleanIdentityString(userId) ??
        cleanIdentityString(properties.user_id);
      if (!cleanDeviceId && !cleanUserId) return false;
      const identity: NodeIdentity = {
        anonymousId: cleanDeviceId,
        deviceId: cleanDeviceId,
        userId: cleanUserId,
        sessionId: cleanIdentityString(sessionId),
      };
      const cleanVersion =
        typeof appVersion === 'string' && appVersion.trim()
          ? truncateCodePoints(appVersion.trim(), MAX_APP_VERSION_LENGTH)
          : undefined;
      const uuid = normalizeTracertUuid(insertId);
      const result = client.capture({
        event: eventName,
        identity,
        properties: sanitizeTracertProperties(properties),
        ...(uuid ? { uuid } : {}),
        ...(cleanVersion ? { appVersion: cleanVersion } : {}),
      });
      return result.status === 'accepted';
    },

    identify({ anonymousDistinctId, distinctId, properties, personSet, insertId }) {
      const prevId = cleanIdentityString(anonymousDistinctId);
      const nextId = cleanIdentityString(distinctId);
      if (!prevId || !nextId || prevId === nextId) return false;
      const uuid = normalizeTracertUuid(insertId);
      const cleanSet =
        personSet && Object.keys(personSet).length > 0
          ? sanitizeTracertProperties(personSet)
          : undefined;
      const result = client.identify({
        previousIdentity: {
          anonymousId: prevId,
          deviceId: prevId,
          userId: null,
          sessionId: null,
        },
        identity: {
          anonymousId: nextId,
          deviceId: nextId,
          userId: null,
          sessionId: null,
        },
        properties: sanitizeTracertProperties(properties ?? {}),
        ...(cleanSet ? { person: { processing: true, set: cleanSet } } : {}),
        ...(uuid ? { uuid } : {}),
      });
      return result.status === 'accepted';
    },

    async shutdown() {
      try {
        await client.shutdown({ timeoutMs: 5_000 });
      } catch {
        // Best-effort flush on daemon shutdown.
      }
    },
  };
}

export interface StockBatchTracertEvent {
  id: string;
  event: string;
  timestamp: string;
  properties: Record<string, unknown>;
}

const MAX_COLLECTOR_BATCH_BYTES = 49_152;
const MAX_COLLECTOR_EVENT_BYTES = 16_384;
const MAX_COLLECTOR_BATCH_EVENTS = 100;

/**
 * Direct Collector v1 batch upload for bounded media-stock telemetry journals.
 * Splits batches at Collector v1 size/count limits (48 KiB / 100 events) so
 * larger journals never stall in an infinite retry loop.
 */
export async function captureStockBatchToTracert(args: {
  cfg: TracertDaemonConfig;
  distinctId: string;
  sessionId: string;
  appVersion: string;
  events: readonly StockBatchTracertEvent[];
  fetch?: typeof fetch;
  signal?: AbortSignal;
}): Promise<'uploaded' | 'retry'> {
  const cleanDeviceId = cleanIdentityString(args.distinctId);
  if (!cleanDeviceId) return 'retry';
  const cleanSessionId = cleanIdentityString(args.sessionId);
  const cleanVersion = args.appVersion.trim()
    ? truncateCodePoints(args.appVersion.trim(), MAX_APP_VERSION_LENGTH)
    : undefined;
  const envelopes = args.events.map(({ id, event, timestamp, properties }) => {
    const parsedTime = new Date(timestamp);
    const occurredAt = Number.isFinite(parsedTime.getTime())
      ? parsedTime.toISOString()
      : new Date().toISOString();
    return {
      schema_version: 1,
      type: 'capture',
      id: normalizeTracertUuid(id) ?? crypto.randomUUID(),
      event,
      event_version: 1,
      occurred_at: occurredAt,
      identity: {
        anonymous_id: cleanDeviceId,
        device_id: cleanDeviceId,
        user_id: cleanIdentityString(properties.user_id),
        session_id: cleanSessionId,
      },
      context: {
        environment: args.cfg.environment,
        sdk: {
          name: 'open-design-daemon-stock',
          version: '1',
          behavior_version: '1',
        },
        ...(cleanVersion ? { app_version: cleanVersion } : {}),
      },
      properties: sanitizeTracertProperties(properties),
    };
  });

  // Chunk into Collector-compliant payloads (<= 48 KiB and <= 100 items).
  // Drop any individual event that exceeds the 16 KiB single-event limit so
  // one malformed item cannot block the journal forever.
  const chunks: Array<typeof envelopes> = [];
  let current: typeof envelopes = [];
  const envelopeWrapperBytes = Buffer.byteLength(
    JSON.stringify({ schema_version: 1, spmA: args.cfg.spmA, batch: [] }),
  );
  let currentBytes = envelopeWrapperBytes;

  for (const item of envelopes) {
    const itemBytes = Buffer.byteLength(JSON.stringify(item));
    if (itemBytes > MAX_COLLECTOR_EVENT_BYTES || envelopeWrapperBytes + itemBytes > MAX_COLLECTOR_BATCH_BYTES) {
      continue;
    }
    const separatorBytes = current.length > 0 ? 1 : 0;
    if (
      current.length >= MAX_COLLECTOR_BATCH_EVENTS ||
      (current.length > 0 && currentBytes + separatorBytes + itemBytes > MAX_COLLECTOR_BATCH_BYTES)
    ) {
      chunks.push(current);
      current = [];
      currentBytes = envelopeWrapperBytes;
    }
    current.push(item);
    currentBytes += (current.length > 1 ? 1 : 0) + itemBytes;
  }
  if (current.length > 0) chunks.push(current);
  if (chunks.length === 0) return 'uploaded';

  try {
    for (const chunk of chunks) {
      const body = JSON.stringify({
        schema_version: 1,
        spmA: args.cfg.spmA,
        batch: chunk,
      });
      const response = await (args.fetch ?? fetch)(args.cfg.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: args.signal
          ? AbortSignal.any([args.signal, AbortSignal.timeout(10_000)])
          : AbortSignal.timeout(10_000),
      });
      if (!response.ok) return 'retry';
      const receipt = (await response.json()) as {
        results?: Array<{ status?: unknown }>;
      };
      if (!Array.isArray(receipt.results) || receipt.results.length !== chunk.length) {
        return 'retry';
      }
      if (receipt.results.some((item) => item?.status === 'retry')) {
        return 'retry';
      }
    }
    return 'uploaded';
  } catch {
    return 'retry';
  }
}
