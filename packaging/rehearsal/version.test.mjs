import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkInputs, rehearsalVersion as expectedTarget } from '../../apps/desktop/tests/update-windows.mjs';
import { rehearsalVersion } from './version.mjs';

test('only the Windows signing rehearsal stages the reserved version before packaging', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/next-signing.yml', import.meta.url), 'utf8');
  assert.equal(workflow.split('node packaging/rehearsal/version.mjs').length, 2);
  assert.match(workflow.split('\n  windows:')[1], /node packaging\/rehearsal\/version.mjs\s+node packaging\/internal\/build.mjs win32-x64/);
  assert.equal(rehearsalVersion, '1.0.0-beta.999');
  assert.equal(rehearsalVersion, expectedTarget);
  const cwd = mkdtempSync(join(tmpdir(), 'od-version-'));
  mkdirSync(join(cwd, 'apps/desktop'), { recursive: true });
  const path = join(cwd, 'apps/desktop/package.json');
  const original = { name: '@open-design/desktop-shell', version: '1.0.0-alpha.0', main: 'dist/electron.js' };
  writeFileSync(path, JSON.stringify(original));
  const invoke = patch => spawnSync(process.execPath, [fileURLToPath(new URL('./version.mjs', import.meta.url))], {
    cwd, env: { GITHUB_REF: 'refs/heads/next-beta-rehearsal', RUNNER_OS: 'Windows', OD_INTERNAL_OUT: 'out/rehearsal', ...patch },
  }).status;
  for (const patch of [{ GITHUB_REF: 'refs/heads/next-beta-publish' }, { RUNNER_OS: 'macOS' }, { OD_INTERNAL_OUT: '' }]) {
    assert.notEqual(invoke(patch), 0);
    assert.deepEqual(JSON.parse(readFileSync(path)), original);
  }
  assert.equal(invoke({}), 0);
  assert.deepEqual(JSON.parse(readFileSync(path)), { ...original, version: rehearsalVersion });
});

test('the Windows probe requires an isolated machine, exact digest and a lower baseline', () => {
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
