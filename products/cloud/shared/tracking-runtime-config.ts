import { RuntimeEnv } from './runtime-env.ts';
import { V2_CLIENT_EVENT_NAMES } from '../tracking/v2/enums.ts';
import type { V2Env, V2Surface } from '../tracking/v2/enums.ts';

export const TRACKING_RUNTIME_CONFIG_ELEMENT_ID = 'openmotion-tracking-config' as const;
export const TRACKING_RUNTIME_CONFIG_PLACEHOLDER = '<!-- openmotion:tracking-config -->' as const;

/**
 * Tracert site (`spm_a`) shared by the OpenMotion and OpenGame creator surfaces: Studio
 * (`tracert-browser`), the Node runtime and MCP (`tracert-node`). Events on this site carry
 * their product attribution in `product` (legacy) or `work_type` (v2).
 */
export const CREATOR_TRACERT_SPM_A = 3 as const;

/**
 * Tracert site (`spm_a`) reserved for the OpenGame player runtime (`opengame-sdk` inside
 * published games). Player events must never share the creator site, otherwise player and
 * creator activity cannot be separated by site.
 */
export const GAME_RUNTIME_TRACERT_SPM_A = 5 as const;

/**
 * OpenDesign Cloud v2 browser client event allowlist (direct replacement, no legacy dual-run).
 */
export const CLOUD_V2_CLIENT_EVENTS: ReadonlySet<string> = new Set(V2_CLIENT_EVENT_NAMES);

/**
 * Kept as alias to the v2 client allowlist so no legacy browser events can leak into cloud.
 */
export const CLOUD_ALLOWED_STUDIO_EVENTS: ReadonlySet<string> = CLOUD_V2_CLIENT_EVENTS;

export function isCloudFullTrackingEnabled(env?: Readonly<Record<string, string | undefined>>): boolean {
  const fullFlag = (new RuntimeEnv({ ...env }).get('cloudTrackingFull') ?? '').toLowerCase();
  return fullFlag === '1' || fullFlag === 'true';
}

export function isCloudBrowserEventAllowed(
  raw: unknown,
  _env?: Readonly<Record<string, string | undefined>>,
): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const record = raw as { event_name?: unknown; event?: unknown };
  const name = typeof record.event_name === 'string' ? record.event_name : record.event;
  return typeof name === 'string' && CLOUD_V2_CLIENT_EVENTS.has(name);
}

export type TracertEnvironment = 'prod' | 'test';
export type TrackingLockReason = 'environment' | 'cloud' | null;
export type TrackingProtocol = 'v2' | 'legacy';

export interface BrowserTracertConfig {
  readonly spmA: string | number;
  readonly endpoint?: string;
  readonly environment: TracertEnvironment;
  readonly appVersion?: string;
  readonly scopeId?: string;
}

export interface BrowserTrackingRuntimeConfig {
  readonly enabled: boolean;
  readonly posthogEnabled: boolean;
  readonly allowlistEnabled: boolean;
  readonly locked: boolean;
  readonly reason: TrackingLockReason;
  readonly tracert: BrowserTracertConfig | null;
  readonly clarityProjectId?: string;
  readonly protocol?: TrackingProtocol;
  readonly env?: V2Env;
  readonly surface?: V2Surface;
  readonly appVersion?: string;
  readonly appCommit?: string;
  readonly testRunId?: string;
}

export interface BrowserTracertInput {
  readonly spmA?: string | number | null;
  readonly endpoint?: string | null;
  readonly environment?: string | null;
  readonly appVersion?: string | null;
  readonly scopeId?: string | null;
}

export interface BrowserTrackingRuntimeInput {
  readonly posthogEnabled: boolean;
  readonly allowlistEnabled?: boolean;
  readonly locked?: boolean;
  readonly reason?: TrackingLockReason;
  readonly tracert?: BrowserTracertInput | BrowserTracertConfig | null;
  readonly clarityProjectId?: string | null;
  readonly protocol?: TrackingProtocol;
  readonly env?: V2Env;
  readonly surface?: V2Surface;
  readonly appVersion?: string;
  readonly appCommit?: string;
  readonly testRunId?: string;
}

