import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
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
export const MACOS_KEYCHAIN_READY_REL = path.join(
  'Library',
  'Keychains',
  '.od-isolated-keychain.ready',
);
export const MACOS_KEYCHAIN_LOCK_REL = path.join(
  'Library',
  'Keychains',
  '.od-keychain-init.lock',
);

const DEFAULT_SECURITY_BIN = '/usr/bin/security';
const SECURITY_TIMEOUT_MS = 5_000;
const STALE_LOCK_MS = 30_000;

export interface AmrMacKeychainLauncherInput {
  opencodeBin: string;
  sessionRoots: readonly string[];
  exactHomes?: readonly string[];
  securityBin?: string;
}

export interface PrepareAmrMacKeychainLauncherOptions {
  platform?: NodeJS.Platform;
  securityBin?: string;
  hostHome?: string;
}

export interface EnsureMacOsIsolatedKeychainOptions {
  platform?: NodeJS.Platform;
  securityBin?: string;
  hostHome?: string;
  execSecurity?: (args: readonly string[], env: NodeJS.ProcessEnv) => void;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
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
 * `/private/var` symlinks match regardless of which spelling the caller uses).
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
          ? normalizePosixPrefix(
              path.posix.join(real, ...suffix.slice().reverse()),
            )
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

function expandTildePath(raw: string, home: string): string {
  if (raw === '~') return home;
  if (raw.startsWith('~/')) return path.join(home, raw.slice(2));
  return raw;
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
    return false;
  }
}

/**
 * Build a POSIX `/bin/sh` wrapper for `VELA_OPENCODE_BIN` on macOS.
 *
 * Vela isolates each AMR OpenCode session by rewriting `HOME` to a fresh
 * session directory under `<amrHome>/opencode-sessions/<sha256>`. Because that
 * synthetic `HOME` lacks `Library/Preferences/com.apple.security.plist` and
 * a default keychain, any child browser (Chrome, Edge, Chromium) launched
 * without `--use-mock-keychain` hits `errSecNoDefaultKeychain (-25307)` and
 * triggers a blocking macOS "Keychain Not Found" modal on every launch.
 *
 * Instead of linking the isolated session back to the user's real login
 * keychain, this wrapper initializes a session-local, empty keychain
 * (`od-session.keychain-db`) protected by a per-session random non-empty
 * passphrase stored `0600` in `.od-isolated-keychain` (macOS `security
 * unlock-keychain -p ''` treats an empty password as interactive/unprovided,
 * whereas a non-empty passphrase unlocks silently without SecurityAgent UI).
 * Sleep/idle auto-lock is disabled and the wrapper re-unlocks on every launch
 * so persisted sessions survive macOS reboots without prompting.
 */
