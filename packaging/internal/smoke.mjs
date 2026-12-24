import { scanTree } from './public-scan.mjs';
import { inventory } from './inventory.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const mac = process.platform === 'darwin';
const target = process.platform + '-' + process.arch;
const label = mac ? 'adhoc-内部测试、临时签名' : 'unsigned-内部测试、未签名';
const archive = resolve('out/internal/Open-Design-internal-test-' + label + '-' + target + '.zip');
const cwd = mkdtempSync(join(tmpdir(), 'install [1] '));
const home = join(cwd, 'test user');
const base = join(home, mac ? 'Applications' : 'Programs');
const legacy = join(base, mac ? 'Open Design.app' : 'Open Design');
const dest = join(base, mac ? 'Open Design Internal.app' : 'Open Design Internal');
const executable = mac ? 'Contents/MacOS/Open Design Internal' : 'Open Design Internal.exe';
const exe = join(dest, executable);
const env = mac ? { HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: cwd } : {
  CI: 'true', LOCALAPPDATA: home, APPDATA: home, SystemRoot: process.env.SystemRoot,
  PATH: process.env.PATH, TEMP: cwd, TMP: cwd, USERPROFILE: home,
  PSModulePath: process.env.PSModulePath, PATHEXT: process.env.PATHEXT,
};
if (mac) execFileSync('ditto', ['-x', '-k', archive, cwd]);
else execFileSync('7z', ['x', archive, '-o' + cwd]);

scanTree(cwd, JSON.parse(readFileSync('out/internal/addresses.json')));
assert.deepEqual(inventory(cwd), JSON.parse(readFileSync('out/internal/inventory.json')));
console.log('Extracted installer passed public output scan and inventory check');

function install(input = 'INSTALL\n') {
  const options = { cwd, env, input, timeout: 120000, stdio: ['pipe', 'inherit', 'inherit'] };
  const result = mac
    ? spawnSync('./Install.command', [], options)
    : spawnSync('cmd.exe', ['/d', '/c', 'Install.cmd'], options);
  if (result.error) throw result.error;
  assert.equal(result.signal, null);
  return result.status;
}
function absent() {
  assert.equal(statSync(dest, { throwIfNoEntry: false }), undefined);
}
mkdirSync(legacy, { recursive: true });
writeFileSync(join(legacy, 'version'), '0.27.4');
assert.equal(install(), 27);
absent();
const moved = join(base, mac ? 'Moved legacy.app' : 'Moved legacy');
renameSync(legacy, moved);
if (mac) {
  mkdirSync(join(moved, 'Contents'));
  writeFileSync(join(moved, 'Contents/Info.plist'), `<?xml version="1.0"?>
    <plist version="1.0"><dict><key>CFBundleIdentifier</key><string>io.open-design.desktop</string>
    <key>CFBundleShortVersionString</key><string>0.27.4</string></dict></plist>`);
} else writeFileSync(join(moved, 'Open Design.exe'), 'legacy fixture');
assert.equal(install(), 27);
absent();
renameSync(moved, join(cwd, 'preserved'));
assert.equal(install('STOP\n'), 27);
absent();
const payload = mac ? join(cwd, 'payload/Open Design Internal.app') : join(cwd, 'payload');
const binary = join(payload, executable);
renameSync(binary, join(cwd, 'held'));
assert.notEqual(install(), 0);
absent();
renameSync(join(cwd, 'held'), binary);
const entry = join(payload, mac ? 'Contents/Resources/app/internal.cjs' : 'resources/app/internal.cjs');
const original = readFileSync(entry);
writeFileSync(entry, '\n', { flag: 'a' });
assert.notEqual(install(), 0);
absent();
writeFileSync(entry, original);
assert.equal(install(), 0);
const before = statSync(exe);
assert.notEqual(install(), 0);
assert.equal(statSync(exe).mtimeMs, before.mtimeMs);
if (mac) {
  const plist = join(dest, 'Contents/Info.plist');
  const field = name => execFileSync('plutil', ['-extract', name, 'raw', '-o', '-', plist], { encoding: 'utf8' }).trim();
  assert.equal(field('CFBundleIdentifier'), 'io.open-design.desktop.internal');
  assert.equal(field('CFBundleName'), 'Open Design Internal');
  assert.throws(() => field('ElectronAsarIntegrity'));
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', dest], { stdio: 'inherit' });
  console.log('Installed codesign --verify --deep --strict passed:', target);
}
execFileSync(exe, ['--internal-install-smoke'], { env, timeout: 60000, stdio: 'inherit' });
assert.ok(statSync('installed.png').size > 1024);
assert.ok(statSync('smoke-profile/unified-v1/profile').isDirectory());
console.log('Blocked moved legacy, missing binary, damaged entry and repeat install. Launched:', target);

if (!mac) {
  // This directory-only installer creates no registry entries or shortcuts.
  rmSync(dest, { recursive: true, maxRetries: 5, retryDelay: 500 });
  absent();
  console.log('Uninstalled CI copy:', target);
}
assert.equal(readFileSync(join(cwd, 'preserved/version'), 'utf8'), '0.27.4');
