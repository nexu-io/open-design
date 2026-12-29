import { BRAND } from '../../../packages/opentv-shared/brand.ts';
import os from 'node:os';
import path from 'node:path';

import { BUILD_VERSION } from '../../../packages/opentv-shared/app-version.ts';
import type { LocalAgentInfo, WorkflowJob } from '../../../packages/opentv-shared/types.ts';
import { BUILTIN_LOCAL_AGENTS } from './agents/discovery.ts';
import type { MediaToolStatus } from './media/ffmpeg.ts';
import type { ProviderService } from './providers/store.ts';

// Even the suffix of a home-relative path can contain private directory names.
function homeMarker(file: unknown) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return undefined;
  try {
    const home = os.homedir();
    if (!home || !path.isAbsolute(home)) return undefined;
    const relative = path.relative(home, file);
    return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative) ? '~' : undefined;
  } catch {
    return undefined;
  }
}

// An archive may be shared publicly. Only emit known values, never free text
// from config files, CLI output, job messages or upstream errors.
function allowed<T extends string>(value: unknown, choices: readonly T[]): T | undefined {
  return choices.find(choice => choice === value);
}

const STRICT_SEMVER_RE = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
const STRICT_ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const SAFE_CODE_RE = /^[a-z][a-z0-9_.-]{1,63}$/i;
const SAFE_ROUTE_RE = /^\/[a-zA-Z0-9/_:-]{0,120}$/;
const SAFE_OS_RELEASE_RE = /^\d{1,4}\.\d{1,4}(?:\.\d{1,4})?/;
const REPO_FRAME_RE = /(?:^|[/\\])((?:server|shared|desktop|mcp)\/[a-zA-Z0-9_./-]{1,120}\.(?:ts|js|mjs):\d{1,6})/;

const ALLOWED_JOB_KINDS = [
  'node', 'workflow', 'stitch', 'director', 'extract-entities', 'export', 'import',
  'template-project', 'template-canvas', 'asset-copy', 'asset-upload',
  'sculta-build', 'sculta-render', 'agent-compact', 'agent-message',
  'remake', 'adaptation',
] as const;

const ALLOWED_JOB_STATUSES = ['queued', 'running', 'waiting', 'completed', 'error', 'cancelled'] as const;
const ALLOWED_HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
const ALLOWED_ERROR_NAMES = [
  'Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'URIError', 'AbortError',
  'DOMException', 'ApiError', 'NodeValidationError', 'ProjectSchemaError', 'McpSetupError',
  'SkillStoreError', 'VideoRecoveryAccessError', 'MissingArchiveAssetsError', 'ChunkLoadError',
] as const;
const ALLOWED_CLIENT_ERROR_KINDS = [
  'route_boundary', 'window_error', 'unhandled_rejection', 'api_error',
] as const;
const ALLOWED_EVENT_SCOPES = [
  'http', 'server_error', 'job', 'template_sync', 'pricing_sync', 'mcp', 'remake',
] as const;

export type DiagnosticErrorCategory =
  | 'insufficient_balance'
  | 'auth_required'
  | 'permission_denied'
  | 'not_found'
  | 'conflict_or_unknown_state'
  | 'rate_limited'
  | 'upstream_error'
  | 'timeout'
  | 'network_error'
  | 'media_error'
  | 'validation_error'
  | 'cancelled'
  | 'unknown_error';

export interface DiagnosticEvent {
  ts: string;
  scope: (typeof ALLOWED_EVENT_SCOPES)[number];
  method?: (typeof ALLOWED_HTTP_METHODS)[number];
  route?: string;
  status?: number;
  durationMs?: number;
  code?: string;
  errorName?: string;
  errorCategory?: DiagnosticErrorCategory;
  frame?: string;
}

export interface DiagnosticSubsystems {
  scultaAvailable?: boolean;
  scultaMode?: string;
  templatesSource?: string;
  templatesCount?: number;
  templatesSyncOk?: boolean;
  appTranslocated?: boolean;
}

export interface ClientDiagnosticError {
  ts: string;
  kind: (typeof ALLOWED_CLIENT_ERROR_KINDS)[number];
  routeTemplate?: string;
  errorName?: string;
  status?: number;
  code?: string;
  chunkFailed?: boolean;
}