export function buildAmrMacKeychainLauncher(
  input: AmrMacKeychainLauncherInput,
): string {
  const security = shellQuote(input.securityBin ?? DEFAULT_SECURITY_BIN);
  const patterns: string[] = [];
  for (const root of input.sessionRoots) {
    const cleanRoot = normalizePosixPrefix(root);
    if (cleanRoot && cleanRoot !== '/') {
      patterns.push(`${shellQuote(`${cleanRoot}/`)}*`);
    }
  }
  for (const exact of input.exactHomes ?? []) {
    const cleanExact = normalizePosixPrefix(exact);
    if (cleanExact && cleanExact !== '/') {
      patterns.push(shellQuote(cleanExact));
    }
  }

  const uniquePatterns = Array.from(new Set(patterns));
  if (uniquePatterns.length === 0) {
    return `#!/bin/sh\nexec ${shellQuote(input.opencodeBin)} "$@"\n`;
  }

  const matchPattern = uniquePatterns.join('|');
  return `#!/bin/sh
case "\${HOME:-}" in
  *'/..'|*'/../'*) ;;
  ${matchPattern})
    _od_pref="$HOME/Library/Preferences/com.apple.security.plist"
    _od_kc="$HOME/Library/Keychains/od-session.keychain-db"
    _od_marker="$HOME/Library/Keychains/.od-isolated-keychain"
    _od_ready="$HOME/Library/Keychains/.od-isolated-keychain.ready"
    _od_lock="$HOME/Library/Keychains/.od-keychain-init.lock"
    if [ ! -e "$_od_ready" ] && { { [ ! -e "$_od_pref" ] && [ ! -L "$_od_pref" ]; } || [ -f "$_od_marker" ]; }; then
      (
        umask 077
        /bin/mkdir -p "$HOME/Library/Preferences" "$HOME/Library/Keychains" || exit 1
        _od_locked=0
        _od_i=0
        while [ "$_od_i" -lt 50 ]; do
          if /bin/mkdir "$_od_lock" 2>/dev/null; then
            _od_locked=1
            break
          fi
          [ -e "$_od_ready" ] && break
          _od_i=$((_od_i + 1))
          /bin/sleep 0.05
        done
        if [ "$_od_locked" -eq 1 ]; then
          trap '/bin/rmdir "$_od_lock" 2>/dev/null' EXIT INT TERM
        elif [ -e "$_od_ready" ]; then
          exit 0
        else
          exit 1
        fi
        if [ ! -e "$_od_ready" ] && { { [ ! -e "$_od_pref" ] && [ ! -L "$_od_pref" ]; } || [ -f "$_od_marker" ]; }; then
          _od_pw=""
          if [ -f "$_od_marker" ]; then
            IFS= read -r _od_pw < "$_od_marker" || _od_pw=""
          fi
          if [ -z "$_od_pw" ]; then
            _od_pw="$(LC_ALL=C /usr/bin/od -An -tx1 -N16 /dev/urandom 2>/dev/null | /usr/bin/tr -d ' \\t\\n')"
            [ -n "$_od_pw" ] || _od_pw="od-isolated-session-keychain"
            _od_tmp="$_od_marker.$$.tmp"
            ( printf '%s\\n' "$_od_pw" > "$_od_tmp" && /bin/chmod 600 "$_od_tmp" && /bin/mv -f "$_od_tmp" "$_od_marker" ) || { /bin/rm -f "$_od_tmp" 2>/dev/null; exit 1; }
          fi
          if [ ! -e "$_od_kc" ]; then
            ${security} create-keychain -p "$_od_pw" "$_od_kc" </dev/null >/dev/null 2>&1 || exit 1
          fi
          ${security} set-keychain-settings "$_od_kc" </dev/null >/dev/null 2>&1 || exit 1
          ${security} default-keychain -d user -s "$_od_kc" </dev/null >/dev/null 2>&1 || exit 1
          ${security} list-keychains -d user -s "$_od_kc" </dev/null >/dev/null 2>&1 || exit 1
          : > "$_od_ready" || exit 1
          /bin/chmod 600 "$_od_ready" 2>/dev/null || true
        fi
      ) || printf '%s\\n' 'OpenDesign: could not initialize isolated macOS session keychain' >&2
    fi
    if [ -f "$_od_ready" ] && [ -f "$_od_marker" ] && [ -f "$_od_kc" ]; then
      _od_pw=""
      IFS= read -r _od_pw < "$_od_marker" || _od_pw=""
      if [ -n "$_od_pw" ]; then
        ${security} unlock-keychain -p "$_od_pw" "$_od_kc" </dev/null >/dev/null 2>&1 || true
      fi
    fi
    ;;
esac
exec ${shellQuote(input.opencodeBin)} "$@"
`;
}

/**
 * Materialize the content-addressed AMR macOS isolated-keychain launcher under
 * `<OD_DATA_DIR>/amr/launchers/`. Fail-open: returns `opencodeBin` unchanged on
 * non-macOS hosts, when `OD_DATA_DIR` / `HOME` is missing, or on any FS error.
 */
export function prepareAmrMacKeychainLauncher(
  env: NodeJS.ProcessEnv,
  opencodeBin: string,
  options: PrepareAmrMacKeychainLauncherOptions = {},
): string {
  if ((options.platform ?? process.platform) !== 'darwin') return opencodeBin;
  const dataDir = env.OD_DATA_DIR?.trim();
  const effectiveHome = env.HOME?.trim();
  if (
    !dataDir ||
    !path.isAbsolute(dataDir) ||
    !effectiveHome ||
    !path.isAbsolute(effectiveHome)
  ) {
    return opencodeBin;
  }

  const realHostHomes = new Set(
    pathWithRealpathVariants(options.hostHome ?? os.homedir()),
  );
  const configuredAmrHome = env.AMR_HOME?.trim();
  const amrHome = configuredAmrHome
    ? expandTildePath(configuredAmrHome, effectiveHome)
    : path.join(effectiveHome, '.amr');
  if (!path.isAbsolute(amrHome)) return opencodeBin;

  const sessionRoots: string[] = [];
  const exactHomes: string[] = [];

  for (const variant of pathWithRealpathVariants(
    path.join(amrHome, 'opencode-sessions'),
  )) {
    if (!realHostHomes.has(variant)) {
      sessionRoots.push(variant);
    }
  }

  const effectiveHomes = new Set(pathWithRealpathVariants(effectiveHome));
  const opencodeTestHome = env.OPENCODE_TEST_HOME?.trim();
  if (opencodeTestHome && path.isAbsolute(opencodeTestHome)) {
    for (const variant of pathWithRealpathVariants(opencodeTestHome)) {
      if (!realHostHomes.has(variant) && !effectiveHomes.has(variant)) {
        sessionRoots.push(variant);
        exactHomes.push(variant);
      }
    }
  }

  if (sessionRoots.length === 0 && exactHomes.length === 0) {
    return opencodeBin;
  }

  const script = buildAmrMacKeychainLauncher({
    opencodeBin,
    sessionRoots,
    exactHomes,
    ...(options.securityBin ? { securityBin: options.securityBin } : {}),
  });
  const id = createHash('sha256').update(script).digest('hex').slice(0, 16);
  const directory = path.join(dataDir, 'amr', 'launchers');
  const launcher = path.join(directory, `opencode-macos-keychain-${id}`);

  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    let previous: string | null = null;
    try {
      previous = readFileSync(launcher, 'utf8');
    } catch {
      // First launch for this companion/session-root pair.
    }
    if (previous !== script) {
      const temporary = `${launcher}.${process.pid}.${randomUUID()}.tmp`;
      try {
        writeFileSync(temporary, script, { flag: 'wx', mode: 0o700 });
        renameSync(temporary, launcher);
      } finally {
        rmSync(temporary, { force: true });
      }
    }
    chmodSync(launcher, 0o700);
    return launcher;
  } catch (error) {
    console.warn(
      'OpenDesign: could not prepare the AMR macOS isolated-keychain launcher; using the selected companion:',
      error instanceof Error ? error.message : String(error),
    );
    return opencodeBin;
  }
}

