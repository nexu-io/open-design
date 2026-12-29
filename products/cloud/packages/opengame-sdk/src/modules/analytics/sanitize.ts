/**
 * Validation, privacy redaction, UTF-8 byte sizing, UUIDv4 generation, and identity helpers
 * for `@opendesignai/game-sdk` `analytics`. Zero Node or DOM build dependencies.
 */
import type { AnalyticsProperties } from './types.ts';

export const ANALYTICS_MAX_EVENT_NAME_LEN = 48;
export const ANALYTICS_MAX_PROP_KEYS = 16;
export const ANALYTICS_MAX_KEY_LEN = 64;
export const ANALYTICS_MAX_STRING_LEN = 128;
export const TRACERT_MAX_BATCH_EVENTS = 100;
export const TRACERT_MAX_BATCH_BYTES = 48 * 1024; // 49,152 bytes
export const TRACERT_MAX_ENVELOPE_BYTES = 16 * 1024; // 16,384 bytes

const EVENT_NAME_RE = /^[a-z][a-z0-9_]{0,47}$/;
const RESERVED_CUSTOM_PREFIXES = ['sdk_', '__'];

/**
 * Property keys that must never leave the device in analytics payloads (save contents,
 * modal/toast copy, share copy, channel credentials, raw stacks, PII).
 */
const FORBIDDEN_PROP_KEYS = new Set([
  'value',
  'savevalue',
  'save_value',
  'savedata',
  'save_data',
  'title',
  'text',
  'content',
  'message',
  'url',
  'query',
  'adunitid',
  'ad_unit_id',
  'blockid',
  'block_id',
  'zoneid',
  'zone_id',
  'appid',
  'app_id',
  'stack',
  'email',
  'phone',
  'token',
  'cookie',
  'password',
  'secret',
  'ownermemberid',
  'owner_member_id',
  'workspaceid',
  'workspace_id',
  'filepath',
  'file_path',
  // Authoritative SDK attribution keys (must not be spoofed by game `track()` calls)
  'product',
  'game_id',
  'publication_id',
  'publish_version',
  'channel',
  'sdk_version',
  'viewport_bucket',
  'locale',
  'scope_id',
  'scopeid',
  // Authoritative funnel_step schema keys (populated exclusively by `analytics.trackFunnel()`)
  'funnel_name',
  'step_index',
  'step_name',
]);

export function validateEventName(rawName: unknown, allowReserved = false): string | null {
  if (typeof rawName !== 'string') return null;
  const trimmed = rawName.trim();
  if (!trimmed || trimmed.length > ANALYTICS_MAX_EVENT_NAME_LEN) return null;
  if (!EVENT_NAME_RE.test(trimmed)) return null;
  if (!allowReserved) {
    for (const prefix of RESERVED_CUSTOM_PREFIXES) {
      if (trimmed.startsWith(prefix)) return null;
    }
  }
  return trimmed;
}

export function isForbiddenPropertyKey(key: string): boolean {
  return FORBIDDEN_PROP_KEYS.has(key.toLowerCase());
}

export function sanitizeProperties(
  raw: Record<string, unknown> | undefined | null,
  options: { maxKeys?: number; maxStringLen?: number; allowReservedKeys?: boolean } = {},
): AnalyticsProperties {
  const out: AnalyticsProperties = {};
  if (!raw || typeof raw !== 'object') return out;
  const maxKeys = options.maxKeys ?? ANALYTICS_MAX_PROP_KEYS;
  const maxStringLen = options.maxStringLen ?? ANALYTICS_MAX_STRING_LEN;
  let count = 0;

  for (const rawKey of Object.keys(raw)) {
    if (count >= maxKeys) break;
    const key = rawKey.trim();
    if (!key || key.length > ANALYTICS_MAX_KEY_LEN) continue;
    if (!options.allowReservedKeys && isForbiddenPropertyKey(key)) continue;

    const val = raw[rawKey];
    if (typeof val === 'string') {
      out[key] = val.length > maxStringLen ? val.slice(0, maxStringLen) : val;
      count += 1;
    } else if (typeof val === 'number') {
      if (Number.isFinite(val)) {
        out[key] = val;
        count += 1;
      }
    } else if (typeof val === 'boolean') {
      out[key] = val;
      count += 1;
    }
  }
  return out;
}

