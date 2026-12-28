import { trackingPolicy } from './content-policy.ts';
import { structuredTrackingError } from './tracking-error.ts';
/**
 * Shared Tracert tracking configuration, validation, and sanitization helpers.
 * Strictly erasable TypeScript with zero Node-only imports so both server and web can share it.
 */

import { API_ENDPOINTS, endpoints } from './api-environment.ts';
import { safeRechargeUrl } from './link-billing.ts';
export {
  isAutomatedTestRuntime,
  isAutomatedUserAgent,
  isDevModeTelemetryDisabled,
  isLocalDevPortHost,
  isTelemetryForceDisabled,
} from './tracking-guards.ts';

export const OPENTV_PRODUCT = 'opentv' as const;
export const DEFAULT_TRACERT_ENDPOINT = API_ENDPOINTS.prod.tracert;
export const TRACKING_RUNTIME_CONFIG_ELEMENT_ID = 'opentv-tracking-config' as const;
export const TRACERT_SESSION_HEADER = 'x-tracert-session-id' as const;
export const TRACERT_ANON_HEADER = 'x-tracert-anonymous-id' as const;

export const UTM_PARAM_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'ref',
] as const;
export type UtmParamKey = (typeof UTM_PARAM_KEYS)[number];

export const OPENTV_UTM_HEADERS = {
  utm_source: 'x-opentv-utm-source',
  utm_medium: 'x-opentv-utm-medium',
  utm_campaign: 'x-opentv-utm-campaign',
  utm_content: 'x-opentv-utm-content',
  utm_term: 'x-opentv-utm-term',
  ref: 'x-opentv-ref',
} as const satisfies Record<UtmParamKey, string>;
export const OPENTV_REFERRING_DOMAIN_HEADER = 'x-opentv-referring-domain' as const;
export const OPENTV_FIRST_UTM_HEADERS = {
  utm_source: 'x-opentv-first-utm-source',
  utm_medium: 'x-opentv-first-utm-medium',
  utm_campaign: 'x-opentv-first-utm-campaign',
  utm_content: 'x-opentv-first-utm-content',
  utm_term: 'x-opentv-first-utm-term',
  ref: 'x-opentv-first-ref',
} as const satisfies Record<UtmParamKey, string>;
export const OPENTV_FIRST_REFERRING_DOMAIN_HEADER = 'x-opentv-first-referring-domain' as const;
export const OPENTV_UTM_SCOPE_HEADER = 'x-opentv-utm-scope' as const;
export type UtmHeaderScope = 'session' | 'first_touch';

export const OPENTV_TRACKING_PAGES = [
  'home',
  'projects',
  'canvas',
  'storyboard',
  'interactive',
  'featured',
  'remake',
  'academy',
  'challenge',
  'skills',
  'assets',
  'mcp',
  'plugins',
  'pricing',
  'usage',
  'settings',
  'other',
] as const;
export type OpenTvTrackingPage = (typeof OPENTV_TRACKING_PAGES)[number];

export type TrackingBillingRoute = 'platform' | 'local' | 'byok';
export type TrackingCaller = 'ui' | 'agent' | 'external_mcp';
export type TrackingRunScope = 'single_node' | 'workflow';

export const OPENTV_FEEDBACK_REASONS = [
  'accurate',
  'good_workflow',
  'off_target',
  'too_slow',
  'wrong_workflow',
  'other',
] as const;
export type OpenTvFeedbackReason = (typeof OPENTV_FEEDBACK_REASONS)[number];

export const OPENTV_HOOK_IDS = [
  'home_banner_pricing', 'home_campaign_pricing',
  'sidebar_pricing',
  'canvas_header_pricing',
  'settings_usage_pricing',
  'pricing_modal_plans',
  'pricing_modal_upgrade',
  'pricing_modal_recharge',
  'pricing_modal_signin',
  'settings_account_signin',
  'mcp_account_signin',
  'settings_account_console',
  'settings_subscription_manage',
  'settings_subscription_recharge',
  'sidebar_signin',
  'canvas_avatar_signin',
  'model_manager_signin',
  'provider_setup_gate',
  'agent_auth_signin',
  'agent_topup',
  'agent_upgrade',
  'node_402_topup',
  'node_403_upgrade',
  'model_picker_upgrade',
  'export_first_upgrade',
  'session_expired_401',
  'toast_billing_topup',
  'toast_billing_upgrade',
] as const;
export type OpenTvHookId = (typeof OPENTV_HOOK_IDS)[number];

export type OutboundConversionTarget =
  | 'pricing'
  | 'go'
  | 'billing_plan'
  | 'billing_recharge';

export interface UtmTouch {
  readonly utm_source?: string;
  readonly utm_medium?: string;
  readonly utm_campaign?: string;
  readonly utm_content?: string;
  readonly utm_term?: string;
  readonly ref?: string;
  readonly referring_domain?: string;
  readonly captured_at?: string;
}

export interface UtmAttributionSnapshot {
  readonly firstTouch: UtmTouch | null;
  readonly sessionUtm: UtmTouch | null;
}

export interface OutboundAttributionInput {
  readonly billingUrl?: string;
  readonly billingWorkspaceId?: string;
  readonly target: OutboundConversionTarget;
  readonly hookId: OpenTvHookId;
  readonly entryId?: string;
  readonly locale?: string;
  readonly medium?: string;
  readonly campaign?: string;
  readonly placementId?: string;
  readonly recommendedPlan?: string;
  readonly occurredAt?: Date | string;
  readonly telemetryEnabled?: boolean;
}

