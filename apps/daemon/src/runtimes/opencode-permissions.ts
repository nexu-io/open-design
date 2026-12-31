import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { agentCapabilities } from './capabilities.js';
import { execAgentFile } from './invocation.js';
import type {
  RuntimeAgentDef,
  RuntimeCapabilityMap,
  RuntimeContext,
} from './types.js';

export const OPENCODE_SKIP_PERMISSIONS_FLAG = '--dangerously-skip-permissions';
export const OPENCODE_WORKSPACE_DIR_FLAG = '--dir';
export const OPENCODE_PURE_FLAG = '--pure';
export const OPENCODE_VARIANT_FLAG = '--variant';

// Adapters declare only the capability keys their own argv uses. `pureMode` is
// consumed by connection tests, `variant` by the OpenCode adapter, and
// `workspaceDir`/`skipPermissions` by both OpenCode adapters.
export const OPENCODE_RUN_CAPABILITY = {
  helpArgs: ['run', '--help'],
  capabilityFlags: {
    [OPENCODE_SKIP_PERMISSIONS_FLAG]: 'skipPermissions',
    [OPENCODE_WORKSPACE_DIR_FLAG]: 'workspaceDir',
    [OPENCODE_PURE_FLAG]: 'pureMode',
    [OPENCODE_VARIANT_FLAG]: 'variant',
  },
} satisfies Pick<RuntimeAgentDef, 'helpArgs' | 'capabilityFlags'>;

/**
 * Capabilities for one buildArgs call. Runtime callers pass the map returned by
 * ensureDetectedRuntimeCapabilities for this exact launch scope; the global map
 * fallback exists only for tests and direct callers without a resolved scope.
 */
export function resolveOpenCodeCapabilities(
  runtimeContext: RuntimeContext | undefined,
  fallbackAgentId: string,
): RuntimeCapabilityMap | null | undefined {
  if (runtimeContext?.capabilities !== undefined) return runtimeContext.capabilities;
  return agentCapabilities.get(fallbackAgentId);
}

export function appendOpenCodePermissionBypass(
  args: string[],
  capabilities: RuntimeCapabilityMap | null | undefined,
): void {
  if (capabilities?.skipPermissions === true) {
    args.push(OPENCODE_SKIP_PERMISSIONS_FLAG);
  }
}

export interface OpenCodeEditBaseResolution {
  /** Every worktree OpenCode may resolve edits against; deny rules cover all. */
  dirs: string[];
  /** How `git rev-parse` answered. A failure no longer withholds the grant. */
  gitProbe: 'resolved' | 'not_git' | 'failed';
  gitProbeError?: string;
}

/**
 * The worktrees OpenCode may check relative edit paths against.
 *
 * OpenCode adopts the enclosing Git worktree, or the volume root outside Git.
 * Resource rules only add `deny` entries, so covering every candidate base
 * can never widen write access. Candidates come from the filesystem (the
 * nearest ancestor holding `.git`, and the volume root) plus Git's own answer
 * when it gives one. A failed or slow `git rev-parse` therefore no longer
 * withholds the task-profile grant: on a Windows package it was killed by its
 * 2 s timeout, the run could not read its profile, and it ended without the
 * requested change (OPEND-4366 W03). Only an ancestor whose `.git` cannot be
 * checked leaves the base unconfirmed; that still throws, and the caller
 * withholds the grant.
 */
export async function resolveOpenCodeEditBaseDirs(cwd: string): Promise<OpenCodeEditBaseResolution> {
  const start = path.resolve(cwd);
  const real = await realpath(start).catch(() => start);
  const dirs = new Set<string>([path.parse(start).root, path.parse(real).root]);
  for (const from of new Set([start, real])) {
    const found = await nearestGitAncestor(from);
    if (found) dirs.add(found);
  }
  try {
    const { stdout } = await execAgentFile('git', ['rev-parse', '--show-toplevel'], {
      cwd, timeout: 2_000, env: { ...process.env, LC_ALL: 'C' },
    });
    const root = String(stdout).trim();
    if (!path.isAbsolute(root)) throw new Error('Git did not return an absolute OpenCode edit base.');
    dirs.add(path.resolve(root));
    return { dirs: [...dirs], gitProbe: 'resolved' };
  } catch (error) {
    const failure = error as { stderr?: unknown; message?: unknown };
    if (String(failure.stderr ?? '').includes('not a git repository')) {
      return { dirs: [...dirs], gitProbe: 'not_git' };
    }
    return {
      dirs: [...dirs],
      gitProbe: 'failed',
      gitProbeError: String(failure.message ?? error).split('\n')[0] ?? '',
    };
  }
}

