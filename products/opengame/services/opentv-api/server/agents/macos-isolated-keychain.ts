import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const MACOS_KEYCHAIN_PREFERENCES_REL = path.join(
  'Library',
  'Preferences',
  'com.apple.security.plist',
);
export const MACOS_KEYCHAIN_DB_REL = path.join(
  'Library',
  'Keychains',
  'od-session.keychain-db',
);
export const MACOS_KEYCHAIN_MARKER_REL = path.join(
  'Library',
  'Keychains',
  '.od-isolated-keychain',
);
const MACOS_KEYCHAIN_LOCK_REL = path.join(
  'Library',
  'Keychains',
  '.od-keychain-init.lock',
);

const DEFAULT_SECURITY_BIN = '/usr/bin/security';
const SECURITY_TIMEOUT_MS = 5_000;
const STALE_LOCK_MS = 30_000;

export interface EnsureMacOsIsolatedKeychainOptions {
  platform?: NodeJS.Platform;
  securityBin?: string;
  hostHome?: string;
  baseEnv?: NodeJS.ProcessEnv;
  execSecurity?: (args: readonly string[], env: NodeJS.ProcessEnv) => void;
}

function normalizePosixPrefix(dir: string): string {
  const normalized = path.posix.normalize(dir);
  return normalized.length > 1 && normalized.endsWith('/')
    ? normalized.slice(0, -1)
    : normalized;
}

/**
 * Return `dir` plus its canonical realpath variant (resolving the nearest
 * existing ancestor so macOS `/tmp` <-> `/private/tmp` and `/var` <->
 * `/private/var` symlinks match regardless of spelling).
 */
function pathWithRealpathVariants(dir: string): string[] {
  const normalized = normalizePosixPrefix(dir);
  const variants = new Set<string>([normalized]);
  let probe = normalized;
  const suffix: string[] = [];
  while (probe && probe !== path.dirname(probe)) {
    try {
      const real = normalizePosixPrefix(realpathSync.native(probe));
      const rebuilt =
        suffix.length > 0
          ? normalizePosixPrefix(path.posix.join(real, ...suffix.slice().reverse()))
          : real;
      variants.add(rebuilt);
      break;
    } catch {
      suffix.push(path.basename(probe));
      probe = path.dirname(probe);
    }
  }
  return Array.from(variants);
}

function resolveRealHostHome(): string {
  try {
    const infoHome = os.userInfo().homedir;
    if (infoHome) return infoHome;
  } catch {
    // fail-open: os.userInfo() may fail in minimal containers without passwd entries
  }
  return os.homedir();
}

function defaultExecSecurity(
  securityBin: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): void {
  execFileSync(securityBin, [...args], {
    env,
    encoding: 'utf8',
    timeout: SECURITY_TIMEOUT_MS,
    maxBuffer: 16 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function hasPathEntry(targetPath: string): boolean {
  try {
    lstatSync(targetPath);
    return true;
  } catch {
    // fail-open: keychain provisioning must never block launching an agent probe
    return false;
  }
}

function readIsolatedKeychainPassword(markerPath: string): string | null {
  try {
    const value = readFileSync(markerPath, 'utf8').trim();
    return value.length > 0 ? value : null;
  } catch {
    // fail-open: marker file does not exist before first keychain initialization
    return null;
  }
}

/**
 * Provision (and unlock on every call) an empty macOS Keychain inside an
 * isolated synthetic `HOME` (such as test/sandbox temp directories) so child
 * CLIs that probe macOS Keychain do not trigger `errSecNoDefaultKeychain (-25307)`
 * blocking system modals. Never touches the real host `HOME` and always fails open.
 */
export function ensureMacOsIsolatedKeychain(
  isolatedHome: string | undefined,
  options: EnsureMacOsIsolatedKeychainOptions = {},
): boolean {
  if ((options.platform ?? process.platform) !== 'darwin') return false;
  const trimmed = isolatedHome?.trim() ?? '';
  if (!trimmed || !path.isAbsolute(trimmed)) return false;

  const normalizedHome = normalizePosixPrefix(trimmed);
  const realHostHomes = new Set(
    pathWithRealpathVariants(options.hostHome ?? resolveRealHostHome()),
  );
  const candidateVariants = pathWithRealpathVariants(normalizedHome);
  if (
    !normalizedHome ||
    normalizedHome === '/' ||
    candidateVariants.some((variant) => realHostHomes.has(variant))
  ) {
    return false;
  }

  const securityBin = options.securityBin ?? DEFAULT_SECURITY_BIN;
  const runSecurity =
    options.execSecurity ??
    ((args: readonly string[], env: NodeJS.ProcessEnv) =>
      defaultExecSecurity(securityBin, args, env));

  const prefPath = path.join(normalizedHome, MACOS_KEYCHAIN_PREFERENCES_REL);
  const keychainPath = path.join(normalizedHome, MACOS_KEYCHAIN_DB_REL);
  const markerPath = path.join(normalizedHome, MACOS_KEYCHAIN_MARKER_REL);
  const lockDir = path.join(normalizedHome, MACOS_KEYCHAIN_LOCK_REL);
  const childEnv: NodeJS.ProcessEnv = { ...options.baseEnv, HOME: normalizedHome };

  try {
    if (!hasPathEntry(prefPath)) {
      mkdirSync(path.dirname(prefPath), { recursive: true, mode: 0o700 });
      mkdirSync(path.dirname(keychainPath), { recursive: true, mode: 0o700 });

      let locked = false;
      for (let attempt = 0; attempt < 20; attempt += 1) {
        try {
          mkdirSync(lockDir, { mode: 0o700 });
          locked = true;
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          if (hasPathEntry(prefPath)) break;
          try {
            const ageMs = Date.now() - statSync(lockDir).mtimeMs;
            if (ageMs > STALE_LOCK_MS) {
              rmdirSync(lockDir);
              continue;
            }
          } catch {
            continue;
          }
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
        }
      }

      try {
        if (!hasPathEntry(prefPath)) {
          const password =
            readIsolatedKeychainPassword(markerPath) ??
            randomBytes(16).toString('hex');
          if (!existsSync(keychainPath)) {
            runSecurity(['create-keychain', '-p', password, keychainPath], childEnv);
          }
          runSecurity(['set-keychain-settings', keychainPath], childEnv);
          runSecurity(['default-keychain', '-d', 'user', '-s', keychainPath], childEnv);
          runSecurity(['list-keychains', '-d', 'user', '-s', keychainPath], childEnv);
          writeFileSync(markerPath, `${password}\n`, { mode: 0o600 });
          chmodSync(markerPath, 0o600);
        }
      } finally {
        if (locked) {
          try {
            rmdirSync(lockDir);
          } catch {
            // Best-effort lock cleanup.
          }
        }
      }
    }

    const password = readIsolatedKeychainPassword(markerPath);
    if (password && existsSync(keychainPath)) {
      runSecurity(['unlock-keychain', '-p', password, keychainPath], childEnv);
    }
    return true;
  } catch {
    // fail-open: keychain provisioning must never block launching an agent probe
    return false;
  }
}
