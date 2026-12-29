import path from 'node:path';
import { installWindowsDirectoryAcl } from './providers/private-config.ts';
import { buildExternalAgentEnv } from './agents/environment.ts';
import { runCommand } from './child-processes.ts';
import { localPath, onToolLookup } from './executables.ts';
import { REPO_ROOT } from './paths.ts';
import { clearAgentDiscoveryCache, waitForAgentDiscoveryIdle } from './agents/discovery.ts';

export function prepareDesktopEnvironment(env: NodeJS.ProcessEnv) {
  const desktop = env.OPENTV_DESKTOP_APP === '1';
  if (desktop) {
    void startDesktopTools(env, process.platform);
  }
  return desktop;
}

type RegistryReader = (() => string | undefined) & { variable?: (name: string) => string | undefined };

function loadWindowsTools(): RegistryReader | undefined {
  const binding: { exports: {
    jobBound?: boolean;
    restrictDirectory?: (directory: string) => boolean;
    registryPath?: () => string | undefined;
    registryVariable?: (name: string) => string | undefined;
  } } = { exports: {} };
  const dir = import.meta.url.endsWith('.ts') ? path.join(REPO_ROOT, 'desktop', '.stage') : REPO_ROOT;
  process.dlopen(binding, path.join(dir, 'desktop-tools.dll'));
  if (binding.exports.jobBound !== true) console.warn('[opentv-sidecar] Windows job unavailable');
  const { registryPath, registryVariable, restrictDirectory } = binding.exports;
  if (restrictDirectory) installWindowsDirectoryAcl(restrictDirectory);
  return registryPath && Object.assign(registryPath, { variable: registryVariable });
}

// Installers may add several related variables at once. Read only references
// from PATH, once per name per refresh. Never merge their values into env.
function expandWindowsPath(read: RegistryReader, env: NodeJS.ProcessEnv, base: string) {
  const registry = read();
  if (registry === undefined) throw new Error('Registry read failed');
  const values = new Map<string, string>([['PATH', base]]);
  // Bound nested expansion even for repeated references to a long value.
  let budget = 8 * 65536;
  function expand(input: string, depth: number): string {
    return input.replace(/%([^%;]+)%/g, (token, name: string) => {
      const key = name.toUpperCase();
      if (depth >= 8) return token;
      if (!values.has(key)) {
        const raw = read.variable ? read.variable(name) : '';
        if (raw === undefined) throw new Error('Registry variable unavailable');
        // A cycle leaves an unresolved token, skipped by supplement().
        values.set(key, token);
        const inherited = Object.hasOwn(env, name) ? name : Object.keys(env).find(k => k.toUpperCase() === key);
        values.set(key, raw ? expand(raw, depth + 1) : inherited ? env[inherited] ?? token : token);
      }
      const value = values.get(key)!;
      budget -= value.length;
      if (budget < 0) throw new Error('Registry expansion too large');
      return value;
    });
  }
  return expand(registry, 0);
}

// Preserve explicitly inherited PATH precedence. Rebuild from the same base on
// each registry read so removing an installer-added entry takes effect too.
function supplement(base: string, extra: string, platform: NodeJS.Platform) {
  const win = platform === 'win32';
  const delimiter = win ? ';' : ':';
  const key = (dir: string) => win ? path.win32.normalize(dir).toLowerCase() : dir;
  const seen = new Set(base.split(delimiter).map(dir => key(localPath(dir, platform) ?? dir)));
  let result = base;
  for (const entry of extra.split(delimiter)) {
    const dir = localPath(entry, platform);
    if (!dir || /[\0\r\n]/.test(dir) || (win && /%[^%]+%/.test(dir)) || seen.has(key(dir))) continue;
    if (win && result.length + dir.length + 1 >= 32767) break;
    seen.add(key(dir));
    result += delimiter + dir;
  }
  return result;
}

async function applyPath(env: NodeJS.ProcessEnv, next: string) {
  if (next === env.PATH) return;
  env.PATH = next;
  // A static snapshot may still be finishing against the old path.
  // Drop it without initiating another scan or probing a third-party CLI.
  clearAgentDiscoveryCache();
  await waitForAgentDiscoveryIdle();
  clearAgentDiscoveryCache();
}

type Probe = (file: string, args: string[], options: {
  env: NodeJS.ProcessEnv; cwd: string; timeout: number; maxBuffer: number; killSignal: 'SIGKILL';
}) => Promise<{ stdout: string }>;

export function startDesktopTools(env: NodeJS.ProcessEnv, platform: NodeJS.Platform,
  load = loadWindowsTools, probe: Probe = runCommand) {
  if (env.OPENTV_DESKTOP_APP !== '1' || !env.OPENTV_PARENT_PID) return;
  const base = env.PATH ?? env.Path;
  if (platform === 'win32') {
    let read;
    try {
      read = load();
    } catch {
      console.warn('[opentv-sidecar] Windows desktop tools unavailable');
      return;
    }
    if (!base || !read) return;
    let warned = false;
    const refresh = () => {
      let expanded;
      try {
        expanded = expandWindowsPath(read, env, base);
      } catch {
        // Preserve the last good PATH and retry without flooding the heartbeat log.
        if (!warned) console.warn('[opentv-sidecar] Windows registry PATH temporarily unavailable');
        warned = true;
        return;
      }
      void applyPath(env, supplement(base, expanded, platform));
    };
    onToolLookup(env, refresh);
    refresh();
    return;
  }
  if (!base || !env.HOME || !env.SHELL || !path.posix.isAbsolute(env.SHELL)) return;
  const shell = path.posix.basename(env.SHELL);
  if (!['bash', 'zsh', 'sh', 'dash', 'ksh', 'fish'].includes(shell)) return;
  // Print only PATH. NUL framing excludes interactive greetings/logout noise.
  const command = shell === 'fish' ? "printf '\\000%s\\000' (string join : $PATH)" : "printf '\\000%s\\000' \"$PATH\"";
  return probe(env.SHELL, ['-ilc', command], {
    env: buildExternalAgentEnv(env), cwd: env.HOME, timeout: 4000, maxBuffer: 65536, killSignal: 'SIGKILL',
  }).then(({ stdout }) => {
    const fields = stdout.split('\0');
    if (fields.length !== 3 || env.PATH !== base) return;
    return applyPath(env, supplement(base, fields[1], platform));
  }).catch(() => {
    // Interactive profiles may fail or prompt. Keep the static PATH and never
    // forward startup output, which may include secrets.
    console.warn('[opentv-sidecar] login PATH unavailable');
  });
}