async function nearestGitAncestor(from: string): Promise<string | null> {
  let dir = from;
  for (;;) {
    try {
      await lstat(path.join(dir, '.git'));
      return dir;
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      // Anything but "absent" means this level is unknown, and an unknown
      // worktree must not produce a grant with edit rules for the wrong root.
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Pin OpenCode's workspace to the resolved project directory.
 *
 * OpenCode does not treat its process cwd as the project: it walks up to the
 * nearest enclosing git root and adopts THAT as the worktree (verified with
 * `opencode debug scrap`, whose every registered project is a git root). A
 * managed project directory is not a git repository, and a development install
 * keeps the daemon data directory under the repository root — so OpenCode walks
 * past the project and adopts the whole Open Design checkout.
 *
 * The consequences are all silent: the agent names the repository root as its
 * workspace and writes the deliverable there, the project directory stays
 * empty, `snapshotProjectArtifactsAsync(cwd)` sees nothing, and the Run reports
 * `no_artifact`. `permission.external_directory` cannot catch it either — once
 * the repository is the worktree, writing inside it is an in-project write.
 *
 * Capability policy: optional flags are fail-closed. A flag is emitted only
 * when the installed CLI positively advertised it in `run --help`; an unknown
 * capability or a failed probe omits the flag so a V2 build never receives an
 * "Unrecognized flag" argv. OpenCode 2 removed `--dir` too: there the process
 * cwd already decides where relative writes land (verified against 2.6.6 by
 * writing from a nested directory inside a Git worktree). A V1 build whose
 * probe fails transiently omits the flag for that run and is re-probed on the
 * next `ensureDetectedRuntimeCapabilities` call.
 */
export function appendOpenCodeWorkspaceDir(
  args: string[],
  cwd: string | null | undefined,
  capabilities: RuntimeCapabilityMap | null | undefined,
): void {
  if (typeof cwd !== 'string' || cwd.length === 0) return;
  if (capabilities?.workspaceDir !== true) return;
  args.push(OPENCODE_WORKSPACE_DIR_FLAG, cwd);
}

const OPENCODE_WORKSPACE_AGENTS = new Set(['opencode', 'byok-opencode']);

/**
 * Pin `PWD` to the directory a run was started for.
 *
 * OpenCode 2 resolves its workspace from `options.root ?? process.env.PWD ??
 * process.cwd()`. `spawn({ cwd })` changes the child's cwd but not `PWD`, so a
 * daemon launched from the repository root would hand OpenCode the repository
 * as its workspace even though the project directory is the cwd. Setting `PWD`
 * keeps every resolution input pointed at the same directory; OpenCode 1
 * ignores it.
 */
export function pinOpenCodeWorkspaceEnv<T extends NodeJS.ProcessEnv>(
  env: T,
  cwd: string | null | undefined,
  agentId: string,
): T {
  if (!OPENCODE_WORKSPACE_AGENTS.has(agentId)) return env;
  if (typeof cwd !== 'string' || cwd.length === 0) return env;
  return { ...env, PWD: cwd };
}

/**
 * System temporary directories a headless OpenCode run may use.
 *
 * Agents write scratch files to temp paths on their own: thumbnails, ffmpeg
 * frames, browser probe scripts, usually as literal `/tmp/...` paths rather
 * than through `$TMPDIR`. Without an `external_directory` grant a headless
 * OpenCode run auto-rejects the follow-up read with "The user rejected
 * permission", and the model then ends the turn with no output.
 *
 * Codex's workspace-write sandbox makes `/tmp` and `$TMPDIR` writable by
 * default for the same reason. The caller's allowlist builder adds realpath
 * variants, so macOS `/private/tmp` and `/private/var/folders/...` follow.
 */
export function openCodeSystemTempDirectories(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string[] {
  if (platform === 'win32') {
    const value = (key: string) => env[
      Object.keys(env).find((name) => name.toLowerCase() === key.toLowerCase()) ?? key
    ];
    const root = value('TEMP') || value('TMP') || `${value('SystemRoot') || value('windir')}\\temp`;
    return [root.length > 1 && root.endsWith('\\') && root.at(-2) !== ':' ? root.slice(0, -1) : root];
  }
  const root = env.TMPDIR || env.TMP || env.TEMP || '/tmp';
  return Array.from(new Set([root.length > 1 && root.endsWith('/') ? root.slice(0, -1) : root, '/tmp']));
}
