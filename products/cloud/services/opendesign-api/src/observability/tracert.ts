import type { TracertNodeLike } from '@powerformer/lens/node';
import { TracertNode, type NodeIdentity, type Properties } from '@powerformer/lens/plugins/tracert/node';
import {
  firstNonEmpty,
  isSensitiveKey,
  parseHttpUrl,
  sanitizeSensitiveText,
} from './sanitize.js';

const MAX_EVENT_NAME_CHARS = 200;
const MAX_EVENT_VERSION = 2_147_483_647;
const MAX_PROP_KEYS = 256;
const MAX_KEY_CHARS = 128;
const MAX_STRING_CHARS = 4096;
const MAX_ARRAY_LEN = 100;
const MAX_DEPTH = 6;

/**
 * `TracertNode` strictly accepts only `'prod'` or `'test'` (throwing `INVALID_ENVIRONMENT`
 * on values such as `'development'` or `'staging'`). Map any non-production label to `'test'`.
 */
export function normalizeTracertEnvironment(raw: string | undefined): 'prod' | 'test' {
  const normalized = raw?.trim().toLowerCase();
  if (!normalized || normalized === 'prod' || normalized === 'production') return 'prod';
  return 'test';
}

function truncateCodePoints(raw: string, max: number): string {
  if (raw.length <= max) return raw;
  const points = [...raw];
  return points.length <= max ? raw : points.slice(0, max).join('');
}

function nonEmptyId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return trimmed ? truncateCodePoints(trimmed, 256) : null;
}

function sanitizeEventName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return cleaned ? truncateCodePoints(cleaned, MAX_EVENT_NAME_CHARS) : '';
}

function toTracertJsonValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') return truncateCodePoints(sanitizeSensitiveText(value), MAX_STRING_CHARS);
  if (value === undefined || typeof value !== 'object') return undefined;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return '[redacted binary]';
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : undefined;
  if (value instanceof URL) return truncateCodePoints(sanitizeSensitiveText(value.href), MAX_STRING_CHARS);
  if (value instanceof Error) {
    return truncateCodePoints(sanitizeSensitiveText(value.message || value.name || 'Error'), MAX_STRING_CHARS);
  }
  if (depth >= MAX_DEPTH || seen.has(value)) return undefined;
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value
        .slice(0, MAX_ARRAY_LEN)
        .map(item => {
          const clean = toTracertJsonValue(item, depth + 1, seen);
          return clean === undefined ? null : clean;
        });
    }
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (!key || [...key].length > MAX_KEY_CHARS) continue;
      if (count >= MAX_PROP_KEYS) break;
      if (isSensitiveKey(key)) {
        out[key] = '[redacted]';
        count++;
        continue;
      }
      const clean = toTracertJsonValue(item, depth + 1, seen);
      if (clean !== undefined) {
        out[key] = clean;
        count++;
      }
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

function toSafeProperties(raw: unknown): Properties | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const clean = toTracertJsonValue(raw, 0, new WeakSet()) as Properties | undefined;
  return clean && Object.keys(clean).length > 0 ? clean : undefined;
}

/**
 * Bridges `@powerformer/lens/node`'s `TracertNodeLike` contract (`track`/`identify`/`flush`/`shutdown`)
 * onto `@powerformer/lens/plugins/tracert/node`'s `TracertNode` (`capture`/`identify`/`flush`/`shutdown`).
 */
export function createTracertLensAdapter(
  client: TracertNode,
  onDrop?: (reason: string) => void,
): TracertNodeLike {
  return {
    track(payload) {
      const event = sanitizeEventName(payload.event);
      if (!event) return;

      const userId = nonEmptyId(payload.userId);
      const anonymousId = nonEmptyId(payload.anonymousId);
      const sessionId = nonEmptyId(payload.sessionId);
      const fallbackDistinctId = nonEmptyId(payload.distinctId) ?? 'server';

      // Tracert requires at least one non-empty identity field (`userId`, `anonymousId`, or `deviceId`).
      const identity: NodeIdentity = {
        userId,
        anonymousId: anonymousId ?? (userId ? null : fallbackDistinctId),
        sessionId,
      };
      const properties = toSafeProperties(payload.properties);
      const eventVersion =
        typeof payload.eventVersion === 'number' &&
        Number.isInteger(payload.eventVersion) &&
        payload.eventVersion >= 1 &&
        payload.eventVersion <= MAX_EVENT_VERSION
          ? payload.eventVersion
          : undefined;

      const result = client.capture({
        event,
        identity,
        ...(properties && { properties }),
        ...(eventVersion !== undefined && { eventVersion }),
      });
      if (result.status === 'dropped' && result.reason) {
        onDrop?.(result.reason);
      }
    },

    identify(payload) {
      const userId = nonEmptyId(payload.userId) ?? nonEmptyId(payload.distinctId);
      if (!userId) return;

      const anonymousId = nonEmptyId(payload.anonymousId);
      const sessionId = nonEmptyId(payload.sessionId);
      const previousIdentity: NodeIdentity = anonymousId
        ? { anonymousId, userId: null, sessionId }
        : { anonymousId: null, userId, sessionId };
      const identity: NodeIdentity = { anonymousId, userId, sessionId };
      const properties = toSafeProperties(payload.properties);

      const result = client.identify({
        previousIdentity,
        identity,
        ...(properties && { properties }),
      });
      if (result.status === 'dropped' && result.reason) {
        onDrop?.(result.reason);
      }
    },

    async flush(timeoutMs) {
      const result = await client.flush(timeoutMs !== undefined ? { timeoutMs } : undefined);
      if (result.status !== 'confirmed') {
        throw new Error(`tracert_flush_${result.status}`);
      }
    },

    async shutdown(timeoutMs) {
      const result = await client.shutdown(timeoutMs !== undefined ? { timeoutMs } : undefined);
      if (result.status !== 'confirmed') {
        throw new Error(`tracert_shutdown_${result.status}`);
      }
    },
  };
}