export interface ClientDiagnosticsSnapshot {
  routeTemplate?: string;
  locale?: string;
  theme?: string;
  online?: boolean;
  viewport?: { width: number; height: number; dpr?: number };
  errors?: ClientDiagnosticError[];
}

export interface DiagnosticsOptions {
  events?: readonly DiagnosticEvent[];
  subsystems?: DiagnosticSubsystems;
  client?: unknown;
  env?: NodeJS.ProcessEnv;
}

function sanitizeSemver(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().replace(/^v/i, '');
  return STRICT_SEMVER_RE.test(trimmed) ? trimmed : undefined;
}

function sanitizeIsoTimestamp(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return STRICT_ISO_UTC_RE.test(trimmed) ? trimmed : undefined;
}

function sanitizeCode(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!SAFE_CODE_RE.test(trimmed)) return undefined;
  // Never emit anything resembling a URL, token prefix, or private test sentinel.
  if (/^(?:https?|sk-|eyJ|Bearer)/i.test(trimmed)) return undefined;
  return trimmed;
}

export function sanitizeRouteTemplate(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().split('?')[0].split('#')[0];
  if (!trimmed.startsWith('/')) return undefined;
  // Replace dynamic project/canvas/job/session IDs if a raw path was passed.
  const normalized = trimmed
    .replace(/\/(projects|canvases|canvas|storyboard|remake|jobs|sessions|nodes|assets|templates|skills)\/[^/]+/g, '/$1/:id')
    .slice(0, 120);
  return SAFE_ROUTE_RE.test(normalized) ? normalized : undefined;
}

function sanitizeHttpStatus(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined;
  return value >= 400 && value <= 599 ? value : undefined;
}

function sanitizeDurationMs(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  return Math.min(Math.round(value), 86_400_000);
}

function sanitizeErrorName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return allowed(value.trim(), ALLOWED_ERROR_NAMES) ?? 'Error';
}

export function extractRepoFrame(stack: unknown): string | undefined {
  if (typeof stack !== 'string') return undefined;
  for (const line of stack.split('\n').slice(0, 12)) {
    const match = REPO_FRAME_RE.exec(line);
    if (match?.[1]) {
      return match[1].replace(/\\/g, '/');
    }
  }
  return undefined;
}

export function classifyDiagnosticError(raw: unknown): {
  category: DiagnosticErrorCategory;
  httpStatus?: number;
} {
  const text = typeof raw === 'string' ? raw : raw instanceof Error ? raw.message : '';
  const withoutUrls = text.replace(/https?:\/\/\S+/gi, ' ');
  const statusMatch = withoutUrls.match(/\b(?:HTTP\s*|status[=:\s]+)?([45]\d{2})\b/i);
  const parsedStatus = statusMatch ? Number(statusMatch[1]) : undefined;
  const httpStatus = sanitizeHttpStatus(parsedStatus);
  const lower = withoutUrls.toLowerCase();

  if (httpStatus === 402 || /insufficient[_\s-]?balance|not enough credit|余额不足|top[\s-]?up/.test(lower)) {
    return { category: 'insufficient_balance', httpStatus };
  }
  if (httpStatus === 401 || /unauthoriz|reauth|not signed in|sign in|api key.*missing|missing.*api key|登录已过期/.test(lower)) {
    return { category: 'auth_required', httpStatus };
  }
  if (httpStatus === 403 || /forbidden|permission denied|access denied|not allowed|无权限/.test(lower)) {
    return { category: 'permission_denied', httpStatus };
  }
  if (httpStatus === 409 || /request_state_unknown|conflict|revision/.test(lower)) {
    return { category: 'conflict_or_unknown_state', httpStatus };
  }
  if (httpStatus === 429 || /rate[\s_-]?limit|too many requests|quota/.test(lower)) {
    return { category: 'rate_limited', httpStatus };
  }
  if (httpStatus === 404 || /\bnot found\b|enoent/.test(lower)) {
    return { category: 'not_found', httpStatus };
  }
  if (/\bcancelled\b|\bcanceled\b|\baborted\b|aborterror/.test(lower)) {
    return { category: 'cancelled', httpStatus };
  }
  if (/timed?\s*out|etimedout|timeout/.test(lower)) {
    return { category: 'timeout', httpStatus };
  }
  if (/econnrefused|econnreset|enotfound|ehostunreach|fetch failed|network|socket hang up/.test(lower)) {
    return { category: 'network_error', httpStatus };
  }
  if (/ffmpeg|ffprobe|codec|corrupt|video.*decode|audio.*encode|media.*preflight/.test(lower)) {
    return { category: 'media_error', httpStatus };
  }
  if (httpStatus !== undefined && httpStatus >= 500) {
    return { category: 'upstream_error', httpStatus };
  }
  if (httpStatus === 400 || httpStatus === 422 || /invalid|unsupported|validation|schema|missing required/.test(lower)) {
    return { category: 'validation_error', httpStatus };
  }
  return { category: 'unknown_error', httpStatus };
}