export interface BuiltOutboundLink {
  readonly url: string;
  readonly cleanUrl: string;
  readonly attributed: boolean;
  readonly entryId: string;
  readonly entryAt: string;
  readonly hookId: OpenTvHookId;
  readonly entrySource: string;
  readonly utmSource: typeof OPENTV_PRODUCT;
  readonly utmMedium: string;
  readonly utmCampaign: string;
  readonly placementId?: string;
  readonly recommendedPlan?: string;
}

export type TracertEnvironment = 'prod' | 'test';
export type TrackingLockReason = 'environment' | 'unconfigured' | 'dev_mode' | null;
export type TrackingSurface = 'cloud' | 'web' | 'desktop' | 'external_mcp' | 'server';

export interface BrowserTracertConfig {
  readonly buildChannel?: 'source' | 'stable' | 'candidate';
  readonly spmA: string | number;
  readonly endpoint: string;
  readonly environment: TracertEnvironment;
  readonly appVersion: string;
}

export interface BrowserTrackingRuntimeConfig {
  readonly enabled: boolean;
  readonly locked: boolean;
  readonly reason: TrackingLockReason;
  readonly tracert: BrowserTracertConfig | null;
  readonly deviceId?: string | null;
  readonly installUtm?: UtmTouch | null;
}

export interface TrackingConfigFile {
  spmA?: string | number | null;
  endpoint?: string | null;
  environment?: string | null;
}

const INTEGER_STRING_RE = /^-?\d+$/;
const POSITIVE_INT_RE = /^[1-9]\d*$/;
const UTM_SOURCE_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const UTM_VALUE_RE = /^[A-Za-z0-9_.-]{1,128}$/;
const REFERRING_DOMAIN_RE = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/;
export const TRACKING_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_SEGMENT_RE = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
const OPENTV_HOOK_ID_SET = /* @__PURE__ */ new Set<string>(OPENTV_HOOK_IDS);
const OPENTV_TRACKING_PAGE_SET = /* @__PURE__ */ new Set<string>(OPENTV_TRACKING_PAGES);
const OPENTV_FEEDBACK_REASON_SET = /* @__PURE__ */ new Set<string>(OPENTV_FEEDBACK_REASONS);
const STANDARD_WORK_ID_RE = /^(?:proj|linked)-[0-9a-f]{8}$/i;
const HASHED_WORK_ID_RE = /^work_[0-9a-f]{16}$/i;
const SAFE_MODEL_ID_RE = /^[a-z0-9][a-z0-9_.:/@-]{0,95}$/i;
const SAFE_TEMPLATE_ID_RE = /^[a-z0-9][a-z0-9_.:-]{0,95}$/i;
const KNOWN_PROVIDER_IDS = /* @__PURE__ */ new Set([
  'opendesign-account',
  'opendesign',
  'atlascloud',
  'fal',
  'wavespeed',
  'openrouter',
  'new-api',
  'openai',
  'gemini',
  'deepseek',
  'comfyui',
  'local-agent',
  'local-minimax-h3',
  'sculta',
  'openai-compatible',
  'volcengine-ark',
  'ark',
]);
const KNOWN_MCP_HOST_IDS = /* @__PURE__ */ new Set([
  'claude-code',
  'claude-desktop',
  'claude',
  'codex',
  'cursor',
  'opencode',
  'antigravity',
  'workbuddy',
  'windsurf',
  'vscode',
  'trae',
  'kiro',
  'dsh',
  'hermes',
]);
const KNOWN_AGENT_IDS = /* @__PURE__ */ new Set([
  'opentv-native',
  'builtin',
  'native',
  'claude-code',
  'claude',
  'codex',
  'cursor',
  'opencode',
  'antigravity',
  'gemini',
  'gemini-cli',
  'windsurf',
  'workbuddy',
  'trae',
  'kiro',
  'aider',
]);
const SETTINGS_SCENE_MAP: Readonly<Record<string, string>> = {
  account: 'account',
  usage: 'usage',
  subscription: 'usage',
  providers: 'providers',
  models: 'providers',
  'local-h3': 'local_h3',
  h3: 'local_h3',
  defaults: 'defaults',
  'default-models': 'defaults',
  local: 'local',
  agents: 'local',
  mcp: 'mcp',
  plugins: 'mcp',
  general: 'general',
  canvas: 'general',
  notifications: 'general',
  appearance: 'appearance',
  privacy: 'privacy',
  computer: 'privacy',
  help: 'help',
  feedback: 'help',
  about: 'about',
};
const LEGACY_FEEDBACK_REASON_MAP: Readonly<Record<string, OpenTvFeedbackReason>> = {
  '结果准确': 'accurate',
  accurate: 'accurate',
  '节点搭建好': 'good_workflow',
  '工作流清晰': 'good_workflow',
  '步骤拆解好': 'good_workflow',
  'clean workflow': 'good_workflow',
  'clear steps': 'good_workflow',
  'good workflow': 'good_workflow',
  good_workflow: 'good_workflow',
  '响应迅速': 'accurate',
  fast: 'accurate',
  '偏离要求': 'off_target',
  'off-target': 'off_target',
  off_target: 'off_target',
  '耗时较长': 'too_slow',
  'too slow': 'too_slow',
  too_slow: 'too_slow',
  '节点搭建有误': 'wrong_workflow',
  '节点参数有误': 'wrong_workflow',
  'wrong workflow': 'wrong_workflow',
  'wrong parameters': 'wrong_workflow',
  wrong_workflow: 'wrong_workflow',
  '回复过长': 'other',
  '缺少中间说明': 'other',
  'too verbose': 'other',
  'missing detail': 'other',
  '其他': 'other',
  other: 'other',
};
const LOOPBACK_HOSTS = /* @__PURE__ */ new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const MAX_SPM_A_LENGTH = 256;
const MAX_APP_VERSION_LENGTH = 128;
const MAX_KEY_LENGTH = 128;
const MAX_STRING_LENGTH = 4096;
const MAX_OBJECT_KEYS = 128;
const MAX_ARRAY_ITEMS = 50;
const MAX_DEPTH = 4;

