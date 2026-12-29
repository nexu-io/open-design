import { workbuddyConfigDirectory } from '../scripts/workbuddy-config.mjs';
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, open, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { editorRequest, readEditor, sharedEditorEnabled } from '../editor-runtime.ts';
import { retryBusyFs as retryWinBusyFs } from './fs-retry.ts';
import {
  SOURCE_BUILD_INPUTS,
  SOURCE_BUILD_OUTPUTS,
  sourceBuildInputsFingerprint,
  sourceBuildOutputsFingerprint,
} from '../scripts/source-build-state.mjs';
import type {
  SourceUpdateBuildSource,
  SourceUpdateCheckReason,
  SourceUpdateCheckSource,
  SourceUpdateErrorKind,
  SourceUpdateFailureStage,
  SourceUpdateFetchSource,
  SourceUpdateRegistryKind,
  SourceUpdateTrigger,
} from '../tracking/events.ts';
import { normalizeAppCommit, resolveFullAppCommit } from './build-info.ts';
import { withProcessLock } from './process-lock.ts';
import { RuntimeEnv, runtimeEnv } from './runtime-env.ts';
import {
  DEFAULT_MANIFEST_MAX_AGE_MS,
  DEFAULT_MANIFEST_TIMEOUT_MS,
  downloadVerifiedGitBundle,
  fetchSourceUpdateManifest,
  installPrebuiltStudioBundle,
  isOfficialOpenGameRemoteUrl,
  isPrebuiltStudioEnabled,
  isSourceUpdateManifestFresh,
  resolveGitMirrorUrl,
  resolveSourceUpdateCdnOrigin,
  type SourceUpdateManifest,
} from './source-update-artifacts.ts';
import type { OmTracking } from './tracking.ts';
import { packagedSkills } from './workflow.ts';

const execFileAsync = promisify(execFile);

export const DEFAULT_UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const ERROR_RETRY_BACKOFF_MS = 60 * 60 * 1000;
export const BUSY_RETRY_BACKOFF_MS = 10 * 60 * 1000;
export const DEFAULT_IDLE_COOLDOWN_MS = 90_000;
export const DEFAULT_LOCAL_GIT_TIMEOUT_MS = 30_000;
export const DEFAULT_GIT_RESET_TIMEOUT_MS = 90_000;
export const DEFAULT_LS_REMOTE_TIMEOUT_MS = 12_000;
export const DEFAULT_FETCH_TIMEOUT_MS = 90_000;
export const DEFAULT_STUDIO_BUILD_TIMEOUT_MS = 300_000;
export const DEFAULT_NETWORK_RETRY_DELAY_MS = 1_500;
export const DEFAULT_UPDATE_REMOTE = 'origin';
export const DEFAULT_UPDATE_BRANCH = 'main';
export const UPDATE_STATE_FILENAME = '.update-check.json';
export const UPDATE_LOCK_FILENAME = '.source-update.lock';
export const UPDATE_BG_LOCK_FILENAME = '.source-update-bg.lock';
export const UPDATE_LOG_FILENAME = 'source-update.log';
export const SERVER_RUNTIME_FILENAME = '.server-runtime.json';

const GIT_NO_LFS_ARGS = [
  '-c', 'filter.lfs.process=',
  '-c', 'filter.lfs.smudge=',
  '-c', 'filter.lfs.required=false',
] as const;

const GIT_HTTP11_RETRY_ARGS = [
  '-c', 'http.version=HTTP/1.1',
  '-c', 'http.lowSpeedLimit=1000',
  '-c', 'http.lowSpeedTime=20',
] as const;

const NPM_FALLBACK_REGISTRIES = [
  'https://registry.npmjs.org',
  'https://registry.npmmirror.com',
] as const;

/** Installer-created untracked paths that should not block a clean source update. */
const IGNORED_UNTRACKED_PATHS = new Set([
  '.agents/plugins/marketplace.json',
]);

const MCP_SCHEMA_FILES = new Set([
  'shared/mcp-profiles.json',
  'shared/mcp-registry.ts',
  'shared/opendesign-kernel-tools.ts',
  'shared/registries/studio-registry.ts',
  'kernel-dispatcher.ts',
  'shared/phase1-tools.ts',
  'shared/game-tools.ts',
  'shared/design-tools.ts',
  'shared/asset-tools.ts',
  'shared/capability-tools.ts',
  'shared/project-archive.ts',
  'shared/project-management.ts',
]);

function isStudioBuildInputPath(normalizedPath: string): boolean {
  return SOURCE_BUILD_INPUTS.some(
    entry => normalizedPath === entry || normalizedPath.startsWith(`${entry}/`),
  );
}

const SYNCABLE_SKILLS = [
  'opendesign',
  'opengame',
  'openmotion',
  ...packagedSkills,
] as const;

export type ExecCommandOptions = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeout?: number;
  maxBuffer?: number;
};

export type ExecCommandResult = {
  stdout: string;
  stderr: string;
};

export type ExecRunner = (
  file: string,
  args: readonly string[],
  options?: ExecCommandOptions,
) => Promise<ExecCommandResult>;

export type SourceUpdateState = {
  schemaVersion: 1;
  lastCheckedAt?: number;
  lastAttemptAt?: number;
  lastUpdatedAt?: number;
  lastStatus?: string;
  currentCommit?: string;
  remoteCommit?: string;
  branch?: string;
  lastError?: string;
  lastNotice?: RuntimeUpdateNotice;
};

export type SourceEligibilityResult = {
  eligible: boolean;
  status?: 'disabled' | 'unsupported' | 'non_target_branch';
  reason?: string;
  branch?: string;
};

export type SourceUpdateCheckResult = {
  status:
    | 'disabled'
    | 'unsupported'
    | 'non_target_branch'
    | 'skipped_ttl'
    | 'up_to_date'
    | 'update_available'
    | 'check_failed';
  checked: boolean;
  updateAvailable: boolean;
  /** True when a prior status-only check already confirmed a newer remote commit that has not yet been applied. */
  pendingApply?: boolean;
  updating?: boolean;
  restartRequired?: boolean;
  runningCommit?: string;
  reason?: string;
  branch?: string;
  currentCommit?: string;
  remoteCommit?: string;
  lastCheckedAt?: number;
  checkSource?: SourceUpdateCheckSource;
  error?: string;
};

export type ChangedFileClassification = {
  skillChanged: boolean;
  gameSkillChanged: boolean;
  changedSkills: string[];
  mcpSchemaChanged: boolean;
  studioInputChanged: boolean;
  lockfileChanged: boolean;
};

export type SourceUpdateApplyResult = {
  status:
    | 'disabled'
    | 'unsupported'
    | 'non_target_branch'
    | 'dirty_worktree'
    | 'non_fast_forward'
    | 'deferred_busy'
    | 'up_to_date'
    | 'updated'
    | 'failed_rolled_back'
    | 'failed';
  updated: boolean;
  reason?: string;
  branch?: string;
  previousCommit?: string;
  currentCommit?: string;
  changedFilesCount?: number;
  skillChanged?: boolean;
  gameSkillChanged?: boolean;
  changedSkills?: string[];
  mcpSchemaChanged?: boolean;
  depsInstalled?: boolean;
  studioRebuilt?: boolean;
  syncedSkills?: string[];
  restarted?: boolean;
  restartDeferred?: boolean;
  rolledBack?: boolean;
  dirtyFiles?: string[];
  failureStage?: SourceUpdateFailureStage;
  errorKind?: SourceUpdateErrorKind;
  npmRegistryKind?: SourceUpdateRegistryKind;
  fetchSource?: SourceUpdateFetchSource;
  studioBuildSource?: SourceUpdateBuildSource;
  durationMs?: number;
  fetchMs?: number;
  depsMs?: number;
  buildMs?: number;
  error?: string;
};

export type RuntimeUpdateNotice = {
  status: 'updated';
  previousCommit: string;
  currentCommit: string;
  skillChanged: boolean;
  gameSkillChanged: boolean;
  changedSkills: string[];
  mcpSchemaChanged: boolean;
  depsInstalled: boolean;
  studioRebuilt: boolean;
  restarted: boolean;
  restartDeferred: boolean;
};

export type SourceUpdateOptions = {
  repoRoot?: string;
  dataDirectory: string;
  force?: boolean;
  automatic?: boolean;
  remote?: string;
  branch?: string;
  intervalMs?: number;
  now?: () => number;
  env?: NodeJS.ProcessEnv;
  homeDirectory?: string;
  restartBackend?: boolean;
  exec?: ExecRunner;
  shutdownBackend?: (dataDirectory: string) => Promise<{ restarted: boolean; deferred: boolean }>;
  /** Telemetry attribution source for check/apply events. */
  trigger?: SourceUpdateTrigger;
  tracking?: OmTracking;
  trackingEntrypoint?: 'mcp' | 'worker';
  checkTimeoutMs?: number;
  fetchTimeoutMs?: number;
  /** Skip applying updates while active exports, Super Agent turns, or generation jobs are running. Defaults to true when automatic=true. */
  skipIfBusy?: boolean;
  /** Minimum idle cooldown after the most recent MCP/API mutation before automatic updates mutate the checkout. */
  idleCooldownMs?: number;
  isBusy?: (dataDirectory: string) => Promise<boolean>;
  probeRegistry?: (registryUrl: string) => Promise<boolean>;
  shutdownBeforeMutate?: boolean;
  platform?: NodeJS.Platform;
  /** Bypass the short deferred_busy cooldown when the caller just observed an idle transition. */
  bypassBusyBackoff?: boolean;
  /** Override HTTP fetcher for deterministic CDN manifest, git bundle, and prebuilt Studio tests. */
  fetcher?: typeof fetch;
  /** Override CDN origin (or pass null to disable CDN lookups). */
  cdnOrigin?: string | null;
  /** Maximum age in ms before a CDN manifest claiming up_to_date falls through to git ls-remote (default: 30h). */
  manifestMaxAgeMs?: number;
  /** Override backoff delay in ms before retrying a transient network error (default: 1500ms). */
  networkRetryDelayMs?: number;
  /** Override local Studio build fallback timeout in ms (default: 300000ms). */
  studioBuildTimeoutMs?: number;
};

const defaultRepoRoot = fileURLToPath(new URL('../', import.meta.url));

async function defaultExec(
  file: string,
  args: readonly string[],
  options: ExecCommandOptions = {},
): Promise<ExecCommandResult> {
  const result = await execFileAsync(file, [...args], {
    cwd: options.cwd,
    env: options.env,
    timeout: options.timeout ?? 60_000,
    maxBuffer: options.maxBuffer ?? 16 * 1024 * 1024,
    windowsHide: true,
  });
  return {
    stdout: String(result.stdout ?? ''),
    stderr: String(result.stderr ?? ''),
  };
}

