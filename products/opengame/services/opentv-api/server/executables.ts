import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import path from 'node:path';

// Validate before filesystem access. Windows isAbsolute also accepts UNC
// and current-drive rooted paths, both unsuitable for tool lookup.
export function localPath(value: string, platform = process.platform): string | undefined {
  if (platform !== 'win32') return path.posix.isAbsolute(value) ? value : undefined;
  const candidate = value.trim().replace(/^"(.*)"$/, '$1');
  return /^[a-z]:[\\/]/i.test(candidate) ? candidate : undefined;
}

const lookupHooks = new WeakMap<NodeJS.ProcessEnv, () => void>();

export function onToolLookup(env: NodeJS.ProcessEnv, refresh: () => void) {
  lookupHooks.set(env, refresh);
}

export function refreshToolPath(env: NodeJS.ProcessEnv) {
  lookupHooks.get(env)?.();
}

export function toolPath(env: NodeJS.ProcessEnv) {
  refreshToolPath(env);
  return env.PATH ?? env.Path ?? '';
}

export function pathCandidates(names: string[], envPath = toolPath(process.env), platform = process.platform): string[] {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  return envPath.split(paths.delimiter).flatMap(entry => {
    const dir = localPath(entry, platform);
    return dir ? names.map(name => paths.join(dir, name)) : [];
  });
}

export async function findExecutable(candidates: (string | undefined)[]): Promise<string | undefined> {
  for (const value of candidates) {
    const candidate = value && localPath(value);
    if (!candidate) continue;
    try {
      if (!(await stat(candidate)).isFile()) continue;
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Missing or inaccessible. Try the next local candidate.
    }
  }
  return undefined;
}