const FORBIDDEN_PROPERTY_KEYS = /* @__PURE__ */ new Set([
  'prompt',
  'prompts',
  'systemprompt',
  'system_prompt',
  'negativeprompt',
  'negative_prompt',
  'dialogue',
  'dialoguetext',
  'dialogue_text',
  'script',
  'content',
  'message',
  'apikey',
  'api_key',
  'token',
  'accesstoken',
  'access_token',
  'secret',
  'password',
  'email',
  'authorization',
  'cookie',
  'rootdir', 'root_dir',
  'sourcedir',
  'source_dir',
  'skillsdirectory',
  'skills_directory',
  'stderr',
  'stdout',
]);

function trimOptional(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function parseTracertSpmA(raw: unknown): string | number | null {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  }
  const value = trimOptional(raw);
  if (!value || value.length > MAX_SPM_A_LENGTH) return null;
  if (INTEGER_STRING_RE.test(value)) {
    if (!POSITIVE_INT_RE.test(value)) return null;
    const num = Number(value);
    return Number.isSafeInteger(num) && num > 0 ? num : null;
  }
  return value;
}

export function parseTracertEndpoint(
  raw: unknown,
  options: { allowRelative?: boolean } = {},
): string | null {
  const allowRelative = options.allowRelative ?? true;
  if (raw === undefined || raw === null) return DEFAULT_TRACERT_ENDPOINT;
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value) return DEFAULT_TRACERT_ENDPOINT;
  if (/\s/.test(value)) return null;

  if (value.startsWith('/')) {
    if (!allowRelative || value.startsWith('//') || value.includes('?') || value.includes('#')) {
      return null;
    }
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
  const isLoopbackHttp = parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname);
  if (!isHttps && !isLoopbackHttp) return null;
  return parsed.toString();
}

export function normalizeTracertEnvironment(raw: unknown): TracertEnvironment | null {
  if (raw === undefined || raw === null) return 'prod';
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toLowerCase();
  if (!value || value === 'prod' || value === 'production') return 'prod';
  if (value === 'test') return 'test';
  return null;
}

export function resolveTrackingPage(pathname?: string | null): OpenTvTrackingPage {
  if (!pathname || typeof pathname !== 'string') return 'other';
  const cleaned = pathname.split(/[?#]/, 1)[0].trim().replace(/\/+$/, '') || '/';
  if (cleaned === '/') return 'home';
  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0) return 'home';
  // Support optional mounted basename prefix (e.g. /opentv/... or /studio/opentv/...)
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i].toLowerCase();
    if (seg === 'projects') {
      const view = segments[i + 2]?.toLowerCase();
      if (view === 'canvas' || view === 'storyboard' || view === 'interactive') return view;
      return segments.length === i + 1 ? 'projects' : 'canvas';
    }
    if (seg === 'settings') return 'settings';
    if (seg === 'mcp' || seg === 'mcp-hub') return 'mcp';
    if (
      seg === 'featured' ||
      seg === 'remake' ||
      seg === 'interactive' ||
      seg === 'academy' ||
      seg === 'challenge' ||
      seg === 'skills' ||
      seg === 'assets' ||
      seg === 'plugins' ||
      seg === 'pricing' ||
      seg === 'usage'
    ) {
      return seg;
    }
  }
  return 'other';
}

export function parseTrackingPage(raw: unknown): OpenTvTrackingPage | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  return OPENTV_TRACKING_PAGE_SET.has(trimmed) ? (trimmed as OpenTvTrackingPage) : null;
}

/**
 * Resolves an optional bounded sub-scene for multi-tab routes (e.g. `/settings/models` -> `'providers'`).
 * Always returns a closed whitelist value so arbitrary URL slugs never leak into telemetry.
 */