function normalizeRelativePath(value: string): string {
  return value.replaceAll('\\', '/').replace(/^\.\//, '');
}

function parseAutoUpdateFlag(env: NodeJS.ProcessEnv): 'enabled' | 'disabled' | 'default' {
  const raw = runtimeEnv.with(env).get('autoUpdate')?.toLowerCase();
  if (!raw) return 'default';
  if (['0', 'false', 'off', 'no'].includes(raw)) return 'disabled';
  if (['1', 'true', 'on', 'yes'].includes(raw)) return 'enabled';
  return 'default';
}

export function resolveCheckIntervalMs(env: NodeJS.ProcessEnv, override?: number): number {
  if (typeof override === 'number' && Number.isFinite(override) && override >= 0) return override;
  const raw = runtimeEnv.with(env).get('updateCheckIntervalMs');
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return DEFAULT_UPDATE_CHECK_INTERVAL_MS;
}

function isAutomatedTestRuntime(env: NodeJS.ProcessEnv): boolean {
  return (
    env.CI === 'true'
    || env.CI === '1'
    || Boolean(env.NODE_TEST_CONTEXT)
    || process.execArgv.includes('--test')
  );
}

export function classifyChangedFiles(files: readonly string[]): ChangedFileClassification {
  let skillChanged = false;
  let gameSkillChanged = false;
  const changedSkills = new Set<string>();
  let mcpSchemaChanged = false;
  let studioInputChanged = false;
  let lockfileChanged = false;

  for (const raw of files) {
    const file = normalizeRelativePath(raw);
    if (!file) continue;
    const skillMatch = /^skills\/([^/]+)\//.exec(file);
    if (skillMatch) {
      skillChanged = true;
      changedSkills.add(skillMatch[1]);
      if (skillMatch[1] === 'openmotion-game') gameSkillChanged = true;
    }
    if (MCP_SCHEMA_FILES.has(file)) mcpSchemaChanged = true;
    if (file === 'package-lock.json') lockfileChanged = true;
    if (isStudioBuildInputPath(file)) {
      studioInputChanged = true;
    }
  }

  return {
    skillChanged,
    gameSkillChanged,
    changedSkills: [...changedSkills].sort(),
    mcpSchemaChanged,
    studioInputChanged,
    lockfileChanged,
  };
}

/**
 * Returns true when an MCP tool call starts a new creation or generation across
 * any OpenMotion domain (game, video/motion, design, or multimodal media).
 * Read-only queries, edits, polling, and dryRun probes never trigger checks.
 */
export function shouldAutoUpdateForToolCall(toolName: string, args: unknown): boolean {
  const input = args && typeof args === 'object' && !Array.isArray(args)
    ? args as Record<string, unknown>
    : undefined;
  switch (toolName) {
    case 'opendesign_project_write':
      return input?.action === 'create';
    case 'opendesign_capability_run':
      return input?.dryRun !== true;
    case 'openmotion_game_create':
    case 'openmotion_create_project':
      return true;
    case 'openmotion_design_project':
      return input?.action === 'create';
    case 'openmotion_capability_run':
      return input?.dryRun !== true;
    case 'openmotion_assets_use':
    case 'openmotion_assets':
    case 'openmotion_media_use':
      return input?.action === 'generate';
    default:
      return false;
  }
}

const ERROR_BACKOFF_STATUSES = new Set(['check_failed', 'failed', 'failed_rolled_back']);

export function isUpdateCheckFresh(
  state: SourceUpdateState | null,
  now: number,
  intervalMs: number,
  options: { bypassBusyBackoff?: boolean } = {},
): boolean {
  if (!state) return false;
  if (
    state.lastStatus === 'deferred_busy'
    && typeof state.lastAttemptAt === 'number'
    && Number.isFinite(state.lastAttemptAt)
  ) {
    if (options.bypassBusyBackoff) return false;
    return now >= state.lastAttemptAt && now - state.lastAttemptAt < Math.min(intervalMs, BUSY_RETRY_BACKOFF_MS);
  }
  if (
    state.lastStatus
    && ERROR_BACKOFF_STATUSES.has(state.lastStatus)
    && typeof state.lastAttemptAt === 'number'
    && Number.isFinite(state.lastAttemptAt)
  ) {
    return now >= state.lastAttemptAt && now - state.lastAttemptAt < Math.min(intervalMs, ERROR_RETRY_BACKOFF_MS);
  }
  if (
    typeof state.lastCheckedAt === 'number'
    && Number.isFinite(state.lastCheckedAt)
    && now >= state.lastCheckedAt
    && now - state.lastCheckedAt < intervalMs
  ) {
    return true;
  }
  return false;
}

function normalizeCommitSha(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().toLowerCase();
  return trimmed || undefined;
}

export function resolvePendingApplyState(
  cached: SourceUpdateState | null,
  repoRoot: string,
): { currentCommit?: string; remoteCommit?: string; pendingApply: boolean } {
  const currentCommit = normalizeCommitSha(resolveFullAppCommit({ rootDir: repoRoot }) ?? cached?.currentCommit);
  const remoteCommit = normalizeCommitSha(cached?.remoteCommit);
  const pendingApply = cached?.lastStatus === 'update_available'
    && Boolean(currentCommit && remoteCommit && currentCommit !== remoteCommit);
  return { currentCommit, remoteCommit, pendingApply };
}

function retryBusyFs<T>(
  work: () => Promise<T>,
  platform: NodeJS.Platform = process.platform,
  deadlineMs = 2_500,
): Promise<T> {
  return retryWinBusyFs(work, { platform, deadlineMs, baseDelayMs: 60 });
}

export function isTimeoutOrNetworkError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    const text = String(error ?? '').toLowerCase();
    return /(timed out|etimedout|could not resolve host|failed to connect|unable to access|connection reset|connection refused|network is unreachable|early eof|tls|ssl)/.test(text);
  }
  const err = error as { killed?: boolean; signal?: string; code?: string | number; message?: string; stderr?: string };
  if (err.killed === true) return true;
  if (err.signal === 'SIGTERM' || err.signal === 'SIGKILL') return true;
  const code = typeof err.code === 'string' ? err.code.toUpperCase() : '';
  if (['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'ABORT_ERR'].includes(code)) {
    return true;
  }
  const combined = `${err.message ?? ''}\n${err.stderr ?? ''}`.toLowerCase();
  return /(timed out|etimedout|could not resolve host|failed to connect|unable to access|connection reset|connection refused|network is unreachable|early eof|recv failure|operation timed out|openssl|gnutls|tls handshake|ssl_connect)/.test(combined);
}

export function classifySourceUpdateErrorKind(error: unknown, stage?: SourceUpdateFailureStage): SourceUpdateErrorKind {
  if (!error) return 'none';
  const err = (typeof error === 'object' ? error : {}) as { killed?: boolean; signal?: string; code?: string | number; message?: string; stderr?: string };
  const code = typeof err.code === 'string' ? err.code.toUpperCase() : '';
  const combined = `${typeof error === 'string' ? error : err.message ?? ''}\n${err.stderr ?? ''}`.toLowerCase();
  if (combined.includes('timed out waiting for openmotion lock')) return 'lock_timeout';
  if (err.killed === true || err.signal === 'SIGTERM' || err.signal === 'SIGKILL' || code === 'ETIMEDOUT' || combined.includes('timed out') || combined.includes('etimedout')) {
    return 'timeout';
  }
  if (['EBUSY', 'EPERM', 'EACCES'].includes(code) || /\b(ebusy|eperm|eacces|resource busy|file is locked)\b/.test(combined)) {
    return 'file_locked';
  }
  if (combined.includes('heap out of memory') || combined.includes('allocation failed') || combined.includes('javascript heap') || combined.includes('enomem')) {
    return 'oom';
  }
  if (isTimeoutOrNetworkError(error)) return 'network';
  if (stage === 'build') return 'build_error';
  if (stage === 'deps') return 'npm_error';
  if (stage === 'fetch' || stage === 'ancestry' || stage === 'reset' || stage === 'rollback') return 'git_error';
  if (stage === 'lock') return 'lock_timeout';
  return 'unknown';
}

function classifyCheckReason(
  result: Pick<SourceUpdateCheckResult, 'status' | 'reason' | 'error'>,
  rawError?: unknown,
): SourceUpdateCheckReason {
  if (result.status === 'up_to_date' || result.status === 'update_available' || result.status === 'skipped_ttl') {
    return 'none';
  }
  if (result.status === 'check_failed') {
    const errText = `${result.error ?? ''}`.toLowerCase();
    if (errText.includes('not found') && errText.includes('remote branch')) return 'remote_missing';
    const kind = classifySourceUpdateErrorKind(rawError ?? result.error, 'fetch');
    if (kind === 'timeout') return 'timeout';
    if (kind === 'network') return 'network';
    return 'git_error';
  }
  switch (result.reason) {
    case 'disabled_by_env':
      return 'disabled_by_env';
    case 'cloud_deployment':
      return 'cloud_deployment';
    case 'test_or_ci_runtime':
      return 'test_or_ci_runtime';
    case 'npm_managed_installation':
      return 'npm_managed_installation';
    case 'not_git_checkout':
      return 'not_git_checkout';
    case 'detached_or_unreadable_head':
      return 'detached_head';
    default:
      if (result.status === 'non_target_branch') return 'non_target_branch';
      return 'unknown';
  }
}

const reportedEligibilityChecks = new Set<string>();
const reportedPendingApplyChecks = new Set<string>();

function clearPendingApplyDedupe(dataDirectory: string, trigger?: SourceUpdateTrigger): void {
  const prefix = trigger ? `${trigger}:${dataDirectory}:` : null;
  for (const key of reportedPendingApplyChecks) {
    if (prefix ? key.startsWith(prefix) : key.includes(`:${dataDirectory}:`)) {
      reportedPendingApplyChecks.delete(key);
    }
  }
}

function clampMs(ms: number): number {
  if (!Number.isFinite(ms) || ms < 0) return 0;
  return Math.min(86_400_000, Math.round(ms));
}

function emitCheckTelemetry(
  options: SourceUpdateOptions,
  result: SourceUpdateCheckResult,
  durationMs: number,
  rawError?: unknown,
): void {
  const tracking = options.tracking;
  if (!tracking) return;
  const trigger: SourceUpdateTrigger = options.trigger ?? (options.automatic ? 'mcp_auto' : 'manual');
  // Suppress repetitive skipped_ttl noise when no pending apply is waiting, and deduplicate
  // repeated automatic pending-apply skips per trigger, workspace, and target remote commit.
  if (result.status === 'skipped_ttl') {
    if (!result.pendingApply) return;
    const dedupeKey = `${trigger}:${options.dataDirectory}:${normalizeAppCommit(result.remoteCommit) ?? ''}`;
    if (options.automatic && reportedPendingApplyChecks.has(dedupeKey)) return;
    reportedPendingApplyChecks.add(dedupeKey);
  } else if (result.status === 'up_to_date' || result.status === 'update_available') {
    clearPendingApplyDedupe(options.dataDirectory, trigger);
  }
  if (['disabled', 'unsupported', 'non_target_branch'].includes(result.status)) {
    const dedupeKey = `${trigger}:${result.status}:${result.reason ?? ''}:${options.dataDirectory}`;
    if (options.automatic && reportedEligibilityChecks.has(dedupeKey)) return;
    reportedEligibilityChecks.add(dedupeKey);
  }
  const fromCommit = normalizeAppCommit(result.currentCommit);
  const remoteCommit = normalizeAppCommit(result.remoteCommit);
  try {
    tracking.track(
      'source_update_check_result',
      {
        trigger,
        status: result.status,
        automatic: Boolean(options.automatic),
        update_available: Boolean(result.updateAvailable),
        ...(result.pendingApply !== undefined ? { pending_apply: Boolean(result.pendingApply) } : {}),
        reason: classifyCheckReason(result, rawError),
        ...(result.checkSource ? { check_source: result.checkSource } : {}),
        duration_ms: clampMs(durationMs),
        ...(fromCommit ? { from_commit: fromCommit } : {}),
        ...(remoteCommit ? { remote_commit: remoteCommit } : {}),
      },
      undefined,
      options.trackingEntrypoint ?? 'worker',
    );
  } catch {
    // Telemetry must never interrupt source update checks.
  }
}

function emitApplyTelemetry(
  options: SourceUpdateOptions,
  result: SourceUpdateApplyResult,
  durationMs: number,
): void {
  clearPendingApplyDedupe(options.dataDirectory);
  const tracking = options.tracking;
  if (!tracking) return;
  const trigger: SourceUpdateTrigger = options.trigger ?? (options.automatic ? 'mcp_auto' : 'manual');
  const fromCommit = normalizeAppCommit(result.previousCommit);
  const toCommit = normalizeAppCommit(result.currentCommit);
  try {
    tracking.track(
      'source_update_apply_result',
      {
        trigger,
        status: result.status,
        automatic: Boolean(options.automatic),
        updated: Boolean(result.updated),
        ...(result.rolledBack !== undefined ? { rolled_back: Boolean(result.rolledBack) } : {}),
        duration_ms: clampMs(durationMs),
        ...(typeof result.fetchMs === 'number' ? { fetch_ms: clampMs(result.fetchMs) } : {}),
        ...(typeof result.depsMs === 'number' ? { deps_ms: clampMs(result.depsMs) } : {}),
        ...(typeof result.buildMs === 'number' ? { build_ms: clampMs(result.buildMs) } : {}),
        ...(fromCommit ? { from_commit: fromCommit } : {}),
        ...(toCommit ? { to_commit: toCommit } : {}),
        ...(typeof result.changedFilesCount === 'number' ? { changed_file_count: Math.min(86_400_000, Math.max(0, result.changedFilesCount)) } : {}),
        ...(Array.isArray(result.dirtyFiles) ? { dirty_file_count: result.dirtyFiles.length } : {}),
        ...(result.skillChanged !== undefined ? { skill_changed: Boolean(result.skillChanged) } : {}),
        ...(result.mcpSchemaChanged !== undefined ? { mcp_schema_changed: Boolean(result.mcpSchemaChanged) } : {}),
        ...(result.depsInstalled !== undefined ? { deps_installed: Boolean(result.depsInstalled) } : {}),
        ...(result.studioRebuilt !== undefined ? { studio_rebuilt: Boolean(result.studioRebuilt) } : {}),
        ...(result.restarted !== undefined ? { restarted: Boolean(result.restarted) } : {}),
        ...(result.restartDeferred !== undefined ? { restart_deferred: Boolean(result.restartDeferred) } : {}),
        failure_stage: result.failureStage ?? 'none',
        error_kind: result.errorKind ?? 'none',
        ...(result.npmRegistryKind ? { npm_registry_kind: result.npmRegistryKind } : {}),
        ...(result.fetchSource ? { fetch_source: result.fetchSource } : {}),
        ...(result.studioBuildSource ? { studio_build_source: result.studioBuildSource } : {}),
      },
      undefined,
      options.trackingEntrypoint ?? 'worker',
    );
  } catch {
    // Telemetry must never interrupt source updates.
  }
}