interface DocumentLike {
  getElementById(id: string): { textContent: string | null } | null;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const POSITIVE_INT_PATTERN = /^[1-9]\d*$/;
const CLARITY_PROJECT_ID_PATTERN = /^[a-z0-9]{6,32}$/i;
const CLARITY_DISABLED_VALUES = new Set(['off', 'false', '0', 'disabled', 'none']);
const MAX_SPM_A_LENGTH = 256;
const MAX_APP_VERSION_LENGTH = 128;
const APP_COMMIT_PATTERN = /^[0-9a-f]{7}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function trimOptional(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function isClarityDisabledValue(raw: unknown): boolean {
  const value = trimOptional(raw)?.toLowerCase();
  return Boolean(value && CLARITY_DISABLED_VALUES.has(value));
}

export function parseClarityProjectId(raw: unknown): string | null {
  const value = trimOptional(raw);
  if (!value || CLARITY_DISABLED_VALUES.has(value.toLowerCase()) || !CLARITY_PROJECT_ID_PATTERN.test(value)) {
    return null;
  }
  return value;
}

export function parseTracertSpmA(raw: unknown): string | number | null {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  }
  const value = trimOptional(raw);
  if (!value || value.length > MAX_SPM_A_LENGTH) return null;
  if (POSITIVE_INT_PATTERN.test(value)) {
    const numeric = Number(value);
    if (Number.isSafeInteger(numeric) && numeric > 0) return numeric;
  }
  return value;
}

export function parseTracertEndpoint(raw: unknown): string | null | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value) return undefined;
  if (/\s/.test(value)) return null;

  if (value.startsWith('/')) {
    if (value.startsWith('//') || value.includes('?') || value.includes('#')) return null;
    return value;
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  const isHttps = parsed.protocol === 'https:';
  const isLoopbackHttp = parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  if (!isHttps && !isLoopbackHttp) return null;
  return parsed.toString();
}

export function normalizeTracertEnvironment(
  raw: unknown,
  fallback: TracertEnvironment = 'test',
): TracertEnvironment {
  const value = trimOptional(raw)?.toLowerCase();
  if (!value) return fallback;
  if (value === 'prod' || value === 'production') return 'prod';
  if (value === 'test' || value === 'development' || value === 'dev') return 'test';
  return fallback;
}

export function buildBrowserTracertConfig(
  input: BrowserTracertInput | BrowserTracertConfig | null | undefined,
): BrowserTracertConfig | null {
  if (!input) return null;
  const spmA = parseTracertSpmA(input.spmA);
  if (spmA === null) return null;

  const endpoint = parseTracertEndpoint(input.endpoint);
  if (endpoint === null) return null;

  const environment = normalizeTracertEnvironment(input.environment, 'test');
  const rawVersion = trimOptional(input.appVersion);
  const appVersion = rawVersion && rawVersion.length <= MAX_APP_VERSION_LENGTH ? rawVersion : undefined;
  const rawScopeId = trimOptional(input.scopeId);
  const scopeId = rawScopeId && rawScopeId.length <= MAX_APP_VERSION_LENGTH ? rawScopeId : undefined;

  return Object.freeze({
    spmA,
    ...(endpoint ? { endpoint } : {}),
    environment,
    ...(appVersion ? { appVersion } : {}),
    ...(scopeId ? { scopeId } : {}),
  });
}

export function buildBrowserTrackingRuntimeConfig(
  input: BrowserTrackingRuntimeInput,
): BrowserTrackingRuntimeConfig {
  const posthogEnabled = Boolean(input.posthogEnabled);
  const tracert = buildBrowserTracertConfig(input.tracert);
  const clarityProjectId = parseClarityProjectId(input.clarityProjectId) ?? undefined;
  const enabled = posthogEnabled || tracert !== null;
  const allowlistEnabled = enabled && Boolean(input.allowlistEnabled);
  const locked = input.locked ?? true;
  const reason: TrackingLockReason =
    input.reason === 'environment' || input.reason === 'cloud' ? input.reason : null;
  const env: V2Env | undefined =
    input.env === 'production' || input.env === 'test' || input.env === 'development'
      ? input.env
      : undefined;
  const testRunId =
    env === 'test' && input.testRunId && UUID_PATTERN.test(input.testRunId.trim())
      ? input.testRunId.trim().toLowerCase()
      : undefined;
  const appCommit =
    input.appCommit && APP_COMMIT_PATTERN.test(input.appCommit.trim().toLowerCase())
      ? input.appCommit.trim().toLowerCase()
      : undefined;

  return Object.freeze({
    enabled,
    posthogEnabled,
    allowlistEnabled,
    locked,
    reason,
    tracert,
    ...(clarityProjectId ? { clarityProjectId } : {}),
    ...(input.protocol ? { protocol: input.protocol } : {}),
    ...(env ? { env } : {}),
    ...(input.surface ? { surface: input.surface } : {}),
    ...(input.appVersion ? { appVersion: input.appVersion } : {}),
    ...(appCommit ? { appCommit } : {}),
    ...(testRunId ? { testRunId } : {}),
  });
}

function escapeJsonForHtmlScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

