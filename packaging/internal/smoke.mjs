import { archivePath, digest, verifiedArchive } from './output.mjs';
import { scanTree } from './public-scan.mjs';
import { inventory } from './inventory.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const mac = process.platform === 'darwin';
const target = process.platform + '-' + process.arch;
const out = resolve(process.env.OD_INTERNAL_OUT);
const archive = archivePath(out);
const expected = digest(archive);
const cwd = mkdtempSync(join(tmpdir(), 'install [1] '));
const home = join(cwd, 'test user');
const base = join(home, mac ? 'Applications' : 'Programs');
const legacy = join(base, mac ? 'Open Design.app' : 'Open Design');
const dest = join(base, mac ? 'Open Design Beta.app' : 'Open Design Beta');
const executable = mac ? 'Contents/MacOS/Open Design Beta' : 'Open Design Beta.exe';
const exe = join(dest, executable);
const env = mac ? { HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: cwd } : {
  CI: 'true', LOCALAPPDATA: home, APPDATA: home, SystemRoot: process.env.SystemRoot,
  PATH: process.env.PATH, TEMP: cwd, TMP: cwd, USERPROFILE: home,
  PSModulePath: process.env.PSModulePath, PATHEXT: process.env.PATHEXT,
};
if (mac) execFileSync('ditto', ['-x', '-k', archive, cwd]);
else execFileSync('7z', ['x', archive, '-o' + cwd]);

