import { BRAND, MAC_APP_NAME } from '../../../../packages/opentv-shared/brand.ts';
import { automaticSkillTarget, inspectSkillTarget, readSkillMarker, skillDirectoryKey, type ManagedSkillMarker } from './skill-target.ts';
import { authorization, isStudioEndpoint, sessionProfile, type McpSession } from './session.ts';
import { SwitchError } from '../agent-models/error.ts';
import { isLegacyMacHelper, macHelperNames } from '../../../../packages/opentv-shared/mac-helpers.ts';
import { decode, hash, readBytes, withConfigLock } from '../agent-models/engine/io.ts';
import { fingerprint, lookup, parseConfig, patch } from '../agent-models/engine/patch.ts';
import { snapshotName, type Change } from '../agent-models/engine/transaction.ts';
import { hermesProfile, hermesRoot } from '../agent-models/adapters/hermes.ts';
import { searchDirs } from '../toolchain.ts';
import { change, InstallTransaction, jsonText, pruneSkill, skillFiles, stageSkill } from './install-transaction.ts';
import { accessSync, constants, existsSync, readFileSync, statSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { desktopEnvironment } from '../../../../packages/opentv-shared/api-environment.ts';
import { mcpArgs, REPO_ROOT } from '../paths.ts';
import type { StdioMcpTransportConfig } from './doctor.ts';
import { DEFAULT_OPENTV_PORT, resolveOpenTvHome } from './runtime-state.ts';

export const OPENTV_REPO_ROOT = REPO_ROOT;

function readDefaultAppVersion(): string {
  const fromEnv = process.env.OPENTV_APP_VERSION?.trim();
  if (fromEnv) return fromEnv;
  try {
    const raw = readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim()) return parsed.version.trim();
  } catch {
    // Packaged app-server bundles may omit package.json and supply OPENTV_APP_VERSION.
  }
  return '0.1.0';
}

export const MCP_SERVER_NAME = 'opentv';
export const DEFAULT_MCP_TOOL_TIMEOUT_SEC = 1200;
const defaultHttpEndpoint = `http://127.0.0.1:${DEFAULT_OPENTV_PORT}/mcp`;
export const OPENTV_INSTALLER_OWNER = '@opentv/installer';
export const OPENTV_INSTALLER_APP_VERSION = readDefaultAppVersion();
export const SUPPORTED_MCP_HOSTS = [
  'codex',
  'claude',
  'claude-desktop',
  'agy',
  'cursor',
  'opencode',
  'hermes',
] as const;
export type SupportedMcpHost = (typeof SUPPORTED_MCP_HOSTS)[number];

export const GENERIC_HOST_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const PROTOTYPE_KEYS = new Set(Object.getOwnPropertyNames(Object.prototype));

export class McpSetupError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = 'McpSetupError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function normalizeMcpHost(rawHost: string): string {
  const lowered = rawHost.trim().toLowerCase();
  if (lowered === 'claude-code') return 'claude';
  if (lowered === 'claudedesktop' || lowered === 'claude_desktop') return 'claude-desktop';
  if (lowered === 'antigravity') return 'agy';
  return lowered;
}

export function isSupportedMcpHost(host: string): host is SupportedMcpHost {
  return (SUPPORTED_MCP_HOSTS as readonly string[]).includes(host);
}

export function isGenericHostName(host: string): boolean {
  return GENERIC_HOST_PATTERN.test(host) && !PROTOTYPE_KEYS.has(host);
}

function isPlainNodeBinaryPath(candidate: string): boolean {
  const base = path.basename(candidate).toLowerCase();
  return base === 'node' || base === 'node.exe';
}

