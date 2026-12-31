import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  MACOS_KEYCHAIN_DB_REL,
  MACOS_KEYCHAIN_LOCK_REL,
  MACOS_KEYCHAIN_MARKER_REL,
  MACOS_KEYCHAIN_PREFERENCES_REL,
  MACOS_KEYCHAIN_READY_REL,
  buildAmrMacKeychainLauncher,
  ensureMacOsIsolatedKeychain,
  prepareAmrMacKeychainLauncher,
} from '../../src/runtimes/macos-isolated-keychain.js';
import { spawnEnvForAgent } from '../../src/runtimes/env.js';
import {
  ensureSandboxRuntimeDirs,
  resolveSandboxRuntimeConfig,
} from '../../src/sandbox-mode.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const posixTest = process.platform === 'win32' ? test.skip : test;
const macTest = process.platform === 'darwin' ? test : test.skip;

describe('prepareAmrMacKeychainLauncher', () => {
  test('returns opencodeBin unchanged on non-darwin platforms', () => {
    const dir = makeTempDir('od-kc-non-darwin-');
    const opencodeBin = path.join(dir, 'opencode');
    const env = { OD_DATA_DIR: dir, HOME: path.join(dir, 'home') };

    expect(
      prepareAmrMacKeychainLauncher(env, opencodeBin, { platform: 'linux' }),
    ).toBe(opencodeBin);
    expect(
      prepareAmrMacKeychainLauncher(env, opencodeBin, { platform: 'win32' }),
    ).toBe(opencodeBin);
  });

  test('returns opencodeBin unchanged when OD_DATA_DIR or HOME is missing or relative', () => {
    const dir = makeTempDir('od-kc-missing-env-');
    const opencodeBin = path.join(dir, 'opencode');

    expect(
      prepareAmrMacKeychainLauncher({ HOME: dir }, opencodeBin, {
        platform: 'darwin',
      }),
    ).toBe(opencodeBin);
    expect(
      prepareAmrMacKeychainLauncher(
        { OD_DATA_DIR: 'relative/data', HOME: dir },
        opencodeBin,
        { platform: 'darwin' },
      ),
    ).toBe(opencodeBin);
    expect(
      prepareAmrMacKeychainLauncher({ OD_DATA_DIR: dir }, opencodeBin, {
        platform: 'darwin',
      }),
    ).toBe(opencodeBin);
  });

  test('fails open when launcher directory cannot be materialized', () => {
    const dir = makeTempDir('od-kc-failopen-');
    const fileAsDataDir = path.join(dir, 'not-a-dir');
    writeFileSync(fileAsDataDir, 'occupied');
    const opencodeBin = path.join(dir, 'opencode');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const selected = prepareAmrMacKeychainLauncher(
      { OD_DATA_DIR: fileAsDataDir, HOME: path.join(dir, 'home') },
      opencodeBin,
      { platform: 'darwin' },
    );

    expect(selected).toBe(opencodeBin);
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe('buildAmrMacKeychainLauncher shell behavior', () => {
  function setupFakeToolchain(root: string, options: { failSecurity?: boolean } = {}) {
    const logFile = path.join(root, 'security.log');
    const fakeSecurity = path.join(root, 'fake-security');
    writeFileSync(
      fakeSecurity,
      options.failSecurity
        ? `#!/bin/sh
printf '%s\\n' "$*" >> '${logFile}'
exit 42
`
        : `#!/bin/sh
printf '%s\\n' "$*" >> '${logFile}'
case "$1" in
  create-keychain)
    # Last arg is the keychain path
    for _a in "$@"; do _last="$_a"; done
    : > "$_last"
    ;;
  default-keychain)
    mkdir -p "$HOME/Library/Preferences"
    : > "$HOME/Library/Preferences/com.apple.security.plist"
    ;;
esac
exit 0
`,
      { mode: 0o700 },
    );
    chmodSync(fakeSecurity, 0o700);

    const fakeOpenCode = path.join(root, 'fake-opencode');
    writeFileSync(
      fakeOpenCode,
      `#!/bin/sh
printf 'HOME=%s\\n' "$HOME"
printf 'ARGC=%s\\n' "$#"
for _a in "$@"; do
  printf 'ARG=%s\\n' "$_a"
done
exit "\${FAKE_OPENCODE_EXIT:-0}"
`,
      { mode: 0o700 },
    );
    chmodSync(fakeOpenCode, 0o700);

    return { logFile, fakeSecurity, fakeOpenCode };
  }

  posixTest(
    'initializes isolated keychain on first run, unlocks on subsequent runs, and forwards argv/exit code',
    () => {
      const root = makeTempDir('od-kc-shell-');
      const { logFile, fakeSecurity, fakeOpenCode } = setupFakeToolchain(root);
      const sessionRoot = path.join(root, '.amr', 'opencode-sessions');
      const sessionHome = path.join(sessionRoot, 'session-abc');
      mkdirSync(sessionHome, { recursive: true });

      const launcher = path.join(root, 'launcher.sh');
      writeFileSync(
        launcher,
        buildAmrMacKeychainLauncher({
          opencodeBin: fakeOpenCode,
          sessionRoots: [sessionRoot],
          securityBin: fakeSecurity,
        }),
        { mode: 0o700 },
      );
      chmodSync(launcher, 0o700);

      const first = spawnSync(
        launcher,
        ['serve', '--hostname', '127.0.0.1', 'arg with space & "quote"'],
        {
          env: { ...process.env, HOME: sessionHome, FAKE_OPENCODE_EXIT: '7' },
          encoding: 'utf8',
        },
      );

      expect(first.status).toBe(7);
      expect(first.stdout).toContain(`HOME=${sessionHome}`);
      expect(first.stdout).toContain('ARGC=4');
      expect(first.stdout).toContain('ARG=arg with space & "quote"');

      const kcPath = path.join(sessionHome, MACOS_KEYCHAIN_DB_REL);
      const prefPath = path.join(sessionHome, MACOS_KEYCHAIN_PREFERENCES_REL);
      const markerPath = path.join(sessionHome, MACOS_KEYCHAIN_MARKER_REL);
      expect(existsSync(kcPath)).toBe(true);
      expect(existsSync(prefPath)).toBe(true);
      expect(existsSync(markerPath)).toBe(true);
      expect(statSync(path.dirname(kcPath)).mode & 0o777).toBe(0o700);

      const markerPassword = readFileSync(markerPath, 'utf8').trim();
      expect(markerPassword.length).toBeGreaterThan(0);
      expect(statSync(markerPath).mode & 0o777).toBe(0o600);

      const firstCalls = readFileSync(logFile, 'utf8').trim().split('\n');
      expect(firstCalls).toEqual([
        `create-keychain -p ${markerPassword} ${kcPath}`,
        `set-keychain-settings ${kcPath}`,
        `default-keychain -d user -s ${kcPath}`,
        `list-keychains -d user -s ${kcPath}`,
        `unlock-keychain -p ${markerPassword} ${kcPath}`,
      ]);

      // Second launch: skips create/default/list, still unlocks persisted keychain.
      writeFileSync(logFile, '');
      const second = spawnSync(launcher, ['--version'], {
        env: { ...process.env, HOME: sessionHome },
        encoding: 'utf8',
      });
      expect(second.status).toBe(0);
      const secondCalls = readFileSync(logFile, 'utf8').trim().split('\n');
      expect(secondCalls).toEqual([`unlock-keychain -p ${markerPassword} ${kcPath}`]);
    },
  );

  posixTest(
    'leaves host HOME, path-traversal HOME, and preconfigured user keychains untouched',
    () => {
      const root = makeTempDir('od-kc-confinement-');
      const { logFile, fakeSecurity, fakeOpenCode } = setupFakeToolchain(root);
      const sessionRoot = path.join(root, '.amr', 'opencode-sessions');
      const hostHome = path.join(root, 'host-home');
      const preconfiguredSession = path.join(sessionRoot, 'custom-kc');
      mkdirSync(hostHome, { recursive: true });
      mkdirSync(path.join(preconfiguredSession, 'Library', 'Preferences'), {
        recursive: true,
      });
      writeFileSync(
        path.join(preconfiguredSession, MACOS_KEYCHAIN_PREFERENCES_REL),
        'existing-prefs',
      );

      const launcher = path.join(root, 'launcher.sh');
      writeFileSync(
        launcher,
        buildAmrMacKeychainLauncher({
          opencodeBin: fakeOpenCode,
          sessionRoots: [sessionRoot],
          securityBin: fakeSecurity,
        }),
        { mode: 0o700 },
      );
      chmodSync(launcher, 0o700);

      for (const candidateHome of [
        hostHome,
        `${sessionRoot}/../host-home`,
        preconfiguredSession,
      ]) {
        const res = spawnSync(launcher, ['--version'], {
          env: { ...process.env, HOME: candidateHome },
          encoding: 'utf8',
        });
        expect(res.status).toBe(0);
      }

      expect(existsSync(logFile)).toBe(false);
      expect(
        readFileSync(
          path.join(preconfiguredSession, MACOS_KEYCHAIN_PREFERENCES_REL),
          'utf8',
        ),
      ).toBe('existing-prefs');
    },
  );

  posixTest('fails open when security command exits non-zero', () => {
    const root = makeTempDir('od-kc-sec-fail-');
    const { fakeSecurity, fakeOpenCode } = setupFakeToolchain(root, {
      failSecurity: true,
    });
    const sessionRoot = path.join(root, '.amr', 'opencode-sessions');
    const sessionHome = path.join(sessionRoot, 'broken-session');
    mkdirSync(sessionHome, { recursive: true });

    const launcher = path.join(root, 'launcher.sh');
    writeFileSync(
      launcher,
      buildAmrMacKeychainLauncher({
        opencodeBin: fakeOpenCode,
        sessionRoots: [sessionRoot],
        securityBin: fakeSecurity,
      }),
      { mode: 0o700 },
    );
    chmodSync(launcher, 0o700);

    const res = spawnSync(launcher, ['run'], {
      env: { ...process.env, HOME: sessionHome },
      encoding: 'utf8',
    });

    expect(res.status).toBe(0);
    expect(res.stdout).toContain('ARG=run');
    expect(res.stderr).toContain(
      'OpenDesign: could not initialize isolated macOS session keychain',
    );
  });

  posixTest('handles concurrent first launches into the same session home', async () => {
    const root = makeTempDir('od-kc-concurrent-');
    const { fakeSecurity, fakeOpenCode } = setupFakeToolchain(root);
    const sessionRoot = path.join(root, '.amr', 'opencode-sessions');
    const sessionHome = path.join(sessionRoot, 'shared-session');
    mkdirSync(sessionHome, { recursive: true });

    const launcher = path.join(root, 'launcher.sh');
    writeFileSync(
      launcher,
      buildAmrMacKeychainLauncher({
        opencodeBin: fakeOpenCode,
        sessionRoots: [sessionRoot],
        securityBin: fakeSecurity,
      }),
      { mode: 0o700 },
    );
    chmodSync(launcher, 0o700);

    const results = await Promise.all(
      Array.from({ length: 4 }, (_, i) =>
        new Promise<{ code: number | null; stderr: string }>((resolve) => {
          const child = spawn(launcher, [`worker-${i}`], {
            env: { ...process.env, HOME: sessionHome },
          });
          let stderr = '';
          child.stderr.on('data', (chunk) => {
            stderr += String(chunk);
          });
          child.on('close', (code) => resolve({ code, stderr }));
        }),
      ),
    );

    for (const r of results) {
      expect(r.code).toBe(0);
      expect(r.stderr).toBe('');
    }
    expect(existsSync(path.join(sessionHome, MACOS_KEYCHAIN_PREFERENCES_REL))).toBe(true);
    expect(existsSync(path.join(sessionHome, MACOS_KEYCHAIN_MARKER_REL))).toBe(true);
    expect(existsSync(path.join(sessionHome, MACOS_KEYCHAIN_READY_REL))).toBe(true);
  });

  posixTest(
    'persists password before create-keychain and recovers from mid-sequence failures on retry',
    () => {
      for (const failCommand of ['set-keychain-settings', 'list-keychains'] as const) {
        const root = makeTempDir(`od-kc-shell-retry-${failCommand}-`);
        const logFile = path.join(root, 'security.log');
        const failFlag = path.join(root, 'fail-once.flag');
        writeFileSync(failFlag, failCommand);

        const fakeSecurity = path.join(root, 'fake-security');
        writeFileSync(
          fakeSecurity,
          `#!/bin/sh
printf '%s\\n' "$*" >> '${logFile}'
if [ "$1" = "create-keychain" ]; then
  if [ ! -s "$HOME/Library/Keychains/.od-isolated-keychain" ]; then
    echo "marker missing before create-keychain" >&2
    exit 99
  fi
fi
if [ -f '${failFlag}' ] && [ "$(cat '${failFlag}')" = "$1" ]; then
  rm -f '${failFlag}'
  exit 42
fi
case "$1" in
  create-keychain)
    for _a in "$@"; do _last="$_a"; done
    : > "$_last"
    ;;
  default-keychain)
    mkdir -p "$HOME/Library/Preferences"
    : > "$HOME/Library/Preferences/com.apple.security.plist"
    ;;
esac
exit 0
`,
          { mode: 0o700 },
        );
        chmodSync(fakeSecurity, 0o700);

        const fakeOpenCode = path.join(root, 'fake-opencode');
        writeFileSync(fakeOpenCode, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
        chmodSync(fakeOpenCode, 0o700);

        const sessionRoot = path.join(root, '.amr', 'opencode-sessions');
        const sessionHome = path.join(sessionRoot, 'retry-session');
        mkdirSync(sessionHome, { recursive: true });

        const launcher = path.join(root, 'launcher.sh');
        writeFileSync(
          launcher,
          buildAmrMacKeychainLauncher({
            opencodeBin: fakeOpenCode,
            sessionRoots: [sessionRoot],
            securityBin: fakeSecurity,
          }),
          { mode: 0o700 },
        );
        chmodSync(launcher, 0o700);

        const first = spawnSync(launcher, [], {
          env: { ...process.env, HOME: sessionHome },
          encoding: 'utf8',
        });
        expect(first.status).toBe(0);
        expect(first.stderr).toContain(
          'OpenDesign: could not initialize isolated macOS session keychain',
        );

        const kcPath = path.join(sessionHome, MACOS_KEYCHAIN_DB_REL);
        const prefPath = path.join(sessionHome, MACOS_KEYCHAIN_PREFERENCES_REL);
        const markerPath = path.join(sessionHome, MACOS_KEYCHAIN_MARKER_REL);
        const readyPath = path.join(sessionHome, MACOS_KEYCHAIN_READY_REL);
        expect(existsSync(kcPath)).toBe(true);
        expect(existsSync(markerPath)).toBe(true);
        expect(existsSync(readyPath)).toBe(false);
        expect(existsSync(prefPath)).toBe(failCommand === 'list-keychains');

        const originalPassword = readFileSync(markerPath, 'utf8').trim();
        expect(originalPassword.length).toBeGreaterThan(0);
        const firstCalls = readFileSync(logFile, 'utf8').trim().split('\n');
        expect(firstCalls).not.toContain(`unlock-keychain -p ${originalPassword} ${kcPath}`);

        writeFileSync(logFile, '');
        const second = spawnSync(launcher, [], {
          env: { ...process.env, HOME: sessionHome },
          encoding: 'utf8',
        });
        expect(second.status).toBe(0);
        expect(second.stderr).toBe('');
        expect(existsSync(readyPath)).toBe(true);
        expect(readFileSync(markerPath, 'utf8').trim()).toBe(originalPassword);

        const retryCalls = readFileSync(logFile, 'utf8').trim().split('\n');
        expect(retryCalls).toEqual([
          `set-keychain-settings ${kcPath}`,
          `default-keychain -d user -s ${kcPath}`,
          `list-keychains -d user -s ${kcPath}`,
          `unlock-keychain -p ${originalPassword} ${kcPath}`,
        ]);
      }
    },
  );

  posixTest(
    'fails open without mutating when lock contention outlasts the retry window',
    () => {
      const root = makeTempDir('od-kc-shell-lock-timeout-');
      const { logFile, fakeSecurity, fakeOpenCode } = setupFakeToolchain(root);
      const sessionRoot = path.join(root, '.amr', 'opencode-sessions');
      const sessionHome = path.join(sessionRoot, 'contended-session');
      const lockPath = path.join(sessionHome, MACOS_KEYCHAIN_LOCK_REL);
      mkdirSync(lockPath, { recursive: true, mode: 0o700 });

      const launcher = path.join(root, 'launcher.sh');
      writeFileSync(
        launcher,
        buildAmrMacKeychainLauncher({
          opencodeBin: fakeOpenCode,
          sessionRoots: [sessionRoot],
          securityBin: fakeSecurity,
        }),
        { mode: 0o700 },
      );
      chmodSync(launcher, 0o700);

      const res = spawnSync(launcher, ['run'], {
        env: { ...process.env, HOME: sessionHome },
        encoding: 'utf8',
      });

      expect(res.status).toBe(0);
      expect(res.stdout).toContain('ARG=run');
      expect(res.stderr).toContain(
        'OpenDesign: could not initialize isolated macOS session keychain',
      );
      expect(existsSync(logFile)).toBe(false);
      expect(existsSync(lockPath)).toBe(true);
      expect(existsSync(path.join(sessionHome, MACOS_KEYCHAIN_MARKER_REL))).toBe(false);
      expect(existsSync(path.join(sessionHome, MACOS_KEYCHAIN_DB_REL))).toBe(false);
      expect(existsSync(path.join(sessionHome, MACOS_KEYCHAIN_PREFERENCES_REL))).toBe(false);
      expect(existsSync(path.join(sessionHome, MACOS_KEYCHAIN_READY_REL))).toBe(false);
    },
  );
});

describe('ensureMacOsIsolatedKeychain', () => {
  test('skips non-darwin, relative paths, and real host HOME', () => {
    const dir = makeTempDir('od-kc-ensure-skip-');
    const execSecurity = vi.fn();

    expect(
      ensureMacOsIsolatedKeychain(dir, { platform: 'linux', execSecurity }),
    ).toBe(false);
    expect(
      ensureMacOsIsolatedKeychain('relative/home', {
        platform: 'darwin',
        execSecurity,
      }),
    ).toBe(false);
    expect(
      ensureMacOsIsolatedKeychain(dir, {
        platform: 'darwin',
        hostHome: dir,
        execSecurity,
      }),
    ).toBe(false);
    expect(execSecurity).not.toHaveBeenCalled();
  });

  test('provisions isolated keychain once and unlocks on every call', () => {
    const dir = makeTempDir('od-kc-ensure-ok-');
    const isolatedHome = path.join(dir, 'agent-home');
    mkdirSync(isolatedHome, { recursive: true });
    const calls: string[][] = [];

    const execSecurity = (args: readonly string[]) => {
      calls.push([...args]);
      if (args[0] === 'create-keychain') {
        writeFileSync(args[args.length - 1]!, '');
      } else if (args[0] === 'default-keychain') {
        writeFileSync(path.join(isolatedHome, MACOS_KEYCHAIN_PREFERENCES_REL), '');
      }
    };

    expect(
      ensureMacOsIsolatedKeychain(isolatedHome, {
        platform: 'darwin',
        hostHome: '/Users/real-host',
        execSecurity,
      }),
    ).toBe(true);

    const kcPath = path.join(isolatedHome, MACOS_KEYCHAIN_DB_REL);
    const markerPath = path.join(isolatedHome, MACOS_KEYCHAIN_MARKER_REL);
    const markerPassword = readFileSync(markerPath, 'utf8').trim();
    expect(markerPassword).toMatch(/^[0-9a-f]{32}$/);
    expect(calls).toEqual([
      ['create-keychain', '-p', markerPassword, kcPath],
      ['set-keychain-settings', kcPath],
      ['default-keychain', '-d', 'user', '-s', kcPath],
      ['list-keychains', '-d', 'user', '-s', kcPath],
      ['unlock-keychain', '-p', markerPassword, kcPath],
    ]);

    calls.length = 0;
    expect(
      ensureMacOsIsolatedKeychain(isolatedHome, {
        platform: 'darwin',
        hostHome: '/Users/real-host',
        execSecurity,
      }),
    ).toBe(true);
    expect(calls).toEqual([['unlock-keychain', '-p', markerPassword, kcPath]]);
  });

  test('fails open when security throws', () => {
    const dir = makeTempDir('od-kc-ensure-fail-');
    const isolatedHome = path.join(dir, 'agent-home');
    mkdirSync(isolatedHome, { recursive: true });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(
      ensureMacOsIsolatedKeychain(isolatedHome, {
        platform: 'darwin',
        hostHome: '/Users/real-host',
        execSecurity: () => {
          throw new Error('security unavailable');
        },
      }),
    ).toBe(false);
    expect(warn).toHaveBeenCalledOnce();
  });

  test('persists password before create-keychain and recovers from mid-sequence failures on retry', () => {
    for (const failCommand of ['set-keychain-settings', 'list-keychains'] as const) {
      const dir = makeTempDir(`od-kc-ensure-retry-${failCommand}-`);
      const isolatedHome = path.join(dir, 'agent-home');
      mkdirSync(isolatedHome, { recursive: true });
      const kcPath = path.join(isolatedHome, MACOS_KEYCHAIN_DB_REL);
      const prefPath = path.join(isolatedHome, MACOS_KEYCHAIN_PREFERENCES_REL);
      const markerPath = path.join(isolatedHome, MACOS_KEYCHAIN_MARKER_REL);
      const readyPath = path.join(isolatedHome, MACOS_KEYCHAIN_READY_REL);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const calls: string[][] = [];
      let shouldFail = true;
      let passwordSeenAtCreate: string | null = null;

      const execSecurity = (args: readonly string[]) => {
        calls.push([...args]);
        if (args[0] === 'create-keychain') {
          expect(existsSync(markerPath)).toBe(true);
          passwordSeenAtCreate = readFileSync(markerPath, 'utf8').trim();
          expect(passwordSeenAtCreate).toBe(args[2]);
          writeFileSync(args[args.length - 1]!, '');
        } else if (args[0] === 'default-keychain') {
          writeFileSync(prefPath, '');
        }
        if (shouldFail && args[0] === failCommand) {
          shouldFail = false;
          throw new Error(`injected failure at ${failCommand}`);
        }
      };

      expect(
        ensureMacOsIsolatedKeychain(isolatedHome, {
          platform: 'darwin',
          hostHome: '/Users/real-host',
          execSecurity,
        }),
      ).toBe(false);
      expect(warn).toHaveBeenCalledOnce();
      expect(passwordSeenAtCreate).toMatch(/^[0-9a-f]{32}$/);
      expect(existsSync(kcPath)).toBe(true);
      expect(existsSync(markerPath)).toBe(true);
      expect(existsSync(readyPath)).toBe(false);
      expect(existsSync(prefPath)).toBe(failCommand === 'list-keychains');

      calls.length = 0;
      expect(
        ensureMacOsIsolatedKeychain(isolatedHome, {
          platform: 'darwin',
          hostHome: '/Users/real-host',
          execSecurity,
        }),
      ).toBe(true);
      expect(existsSync(readyPath)).toBe(true);
      expect(readFileSync(markerPath, 'utf8').trim()).toBe(passwordSeenAtCreate);
      expect(calls).toEqual([
        ['set-keychain-settings', kcPath],
        ['default-keychain', '-d', 'user', '-s', kcPath],
        ['list-keychains', '-d', 'user', '-s', kcPath],
        ['unlock-keychain', '-p', passwordSeenAtCreate!, kcPath],
      ]);
      warn.mockRestore();
    }
  });

  test('fails open without mutating when lock contention outlasts the retry window', () => {
    const dir = makeTempDir('od-kc-ensure-lock-timeout-');
    const isolatedHome = path.join(dir, 'agent-home');
    const lockPath = path.join(isolatedHome, MACOS_KEYCHAIN_LOCK_REL);
    mkdirSync(lockPath, { recursive: true, mode: 0o700 });
    const execSecurity = vi.fn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(
      ensureMacOsIsolatedKeychain(isolatedHome, {
        platform: 'darwin',
        hostHome: '/Users/real-host',
        execSecurity,
      }),
    ).toBe(false);

    expect(warn).toHaveBeenCalledOnce();
    expect(execSecurity).not.toHaveBeenCalled();
    expect(existsSync(lockPath)).toBe(true);
    expect(existsSync(path.join(isolatedHome, MACOS_KEYCHAIN_MARKER_REL))).toBe(false);
    expect(existsSync(path.join(isolatedHome, MACOS_KEYCHAIN_DB_REL))).toBe(false);
    expect(existsSync(path.join(isolatedHome, MACOS_KEYCHAIN_PREFERENCES_REL))).toBe(false);
    expect(existsSync(path.join(isolatedHome, MACOS_KEYCHAIN_READY_REL))).toBe(false);
  });
});

describe('macOS native isolated keychain integration', () => {
  macTest(
    'AMR launcher provisions and re-unlocks a session-local keychain without touching host keychain',
    () => {
      const root = makeTempDir('od-kc-native-amr-');
      const dataDir = path.join(root, 'data');
      const fakeHostHome = path.join(root, 'fake-host-home');
      const opencodeBinDir = path.join(fakeHostHome, '.opencode', 'bin');
      const fakeOpenCode = path.join(opencodeBinDir, 'opencode');
      mkdirSync(dataDir, { recursive: true });
      mkdirSync(opencodeBinDir, { recursive: true });

      // Fake OpenCode inspects `security default-keychain -d user` in the
      // session HOME Vela gave it, proving native tools see a working keychain.
      writeFileSync(
        fakeOpenCode,
        `#!/bin/sh
/usr/bin/security default-keychain -d user
`,
        { mode: 0o700 },
      );
      chmodSync(fakeOpenCode, 0o700);

      const realDefaultBefore = execFileSync(
        '/usr/bin/security',
        ['default-keychain', '-d', 'user'],
        { encoding: 'utf8' },
      ).trim();

      const previousEnv = {
        PATH: process.env.PATH,
        OD_AGENT_HOME: process.env.OD_AGENT_HOME,
        OD_RESOURCE_ROOT: process.env.OD_RESOURCE_ROOT,
        VELA_OPENCODE_BIN: process.env.VELA_OPENCODE_BIN,
      };
      let env: NodeJS.ProcessEnv;
      let explicitEnv: NodeJS.ProcessEnv;
      try {
        process.env.PATH = '/usr/bin:/bin';
        process.env.OD_AGENT_HOME = fakeHostHome;
        delete process.env.OD_RESOURCE_ROOT;
        delete process.env.VELA_OPENCODE_BIN;

        env = spawnEnvForAgent('amr', {
          OD_DATA_DIR: dataDir,
          HOME: fakeHostHome,
          PATH: '/usr/bin:/bin',
        });

        // Explicit VELA_OPENCODE_BIN override is preserved untouched.
        explicitEnv = spawnEnvForAgent(
          'amr',
          {
            OD_DATA_DIR: dataDir,
            HOME: fakeHostHome,
            PATH: '/usr/bin:/bin',
          },
          { VELA_OPENCODE_BIN: fakeOpenCode },
        );
      } finally {
        for (const [key, value] of Object.entries(previousEnv)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }

      // Launcher wraps auto-discovered OpenCode binary.
      expect(env.VELA_OPENCODE_BIN).toBeTruthy();
      expect(env.VELA_OPENCODE_BIN).not.toBe(fakeOpenCode);
      expect(env.VELA_OPENCODE_BIN).toContain(path.join(dataDir, 'amr', 'launchers'));
      expect(explicitEnv.VELA_OPENCODE_BIN).toBe(fakeOpenCode);

      // Simulate Vela spawning opencode with an isolated per-conversation HOME.
      const sessionHome = path.join(
        fakeHostHome,
        '.amr',
        'opencode-sessions',
        'deadbeef01',
      );
      mkdirSync(sessionHome, { recursive: true });

      // Before launcher: isolated HOME has no default keychain (fails).
      const before = spawnSync('/usr/bin/security', ['default-keychain', '-d', 'user'], {
        env: { ...process.env, HOME: sessionHome },
        encoding: 'utf8',
      });
      expect(before.status).not.toBe(0);

      // Through launcher: isolated HOME gets its own local login.keychain-db.
      const after = spawnSync(env.VELA_OPENCODE_BIN!, [], {
        env: { ...process.env, HOME: sessionHome },
        encoding: 'utf8',
      });
      expect(after.status).toBe(0);
      const resolvedKeychain = JSON.parse(after.stdout.trim()) as string;
      expect(realpathSync(resolvedKeychain)).toBe(
        realpathSync(path.join(sessionHome, MACOS_KEYCHAIN_DB_REL)),
      );
      expect(resolvedKeychain).not.toBe(JSON.parse(realDefaultBefore));

      // Simulate reboot / lock: lock the session keychain, re-run launcher,
      // then verify adding a generic password succeeds immediately without
      // interactive prompts (tight timeout catches any SecurityAgent dialog).
      execFileSync('/usr/bin/security', ['lock-keychain', resolvedKeychain], {
        env: { ...process.env, HOME: sessionHome },
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 3_000,
      });
      const relaunched = spawnSync(env.VELA_OPENCODE_BIN!, [], {
        env: { ...process.env, HOME: sessionHome },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 3_000,
      });
      expect(relaunched.status).toBe(0);

      const writeCheck = spawnSync(
        '/usr/bin/security',
        [
          'add-generic-password',
          '-a',
          'Chrome',
          '-s',
          'Chrome Safe Storage',
          '-w',
          'smoke-secret',
          '-A',
          resolvedKeychain,
        ],
        {
          env: { ...process.env, HOME: sessionHome },
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 3_000,
        },
      );
      expect(writeCheck.status).toBe(0);

      // Real host default keychain must be completely untouched.
      const realDefaultAfter = execFileSync(
        '/usr/bin/security',
        ['default-keychain', '-d', 'user'],
        { encoding: 'utf8' },
      ).trim();
      expect(realDefaultAfter).toBe(realDefaultBefore);
    },
  );

  macTest(
    'ensureSandboxRuntimeDirs provisions an isolated keychain inside sandbox agent-home',
    () => {
      const dataDir = makeTempDir('od-kc-native-sandbox-');
      const config = resolveSandboxRuntimeConfig(true, dataDir);
      ensureSandboxRuntimeDirs(config);

      const res = spawnSync('/usr/bin/security', ['default-keychain', '-d', 'user'], {
        env: { ...process.env, HOME: config.roots.agentHomeDir },
        encoding: 'utf8',
      });
      expect(res.status).toBe(0);
      const resolved = JSON.parse(res.stdout.trim()) as string;
      expect(realpathSync(resolved)).toBe(
        realpathSync(path.join(config.roots.agentHomeDir, MACOS_KEYCHAIN_DB_REL)),
      );
      expect(resolved.startsWith(homedir() + '/Library/')).toBe(false);
    },
  );
});
