import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Exercise the private SDK installer with offline fixtures in the public policy suite.
import './policy/vela-deployment.test.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';
import {
  GUARDED_PACKAGES,
  parseSemver,
  resolveEnforcementScope,
  runCli,
  semverCompare,
  validateInternalSdks,
} from '../.github/scripts/check-internal-sdk.mjs';

const VALID_SHA512 = `sha512-${Buffer.alloc(64, 0xab).toString('base64')}`;
const INTERNAL_REGISTRY_ORIGIN = ['https:/', 'npm.powerformer.net'].join('/');

function makeLockFixture({
  pilotVersion = '0.8.2',
  shelfVersion = '0.1.0',
  pilotResolved = undefined,
  shelfResolved = `${INTERNAL_REGISTRY_ORIGIN}/@powerformer-internal/shelf-sdk/-/shelf-sdk-0.1.0.tgz`,
  pilotIntegrity = VALID_SHA512,
  shelfIntegrity = VALID_SHA512,
} = {}) {
  const packageJson = {
    name: 'opengame-fixture',
    optionalDependencies: {
      ...(pilotVersion !== null ? { '@powerformer-internal/pilot-sdk': pilotVersion } : {}),
      ...(shelfVersion !== null ? { '@powerformer-internal/shelf-sdk': shelfVersion } : {}),
    },
  };
  const packages = {
    '': {
      optionalDependencies: { ...packageJson.optionalDependencies },
    },
  };
  if (pilotVersion !== null) {
    packages['node_modules/@powerformer-internal/pilot-sdk'] = {
      version: pilotVersion,
      optional: true,
      ...(pilotIntegrity !== null ? { integrity: pilotIntegrity } : {}),
      ...(pilotResolved !== undefined ? { resolved: pilotResolved } : {}),
    };
  }
  if (shelfVersion !== null) {
    packages['node_modules/@powerformer-internal/shelf-sdk'] = {
      version: shelfVersion,
      optional: true,
      ...(shelfIntegrity !== null ? { integrity: shelfIntegrity } : {}),
      ...(shelfResolved !== undefined ? { resolved: shelfResolved } : {}),
    };
  }
  return {
    packageJson,
    packageLockJson: { lockfileVersion: 3, packages },
  };
}

test('accepts valid stable internal SDK locks (omitted or exact resolved)', () => {
  const { packageJson, packageLockJson } = makeLockFixture();
  const result = validateInternalSdks({ packageJson, packageLockJson });
  assert.equal(result.ok, true, result.errors.join('\n'));
  assert.deepEqual(result.errors, []);
});

test('passes when guarded internal SDKs are not yet adopted (Wave 1 baseline)', () => {
  const result = validateInternalSdks({
    packageJson: { name: 'opengame', dependencies: { express: '5.0.0' } },
    packageLockJson: { lockfileVersion: 3, packages: { '': { dependencies: { express: '5.0.0' } } } },
  });
  assert.equal(result.ok, true);
});

test('rejects prereleases, build metadata, leading zeros, ranges, and non-registry protocols on main', () => {
  const badVersions = [
    '0.1.0-test.5',
    '0.1.0-rc.1',
    '0.1.0+build.1',
    '01.0.0',
    '^0.1.0',
    '~0.1.0',
    '>=0.1.0',
    'file:../shelf-sdk',
    'git+https://github.com/nexu-io/shelf-sdk.git',
    'workspace:*',
  ];
  for (const version of badVersions) {
    const { packageJson, packageLockJson } = makeLockFixture({
      shelfVersion: version,
      shelfResolved: undefined,
    });
    const result = validateInternalSdks({ packageJson, packageLockJson });
    assert.equal(result.ok, false, `Expected rejection for ${version}`);
    assert.match(result.errors[0], /strict canonical SemVer/);
  }
});