function isExecutableSync(candidate: string): boolean {
  try {
    if (!existsSync(candidate) || !statSync(candidate).isFile()) return false;
    if (process.platform !== 'win32') {
      accessSync(candidate, constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

export function isMacAppTranslocated(options: {
  platform?: NodeJS.Platform;
  execPath?: string;
  repoRoot?: string;
  env?: NodeJS.ProcessEnv;
} = {}): boolean {
  const platform = options.platform ?? process.platform;
  if (platform !== 'darwin') return false;
  const env = options.env ?? process.env;
  if (env.OPENTV_APP_TRANSLOCATED === '1') return true;
  const candidates = [options.execPath ?? process.execPath, options.repoRoot ?? OPENTV_REPO_ROOT];
  return candidates.some((candidate) =>
    typeof candidate === 'string' && candidate.replaceAll('\\', '/').includes('/AppTranslocation/'),
  );
}

export function isEphemeralLinuxAppImage(options: {
  platform?: NodeJS.Platform;
  execPath?: string;
  repoRoot?: string;
  env?: NodeJS.ProcessEnv;
} = {}): boolean {
  const platform = options.platform ?? process.platform;
  if (platform !== 'linux') return false;
  const env = options.env ?? process.env;
  if (env.APPIMAGE?.trim()) return true;
  const candidates = [options.execPath ?? process.execPath, options.repoRoot ?? OPENTV_REPO_ROOT];
  return candidates.some((candidate) =>
    typeof candidate === 'string' && candidate.replaceAll('\\', '/').includes('/.mount_'),
  );
}

export function resolveElectronHelperBinary(options: {
  platform?: NodeJS.Platform;
  execPath?: string;
  exists?: (candidate: string) => boolean;
} = {}): string {
  const platform = options.platform ?? process.platform;
  const execPath = options.execPath ?? process.execPath;
  const exists = options.exists ?? existsSync;

  // On macOS, running the main .app binary with ELECTRON_RUN_AS_NODE=1 spawns
  // a second Dock icon; prefer the bundled Helper.app binary if present.
  if (platform === 'darwin') {
    const normalized = path.posix.resolve(execPath.replaceAll('\\', '/'));
    const macOsDir = path.posix.dirname(normalized);
    if (path.posix.basename(macOsDir) === 'MacOS') {
      const appName = path.posix.basename(normalized);
      const frameworksDir = path.posix.resolve(macOsDir, '..', 'Frameworks');
      for (const helper of macHelperNames(appName)) {
        const candidate = path.posix.join(frameworksDir, `${helper}.app`, 'Contents', 'MacOS', helper);
        if (exists(candidate)) {
          return candidate;
        }
      }
    }
  }

  return execPath;
}

export function resolveExternalNodeRuntime(options: {
  explicitNodeBinary?: string;
  env?: NodeJS.ProcessEnv;
  execPath?: string;
  platform?: NodeJS.Platform;
  isElectron?: boolean;
  exists?: (candidate: string) => boolean;
} = {}): { command: string; env?: Record<string, string> } {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const execPath = options.execPath ?? process.execPath;
  const runningInElectron =
    options.isElectron ??
    Boolean(
      (process.versions as Record<string, string | undefined>).electron ||
        env.ELECTRON_RUN_AS_NODE === '1' ||
        !isPlainNodeBinaryPath(execPath),
    );

  const explicit = options.explicitNodeBinary?.trim() || env.OPENTV_NODE_BINARY?.trim();
  if (explicit) {
    return isPlainNodeBinaryPath(explicit)
      ? { command: explicit }
      : { command: explicit, env: { ELECTRON_RUN_AS_NODE: '1' } };
  }

  if (!runningInElectron && isPlainNodeBinaryPath(execPath)) {
    return { command: execPath };
  }

  const exeName = platform === 'win32' ? 'node.exe' : 'node';
  const checkExecutable = options.exists ?? isExecutableSync;
  for (const dir of searchDirs(env, platform)) {
    const candidate = path.join(dir, exeName);
    if (checkExecutable(candidate)) {
      return { command: candidate };
    }
  }

  // Fallback to Electron Helper (macOS) or Electron runtime with ELECTRON_RUN_AS_NODE=1.
  const helperCommand = resolveElectronHelperBinary({
    platform,
    execPath,
    exists: options.exists,
  });
  return { command: helperCommand, env: { ELECTRON_RUN_AS_NODE: '1' } };
}

export interface HostInstallRecord {
  snapshot?: string;
  createdConfig?: boolean;
  written?: string;
  entryHash?: string;
  desktopEndpoint?: McpSession['profile'] | 'custom';
  restoreEntry?: boolean;
  transport: 'stdio' | 'http';
  configFile?: string;
  skillsDirectory?: string;
  launcherPath: string;
  endpoint?: string;
  updatedAt: string;
}

export interface OpenTvInstallState {
  managedBy: string;
  repoRoot: string;
  launcherPath: string;
  projectsDir: string;
  appVersion?: string;
  lastSyncedAt?: string;
  lastAutoConnectAt?: string;
  autoConnectedHosts?: string[];
  dismissedHosts?: string[];
  launcherHash?: string;
  // Read-only references restored on uninstall. Never treat these as owned.
  launcherReferences?: { host: SupportedMcpHost; configFile: string }[];
  preparedHosts?: string[];
  autoConnectDisabled?: boolean;
  hosts: Record<string, HostInstallRecord>;
}

function normalizeHostList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const normalized = normalizeMcpHost(item);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

export interface SetupMcpHostOptions {
  session?: McpSession;
  host: string;
  transport?: 'stdio' | 'http';
  endpoint?: string;
  repoRoot?: string;
  home?: string;
  projectsDir?: string;
  configFile?: string;
  skillsDirectory?: string;
  installSkills?: boolean;
  dryRun?: boolean;
  force?: boolean;
  launcherOnly?: boolean;
  useCli?: boolean;
  nodeBinary?: string;
  appVersion?: string;
  platform?: NodeJS.Platform;
  execPath?: string;
  env?: NodeJS.ProcessEnv;
}

export interface SetupMcpHostResult {
  ok: boolean;
  host: string;
  adapter: SupportedMcpHost | 'generic';
  transport: 'stdio' | 'http';
  dryRun: boolean;
  serverName: string;
  launcherPath: string;
  endpoint: string;
  configFile?: string;
  skillsDirectory?: string;
  installedSkills: string[];
  registrationMode: 'managed-file' | 'host-cli' | 'agent-handoff';
  transportConfig: StdioMcpTransportConfig | { type: 'http'; url: string };
  agentRegistration?: {
    serverName: string;
    transport: StdioMcpTransportConfig | { type: 'http'; url: string };
    skillsDirectory?: string;
  };
  notes: string[];
}

async function readJsonTolerant<T>(filePath: string): Promise<T | null> {
  if (!existsSync(filePath)) return null;
  try {
    const raw = await readFile(filePath, 'utf8');
    if (!raw.trim()) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function installerState(file: string) {
  const before = await readBytes(file);
  if (!before) return { before, state: undefined };
  try {
    const state = JSON.parse(decode(before)) as OpenTvInstallState;
    if (state.managedBy === OPENTV_INSTALLER_OWNER && state.hosts && typeof state.hosts === 'object' &&
        !Array.isArray(state.hosts)) return { before, state };
  } catch { /* Never replace unreadable or foreign state. */ }
  throw new McpSetupError('MCP_CONFIG_INVALID', `Invalid ${BRAND.displayName} install state.`);
}

export function buildManagedLauncherSource(options: {
  repoRoot: string;
  projectsDir: string;
  desktopAppVersion?: string;
}): string {
  const repoRoot = path.resolve(options.repoRoot);
  const projectsDir = path.resolve(options.projectsDir);
  return [
    '#!/usr/bin/env node',
    '// Managed by @opentv/installer — fixed local MCP launcher.',
    '// Keeps host MCP configuration stable across OpenTV desktop/server restarts.',
    "import { spawn } from 'node:child_process';",
    '',
    `const REPO_ROOT = ${JSON.stringify(repoRoot)};`,
    `const MCP_ARGS = ${JSON.stringify(mcpArgs(repoRoot))};`,
    `const DEFAULT_PROJECTS_DIR = ${JSON.stringify(projectsDir)};`,
    '',
    'const env = {',
    '  ...process.env,',
    // External hosts don't inherit the running Electron sidecar's environment.
    ...(options.desktopAppVersion ? [
      "  OPENTV_DESKTOP_APP: '1',",
      `  OPENTV_APP_VERSION: ${JSON.stringify(options.desktopAppVersion)},`,
    ] : []),
    '  OPENTV_PROJECTS_DIR: process.env.OPENTV_PROJECTS_DIR || DEFAULT_PROJECTS_DIR,',
    '};',
    '',
    "const child = spawn(process.execPath, MCP_ARGS, {",
    '  cwd: REPO_ROOT,',
    "  stdio: 'inherit',",
    '  env,',
    '  windowsHide: true,',
    '});',
    '',
    "for (const sig of ['SIGINT', 'SIGTERM']) {",
    '  process.on(sig, () => {',
    '    if (child.exitCode === null) {',
    '      try { child.kill(sig); } catch {}',
    '    }',
    '  });',
    '}',
    '',
    "child.on('error', (error) => {",
    '  process.stderr.write(`[opentv-launcher] ${error.message}\\n`);',
    '  process.exit(1);',
    '});',
    '',
    "child.on('exit', (code, signal) => {",
    '  if (signal) {',
    '    process.kill(process.pid, signal);',
    '    return;',
    '  }',
    '  process.exit(code ?? 0);',
    '});',
    '',
  ].join('\n');
}

// Source and packaged installations use different mcpArgs. Compare the
// recorded content hash, falling back to exact generation for legacy states.
function matchesLauncher(state: OpenTvInstallState, text: string) {
  if (state.launcherHash) return hash(text) === state.launcherHash;
  return [undefined, state.appVersion].some(desktopAppVersion =>
    text === buildManagedLauncherSource({ ...state, desktopAppVersion }));
}

function managedLauncherForRuntime(
  repoRoot: string, projectsDir: string, env: NodeJS.ProcessEnv, appVersion: string,
): string {
  return buildManagedLauncherSource({
    repoRoot, projectsDir, desktopAppVersion: env.OPENTV_DESKTOP_APP === '1' ? appVersion : undefined,
  });
}

export function defaultHostConfigPath(
  host: SupportedMcpHost,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const homeDir = env.HOME || env.USERPROFILE || os.homedir();
  switch (host) {
    case 'codex': {
      const codexHome = env.CODEX_HOME?.trim() || path.join(homeDir, '.codex');
      return path.join(codexHome, 'config.toml');
    }
    case 'claude': {
      const claudeDir = env.CLAUDE_CONFIG_DIR?.trim();
      return claudeDir
        ? path.join(claudeDir, '.claude.json')
        : path.join(homeDir, '.claude.json');
    }
    case 'claude-desktop': {
      const explicitFile = env.CLAUDE_DESKTOP_CONFIG_FILE?.trim();
      if (explicitFile) return explicitFile;
      const explicitDir = env.CLAUDE_DESKTOP_CONFIG_DIR?.trim();
      if (explicitDir) return path.join(explicitDir, 'claude_desktop_config.json');
      if (platform === 'darwin') {
        return path.join(homeDir, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
      }
      if (platform === 'win32') {
        return path.join(
          env.APPDATA || path.join(homeDir, 'AppData', 'Roaming'),
          'Claude',
          'claude_desktop_config.json',
        );
      }
      return path.join(
        env.XDG_CONFIG_HOME || path.join(homeDir, '.config'),
        'Claude',
        'claude_desktop_config.json',
      );
    }
    case 'agy': {
      const agyDir = env.AGY_CONFIG_DIR?.trim() || path.join(homeDir, '.gemini', 'config');
      return path.join(agyDir, 'mcp_config.json');
    }
    case 'cursor': {
      const cursorDir = env.CURSOR_CONFIG_DIR?.trim() || path.join(homeDir, '.cursor');
      return path.join(cursorDir, 'mcp.json');
    }
    case 'opencode': {
      const explicit = env.OPENCODE_CONFIG?.trim();
      if (explicit && path.isAbsolute(explicit)) return explicit;
      const base = env.XDG_CONFIG_HOME?.trim() || path.join(homeDir, '.config');
      const dir = env.OPENCODE_CONFIG_DIR?.trim() || path.join(base, 'opencode');
      const jsonc = path.join(dir, 'opencode.jsonc');
      return existsSync(jsonc) ? jsonc : path.join(dir, 'opencode.json');
    }
    case 'hermes': {
      const root = hermesRoot({ env, home: homeDir, platform: platform === 'win32' ? 'win32' : 'linux' });
      const active = root.marker && existsSync(root.marker) ? readFileSync(root.marker, 'utf8') : undefined;
      const profile = hermesProfile(root, active);
      if (profile.named && !existsSync(profile.dir)) throw new Error('Missing Hermes profile');
      return profile.file;
    }
  }
}

export function defaultHostSkillsDir(host: string, env: NodeJS.ProcessEnv = process.env): string {
  const homeDir = env.HOME || env.USERPROFILE || os.homedir();
  if (host === 'claude' || host === 'claude-desktop') {
    return path.join(env.CLAUDE_CONFIG_DIR?.trim() || path.join(homeDir, '.claude'), 'skills');
  }
  return path.join(homeDir, '.agents', 'skills');
}

function normalizeForMatch(value: string): string {
  const unified = value.replaceAll('\\', '/');
  return process.platform === 'win32' ? unified.toLowerCase() : unified;
}

function entryArguments(raw: unknown): unknown[] {
  const entry = raw as { command?: unknown; args?: unknown };
  if (Array.isArray(entry?.command)) return entry.command.slice(1);
  return Array.isArray(entry?.args) ? entry.args : [];
}

function launcherArgumentIndex(args: unknown[], targetPath: string) {
  const target = normalizeForMatch(targetPath);
  return args.findIndex(value => typeof value === 'string' && normalizeForMatch(value) === target);
}

function entryReferencesPath(raw: unknown, targetPath: string): boolean {
  return launcherArgumentIndex(entryArguments(raw), targetPath) >= 0;
}

export function isOwnedEntry(
  existing: unknown,
  saved: HostInstallRecord | undefined,
  launcherPath: string,
  endpoint: string,
  repoRoot: string,
): boolean {
  if (existing === undefined) return true;
  if (typeof existing === 'string') {
    try {
      existing = lookup(parseConfig('toml', existing), ['mcp_servers', MCP_SERVER_NAME]);
    } catch { return false; }
  }
  if (!existing || typeof existing !== 'object' || Array.isArray(existing)) return false;
  const { command, url } = existing as { command?: unknown; url?: unknown };
  if (typeof url === 'string') {
    return !command && [saved?.endpoint ?? endpoint, defaultHttpEndpoint].includes(url);
  }
  if (!command) return false;
  const args = entryArguments(existing);
  if (args.length === 1 && (entryReferencesPath(existing, launcherPath) ||
      (saved?.launcherPath && entryReferencesPath(existing, saved.launcherPath)))) return true;
  return (args.length === 2 && args[0] === '--experimental-strip-types' &&
    entryReferencesPath(existing, path.join(repoRoot, 'mcp', 'index.ts'))) ||
    (args.length === 1 && entryReferencesPath(existing, path.join(repoRoot, 'mcp', 'index.mjs')));
}

function isMacMainAppElectronBinary(command: string | undefined, platform: NodeJS.Platform): boolean {
  if (platform !== 'darwin' || !command) return false;
  const normalized = normalizeForMatch(command);
  return normalized.includes('.app/Contents/MacOS/') && !normalized.includes('Helper.app/Contents/MacOS/');
}

type Transport = SetupMcpHostResult['transportConfig'];

function hostEntry(host: SupportedMcpHost, transport: Transport, session?: McpSession) {
  const auth = transport.type === 'http' ? authorization(transport.url, session) : {};
  const headers = auth.Authorization ? { [host === 'codex' ? 'http_headers' : 'headers']: auth } : {};
  if (host === 'opencode') {
    return transport.type === 'http' ? { type: 'remote', url: transport.url, ...headers, enabled: true } : {
      type: 'local', command: [transport.command, ...transport.args],
      ...(transport.env ? { environment: transport.env } : {}), enabled: true,
    };
  }
  const { type, ...fields } = transport;
  return {
    ...(host === 'claude' ? { type } : {}),
    ...fields, ...headers,
    ...(host === 'agy' ? { timeoutSeconds: DEFAULT_MCP_TOOL_TIMEOUT_SEC } : {}),
    ...(host === 'codex' ? { tool_timeout_sec: DEFAULT_MCP_TOOL_TIMEOUT_SEC } : {}),
  };
}

function hostDocument(host: SupportedMcpHost, before: Buffer | null) {
  const format = host === 'codex' ? 'toml' : host === 'hermes' ? 'yaml' : host === 'opencode' ? 'jsonc' : 'json';
  const key = host === 'opencode' ? 'mcp' : host === 'codex' || host === 'hermes' ? 'mcp_servers' : 'mcpServers';
  const field = [key, MCP_SERVER_NAME];
  try {
    const text = decode(before);
    const root = parseConfig(format, text);
    const container = lookup(root, [key]);
    if ([root, container].some(v => v != null && (typeof v !== 'object' || Array.isArray(v)))) {
      throw new Error('Invalid configuration structure');
    }
    return { format, text, field, entry: lookup(root, field) } as const;
  } catch {
    throw new McpSetupError('MCP_CONFIG_INVALID', `Invalid ${host} configuration.`);
  }
}

export function upsertCodexTomlSection(text: string, name: string, transport: Transport) {
  return patch('toml', text, [{ path: ['mcp_servers', name], value: hostEntry('codex', transport) }]);
}

export function removeCodexTomlSection(text: string, name: string) {
  return patch('toml', text, [{ path: ['mcp_servers', name], value: undefined }]);
}

export async function listBundledSkills(repoRoot = OPENTV_REPO_ROOT): Promise<string[]> {
  const sourceSkillsRoot = path.join(repoRoot, 'skills');
  if (!existsSync(sourceSkillsRoot)) return [];
  const entries = (await readdir(sourceSkillsRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort();
  return entries.filter((skillName) => existsSync(path.join(sourceSkillsRoot, skillName, 'SKILL.md')));
}

interface PlannedSkillCopy {
  skillName: string;
  srcDir: string;
  targetDir: string;
}

async function needsAutomaticSkillCopy(
  dir: string, options: { home: string; repoRoot: string; appVersion: string }, skipped: Set<string>,
) {
  const marker = await automaticSkillTarget(dir, OPENTV_INSTALLER_OWNER, options.home, skipped);
  if (marker === 'skip') return false;
  return marker === 'missing' || !existsSync(path.join(dir, 'SKILL.md')) ||
    normalizeForMatch(marker.repoRoot ?? '') !== normalizeForMatch(options.repoRoot) ||
    marker.appVersion !== options.appVersion;
}

async function planManagedSkillCopies(options: {
  appVersion: string;
  repoRoot: string;
  skillsDirectory: string;
  force: boolean;
  home: string;
  skipped?: Set<string>;
}): Promise<PlannedSkillCopy[]> {
  const sourceSkillsRoot = path.join(options.repoRoot, 'skills');
  const entries = await listBundledSkills(options.repoRoot);
  if (entries.length === 0) return [];

  const plan: PlannedSkillCopy[] = [];
  for (const skillName of entries) {
    const srcDir = path.resolve(sourceSkillsRoot, skillName);
    const targetDir = path.resolve(options.skillsDirectory, skillName);
    if (targetDir === srcDir) {
      throw new McpSetupError(
        'MCP_CONFIG_INVALID',
        `Skills destination (${targetDir}) points to the repository source skills directory. Choose a separate --skills-dir.`,
        400,
      );
    }
    if (options.skipped) {
      if (!await needsAutomaticSkillCopy(targetDir, options, options.skipped)) continue;
    } else if (existsSync(targetDir)) {
      const marker = await readJsonTolerant<ManagedSkillMarker>(path.join(targetDir, 'opentv-install.json'));
      if (marker?.managedBy === OPENTV_INSTALLER_OWNER && marker.origin === 'hosted' && !options.force) continue;
      // A rolled-back first installation may leave empty directories.
      if (!marker && (await skillFiles(targetDir)).length === 0) {
        plan.push({ skillName, srcDir, targetDir });
        continue;
      }
      if ((marker?.managedBy !== OPENTV_INSTALLER_OWNER || marker.installHome !== options.home) && !options.force) {
        throw new McpSetupError(
          'MCP_OWNERSHIP_CONFLICT',
          `Existing skill "${skillName}" at ${targetDir} is not owned by ${BRAND.displayName} installer. Pass --force to overwrite.`,
          409,
        );
      }
    }
    plan.push({ skillName, srcDir, targetDir });
  }
  return plan;
}

async function stageManagedSkills(
  plan: PlannedSkillCopy[],
  options: { home: string; repoRoot: string; host: string; appVersion: string },
) {
  const changes: Change[] = [];
  for (const item of plan) {
    changes.push(...await stageSkill(item.srcDir, item.targetDir, {
      managedBy: OPENTV_INSTALLER_OWNER,
      installHome: options.home,
      repoRoot: options.repoRoot,
      host: options.host,
      appVersion: options.appVersion,
      updatedAt: new Date().toISOString(),
    }));
  }
  return changes;
}

async function withInstallLock<T>(options: { home?: string; env?: NodeJS.ProcessEnv }, work: () => Promise<T>) {
  const env = options.env ?? process.env;
  const home = path.resolve(options.home ?? resolveOpenTvHome(env));
  return withConfigLock(env.HOME || env.USERPROFILE || os.homedir(), async () => {
    await new InstallTransaction(home).load();
    return work();
  });
}

let setupQueue = Promise.resolve();

function queueSetup<T>(work: () => Promise<T>) {
  const run = setupQueue.then(work);
  setupQueue = run.then(() => undefined, () => undefined);
  return run;
}

export async function installBundledSkillsToDirectory(options: {
  host: string;
  skillsDirectory?: string;
  repoRoot?: string;
  home?: string;
  force?: boolean;
  env?: NodeJS.ProcessEnv;
}): Promise<{ host: string; skillsDirectory: string; installedSkills: string[] }> {
  const env = options.env ?? process.env;
  const host = normalizeMcpHost(options.host);
  if (!isSupportedMcpHost(host) && !isGenericHostName(host)) {
    throw new McpSetupError(
      'MCP_HOST_INVALID',
      `Unsupported host "${options.host}". Use ${SUPPORTED_MCP_HOSTS.join('|')} or a lowercase Agent name.`,
      400,
    );
  }
  const repoRoot = path.resolve(options.repoRoot ?? OPENTV_REPO_ROOT);
  const home = path.resolve(options.home ?? resolveOpenTvHome(env));
  const skillsDirectory = path.resolve(options.skillsDirectory ?? defaultHostSkillsDir(host, env));
  return queueSetup(() => withInstallLock({ home, env }, async () => {
    const plan = await planManagedSkillCopies({
      appVersion: OPENTV_INSTALLER_APP_VERSION,
      repoRoot,
      skillsDirectory,
      home,
      force: Boolean(options.force),
    });
    const changes = await stageManagedSkills(plan, {
      home,
      repoRoot,
      host,
      appVersion: OPENTV_INSTALLER_APP_VERSION,
    });
    await new InstallTransaction(home).apply(changes);
    return {
      host,
      skillsDirectory,
      installedSkills: plan.map((p) => p.skillName),
    };
  }));
}

export async function setupMcpHost(options: SetupMcpHostOptions): Promise<SetupMcpHostResult> {
  if (options.dryRun) return setupMcpHostUnlocked(options);
  return queueSetup(() => withInstallLock(options, () => setupMcpHostUnlocked(options)));
}

async function setupMcpHostUnlocked(
  options: SetupMcpHostOptions,
  internalOpts: { auto?: boolean; repair?: boolean; sharedSkills?: boolean; skipConflicts?: Set<string> } = {},
): Promise<SetupMcpHostResult> {
  const env = options.env ?? process.env;
  const host = normalizeMcpHost(options.host);
  if (!isSupportedMcpHost(host) && !isGenericHostName(host)) {
    throw new McpSetupError(
      'MCP_HOST_INVALID',
      `Unsupported host "${options.host}". Use ${SUPPORTED_MCP_HOSTS.join('|')} or a lowercase Agent name (e.g. windsurf).`,
      400,
    );
  }

  let transportMode = options.transport ?? 'stdio';
  if (transportMode !== 'stdio' && transportMode !== 'http') {
    throw new McpSetupError(
      'MCP_TRANSPORT_INVALID',
      `Invalid transport "${String(transportMode)}". Expected "stdio" or "http".`,
      400,
    );
  }

  const repoRoot = path.resolve(options.repoRoot ?? OPENTV_REPO_ROOT);
  const home = path.resolve(options.home ?? resolveOpenTvHome(env));
  const projectsDir = path.resolve(
    options.projectsDir ?? env.OPENTV_PROJECTS_DIR ?? path.join(os.homedir(), 'OpenTVProjects'),
  );
  const endpoint = (options.endpoint?.trim() || options.session?.endpoint || defaultHttpEndpoint).replace(/\/+$/, '');
  const launcherPath = path.join(home, 'run-mcp.mjs');
  const statePath = path.join(home, 'install-state.json');
  const dryRun = Boolean(options.dryRun);
  const force = Boolean(options.force);
  const platform = options.platform ?? process.platform;
  const execPath = options.execPath ?? process.execPath;
  const appVersion = options.appVersion ?? OPENTV_INSTALLER_APP_VERSION;
  const notes: string[] = [];
  if (transportMode === 'http' && endpoint === options.session?.endpoint && (options.launcherOnly || !isSupportedMcpHost(host))) {
    transportMode = 'stdio';
    notes.push('Use the managed stdio launcher so this host can reconnect without copying a session bearer.');
  }

  if (!dryRun && !force && isMacAppTranslocated({ platform, execPath, repoRoot, env })) {
    throw new McpSetupError(
      'MCP_APP_TRANSLOCATED',
      `${BRAND.displayName} is running from a temporary macOS App Translocation folder. Move ${MAC_APP_NAME} to /Applications and relaunch before connecting local Agents.`,
      409,
    );
  }

  const nodeRuntime = resolveExternalNodeRuntime({
    explicitNodeBinary: options.nodeBinary,
    env,
    platform,
    execPath,
  });

  const transportConfig: StdioMcpTransportConfig | { type: 'http'; url: string } =
    transportMode === 'http'
      ? { type: 'http', url: endpoint }
      : {
          type: 'stdio',
          command: nodeRuntime.command,
          args: [launcherPath],
          ...(nodeRuntime.env ? { env: nodeRuntime.env } : {}),
        };

  const tx = new InstallTransaction(home);
  const { before: stateBytes, state } = await installerState(statePath);
  const saved = state?.hosts[host];
  const launcher = managedLauncherForRuntime(repoRoot, projectsDir, env, appVersion);
  const skillsDirectory = options.installSkills
    ? path.resolve(options.skillsDirectory ?? defaultHostSkillsDir(host, env))
    : saved?.skillsDirectory;
  const plan = options.installSkills && skillsDirectory && !internalOpts.sharedSkills
    ? await planManagedSkillCopies({ appVersion, repoRoot, skillsDirectory, force, skipped: internalOpts.skipConflicts, home })
    : [];
  const changes: Change[] = [];
  const now = new Date().toISOString();
  const record: HostInstallRecord = { transport: transportMode, skillsDirectory, launcherPath, endpoint, updatedAt: now };
  if (transportMode === 'http') record.desktopEndpoint = !options.endpoint || endpoint === options.session?.endpoint
    ? sessionProfile(options.session, env) : 'custom';
  let configFile: string | undefined;
  if (!options.launcherOnly && isSupportedMcpHost(host)) {
    configFile = path.resolve(options.configFile ?? saved?.configFile ?? defaultHostConfigPath(host, env, platform));
    const before = await readBytes(configFile);
    const { field, format, text, entry } = hostDocument(host, before);
    const previous = saved?.configFile === configFile ? saved : undefined;
    const owned = entry === undefined || (previous?.entryHash ? previous.entryHash === fingerprint(entry)
      : isOwnedEntry(entry, saved, launcherPath, endpoint, repoRoot));
    const next = hostEntry(host, transportConfig, options.session);
    const repair = internalOpts.repair && transportConfig.type === 'stdio' &&
      entryReferencesPath(entry, saved?.launcherPath ?? launcherPath);
    if (!owned && !force && !repair) {
      throw new McpSetupError('MCP_OWNERSHIP_CONFLICT',
        `Existing opentv MCP entry in ${configFile} is not owned by this installation. Pass --force to overwrite.`, 409);
    }
    if (options.useCli) notes.push('Using transactional file setup. --use-cli is deprecated.');
    const edits = [{ path: field, value: next }];
    // Repair just runtime fields. Keep user flags, timeouts, comments and environment.
    const after = repair && transportConfig.type === 'stdio'
      ? repairRuntime(format, text, field, entry, transportConfig, saved!.launcherPath)
      : patch(format, text, edits);
    const config = { file: configFile, before, after, private: true };
    record.configFile = configFile;
    record.createdConfig = previous ? previous.createdConfig : before === null;
    // Runtime repairs can preserve custom flags or environment. Only claim the
    // exact entry a fresh managed install would have produced.
    record.entryHash = fingerprint(next);
    const replacing = force && !owned && !repair;
    record.restoreEntry = replacing || previous?.restoreEntry;
    record.snapshot = replacing ? snapshotName(config)
      : previous?.snapshot ?? (before && entry === undefined ? snapshotName(config) : undefined);
    // Once a user has edited a sibling, never restore the old whole file.
    if (replacing || !previous || (before && previous.written === hash(before))) record.written = hash(after);
    changes.push(config);
  } else {
    notes.push(options.launcherOnly
      ? `Prepared managed launcher at ${launcherPath} without modifying ${host} config file.`
      : `No dedicated config adapter for "${host}". Register agentRegistration in your Agent's MCP settings.`);
  }

  if (!dryRun) {
    const hosts = { ...state?.hosts };
    const prepared = new Set(state?.preparedHosts);
    if (options.launcherOnly && isSupportedMcpHost(host)) {
      prepared.add(host);
    } else {
      hosts[host] = record;
      prepared.delete(host);
    }
    const auto = new Set(state?.autoConnectedHosts);
    if (internalOpts.auto) auto.add(host);
    const nextState: OpenTvInstallState = {
      ...state, managedBy: OPENTV_INSTALLER_OWNER, repoRoot, launcherPath, projectsDir, appVersion,
      lastSyncedAt: now, hosts, preparedHosts: [...prepared], launcherHash: hash(launcher),
      dismissedHosts: normalizeHostList(state?.dismissedHosts).filter(h => h !== host),
      autoConnectedHosts: [...auto],
      ...(internalOpts.auto ? { lastAutoConnectAt: now } : {}),
    };
    changes.unshift(await change(launcherPath, launcher),
      ...await stageManagedSkills(plan, { home, repoRoot, host, appVersion }));
    changes.push({ file: statePath, before: stateBytes, after: jsonText(nextState) });
    await tx.apply(changes);
  }
  return {
    ok: true, host, adapter: isSupportedMcpHost(host) ? host : 'generic', transport: transportMode, dryRun,
    serverName: MCP_SERVER_NAME, launcherPath, endpoint, configFile, skillsDirectory,
    installedSkills: plan.map(p => p.skillName), registrationMode: configFile ? 'managed-file' : 'agent-handoff',
    transportConfig, notes,
    ...(!configFile ? { agentRegistration: { serverName: MCP_SERVER_NAME, transport: transportConfig, skillsDirectory } } : {}),
  };
}

export type McpHostConnectionStatus =
  | 'connected'
  | 'outdated'
  | 'not_installed'
  | 'external_conflict'
  | 'handoff_ready';

export interface McpHostStatusSummary {
  host: string;
  status: McpHostConnectionStatus;
  transport?: 'stdio' | 'http';
  configFile?: string;
  configExists: boolean;
  skillsDirectory?: string;
  installedSkills: string[];
  availableSkills: string[];
  skillsUpToDate: boolean;
  launcherUpToDate: boolean;
  autoConnected?: boolean;
  dismissed?: boolean;
  updatedAt?: string;
  reason?: string;
}

export interface InspectMcpHostsResult {
  translocated: boolean;
  launcherPath: string;
  launcherExists: boolean;
  launcherUpToDate: boolean;
  availableSkills: string[];
  appVersion: string;
  lastSyncedAt?: string;
  lastAutoConnectAt?: string;
  autoConnectedHosts: string[];
  dismissedHosts: string[];
  hosts: Record<string, McpHostStatusSummary>;
}

interface ParsedHostEntry {
  invalid?: boolean;
  present: boolean;
  raw: unknown;
  transport?: 'stdio' | 'http';
  command?: string;
  url?: string;
}

function repairRuntime(format: ReturnType<typeof hostDocument>['format'], text: string, field: string[],
  entry: unknown, transport: StdioMcpTransportConfig, previousLauncher: string) {
  const raw = entry as { command: unknown };
  const array = Array.isArray(raw.command);
  const args = entryArguments(entry);
  const index = launcherArgumentIndex(args, previousLauncher);
  if (index < 0 || args.slice(0, index).some(arg => typeof arg !== 'string' || !arg.startsWith('-'))) {
    throw new Error('Custom launcher arguments');
  }
  const envKey = array ? 'environment' : 'env';
  const env = lookup(entry, [envKey]);
  const edits: import('../agent-models/types.ts').FieldEdit[] = [
    { path: [...field, 'command', ...(array ? [0] : [])], value: transport.command },
    { path: [...field, array ? 'command' : 'args', array ? index + 1 : index], value: transport.args[0] },
  ];
  if (env && Object.keys(env).length === 1 && lookup(env, ['ELECTRON_RUN_AS_NODE']) === '1' && !transport.env) {
    edits.push({ path: [...field, envKey], value: undefined });
  } else {
    edits.push({ path: [...field, envKey, 'ELECTRON_RUN_AS_NODE'], value: transport.env?.ELECTRON_RUN_AS_NODE });
  }
  return patch(format, text, edits);
}

async function readExistingHostEntry(host: SupportedMcpHost, configFile: string): Promise<ParsedHostEntry> {
  let raw: unknown;
  try {
    raw = hostDocument(host, await readBytes(configFile)).entry;
  } catch {
    return { present: false, raw: null, invalid: true };
  }
  if (raw === undefined) return { present: false, raw: null };
  if (!raw || typeof raw !== 'object') return { present: true, raw };
  const entry = raw as Record<string, unknown>;
  const url = typeof entry.url === 'string' ? entry.url : undefined;
  const command =
    typeof entry.command === 'string'
      ? entry.command
      : Array.isArray(entry.command) && typeof entry.command[0] === 'string'
        ? entry.command[0]
        : undefined;
  const transport: 'stdio' | 'http' =
    url || entry.type === 'http' || entry.type === 'remote' ? 'http' : 'stdio';
  return { present: true, raw: entry, transport, command, url };
}

async function inspectManagedSkillsInDir(options: {
  skillsDirectory: string;
  availableSkills: string[];
  repoRoot: string;
  appVersion: string;
}): Promise<{ installedSkills: string[]; upToDate: boolean }> {
  const installedSkills: string[] = [];
  let upToDate = options.availableSkills.length > 0;
  for (const skillName of options.availableSkills) {
    const targetDir = path.join(options.skillsDirectory, skillName);
    const marker = await inspectSkillTarget(targetDir);
    if (marker === 'conflict') {
      // Linked user skills are visible to the host, but never automatic write targets.
      if (existsSync(path.join(targetDir, 'SKILL.md'))) installedSkills.push(skillName);
      continue;
    }
    if (marker === 'unavailable') { upToDate = false; continue; }
    if (marker === 'missing' || !existsSync(path.join(targetDir, 'SKILL.md'))) {
      if (marker === 'missing' || marker?.managedBy === OPENTV_INSTALLER_OWNER) upToDate = false;
      continue;
    }
    if (marker?.managedBy === OPENTV_INSTALLER_OWNER) {
      installedSkills.push(skillName);
      if (marker.origin === 'hosted') continue;
      if (
        normalizeForMatch(marker.repoRoot ?? '') !== normalizeForMatch(options.repoRoot) ||
        marker.appVersion !== options.appVersion
      ) {
        upToDate = false;
      }
    } else {
      installedSkills.push(skillName);
    }
  }
  if (options.availableSkills.length === 0) upToDate = true;
  return { installedSkills, upToDate };
}

export async function inspectMcpHostStatuses(options: {
  repoRoot?: string;
  home?: string;
  projectsDir?: string;
  endpoint?: string;
  session?: McpSession;
  appVersion?: string;
  platform?: NodeJS.Platform;
  execPath?: string;
  env?: NodeJS.ProcessEnv;
} = {}): Promise<InspectMcpHostsResult> {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const execPath = options.execPath ?? process.execPath;
  const repoRoot = path.resolve(options.repoRoot ?? OPENTV_REPO_ROOT);
  const home = path.resolve(options.home ?? resolveOpenTvHome(env));
  const projectsDir = path.resolve(
    options.projectsDir ?? env.OPENTV_PROJECTS_DIR ?? path.join(os.homedir(), 'OpenTVProjects'),
  );
  const { session } = options;
  const endpoint = (options.endpoint?.trim() || session?.endpoint || defaultHttpEndpoint).replace(/\/+$/, '');
  const appVersion = options.appVersion ?? OPENTV_INSTALLER_APP_VERSION;
  const launcherPath = path.join(home, 'run-mcp.mjs');
  const statePath = path.join(home, 'install-state.json');

  const translocated = isMacAppTranslocated({ platform, execPath, repoRoot, env });
  const availableSkills = await listBundledSkills(repoRoot);
  const expectedLauncher = managedLauncherForRuntime(repoRoot, projectsDir, env, appVersion);
  const launcherExists = existsSync(launcherPath);
  const launcherContent = launcherExists ? await readFile(launcherPath, 'utf8').catch(() => '') : '';
  const launcherUpToDate = launcherExists && launcherContent === expectedLauncher;

  const rawState = await readJsonTolerant<Partial<OpenTvInstallState>>(statePath);
  const savedHosts =
    rawState?.hosts && typeof rawState.hosts === 'object' && !Array.isArray(rawState.hosts)
      ? (rawState.hosts as Record<string, HostInstallRecord>)
      : {};
  const autoConnectedHosts = normalizeHostList(rawState?.autoConnectedHosts);
  const dismissedHosts = normalizeHostList(rawState?.dismissedHosts);
  const autoConnectedSet = new Set(autoConnectedHosts);
  const dismissedSet = new Set(dismissedHosts);

  const hosts: Record<string, McpHostStatusSummary> = {};

  for (const host of SUPPORTED_MCP_HOSTS) {
    const saved = Object.hasOwn(savedHosts, host) ? savedHosts[host] : undefined;
    let configFile: string;
    try {
      configFile = path.resolve(saved?.configFile ?? defaultHostConfigPath(host, env, platform));
    } catch { continue; }
    const configExists = existsSync(configFile);
    const skillsDirectory = path.resolve(saved?.skillsDirectory ?? defaultHostSkillsDir(host, env));
    const entry = await readExistingHostEntry(host, configFile);
    const skillInfo = await inspectManagedSkillsInDir({
      skillsDirectory,
      availableSkills,
      repoRoot,
      appVersion,
    });
    const isAutoConnected = autoConnectedSet.has(host);
    const isDismissed = dismissedSet.has(host);

    if (!entry.present) {
      hosts[host] = {
        host,
        status: 'not_installed',
        configFile,
        configExists,
        skillsDirectory,
        installedSkills: skillInfo.installedSkills,
        availableSkills,
        skillsUpToDate: skillInfo.upToDate,
        launcherUpToDate,
        ...(isDismissed ? { dismissed: true } : {}),
        updatedAt: saved?.updatedAt,
      };
      continue;
    }

    // A missing runtime may still be repaired on sync. Otherwise, use the
    // same fingerprint as setup and uninstall, including environment edits.
    const missingRuntime = entry.command && path.isAbsolute(entry.command) && !existsSync(entry.command);
    const owned = saved?.entryHash && !missingRuntime
      ? saved.entryHash === fingerprint(entry.raw)
      : isOwnedEntry(entry.raw, saved, launcherPath, endpoint, repoRoot);
    if (!owned) {
      hosts[host] = {
        host,
        status: 'external_conflict',
        transport: entry.transport,
        configFile,
        configExists,
        skillsDirectory,
        installedSkills: skillInfo.installedSkills,
        availableSkills,
        skillsUpToDate: skillInfo.upToDate,
        launcherUpToDate,
        ...(isDismissed ? { dismissed: true } : {}),
        updatedAt: saved?.updatedAt,
        reason: `Existing opentv MCP entry is not managed by ${BRAND.displayName} installer.`,
      };
      continue;
    }

    const reasons: string[] = [];
    if (entry.transport === 'stdio') {
      if (!launcherUpToDate) {
        reasons.push(`Managed launcher points to an older ${BRAND.displayName} path or build.`);
      }
      if (missingRuntime) {
        reasons.push('Configured runtime binary path no longer exists.');
      }
      if (isMacMainAppElectronBinary(entry.command, platform)) {
        reasons.push('Configured runtime uses main macOS app binary instead of Helper or Node.');
      }
      if (!entryReferencesPath(entry.raw, launcherPath)) {
        reasons.push('Host config does not point to the current managed launcher.');
      }
    } else if (entry.transport === 'http') {
      const normalizedUrl = (entry.url ?? '').replace(/\/+$/, '');
      if (session) {
        const expected = hostEntry(host, { type: 'http', url: session.endpoint }, session);
        if (fingerprint(entry.raw) !== fingerprint(expected)) reasons.push('HTTP session authorization or address is stale.');
      } else if (normalizedUrl && normalizedUrl !== endpoint && normalizedUrl !== defaultHttpEndpoint) {
        reasons.push('Configured HTTP endpoint differs from the current address.');
      }
    }
    if (saved?.skillsDirectory && !skillInfo.upToDate) {
      reasons.push(`Bundled ${BRAND.displayName} skills need sync.`);
    }

    hosts[host] = {
      host,
      status: reasons.length > 0 ? 'outdated' : 'connected',
      transport: entry.transport,
      configFile,
      configExists,
      skillsDirectory,
      installedSkills: skillInfo.installedSkills,
      availableSkills,
      skillsUpToDate: skillInfo.upToDate,
      launcherUpToDate,
      ...(isAutoConnected ? { autoConnected: true } : {}),
      updatedAt: saved?.updatedAt,
      ...(reasons.length > 0 ? { reason: reasons.join(' ') } : {}),
    };
  }

  for (const [host, saved] of Object.entries(savedHosts)) {
    if (isSupportedMcpHost(host)) continue;
    const skillsDirectory = saved.skillsDirectory ? path.resolve(saved.skillsDirectory) : undefined;
    const skillInfo = skillsDirectory
      ? await inspectManagedSkillsInDir({ skillsDirectory, availableSkills, repoRoot, appVersion })
      : { installedSkills: [], upToDate: true };
    const stale = !launcherUpToDate || (Boolean(skillsDirectory) && !skillInfo.upToDate);
    hosts[host] = {
      host,
      status: stale ? 'outdated' : 'handoff_ready',
      transport: saved.transport,
      configExists: false,
      skillsDirectory,
      installedSkills: skillInfo.installedSkills,
      availableSkills,
      skillsUpToDate: skillInfo.upToDate,
      launcherUpToDate,
      ...(autoConnectedSet.has(host) ? { autoConnected: true } : {}),
      updatedAt: saved.updatedAt,
      ...(stale ? { reason: 'Managed launcher or bundled skills need sync.' } : {}),
    };
  }

  return {
    translocated,
    launcherPath,
    launcherExists,
    launcherUpToDate,
    availableSkills,
    appVersion,
    lastSyncedAt: rawState?.lastSyncedAt,
    lastAutoConnectAt:
      typeof rawState?.lastAutoConnectAt === 'string' ? rawState.lastAutoConnectAt : undefined,
    autoConnectedHosts,
    dismissedHosts,
    hosts,
  };
}

export interface UninstallMcpHostOptions {
  host: string;
  repoRoot?: string;
  home?: string;
  configFile?: string;
  removeSkills?: boolean;
  force?: boolean;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}

export interface UninstallMcpHostResult {
  ok: boolean;
  host: string;
  configFile?: string;
  removedConfig: boolean;
  removedSkills: string[];
  keptSharedSkills: boolean;
  removedLauncher: boolean;
}

export async function uninstallMcpHost(
  options: UninstallMcpHostOptions,
): Promise<UninstallMcpHostResult> {
  return queueSetup(() => withInstallLock(options, () => uninstallMcpHostUnlocked(options)));
}

async function uninstallMcpHostUnlocked(
  options: UninstallMcpHostOptions,
  deferLauncherRemoval = false,
): Promise<UninstallMcpHostResult> {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const host = normalizeMcpHost(options.host);
  if (!isSupportedMcpHost(host) && !isGenericHostName(host)) {
    throw new McpSetupError(
      'MCP_HOST_INVALID',
      `Unsupported host "${options.host}".`,
      400,
    );
  }

  const repoRoot = path.resolve(options.repoRoot ?? OPENTV_REPO_ROOT);
  const home = path.resolve(options.home ?? resolveOpenTvHome(env));
  const launcherPath = path.join(home, 'run-mcp.mjs');
  const statePath = path.join(home, 'install-state.json');
  const force = Boolean(options.force);
  const removeSkills = options.removeSkills !== false;
  const endpoint = defaultHttpEndpoint;

  const tx = new InstallTransaction(home);
  const changes: Change[] = [];
  const { before: stateBytes, state: rawState } = await installerState(statePath);
  const hostsMap = { ...rawState?.hosts };
  const saved = hostsMap[host];
  let configFile: string | undefined;
  let removedConfig = false;
  const prepared = rawState?.preparedHosts?.includes(host);
  const launcherReferences: NonNullable<OpenTvInstallState['launcherReferences']> = [];
  if (isSupportedMcpHost(host)) {
    configFile = path.resolve(options.configFile ?? saved?.configFile ?? defaultHostConfigPath(host, env, platform));
    const before = await readBytes(configFile);
    const { field, format, text, entry } = hostDocument(host, before);
    if (before && entry !== undefined) {
      const same = saved?.configFile === configFile ? saved : undefined;
      const owned = same?.entryHash ? fingerprint(entry) === same.entryHash
        : isOwnedEntry(entry, saved, launcherPath, endpoint, repoRoot);
      if (!owned && !force) {
        throw new McpSetupError('MCP_OWNERSHIP_CONFLICT',
          `Existing opentv MCP entry in ${configFile} is not managed by ${BRAND.displayName} installer. Pass --force to remove.`, 409);
      }
      let original: Buffer | null = null;
      try {
        if (same?.snapshot) original = await tx.original(configFile, same.snapshot);
        else if (same?.restoreEntry) throw new Error('Missing MCP snapshot');
      } catch (error) {
        // Without a baseline only remove the managed field. Never discard a
        // displaced user entry without explicit permission.
        if ((error instanceof SwitchError && error.code === 'lock_lost') || (same?.restoreEntry && !force)) throw error;
      }
      const value = same?.restoreEntry && original ? hostDocument(host, original).entry : undefined;
      if (entryReferencesPath(value, launcherPath)) launcherReferences.push({ host, configFile });
      const unchanged = same?.written === hash(before);
      const after = unchanged && (original || (same?.createdConfig && !same.snapshot && !same.restoreEntry))
        ? original : patch(format, text, [{ path: field, value }]);
      changes.push({ file: configFile, before, after, private: true });
      removedConfig = true;
    }
  }

  for (const ref of rawState?.launcherReferences ?? []) {
    if (ref.host === host && ref.configFile === configFile) continue;
    const existing = await readExistingHostEntry(ref.host, ref.configFile);
    if (existing.invalid || entryReferencesPath(existing.raw, launcherPath)) launcherReferences.push(ref);
  }

  const targetSkillsDir = saved?.skillsDirectory ? path.resolve(saved.skillsDirectory)
    : prepared ? defaultHostSkillsDir(host, env) : undefined;
  delete hostsMap[host];

  const remainingHosts = Object.values(hostsMap);
  let otherDiskHostUsesLauncher = false;
  let otherDiskHostUsesSameSkillsDir = false;
  for (const otherHost of SUPPORTED_MCP_HOSTS) {
    if (otherHost === host) continue;
    const otherSaved = Object.hasOwn(hostsMap, otherHost) ? hostsMap[otherHost] : undefined;
    let otherConfigFile: string;
    try {
      otherConfigFile = path.resolve(otherSaved?.configFile ?? defaultHostConfigPath(otherHost, env, platform));
    } catch { continue; }
    const otherEntry = await readExistingHostEntry(otherHost, otherConfigFile);
    if (!otherEntry.present) continue;
    if (entryReferencesPath(otherEntry.raw, launcherPath)) {
      otherDiskHostUsesLauncher = true;
      if (targetSkillsDir) {
        const otherSkillsDir = path.resolve(
          otherSaved?.skillsDirectory ?? defaultHostSkillsDir(otherHost, env),
        );
        if (skillDirectoryKey(otherSkillsDir) === skillDirectoryKey(targetSkillsDir)) {
          otherDiskHostUsesSameSkillsDir = true;
        }
      }
    }
  }

  const sharedSkillsStillUsed = Boolean(
    targetSkillsDir &&
      (otherDiskHostUsesSameSkillsDir ||
        remainingHosts.some(
          (rec) =>
            rec.skillsDirectory &&
            skillDirectoryKey(rec.skillsDirectory) === skillDirectoryKey(targetSkillsDir),
        )),
  );

  const removedSkills: string[] = [];
  if (removeSkills && targetSkillsDir && !sharedSkillsStillUsed && existsSync(targetSkillsDir)) {
    const entries = await readdir(targetSkillsDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const skillDir = path.join(targetSkillsDir, entry.name);
      const marker = await readSkillMarker(skillDir);
      if (marker?.managedBy === OPENTV_INSTALLER_OWNER && marker.installHome === home) {
        for (const file of await skillFiles(skillDir)) {
          const relative = path.relative(skillDir, file);
          const removal = await change(file, null);
          if (relative !== 'opentv-install.json') {
            // Early markers predate file digests. Only remove files still
            // identical to their bundled counterparts in that case.
            const source = path.join(repoRoot, 'skills', entry.name, relative);
            const expected = marker.files ? marker.files[relative] : await readBytes(source).then(b => b && hash(b));
            if (!removal.before || hash(removal.before) !== expected) continue;
          }
          changes.push(removal);
        }
        removedSkills.push(entry.name);
      }
    }
  }

  let removedLauncher = false;
  if (
    !deferLauncherRemoval && !launcherReferences.length &&
    (removedConfig || Boolean(saved) || prepared) &&
    remainingHosts.length === 0 &&
    !otherDiskHostUsesLauncher &&
    existsSync(launcherPath)
  ) {
    const launcher = await change(launcherPath, null);
    if (rawState?.launcherPath === launcherPath && matchesLauncher(rawState, decode(launcher.before))) {
      changes.push(launcher);
      removedLauncher = true;
    }
  }

  const nextDismissedHosts = normalizeHostList([
    ...normalizeHostList(rawState?.dismissedHosts),
    host,
  ]);
  const nextAutoConnectedHosts = normalizeHostList(rawState?.autoConnectedHosts).filter(
    (h) => h !== host,
  );
  const prevLastAutoConnectAt =
    typeof rawState?.lastAutoConnectAt === 'string' ? rawState.lastAutoConnectAt : undefined;

  if (rawState || existsSync(statePath) || removedConfig || Boolean(saved) || isSupportedMcpHost(host)) {
    const nextState: OpenTvInstallState = {
      managedBy: OPENTV_INSTALLER_OWNER,
      repoRoot: typeof rawState?.repoRoot === 'string' ? rawState.repoRoot : repoRoot,
      launcherPath,
      projectsDir:
        typeof rawState?.projectsDir === 'string'
          ? rawState.projectsDir
          : path.resolve(env.OPENTV_PROJECTS_DIR ?? path.join(os.homedir(), 'OpenTVProjects')),
      appVersion: rawState?.appVersion ?? OPENTV_INSTALLER_APP_VERSION,
      lastSyncedAt: new Date().toISOString(),
      ...(prevLastAutoConnectAt ? { lastAutoConnectAt: prevLastAutoConnectAt } : {}),
      ...(nextAutoConnectedHosts.length > 0 ? { autoConnectedHosts: nextAutoConnectedHosts } : {}),
      ...(nextDismissedHosts.length > 0 ? { dismissedHosts: nextDismissedHosts } : {}),
      launcherHash: rawState?.launcherHash,
      launcherReferences: launcherReferences.length ? launcherReferences : undefined,
      autoConnectDisabled: rawState?.autoConnectDisabled,
      preparedHosts: rawState?.preparedHosts?.filter(h => h !== host),
      hosts: hostsMap,
    };
    changes.push({ file: statePath, before: stateBytes, after: jsonText(nextState) });
  }
  await tx.apply(changes);
  if (targetSkillsDir) for (const name of removedSkills) await pruneSkill(path.join(targetSkillsDir, name));

  return {
    ok: true,
    host,
    configFile,
    removedConfig,
    removedSkills,
    keptSharedSkills: sharedSkillsStillUsed,
    removedLauncher,
  };
}

// Only visit hosts registered by this installer. Keep a failed record so
// another cleanup can retry it, and suppress automatic reinstallation.
export function cleanupInstalledMcpHosts(env: NodeJS.ProcessEnv = process.env) {
  return queueSetup(() => cleanupQueuedHosts(env));
}

async function cleanupQueuedHosts(env: NodeJS.ProcessEnv) {
  const home = resolveOpenTvHome(env);
  const tx = new InstallTransaction(home);
  if (!existsSync(tx.installState) && !existsSync(tx.state)) return [];
  return withInstallLock({ home, env }, async () => {
    const { state, before } = await installerState(tx.installState);
    if (!state) return [];
    const failed: string[] = [];
    const registered = new Set([...Object.keys(state.hosts), ...normalizeHostList(state.preparedHosts)]);
    await tx.apply([{ file: tx.installState, before, after: jsonText({ ...state, autoConnectDisabled: true }) }]);
    for (const host of registered) {
      try {
        await uninstallMcpHostUnlocked({ host, home, env }, true);
      } catch {
        failed.push(host);
      }
    }
    // Check all destinations after restoration, including legacy deep links
    // and non-default files that may still use the shared launcher.
    const launcher = path.join(home, 'run-mcp.mjs');
    if (!failed.length && existsSync(launcher)) {
      const removal = await change(launcher, null);
      if (state.launcherPath !== launcher || !matchesLauncher(state, decode(removal.before))) {
        return ['launcher'];
      }
      const latest = await installerState(tx.installState);
      const refs = latest.state?.launcherReferences ?? [];
      for (const host of SUPPORTED_MCP_HOSTS) {
        const paths = new Set(refs.filter(ref => ref.host === host).map(ref => ref.configFile));
        const recorded = state.hosts[host]?.configFile;
        if (recorded) paths.add(recorded);
        try {
          paths.add(defaultHostConfigPath(host, env));
        } catch { /* An unavailable profile must not hide the recorded paths. */ }
        for (const file of paths) {
          const other = await readExistingHostEntry(host, file);
          if (other.invalid && refs.some(ref => ref.host === host && ref.configFile === file)) return [host];
          if (entryReferencesPath(other.raw, launcher)) return [host];
        }
      }
      const changes = [removal];
      if (refs.length) changes.push({
        file: tx.installState, before: latest.before, after: jsonText({ ...latest.state, launcherReferences: undefined }),
      });
      await tx.apply(changes);
    }
    return failed;
  });
}

export interface SyncInstalledMcpHostsResult {
  synced: boolean;
  skippedTranslocated?: boolean;
  reason?: string;
  launcherUpdated: boolean;
  updatedHosts: string[];
  failedHosts?: string[];
  updatedSkills: string[];
  skippedSkills: string[];
}

interface SyncOptions extends Pick<SetupMcpHostOptions,
  'repoRoot' | 'home' | 'projectsDir' | 'appVersion' | 'platform' | 'execPath' | 'nodeBinary' | 'env' | 'session'> {}

export async function syncInstalledMcpHosts(options: SyncOptions = {}): Promise<SyncInstalledMcpHostsResult> {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const execPath = options.execPath ?? process.execPath;
  const repoRoot = path.resolve(options.repoRoot ?? OPENTV_REPO_ROOT);
  const home = path.resolve(options.home ?? resolveOpenTvHome(env));
  const statePath = path.join(home, 'install-state.json');

  const quickState = await readJsonTolerant<Partial<OpenTvInstallState>>(statePath);
  const quickHosts =
    quickState?.hosts && typeof quickState.hosts === 'object' && !Array.isArray(quickState.hosts)
      ? Object.keys(quickState.hosts)
      : [];
  // Cursor deep links can prepare the shared launcher without registering
  // a host. Only consider an existing installer-owned launcher in that case.
  if (quickState?.managedBy !== OPENTV_INSTALLER_OWNER ||
      (quickHosts.length === 0 && !existsSync(path.join(home, 'run-mcp.mjs')))) {
    return {
      synced: false,
      reason: 'no_installed_hosts',
      launcherUpdated: false,
      updatedHosts: [],
      updatedSkills: [],
      skippedSkills: [],
    };
  }

  if (isMacAppTranslocated({ platform, execPath, repoRoot, env })) {
    return {
      synced: false,
      skippedTranslocated: true,
      reason: 'app_translocated',
      launcherUpdated: false,
      updatedHosts: [],
      updatedSkills: [],
      skippedSkills: [],
    };
  }

  return queueSetup(() => withInstallLock(options, () => syncInstalledMcpHostsUnlocked(options)));
}

async function syncInstalledMcpHostsUnlocked(options: SyncOptions): Promise<SyncInstalledMcpHostsResult> {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const execPath = options.execPath ?? process.execPath;
  const repoRoot = path.resolve(options.repoRoot ?? OPENTV_REPO_ROOT);
  const home = path.resolve(options.home ?? resolveOpenTvHome(env));
  const projectsDir = path.resolve(
    options.projectsDir ?? env.OPENTV_PROJECTS_DIR ?? path.join(os.homedir(), 'OpenTVProjects'),
  );
  const appVersion = options.appVersion ?? OPENTV_INSTALLER_APP_VERSION;
  const launcherPath = path.join(home, 'run-mcp.mjs');
  const statePath = path.join(home, 'install-state.json');

  const rawState = await readJsonTolerant<Partial<OpenTvInstallState>>(statePath);
  const hostsMap: Record<string, HostInstallRecord> =
    rawState?.hosts && typeof rawState.hosts === 'object' && !Array.isArray(rawState.hosts)
      ? { ...(rawState.hosts as Record<string, HostInstallRecord>) }
      : {};
  const hostEntries = Object.entries(hostsMap);
  const currentLauncher = existsSync(launcherPath)
    ? await readFile(launcherPath, 'utf8').catch(() => '')
    : '';
  // Only refresh exact installer output, including launchers from before version forwarding.
  const previousRoot = rawState?.repoRoot;
  const previousProjects = rawState?.projectsDir;
  const launcherOnly = hostEntries.length === 0 && rawState?.launcherPath === launcherPath &&
    typeof previousRoot === 'string' && typeof previousProjects === 'string' &&
    [undefined, rawState.appVersion].some(desktopAppVersion => currentLauncher === buildManagedLauncherSource({
      repoRoot: previousRoot, projectsDir: previousProjects, desktopAppVersion,
    }));
  if (rawState?.managedBy !== OPENTV_INSTALLER_OWNER || (hostEntries.length === 0 && !launcherOnly)) {
    return {
      synced: false,
      reason: 'no_installed_hosts',
      launcherUpdated: false,
      updatedHosts: [],
      updatedSkills: [],
      skippedSkills: [],
    };
  }

  const tx = new InstallTransaction(home);
  const expectedLauncher = managedLauncherForRuntime(repoRoot, projectsDir, env, appVersion);
  let launcherUpdated = false;
  if (currentLauncher !== expectedLauncher) {
    await tx.apply([await change(launcherPath, expectedLauncher)]);
    launcherUpdated = true;
  }

  // Heal stale runtime command paths in owned stdio host configs (e.g. moved/upgraded Electron app).
  const nodeRuntime = resolveExternalNodeRuntime({
    explicitNodeBinary: options.nodeBinary,
    env,
    platform,
    execPath,
  });
  const updatedHosts: string[] = [];
  const failedHosts: string[] = [];
  for (const [host, record] of hostEntries) {
    if (!isSupportedMcpHost(host)) continue;
    let configFile: string;
    try {
      configFile = path.resolve(record.configFile ?? defaultHostConfigPath(host, env, platform));
    } catch {
      failedHosts.push(host);
      continue;
    }
    const existing = await readExistingHostEntry(host, configFile);
    if (existing.invalid) {
      failedHosts.push(host);
      continue;
    }
    if (record.transport === 'http') {
      const session = options.session;
      if (!session || !existing.present) continue;
      const profile = sessionProfile(session, env);
      if (record.desktopEndpoint ? record.desktopEndpoint !== profile : profile !== 'stable') continue;
      // Legacy custom URLs have no ownership flag. Adopt only a stock entry
      // on the live Studio port, or the historical default.
      if (!record.desktopEndpoint && (record.endpoint ?? defaultHttpEndpoint) !== defaultHttpEndpoint) {
        if (record.endpoint !== session.endpoint || !isStudioEndpoint(session.endpoint) ||
            fingerprint(existing.raw) !== fingerprint(hostEntry(host, { type: 'http', url: session.endpoint }))) continue;
      }
      if (existing.transport !== 'http' || !isStudioEndpoint(existing.url)) { failedHosts.push(host); continue; }
      const next = hostEntry(host, { type: 'http', url: session.endpoint }, session);
      if (fingerprint(existing.raw) === fingerprint(next)) continue;
      try {
        await setupMcpHostUnlocked({ ...options, host, transport: 'http', configFile, installSkills: false });
        updatedHosts.push(host);
      } catch { failedHosts.push(host); }
      continue;
    }
    if (!existing.present || existing.transport !== 'stdio') continue;
    if (!existing.command || !record.launcherPath || !entryReferencesPath(existing.raw, record.launcherPath)) continue;
    const staleCommand = path.isAbsolute(existing.command) && !existsSync(existing.command) &&
      existing.command !== nodeRuntime.command;
    const staleElectronMain =
      isMacMainAppElectronBinary(existing.command, platform) &&
      existing.command !== nodeRuntime.command;
    // Finder can leave both bundles installed. The old Helper still exists in
    // that case, but must not run the new sidecar. Use the runtime from the
    // running bundle even when Squirrel retained its original outer name.
    const oldHelper = platform === 'darwin' && repoRoot.endsWith('.app/Contents/Resources/app-server') &&
      isLegacyMacHelper(existing.command) &&
      existing.command !== nodeRuntime.command;
    if (!staleCommand && !staleElectronMain && !oldHelper && record.launcherPath === launcherPath) continue;

    try {
      await setupMcpHostUnlocked(
        { ...options, host, transport: 'stdio', endpoint: record.endpoint ?? defaultHttpEndpoint,
          repoRoot, home, projectsDir, configFile, skillsDirectory: record.skillsDirectory, installSkills: false },
        { repair: true },
      );
      updatedHosts.push(host);
    } catch {
      failedHosts.push(host);
    }
  }

  const availableSkills = await listBundledSkills(repoRoot);
  const updatedSkills = new Set<string>();
  const skippedSkills = new Set<string>();
  const directories = new Map<string, boolean>();
  for (const [host, record] of hostEntries) {
    if (!record.skillsDirectory) continue;
    const skillsDirectory = path.resolve(record.skillsDirectory);
    const key = skillDirectoryKey(skillsDirectory);
    if (!directories.has(key)) directories.set(key, await syncSkillsNonDestructive({
      repoRoot, skillsDirectory, availableSkills, home, host, appVersion, updatedSkills, skippedSkills,
    }));
    if (!directories.get(key) && !failedHosts.includes(host)) failedHosts.push(host);
  }

  const stateChanged =
    launcherUpdated ||
    updatedSkills.size > 0 ||
    updatedHosts.length > 0 ||
    normalizeForMatch(rawState?.repoRoot ?? '') !== normalizeForMatch(repoRoot) ||
    normalizeForMatch(rawState?.projectsDir ?? '') !== normalizeForMatch(projectsDir) ||
    rawState?.appVersion !== appVersion;

  if (stateChanged) {
    const { before, state } = await installerState(statePath);
    if (!state) throw new McpSetupError('MCP_CONFIG_INVALID', 'Missing installer state.');
    const nextState = {
      ...state, repoRoot, launcherPath, launcherHash: hash(expectedLauncher),
      projectsDir, appVersion, lastSyncedAt: new Date().toISOString(),
    };
    await tx.apply([{ file: statePath, before, after: jsonText(nextState) }]);
  }

  return {
    synced: stateChanged,
    launcherUpdated,
    updatedHosts,
    ...(failedHosts.length > 0 ? { failedHosts } : {}),
    updatedSkills: [...updatedSkills],
    skippedSkills: [...skippedSkills],
  };
}

export interface DetectInstalledMcpHostsOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  exists?: (candidate: string) => boolean;
  isExecutable?: (candidate: string) => boolean;
  applicationsDirs?: string[];
}

function findExecutableInDirs(
  binaryNames: readonly string[],
  searchDirs: readonly string[],
  platform: NodeJS.Platform,
  checkExecutable: (candidate: string) => boolean,
): boolean {
  const extensions = platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];
  for (const dir of searchDirs) {
    for (const name of binaryNames) {
      for (const ext of extensions) {
        if (checkExecutable(path.join(dir, `${name}${ext}`))) {
          return true;
        }
      }
    }
  }
  return false;
}

export function detectInstalledMcpHosts(
  options: DetectInstalledMcpHostsOptions = {},
): SupportedMcpHost[] {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const exists = options.exists ?? existsSync;
  const checkExecutable = options.isExecutable ?? (options.exists ?? isExecutableSync);
  const homeDir = env.HOME || env.USERPROFILE || os.homedir();
  const dirs = (env.PATH ?? env.Path) === '' ? [] : searchDirs(env, platform);
  const macAppDirs =
    platform === 'darwin'
      ? (options.applicationsDirs ?? ['/Applications', path.join(homeDir, 'Applications')])
      : [];

  const hasMacApp = (bundleName: string): boolean =>
    macAppDirs.some((dir) => exists(path.join(dir, bundleName)));

  const detected: SupportedMcpHost[] = [];
  for (const host of SUPPORTED_MCP_HOSTS) {
    let configFile: string;
    try {
      configFile = path.resolve(defaultHostConfigPath(host, env, platform));
    } catch { continue; }
    let present = exists(configFile);

    if (!present) {
      switch (host) {
        case 'codex':
          present =
            findExecutableInDirs(['codex'], dirs, platform, checkExecutable);
          break;
        case 'claude': {
          // Do not treat bare ~/.claude as Claude Code: claude-desktop skills also create ~/.claude/skills.
          const claudeDir = env.CLAUDE_CONFIG_DIR?.trim() || path.join(homeDir, '.claude');
          const hasClaudeCodeArtifacts = [
            'settings.json',
            'settings.local.json',
            '.credentials.json',
          ].some((entry) => exists(path.join(claudeDir, entry)));
          present =
            hasClaudeCodeArtifacts ||
            findExecutableInDirs(['claude'], dirs, platform, checkExecutable);
          break;
        }
        case 'claude-desktop': {
          const hasWinApp =
            platform === 'win32' &&
            exists(
              path.join(
                env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local'),
                'AnthropicClaude',
                'claude.exe',
              ),
            );
          present = hasMacApp('Claude.app') || hasWinApp;
          break;
        }
        case 'agy':
          present =
            hasMacApp('Antigravity.app') ||
            findExecutableInDirs(['agy', 'antigravity'], dirs, platform, checkExecutable);
          break;
        case 'cursor': {
          const hasWinApp =
            platform === 'win32' &&
            exists(
              path.join(
                env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local'),
                'Programs',
                'cursor',
                'Cursor.exe',
              ),
            );
          present =
            hasMacApp('Cursor.app') ||
            hasWinApp ||
            findExecutableInDirs(['cursor', 'cursor-agent'], dirs, platform, checkExecutable);
          break;
        }
        case 'hermes':
          present = findExecutableInDirs(['hermes'], dirs, platform, checkExecutable);
          break;
        case 'opencode':
          present =
            findExecutableInDirs(['opencode'], dirs, platform, checkExecutable);
          break;
      }
    }

    if (present) {
      detected.push(host);
    }
  }
  return detected;
}

export interface BootstrapMcpHostsOptions {
  session?: McpSession;
  repoRoot?: string;
  home?: string;
  projectsDir?: string;
  endpoint?: string;
  appVersion?: string;
  installSkills?: boolean;
  dryRun?: boolean;
  platform?: NodeJS.Platform;
  execPath?: string;
  nodeBinary?: string;
  env?: NodeJS.ProcessEnv;
  exists?: (candidate: string) => boolean;
  isExecutable?: (candidate: string) => boolean;
  applicationsDirs?: string[];
}

export interface BootstrapMcpHostsResult {
  bootstrapped: boolean;
  dryRun?: boolean;
  skippedTranslocated?: boolean;
  skippedEphemeralMount?: boolean;
  reason?: string;
  detectedHosts: SupportedMcpHost[];
  connectedHosts: SupportedMcpHost[];
  alreadyConnectedHosts: SupportedMcpHost[];
  skippedDismissedHosts: SupportedMcpHost[];
  skippedConflictHosts: SupportedMcpHost[];
  failedHosts?: SupportedMcpHost[];
  updatedSkills: string[];
  skippedSkills: string[];
}

async function syncSkillsNonDestructive(options: {
  repoRoot: string;
  skillsDirectory: string;
  availableSkills: string[];
  home: string;
  host: string;
  appVersion: string;
  updatedSkills: Set<string>;
  skippedSkills: Set<string>;
}): Promise<boolean> {
  const tx = new InstallTransaction(options.home);
  let complete = true;
  for (const skillName of options.availableSkills) {
    const srcDir = path.resolve(options.repoRoot, 'skills', skillName);
    const targetDir = path.resolve(options.skillsDirectory, skillName);
    if (targetDir === srcDir) continue;
    try {
      if (!await needsAutomaticSkillCopy(targetDir, options, options.skippedSkills)) continue;
      await tx.apply(await stageManagedSkills([{ skillName, srcDir, targetDir }], options));
      options.updatedSkills.add(skillName);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code ?? '';
      if (code === 'lock_lost' || code === 'recovery_failed') throw error;
      await tx.load();
      complete = false;
      options.skippedSkills.add(skillName);
      console.warn('[opentv-mcp] Skill skipped', skillName, ['EACCES', 'EROFS', 'EPERM'].includes(code) ? code : 'write_failed');
    }
  }
  return complete;
}

export function shouldAutoConnectMcpOnStartup(
  env: NodeJS.ProcessEnv = process.env,
  options: { isCandidate?: boolean } = {},
): boolean {
  if (env.OPENTV_AUTO_CONNECT_MCP === '0') return false;
  const ci = env.CI?.trim().toLowerCase();
  if ((ci && ci !== '0' && ci !== 'false') || env.NODE_ENV === 'test' || env.NODE_TEST_CONTEXT) {
    return false;
  }
  if (env.OPENTV_AUTO_CONNECT_MCP === '1') return true;
  if (env.OPENTV_DEV_MODE === '1' || env.OPENTV_DESKTOP_PACKAGED === '0') return false;
  const isCandidate = options.isCandidate ?? Boolean(desktopEnvironment?.candidate || desktopEnvironment?.testChannel);
  if (isCandidate) return false;
  return env.OPENTV_DESKTOP_APP === '1';
}

export async function bootstrapDetectedMcpHosts(
  options: BootstrapMcpHostsOptions = {},
): Promise<BootstrapMcpHostsResult> {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const execPath = options.execPath ?? process.execPath;
  const repoRoot = path.resolve(options.repoRoot ?? OPENTV_REPO_ROOT);
  const dryRun = Boolean(options.dryRun);

  if (env.OPENTV_AUTO_CONNECT_MCP === '0') {
    return {
      bootstrapped: false,
      ...(dryRun ? { dryRun: true } : {}),
      reason: 'disabled',
      detectedHosts: [],
      connectedHosts: [],
      alreadyConnectedHosts: [],
      skippedDismissedHosts: [],
      skippedConflictHosts: [],
      updatedSkills: [],
      skippedSkills: [],
    };
  }

  if (isMacAppTranslocated({ platform, execPath, repoRoot, env })) {
    return {
      bootstrapped: false,
      ...(dryRun ? { dryRun: true } : {}),
      skippedTranslocated: true,
      reason: 'app_translocated',
      detectedHosts: [],
      connectedHosts: [],
      alreadyConnectedHosts: [],
      skippedDismissedHosts: [],
      skippedConflictHosts: [],
      updatedSkills: [],
      skippedSkills: [],
    };
  }

  if (isEphemeralLinuxAppImage({ platform, execPath, repoRoot, env })) {
    return {
      bootstrapped: false,
      ...(dryRun ? { dryRun: true } : {}),
      skippedEphemeralMount: true,
      reason: 'ephemeral_appimage',
      detectedHosts: [],
      connectedHosts: [],
      alreadyConnectedHosts: [],
      skippedDismissedHosts: [],
      skippedConflictHosts: [],
      updatedSkills: [],
      skippedSkills: [],
    };
  }

  if (dryRun) {
    return bootstrapDetectedMcpHostsUnlocked(options);
  }

  return queueSetup(() => withInstallLock(options, () => bootstrapDetectedMcpHostsUnlocked(options)));
}

async function bootstrapDetectedMcpHostsUnlocked(
  options: BootstrapMcpHostsOptions,
): Promise<BootstrapMcpHostsResult> {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const execPath = options.execPath ?? process.execPath;
  const repoRoot = path.resolve(options.repoRoot ?? OPENTV_REPO_ROOT);
  const home = path.resolve(options.home ?? resolveOpenTvHome(env));
  const projectsDir = path.resolve(
    options.projectsDir ?? env.OPENTV_PROJECTS_DIR ?? path.join(os.homedir(), 'OpenTVProjects'),
  );
  const endpoint = (options.endpoint?.trim() || options.session?.endpoint || defaultHttpEndpoint).replace(/\/+$/, '');
  const appVersion = options.appVersion ?? OPENTV_INSTALLER_APP_VERSION;
  const installSkills = options.installSkills !== false;
  const dryRun = Boolean(options.dryRun);
  const launcherPath = path.join(home, 'run-mcp.mjs');
  const statePath = path.join(home, 'install-state.json');

  const detectedHosts = detectInstalledMcpHosts({
    env,
    platform,
    exists: options.exists,
    isExecutable: options.isExecutable,
    applicationsDirs: options.applicationsDirs,
  });

  if (detectedHosts.length === 0) {
    return {
      bootstrapped: false,
      ...(dryRun ? { dryRun: true } : {}),
      reason: 'no_detected_hosts',
      detectedHosts: [],
      connectedHosts: [],
      alreadyConnectedHosts: [],
      skippedDismissedHosts: [],
      skippedConflictHosts: [],
      updatedSkills: [],
      skippedSkills: [],
    };
  }

  const rawState = await readJsonTolerant<Partial<OpenTvInstallState>>(statePath);
  const hostsMap: Record<string, HostInstallRecord> =
    rawState?.hosts && typeof rawState.hosts === 'object' && !Array.isArray(rawState.hosts)
      ? { ...(rawState.hosts as Record<string, HostInstallRecord>) }
      : {};
  const dismissedHosts = normalizeHostList(rawState?.dismissedHosts);
  const dismissedSet = new Set(rawState?.autoConnectDisabled ? detectedHosts : dismissedHosts);
  const connectedHosts: SupportedMcpHost[] = [];
  const alreadyConnectedHosts: SupportedMcpHost[] = [];
  const skippedDismissedHosts: SupportedMcpHost[] = [];
  const skippedConflictHosts: SupportedMcpHost[] = [];
  const failedHosts: SupportedMcpHost[] = [];
  const updatedSkills = new Set<string>();
  const skippedSkills = new Set<string>();
  const installedDirs = new Set<string>();
  for (const host of detectedHosts) {
    if (Object.hasOwn(hostsMap, host)) {
      alreadyConnectedHosts.push(host);
      continue;
    }
    if (dismissedSet.has(host)) {
      skippedDismissedHosts.push(host);
      continue;
    }

    let configFile: string;
    try {
      configFile = path.resolve(defaultHostConfigPath(host, env, platform));
    } catch {
      failedHosts.push(host);
      continue;
    }
    const existing = await readExistingHostEntry(host, configFile);
    const legacy = existing.transport === 'http' && existing.url === defaultHttpEndpoint;
    if (existing.present && ((legacy && sessionProfile(options.session, env) !== 'stable') ||
        !isOwnedEntry(existing.raw, undefined, launcherPath, endpoint, repoRoot))) {
      skippedConflictHosts.push(host);
      continue;
    }

    const hostTransport: 'stdio' | 'http' =
      existing.present && existing.transport === 'http' ? 'http' : 'stdio';
    const hostEndpoint = options.session ? endpoint : legacy ? undefined :
      hostTransport === 'http' && existing.url ? existing.url.replace(/\/+$/, '') : endpoint;
    const skillsDirectory = installSkills
      ? path.resolve(defaultHostSkillsDir(host, env))
      : undefined;

    try {
      const sharedSkills = Boolean(skillsDirectory && installedDirs.has(skillDirectoryKey(skillsDirectory)));
      const result = await setupMcpHostUnlocked({
        host, transport: hostTransport, session: options.session, endpoint: hostEndpoint, repoRoot, home, projectsDir, configFile,
        skillsDirectory, installSkills, dryRun, nodeBinary: options.nodeBinary, appVersion, platform, execPath, env,
      }, { auto: !existing.present, sharedSkills, skipConflicts: skippedSkills });
      if (skillsDirectory) installedDirs.add(skillDirectoryKey(skillsDirectory));
      connectedHosts.push(host);
      if (!dryRun) for (const name of result.installedSkills) updatedSkills.add(name);
    } catch {
      failedHosts.push(host);
    }
  }

  return {
    bootstrapped: !dryRun && connectedHosts.length > 0,
    ...(dryRun ? { dryRun: true } : {}),
    ...(connectedHosts.length === 0 ? { reason: 'up_to_date' } : {}),
    detectedHosts,
    connectedHosts,
    alreadyConnectedHosts,
    skippedDismissedHosts,
    skippedConflictHosts,
    ...(failedHosts.length > 0 ? { failedHosts } : {}),
    updatedSkills: [...updatedSkills],
    skippedSkills: [...skippedSkills],
  };
}
