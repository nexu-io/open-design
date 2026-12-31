import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkInputs, rehearsalVersion as expectedTarget } from '../../apps/desktop/tests/update-windows.mjs';
import { feedFixture } from '../../apps/desktop/tests/feed-fixture.mjs';
import { rehearsalVersion, rehearsalVersions } from './version.mjs';

test('both signing matrices package and upload each reserved version separately', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/next-signing.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const [apple, windows] = workflow.split('  apple:')[1].split('  windows:');
  assert.deepEqual(rehearsalVersions, ['1.0.0-beta.999', '1.0.0-beta.1000']);
  for (const [job, target] of [[apple, '${{ matrix.target }}'], [windows, 'win32-x64']]) {
    assert.ok(job.includes('version: [' + rehearsalVersions.join(', ') + ']'));
    assert.ok(job.includes('name: OpenDesign-rehearsal-' + target + '-${{ matrix.version }}'));
    assert.ok(job.includes('node packaging/rehearsal/version.mjs "${{ matrix.version }}"\n' +
      '          node packaging/internal/build.mjs ' + target));
  }
  assert.ok(apple.includes('target: [darwin-arm64, darwin-x64]'));
  assert.match(windows, /strategy:\s+fail-fast: false\s+max-parallel: 1\s+matrix:/);
  assert.match(windows, /Start-Sleep .*ToUnixTimeSeconds\(\) % 30[^]*?windows\.mjs sign/);
});

test('the unsigned Windows CRLF fixture stages the upgrade target explicitly', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/next-internal.yml', import.meta.url), 'utf8');
  assert.match(workflow, /GITHUB_REF=refs\/heads\/next-beta-rehearsal node packaging\/rehearsal\/version\.mjs 1\.0\.0-beta\.1000\s+node packaging\/internal\/build\.mjs win32-x64/);
});

test('only an explicit reserved version can relabel a disposable signing checkout', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'od-version-'));
  const cwd = dir.path;
  mkdirSync(join(cwd, 'apps/desktop'), { recursive: true });
  const path = join(cwd, 'apps/desktop/package.json');
  const original = { name: '@open-design/desktop-shell', version: '1.0.0-alpha.0', main: 'dist/electron.js' };
  writeFileSync(path, JSON.stringify(original));
  const invoke = (patch, ...args) => spawnSync(process.execPath, [fileURLToPath(new URL('./version.mjs', import.meta.url)), ...args], {
    cwd, env: { GITHUB_REF: 'refs/heads/next-beta-rehearsal', RUNNER_OS: 'Windows', OD_INTERNAL_OUT: 'out/rehearsal', ...patch },
  }).status;
  for (const RUNNER_OS of ['Windows', 'macOS']) {
    const env = { RUNNER_OS };
    const [first, second] = rehearsalVersions;
    for (const args of [[env], [env, first, second], [env, '1.0.0-beta.10'],
      [{ ...env, GITHUB_REF: 'refs/heads/next-beta-publish' }, first],
      [{ ...env, OD_INTERNAL_OUT: '' }, first], [{ RUNNER_OS: 'Linux' }, first]]) {
      assert.notEqual(invoke(...args), 0);
      assert.deepEqual(JSON.parse(readFileSync(path)), original);
    }
    for (const version of rehearsalVersions) {
      assert.equal(invoke(env, version), 0);
      assert.deepEqual(JSON.parse(readFileSync(path)), { ...original, version });
    }
    writeFileSync(path, JSON.stringify(original));
  }
});

test('the update feed rejects both rehearsals even with matching Windows release evidence', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'od-feed-'));
  const file = join(dir.path, 'input.exe');
  writeFileSync(file, 'fixture');
  const hash = createHash('sha256').update('fixture').digest('hex');
  const tool = join(import.meta.dirname, '../release/update-feed.mjs');
  for (const version of ['1.0.0-beta.998', ...rehearsalVersions]) {
    const result = spawnSync(process.execPath, [...feedFixture(version, 'win32-x64', hash),
      tool, 'check', 'win32-x64', version, file, '--run', '42'], { encoding: 'utf8' });
    assert.equal(result.status, version === '1.0.0-beta.998' ? 0 : 1, result.stderr);
  }
});

test('the Windows probe requires an isolated machine, exact digest and a lower baseline', () => {
  assert.equal(rehearsalVersion, expectedTarget);
  const args = ['--isolated-vm', 'stage', '1.0.0-beta.10', 'Setup.exe', 'a'.repeat(64)];
  const local = { loopback: [{ internal: true }] };
  assert.equal(checkInputs(args, local).current, args[2]);
  assert.equal(checkInputs(args.with(1, 'verify'), local).action, 'verify');
  for (const [i, value] of [[0, ''], [1, 'publish'], [2, rehearsalVersion], [2, '1.0.0-beta.00'],
    [2, '1.0.0-beta.1000'], [3, 'Setup.zip'], [4, 'wrong']]) {
    assert.throws(() => checkInputs(args.with(i, value), local));
  }
  assert.throws(() => checkInputs(args, { ...local, ethernet: [{ internal: false }] }), /Disconnect/);
});