test('enforces only on main targets and passes through on non-main branches and PRs', async t => {
  assert.equal(resolveEnforcementScope({ GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main' }).enforce, true);
  assert.equal(resolveEnforcementScope({ GITHUB_EVENT_NAME: 'pull_request', PR_BASE_REF: 'main' }).enforce, true);

  for (const env of [
    { GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/cloud/main' },
    { GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/daily/2026-12-16' },
    { GITHUB_EVENT_NAME: 'pull_request', PR_BASE_REF: 'cloud/main' },
    { GITHUB_EVENT_NAME: 'pull_request', PR_BASE_REF: 'feat/test-branch' },
    { GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main' },
  ]) {
    assert.equal(resolveEnforcementScope(env).enforce, false);
  }

  const dir = await mkdtemp(path.join(os.tmpdir(), 'sdk-guard-passthrough-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { packageJson, packageLockJson } = makeLockFixture({
    shelfVersion: '0.1.0-test.5',
    shelfResolved: undefined,
  });
  await writeFile(path.join(dir, 'package.json'), JSON.stringify(packageJson));
  await writeFile(path.join(dir, 'package-lock.json'), JSON.stringify(packageLockJson));

  const nonMainExit = await runCli(['--cwd', dir], {
    GITHUB_EVENT_NAME: 'pull_request',
    PR_BASE_REF: 'cloud/main',
  });
  assert.equal(nonMainExit, 0);

  // Missing base ref on pull_request to main must fail closed
  const missingBaseExit = await runCli(['--cwd', dir], {
    GITHUB_EVENT_NAME: 'pull_request',
    PR_BASE_REF: 'main',
  });
  assert.equal(missingBaseExit, 1);

  const mainExit = await runCli(['--cwd', dir, '--base-package-json', path.join(dir, 'package.json')], {
    GITHUB_EVENT_NAME: 'pull_request',
    PR_BASE_REF: 'main',
  });
  assert.equal(mainExit, 1);

  const badBaseRefExit = await runCli(['--cwd', dir, '--base-ref', 'origin/nonexistent', '--enforce'], {});
  assert.equal(badBaseRefExit, 1);
});

test('rejects 3-point version mismatches and non-dependencies placement', () => {
  const mismatchRoot = makeLockFixture();
  mismatchRoot.packageLockJson.packages[''].optionalDependencies['@powerformer-internal/shelf-sdk'] = '0.1.1';
  assert.equal(validateInternalSdks(mismatchRoot).ok, false);

  const mismatchEntry = makeLockFixture();
  mismatchEntry.packageLockJson.packages['node_modules/@powerformer-internal/shelf-sdk'].version = '0.1.1';
  assert.equal(validateInternalSdks(mismatchEntry).ok, false);

  const missingLockEntry = makeLockFixture();
  delete missingLockEntry.packageLockJson.packages['node_modules/@powerformer-internal/shelf-sdk'];
  assert.equal(validateInternalSdks(missingLockEntry).ok, false);

  const devDep = makeLockFixture({ shelfVersion: null });
  devDep.packageJson.devDependencies = { '@powerformer-internal/shelf-sdk': '0.1.0' };
  const devResult = validateInternalSdks(devDep);
  assert.equal(devResult.ok, false);
  assert.match(devResult.errors[0], /devDependencies/);
});

test('requires optional placement so public installs skip the private SDKs', () => {
  // The layout before the optional move: required dependencies make public npm ci fail with E403.
  const required = makeLockFixture();
  required.packageJson.dependencies = required.packageJson.optionalDependencies;
  delete required.packageJson.optionalDependencies;
  required.packageLockJson.packages[''].dependencies = required.packageLockJson.packages[''].optionalDependencies;
  delete required.packageLockJson.packages[''].optionalDependencies;
  const requiredResult = validateInternalSdks(required);
  assert.equal(requiredResult.ok, false);
  assert.match(requiredResult.errors.join('\n'), /must be declared in package\.json optionalDependencies, not dependencies/);
  assert.match(requiredResult.errors.join('\n'), /package-lock\.json\[""\]\.optionalDependencies, not dependencies/);

  const notMarkedOptional = makeLockFixture();
  delete notMarkedOptional.packageLockJson.packages['node_modules/@powerformer-internal/pilot-sdk'].optional;
  const markResult = validateInternalSdks(notMarkedOptional);
  assert.equal(markResult.ok, false);
  assert.match(markResult.errors.join('\n'), /pilot-sdk package-lock\.json entry must be marked optional/);
});

test('repository manifest keeps the private SDKs optional', async () => {
  const root = path.resolve(import.meta.dirname, '..');
  const result = validateInternalSdks({
    packageJson: JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')),
    packageLockJson: JSON.parse(await readFile(path.join(root, 'package-lock.json'), 'utf8')),
  });
  assert.equal(result.ok, true, result.errors.join('\n'));
});

test('rejects missing or invalid sha512 integrity', () => {
  for (const integrity of [
    null,
    '',
    'sha256-abcdef',
    `sha512-${Buffer.alloc(32, 0xab).toString('base64')}`,
    'sha512-not-valid-base64!',
  ]) {
    const fixture = makeLockFixture({ pilotIntegrity: integrity });
    const result = validateInternalSdks(fixture);
    assert.equal(result.ok, false, `Expected failure for integrity=${String(integrity)}`);
    assert.match(result.errors[0], /sha512/);
  }
});

test('rejects bad resolved URLs, internal SDK overrides, and nested duplicate copies', () => {
  const badResolved = makeLockFixture({
    shelfResolved: 'https://registry.npmjs.org/@powerformer-internal/shelf-sdk/-/shelf-sdk-0.1.0.tgz',
  });
  assert.equal(validateInternalSdks(badResolved).ok, false);

  const wrongVersionResolved = makeLockFixture({
    shelfResolved: `${INTERNAL_REGISTRY_ORIGIN}/@powerformer-internal/shelf-sdk/-/shelf-sdk-0.0.9.tgz`,
  });
  assert.equal(validateInternalSdks(wrongVersionResolved).ok, false);

  const withOverride = makeLockFixture();
  withOverride.packageJson.overrides = { '@powerformer-internal/shelf-sdk': '0.1.0' };
  const overrideResult = validateInternalSdks(withOverride);
  assert.equal(overrideResult.ok, false);
  assert.match(overrideResult.errors[0], /override/i);

  const withNestedOverride = makeLockFixture();
  withNestedOverride.packageJson.overrides = {
    'some-pkg': { '@powerformer-internal/pilot-sdk': '0.8.2' },
  };
  assert.equal(validateInternalSdks(withNestedOverride).ok, false);

  const withNestedCopy = makeLockFixture();
  withNestedCopy.packageLockJson.packages['node_modules/foo/node_modules/@powerformer-internal/shelf-sdk'] = {
    version: '0.1.0',
    integrity: VALID_SHA512,
  };
  const nestedResult = validateInternalSdks(withNestedCopy);
  assert.equal(nestedResult.ok, false);
  assert.match(nestedResult.errors[0], /Nested duplicate/);
});

test('enforces monotonic SemVer non-regression and supports [allow-sdk-downgrade]', async t => {
  assert.equal(semverCompare('0.1.0', '0.1.0-test.5'), 1);
  assert.equal(semverCompare('0.1.0-test.10', '0.1.0-test.5'), 1);
  assert.equal(semverCompare('0.8.1', '0.8.2'), -1);
  assert.equal(semverCompare('0.8.2', '0.8.2+build.9'), 0);
  assert.throws(() => parseSemver('01.0.0'));

  const upgrade = validateInternalSdks({
    ...makeLockFixture({ shelfVersion: '0.1.0' }),
    basePackageJson: {
      dependencies: {
        '@powerformer-internal/pilot-sdk': '0.8.2',
        '@powerformer-internal/shelf-sdk': '0.1.0-test.5',
      },
    },
  });
  assert.equal(upgrade.ok, true, upgrade.errors.join('\n'));

  const downgrade = validateInternalSdks({
    ...makeLockFixture({ pilotVersion: '0.8.1' }),
    basePackageJson: {
      dependencies: {
        '@powerformer-internal/pilot-sdk': '0.8.2',
        '@powerformer-internal/shelf-sdk': '0.1.0',
      },
    },
  });
  assert.equal(downgrade.ok, false);
  assert.match(downgrade.errors[0], /downgrade blocked/);

  const optionalBaseDowngrade = validateInternalSdks({
    ...makeLockFixture({ pilotVersion: '0.8.1' }),
    basePackageJson: {
      optionalDependencies: {
        '@powerformer-internal/pilot-sdk': '0.8.2',
        '@powerformer-internal/shelf-sdk': '0.1.0',
      },
    },
  });
  assert.equal(optionalBaseDowngrade.ok, false);
  assert.match(optionalBaseDowngrade.errors[0], /downgrade blocked/);

  const allowedFlag = validateInternalSdks({
    ...makeLockFixture({ pilotVersion: '0.8.1' }),
    basePackageJson: {
      dependencies: {
        '@powerformer-internal/pilot-sdk': '0.8.2',
        '@powerformer-internal/shelf-sdk': '0.1.0',
      },
    },
    allowDowngrade: true,
  });
  assert.equal(allowedFlag.ok, true);

  // End-to-end CLI check with git commit / PR title escape hatch and base-package-json
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sdk-guard-downgrade-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { packageJson, packageLockJson } = makeLockFixture({ pilotVersion: '0.8.1' });
  await writeFile(path.join(dir, 'package.json'), JSON.stringify(packageJson));
  await writeFile(path.join(dir, 'package-lock.json'), JSON.stringify(packageLockJson));
  const basePath = path.join(dir, 'base-package.json');
  await writeFile(
    basePath,
    JSON.stringify({
      dependencies: {
        '@powerformer-internal/pilot-sdk': '0.8.2',
        '@powerformer-internal/shelf-sdk': '0.1.0',
      },
    }),
  );

  assert.equal(
    await runCli(['--cwd', dir, '--base-package-json', basePath, '--enforce'], {}),
    1,
  );
  assert.equal(
    await runCli(['--cwd', dir, '--base-package-json', basePath, '--enforce'], {
      PR_TITLE: 'chore: rollback pilot-sdk [allow-sdk-downgrade]',
    }),
    0,
  );

  // Verify git commit message escape hatch
  const git = (...args) =>
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.invalid',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.invalid',
      },
    });
  git('init', '--initial-branch=main');
  git('add', 'package.json', 'package-lock.json');
  git('commit', '-m', 'chore: rollback pilot-sdk [allow-sdk-downgrade]');
  assert.equal(
    await runCli(['--cwd', dir, '--base-package-json', basePath, '--enforce'], {}),
    0,
  );
});

test('PR commit-message escape hatch works via PR_HEAD_REF under synthetic merge checkout and PR_BODY', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sdk-guard-pr-head-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.invalid',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.invalid',
      },
    }).trim();

  git('init', '--initial-branch=main');
  const baseFixture = makeLockFixture({ pilotVersion: '0.8.2' });
  await writeFile(path.join(dir, 'package.json'), JSON.stringify(baseFixture.packageJson));
  await writeFile(path.join(dir, 'package-lock.json'), JSON.stringify(baseFixture.packageLockJson));
  git('add', 'package.json', 'package-lock.json');
  git('commit', '-m', 'base main');
  const baseSha = git('rev-parse', 'HEAD');
  git('update-ref', 'refs/remotes/origin/main', baseSha);

  // Create PR branch with [allow-sdk-downgrade] in an earlier PR commit, then a follow-up commit
  git('checkout', '-b', 'pr-branch');
  const downFixture = makeLockFixture({ pilotVersion: '0.8.1' });
  await writeFile(path.join(dir, 'package.json'), JSON.stringify(downFixture.packageJson));
  await writeFile(path.join(dir, 'package-lock.json'), JSON.stringify(downFixture.packageLockJson));
  git('add', 'package.json', 'package-lock.json');
  git('commit', '-m', 'chore: rollback pilot-sdk [allow-sdk-downgrade]');
  await writeFile(path.join(dir, 'README.md'), 'followup\n');
  git('add', 'README.md');
  git('commit', '-m', 'docs: followup');
  const prHeadSha = git('rev-parse', 'HEAD');
  git('update-ref', 'refs/remotes/origin/pr-head', prHeadSha);

  // Simulate shallow synthetic merge commit on detached HEAD without PR commit history on HEAD
  git('checkout', '--detach', baseSha);
  await writeFile(path.join(dir, 'package.json'), JSON.stringify(downFixture.packageJson));
  await writeFile(path.join(dir, 'package-lock.json'), JSON.stringify(downFixture.packageLockJson));
  git('add', 'package.json', 'package-lock.json');
  git('commit', '--amend', '--no-edit', '-m', 'Merge pull request #123');

  // Without PR_HEAD_REF or PR_BODY, synthetic merge HEAD does not see [allow-sdk-downgrade]
  assert.equal(
    await runCli(['--cwd', dir], {
      GITHUB_EVENT_NAME: 'pull_request',
      PR_BASE_REF: 'main',
    }),
    1,
  );

  // With PR_HEAD_REF pointing to fetched PR head, range origin/main..pr-head finds [allow-sdk-downgrade]
  assert.equal(
    await runCli(['--cwd', dir], {
      GITHUB_EVENT_NAME: 'pull_request',
      PR_BASE_REF: 'main',
      PR_HEAD_REF: 'refs/remotes/origin/pr-head',
    }),
    0,
  );

  // PR_BODY escape hatch also works
  assert.equal(
    await runCli(['--cwd', dir], {
      GITHUB_EVENT_NAME: 'pull_request',
      PR_BASE_REF: 'main',
      PR_BODY: 'Intentional rollback\n[allow-sdk-downgrade]',
    }),
    0,
  );
});