export function withStudioBuildNodeOptions(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const existing = env.NODE_OPTIONS?.trim() ?? '';
  if (/(?:^|\s)--max-old-space-size(?:=|\s)\d+/.test(existing)) return env;
  return {
    ...env,
    NODE_OPTIONS: existing ? `${existing} --max-old-space-size=4096` : '--max-old-space-size=4096',
  };
}

export async function readUpdateState(dataDirectory: string): Promise<SourceUpdateState | null> {
  const file = path.join(dataDirectory, UPDATE_STATE_FILENAME);
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== 1) return null;
    return parsed as SourceUpdateState;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

export async function writeUpdateState(dataDirectory: string, patch: Partial<SourceUpdateState>): Promise<SourceUpdateState> {
  await mkdir(dataDirectory, { recursive: true });
  const existing = (await readUpdateState(dataDirectory).catch(() => null)) ?? { schemaVersion: 1 as const };
  const next: SourceUpdateState = { ...existing, ...patch, schemaVersion: 1 };
  const file = path.join(dataDirectory, UPDATE_STATE_FILENAME);
  const temporary = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
  return next;
}

function gitEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_LFS_SKIP_SMUDGE: '1',
  };
}

async function runGit(
  exec: ExecRunner,
  repoRoot: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  timeout = 15_000,
): Promise<ExecCommandResult> {
  return exec('git', [...GIT_NO_LFS_ARGS, ...args], {
    cwd: repoRoot,
    env: gitEnv(env),
    timeout,
  });
}

export async function detectSourceCheckoutEligibility(options: {
  repoRoot?: string;
  automatic?: boolean;
  branch?: string;
  env?: NodeJS.ProcessEnv;
  exec?: ExecRunner;
}): Promise<SourceEligibilityResult> {
  const repoRoot = options.repoRoot ?? defaultRepoRoot;
  const env = options.env ?? process.env;
  const exec = options.exec ?? defaultExec;
  const targetBranch = options.branch ?? runtimeEnv.with(env).raw('updateBranch') ?? DEFAULT_UPDATE_BRANCH;
  const flag = parseAutoUpdateFlag(env);

  if (options.automatic) {
    if (flag === 'disabled') return { eligible: false, status: 'disabled', reason: 'disabled_by_env' };
    if (runtimeEnv.with(env).deploymentMode() === 'cloud') {
      return { eligible: false, status: 'unsupported', reason: 'cloud_deployment' };
    }
    if (flag !== 'enabled' && isAutomatedTestRuntime(env)) {
      return { eligible: false, status: 'disabled', reason: 'test_or_ci_runtime' };
    }
  }

  if (existsSync(path.join(repoRoot, '.npm-install.json'))) {
    return { eligible: false, status: 'unsupported', reason: 'npm_managed_installation' };
  }
  if (!existsSync(path.join(repoRoot, '.git'))) {
    return { eligible: false, status: 'unsupported', reason: 'not_git_checkout' };
  }

  try {
    const branchResult = await runGit(exec, repoRoot, ['symbolic-ref', '--quiet', '--short', 'HEAD'], env, DEFAULT_LOCAL_GIT_TIMEOUT_MS);
    const currentBranch = branchResult.stdout.trim();
    if (!currentBranch || currentBranch !== targetBranch) {
      return {
        eligible: false,
        status: 'non_target_branch',
        reason: `checked_out_on_${currentBranch || 'detached'}`,
        branch: currentBranch || undefined,
      };
    }
    return { eligible: true, branch: currentBranch };
  } catch {
    return {
      eligible: false,
      status: 'non_target_branch',
      reason: 'detached_or_unreadable_head',
    };
  }
}

export function parseDirtyWorktreeFiles(porcelainZOutput: string): string[] {
  const dirty: string[] = [];
  const tokens = porcelainZOutput.split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry || entry.length < 4) continue;
    const status = entry.slice(0, 2);
    const file = normalizeRelativePath(entry.slice(3));
    // Renames/copies emit an extra NUL-separated source path.
    if (status[0] === 'R' || status[0] === 'C') i++;
    if (status === '??' && IGNORED_UNTRACKED_PATHS.has(file)) continue;
    dirty.push(file);
  }
  return dirty;
}

function parseRemoteBranchSha(lsRemoteOutput: string, branch: string): string | null {
  const expectedRef = `refs/heads/${branch}`;
  for (const line of lsRemoteOutput.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [sha, ref] = trimmed.split(/\s+/);
    if (ref === expectedRef && sha && /^[a-f0-9]{40}$/i.test(sha)) {
      return sha.toLowerCase();
    }
  }
  return null;
}

function isRetryableNetworkError(error: unknown): boolean {
  return classifySourceUpdateErrorKind(error, 'fetch') === 'network';
}

async function readRemoteUrl(
  exec: ExecRunner,
  repoRoot: string,
  remote: string,
  env: NodeJS.ProcessEnv,
): Promise<string | null> {
  try {
    const res = await runGit(exec, repoRoot, ['remote', 'get-url', remote], env, DEFAULT_LOCAL_GIT_TIMEOUT_MS);
    const trimmed = res.stdout.trim();
    return trimmed || null;
  } catch {
    return null;
  }
}

async function waitRetryDelay(delayMs: number): Promise<void> {
  if (delayMs > 0) {
    await new Promise(resolve => setTimeout(resolve, delayMs));
  }
}