export class DiagnosticsRecorder {
  private readonly maxEntries: number;
  private readonly entries: DiagnosticEvent[] = [];

  private readonly onRecord?: (entry: DiagnosticEvent) => void;

  constructor(maxEntries = 150, onRecord?: (entry: DiagnosticEvent) => void) {
    this.onRecord = onRecord;
    this.maxEntries = maxEntries;
  }

  record(input: {
    scope: DiagnosticEvent['scope'];
    method?: string;
    route?: string;
    status?: number;
    durationMs?: number;
    code?: unknown;
    errorName?: unknown;
    errorCategory?: DiagnosticErrorCategory;
    stack?: unknown;
    ts?: string;
  }): void {
    const scope = allowed(input.scope, ALLOWED_EVENT_SCOPES);
    if (!scope) return;
    const entry: DiagnosticEvent = {
      ts: sanitizeIsoTimestamp(input.ts) ?? new Date().toISOString(),
      scope,
    };
    const method = allowed(input.method?.toUpperCase(), ALLOWED_HTTP_METHODS);
    if (method) entry.method = method;
    const route = sanitizeRouteTemplate(input.route);
    if (route) entry.route = route;
    const status = sanitizeHttpStatus(input.status);
    if (status !== undefined) entry.status = status;
    const durationMs = sanitizeDurationMs(input.durationMs);
    if (durationMs !== undefined) entry.durationMs = durationMs;
    const code = sanitizeCode(input.code);
    if (code) entry.code = code;
    if (input.errorName !== undefined) {
      entry.errorName = sanitizeErrorName(input.errorName);
    }
    if (input.errorCategory) entry.errorCategory = input.errorCategory;
    const frame = extractRepoFrame(input.stack);
    if (frame) entry.frame = frame;

    this.entries.push(entry);
    this.onRecord?.(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.splice(0, this.entries.length - this.maxEntries);
    }
  }

  list(): DiagnosticEvent[] {
    return [...this.entries];
  }
}

function sanitizeClientSnapshot(raw: unknown): ClientDiagnosticsSnapshot | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const snapshot: ClientDiagnosticsSnapshot = {};

  const routeTemplate = sanitizeRouteTemplate(obj.routeTemplate);
  if (routeTemplate) snapshot.routeTemplate = routeTemplate;
  const locale = allowed(obj.locale, ['zh-CN', 'zh', 'en', 'en-US', 'ja', 'ko', 'de', 'fr', 'es', 'pt', 'ru']);
  if (locale) snapshot.locale = locale;
  const theme = allowed(obj.theme, ['dark', 'light', 'system']);
  if (theme) snapshot.theme = theme;
  if (typeof obj.online === 'boolean') snapshot.online = obj.online;

  if (obj.viewport && typeof obj.viewport === 'object') {
    const vp = obj.viewport as Record<string, unknown>;
    const width = typeof vp.width === 'number' && Number.isFinite(vp.width) ? Math.max(0, Math.min(16384, Math.round(vp.width))) : undefined;
    const height = typeof vp.height === 'number' && Number.isFinite(vp.height) ? Math.max(0, Math.min(16384, Math.round(vp.height))) : undefined;
    const dpr = typeof vp.dpr === 'number' && Number.isFinite(vp.dpr) ? Math.max(1, Math.min(8, Math.round(vp.dpr * 100) / 100)) : undefined;
    if (width !== undefined && height !== undefined) {
      snapshot.viewport = dpr !== undefined ? { width, height, dpr } : { width, height };
    }
  }

  if (Array.isArray(obj.errors)) {
    const errors: ClientDiagnosticError[] = [];
    for (const item of obj.errors.slice(-50)) {
      if (!item || typeof item !== 'object') continue;
      const err = item as Record<string, unknown>;
      const kind = allowed(err.kind, ALLOWED_CLIENT_ERROR_KINDS);
      const ts = sanitizeIsoTimestamp(err.ts);
      if (!kind || !ts) continue;
      const clean: ClientDiagnosticError = { ts, kind };
      const errRoute = sanitizeRouteTemplate(err.routeTemplate);
      if (errRoute) clean.routeTemplate = errRoute;
      if (err.errorName !== undefined) clean.errorName = sanitizeErrorName(err.errorName);
      const status = sanitizeHttpStatus(err.status);
      if (status !== undefined) clean.status = status;
      const code = sanitizeCode(err.code);
      if (code) clean.code = code;
      if (err.chunkFailed === true) clean.chunkFailed = true;
      errors.push(clean);
    }
    snapshot.errors = errors;
  }

  return Object.keys(snapshot).length > 0 ? snapshot : undefined;
}

