import { lstat, mkdir, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { agentCapabilities } from './capabilities.js';
import { execAgentFile } from './invocation.js';
import type { RuntimeAgentDef, RuntimeCapabilityMap } from './types.js';

export const OPENCODE_SKIP_PERMISSIONS_FLAG = '--dangerously-skip-permissions';
export const OPENCODE_AUTO_APPROVE_FLAG = '--auto';
export const OPENCODE_WORKSPACE_DIR_FLAG = '--dir';
export const OPENCODE_PURE_FLAG = '--pure';

export const OPENCODE_PERMISSION_CAPABILITY = {
  helpArgs: ['run', '--help'],
  capabilityFlags: {
    [OPENCODE_SKIP_PERMISSIONS_FLAG]: 'skipPermissions',
    [OPENCODE_AUTO_APPROVE_FLAG]: 'autoApprove',
    [OPENCODE_WORKSPACE_DIR_FLAG]: 'workspaceDir',
    [OPENCODE_PURE_FLAG]: 'pure',
    '--standalone': 'standalone',
  },
} satisfies Pick<RuntimeAgentDef, 'helpArgs' | 'capabilityFlags'>;

export function appendOpenCodePermissionBypass(args: string[], agentId: string): void {
  const caps = agentCapabilities.get(agentId);
  if (caps?.skipPermissions) {
    args.push(OPENCODE_SKIP_PERMISSIONS_FLAG);
  } else if (caps?.autoApprove) {
    // OpenCode v2 removed `--dangerously-skip-permissions` and replaced it with
    // `--auto` ("auto-approve permissions that are not explicitly denied"). A
    // headless run without either flag stalls on the first tool that needs
    // approval, so fall back to the v2 spelling when the probe saw it.
    args.push(OPENCODE_AUTO_APPROVE_FLAG);
  }
}

/**
 * OpenCode prints `opencode v2.4.2`; some builds print a bare `2.4.2`, and
 * prereleases add suffixes. The major is all the adapter needs.
 */
export function openCodeMajorVersion(version: string | null | undefined): number | null {
  const match = /(\d+)\.(\d+)(?:\.(\d+))?/u.exec(String(version ?? ''));
  if (!match) return null;
  const major = Number(match[1]);
  return Number.isFinite(major) ? major : null;
}

/**
 * Capabilities implied by the OpenCode major version, used as defaults when the
 * `--help` probe is missing or times out.
 *
 * 2.x replaced the whole non-interactive contract: it dropped `--dir`,
 * `--pure` and `--dangerously-skip-permissions`, added `--auto` and
 * `--standalone`, renamed the provider config schema, and stopped honoring the
 * run-scoped env config without `--standalone`. Falling back to 1.x
 * assumptions against a 2.x binary produces arguments it rejects and a config
 * it cannot parse — and the resulting error names the user's own global config,
 * which makes it look like a provider problem.
 *
 * 1.x returns only the major marker: its optional flags stay probe-driven, so a
 * build that lacks one is never sent it.
 */
export function openCodeVersionCapabilities(version: string | null): RuntimeCapabilityMap {
  const major = openCodeMajorVersion(version);
  if (major === null) return {};
  if (major >= 2) {
    return {
      openCodeV2: true,
      skipPermissions: false,
      autoApprove: true,
      workspaceDir: false,
      pure: false,
      standalone: true,
    };
  }
  return { openCodeV2: false };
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
 * Sent unconditionally, matching the BYOK OpenCode definition that already
 * carried this workaround. Gating it on the `--help` capability probe would
 * turn a missing flag back into the silent data-loss bug; an OpenCode build
 * without `--dir` should fail loudly at spawn instead.
 */
/**
 * Run against a private OpenCode server that inherits this child's env.
 *
 * OpenCode 2.x `run` reuses a background service when one is up, and a reused
 * service carries its OWN environment — so the daemon's run-scoped
 * `OPENCODE_CONFIG_CONTENT` (BYOK provider, MCP servers, directory grants) is
 * silently ignored. `--standalone` gives the run a private server whose env is
 * the daemon's. Capability-gated: 1.x has no such flag and no such problem.
 */
export function appendOpenCodeStandaloneServer(args: string[], agentId: string): void {
  if (agentCapabilities.get(agentId)?.standalone === true) args.push('--standalone');
}

export function appendOpenCodeWorkspaceDir(
  args: string[],
  cwd: string | null | undefined,
  agentId?: string,
): void {
  if (typeof cwd !== 'string' || cwd.length === 0) return;
  // OpenCode v2 dropped `--dir`: it now resolves the workspace from the
  // process cwd (verified against v2.4.2 — a run started inside `proj/` wrote
  // there, not to the enclosing git root). Send the flag only when the
  // installed CLI advertises it; passing it to v2 aborts the spawn with
  // "Unrecognized flag: --dir".
  if (agentId && !agentCapabilities.get(agentId)?.workspaceDir) return;
  args.push(OPENCODE_WORKSPACE_DIR_FLAG, cwd);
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

/**
 * A private, empty OpenCode config home for one run.
 *
 * OpenCode merges its global config into every invocation:
 * `$XDG_CONFIG_HOME/opencode/opencode.json`, i.e. `~/.config/opencode/opencode.json`
 * (confirmed with `opencode debug paths`). For a BYOK run the daemon owns the
 * provider, so that file can only do harm:
 *
 *   - behaviour: its `default_agent`, `plugins`, `instructions` and
 *     `permission` rules silently replace the daemon's (a global
 *     `default_agent` even renames the session agent in `run` output);
 *   - correctness: a global config written for a different major is rejected
 *     outright — "Configuration is invalid at ~/.config/opencode/opencode.json
 *     ↳ Unrecognized keys: …" — and the error names the user's own file, which
 *     reads like a provider/API-key fault (#9365).
 *
 * Pointing the child's config dir at a per-run directory removes the input
 * instead of guessing which keys the installed build accepts. Data
 * (`auth.json`, sessions, the session DB) and state live under
 * `XDG_DATA_HOME`/`XDG_STATE_HOME` and are deliberately left alone, so session
 * resume keeps working.
 *
 * `root` is required and must come from the resolved daemon data root: a
 * daemon-managed directory belongs under `OD_DATA_DIR`, never in the host
 * temporary directory. In sandbox mode `OD_DATA_DIR` is the sandbox data root,
 * so the private home stays inside the sandbox and never replaces the
 * sandbox's own isolated config home with a host path.
 */
export function openCodePrivateConfigHome(runId: string, root: string): string {
  if (!root) throw new Error('openCodePrivateConfigHome requires a daemon data root');
  const safeRunId = String(runId).replace(/[^A-Za-z0-9._-]/gu, '_');
  return path.join(root, safeRunId);
}

/**
 * Create the private config home for one run.
 *
 * Separate from `openCodePrivateConfigHome` so the caller can allocate as late
 * as possible — after the pre-spawn cancellation guard — and release the
 * result through one idempotent owner.
 */
export async function createOpenCodeConfigHome(runId: string, root: string): Promise<string> {
  const dir = openCodePrivateConfigHome(runId, root);
  await mkdir(dir, { recursive: true });
  return dir;
}

/**
 * Remove a config home created by `createOpenCodeConfigHome`. Idempotent and
 * never throws: a run must not fail because its scratch directory was already
 * cleaned up by the other exit path.
 */
export function releaseOpenCodeConfigHome(dir: string | null | undefined): void {
  if (!dir) return;
  rm(dir, { recursive: true, force: true }).catch(() => {});
}