test('enforces fail-closed base non-regression on push', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sdk-guard-push-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.invalid',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.invalid',
      },
    }).trim();

  git('init', '--initial-branch=main');
  const baseFixture = makeLockFixture({ pilotVersion: '0.8.2' });
  await writeFile(path.join(dir, 'package.json'), JSON.stringify(baseFixture.packageJson));
  await writeFile(path.join(dir, 'package-lock.json'), JSON.stringify(baseFixture.packageLockJson));
  git('add', 'package.json', 'package-lock.json');
  git('commit', '-m', 'base main');
  const beforeSha = git('rev-parse', 'HEAD');

  const downFixture = makeLockFixture({ pilotVersion: '0.8.1' });
  await writeFile(path.join(dir, 'package.json'), JSON.stringify(downFixture.packageJson));
  await writeFile(path.join(dir, 'package-lock.json'), JSON.stringify(downFixture.packageLockJson));
  git('add', 'package.json', 'package-lock.json');
  git('commit', '-m', 'silent downgrade');

  // push: missing before SHA fails closed
  assert.equal(
    await runCli(['--cwd', dir], {
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/heads/main',
      PUSH_BEFORE_SHA: 'f'.repeat(40),
    }),
    1,
  );

  // push: valid PUSH_BEFORE_SHA detects downgrade and blocks
  assert.equal(
    await runCli(['--cwd', dir], {
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/heads/main',
      PUSH_BEFORE_SHA: beforeSha,
    }),
    1,
  );
});