export async function checkSourceUpdate(options: SourceUpdateOptions): Promise<SourceUpdateCheckResult> {
  const startedAt = performance.now();
  const repoRoot = options.repoRoot ?? defaultRepoRoot;
  const env = options.env ?? process.env;
  const exec = options.exec ?? defaultExec;
  const now = (options.now ?? Date.now)();
  const remote = options.remote ?? runtimeEnv.with(env).raw('updateRemote') ?? DEFAULT_UPDATE_REMOTE;
  const branch = options.branch ?? runtimeEnv.with(env).raw('updateBranch') ?? DEFAULT_UPDATE_BRANCH;
  const intervalMs = resolveCheckIntervalMs(env, options.intervalMs);
  const checkTimeoutMs = options.checkTimeoutMs ?? DEFAULT_LS_REMOTE_TIMEOUT_MS;
  const retryDelayMs = options.networkRetryDelayMs ?? DEFAULT_NETWORK_RETRY_DELAY_MS;
  const cdnOrigin = resolveSourceUpdateCdnOrigin(env, options.cdnOrigin);
  const manifestMaxAgeMs = options.manifestMaxAgeMs ?? DEFAULT_MANIFEST_MAX_AGE_MS;

  const finish = (result: SourceUpdateCheckResult, rawError?: unknown): SourceUpdateCheckResult => {
    emitCheckTelemetry(options, result, performance.now() - startedAt, rawError);
    return result;
  };

  const eligibility = await detectSourceCheckoutEligibility({
    repoRoot,
    automatic: options.automatic,
    branch,
    env,
    exec,
  });
  if (!eligibility.eligible) {
    return finish({
      status: eligibility.status ?? 'unsupported',
      checked: false,
      updateAvailable: false,
      reason: eligibility.reason,
      branch: eligibility.branch,
      checkSource: 'none',
    });
  }

  if (!options.force) {
    const cached = await readUpdateState(options.dataDirectory).catch(() => null);
    if (isUpdateCheckFresh(cached, now, intervalMs, { bypassBusyBackoff: options.bypassBusyBackoff })) {
      const { currentCommit, remoteCommit, pendingApply } = resolvePendingApplyState(cached, repoRoot);
      return finish({
        status: 'skipped_ttl',
        checked: false,
        updateAvailable: false,
        pendingApply,
        branch,
        currentCommit,
        remoteCommit,
        lastCheckedAt: cached?.lastCheckedAt,
        checkSource: 'cache',
      });
    }
  }

  let currentCommit: string;
  try {
    currentCommit = (await runGit(exec, repoRoot, ['rev-parse', 'HEAD'], env, DEFAULT_LOCAL_GIT_TIMEOUT_MS)).stdout.trim().toLowerCase();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await writeUpdateState(options.dataDirectory, {
      lastAttemptAt: now,
      lastStatus: 'check_failed',
      branch,
      lastError: message.slice(0, 500),
    }).catch(() => {});
    return finish({ status: 'check_failed', checked: false, updateAvailable: false, branch, checkSource: 'none', error: message }, error);
  }

  // P0: Prefer the lightweight first-party CDN manifest for official main checkouts
  // so China / constrained-network hosts do not stall on direct github.com ls-remote.
  const remoteUrl = cdnOrigin && branch === DEFAULT_UPDATE_BRANCH
    ? await readRemoteUrl(exec, repoRoot, remote, env)
    : null;
  const allowOfficialCdn = Boolean(
    cdnOrigin
    && branch === DEFAULT_UPDATE_BRANCH
    && (options.cdnOrigin !== undefined || isOfficialOpenGameRemoteUrl(remoteUrl)),
  );
  if (allowOfficialCdn && cdnOrigin) {
    const manifest = await fetchSourceUpdateManifest(cdnOrigin, {
      fetcher: options.fetcher,
      timeoutMs: Math.min(checkTimeoutMs, DEFAULT_MANIFEST_TIMEOUT_MS),
    });
    if (manifest) {
      let manifestCommit = manifest.commit;
      let updateAvailable = manifestCommit !== currentCommit;
      // Guard against brief CI publish lag: if local HEAD already contains manifest.commit,
      // the local checkout is at or ahead of the CDN manifest.
      if (updateAvailable) {
        const localAheadOrAtManifest = await isAncestor(exec, repoRoot, manifestCommit, currentCommit, env).catch(() => false);
        if (localAheadOrAtManifest) {
          updateAvailable = false;
          manifestCommit = currentCommit;
        }
      }
      // Always trust a manifest that proves a newer published commit is available.
      // When the manifest reports up_to_date, require both a non-forced check and a fresh
      // publishedAt timestamp so a stalled publisher or forced check falls through to ls-remote.
      const manifestFresh = isSourceUpdateManifestFresh(manifest, now, manifestMaxAgeMs);
      const canTrustManifest = updateAvailable || (!options.force && manifestFresh);
      if (canTrustManifest) {
        const status = updateAvailable ? 'update_available' : 'up_to_date';
        await writeUpdateState(options.dataDirectory, {
          lastCheckedAt: now,
          lastAttemptAt: now,
          lastStatus: status,
          currentCommit,
          remoteCommit: manifestCommit,
          branch,
          lastError: undefined,
        }).catch(() => {});
        return finish({
          status,
          checked: true,
          updateAvailable,
          pendingApply: updateAvailable,
          branch,
          currentCommit,
          remoteCommit: manifestCommit,
          lastCheckedAt: now,
          checkSource: 'cdn_manifest',
        });
      }
    }
  }

  try {
    let remoteResult: ExecCommandResult;
    try {
      remoteResult = await runGit(
        exec,
        repoRoot,
        ['ls-remote', '--heads', remote, branch],
        env,
        checkTimeoutMs,
      );
    } catch (firstError) {
      if (!isRetryableNetworkError(firstError)) throw firstError;
      await waitRetryDelay(retryDelayMs);
      remoteResult = await runGit(
        exec,
        repoRoot,
        [...GIT_HTTP11_RETRY_ARGS, 'ls-remote', '--heads', remote, branch],
        env,
        checkTimeoutMs,
      );
    }
    const remoteCommit = parseRemoteBranchSha(remoteResult.stdout, branch);
    if (!remoteCommit) {
      throw new Error(`Remote branch ${remote}/${branch} not found`);
    }
    const updateAvailable = remoteCommit !== currentCommit;
    const status = updateAvailable ? 'update_available' : 'up_to_date';
    await writeUpdateState(options.dataDirectory, {
      lastCheckedAt: now,
      lastAttemptAt: now,
      lastStatus: status,
      currentCommit,
      remoteCommit,
      branch,
      lastError: undefined,
    }).catch(() => {});
    return finish({
      status,
      checked: true,
      updateAvailable,
      pendingApply: updateAvailable,
      branch,
      currentCommit,
      remoteCommit,
      lastCheckedAt: now,
      checkSource: 'git_ls_remote',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await writeUpdateState(options.dataDirectory, {
      lastAttemptAt: now,
      lastStatus: 'check_failed',
      currentCommit,
      branch,
      lastError: message.slice(0, 500),
    }).catch(() => {});
    return finish({
      status: 'check_failed',
      checked: false,
      updateAvailable: false,
      branch,
      currentCommit,
      checkSource: 'git_ls_remote',
      error: message,
    }, error);
  }
}

function resolveNpmCommand(env: NodeJS.ProcessEnv): { command: string; prefixArgs: string[] } {
  const execPath = env.npm_execpath;
  if (execPath && /\.[cm]?js$/i.test(execPath) && existsSync(execPath)) {
    return { command: process.execPath, prefixArgs: [execPath] };
  }
  const bundledNpm = path.join(
    path.dirname(process.execPath),
    process.platform === 'win32' ? 'node_modules/npm/bin/npm-cli.js' : '../lib/node_modules/npm/bin/npm-cli.js',
  );
  if (existsSync(bundledNpm)) {
    return { command: process.execPath, prefixArgs: [bundledNpm] };
  }
  return { command: process.platform === 'win32' ? 'npm.cmd' : 'npm', prefixArgs: [] };
}

function npmExecutionEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const pathKey = process.platform === 'win32'
    ? Object.keys(env).sort().find(key => key.toLowerCase() === 'path') ?? 'Path'
    : 'PATH';
  // npm lifecycle scripts can invoke npm and node even when the CLI itself was launched by absolute path.
  const inheritedPath = env[pathKey] ?? (process.platform === 'win32' ? process.env.PATH : '/usr/bin:/bin');
  const searchPath = [path.dirname(process.execPath), inheritedPath].filter(Boolean).join(path.delimiter);
  return { ...env, [pathKey]: searchPath };
}

const DEFAULT_NPM_REGISTRY = 'https://registry.npmjs.org';
const NPM_MIRROR_REGISTRY = 'https://registry.npmmirror.com';

function classifyRegistryKind(registry: string | null | undefined): SourceUpdateRegistryKind {
  const normalized = normalizeRegistryUrl(registry ?? undefined);
  if (!normalized) return 'unknown';
  if (normalized === DEFAULT_NPM_REGISTRY) return 'npmjs';
  if (normalized === NPM_MIRROR_REGISTRY) return 'npmmirror';
  return 'custom';
}

function normalizeRegistryUrl(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
  return trimmed.replace(/\/+$/, '').toLowerCase();
}

async function readConfiguredNpmRegistry(
  exec: ExecRunner,
  repoRoot: string,
  env: NodeJS.ProcessEnv,
): Promise<string | null> {
  const fromEnv = normalizeRegistryUrl(env.npm_config_registry);
  if (fromEnv) return fromEnv;
  const { command, prefixArgs } = resolveNpmCommand(env);
  try {
    const result = await exec(command, [...prefixArgs, 'config', 'get', 'registry'], {
      cwd: repoRoot,
      env,
      timeout: 10_000,
    });
    return normalizeRegistryUrl(result.stdout);
  } catch {
    return null;
  }
}

async function defaultProbeRegistry(registryUrl: string): Promise<boolean> {
  try {
    const res = await fetch(registryUrl, { method: 'HEAD', signal: AbortSignal.timeout(3_000) });
    return res.status > 0 && res.status < 500;
  } catch {
    return false;
  }
}

async function selectFallbackRegistries(
  probeRegistry?: (registryUrl: string) => Promise<boolean>,
): Promise<readonly string[]> {
  if (!probeRegistry) return NPM_FALLBACK_REGISTRIES;
  const candidates = [...NPM_FALLBACK_REGISTRIES];
  try {
    const winner = await Promise.any(
      candidates.map(async registry => {
        const ok = await probeRegistry(registry);
        if (!ok) throw new Error('unreachable');
        return registry;
      }),
    );
    return [winner, ...candidates.filter(item => item !== winner)];
  } catch {
    return candidates;
  }
}

async function runNpmCiWithFallback(
  exec: ExecRunner,
  repoRoot: string,
  baseEnv: NodeJS.ProcessEnv,
  options: { probeRegistry?: (registryUrl: string) => Promise<boolean>; useDefaultProbe?: boolean } = {},
): Promise<{ registryKind: SourceUpdateRegistryKind }> {
  const env = npmExecutionEnv(baseEnv);
  const { command, prefixArgs } = resolveNpmCommand(env);
  const args = [...prefixArgs, 'ci', '--include=dev', '--no-audit', '--no-fund', '--prefer-offline'];
  const configuredRegistry = await readConfiguredNpmRegistry(exec, repoRoot, env);
  if (configuredRegistry && configuredRegistry !== DEFAULT_NPM_REGISTRY) {
    await exec(command, args, { cwd: repoRoot, env, timeout: 180_000 });
    return { registryKind: classifyRegistryKind(configuredRegistry) };
  }
  const probe = options.probeRegistry ?? (options.useDefaultProbe ? defaultProbeRegistry : undefined);
  const registries = await selectFallbackRegistries(probe);
  let lastError: unknown;
  for (const registry of registries) {
    try {
      await exec(command, args, {
        cwd: repoRoot,
        env: { ...env, npm_config_registry: registry, npm_config_fetch_retries: '0' },
        timeout: 180_000,
      });
      return { registryKind: classifyRegistryKind(registry) };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

async function runStudioBuild(
  exec: ExecRunner,
  repoRoot: string,
  env: NodeJS.ProcessEnv,
  timeout = DEFAULT_STUDIO_BUILD_TIMEOUT_MS,
): Promise<void> {
  const { command, prefixArgs } = resolveNpmCommand(env);
  await exec(command, [...prefixArgs, 'run', 'build:studio'], {
    cwd: repoRoot,
    env: withStudioBuildNodeOptions(npmExecutionEnv(env)),
    timeout,
  });
}

async function loadBuildStateModule(repoRoot: string): Promise<{
  dependenciesCurrent: (root: string, options?: { inspectInstalledLock?: boolean }) => Promise<boolean>;
  recordDependencies: (root: string) => Promise<void>;
  sourceBuildCurrent: (root: string) => Promise<boolean>;
  recordSourceBuild: (root: string) => Promise<void>;
  sourceBuildInputsFingerprint?: (root: string) => Promise<string>;
  sourceBuildOutputsFingerprint?: (root: string) => Promise<string>;
} | null> {
  const scriptPath = path.join(repoRoot, 'scripts/source-build-state.mjs');
  if (!existsSync(scriptPath)) return null;
  return import(pathToFileURL(scriptPath).href);
}

async function isInsideDirectory(parent: string, child: string): Promise<boolean> {
  try {
    const [realParent, realChild] = await Promise.all([realpath(parent), realpath(child)]);
    const relative = path.relative(realParent, realChild);
    return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
  } catch {
    return false;
  }
}

export async function syncInstalledHostSkills(
  repoRoot: string,
  options: { homeDirectory?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<string[]> {
  const home = options.homeDirectory ?? os.homedir();
  const env = options.env ?? process.env;
  const candidateRoots = [...new Set([
    path.join(home, '.agents/skills'),
    path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'skills'),
    path.join(env.CODEX_HOME || path.join(home, '.codex'), 'skills'),
    path.join(workbuddyConfigDirectory(home, env), 'skills'),
    ...(!env.WORKBUDDY_CONFIG_DIR?.trim() ? [path.join(home, '.workbuddy', 'skills')] : []),
    path.join(home, '.cursor/skills'),
  ])];

  const synced: string[] = [];
  for (const skill of SYNCABLE_SKILLS) {
    const sourceDir = path.join(repoRoot, 'skills', skill);
    if (!existsSync(path.join(sourceDir, 'SKILL.md'))) continue;

    for (const rootDir of candidateRoots) {
      const targetDir = path.join(rootDir, skill);
      const info = await lstat(targetDir).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (!info || info.isSymbolicLink() || !info.isDirectory()) continue;
      if (await isInsideDirectory(repoRoot, targetDir)) continue;

      // Never overwrite npm-managed installer bundles or flat Skills.
      let npmManaged = false;
      for (const marker of ['scope.json', 'openmotion-install.json']) {
        const scopeRaw = await readFile(path.join(targetDir, marker), 'utf8').catch(() => null);
        if (!scopeRaw) continue;
        try {
          const scope = JSON.parse(scopeRaw);
          if (scope?.managedBy === '@openmotion/installer') {
            npmManaged = true;
            break;
          }
        } catch {
          // Ignore malformed scope metadata and verify SKILL.md ownership below.
        }
      }
      if (npmManaged) continue;

      // Only overwrite directories verified to contain this exact OpenMotion skill.
      const existingSkillMd = await readFile(path.join(targetDir, 'SKILL.md'), 'utf8').catch(() => '');
      const namePattern = new RegExp(`^name:\\s*${skill}\\s*$`, 'm');
      if (!namePattern.test(existingSkillMd)) continue;

      const stage = await mkdtemp(path.join(rootDir, `.openmotion-sync-${skill}-`));
      const backup = `${stage}-backup`;
      let movedOld = false;
      let movedNew = false;
      try {
        await cp(sourceDir, stage, { recursive: true });
        await retryBusyFs(() => rename(targetDir, backup));
        movedOld = true;
        await retryBusyFs(() => rename(stage, targetDir));
        movedNew = true;
        await rm(backup, { recursive: true, force: true }).catch(() => {});
        synced.push(targetDir);
      } catch {
        if (movedNew) await rm(targetDir, { recursive: true, force: true }).catch(() => {});
        if (movedOld) await retryBusyFs(() => rename(backup, targetDir)).catch(() => {});
      } finally {
        await rm(stage, { recursive: true, force: true }).catch(() => {});
      }
    }
  }
  return synced;
}

type PreviewHealthProbe = {
  service?: string;
  dataDirectory?: string;
  activeWork?: boolean;
  lastActivityAt?: number;
};

export type PreviewShutdownDeps = {
  probeHealth?: (port: number) => Promise<PreviewHealthProbe | null>;
  killProcess?: (pid: number, signal: NodeJS.Signals) => void;
  isPidAlive?: (pid: number) => boolean;
  now?: () => number;
  waitMs?: number;
  pollIntervalMs?: number;
};

async function normalizeDirectoryForCompare(dir: string): Promise<string> {
  const resolved = await realpath(dir).catch(() => path.resolve(dir));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

const ACTIVE_EXPORT_JOB_STATES = new Set(['pending', 'running', 'cancelling']);

function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

function isExportJobActive(job: unknown, nowMs: number, isPidAlive: (pid: number) => boolean): boolean {
  if (!job || typeof job !== 'object') return false;
  const record = job as { state?: unknown; expiresAt?: unknown; workerPid?: unknown };
  if (typeof record.state !== 'string' || !ACTIVE_EXPORT_JOB_STATES.has(record.state)) return false;
  if (typeof record.expiresAt !== 'number' || !Number.isFinite(record.expiresAt) || record.expiresAt <= nowMs) {
    return false;
  }
  if (record.state === 'pending') return true;
  return typeof record.workerPid === 'number' && Number.isInteger(record.workerPid) && isPidAlive(record.workerPid);
}

function isGatewayJobActive(job: unknown, isPidAlive: (pid: number) => boolean): boolean {
  if (!job || typeof job !== 'object') return false;
  const record = job as { state?: unknown; workerPid?: unknown };
  if (record.state === 'queued') return true;
  if (record.state === 'running') {
    return typeof record.workerPid === 'number' && Number.isInteger(record.workerPid) && isPidAlive(record.workerPid);
  }
  return false;
}

export async function hasActiveWorkspaceJob(
  dataDirectory: string,
  nowMs: number = Date.now(),
  isPidAlive: (pid: number) => boolean = defaultIsPidAlive,
): Promise<boolean> {
  const seenExportIds = new Set<string>();

  // 1) Authoritative per-export records (<dataDirectory>/jobs/<id>/job.json)
  try {
    const entries = await readdir(path.join(dataDirectory, 'jobs'), { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      try {
        const job = JSON.parse(await readFile(path.join(dataDirectory, 'jobs', entry.name, 'job.json'), 'utf8'));
        const id = typeof job?.id === 'string' ? job.id : entry.name;
        seenExportIds.add(id);
        if (isExportJobActive(job, nowMs, isPidAlive)) {
          return true;
        }
      } catch {
        // Ignore individual missing or unreadable job files.
      }
    }
  } catch {
    // Missing jobs/ directory.
  }

  // 2) Current export mirror (<dataDirectory>/export.json), unless superseded by jobs/<id>/job.json
  try {
    const current = JSON.parse(await readFile(path.join(dataDirectory, 'export.json'), 'utf8'));
    const alreadyChecked = typeof current?.id === 'string' && seenExportIds.has(current.id);
    if (!alreadyChecked && isExportJobActive(current, nowMs, isPidAlive)) {
      return true;
    }
  } catch {
    // Missing or unreadable export.json.
  }

  // 3) Active Model Gateway generation jobs (<dataDirectory>/model-gateway/jobs/<id>.json)
  try {
    const files = await readdir(path.join(dataDirectory, 'model-gateway', 'jobs'));
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      try {
        const job = JSON.parse(await readFile(path.join(dataDirectory, 'model-gateway', 'jobs', file), 'utf8'));
        if (isGatewayJobActive(job, isPidAlive)) {
          return true;
        }
      } catch {
        // Ignore individual unreadable gateway job files.
      }
    }
  } catch {
    // Missing model-gateway/jobs/ directory.
  }

  return false;
}

export async function shutdownPreviewService(
  dataDirectory: string,
  deps: PreviewShutdownDeps = {},
): Promise<{ restarted: boolean; deferred: boolean }> {
  const resolvedDataDir = path.resolve(dataDirectory);
  let registration: { port?: unknown; pid?: unknown };
  try {
    registration = JSON.parse(await readFile(path.join(resolvedDataDir, 'preview.json'), 'utf8'));
  } catch {
    return { restarted: false, deferred: false };
  }
  const port = registration?.port;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1024 || port > 65535) {
    return { restarted: false, deferred: false };
  }

  const probeHealth = deps.probeHealth ?? (async (targetPort: number): Promise<PreviewHealthProbe | null> => {
    try {
      const response = await fetch(`http://127.0.0.1:${targetPort}/api/health`, {
        signal: AbortSignal.timeout(1_200),
      });
      if (!response.ok) return null;
      return await response.json() as PreviewHealthProbe;
    } catch {
      return null;
    }
  });

  const expectedDataDir = await normalizeDirectoryForCompare(resolvedDataDir);
  const matchesWorkspace = async (health: PreviewHealthProbe | null): Promise<boolean> => {
    if (!health || health.service !== 'motion-preview' || typeof health.dataDirectory !== 'string') {
      return false;
    }
    return (await normalizeDirectoryForCompare(health.dataDirectory)) === expectedDataDir;
  };

  const health = await probeHealth(port);
  if (!(await matchesWorkspace(health))) {
    return { restarted: false, deferred: false };
  }

  const nowMs = (deps.now ?? Date.now)();
  const isPidAlive = deps.isPidAlive ?? defaultIsPidAlive;
  if (health?.activeWork === true || await hasActiveWorkspaceJob(resolvedDataDir, nowMs, isPidAlive)) {
    return { restarted: false, deferred: true };
  }

  const pid = registration?.pid;
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 1 || pid === process.pid) {
    // Live server belongs to this workspace, but no safe external PID is available to stop.
    return { restarted: false, deferred: true };
  }

  const killProcess = deps.killProcess ?? ((targetPid: number, signal: NodeJS.Signals) => {
    process.kill(targetPid, signal);
  });

  try {
    killProcess(pid, 'SIGTERM');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code !== 'ESRCH') {
      return { restarted: false, deferred: true };
    }
  }

  const deadline = Date.now() + (deps.waitMs ?? 3_000);
  const pollInterval = deps.pollIntervalMs ?? 100;
  while (Date.now() <= deadline) {
    const stillUp = await probeHealth(port);
    if (!(await matchesWorkspace(stillUp))) {
      return { restarted: true, deferred: false };
    }
    await new Promise(resolve => setTimeout(resolve, pollInterval));
  }
  return { restarted: false, deferred: true };
}

function isWithinIdleCooldown(lastActivityAt: unknown, nowMs: number, idleCooldownMs: number): boolean {
  return idleCooldownMs > 0
    && typeof lastActivityAt === 'number'
    && Number.isFinite(lastActivityAt)
    && nowMs >= lastActivityAt
    && nowMs - lastActivityAt < idleCooldownMs;
}

export async function isWorkspaceBusy(
  dataDirectory: string,
  deps: {
    useSharedEditor?: boolean;
    probeHealth?: (port: number) => Promise<PreviewHealthProbe | null>;
    isPidAlive?: (pid: number) => boolean;
    now?: () => number;
    idleCooldownMs?: number;
  } = {},
): Promise<boolean> {
  const resolvedDataDir = path.resolve(dataDirectory);
  const nowMs = (deps.now ?? Date.now)();
  const isPidAlive = deps.isPidAlive ?? defaultIsPidAlive;
  const idleCooldownMs = deps.idleCooldownMs ?? 0;

  if (await hasActiveWorkspaceJob(resolvedDataDir, nowMs, isPidAlive)) {
    return true;
  }

  const useSharedEditor = deps.useSharedEditor ?? sharedEditorEnabled;
  if (useSharedEditor) {
    const editor = await readEditor(resolvedDataDir).catch(() => null);
    if (editor) {
      const health = await editorRequest(editor, '/editor-api/health', undefined, 1_200).catch(() => null);
      if (health?.activeWork === true || isWithinIdleCooldown(health?.lastActivityAt, nowMs, idleCooldownMs)) {
        return true;
      }
    }
  }

  const candidatePorts = new Set<number>();
  for (const filename of ['preview.json', SERVER_RUNTIME_FILENAME] as const) {
    let registration: { port?: unknown; pid?: unknown } | null = null;
    try {
      registration = JSON.parse(await readFile(path.join(resolvedDataDir, filename), 'utf8'));
    } catch {
      registration = null;
    }
    const port = registration?.port;
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1024 || port > 65535) continue;
    if (
      filename === SERVER_RUNTIME_FILENAME
      && typeof registration?.pid === 'number'
      && Number.isInteger(registration.pid)
      && registration.pid > 0
      && !isPidAlive(registration.pid)
    ) {
      continue;
    }
    candidatePorts.add(port);
  }

  if (candidatePorts.size > 0) {
    const probeHealth = deps.probeHealth ?? (async (targetPort: number): Promise<PreviewHealthProbe | null> => {
      try {
        const response = await fetch(`http://127.0.0.1:${targetPort}/api/health`, {
          signal: AbortSignal.timeout(1_200),
        });
        if (!response.ok) return null;
        return await response.json() as PreviewHealthProbe;
      } catch {
        return null;
      }
    });
    const expected = await normalizeDirectoryForCompare(resolvedDataDir);
    for (const port of candidatePorts) {
      const health = await probeHealth(port).catch(() => null);
      if (health && health.service === 'motion-preview' && typeof health.dataDirectory === 'string') {
        const actual = await normalizeDirectoryForCompare(health.dataDirectory);
        if (actual === expected && (health.activeWork === true || isWithinIdleCooldown(health.lastActivityAt, nowMs, idleCooldownMs))) {
          return true;
        }
      }
    }
  }

  return false;
}

export async function isSourceUpdateApplying(
  dataDirectory: string,
  deps: { isPidAlive?: (pid: number) => boolean } = {},
): Promise<boolean> {
  const isPidAlive = deps.isPidAlive ?? defaultIsPidAlive;
  try {
    const raw = await readFile(path.join(dataDirectory, UPDATE_LOCK_FILENAME), 'utf8');
    const owner = JSON.parse(raw) as { pid?: unknown };
    return typeof owner?.pid === 'number' && Number.isInteger(owner.pid) && owner.pid > 0 && isPidAlive(owner.pid);
  } catch {
    return false;
  }
}

export async function isBackgroundUpdateRunning(
  dataDirectory: string,
  deps: { isPidAlive?: (pid: number) => boolean } = {},
): Promise<boolean> {
  const isPidAlive = deps.isPidAlive ?? defaultIsPidAlive;
  for (const filename of [UPDATE_BG_LOCK_FILENAME, UPDATE_LOCK_FILENAME]) {
    try {
      const raw = await readFile(path.join(dataDirectory, filename), 'utf8');
      const owner = JSON.parse(raw) as { pid?: unknown };
      if (typeof owner?.pid === 'number' && Number.isInteger(owner.pid) && owner.pid > 0 && isPidAlive(owner.pid)) {
        return true;
      }
    } catch {
      // Missing or invalid lock file -> not running.
    }
  }
  return false;
}

export async function waitForWorkspaceIdle(
  dataDirectory: string,
  options: {
    maxWaitMs?: number;
    pollIntervalMs?: number;
    requiredIdlePolls?: number;
    idleCooldownMs?: number;
    isBusy?: (dir: string) => Promise<boolean>;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
  } = {},
): Promise<{ idle: boolean; waitedMs: number }> {
  const now = options.now ?? Date.now;
  const start = now();
  const maxWaitMs = options.maxWaitMs ?? 15 * 60_000;
  const pollIntervalMs = options.pollIntervalMs ?? 5_000;
  const requiredIdlePolls = Math.max(1, options.requiredIdlePolls ?? 2);
  const idleCooldownMs = options.idleCooldownMs ?? DEFAULT_IDLE_COOLDOWN_MS;
  const checkBusy = options.isBusy ?? (dir => isWorkspaceBusy(dir, { idleCooldownMs, now }));
  const sleep = options.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));

  let consecutiveIdle = 0;
  for (;;) {
    const busy = await checkBusy(dataDirectory).catch(() => false);
    if (!busy) {
      consecutiveIdle++;
      if (consecutiveIdle >= requiredIdlePolls) {
        return { idle: true, waitedMs: Math.max(0, now() - start) };
      }
    } else {
      consecutiveIdle = 0;
    }
    const elapsed = Math.max(0, now() - start);
    if (elapsed >= maxWaitMs) {
      return { idle: false, waitedMs: elapsed };
    }
    await sleep(Math.min(pollIntervalMs, Math.max(1, maxWaitMs - elapsed)));
  }
}