export function resolveTrackingScene(pathname?: string | null): string | undefined {
  if (!pathname || typeof pathname !== 'string') return undefined;
  const cleaned = pathname.split(/[?#]/, 1)[0].trim().replace(/\/+$/, '');
  if (!cleaned) return undefined;
  const segments = cleaned.split('/').filter(Boolean);
  for (let i = 0; i < segments.length; i += 1) {
    if (segments[i].toLowerCase() === 'settings') {
      const sub = segments[i + 1]?.toLowerCase();
      if (!sub) return 'general';
      return SETTINGS_SCENE_MAP[sub] ?? 'other';
    }
  }
  return undefined;
}

/**
 * Extracts and privacy-normalizes `work_id` from workspace routes (`/projects/:projectId/...`).
 * Handles optional mount basenames and guarantees custom project IDs are one-way hashed.
 */
export function resolveTrackingWorkIdFromPath(pathname?: string | null): string | undefined {
  if (!pathname || typeof pathname !== 'string') return undefined;
  const cleaned = pathname.split(/[?#]/, 1)[0].trim().replace(/\/+$/, '');
  if (!cleaned) return undefined;
  const segments = cleaned.split('/').filter(Boolean);
  for (let i = 0; i < segments.length; i += 1) {
    if (segments[i].toLowerCase() === 'projects' && segments[i + 1]) {
      let decoded = segments[i + 1];
      try {
        decoded = decodeURIComponent(decoded);
      } catch {
        // Keep raw segment if percent-encoding is malformed.
      }
      return toTrackingWorkId(decoded);
    }
  }
  return undefined;
}

function fnv1a32(input: string, seed: number): number {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Deterministically normalizes a project ID into a privacy-safe work_id.
 * Standard random IDs (`proj-xxxxxxxx`, `linked-xxxxxxxx`) and already-hashed
 * `work_<16hex>` values pass through verbatim so repeated normalization across
 * route helpers, trackEvent, and beforeSend stays idempotent.
 */
export function toTrackingWorkId(projectId?: string | null): string | undefined {
  if (typeof projectId !== 'string') return undefined;
  const trimmed = projectId.trim();
  if (!trimmed) return undefined;
  if (STANDARD_WORK_ID_RE.test(trimmed) || HASHED_WORK_ID_RE.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  const h1 = fnv1a32(`opentv:work:a:${trimmed}`, 0x811c9dc5).toString(16).padStart(8, '0');
  const h2 = fnv1a32(`opentv:work:b:${trimmed}`, 0x9e3779b9).toString(16).padStart(8, '0');
  return `work_${h1}${h2}`;
}

export function resolveTrackingBillingRoute(
  providerId?: string | null,
  providerKind?: string | null,
): TrackingBillingRoute {
  const pid = (providerId ?? '').trim().toLowerCase();
  const kind = (providerKind ?? '').trim().toLowerCase();
  if (pid === 'opendesign-account' || pid === 'opendesign' || kind === 'opendesign-account') {
    return 'platform';
  }
  const local = ['local-agent', 'local-minimax-h3', 'local-h3', 'comfyui', 'sculta'];
  if (kind === 'local-video' || local.includes(pid)) return 'local';
  return 'byok';
}

export function normalizeTrackingProvider(
  providerId?: string | null,
  providerKind?: string | null,
): string | undefined {
  const pid = (providerId ?? '').trim().toLowerCase();
  const kind = (providerKind ?? '').trim().toLowerCase();
  if (!pid && !kind) return undefined;
  if (pid && KNOWN_PROVIDER_IDS.has(pid)) return pid;
  if (kind === 'opendesign-account') return 'opendesign-account';
  if (kind === 'local-video') return 'local-minimax-h3';
  if (kind === 'openai-compatible') return 'openai-compatible';
  if (kind && KNOWN_PROVIDER_IDS.has(kind)) return kind;
  return 'custom_byok';
}

// The mounted product delegates analytics to its host and never sends model IDs.
declare const __OPENTV_MOUNTED__: boolean;
export function normalizeTrackingModelId(
  modelId?: string | null,
  billingRoute?: TrackingBillingRoute,
  providerId?: string | null,
): string | undefined {
  if (typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__) return undefined;
  if (typeof modelId !== 'string') return undefined;
  const trimmed = modelId.trim();
  if (!trimmed) return undefined;
  const provider = normalizeTrackingProvider(providerId);
  if (provider === 'local-agent' || (!provider && trimmed.startsWith('local-agent/'))) return 'local-agent';
  if (provider === 'custom_byok' || provider === 'openai-compatible') {
    return 'custom_model';
  }
  const withoutPrefix = trimmed.startsWith('opendesign:') ? trimmed.slice('opendesign:'.length) : trimmed;
  if (!SAFE_MODEL_ID_RE.test(withoutPrefix) || withoutPrefix.includes('://')) {
    return billingRoute === 'byok' ? 'custom_model' : undefined;
  }
  return withoutPrefix.slice(0, 96);
}

export function normalizeTrackingTemplateId(
  templateId?: string | null,
  isOfficial = true,
): string | undefined {
  if (typeof templateId !== 'string') return undefined;
  const trimmed = templateId.trim();
  if (!trimmed) return undefined;
  if (!isOfficial) return 'custom';
  if (!SAFE_TEMPLATE_ID_RE.test(trimmed)) return 'custom';
  return trimmed.slice(0, 96);
}

export function normalizeTrackingHostId(hostId?: string | null): string {
  const normalized = (hostId ?? '').trim().toLowerCase();
  if (normalized && KNOWN_MCP_HOST_IDS.has(normalized)) return normalized;
  return 'other';
}

export function normalizeTrackingAgentId(agentId?: string | null): string {
  const lowered = (agentId ?? '').trim().toLowerCase();
  if (!lowered || lowered === 'builtin' || lowered === 'native' || lowered === 'opentv-native') {
    return 'opentv-native';
  }
  if (KNOWN_AGENT_IDS.has(lowered)) return lowered;
  return 'custom';
}

export function normalizeFeedbackReasons(
  reasons?: readonly unknown[] | null,
): OpenTvFeedbackReason[] {
  if (!Array.isArray(reasons) || reasons.length === 0) return [];
  const seen = new Set<OpenTvFeedbackReason>();
  const out: OpenTvFeedbackReason[] = [];
  for (const item of reasons) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const lowered = trimmed.toLowerCase();
    const mapped =
      (OPENTV_FEEDBACK_REASON_SET.has(lowered) ? (lowered as OpenTvFeedbackReason) : undefined) ??
      LEGACY_FEEDBACK_REASON_MAP[trimmed] ??
      LEGACY_FEEDBACK_REASON_MAP[lowered];
    if (mapped && !seen.has(mapped)) {
      seen.add(mapped);
      out.push(mapped);
    }
  }
  return out;
}

function isForbiddenKey(key: string): boolean {
  const normalized = key.trim().toLowerCase();
  if (!normalized || normalized.length > MAX_KEY_LENGTH) return true;
  return FORBIDDEN_PROPERTY_KEYS.has(normalized) ||
    /(?:path|pathname|url|uri|href|referrer|referer|title|file_?name|(?:project|canvas|page)_?(?:name|id))$/.test(normalized) ||
    /^(?:spm(?:_[bcd]|_pre)?|query|search|hash|fragment|file|name)$/.test(normalized);
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'string') {
    if (/(?:^|\s)(?:[a-z][\w+.-]*:\/\/|[a-z]:[\\/]|[~/]?\/|\\\\)|\/projects\//i.test(value)) return undefined;
    return value.length > MAX_STRING_LENGTH ? value.slice(0, MAX_STRING_LENGTH) : value;
  }
  if (depth >= MAX_DEPTH) return undefined;
  if (Array.isArray(value)) {
    const result: unknown[] = [];
    const limit = Math.min(value.length, MAX_ARRAY_ITEMS);
    for (let i = 0; i < limit; i += 1) {
      const sanitized = sanitizeValue(value[i], depth + 1);
      if (sanitized !== undefined) result.push(sanitized);
    }
    return result;
  }
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return undefined;
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (count >= MAX_OBJECT_KEYS) break;
      if (isForbiddenKey(k)) continue;
      const sanitized = k === 'work_id' && v !== 'none'
        ? toTrackingWorkId(typeof v === 'string' ? v : undefined)
        : sanitizeValue(v, depth + 1);
      if (sanitized !== undefined) {
        out[k] = sanitized;
        count += 1;
      }
    }
    return out;
  }
  return undefined;
}

export function sanitizeTrackingProperties(
  props: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!props || typeof props !== 'object' || Array.isArray(props)) return {};
  const cleaned = sanitizeValue(props, 0);
  return cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned)
    ? (cleaned as Record<string, unknown>)
    : {};
}

declare const __OPENTV_MAIN_PROCESS__: boolean;
export function classifyTrackingError(error: unknown): string {
  const structured = structuredTrackingError(error);
  if (structured) return structured;
  const message = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
  if (!message) return 'unknown';
  if (/abort|cancel/.test(message)) return 'cancelled';
  // An explicit status takes precedence over gateway wording and numbers in the response body.
  const statusMatch = /\b(?:http(?:\/\d(?:\.\d)?)?|status(?: code)?)[\s:=]+([45]\d{2})\b|\b(?:failed to (?:fetch|download) [^()]+|error) \(([45]\d{2})\)/.exec(message);
  const textStatus = statusMatch?.[1] ?? statusMatch?.[2];
  const gatewayError = /\b(?:internal server error|bad gateway|service unavailable|gateway time-?out)\b/.test(message);
  if (textStatus?.startsWith('5') || (!textStatus && gatewayError)) return 'server_error';
  const hasStatus = (code: string) => textStatus ? textStatus === code : message.includes(code);
  if (!gatewayError && /timeout|timed out/.test(message)) return 'timeout';
  if (message.includes('insufficient_balance') || message.includes('insufficient balance') || hasStatus('402')) return 'insufficient_balance';
  if (message.includes('tier_limit_exceeded') || message.includes('plan limit')) return 'tier_limit_exceeded';
  if (hasStatus('401') || /unauthorized|session expired/.test(message)) return 'auth_expired';
  const rateLimited = hasStatus('429') || /rate limit|quota|balance/.test(message);
  if (typeof __OPENTV_MAIN_PROCESS__ === 'undefined' || !__OPENTV_MAIN_PROCESS__) {
    const policy = trackingPolicy(message);
    if (policy) return rateLimited ? 'rate_limit' : policy;
  }
  if (hasStatus('403') || message.includes('api key')) return 'auth';
  if (rateLimited) return 'rate_limit';
  if (/ffmpeg|ffprobe/.test(message)) return 'media_tool';
  if (/not found|enoent/.test(message)) return 'not_found';
  if (/invalid|required|validation/.test(message)) return 'validation';
  if (/fetch|network|econn/.test(message)) return 'network';
  return 'runtime';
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
  config: BrowserTrackingRuntimeConfig,
): string {
  const payload = escapeJsonForHtmlScript(config);
  return `<script type="application/json" id="${TRACKING_RUNTIME_CONFIG_ELEMENT_ID}">${payload}</script>`;
}

export function injectTrackingRuntimeConfigIntoHtml(
  html: string,
  config: BrowserTrackingRuntimeConfig,
): string {
  const tag = serializeTrackingRuntimeConfigTag(config);
  const headCloseIdx = html.search(/<\/head>/i);
  if (headCloseIdx === -1) return `${tag}${html}`;
  return `${html.slice(0, headCloseIdx)}${tag}\n${html.slice(headCloseIdx)}`;
}

export function parseBrowserTrackingRuntimeConfig(
  raw: unknown,
): BrowserTrackingRuntimeConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.enabled !== 'boolean') return null;

  const locked = typeof record.locked === 'boolean' ? record.locked : false;
  const reason: TrackingLockReason =
    record.reason === 'environment' ||
    record.reason === 'unconfigured' ||
    record.reason === 'dev_mode'
      ? record.reason
      : null;

  if (!record.enabled || !record.tracert || typeof record.tracert !== 'object') {
    return Object.freeze({
      enabled: false,
      locked,
      reason,
      tracert: null,
    });
  }

  const rawTracert = record.tracert as Record<string, unknown>;
  const { buildChannel } = rawTracert;
  const spmA = parseTracertSpmA(rawTracert.spmA);
  const endpoint = parseTracertEndpoint(rawTracert.endpoint);
  const environment = normalizeTracertEnvironment(rawTracert.environment);
  const appVersion = (trimOptional(rawTracert.appVersion) ?? '0.1.0').slice(0, MAX_APP_VERSION_LENGTH);

  if (spmA === null || endpoint === null || environment === null) {
    return Object.freeze({
      enabled: false,
      locked,
      reason: reason ?? 'unconfigured',
      tracert: null,
    });
  }

  const deviceId = parseTrackingUuid(record.deviceId);
  const installUtm = sanitizeUtmTouch(record.installUtm);
  return Object.freeze({
    enabled: true,
    locked,
    reason: null,
    tracert: Object.freeze({
      ...(buildChannel === 'source' || buildChannel === 'stable' || buildChannel === 'candidate' ? { buildChannel } : {}),
      spmA,
      endpoint,
      environment,
      appVersion,
    }),
    ...(deviceId ? { deviceId } : {}),
    ...(installUtm ? { installUtm } : {}),
  });
}