test('ci.yml standalone job wires check-internal-sdk.mjs before ci-timing.mjs', async () => {
  const ci = await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const standalone = ci.split('  standalone:\n')[1];
  assert(standalone.includes('.github/scripts/check-internal-sdk.mjs'));
  assert(standalone.includes('package.json'));
  assert(standalone.includes('package-lock.json'));
  assert(
    standalone.includes(
      'git fetch --no-tags --depth=50 origin +refs/heads/main:refs/remotes/origin/main +refs/pull/${{ github.event.pull_request.number }}/head:refs/remotes/origin/pr-head',
    ),
  );
  assert(standalone.includes('PR_HEAD_REF:'));
  assert(standalone.includes('PUSH_BEFORE_SHA:'));
  const sdkIdx = standalone.indexOf('node .github/scripts/check-internal-sdk.mjs');
  const timingIdx = standalone.indexOf('node .github/scripts/ci-timing.mjs --workflow-budget');
  assert(sdkIdx > 0 && timingIdx > sdkIdx, 'check-internal-sdk.mjs must run before ci-timing.mjs');
  assert.equal(GUARDED_PACKAGES.length, 2);
});

async function fakeInstallFixture(t, { installed }) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sdk-install-verify-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { packageLockJson } = makeLockFixture({ pilotVersion: '0.8.1' });
  await writeFile(path.join(dir, 'package-lock.json'), JSON.stringify(packageLockJson));
  // A stand-in npm that "installs" the given SDKs, like npm skipping an unreachable optional package.
  const bin = path.join(dir, 'bin');
  await mkdir(bin);
  const writes = Object.entries(installed).map(([name, version]) =>
    `mkdir -p node_modules/@powerformer-internal/${name} && printf '{"version":"${version}"}' > node_modules/@powerformer-internal/${name}/package.json`);
  await writeFile(path.join(bin, 'npm'), `#!/bin/sh\n${writes.join('\n')}\nexit 0\n`, { mode: 0o755 });
  return { dir, env: { ...runtimeEnv.source, PATH: `${bin}${path.delimiter}${runtimeEnv.source.PATH}` } };
}

