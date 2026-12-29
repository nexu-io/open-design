import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const FULL_SHA_PATTERN = /^[0-9a-f]{40}$/i;
const COMMIT_PATTERN = /^[0-9a-f]{7,40}$/i;
const SAFE_GIT_REF_PATTERN = /^refs\/[A-Za-z0-9._/-]+$/;

export function normalizeAppCommit(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!COMMIT_PATTERN.test(trimmed)) return undefined;
  return trimmed.slice(0, 7).toLowerCase();
}

function isSafeGitRef(ref: string): boolean {
  if (!SAFE_GIT_REF_PATTERN.test(ref)) return false;
  return !ref.split('/').some(segment => segment === '' || segment === '.' || segment === '..');
}

function readGitDirs(rootDir: string): { gitDir: string; commonDir: string } | null {
  const gitEntry = path.join(rootDir, '.git');
  let info: { isDirectory(): boolean; isFile(): boolean };
  try {
    info = statSync(gitEntry);
  } catch {
    return null;
  }
  if (info.isDirectory()) {
    return { gitDir: gitEntry, commonDir: gitEntry };
  }
  if (!info.isFile()) return null;
  try {
    const pointer = readFileSync(gitEntry, 'utf8');
    const match = /^gitdir:\s*(.+)$/im.exec(pointer);
    if (!match?.[1]) return null;
    const gitDir = path.resolve(rootDir, match[1].trim());
    let commonDir = gitDir;
    try {
      const commonDirRaw = readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim();
      if (commonDirRaw) commonDir = path.resolve(gitDir, commonDirRaw);
    } catch { /* Standard non-worktree gitfile has no commondir. */ }
    return { gitDir, commonDir };
  } catch {
    return null;
  }
}

function readPackedRef(dir: string, refName: string): string | undefined {
  let content: string;
  try {
    content = readFileSync(path.join(dir, 'packed-refs'), 'utf8');
  } catch {
    return undefined;
  }
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('^')) continue;
    const spaceIndex = line.indexOf(' ');
    if (spaceIndex <= 0) continue;
    const sha = line.slice(0, spaceIndex);
    const name = line.slice(spaceIndex + 1).trim();
    if (name === refName && FULL_SHA_PATTERN.test(sha)) {
      return sha.toLowerCase();
    }
  }
  return undefined;
}

function resolveGitRefValue(
  gitDirs: { gitDir: string; commonDir: string },
  rawContent: string,
  depth = 0,
): string | undefined {
  if (depth > 4) return undefined;
  const trimmed = rawContent.trim();
  if (FULL_SHA_PATTERN.test(trimmed)) return trimmed.toLowerCase();
  const match = /^ref:\s*(\S+)$/i.exec(trimmed);
  if (!match?.[1]) return undefined;
  const refName = match[1];
  if (!isSafeGitRef(refName)) return undefined;

  const searchDirs = gitDirs.gitDir === gitDirs.commonDir
    ? [gitDirs.gitDir]
    : [gitDirs.gitDir, gitDirs.commonDir];

  for (const dir of searchDirs) {
    const refPath = path.resolve(dir, refName);
    const relative = path.relative(dir, refPath);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) continue;
    try {
      const target = readFileSync(refPath, 'utf8');
      const resolved = resolveGitRefValue(gitDirs, target, depth + 1);
      if (resolved) return resolved;
    } catch { /* Fall through to commonDir / packed-refs. */ }
  }

  for (const dir of searchDirs) {
    const packed = readPackedRef(dir, refName);
    if (packed) return packed;
  }

  return undefined;
}

/**
 * Resolve the current build's git commit hash without spawning subprocesses.
 *
 * Priority:
 *   1. Direct `.git` directory or worktree gitfile at `rootDir` (live auto-updating checkouts)
 *   2. `shared/build-info.json` (`commit`) written by release/npm/desktop packaging
 *
 * Fails closed to `undefined` on missing or malformed metadata; never exposes branch names or paths.
 */
export function resolveFullAppCommit(options: { rootDir?: string } = {}): string | undefined {
  const rootDir = options.rootDir ?? defaultRootDir;

  const gitDirs = readGitDirs(rootDir);
  if (gitDirs) {
    try {
      const head = readFileSync(path.join(gitDirs.gitDir, 'HEAD'), 'utf8');
      const fromGit = resolveGitRefValue(gitDirs, head);
      if (fromGit) return fromGit;
    } catch { /* Fall through to shared/build-info.json. */ }
  }

  try {
    const buildInfo = JSON.parse(
      readFileSync(path.join(rootDir, 'shared', 'build-info.json'), 'utf8'),
    ) as { commit?: unknown };
    if (typeof buildInfo?.commit === 'string') {
      const trimmed = buildInfo.commit.trim();
      if (COMMIT_PATTERN.test(trimmed)) return trimmed.toLowerCase();
    }
  } catch { /* Build metadata is optional during local development. */ }

  return undefined;
}

export function resolveAppCommit(options: { rootDir?: string } = {}): string | undefined {
  return normalizeAppCommit(resolveFullAppCommit(options));
}

export const APP_COMMIT: string | undefined = resolveAppCommit();