export function sanitizeShortCode(raw: unknown, maxLen = 48): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9._:/-]+/g, '_').slice(0, maxLen);
  return cleaned || undefined;
}

export function sanitizeScopeId(raw: unknown, maxLen = 128): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]+/g, '').trim().slice(0, maxLen);
  return cleaned || undefined;
}

export function sanitizeFunnelStepName(raw: unknown, maxLen = 48): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]+/g, '').trim().slice(0, maxLen);
  return cleaned || undefined;
}

/** Pure-JS UTF-8 byte length calculation (no `Buffer` / `TextEncoder` dependency required). */
export function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export function generateUuidV4(scope?: Record<string, unknown>): string {
  try {
    const cryptoObj = (scope?.crypto ?? (typeof crypto !== 'undefined' ? crypto : undefined)) as
      | { randomUUID?: () => string; getRandomValues?: (arr: Uint8Array) => Uint8Array }
      | undefined;
    if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
      return cryptoObj.randomUUID();
    }
    if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      cryptoObj.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex: string[] = [];
      for (let i = 0; i < 16; i += 1) {
        hex.push((bytes[i] + 0x100).toString(16).slice(1));
      }
      return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
    }
  } catch {
    // Fall back to Math.random UUIDv4.
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function resolveAnonymousId(scope: Record<string, unknown>, gameId?: string): string {
  const safeGame = (gameId ?? 'default').trim().replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 64) || 'default';
  const storageKey = `og:aid:${safeGame}`;
  try {
    const ls = scope.localStorage as Storage | undefined;
    if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') {
      const existing = ls.getItem(storageKey);
      if (typeof existing === 'string' && existing.length >= 16 && existing.length <= 64) {
        return existing;
      }
      const created = generateUuidV4(scope);
      ls.setItem(storageKey, created);
      return created;
    }
  } catch {
    // Opaque-origin sandbox or disabled storage: fall back to session-scoped in-memory UUID.
  }
  return generateUuidV4(scope);
}

export function detectViewportBucket(scope: Record<string, unknown>): 'mobile_portrait' | 'mobile_landscape' | 'desktop' {
  const w = typeof scope.innerWidth === 'number' && scope.innerWidth > 0 ? scope.innerWidth : 0;
  const h = typeof scope.innerHeight === 'number' && scope.innerHeight > 0 ? scope.innerHeight : 0;
  if (w > 0 && h > 0) {
    const shortEdge = Math.min(w, h);
    if (shortEdge <= 820) {
      return h >= w ? 'mobile_portrait' : 'mobile_landscape';
    }
    return 'desktop';
  }
  return 'desktop';
}

export function detectLocale(scope: Record<string, unknown>): string {
  try {
    const nav = scope.navigator as { language?: unknown } | undefined;
    if (nav && typeof nav.language === 'string' && nav.language.trim()) {
      const code = nav.language.trim().slice(0, 2).toLowerCase();
      if (/^[a-z]{2}$/.test(code)) return code;
    }
  } catch {
    // Ignore restricted navigator reads.
  }
  return 'en';
}

export function isDoNotTrackEnabled(scope: Record<string, unknown>): boolean {
  try {
    const nav = scope.navigator as { doNotTrack?: unknown; msDoNotTrack?: unknown } | undefined;
    const dnt = nav?.doNotTrack ?? (scope as { doNotTrack?: unknown }).doNotTrack ?? nav?.msDoNotTrack;
    return dnt === '1' || dnt === 'yes' || dnt === 1;
  } catch {
    return false;
  }
}