function runInstaller(command, args, options) {
  try {
    execFileSync(command, args, { ...options, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { status: 0, stderr: '' };
  } catch (error) {
    return { status: error.status, stderr: String(error.stderr) };
  }
}

const cloudInstaller = fileURLToPath(new URL('../scripts/cloud-npm-ci.sh', import.meta.url));
const warpInstaller = fileURLToPath(new URL('../scripts/warp-npm-ci.mjs', import.meta.url));

test('cloud and CI installers fail when npm skipped an optional internal SDK', { skip: process.platform === 'win32' }, async t => {
  for (const [label, installed] of [
    ['both missing', {}],
    ['shelf missing', { 'pilot-sdk': '0.8.1' }],
    ['wrong version', { 'pilot-sdk': '0.8.0', 'shelf-sdk': '0.1.0' }],
  ]) {
    const cloud = await fakeInstallFixture(t, { installed });
    const cloudResult = runInstaller('sh', [cloudInstaller], {
      cwd: cloud.dir,
      env: { ...cloud.env, OPENGAME_NPM_REGISTRY: 'https://registry.example.invalid/' },
    });
    assert.equal(cloudResult.status, 1, `cloud-npm-ci.sh: ${label}`);
    assert.match(cloudResult.stderr, /Internal SDK install incomplete/);

    const warp = await fakeInstallFixture(t, { installed });
    await mkdir(path.join(warp.dir, 'sdk'));
    const warpResult = runInstaller(process.execPath, [warpInstaller], {
      cwd: warp.dir,
      env: { ...warp.env, WARP_NPM_BUILD_DIR: path.join(warp.dir, 'sdk') },
    });
    assert.equal(warpResult.status, 1, `warp-npm-ci.mjs: ${label}`);
    assert.match(warpResult.stderr, /Internal SDK install incomplete/);
  }

  const complete = { 'pilot-sdk': '0.8.1', 'shelf-sdk': '0.1.0' };
  const cloud = await fakeInstallFixture(t, { installed: complete });
  assert.equal(runInstaller('sh', [cloudInstaller], {
    cwd: cloud.dir,
    env: { ...cloud.env, OPENGAME_NPM_REGISTRY: 'https://registry.example.invalid/' },
  }).status, 0);
  const warp = await fakeInstallFixture(t, { installed: complete });
  await mkdir(path.join(warp.dir, 'sdk'));
  assert.equal(runInstaller(process.execPath, [warpInstaller], {
    cwd: warp.dir,
    env: { ...warp.env, WARP_NPM_BUILD_DIR: path.join(warp.dir, 'sdk') },
  }).status, 0);
});
