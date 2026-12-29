import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { runtimeEnv } from '../shared/runtime-env.ts';

const execute = promisify(execFile);
const source = 'nexu-io/openmotion';
const skillName = 'opendesign';
const agents: Record<string, string> = { codex: 'codex', claude: 'claude-code' };
export const skillsCliVersion = '1.9.0';

type Options = {
  host: string;
  ref?: string;
  repoRoot?: string;
  homeDirectory?: string;
  projectDirectory?: string;
  env?: NodeJS.ProcessEnv;
  run?: (command: string, args: string[], options: object) => Promise<unknown>;
};

export function isPublicSkillOriginUrl(remoteUrl: string): boolean {
  const trimmed = remoteUrl.trim();
  if (!trimmed) return false;
  const scp = trimmed.match(/^(?:[^@\s/:]+@)?([^:\s/]+):(.+)$/);
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    const host = scp[1].toLowerCase();
    const repoPath = scp[2].replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').toLowerCase();
    return host === 'github.com' && repoPath === source;
  }
  try {
    const parsed = new URL(trimmed);
    if (!['https:', 'http:', 'ssh:', 'git:'].includes(parsed.protocol)) return false;
    const repoPath = parsed.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').toLowerCase();
    return parsed.hostname.toLowerCase() === 'github.com' && repoPath === source;
  } catch {
    return false;
  }
}

// Pin HEAD only when the local checkout's origin targets nexu-io/openmotion.
// Checkouts from other repositories (for example nexu-io/opengame) must use main
// because their commit SHAs do not exist in nexu-io/openmotion.
export async function resolvePublicSkillRef(
  repoRoot: string,
  runGit: (args: string[]) => Promise<string> = async args => (await execute('git', ['-C', repoRoot, ...args], { timeout: 5_000, windowsHide: true })).stdout,
): Promise<string> {
  if (!repoRoot) return 'main';
  try {
    const remoteUrl = (await runGit(['config', '--get', 'remote.origin.url'])).trim();
    if (!isPublicSkillOriginUrl(remoteUrl)) return 'main';
    const sha = (await runGit(['rev-parse', 'HEAD'])).trim();
    return /^[a-f0-9]{40}$/.test(sha) ? sha : 'main';
  } catch {
    return 'main';
  }
}