function readIsolatedKeychainPassword(markerPath: string): string | null {
  try {
    const value = readFileSync(markerPath, 'utf8').trim();
    return value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

function writeIsolatedKeychainPassword(
  markerPath: string,
  password: string,
): void {
  const temporary = `${markerPath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${password}\n`, { flag: 'wx', mode: 0o600 });
    chmodSync(temporary, 0o600);
    renameSync(temporary, markerPath);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function needsIsolatedKeychainInit(
  readyPath: string,
  prefPath: string,
  markerPath: string,
): boolean {
  if (hasPathEntry(readyPath)) return false;
  if (hasPathEntry(prefPath) && !hasPathEntry(markerPath)) return false;
  return true;
}

/**
 * Provision (and unlock on every call) an empty macOS Keychain inside an
 * isolated daemon-managed `HOME` such as `OD_SANDBOX_MODE`'s `agent-home`.
 * Never touches the real host `HOME` and always fails open.
 */
export function ensureMacOsIsolatedKeychain(
  isolatedHome: string,
  options: EnsureMacOsIsolatedKeychainOptions = {},
): boolean {
  if ((options.platform ?? process.platform) !== 'darwin') return false;
  const trimmed = isolatedHome.trim();
  if (!trimmed || !path.isAbsolute(trimmed)) return false;

  const normalizedHome = normalizePosixPrefix(trimmed);
  const realHostHomes = new Set(
    pathWithRealpathVariants(options.hostHome ?? os.homedir()),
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
  const readyPath = path.join(normalizedHome, MACOS_KEYCHAIN_READY_REL);
  const lockDir = path.join(normalizedHome, MACOS_KEYCHAIN_LOCK_REL);
  const childEnv: NodeJS.ProcessEnv = { ...process.env, HOME: normalizedHome };

  try {
    if (needsIsolatedKeychainInit(readyPath, prefPath, markerPath)) {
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
          if (!needsIsolatedKeychainInit(readyPath, prefPath, markerPath)) {
            break;
          }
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

      if (!locked) {
        if (needsIsolatedKeychainInit(readyPath, prefPath, markerPath)) {
          console.warn(
            'OpenDesign: timed out waiting for isolated macOS keychain lock',
          );
          return false;
        }
      } else {
        try {
          if (needsIsolatedKeychainInit(readyPath, prefPath, markerPath)) {
            let password = readIsolatedKeychainPassword(markerPath);
            if (!password) {
              password = randomBytes(16).toString('hex');
              writeIsolatedKeychainPassword(markerPath, password);
            }
            if (!existsSync(keychainPath)) {
              runSecurity(
                ['create-keychain', '-p', password, keychainPath],
                childEnv,
              );
            }
            runSecurity(['set-keychain-settings', keychainPath], childEnv);
            runSecurity(
              ['default-keychain', '-d', 'user', '-s', keychainPath],
              childEnv,
            );
            runSecurity(
              ['list-keychains', '-d', 'user', '-s', keychainPath],
              childEnv,
            );
            writeFileSync(readyPath, '', { mode: 0o600 });
            chmodSync(readyPath, 0o600);
          }
        } finally {
          try {
            rmdirSync(lockDir);
          } catch {
            // Best-effort lock cleanup.
          }
        }
      }
    }

    if (existsSync(readyPath)) {
      const password = readIsolatedKeychainPassword(markerPath);
      if (password && existsSync(keychainPath)) {
        runSecurity(['unlock-keychain', '-p', password, keychainPath], childEnv);
      }
    }
    return true;
  } catch (error) {
    console.warn(
      'OpenDesign: could not initialize isolated macOS keychain:',
      error instanceof Error ? error.message : String(error),
    );
    return false;
  }
}