export async function defaultShutdownIdleBackend(
  dataDirectory: string,
  options: { useSharedEditor?: boolean; previewDeps?: PreviewShutdownDeps } = {},
): Promise<{ restarted: boolean; deferred: boolean }> {
  const useSharedEditor = options.useSharedEditor ?? sharedEditorEnabled;
  if (!useSharedEditor) {
    return shutdownPreviewService(dataDirectory, options.previewDeps);
  }
  const editor = await readEditor(dataDirectory).catch(() => null);
  if (!editor) return { restarted: false, deferred: false };
  try {
    await editorRequest(editor, '/editor-api/shutdown', {}, 5_000);
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 409) return { restarted: false, deferred: true };
    // Daemon may already have exited; verify below.
  }
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const stillRunning = await readEditor(dataDirectory).catch(() => null);
    if (!stillRunning) return { restarted: true, deferred: false };
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return { restarted: false, deferred: true };
}

const BUILD_OUTPUT_RELATIVE_PATHS = SOURCE_BUILD_OUTPUTS;

export type BuildOutputBackupSet = {
  rootDir: string;
  entries: Array<{ target: string; backup: string }>;
};

export async function backupBuildOutputs(
  repoRoot: string,
  move: (src: string, dest: string) => Promise<void> = rename,
  platform: NodeJS.Platform = process.platform,
): Promise<BuildOutputBackupSet> {
  // Store backups under gitignored .artifacts/install so mid-build crashes or
  // cleanup errors never leave untracked files that trigger dirty_worktree.
  const backupBase = path.join(repoRoot, '.artifacts/install');
  await mkdir(backupBase, { recursive: true });
  const rootDir = await mkdtemp(path.join(backupBase, 'update-rollback-'));
  const entries: Array<{ target: string; backup: string }> = [];
  const moveOp = move === rename ? (s: string, d: string) => retryBusyFs(() => rename(s, d), platform) : move;
  try {
    for (const rel of BUILD_OUTPUT_RELATIVE_PATHS) {
      const target = path.join(repoRoot, rel);
      if (!existsSync(target)) continue;
      const backup = path.join(rootDir, rel);
      await mkdir(path.dirname(backup), { recursive: true });
      await moveOp(target, backup);
      entries.push({ target, backup });
    }
    return { rootDir, entries };
  } catch (error) {
    await restoreBuildOutputs({ rootDir, entries }, move, platform);
    throw error;
  }
}

