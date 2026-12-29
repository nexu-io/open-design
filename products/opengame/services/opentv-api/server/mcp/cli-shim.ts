import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { chmod, lstat, mkdir, readFile, readlink, realpath, rm, symlink, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { desktopEnvironment } from '../../../../packages/opentv-shared/api-environment.ts';
import { atomicWrite as writeTextAtomic, readBytes, withConfigLock } from '../agent-models/engine/io.ts';
import { cliArgs, REPO_ROOT } from '../paths.ts';
import {
  isEphemeralLinuxAppImage,
  isMacAppTranslocated,
  OPENTV_INSTALLER_APP_VERSION,
  OPENTV_INSTALLER_OWNER,
  resolveExternalNodeRuntime,
} from './hosts.ts';
import { resolveOpenTvHome } from './runtime-state.ts';

export interface CliShimOptions {
  repoRoot?: string;
  home?: string;
  projectsDir?: string;
  nodeBinary?: string;
  desktopAppPath?: string;
  platform?: NodeJS.Platform;
  execPath?: string;
  env?: NodeJS.ProcessEnv;
  linkToBinDir?: string;
  startup?: boolean;
  appVersion?: string;
}

export interface CliShimInstallResult {
  binDir: string;
  shimPath: string;
  cmdShimPath?: string;
  linkedPath?: string;
  nodeCommand: string;
  inPath: boolean;
  pathHint: string;
}

const SAFE_ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function assertSafeEnvKey(key: string): string {
  if (!SAFE_ENV_KEY_RE.test(key)) {
    throw new Error(`Unsafe environment variable name for CLI shim: "${key}"`);
  }
  return key;
}

function assertSingleLine(value: string, label: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw new Error(`Invalid control characters in ${label} for CLI shim`);
  }
  return value;
}