scanTree(cwd, JSON.parse(readFileSync(join(out, 'addresses.json'))));
assert.deepEqual(inventory(cwd), JSON.parse(readFileSync(join(out, 'inventory.json'))));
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
const oldData = join(home, mac ? 'Library/Application Support/Open Design' : 'Open Design');
mkdirSync(oldData, { recursive: true });
writeFileSync(join(oldData, 'preferences'), 'legacy data');
if (mac) {
  mkdirSync(join(legacy, 'Contents'));
  writeFileSync(join(legacy, 'Contents/Info.plist'), `<?xml version="1.0"?>
    <plist version="1.0"><dict><key>CFBundleIdentifier</key><string>io.open-design.desktop</string>
    <key>CFBundleShortVersionString</key><string>0.27.4</string></dict></plist>`);
} else writeFileSync(join(legacy, 'Open Design.exe'), 'legacy fixture');
const legacyState = () => [inventory(legacy), inventory(oldData)];
const before = legacyState();
renameSync(legacy, dest);
assert.notEqual(install(), 0);
renameSync(dest, legacy);
assert.deepEqual(legacyState(), before);
assert.equal(install('STOP\n'), 27);
absent();
const payload = mac ? join(cwd, 'payload/Open Design Beta.app') : join(cwd, 'payload');
const binary = join(payload, executable);
renameSync(binary, join(cwd, 'held'));
assert.notEqual(install(), 0);
absent();
renameSync(join(cwd, 'held'), binary);
if (mac) {
  const mode = statSync(binary).mode & 0o777;
  chmodSync(binary, mode & ~0o111);
  try {
    assert.notEqual(install(), 0);
    absent();
  } finally {
    chmodSync(binary, mode);
  }
  console.log('Rejected non-executable app without reserving the destination');
  const helper = 'Open Design Beta Helper (Renderer)';
  const relative = join('Contents/Frameworks', helper + '.app', 'Contents/MacOS', helper);
  const renderer = join(payload, relative);
  const originalMode = statSync(renderer).mode & 0o777;
  chmodSync(renderer, 0o644);
  try {
    assert.equal(install(), 1);
    absent();
  } finally {
    chmodSync(renderer, originalMode);
  }
  // Inject the same fault only after the system copy has succeeded.
  const staged = spawnSync('/bin/bash', ['-c', `
    ditto() {
      /usr/bin/ditto "$@" && chmod 0644 "$2/$helper" && touch "$HOME/injected" || exit 90
    }
    source ./Install.command
  `, './Install.command'], {
    cwd, env: { ...env, helper: relative }, input: 'INSTALL\n', timeout: 120000,
  });
  assert.equal(staged.status, 1);
  assert.ok(statSync(join(home, 'injected')).isFile());
  absent();
  console.log('Rejected non-executable source and staged Renderer without reserving the destination');
}
const entry = join(payload, mac ? 'Contents/Resources/app/internal.mjs' : 'resources/app/internal.mjs');
const original = readFileSync(entry);
writeFileSync(entry, '\n', { flag: 'a' });
assert.notEqual(install(), 0);
absent();
writeFileSync(entry, original);
assert.equal(install(), 0);
assert.deepEqual(legacyState(), before);
const betaData = join(home, mac ? 'Library/Application Support/Open Design Beta' : 'Open Design Beta');
mkdirSync(betaData, { recursive: true });
writeFileSync(join(betaData, 'preferences'), 'beta data');
{
  const installer = join(cwd, mac ? 'Install.command' : 'Install.ps1');
  const script = readFileSync(installer, 'utf8');
  const promote = mac ? 'move_exclusive "$copy" "$destination"' : '[IO.Directory]::Move($stage, $destination)';
  const fault = mac ? 'touch "$HOME/rollback-test" && exit 1'
    : "[IO.File]::WriteAllText((Join-Path $env:LOCALAPPDATA 'rollback-test'), 'test'); throw 'Injected promotion failure'";
  assert.ok(script.includes(promote));
  const installed = inventory(dest);
  try {
    writeFileSync(installer, script.replace(promote, fault));
    assert.notEqual(install(), 0);
    assert.ok(statSync(join(home, 'rollback-test')).isFile());
    assert.deepEqual(inventory(dest), installed);
  } finally { writeFileSync(installer, script); }
}
assert.equal(install(), 0);
assert.deepEqual(legacyState(), before);
if (mac) {
  const plist = join(dest, 'Contents/Info.plist');
  const field = name => execFileSync('plutil', ['-extract', name, 'raw', '-o', '-', plist], { encoding: 'utf8' }).trim();
  assert.equal(field('CFBundleIdentifier'), 'io.open-design.desktop.beta');
  assert.equal(field('CFBundleName'), 'Open Design Beta');
  assert.throws(() => field('ElectronAsarIntegrity'));
  assert.throws(() => field('CFBundleURLTypes'));
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', dest], { stdio: 'inherit' });
  console.log('Installed codesign --verify --deep --strict passed:', target);
}
execFileSync(exe, ['--internal-install-smoke'], { cwd: out, env, timeout: 60000, stdio: 'inherit' });
execFileSync(exe, ['--internal-install-smoke', '--smoke-restart'], { cwd: out, env, timeout: 60000, stdio: 'inherit' });
assert.ok(statSync(join(out, 'restart.png')).size > 1024);
const screenshot = join(out, 'installed.png');
assert.ok(statSync(screenshot).size > 1024);
assert.ok(statSync(join(out, 'smoke-profile/unified-v1/profile')).isDirectory());
console.log('Verified side-by-side install, upgrade and restart:', target);
rmSync(dest, { recursive: true, maxRetries: 5, retryDelay: 500 });
absent();
assert.deepEqual(legacyState(), before);
assert.equal(readFileSync(join(betaData, 'preferences'), 'utf8'), 'beta data');
assert.equal(install(), 0);
const betaState = inventory(dest);
rmSync(legacy, { recursive: true });
assert.deepEqual(inventory(dest), betaState);
assert.deepEqual(inventory(oldData), before[1]);
rmSync(dest, { recursive: true });
absent();

scanTree(screenshot);
const verified = verifiedArchive(out, expected);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `archive=${verified}\nscreenshot=${screenshot}\n`);
}
console.log('Verified single installer ZIP, SHA-256', expected);