export function generateTrackingUuid(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  // Last-resort deterministic-format fallback when Web Crypto is unavailable.
  const part = (len: number) =>
    Array.from({ length: len }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${part(8)}-${part(4)}-4${part(3)}-a${part(3)}-${part(12)}`;
}

export function parseTrackingUuid(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return TRACKING_UUID_RE.test(trimmed) ? trimmed.toLowerCase() : null;
}

export function parseOpenTvHookId(raw: unknown): OpenTvHookId | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return OPENTV_HOOK_ID_SET.has(trimmed) ? (trimmed as OpenTvHookId) : null;
}

export function parseUtmSource(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return UTM_SOURCE_RE.test(trimmed) ? trimmed : null;
}

export function parseUtmParamValue(key: UtmParamKey, raw: unknown): string | null {
  if (key === 'utm_source') return parseUtmSource(raw);
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return UTM_VALUE_RE.test(trimmed) ? trimmed : null;
}

export function parseReferringDomain(
  rawReferrer: unknown,
  currentHost?: string | null,
): string | null {
  if (typeof rawReferrer !== 'string') return null;
  const trimmed = rawReferrer.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!REFERRING_DOMAIN_RE.test(host)) return null;
    if (currentHost && host === currentHost.trim().toLowerCase()) return null;
    return host;
  } catch {
    return null;
  }
}

export function hasUtmParams(touch: UtmTouch | null | undefined): boolean {
  if (!touch) return false;
  return Boolean(
    touch.utm_source ||
      touch.utm_medium ||
      touch.utm_campaign ||
      touch.utm_content ||
      touch.utm_term ||
      touch.ref,
  );
}

export function sanitizeUtmTouch(raw: unknown): UtmTouch | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const key of UTM_PARAM_KEYS) {
    const value = parseUtmParamValue(key, record[key]);
    if (value) out[key] = value;
  }
  if (typeof record.referring_domain === 'string') {
    const domain = record.referring_domain.trim().toLowerCase();
    if (REFERRING_DOMAIN_RE.test(domain)) {
      out.referring_domain = domain;
    }
  }
  if (Object.keys(out).length === 0) return null;
  if (typeof record.captured_at === 'string' && Number.isFinite(Date.parse(record.captured_at))) {
    out.captured_at = new Date(record.captured_at).toISOString();
  }
  return Object.freeze(out as UtmTouch);
}

export function parseUtmFromSearchParams(
  input: string | URLSearchParams | URL,
  options: { referrer?: string | null; currentHost?: string | null; capturedAt?: string } = {},
): UtmTouch | null {
  let params: URLSearchParams;
  if (input instanceof URL) {
    params = input.searchParams;
  } else if (input instanceof URLSearchParams) {
    params = input;
  } else {
    const query = input.startsWith('?') ? input.slice(1) : input;
    params = new URLSearchParams(query);
  }

  const out: Record<string, string> = {};
  for (const key of UTM_PARAM_KEYS) {
    const value = parseUtmParamValue(key, params.get(key));
    if (value) out[key] = value;
  }
  const referringDomain = parseReferringDomain(options.referrer, options.currentHost);
  if (referringDomain) {
    out.referring_domain = referringDomain;
  }
  if (Object.keys(out).length === 0) return null;
  if (options.capturedAt && Number.isFinite(Date.parse(options.capturedAt))) {
    out.captured_at = new Date(options.capturedAt).toISOString();
  }
  return Object.freeze(out as UtmTouch);
}

export function resolveEffectiveUtmTouch(
  snapshot: UtmAttributionSnapshot | null | undefined,
): UtmTouch | null {
  if (!snapshot) return null;
  // A partial explicit session touch starts a distinct campaign — never mix
  // missing campaign dimensions from an older first-touch acquisition link.
  if (hasUtmParams(snapshot.sessionUtm)) return snapshot.sessionUtm;
  if (hasUtmParams(snapshot.firstTouch)) return snapshot.firstTouch;
  return snapshot.sessionUtm ?? snapshot.firstTouch ?? null;
}

export function buildUtmEventProperties(
  snapshot: UtmAttributionSnapshot | null | undefined,
): Record<string, string> {
  if (!snapshot) return {};
  const first = sanitizeUtmTouch(snapshot.firstTouch);
  const session = sanitizeUtmTouch(snapshot.sessionUtm);
  if (!first && !session) return {};

  const effective = resolveEffectiveUtmTouch({ firstTouch: first, sessionUtm: session });
  const props: Record<string, string> = {};

  if (effective?.utm_source) {
    props.utm_source = effective.utm_source;
    props.od_utm_source = effective.utm_source;
  }
  if (effective?.utm_medium) props.utm_medium = effective.utm_medium;
  if (effective?.utm_campaign) props.utm_campaign = effective.utm_campaign;
  if (effective?.utm_content) props.utm_content = effective.utm_content;
  if (effective?.utm_term) props.utm_term = effective.utm_term;
  if (effective?.ref) props.utm_ref = effective.ref;

  if (first) {
    const firstSource = first.utm_source ?? first.ref ?? first.referring_domain;
    if (firstSource) props.first_touch_source = firstSource;
    if (first.utm_source) props.first_utm_source = first.utm_source;
    if (first.utm_medium) props.first_utm_medium = first.utm_medium;
    if (first.utm_campaign) props.first_utm_campaign = first.utm_campaign;
    if (first.utm_content) props.first_utm_content = first.utm_content;
    if (first.utm_term) props.first_utm_term = first.utm_term;
    if (first.ref) props.first_utm_ref = first.ref;
  }

  if (session) {
    const sessionSource = session.utm_source ?? session.ref ?? session.referring_domain;
    if (sessionSource) props.session_source = sessionSource;
    if (session.utm_source) props.session_utm_source = session.utm_source;
    if (session.utm_medium) props.session_utm_medium = session.utm_medium;
    if (session.utm_campaign) props.session_utm_campaign = session.utm_campaign;
    if (session.utm_content) props.session_utm_content = session.utm_content;
    if (session.utm_term) props.session_utm_term = session.utm_term;
    if (session.ref) props.session_utm_ref = session.ref;
  }

  return props;
}

export function buildUtmContextAttribution(
  snapshot: UtmAttributionSnapshot | null | undefined,
): Record<string, unknown> | undefined {
  if (!snapshot) return undefined;
  const first = sanitizeUtmTouch(snapshot.firstTouch);
  const session = sanitizeUtmTouch(snapshot.sessionUtm);
  if (!first && !session) return undefined;

  const effective = resolveEffectiveUtmTouch({ firstTouch: first, sessionUtm: session });
  const out: Record<string, unknown> = {};
  if (effective?.utm_source) {
    out.utm_source = effective.utm_source;
    out.od_utm_source = effective.utm_source;
  }
  if (effective?.utm_medium) out.utm_medium = effective.utm_medium;
  if (effective?.utm_campaign) out.utm_campaign = effective.utm_campaign;
  if (effective?.utm_content) out.utm_content = effective.utm_content;
  if (effective?.utm_term) out.utm_term = effective.utm_term;
  if (effective?.ref) out.utm_ref = effective.ref;
  if (effective?.referring_domain) out.referring_domain = effective.referring_domain;
  if (first) out.first_touch = { ...first };
  if (session) out.session = { ...session };
  return Object.keys(out).length > 0 ? out : undefined;
}

export function buildUtmHeaders(
  touch: UtmTouch | null | undefined,
  scope?: UtmHeaderScope,
): Record<string, string> {
  const safe = sanitizeUtmTouch(touch);
  if (!safe) return {};
  const headers: Record<string, string> = {};
  for (const key of UTM_PARAM_KEYS) {
    const val = safe[key];
    if (val) {
      headers[OPENTV_UTM_HEADERS[key]] = val;
    }
  }
  if (safe.referring_domain) {
    headers[OPENTV_REFERRING_DOMAIN_HEADER] = safe.referring_domain;
  }
  if (Object.keys(headers).length > 0 && scope) {
    headers[OPENTV_UTM_SCOPE_HEADER] = scope;
  }
  return headers;
}

export function buildUtmSnapshotHeaders(
  snapshot: UtmAttributionSnapshot | null | undefined,
): Record<string, string> {
  if (!snapshot) return {};
  const headers: Record<string, string> = {};
  const safeFirst = sanitizeUtmTouch(snapshot.firstTouch);
  if (safeFirst) {
    for (const key of UTM_PARAM_KEYS) {
      const val = safeFirst[key];
      if (val) {
        headers[OPENTV_FIRST_UTM_HEADERS[key]] = val;
      }
    }
    if (safeFirst.referring_domain) {
      headers[OPENTV_FIRST_REFERRING_DOMAIN_HEADER] = safeFirst.referring_domain;
    }
  }
  const safeSession = sanitizeUtmTouch(snapshot.sessionUtm);
  if (safeSession) {
    Object.assign(headers, buildUtmHeaders(safeSession, 'session'));
  }
  return headers;
}

export function cleanOpenDesignOutboundUrl(
  target: OutboundConversionTarget,
  locale?: string,
): string {
  if (target === 'pricing') {
    return locale?.toLowerCase().startsWith('zh')
      ? endpoints.web + '/zh/pricing/'
      : endpoints.web + '/pricing/';
  }
  if (target === 'go') {
    return endpoints.go + '/';
  }
  if (target === 'billing_recharge') {
    return endpoints.web + '/cloud/dashboard?billing=recharge';
  }
  return endpoints.web + '/cloud/dashboard?billing=plan';
}

function defaultOutboundMedium(hookId: OpenTvHookId): string {
  if (hookId.startsWith('pricing_modal_')) return 'pricing_modal';
  if (hookId.startsWith('settings_account_')) return 'settings_account';
  if (hookId.startsWith('settings_subscription_') || hookId.startsWith('settings_usage_')) {
    return 'settings_usage';
  }
  if (hookId.startsWith('home_banner_')) return 'banner';
  if (hookId.startsWith('sidebar_')) return 'sidebar';
  if (hookId.startsWith('canvas_')) return 'header';
  if (hookId.startsWith('agent_')) return 'agent_error';
  if (hookId.startsWith('node_')) return 'canvas_node_error';
  if (hookId.startsWith('model_picker_')) return 'model_picker';
  if (hookId.startsWith('export_first_')) return 'export_modal';
  if (hookId.startsWith('toast_billing_')) return 'billing_toast';
  if (hookId.startsWith('provider_setup_')) return 'provider_setup';
  return 'in_app';
}

function defaultOutboundCampaign(target: OutboundConversionTarget): string {
  switch (target) {
    case 'billing_plan':
      return 'billing_upgrade';
    case 'billing_recharge':
      return 'billing_recharge';
    case 'pricing':
      return 'pricing';
    case 'go':
    default:
      return 'opendesign_go';
  }
}

function sanitizeSafeSegment(raw: string | undefined, fallback: string): string {
  const normalized = (raw ?? '').trim().toLowerCase();
  return SAFE_SEGMENT_RE.test(normalized) ? normalized : fallback;
}

export function isBillingDashboard(url: URL): boolean {
  return url.origin === endpoints.web && /^\/cloud\/dashboard\/?$/.test(url.pathname);
}

// Let mounted builds discard the entire standalone attribution writer.
export function buildOpenDesignOutboundUrl(input: OutboundAttributionInput): BuiltOutboundLink {
  let cleanUrl = cleanOpenDesignOutboundUrl(input.target, input.locale);
  if (input.target === 'billing_plan' || input.target === 'billing_recharge') {
    const destination = new URL(input.billingUrl ? safeRechargeUrl(input.billingUrl) : cleanUrl);
    for (const key of new Set(destination.searchParams.keys())) {
      if (/^(od_|utm_|hook_id$)/i.test(key)) destination.searchParams.delete(key);
    }
    if (isBillingDashboard(destination)) {
      destination.searchParams.delete('workspaceId');
      if (input.billingWorkspaceId) destination.searchParams.set('workspaceId', input.billingWorkspaceId);
    }
    cleanUrl = destination.href;
  }
  const entryId = parseTrackingUuid(input.entryId) ?? generateTrackingUuid();
  const entryAt =
    input.occurredAt instanceof Date && Number.isFinite(input.occurredAt.getTime())
      ? input.occurredAt.toISOString()
      : typeof input.occurredAt === 'string' && Number.isFinite(Date.parse(input.occurredAt))
        ? new Date(input.occurredAt).toISOString()
        : new Date().toISOString();
  const entrySource = `opentv_${input.hookId}`;
  const utmMedium = sanitizeSafeSegment(input.medium, defaultOutboundMedium(input.hookId));
  const utmCampaign = sanitizeSafeSegment(input.campaign, defaultOutboundCampaign(input.target));

  if ((typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__) || input.telemetryEnabled === false) {
    return Object.freeze({
      url: cleanUrl,
      cleanUrl,
      attributed: false,
      entryId,
      entryAt,
      hookId: input.hookId,
      entrySource,
      utmSource: OPENTV_PRODUCT,
      utmMedium,
      utmCampaign,
    });
  }

  const parsed = new URL(cleanUrl);
  parsed.searchParams.set('od_origin', OPENTV_PRODUCT);
  parsed.searchParams.set('od_entry_source', entrySource);
  parsed.searchParams.set('od_entry_id', entryId);
  parsed.searchParams.set('od_entry_at', entryAt);
  parsed.searchParams.set('hook_id', input.hookId);
  parsed.searchParams.set('utm_source', OPENTV_PRODUCT);
  parsed.searchParams.set('utm_medium', utmMedium);
  parsed.searchParams.set('utm_campaign', utmCampaign);
  parsed.searchParams.set('utm_content', input.hookId);
  const safePlacement = (input.placementId ?? '').trim().slice(0, 128);
  const validPlacement =
    safePlacement && /^[A-Za-z0-9_.:-]{1,128}$/.test(safePlacement) ? safePlacement : undefined;
  if (validPlacement) {
    parsed.searchParams.set('od_placement_id', validPlacement);
  }
  const safePlan = (input.recommendedPlan ?? '').trim().toLowerCase();
  const validPlan = safePlan && /^(free|go|plus|pro|max|ultra)$/.test(safePlan) ? safePlan : undefined;
  if (validPlan) {
    parsed.searchParams.set('plan', validPlan);
  }

  return Object.freeze({
    url: parsed.toString(),
    cleanUrl,
    attributed: true,
    entryId,
    entryAt,
    hookId: input.hookId,
    entrySource,
    utmSource: OPENTV_PRODUCT,
    utmMedium,
    utmCampaign,
    ...(validPlacement ? { placementId: validPlacement } : {}),
    ...(validPlan ? { recommendedPlan: validPlan } : {}),
  });
}

interface DocumentLike {
  getElementById(id: string): { textContent: string | null } | null;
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
    return parseBrowserTrackingRuntimeConfig(JSON.parse(text));
  } catch {
    return null;
  }
}