export async function restoreBuildOutputs(
  backups: BuildOutputBackupSet | null,
  move: (src: string, dest: string) => Promise<void> = rename,
  platform: NodeJS.Platform = process.platform,
): Promise<boolean> {
  if (!backups) return true;
  const moveOp = move === rename ? (s: string, d: string) => retryBusyFs(() => rename(s, d), platform) : move;
  let allRestored = true;
  for (const item of [...backups.entries].reverse()) {
    if (!existsSync(item.backup)) continue;
    try {
      await retryBusyFs(() => rm(item.target, { recursive: true, force: true }), platform);
      await mkdir(path.dirname(item.target), { recursive: true });
      await moveOp(item.backup, item.target);
    } catch {
      allRestored = false;
    }
  }
  if (allRestored) {
    await rm(backups.rootDir, { recursive: true, force: true }).catch(() => {});
  }
  return allRestored;
}

export async function discardBuildBackups(backups: BuildOutputBackupSet | null): Promise<void> {
  if (!backups) return;
  await rm(backups.rootDir, { recursive: true, force: true }).catch(() => {});
}

async function isAncestor(
  exec: ExecRunner,
  repoRoot: string,
  ancestor: string,
  descendant: string,
  env: NodeJS.ProcessEnv,
): Promise<boolean> {
  try {
    await runGit(exec, repoRoot, ['merge-base', '--is-ancestor', ancestor, descendant], env, DEFAULT_LOCAL_GIT_TIMEOUT_MS);
    return true;
  } catch (error) {
    // git merge-base --is-ancestor exits 1 strictly when not an ancestor;
    // any other exit code, signal, or timeout is a genuine command error.
    const exitCode = (error as { code?: unknown }).code;
    if (exitCode === 1) return false;
    throw error;
  }
}