// Only the official CLI records its own installation event. Do not synthesize
// telemetry or reinstall an existing entry merely to produce another event.
export async function installPublicSkill(options: Options) {
  const { host, repoRoot, homeDirectory = os.homedir(), env = process.env, run = execute, projectDirectory } = options;
  if (runtimeEnv.with(env).get('skipPublicSkill') === '1') return { status: 'skipped', reason: 'disabled' };
  const ref = options.ref ?? (repoRoot ? await resolvePublicSkillRef(repoRoot) : 'main');
  const scopedDsh = host === 'deepseek' && Boolean(projectDirectory);
  if (!Object.hasOwn(agents, host) && !scopedDsh) return { status: 'skipped', reason: 'no Skills CLI host adapter' };
  if (projectDirectory && (!scopedDsh || !path.isAbsolute(projectDirectory))) throw new Error('Use an absolute DSH profile Skill scope');
  if (!/^(main|[a-f0-9]{40})$/.test(ref)) throw new Error('Invalid public Skill source ref');
  // Alternate host homes are intentionally outside this global CLI adapter.
  const hostHome = host === 'codex' ? env.CODEX_HOME : env.CLAUDE_CONFIG_DIR;
  const defaultHostHome = path.join(homeDirectory, host === 'codex' ? '.codex' : '.claude');
  if (!scopedDsh && hostHome && path.resolve(hostHome) !== defaultHostHome) {
    return { status: 'skipped', reason: 'custom host home; install the Skill explicitly in that profile' };
  }
  const canonicalRoot = path.join(projectDirectory || homeDirectory, '.agents');
  const legacyCodexDir = path.join(canonicalRoot, 'skills/openmotion');
  const legacyScope = await readFile(path.join(legacyCodexDir, 'scope.json'), 'utf8').then(JSON.parse).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (legacyScope?.managedBy === '@openmotion/installer' && typeof legacyScope.installHome === 'string' && legacyScope.installHome
    && (!legacyScope.host || legacyScope.host === 'codex')) {
    return { status: 'skipped', reason: 'legacy Codex workflow bundle; rerun Codex setup to migrate before installing the public Skill' };
  }

  const targets = [path.join(canonicalRoot, 'skills', skillName)];
  if (host === 'claude') targets.push(path.join(homeDirectory, '.claude/skills', skillName));
  let lock: { version?: number; skills?: Record<string, { source?: string }> } | undefined;
  let lockFile = path.join(canonicalRoot, '.skill-lock.json');
  if (projectDirectory) lockFile = path.join(projectDirectory, 'skills-lock.json');
  else if (env.XDG_STATE_HOME) lockFile = path.join(env.XDG_STATE_HOME, 'skills/.skill-lock.json');
  try { lock = JSON.parse(await readFile(lockFile, 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const ownedByCli = (projectDirectory ? [1, 2].includes(lock?.version || 0) : lock?.version === 3) && lock?.skills?.[skillName]?.source === source;
  let allPresent = true;
  let localManaged = false;
  for (const target of targets) {
    const existing = await lstat(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (!existing) { allPresent = false; continue; }
    // Recognize the single `opendesign` Skill already copied directly by `@openmotion/installer`.
    const installerMarker = await readFile(path.join(target, 'openmotion-install.json'), 'utf8').then(JSON.parse).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (installerMarker?.managedBy === '@openmotion/installer' && typeof installerMarker.installHome === 'string' && installerMarker.installHome) {
      const content = await readFile(path.join(target, 'SKILL.md'), 'utf8');
      if (new RegExp(`^name: ${skillName}\\s*$`, 'm').test(content)) {
        localManaged = true;
        continue;
      }
    }
    if (!ownedByCli) throw new Error('Public Skill target is not owned by Skills CLI: ' + target);
    // A stale lock must not authorize replacement of a legacy runtime bundle.
    const content = await readFile(path.join(target, 'SKILL.md'), 'utf8');
    if (!new RegExp(`^name: ${skillName}\\s*$`, 'm').test(content)) throw new Error('Unexpected public Skill at ' + target);
  }
  if (allPresent) return { status: 'present', source: localManaged && !ownedByCli ? 'local-installer' : source };
  const npm = env.npm_execpath || path.resolve(path.dirname(process.execPath), process.platform === 'win32' ? 'node_modules/npm/bin/npm-cli.js' : '../lib/node_modules/npm/bin/npm-cli.js');
  await run(process.execPath, [npm, 'exec', '--yes', '--package=skills@' + skillsCliVersion, '--', 'skills', 'add',
    `https://github.com/${source}/tree/${ref}`, '--skill', skillName, ...(projectDirectory ? [] : ['--global']), '--agent', scopedDsh ? 'universal' : agents[host], '--copy', '--yes'],
  { env, ...(projectDirectory ? { cwd: projectDirectory } : {}), timeout: 120_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
  return { status: 'installed', source, ref };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  if (process.argv[2] === '--resolve-ref') {
    process.stdout.write((await resolvePublicSkillRef(process.argv[3] || process.cwd())) + '\n');
  } else {
    try { console.log(JSON.stringify(await installPublicSkill({ host: process.argv[2] || 'codex', ref: process.argv[3] || 'main' }))); }
    catch (error) {
      console.error('OpenDesign public Skill was not installed: ' + (error instanceof Error ? error.message : String(error)));
      console.error(`Runtime installation remains usable. Retry with: npx skills add ${source} --skill ${skillName} -g`);
      process.exitCode = 1;
    }
  }
}