function shellQuote(value: string): string {
  assertSingleLine(value, 'POSIX shim argument');
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function escapeCmdDoubleQuoted(value: string): string {
  assertSingleLine(value, 'Windows CMD shim argument');
  // Inside double quotes in cmd.exe, % still expands variables and " terminates the quote.
  return value.replaceAll('%', '%%').replaceAll('"', '""');
}

function cmdQuote(value: string): string {
  return `"${escapeCmdDoubleQuoted(value)}"`;
}

function escapeCmdSetValue(value: string): string {
  assertSingleLine(value, 'Windows CMD set value');
  // In `set "KEY=VALUE"`, quotes protect &, |, <, >, ^, spaces — only % and " break out.
  // Reject double quotes in set values since cmd `set "K=V"` cannot safely embed literal quotes.
  if (value.includes('"')) {
    throw new Error(`Unsupported quote character in Windows CLI shim value: ${value}`);
  }
  return value.replaceAll('%', '%%');
}

export function isEphemeralWindowsPortable(options: {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
} = {}): boolean {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32') return false;
  const env = options.env ?? process.env;
  return Boolean(env.PORTABLE_EXECUTABLE_DIR?.trim() || env.PORTABLE_EXECUTABLE_FILE?.trim());
}

const disabledFlag = (home: string) => path.join(home, 'cli-auto-install-disabled');

export function shouldSyncCliShimOnStartup(options: {
  repoRoot?: string;
  platform?: NodeJS.Platform;
  execPath?: string;
  env?: NodeJS.ProcessEnv;
} = {}): boolean {
  const env = options.env ?? process.env;
  if (env.CI || env.NODE_TEST_CONTEXT || env.OPENTV_DEV_MODE === '1') return false;
  if (desktopEnvironment?.candidate || desktopEnvironment?.testChannel) return false;
  if (
    isMacAppTranslocated(options) ||
    isEphemeralLinuxAppImage(options) ||
    isEphemeralWindowsPortable(options)
  ) {
    return false;
  }
  return !existsSync(disabledFlag(resolveOpenTvHome(env)));
}

export function buildManagedCliPosixShim(options: {
  repoRoot: string;
  projectsDir: string;
  nodeCommand: string;
  nodeEnv?: Record<string, string>;
  packaged?: boolean;
  appVersion?: string;
}): string {
  const repoRoot = path.resolve(options.repoRoot);
  const projectsDir = path.resolve(options.projectsDir);
  const entryArgs = cliArgs(repoRoot, options.packaged);
  const envLines: string[] = [];
  if (options.nodeEnv) {
    for (const [k, v] of Object.entries(options.nodeEnv)) {
      envLines.push(`export ${assertSafeEnvKey(k)}=${shellQuote(v)}`);
    }
  }
  const appVersion = options.appVersion?.trim();
  if (appVersion) {
    envLines.push(
      `if [ -z "\${OPENTV_APP_VERSION:-}" ]; then export OPENTV_APP_VERSION=${shellQuote(appVersion)}; fi`,
    );
  }
  envLines.push(
    `if [ -z "\${OPENTV_PROJECTS_DIR:-}" ]; then export OPENTV_PROJECTS_DIR=${shellQuote(projectsDir)}; fi`,
  );

  return [
    '#!/usr/bin/env sh',
    `# Managed by ${BRAND.displayName} — fixed local \`opentv\` CLI launcher.`,
    'set -eu',
    ...envLines,
    `exec ${shellQuote(options.nodeCommand)} ${entryArgs.map(shellQuote).join(' ')} "$@"`,
    '',
  ].join('\n');
}

export function buildManagedCliWindowsCmdShim(options: {
  repoRoot: string;
  projectsDir: string;
  nodeCommand: string;
  nodeEnv?: Record<string, string>;
  packaged?: boolean;
  appVersion?: string;
}): string {
  const repoRoot = path.resolve(options.repoRoot);
  const projectsDir = path.resolve(options.projectsDir);
  const entryArgs = cliArgs(repoRoot, options.packaged);
  const lines = [
    '@echo off',
    'setlocal',
  ];
  if (options.nodeEnv) {
    for (const [k, v] of Object.entries(options.nodeEnv)) {
      lines.push(`set "${assertSafeEnvKey(k)}=${escapeCmdSetValue(v)}"`);
    }
  }
  const appVersion = options.appVersion?.trim();
  if (appVersion) {
    lines.push(`if not defined OPENTV_APP_VERSION set "OPENTV_APP_VERSION=${escapeCmdSetValue(appVersion)}"`);
  }
  lines.push(`if not defined OPENTV_PROJECTS_DIR set "OPENTV_PROJECTS_DIR=${escapeCmdSetValue(projectsDir)}"`);
  lines.push(`${cmdQuote(options.nodeCommand)} ${entryArgs.map(cmdQuote).join(' ')} %*`);
  lines.push('exit /b %ERRORLEVEL%');
  lines.push('');
  return lines.join('\r\n');
}

function isDirInPath(dir: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean {
  const delimiter = platform === 'win32' ? ';' : path.delimiter;
  const raw = env.PATH || '';
  const target = platform === 'win32' ? path.resolve(dir).toLowerCase() : path.resolve(dir);
  return raw
    .split(delimiter)
    .filter(Boolean)
    .some((entry) => {
      const normalized = platform === 'win32' ? path.resolve(entry).toLowerCase() : path.resolve(entry);
      return normalized === target;
    });
}

interface ManagedLink {
  file: string;
  identity: string;
}

async function linkIdentity(file: string) {
  const stat = await lstat(file, { bigint: true });
  if (!stat.isSymbolicLink()) return;
  return JSON.stringify([await realpath(path.dirname(file)), String(stat.dev), String(stat.ino), String(stat.ctimeNs)]);
}

function managedLinks(state: { managedBy?: unknown; linkedPaths?: unknown }): ManagedLink[] {
  if (state.managedBy !== OPENTV_INSTALLER_OWNER || !Array.isArray(state.linkedPaths)) return [];
  return state.linkedPaths.filter((link): link is ManagedLink =>
    typeof link?.file === 'string' && path.isAbsolute(link.file) && path.basename(link.file) === 'opentv' &&
    typeof link.identity === 'string');
}

interface ExistingCliState {
  linkedPaths?: ManagedLink[];
  desktopAppPath?: string;
  appVersion?: string;
}

function normalizeStoredAppVersion(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return undefined;
  if (trimmed === '0.1.0') return undefined;
  return trimmed;
}

async function readExistingCliState(cliStatePath: string): Promise<ExistingCliState> {
  if (!existsSync(cliStatePath)) return {};
  try {
    const parsed = JSON.parse(await readFile(cliStatePath, 'utf8')) as {
      managedBy?: unknown;
      linkedPaths?: unknown;
      desktopAppPath?: unknown;
      appVersion?: unknown;
    };
    const state: ExistingCliState = { linkedPaths: managedLinks(parsed) };
    if (typeof parsed.desktopAppPath === 'string' && parsed.desktopAppPath.trim() && existsSync(parsed.desktopAppPath.trim())) {
      state.desktopAppPath = parsed.desktopAppPath.trim();
    }
    const appVersion = normalizeStoredAppVersion(parsed.appVersion);
    if (appVersion) state.appVersion = appVersion;
    return state;
  } catch {
    // Ignore corrupt state
    return {};
  }
}

export async function installManagedCliShim(options: CliShimOptions = {}): Promise<CliShimInstallResult> {
  const env = options.env ?? process.env;
  const home = path.resolve(options.home ?? resolveOpenTvHome(env));
  const lockHome = path.basename(home) === '.opentv' ? path.dirname(home) : home;

  return await withConfigLock(lockHome, async () => {
    if (options.startup && existsSync(disabledFlag(home))) throw new Error('CLI installation disabled by cleanup');
    const platform = options.platform ?? process.platform;
    const execPath = options.execPath ?? process.execPath;
    const repoRoot = path.resolve(options.repoRoot ?? REPO_ROOT);
    const projectsDir = path.resolve(
      options.projectsDir ?? env.OPENTV_PROJECTS_DIR ?? path.join(os.homedir(), 'OpenTVProjects'),
    );
    const binDir = path.join(home, 'bin');
    await mkdir(binDir, { recursive: true });

    const nodeRuntime = resolveExternalNodeRuntime({
      explicitNodeBinary: options.nodeBinary,
      env,
      platform,
      execPath,
    });

    const cliStatePath = path.join(home, 'cli-state.json');
    const existingState = await readExistingCliState(cliStatePath);
    const appVersion =
      options.appVersion?.trim() ||
      env.OPENTV_APP_VERSION?.trim() ||
      existingState.appVersion ||
      OPENTV_INSTALLER_APP_VERSION;

    const posixShimPath = path.join(binDir, 'opentv');
    const posixSource = buildManagedCliPosixShim({
      repoRoot,
      projectsDir,
      nodeCommand: nodeRuntime.command,
      nodeEnv: nodeRuntime.env,
      appVersion,
    });
    await writeTextAtomic(posixShimPath, posixSource);
    if (platform !== 'win32') {
      await chmod(posixShimPath, 0o755);
    }

    let cmdShimPath: string | undefined;
    if (platform === 'win32') {
      cmdShimPath = path.join(binDir, 'opentv.cmd');
      const cmdSource = buildManagedCliWindowsCmdShim({
        repoRoot,
        projectsDir,
        nodeCommand: nodeRuntime.command,
        nodeEnv: nodeRuntime.env,
        appVersion,
      });
      await writeTextAtomic(cmdShimPath, cmdSource);
    }

    // Preserve any existing valid desktopAppPath when syncing from a non-desktop server.
    const desktopAppPath =
      options.desktopAppPath?.trim() ||
      env.OPENTV_DESKTOP_APP_PATH?.trim() ||
      existingState.desktopAppPath;

    const linkedPaths = new Map(existingState.linkedPaths?.map(link => [link.file, link]));
    const saveState = () => writeTextAtomic(
      cliStatePath,
      JSON.stringify(
        {
          managedBy: OPENTV_INSTALLER_OWNER,
          appVersion,
          repoRoot,
          projectsDir,
          binDir,
          shimPath: platform === 'win32' ? (cmdShimPath ?? posixShimPath) : posixShimPath,
          nodeCommand: nodeRuntime.command,
          ...(linkedPaths.size ? { linkedPaths: [...linkedPaths.values()] } : {}),
          ...(desktopAppPath ? { desktopAppPath } : {}),
          updatedAt: new Date().toISOString(),
        },
        null,
        2,
      ) + '\n',
    );

    await saveState();
    if (!options.startup) await rm(disabledFlag(home), { force: true });

    // Optionally create/refresh symlink inside a user PATH bin dir (handling dangling symlinks safely).
    let linkedPath: string | undefined;
    if (options.linkToBinDir && platform !== 'win32') {
      const linkDir = path.resolve(options.linkToBinDir);
      await mkdir(linkDir, { recursive: true });
      const targetLink = path.join(linkDir, 'opentv');
      let canWriteLink = true;
      try {
        const st = await lstat(targetLink);
        if (st.isSymbolicLink()) {
          const existingTarget = await readlink(targetLink);
          if (path.resolve(linkDir, existingTarget) === posixShimPath) {
            canWriteLink = false;
            linkedPath = targetLink;
          } else {
            await rm(targetLink, { force: true });
          }
        } else {
          canWriteLink = false;
        }
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
          canWriteLink = false;
        }
      }
      if (canWriteLink) {
        await symlink(posixShimPath, targetLink);
        const identity = await linkIdentity(targetLink);
        if (identity) linkedPaths.set(targetLink, { file: targetLink, identity });
        await saveState();
        linkedPath = targetLink;
      }
    }

    const inPath =
      isDirInPath(binDir, env, platform) ||
      (linkedPath ? isDirInPath(path.dirname(linkedPath), env, platform) : false);

    const pathHint =
      platform === 'win32'
        ? `Add "${binDir}" to your user PATH (e.g. setx PATH "%PATH%;${binDir}").`
        : `Add to your shell profile (~/.zshrc or ~/.bashrc): export PATH="${binDir}:$PATH"`;

    return {
      binDir,
      shimPath: platform === 'win32' ? (cmdShimPath ?? posixShimPath) : posixShimPath,
      ...(cmdShimPath ? { cmdShimPath } : {}),
      ...(linkedPath ? { linkedPath } : {}),
      nodeCommand: nodeRuntime.command,
      inPath,
      pathHint,
    };
  });
}

// Only delete regular files at the fixed install paths. Additional recorded
// PATH entries have to be symlinks with the exact installer-generated target.
export async function uninstallManagedCliShim(env: NodeJS.ProcessEnv, desktop = desktopEnvironment) {
  // Candidate builds share the stable CLI home but never provision its launcher.
  if (desktop?.candidate || desktop?.testChannel) return;
  const home = resolveOpenTvHome(env);
  const stateFile = path.join(home, 'cli-state.json');
  const lockHome = path.basename(home) === '.opentv' ? path.dirname(home) : home;
  await withConfigLock(lockHome, async () => {
    // Do not let the next startup undo cleanup or overwrite an edited shim.
    // An explicit install-shim command re-enables automatic refresh.
    await writeTextAtomic(disabledFlag(home), '1\n');
    const bytes = await readBytes(stateFile);
    if (!bytes) return;
    const state = JSON.parse(bytes.toString('utf8'));
    const binDir = path.join(home, 'bin');
    const posix = path.join(binDir, 'opentv');
    const cmd = path.join(binDir, 'opentv.cmd');
    if (state?.managedBy !== OPENTV_INSTALLER_OWNER || state.binDir !== binDir ||
        (state.shimPath !== posix && state.shimPath !== cmd)) {
      throw new Error('Unrecognized CLI installation');
    }
    if (existsSync(binDir) && !(await lstat(binDir)).isDirectory()) throw new Error('Unexpected CLI directory');
    const { repoRoot, projectsDir, nodeCommand, appVersion } = state;
    const files = [posix];
    if (state.shimPath === cmd) files.push(cmd);
    for (const file of files) {
      const current = await readBytes(file);
      if (!current) continue;
      // Legacy state records neither the installer format nor the Electron fallback.
      const build = file === cmd ? buildManagedCliWindowsCmdShim : buildManagedCliPosixShim;
      const matches = [true, false].some(packaged =>
        [undefined, { ELECTRON_RUN_AS_NODE: '1' }].some(nodeEnv => {
          const expected = build({ repoRoot, projectsDir, nodeCommand, appVersion, nodeEnv, packaged });
          return current.equals(Buffer.from(expected)) || (file === posix && BRAND.legacy.displayNames.some(name =>
            current.equals(Buffer.from(expected.replace('# Managed by ' + BRAND.displayName + ' —', '# Managed by ' + name + ' —')))));
        }));
      if (!matches) throw new Error('CLI shim has been modified');
    }
    for (const { file, identity } of managedLinks(state)) {
      try {
        if (await linkIdentity(file) === identity && await readlink(file) === posix) await unlink(file);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
      }
    }
    for (const file of files) await rm(file, { force: true });
    await rm(stateFile);
  });
}