export function diagnosticsDownloadFilename(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
  return `${BRAND.slug}-diagnostics-${stamp}.zip`;
}

// The desktop sidecar receives app.getVersion() from Electron. Keep the
// standalone web version independent of desktop environment overrides.
export function healthVersion(env: NodeJS.ProcessEnv = process.env): string {
  const version = env.OPENTV_APP_VERSION?.trim();
  if (env.OPENTV_DESKTOP_APP === '1' && version) return version;
  return BUILD_VERSION;
}

export async function createDiagnosticsZip(
  providers: ProviderService,
  media: MediaToolStatus,
  agents: LocalAgentInfo[],
  jobs: WorkflowJob[],
  options: DiagnosticsOptions = {},
) {
  const env = options.env ?? process.env;
  const [settings, providerList, account] = await Promise.all([
    providers.getUserSettings(),
    providers.listProviderDiagnostics(),
    providers.getAccountStatus(false),
  ]);
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  function add(name: string, data: unknown) {
    zip.file(name, JSON.stringify(data, null, 2));
  }
  const version = healthVersion(env);
  const osReleaseMatch = SAFE_OS_RELEASE_RE.exec(os.release());
  const rawApiEnv = env.OPENTV_API_ENV?.trim() || env.OPENTV_AMR_PROFILE?.trim();
  const apiEnv = allowed(rawApiEnv, ['prod', 'test', 'feature-test']) ?? 'prod';
  const subsystems = options.subsystems
    ? {
        ...(typeof options.subsystems.scultaAvailable === 'boolean'
          ? { scultaAvailable: options.subsystems.scultaAvailable }
          : {}),
        ...(allowed(options.subsystems.scultaMode, ['native', 'npx', 'missing'])
          ? { scultaMode: allowed(options.subsystems.scultaMode, ['native', 'npx', 'missing']) }
          : {}),
        ...(allowed(options.subsystems.templatesSource, ['prism', 'cache', 'bundled', 'local', 'unknown'])
          ? { templatesSource: allowed(options.subsystems.templatesSource, ['prism', 'cache', 'bundled', 'local', 'unknown']) }
          : {}),
        ...(typeof options.subsystems.templatesCount === 'number' && Number.isInteger(options.subsystems.templatesCount) && options.subsystems.templatesCount >= 0
          ? { templatesCount: options.subsystems.templatesCount }
          : {}),
        ...(typeof options.subsystems.templatesSyncOk === 'boolean'
          ? { templatesSyncOk: options.subsystems.templatesSyncOk }
          : {}),
        ...(typeof options.subsystems.appTranslocated === 'boolean'
          ? { appTranslocated: options.subsystems.appTranslocated }
          : {}),
      }
    : undefined;

  add('health.json', {
    ok: true,
    // Exclude free-form build labels from shareable diagnostics.
    version: /^\d{1,9}\.\d{1,9}\.\d{1,9}(?:-test\.\d{1,9})?$/.test(version) ? version : 'unknown',
    generatedAt: new Date().toISOString(),
    surface: env.OPENTV_DESKTOP_APP === '1' ? 'desktop' : 'standalone',
    apiEnv,
    platform: process.platform,
    arch: process.arch,
    osRelease: osReleaseMatch ? osReleaseMatch[0] : undefined,
    nodeVersion: process.version,
    cpuCount: os.cpus().length,
    totalMemoryGB: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
    freeMemoryGB: Math.round((os.freemem() / 1024 ** 3) * 10) / 10,
    uptimeSec: Math.round(process.uptime()),
    ffmpegAvailable: media?.ffmpegAvailable === true,
    ffprobeAvailable: media?.ffprobeAvailable === true,
    ffmpegPath: homeMarker(media?.ffmpegPath),
    ffprobePath: homeMarker(media?.ffprobePath),
    ...(subsystems && Object.keys(subsystems).length > 0 ? { subsystems } : {}),
  });
  add('settings.json', {
    followUpBehavior: allowed(settings.followUpBehavior, ['steer', 'queue']),
    autoGenerateMultimodal: settings.autoGenerateMultimodal === true,
    telemetryEnabled: settings.telemetryEnabled === true,
    defaultAspectRatio: allowed(settings.defaultAspectRatio, ['auto', '9:16', '16:9', '1:1', '4:3', '3:4']),
    defaultResolution: allowed(settings.defaultResolution, ['720p', '1080p']),
  });
  add('providers-redacted.json', providerList);
  add('agents.json', (Array.isArray(agents) ? agents : []).filter(Boolean).map(agent => {
    const cleanVersion = sanitizeSemver(agent.version);
    return {
      id: agent.isCustom ? 'custom' : BUILTIN_LOCAL_AGENTS.find(def => def.id === agent.id)?.id,
      installed: agent.installed === true,
      auth: allowed(agent.auth, ['ready', 'missing', 'unknown']),
      supportsMcp: agent.supportsMcp === true,
      bin: homeMarker(agent.bin),
      ...(cleanVersion ? { version: cleanVersion } : {}),
      ...(typeof agent.discoveryError === 'string' && agent.discoveryError.trim()
        ? { hasDiscoveryError: true }
        : {}),
    };
  }));
  const connectorVersion = sanitizeSemver(account?.connectorVersion);
  const workspaceType = allowed(account?.workspaceType, ['personal', 'team', 'organization']);
  const workspaceCount = Array.isArray(account?.workspaces) ? account.workspaces.length : undefined;
  add('account-redacted.json', {
    signedIn: account?.signedIn === true,
    mode: allowed(account?.mode, ['opendesign', 'byok', 'hybrid']),
    connectorInstalled: account?.connectorInstalled === true,
    ...(connectorVersion ? { connectorVersion } : {}),
    ...(account?.reauthRequired === true ? { reauthRequired: true } : {}),
    ...(account?.loginPending === true ? { loginPending: true } : {}),
    ...(workspaceType ? { workspaceType } : {}),
    ...(workspaceCount !== undefined ? { workspaceCount } : {}),
    ...(account?.workspaceConfirmationRequired === true ? { workspaceConfirmationRequired: true } : {}),
    ...(account?.billingWorkspaceUnresolved === true ? { billingWorkspaceUnresolved: true } : {}),
    ...(typeof account?.billingSyncWarning === 'string' && account.billingSyncWarning.trim()
      ? { hasBillingSyncWarning: true }
      : {}),
    ...(typeof account?.error === 'string' && account.error.trim()
      ? { hasAccountError: true }
      : {}),
  });
  add('jobs.json', (Array.isArray(jobs) ? jobs.slice(0, 50) : []).filter(Boolean).map(job => {
    const kind = allowed(job.kind, ALLOWED_JOB_KINDS);
    const status = allowed(job.status, ALLOWED_JOB_STATUSES);
    const startedAt = sanitizeIsoTimestamp(job.startedAt);
    const finishedAt = sanitizeIsoTimestamp(job.finishedAt);
    const durationMs =
      startedAt && finishedAt
        ? sanitizeDurationMs(Date.parse(finishedAt) - Date.parse(startedAt))
        : undefined;
    const queueReason = allowed(job.queueReason, ['video_slot', 'workflow']);
    const classified = status === 'error' ? classifyDiagnosticError(job.error) : undefined;
    return {
      kind,
      status,
      ...(startedAt ? { startedAt } : {}),
      ...(finishedAt ? { finishedAt } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(queueReason ? { queueReason } : {}),
      ...(classified ? { errorCategory: classified.category } : {}),
      ...(classified?.httpStatus !== undefined ? { errorHttpStatus: classified.httpStatus } : {}),
    };
  }));

  if (options.events && options.events.length > 0) {
    add('recent-events.json', options.events.slice(-150));
  }

  const clientSnapshot = sanitizeClientSnapshot(options.client);
  if (clientSnapshot) {
    add('client.json', clientSnapshot);
  }

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
