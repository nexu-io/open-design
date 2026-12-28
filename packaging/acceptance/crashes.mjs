import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { stage } from '../internal/stage.mjs';
import { inventory } from '../internal/inventory.mjs';
import { indexScripts } from '../internal/symbols.mjs';

const repo = resolve(import.meta.dirname, '../..');
function prepare(app) {
  mkdirSync(app);
  const version = JSON.parse(readFileSync(join(repo, 'apps/desktop/package.json'))).devDependencies.electron;
  stage(repo, app, version);
  indexScripts(repo, app);
  copyFileSync(join(import.meta.dirname, 'stability-probe.mjs'), join(app, 'stability-probe.mjs'));
  const file = join(app, 'package.json');
  const pkg = JSON.parse(readFileSync(file));
  writeFileSync(file, JSON.stringify({ ...pkg, productName: 'Stability Probe', main: 'stability-probe.mjs' }));
}

function run(binary) {
  const mac = process.platform === 'darwin';
  assert.ok(mac || process.platform === 'win32');
  const contents = mac ? dirname(dirname(binary)) : dirname(binary);
  const app = join(contents, mac ? 'Resources' : 'resources', 'app');
  for (const archive of ['app.asar', 'default_app.asar']) {
    assert.ok(!existsSync(join(dirname(app), archive)), 'Unexpected runtime entry');
  }
  const verify = mac
    ? spawnSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', '-R=anchor apple generic', dirname(contents)])
    : spawnSync('signtool.exe', ['verify', '/pa', '/all', '/tw', binary]);
  assert.equal(verify.status, 0, 'A signed test runtime is required');
  using temp = mkdtempDisposableSync(join(realpathSync(tmpdir()), 'stability-'));
  const expected = join(temp.path, 'expected');
  prepare(expected);
  // Authenticode covers the executable. Check the JS separately on both hosts.
  assert.deepEqual(inventory(app), inventory(expected));
  for (const mode of ['controls', 'renderer', 'main']) {
    const cwd = join(temp.path, mode);
    mkdirSync(cwd);
    writeFileSync(join(cwd, 'stability-probe'), mode);
    const result = spawnSync(binary, ['--user-data-dir=' + join(cwd, 'chromium'), mode],
      { cwd, timeout: 30000, stdio: 'ignore' });
    assert.ifError(result.error);
    assert.equal(readFileSync(join(cwd, 'checked'), 'utf8'), mode);
    if (mode === 'main') assert.ok(mac ? ['SIGTRAP', 'SIGSEGV', 'SIGABRT', 'SIGILL'].includes(result.signal)
      : result.status !== null && result.status !== 0);
    else assert.equal(result.status, 0);
    console.log('PASS', mode);
  }
}

const [action, path] = process.argv.slice(2);
if (action === 'prepare') prepare(resolve(path));
else if (action === 'run') run(realpathSync(path));
else throw Error('Expected prepare <fresh-app-directory> or run <signed-executable>');