export function serializeTrackingRuntimeConfigTag(
  config: BrowserTrackingRuntimeConfig | null,
): string {
  if (!config) return '';
  // Always inject when protocol === 'v2' or Clarity is configured so Studio sees runtime flags even when other sinks are off.
  if (!config.enabled && !config.clarityProjectId && config.protocol !== 'v2') return '';
  const payload = escapeJsonForHtmlScript(config);
  return `<script type="application/json" id="${TRACKING_RUNTIME_CONFIG_ELEMENT_ID}">${payload}</script>`;
}

export function injectTrackingRuntimeConfigIntoHtml(
  html: string,
  config: BrowserTrackingRuntimeConfig | null,
): string {
  const tag = serializeTrackingRuntimeConfigTag(config);
  if (html.includes(TRACKING_RUNTIME_CONFIG_PLACEHOLDER)) {
    return html.replace(TRACKING_RUNTIME_CONFIG_PLACEHOLDER, () => tag);
  }
  if (!tag) return html;
  const headCloseIndex = html.search(/<\/head>/i);
  if (headCloseIndex === -1) return `${tag}${html}`;
  return `${html.slice(0, headCloseIndex)}${tag}\n${html.slice(headCloseIndex)}`;
}

export function parseTrackingRuntimeConfigResponse(
  raw: unknown,
): BrowserTrackingRuntimeConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.enabled !== 'boolean') return null;

  const locked = typeof record.locked === 'boolean' ? record.locked : true;
  const reason: TrackingLockReason =
    record.reason === 'environment' || record.reason === 'cloud' ? record.reason : null;
  const protocol: TrackingProtocol | undefined =
    record.protocol === 'v2' || record.protocol === 'legacy' ? record.protocol : undefined;
  const env: V2Env | undefined =
    record.env === 'production' || record.env === 'test' || record.env === 'development'
      ? record.env
      : undefined;
  const surface: V2Surface | undefined =
    record.surface === 'cloud_web' ||
    record.surface === 'desktop' ||
    record.surface === 'external_mcp' ||
    record.surface === 'cli' ||
    record.surface === 'other'
      ? record.surface
      : undefined;
  const appVersion = trimOptional(record.appVersion);
  const rawCommit = trimOptional(record.appCommit)?.toLowerCase();
  const appCommit = rawCommit && APP_COMMIT_PATTERN.test(rawCommit) ? rawCommit : undefined;
  const rawTestRunId = trimOptional(record.testRunId)?.toLowerCase();
  const testRunId = env === 'test' && rawTestRunId && UUID_PATTERN.test(rawTestRunId) ? rawTestRunId : undefined;

  const posthogEnabled =
    typeof record.posthogEnabled === 'boolean' ? record.posthogEnabled : true;
  const allowlistEnabled =
    typeof record.allowlistEnabled === 'boolean' ? record.allowlistEnabled : false;
  const clarityProjectId = parseClarityProjectId(record.clarityProjectId) ?? undefined;

  if (!record.enabled) {
    return Object.freeze({
      enabled: false,
      posthogEnabled,
      allowlistEnabled: false,
      locked,
      reason,
      tracert: null,
      ...(clarityProjectId ? { clarityProjectId } : {}),
      ...(protocol ? { protocol } : {}),
      ...(env ? { env } : {}),
      ...(surface ? { surface } : {}),
      ...(appVersion ? { appVersion } : {}),
      ...(appCommit ? { appCommit } : {}),
      ...(testRunId ? { testRunId } : {}),
    });
  }

  const tracertRaw =
    record.tracert && typeof record.tracert === 'object' && !Array.isArray(record.tracert)
      ? (record.tracert as BrowserTracertInput)
      : null;
  const tracert = buildBrowserTracertConfig(tracertRaw);
  const enabled = posthogEnabled || tracert !== null;

  return Object.freeze({
    enabled,
    posthogEnabled,
    allowlistEnabled: enabled && allowlistEnabled,
    locked,
    reason,
    tracert,
    ...(clarityProjectId ? { clarityProjectId } : {}),
    ...(protocol ? { protocol } : {}),
    ...(env ? { env } : {}),
    ...(surface ? { surface } : {}),
    ...(appVersion ? { appVersion } : {}),
    ...(appCommit ? { appCommit } : {}),
    ...(testRunId ? { testRunId } : {}),
  });
}

export function readTrackingRuntimeConfigFromDocument(
  doc?: DocumentLike | null,
): BrowserTrackingRuntimeConfig | null {
  const target =
    doc !== undefined
      ? doc
      : typeof globalThis !== 'undefined' && 'document' in globalThis
        ? ((globalThis as { document?: DocumentLike }).document ?? null)
        : null;
  if (!target || typeof target.getElementById !== 'function') return null;
  try {
    const el = target.getElementById(TRACKING_RUNTIME_CONFIG_ELEMENT_ID);
    const text = el?.textContent?.trim();
    if (!text) return null;
    return parseTrackingRuntimeConfigResponse(JSON.parse(text));
  } catch {
    return null;
  }
}