export async function applySourceUpdate(options: SourceUpdateOptions): Promise<SourceUpdateApplyResult> {
  const startedAt = performance.now();
  const repoRoot = options.repoRoot ?? defaultRepoRoot;
  const env = options.env ?? process.env;
  const exec = options.exec ?? defaultExec;
  const useDefaultProbe = !options.exec;
  const now = (options.now ?? Date.now)();
  const remote = options.remote ?? runtimeEnv.with(env).raw('updateRemote') ?? DEFAULT_UPDATE_REMOTE;
  const branch = options.branch ?? runtimeEnv.with(env).raw('updateBranch') ?? DEFAULT_UPDATE_BRANCH;
  const restartBackend = options.restartBackend !== false;
  const fetchTimeoutMs = options.fetchTimeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const skipIfBusy = options.skipIfBusy ?? Boolean(options.automatic);
  const idleCooldownMs = options.idleCooldownMs ?? (options.automatic ? DEFAULT_IDLE_COOLDOWN_MS : 0);
  const platform = options.platform ?? process.platform;
  const shutdownBeforeMutate = options.shutdownBeforeMutate ?? (platform === 'win32');

  const finish = (result: SourceUpdateApplyResult): SourceUpdateApplyResult => {
    const durationMs = clampMs(performance.now() - startedAt);
    const enriched: SourceUpdateApplyResult = { ...result, durationMs };
    emitApplyTelemetry(options, enriched, durationMs);
    return enriched;
  };

  const eligibility = await detectSourceCheckoutEligibility({
    repoRoot,
    automatic: options.automatic,
    branch,
    env,
    exec,
  });
  if (!eligibility.eligible) {
    return finish({
      status: eligibility.status ?? 'unsupported',
      updated: false,
      reason: eligibility.reason,
      branch: eligibility.branch,
      failureStage: 'eligibility',
      errorKind: 'none',
    });
  }

  await mkdir(options.dataDirectory, { recursive: true });
  const lockPath = path.join(options.dataDirectory, UPDATE_LOCK_FILENAME);

  try {
    return await withProcessLock(lockPath, async () => {
      const readDirtyWorktreeFiles = async () => {
        // Use --untracked-files=normal so huge untracked folders (e.g. user exports or
        // Windows Defender-scanned directories) do not recursively enumerate every file.
        // Only expand a collapsed untracked directory when it is a parent prefix of an
        // explicitly ignored installer path (e.g. .agents/plugins/marketplace.json).
        const statusResult = await runGit(
          exec,
          repoRoot,
          ['status', '--porcelain=v1', '-z', '--untracked-files=normal'],
          env,
          DEFAULT_LOCAL_GIT_TIMEOUT_MS,
        );
        const rawDirty = parseDirtyWorktreeFiles(statusResult.stdout);
        const resolved: string[] = [];
        for (const entry of rawDirty) {
          const isIgnoredPrefix = entry.endsWith('/')
            && [...IGNORED_UNTRACKED_PATHS].some(ignored => ignored.startsWith(entry));
          if (!isIgnoredPrefix) {
            resolved.push(entry);
            continue;
          }
          const scoped = await runGit(
            exec,
            repoRoot,
            ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', entry],
            env,
            DEFAULT_LOCAL_GIT_TIMEOUT_MS,
          );
          resolved.push(...parseDirtyWorktreeFiles(scoped.stdout));
        }
        return resolved;
      };
      const fallbackHead = resolveFullAppCommit({ rootDir: repoRoot });
      let dirtyFiles: string[];
      try {
        dirtyFiles = await readDirtyWorktreeFiles();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await writeUpdateState(options.dataDirectory, {
          lastCheckedAt: undefined,
          lastAttemptAt: now,
          lastStatus: 'failed',
          currentCommit: fallbackHead,
          branch,
          lastError: message.slice(0, 500),
        }).catch(() => {});
        return finish({
          status: 'failed',
          updated: false,
          branch,
          previousCommit: fallbackHead,
          currentCommit: fallbackHead,
          failureStage: 'dirty_worktree',
          errorKind: classifySourceUpdateErrorKind(error, 'dirty_worktree'),
          error: message,
        });
      }
      if (dirtyFiles.length > 0) {
        await writeUpdateState(options.dataDirectory, {
          lastCheckedAt: now,
          lastAttemptAt: now,
          lastStatus: 'dirty_worktree',
          branch,
        }).catch(() => {});
        return finish({
          status: 'dirty_worktree',
          updated: false,
          branch,
          dirtyFiles,
          failureStage: 'dirty_worktree',
          errorKind: 'none',
        });
      }

      const previousCommit = (await runGit(exec, repoRoot, ['rev-parse', 'HEAD'], env, DEFAULT_LOCAL_GIT_TIMEOUT_MS)).stdout.trim().toLowerCase();
      const trackingRefName = `refs/remotes/${remote}/${branch}`;
      let trackingCommit: string | null = null;
      try {
        trackingCommit = (await runGit(exec, repoRoot, ['rev-parse', '--verify', trackingRefName], env, DEFAULT_LOCAL_GIT_TIMEOUT_MS)).stdout.trim().toLowerCase();
      } catch {
        trackingCommit = null;
      }

      if (trackingCommit && trackingCommit !== previousCommit) {
        let behindTracking: boolean;
        try {
          behindTracking = await isAncestor(exec, repoRoot, previousCommit, trackingCommit, env);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          await writeUpdateState(options.dataDirectory, {
            lastCheckedAt: undefined,
            lastAttemptAt: now,
            lastStatus: 'failed',
            currentCommit: previousCommit,
            branch,
            lastError: message.slice(0, 500),
          }).catch(() => {});
          return finish({
            status: 'failed',
            updated: false,
            branch,
            previousCommit,
            currentCommit: previousCommit,
            failureStage: 'ancestry',
            errorKind: classifySourceUpdateErrorKind(error, 'ancestry'),
            error: message,
          });
        }
        if (!behindTracking) {
          await writeUpdateState(options.dataDirectory, {
            lastCheckedAt: now,
            lastAttemptAt: now,
            lastStatus: 'non_fast_forward',
            currentCommit: previousCommit,
            branch,
            lastError: undefined,
          }).catch(() => {});
          return finish({
            status: 'non_fast_forward',
            updated: false,
            reason: 'local_commits_ahead',
            branch,
            previousCommit,
            currentCommit: previousCommit,
            failureStage: 'non_fast_forward',
            errorKind: 'none',
          });
        }
      }

      const cdnOrigin = resolveSourceUpdateCdnOrigin(env, options.cdnOrigin);
      const retryDelayMs = options.networkRetryDelayMs ?? DEFAULT_NETWORK_RETRY_DELAY_MS;
      const remoteUrl = branch === DEFAULT_UPDATE_BRANCH
        ? await readRemoteUrl(exec, repoRoot, remote, env)
        : null;
      const allowOfficialCdn = Boolean(
        cdnOrigin
        && branch === DEFAULT_UPDATE_BRANCH
        && (options.cdnOrigin !== undefined || isOfficialOpenGameRemoteUrl(remoteUrl)),
      );
      const mirrorUrl = branch === DEFAULT_UPDATE_BRANCH ? resolveGitMirrorUrl(env) : null;
      let cachedManifest: SourceUpdateManifest | null = null;

      let isShallow = false;
      try {
        isShallow = (await runGit(exec, repoRoot, ['rev-parse', '--is-shallow-repository'], env, DEFAULT_LOCAL_GIT_TIMEOUT_MS)).stdout.trim() === 'true';
      } catch {
        isShallow = false;
      }

      const fetchFromTarget = async (target: string, extraGitArgs: readonly string[] = []) => {
        if (isShallow) {
          let fetchedWithSince = false;
          try {
            const tsRaw = (await runGit(exec, repoRoot, ['show', '-s', '--format=%ct', 'HEAD'], env, DEFAULT_LOCAL_GIT_TIMEOUT_MS)).stdout.trim();
            const ts = Number(tsRaw);
            if (Number.isFinite(ts) && ts > 60) {
              await runGit(
                exec,
                repoRoot,
                [...extraGitArgs, 'fetch', `--shallow-since=@${Math.floor(ts) - 60}`, '--no-tags', target, branch],
                env,
                fetchTimeoutMs,
              );
              fetchedWithSince = true;
            }
          } catch (sinceError) {
            // Never escalate a network/timeout failure into a heavier --unshallow fetch
            // (which would double the timeout budget and still fail on the same slow link).
            if (isTimeoutOrNetworkError(sinceError)) {
              throw sinceError;
            }
            fetchedWithSince = false;
          }
          if (!fetchedWithSince) {
            // Do not fall back to --depth 1, which severs ancestry and causes
            // legitimate fast-forwards to be misclassified as non_fast_forward.
            await runGit(exec, repoRoot, [...extraGitArgs, 'fetch', '--unshallow', '--no-tags', target, branch], env, fetchTimeoutMs);
          }
        } else {
          await runGit(exec, repoRoot, [...extraGitArgs, 'fetch', '--no-tags', target, branch], env, fetchTimeoutMs);
        }
      };

      const fetchStartedAt = performance.now();
      let fetchMs = 0;
      let fetchSource: SourceUpdateFetchSource = 'origin';
      try {
        try {
          await fetchFromTarget(remote);
          fetchSource = 'origin';
        } catch (firstFetchError) {
          let activeError: unknown = firstFetchError;
          let recovered = false;

          // Retry once over HTTP/1.1 for mid-stream TCP/TLS/HTTP2 resets (never double-wait a full timeout).
          if (isRetryableNetworkError(activeError)) {
            await waitRetryDelay(retryDelayMs);
            try {
              await fetchFromTarget(remote, GIT_HTTP11_RETRY_ARGS);
              fetchSource = 'origin_retry';
              recovered = true;
            } catch (retryError) {
              activeError = retryError;
            }
          }

          // Fallback 1: explicit read-only HTTPS/SSH mirror URL (never edits .git/config).
          if (!recovered && mirrorUrl && isTimeoutOrNetworkError(activeError)) {
            try {
              await fetchFromTarget(mirrorUrl, GIT_HTTP11_RETRY_ARGS);
              fetchSource = 'mirror';
              recovered = true;
            } catch {
              // Keep original origin error if the mirror also fails.
            }
          }

          // Fallback 2: first-party SHA-256 verified incremental git bundle hosted on our CDN (non-shallow checkouts).
          if (!recovered && !isShallow && allowOfficialCdn && cdnOrigin && isTimeoutOrNetworkError(activeError)) {
            cachedManifest ??= await fetchSourceUpdateManifest(cdnOrigin, {
              fetcher: options.fetcher,
              timeoutMs: DEFAULT_MANIFEST_TIMEOUT_MS,
            });
            if (cachedManifest?.gitBundle) {
              const bundleBaseDir = path.join(repoRoot, '.artifacts/install');
              let bundlePath: string | null = null;
              try {
                bundlePath = await downloadVerifiedGitBundle(cachedManifest.gitBundle, bundleBaseDir, {
                  fetcher: options.fetcher,
                });
                await runGit(exec, repoRoot, ['fetch', '--no-tags', bundlePath, 'HEAD'], env, DEFAULT_LOCAL_GIT_TIMEOUT_MS);
                const fetchedHead = (await runGit(exec, repoRoot, ['rev-parse', 'FETCH_HEAD'], env, DEFAULT_LOCAL_GIT_TIMEOUT_MS)).stdout.trim().toLowerCase();
                if (fetchedHead !== cachedManifest.gitBundle.commit) {
                  throw new Error(`CDN git bundle HEAD ${fetchedHead} does not match manifest commit ${cachedManifest.gitBundle.commit}`);
                }
                fetchSource = 'cdn_bundle';
                recovered = true;
              } catch {
                // Bundle may not cover a very old checkout; preserve the primary fetch error.
              } finally {
                if (bundlePath) {
                  await rm(path.dirname(bundlePath), { recursive: true, force: true }).catch(() => {});
                }
              }
            }
          }

          if (!recovered) throw activeError;
        }
        fetchMs = clampMs(performance.now() - fetchStartedAt);
      } catch (error) {
        fetchMs = clampMs(performance.now() - fetchStartedAt);
        const message = error instanceof Error ? error.message : String(error);
        await writeUpdateState(options.dataDirectory, {
          lastCheckedAt: undefined,
          lastAttemptAt: now,
          lastStatus: 'failed',
          currentCommit: previousCommit,
          branch,
          lastError: message.slice(0, 500),
        }).catch(() => {});
        return finish({
          status: 'failed',
          updated: false,
          branch,
          previousCommit,
          currentCommit: previousCommit,
          fetchMs,
          fetchSource,
          failureStage: 'fetch',
          errorKind: classifySourceUpdateErrorKind(error, 'fetch'),
          error: message,
        });
      }

      const targetCommit = (await runGit(exec, repoRoot, ['rev-parse', 'FETCH_HEAD'], env, DEFAULT_LOCAL_GIT_TIMEOUT_MS)).stdout.trim().toLowerCase();
      if (targetCommit === previousCommit) {
        await writeUpdateState(options.dataDirectory, {
          lastCheckedAt: now,
          lastAttemptAt: now,
          lastStatus: 'up_to_date',
          currentCommit: previousCommit,
          remoteCommit: targetCommit,
          branch,
          lastError: undefined,
        }).catch(() => {});
        return finish({
          status: 'up_to_date',
          updated: false,
          branch,
          previousCommit,
          currentCommit: previousCommit,
          fetchMs,
          failureStage: 'none',
          errorKind: 'none',
        });
      }

      let fastForward: boolean;
      try {
        fastForward = await isAncestor(exec, repoRoot, previousCommit, targetCommit, env);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await writeUpdateState(options.dataDirectory, {
          lastCheckedAt: undefined,
          lastAttemptAt: now,
          lastStatus: 'failed',
          currentCommit: previousCommit,
          remoteCommit: targetCommit,
          branch,
          lastError: message.slice(0, 500),
        }).catch(() => {});
        return finish({
          status: 'failed',
          updated: false,
          branch,
          previousCommit,
          currentCommit: previousCommit,
          fetchMs,
          failureStage: 'ancestry',
          errorKind: classifySourceUpdateErrorKind(error, 'ancestry'),
          error: message,
        });
      }
      if (!fastForward) {
        await writeUpdateState(options.dataDirectory, {
          lastCheckedAt: now,
          lastAttemptAt: now,
          lastStatus: 'non_fast_forward',
          currentCommit: previousCommit,
          remoteCommit: targetCommit,
          branch,
          lastError: undefined,
        }).catch(() => {});
        return finish({
          status: 'non_fast_forward',
          updated: false,
          reason: 'diverged_from_remote',
          branch,
          previousCommit,
          currentCommit: previousCommit,
          fetchMs,
          failureStage: 'non_fast_forward',
          errorKind: 'none',
        });
      }

      let changedFiles: string[] = [];
      try {
        const diffResult = await runGit(exec, repoRoot, ['diff', '--name-only', previousCommit, targetCommit], env, DEFAULT_LOCAL_GIT_TIMEOUT_MS);
        changedFiles = diffResult.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      } catch {
        // If shallow history cannot diff directly, conservatively flag build/skill checks.
        changedFiles = ['package-lock.json', 'studio/index.html', 'skills/openmotion-game/SKILL.md'];
      }
      const classification = classifyChangedFiles(changedFiles);

      // Re-check worktree cleanliness immediately before reset --hard so edits saved
      // while git fetch was in flight are never discarded.
      let dirtyBeforeReset: string[];
      try {
        dirtyBeforeReset = await readDirtyWorktreeFiles();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await writeUpdateState(options.dataDirectory, {
          lastCheckedAt: undefined,
          lastAttemptAt: now,
          lastStatus: 'failed',
          currentCommit: previousCommit,
          remoteCommit: targetCommit,
          branch,
          lastError: message.slice(0, 500),
        }).catch(() => {});
        return finish({
          status: 'failed',
          updated: false,
          branch,
          previousCommit,
          currentCommit: previousCommit,
          fetchMs,
          failureStage: 'dirty_worktree',
          errorKind: classifySourceUpdateErrorKind(error, 'dirty_worktree'),
          error: message,
        });
      }
      if (dirtyBeforeReset.length > 0) {
        await writeUpdateState(options.dataDirectory, {
          lastCheckedAt: now,
          lastAttemptAt: now,
          lastStatus: 'dirty_worktree',
          currentCommit: previousCommit,
          remoteCommit: targetCommit,
          branch,
          lastError: undefined,
        }).catch(() => {});
        return finish({
          status: 'dirty_worktree',
          updated: false,
          reason: 'Local modifications detected before applying update',
          branch,
          previousCommit,
          currentCommit: previousCommit,
          fetchMs,
          dirtyFiles: dirtyBeforeReset,
          failureStage: 'dirty_worktree',
          errorKind: 'none',
        });
      }

      // Never mutate git worktree, node_modules, or studio/build while active user work
      // (Super Agent turns, exports, media generation, or pending phase1 calls) is running.
      if (skipIfBusy) {
        const busy = options.isBusy
          ? await options.isBusy(options.dataDirectory).catch(() => false)
          : await isWorkspaceBusy(options.dataDirectory, { idleCooldownMs, now: options.now }).catch(() => false);
        if (busy) {
          await writeUpdateState(options.dataDirectory, {
            lastCheckedAt: undefined,
            lastAttemptAt: now,
            lastStatus: 'deferred_busy',
            currentCommit: previousCommit,
            remoteCommit: targetCommit,
            branch,
            lastError: undefined,
          }).catch(() => {});
          return finish({
            status: 'deferred_busy',
            updated: false,
            reason: 'active_work_in_progress',
            branch,
            previousCommit,
            currentCommit: previousCommit,
            fetchMs,
            restartDeferred: true,
            failureStage: 'busy',
            errorKind: 'none',
          });
        }
      }

      // On Windows, stop an idle backend before mutating node_modules or studio/build so
      // open handles on native addons (.node/.exe) or build outputs do not trigger EBUSY/EPERM.
      // Match both git-diff classification and receipt/fingerprint drift checks used below.
      let preStoppedBackend: { restarted: boolean; deferred: boolean } | null = null;
      let mayMutateBuildTree = classification.lockfileChanged
        || classification.studioInputChanged
        || !existsSync(path.join(repoRoot, 'studio/build/index.html'));
      if (!mayMutateBuildTree && restartBackend && shutdownBeforeMutate) {
        const preBuildState = await loadBuildStateModule(repoRoot);
        if (preBuildState) {
          const depsUpToDate = await preBuildState.dependenciesCurrent(repoRoot, { inspectInstalledLock: true }).catch(() => false);
          const buildReceiptExists = existsSync(path.join(repoRoot, '.artifacts/install/source-build.json'));
          const buildUpToDate = !buildReceiptExists || await preBuildState.sourceBuildCurrent(repoRoot).catch(() => false);
          mayMutateBuildTree = !depsUpToDate || !buildUpToDate;
        }
      }
      if (restartBackend && shutdownBeforeMutate && mayMutateBuildTree) {
        const shutdown = options.shutdownBackend ?? defaultShutdownIdleBackend;
        preStoppedBackend = await shutdown(options.dataDirectory).catch(() => ({ restarted: false, deferred: true }));
        if (preStoppedBackend.deferred && skipIfBusy) {
          await writeUpdateState(options.dataDirectory, {
            lastCheckedAt: undefined,
            lastAttemptAt: now,
            lastStatus: 'deferred_busy',
            currentCommit: previousCommit,
            remoteCommit: targetCommit,
            branch,
            lastError: undefined,
          }).catch(() => {});
          return finish({
            status: 'deferred_busy',
            updated: false,
            reason: 'backend_busy_or_unmanaged',
            branch,
            previousCommit,
            currentCommit: previousCommit,
            fetchMs,
            restartDeferred: true,
            failureStage: 'busy',
            errorKind: 'file_locked',
          });
        }
      }

      try {
        await runGit(exec, repoRoot, ['reset', '--hard', targetCommit], env, DEFAULT_GIT_RESET_TIMEOUT_MS);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const errorKind = classifySourceUpdateErrorKind(error, 'reset');
        let gitRolledBack = false;
        try {
          await runGit(exec, repoRoot, ['reset', '--hard', previousCommit], env, DEFAULT_GIT_RESET_TIMEOUT_MS);
          gitRolledBack = true;
        } catch {
          gitRolledBack = false;
        }
        await writeUpdateState(options.dataDirectory, {
          lastCheckedAt: undefined,
          lastAttemptAt: now,
          lastStatus: gitRolledBack ? 'failed_rolled_back' : 'failed',
          currentCommit: previousCommit,
          remoteCommit: targetCommit,
          branch,
          lastError: message.slice(0, 500),
        }).catch(() => {});
        return finish({
          status: gitRolledBack ? 'failed_rolled_back' : 'failed',
          updated: false,
          rolledBack: gitRolledBack,
          branch,
          previousCommit,
          currentCommit: previousCommit,
          fetchMs,
          ...(preStoppedBackend?.restarted ? { restarted: true } : {}),
          failureStage: 'reset',
          errorKind,
          error: message,
        });
      }

      let depsInstalled = false;
      let depsAttempted = false;
      let studioRebuilt = false;
      let studioBuildSource: SourceUpdateBuildSource = 'none';
      let depsMs = 0;
      let buildMs = 0;
      let npmRegistryKind: SourceUpdateRegistryKind | undefined;
      let activeStage: SourceUpdateFailureStage = 'deps';
      let buildBackups: BuildOutputBackupSet | null = null;
      try {
        const buildState = await loadBuildStateModule(repoRoot);
        const needDeps = buildState
          ? !(await buildState.dependenciesCurrent(repoRoot, { inspectInstalledLock: true }))
          : classification.lockfileChanged;

        if (needDeps) {
          activeStage = 'deps';
          depsAttempted = true;
          const depsStartedAt = performance.now();
          try {
            const depsResult = await runNpmCiWithFallback(exec, repoRoot, env, {
              probeRegistry: options.probeRegistry,
              useDefaultProbe,
            });
            npmRegistryKind = depsResult.registryKind;
          } finally {
            depsMs = clampMs(performance.now() - depsStartedAt);
          }
          depsInstalled = true;
          if (buildState) await buildState.recordDependencies(repoRoot).catch(() => {});
        }

        const studioIndexExists = existsSync(path.join(repoRoot, 'studio/build/index.html'));
        const buildReceiptExists = existsSync(path.join(repoRoot, '.artifacts/install/source-build.json'));
        let needStudioBuild = !studioIndexExists;
        if (!needStudioBuild) {
          if (classification.studioInputChanged || buildReceiptExists) {
            needStudioBuild = buildState ? !(await buildState.sourceBuildCurrent(repoRoot)) : classification.studioInputChanged;
          }
        }

        if (needStudioBuild) {
          activeStage = 'build';
          const buildStartedAt = performance.now();
          try {
            buildBackups = await backupBuildOutputs(repoRoot, rename, platform);
            let installedPrebuilt = false;
            if (allowOfficialCdn && cdnOrigin && isPrebuiltStudioEnabled(env)) {
              try {
                const computeInputs = buildState?.sourceBuildInputsFingerprint ?? sourceBuildInputsFingerprint;
                const computeOutputs = buildState?.sourceBuildOutputsFingerprint ?? sourceBuildOutputsFingerprint;
                const localInputsSha = await computeInputs(repoRoot);
                const prebuiltResult = await installPrebuiltStudioBundle(repoRoot, localInputsSha, {
                  cdnOrigin,
                  manifest: cachedManifest,
                  fetcher: options.fetcher,
                  platform,
                  computeOutputsFingerprint: computeOutputs,
                });
                installedPrebuilt = prebuiltResult.installed;
              } catch {
                installedPrebuilt = false;
              }
            }
            if (installedPrebuilt) {
              studioBuildSource = 'prebuilt_cdn';
            } else {
              studioBuildSource = 'local_build';
              await runStudioBuild(exec, repoRoot, env, options.studioBuildTimeoutMs ?? DEFAULT_STUDIO_BUILD_TIMEOUT_MS);
            }
            studioRebuilt = true;
            await discardBuildBackups(buildBackups);
            buildBackups = null;
            if (buildState) await buildState.recordSourceBuild(repoRoot).catch(() => {});
          } finally {
            buildMs = clampMs(performance.now() - buildStartedAt);
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const errorKind = classifySourceUpdateErrorKind(error, activeStage);
        let gitRolledBack = false;
        try {
          await runGit(exec, repoRoot, ['reset', '--hard', previousCommit], env, DEFAULT_GIT_RESET_TIMEOUT_MS);
          gitRolledBack = true;
        } catch {
          gitRolledBack = false;
        }

        // Always restore backed-up build outputs (or discard backups if git reset failed)
        // regardless of whether dependency reinstall succeeds, so studio/build is recovered
        // whenever possible and any unrestored backup remains preserved under gitignored
        // .artifacts/install for manual recovery.
        const restoredBuildState = gitRolledBack ? await loadBuildStateModule(repoRoot).catch(() => null) : null;
        if (buildBackups) {
          if (gitRolledBack) {
            const outputsRestored = await restoreBuildOutputs(buildBackups, rename, platform);
            if (outputsRestored && restoredBuildState && existsSync(path.join(repoRoot, '.artifacts/install/source-build.json'))) {
              await restoredBuildState.recordSourceBuild(repoRoot).catch(() => {});
            }
          } else {
            await discardBuildBackups(buildBackups);
          }
          buildBackups = null;
        }

        if (gitRolledBack && depsAttempted) {
          try {
            await runNpmCiWithFallback(exec, repoRoot, env, {
              probeRegistry: options.probeRegistry,
              useDefaultProbe,
            });
            if (restoredBuildState) await restoredBuildState.recordDependencies(repoRoot).catch(() => {});
          } catch {
            // Best-effort dependency restore: git HEAD and build outputs are already recovered.
          }
        }

        await writeUpdateState(options.dataDirectory, {
          lastCheckedAt: undefined,
          lastAttemptAt: now,
          lastStatus: gitRolledBack ? 'failed_rolled_back' : 'failed',
          currentCommit: gitRolledBack ? previousCommit : targetCommit,
          remoteCommit: targetCommit,
          branch,
          lastError: message.slice(0, 500),
        }).catch(() => {});
        return finish({
          status: gitRolledBack ? 'failed_rolled_back' : 'failed',
          updated: false,
          rolledBack: gitRolledBack,
          branch,
          previousCommit,
          currentCommit: gitRolledBack ? previousCommit : targetCommit,
          fetchMs,
          depsMs,
          buildMs,
          npmRegistryKind,
          fetchSource,
          studioBuildSource,
          ...(preStoppedBackend?.restarted ? { restarted: true } : {}),
          failureStage: gitRolledBack ? activeStage : 'rollback',
          errorKind,
          error: message,
        });
      }

      await runGit(exec, repoRoot, ['update-ref', trackingRefName, targetCommit], env, DEFAULT_LOCAL_GIT_TIMEOUT_MS).catch(() => {});

      const syncedSkills = await syncInstalledHostSkills(repoRoot, {
        homeDirectory: options.homeDirectory,
        env,
      }).catch(() => [] as string[]);

      let restarted = false;
      let restartDeferred = !restartBackend;
      if (preStoppedBackend) {
        restarted = preStoppedBackend.restarted;
        restartDeferred = preStoppedBackend.deferred;
      } else if (restartBackend) {
        const shutdown = options.shutdownBackend ?? defaultShutdownIdleBackend;
        const outcome = await shutdown(options.dataDirectory).catch(() => ({ restarted: false, deferred: true }));
        restarted = outcome.restarted;
        restartDeferred = outcome.deferred;
      }

      const applyResult: SourceUpdateApplyResult = {
        status: 'updated',
        updated: true,
        branch,
        previousCommit,
        currentCommit: targetCommit,
        changedFilesCount: changedFiles.length,
        skillChanged: classification.skillChanged,
        gameSkillChanged: classification.gameSkillChanged,
        changedSkills: classification.changedSkills,
        mcpSchemaChanged: classification.mcpSchemaChanged,
        depsInstalled,
        studioRebuilt,
        syncedSkills,
        restarted,
        restartDeferred,
        fetchMs,
        depsMs,
        buildMs,
        npmRegistryKind,
        fetchSource,
        studioBuildSource,
        failureStage: 'none',
        errorKind: 'none',
      };
      const lastNotice = compactRuntimeUpdateNotice(applyResult);

      await writeUpdateState(options.dataDirectory, {
        lastCheckedAt: now,
        lastAttemptAt: now,
        lastUpdatedAt: now,
        lastStatus: 'updated',
        currentCommit: targetCommit,
        remoteCommit: targetCommit,
        branch,
        lastError: undefined,
        lastNotice,
      }).catch(() => {});

      return finish(applyResult);
    }, 240_000);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const errorKind = classifySourceUpdateErrorKind(error, 'lock');
    const isLockTimeout = errorKind === 'lock_timeout';
    if (isLockTimeout && options.automatic) {
      return finish({
        status: 'deferred_busy',
        updated: false,
        reason: 'update_in_progress',
        branch,
        restartDeferred: true,
        failureStage: 'lock',
        errorKind: 'lock_timeout',
        error: message,
      });
    }
    return finish({
      status: 'failed',
      updated: false,
      branch,
      failureStage: isLockTimeout ? 'lock' : 'unknown',
      errorKind,
      error: message,
    });
  }
}

export async function maybeAutoUpdateBeforeCreation(
  options: SourceUpdateOptions,
): Promise<SourceUpdateCheckResult | SourceUpdateApplyResult> {
  const now = (options.now ?? Date.now)();
  try {
    const check = await checkSourceUpdate({ ...options, automatic: true, now: () => now });
    // Honor pendingApply so a prior status-only check (e.g. Studio SourceUpdateNotice)
    // that already discovered a newer remote commit does not poison the 24h TTL.
    if (check.status !== 'update_available' && !check.pendingApply) return check;
    return await applySourceUpdate({ ...options, automatic: true, now: () => now });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await writeUpdateState(options.dataDirectory, {
      lastCheckedAt: undefined,
      lastAttemptAt: now,
      lastStatus: 'failed',
      lastError: message.slice(0, 500),
    }).catch(() => {});
    return {
      status: 'check_failed',
      checked: false,
      updateAvailable: false,
      error: message,
    };
  }
}

export type BackgroundSourceUpdateOptions = {
  repoRoot?: string;
  dataDirectory: string;
  trigger: SourceUpdateTrigger;
  restartBackend?: boolean;
  relaunchOnRestart?: boolean;
  bypassBusyBackoff?: boolean;
  idleCooldownMs?: number;
  intervalMs?: number;
  now?: () => number;
  env?: NodeJS.ProcessEnv;
  spawnBackground?: (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; logPath: string }) => Promise<void> | void;
};

export async function scheduleBackgroundSourceUpdate(
  options: BackgroundSourceUpdateOptions,
): Promise<{ scheduled: boolean; reason?: string }> {
  const repoRoot = options.repoRoot ?? defaultRepoRoot;
  const env = options.env ?? process.env;
  const now = (options.now ?? Date.now)();
  const flag = parseAutoUpdateFlag(env);

  if (flag === 'disabled') return { scheduled: false, reason: 'disabled_by_env' };
  if (runtimeEnv.with(env).deploymentMode() === 'cloud') {
    return { scheduled: false, reason: 'cloud_deployment' };
  }
  if (flag !== 'enabled' && isAutomatedTestRuntime(env)) {
    return { scheduled: false, reason: 'test_or_ci_runtime' };
  }
  if (existsSync(path.join(repoRoot, '.npm-install.json'))) {
    return { scheduled: false, reason: 'npm_managed_installation' };
  }
  if (!existsSync(path.join(repoRoot, '.git'))) {
    return { scheduled: false, reason: 'not_git_checkout' };
  }

  const updateScript = path.join(repoRoot, 'scripts/update.ts');
  if (!existsSync(updateScript)) {
    return { scheduled: false, reason: 'missing_update_script' };
  }

  if (await isBackgroundUpdateRunning(options.dataDirectory).catch(() => false)) {
    return { scheduled: false, reason: 'already_running' };
  }

  const intervalMs = resolveCheckIntervalMs(env, options.intervalMs);
  const cached = await readUpdateState(options.dataDirectory).catch(() => null);
  if (isUpdateCheckFresh(cached, now, intervalMs, { bypassBusyBackoff: options.bypassBusyBackoff })) {
    const { pendingApply } = resolvePendingApplyState(cached, repoRoot);
    if (!pendingApply) {
      return { scheduled: false, reason: 'skipped_ttl' };
    }
  }

  const args = [
    '--experimental-strip-types',
    updateScript,
    '--auto',
    '--wait-idle',
    '--trigger',
    options.trigger,
    '--data-dir',
    options.dataDirectory,
  ];
  if (options.restartBackend === false) args.push('--no-restart');
  if (options.relaunchOnRestart) args.push('--relaunch-on-restart');
  if (options.bypassBusyBackoff) args.push('--bypass-busy-backoff');
  if (typeof options.idleCooldownMs === 'number' && Number.isFinite(options.idleCooldownMs) && options.idleCooldownMs >= 0) {
    args.push('--idle-cooldown-ms', String(Math.round(options.idleCooldownMs)));
  }

  const logPath = path.join(options.dataDirectory, UPDATE_LOG_FILENAME);
  try {
    if (options.spawnBackground) {
      await options.spawnBackground(process.execPath, args, { cwd: repoRoot, env, logPath });
      return { scheduled: true };
    }
    await mkdir(options.dataDirectory, { recursive: true });
    // Trim oversized log files (>512 KiB) so long-lived workspaces never accumulate unbounded logs.
    const existingLog = await stat(logPath).catch(() => null);
    const openFlag = existingLog && existingLog.size > 512 * 1024 ? 'w' : 'a';
    const logHandle = await open(logPath, openFlag, 0o600);
    try {
      const child = spawn(process.execPath, args, {
        cwd: repoRoot,
        detached: true,
        stdio: ['ignore', logHandle.fd, logHandle.fd],
        env: { ...env, ...RuntimeEnv.childEnv({ dataDir: options.dataDirectory }) },
        windowsHide: true,
      });
      child.unref();
    } finally {
      await logHandle.close();
    }
    return { scheduled: true };
  } catch {
    return { scheduled: false, reason: 'spawn_failed' };
  }
}

export async function readPendingBackgroundUpdateNotice(
  dataDirectory: string,
  options: { sinceMs: number; lastSurfacedCommit?: string },
): Promise<RuntimeUpdateNotice | undefined> {
  const state = await readUpdateState(dataDirectory).catch(() => null);
  if (!state?.lastNotice || state.lastStatus !== 'updated') return undefined;
  if (typeof state.lastUpdatedAt !== 'number' || state.lastUpdatedAt <= options.sinceMs) return undefined;
  if (options.lastSurfacedCommit && state.lastNotice.currentCommit === options.lastSurfacedCommit) return undefined;
  return state.lastNotice;
}

export function compactRuntimeUpdateNotice(
  result: SourceUpdateCheckResult | SourceUpdateApplyResult | null | undefined,
): RuntimeUpdateNotice | undefined {
  if (!result || result.status !== 'updated' || !result.updated) return undefined;
  return {
    status: 'updated',
    previousCommit: result.previousCommit ?? '',
    currentCommit: result.currentCommit ?? '',
    skillChanged: Boolean(result.skillChanged),
    gameSkillChanged: Boolean(result.gameSkillChanged),
    changedSkills: Array.isArray(result.changedSkills) ? result.changedSkills : [],
    mcpSchemaChanged: Boolean(result.mcpSchemaChanged),
    depsInstalled: Boolean(result.depsInstalled),
    studioRebuilt: Boolean(result.studioRebuilt),
    restarted: Boolean(result.restarted),
    restartDeferred: Boolean(result.restartDeferred),
  };
}
