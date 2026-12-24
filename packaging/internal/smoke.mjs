import { scanTree } from './public-scan.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const mac = process.platform === 'darwin';
const target = process.platform + '-' + process.arch;
const archive = resolve('out/internal/Open-Design-internal-test-unsigned-内部测试、未签名-' + target + '.zip');
const cwd = mkdtempSync(join(tmpdir(), 'internal install '));
const home = join(cwd, 'test user');
const base = join(home, mac ? 'Applications' : 'Programs');
const legacy = join(base, mac ? 'Open Design.app' : 'Open Design');
const dest = join(base, mac ? 'Open Design Internal.app' : 'Open Design Internal');
const exe = join(dest, mac ? 'Contents/MacOS/Electron' : 'Open Design Internal.exe');
const env = mac ? { HOME: home, PATH: '/usr/bin:/bin' } : {
  CI: 'true', LOCALAPPDATA: home, SystemRoot: process.env.SystemRoot,
  PATH: process.env.PATH, TEMP: cwd, TMP: cwd, USERPROFILE: process.env.USERPROFILE,
  PSModulePath: process.env.PSModulePath, PATHEXT: process.env.PATHEXT,
};
if (mac) execFileSync('ditto', ['-x', '-k', archive, cwd]);
else execFileSync('7z', ['x', archive, '-o' + cwd]);

scanTree(cwd);
console.log('Extracted installer passed public output scan');

function install() {
  const result = mac
    ? spawnSync('./Install.command', [], { cwd, env, stdio: 'inherit' })
    : spawnSync('cmd.exe', ['/d', '/c', 'Install.cmd'], { cwd, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  assert.equal(result.signal, null);
  return result.status;
}
mkdirSync(legacy, { recursive: true });
writeFileSync(join(legacy, 'version'), '0.27.4');
assert.equal(install(), 27);
assert.equal(readFileSync(join(legacy, 'version'), 'utf8'), '0.27.4');
assert.equal(statSync(dest, { throwIfNoEntry: false }), undefined);
renameSync(legacy, legacy + '.preserved');
assert.equal(install(), 0);
const before = statSync(exe);
assert.notEqual(install(), 0);
assert.equal(statSync(exe).mtimeMs, before.mtimeMs);
execFileSync(exe, ['--internal-install-smoke'], { timeout: 60000, stdio: 'inherit' });
assert.ok(statSync('installed.png').size > 1024);
console.log('Blocked legacy and duplicate installs, launched installed app:', target);