export interface CloudTracertOptions {
  readonly environment: string;
  readonly release?: string;
  /** Single resolved scope_id shared with Lens / OTLP / Sentry. */
  readonly scopeId?: string;
  /** Fail closed (disable Tracert) when an explicit scope_id env var was invalid. */
  readonly scopeIdInvalid?: boolean;
  readonly fetchImpl?: typeof fetch;
  readonly flushIntervalMs?: number;
  readonly onConfigWarning?: (reason: string) => void;
  readonly onEventDropped?: (reason: string) => void;
}

export interface CloudTracertHandle {
  readonly client: TracertNode;
  readonly tracker: TracertNodeLike;
}

export function createCloudTracertTracker(
  env: NodeJS.ProcessEnv,
  options: CloudTracertOptions,
): CloudTracertHandle | undefined {
  if (env.TRACERT_ENABLED?.trim().toLowerCase() === 'false') return undefined;
  const spmA = firstNonEmpty(env.TRACERT_SPMA, env.LENS_TRACERT_SPMA);
  if (!spmA) return undefined;

  // Fail closed when an explicit scope_id was configured but invalid, rather than
  // silently ingesting isolated-scope events into the unscoped collector domain.
  if (options.scopeIdInvalid) return undefined;

  const rawEndpoint = firstNonEmpty(env.TRACERT_ENDPOINT, env.LENS_TRACERT_ENDPOINT);
  const rawApiHost = firstNonEmpty(env.TRACERT_API_HOST, env.LENS_TRACERT_API_HOST);
  let endpoint: string | undefined;
  let apiHost: string | undefined;
  if (rawEndpoint) {
    const parsed = parseHttpUrl(rawEndpoint, { forbidQueryOrHash: true });
    if (!parsed) {
      options.onConfigWarning?.('invalid_tracert_endpoint');
      return undefined;
    }
    endpoint = parsed.href;
  } else if (rawApiHost) {
    const parsed = parseHttpUrl(rawApiHost, { forbidQueryOrHash: true });
    if (!parsed) {
      options.onConfigWarning?.('invalid_tracert_api_host');
      return undefined;
    }
    apiHost = parsed.origin;
  }

  const rawWriteKey = firstNonEmpty(env.TRACERT_WRITE_KEY, env.LENS_TRACERT_WRITE_KEY);
  let writeKey: string | undefined;
  if (rawWriteKey) {
    if (rawWriteKey.length > 512 || /[\r\n]/.test(rawWriteKey)) {
      options.onConfigWarning?.('invalid_tracert_write_key');
      return undefined;
    }
    writeKey = rawWriteKey;
  }

  try {
    const client = new TracertNode({
      spmA,
      ...(endpoint ? { endpoint } : apiHost ? { apiHost } : {}),
      ...(options.scopeId && { scopeId: options.scopeId }),
      ...(writeKey && { writeKey }),
      environment: normalizeTracertEnvironment(firstNonEmpty(env.TRACERT_ENVIRONMENT) ?? options.environment),
      ...(options.release && { appVersion: truncateCodePoints(options.release, 128) }),
      sdkName: 'open-design-cloud-api',
      ...(options.fetchImpl && { fetch: options.fetchImpl }),
      ...(options.flushIntervalMs !== undefined && {
        transport: { flushIntervalMs: options.flushIntervalMs },
      }),
    });
    return {
      client,
      tracker: createTracertLensAdapter(client, options.onEventDropped),
    };
  } catch {
    options.onConfigWarning?.('tracert_init_failed');
    return undefined;
  }
}
