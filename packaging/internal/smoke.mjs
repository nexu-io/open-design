import { displayName, internalName, appId } from '../../apps/desktop/src/next-identity.ts';
import { legacyChannels } from './legacy-channels.mjs';
import { archivePath, digest, verifiedArchive } from './output.mjs';
import { scanTree } from './public-scan.mjs';
import { inventory } from './inventory.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
const dest = join(base, mac ? displayName + '.app' : internalName);
const executable = mac ? 'Contents/MacOS/' + displayName : internalName + '.exe';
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

function install(input = 'INSTALL\n', environment = env) {
  const options = { cwd, env: environment, input, timeout: 120000, stdio: ['pipe', 'inherit', 'inherit'] };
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
// Include both products that can be mistaken for the display name and
// every legacy channel family. The installer may never move a foreign tree.
const neighbors = [legacy, oldData];
for (const old of [...legacyChannels, { product: 'OpenDesign', id: 'io.nexu.openmotion.desktop', data: 'OpenMotion' }]) {
  const data = join(home, mac ? 'Library/Application Support' : '', old.data ?? old.product);
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'marker'), old.id);
  neighbors.push(data);
  mkdirSync(dest);
  if (mac) {
    mkdirSync(join(dest, 'Contents'));
    writeFileSync(join(dest, 'Contents/Info.plist'), `<?xml version="1.0"?>
      <plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${old.id}</string></dict></plist>`);
  } else {
    mkdirSync(join(dest, 'resources/app'), { recursive: true });
    writeFileSync(join(dest, 'resources/app/package.json'), JSON.stringify({ productName: old.product, name: old.id }));
    writeFileSync(join(dest, old.product + '.exe'), old.id);
  }
  const contents = inventory(dest);
  const inode = statSync(dest, { bigint: true }).ino;
  assert.notEqual(install(), 0, old.id);
  assert.deepEqual(inventory(dest), contents);
  assert.equal(statSync(dest, { bigint: true }).ino, inode);
  if (old.channel === 'stable' || (mac && old.data)) rmSync(dest, { recursive: true });
  else {
    const neighbor = join(base, old.product + (mac ? '.app' : ''));
    renameSync(dest, neighbor);
    neighbors.push(neighbor);
  }
}
const legacyState = () => neighbors.map(path => inventory(path));
const before = legacyState();
assert.equal(install('STOP\n'), 27);
absent();
const payload = mac ? join(cwd, 'payload/' + displayName + '.app') : join(cwd, 'payload');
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
  const helper = displayName + ' Helper (Renderer)';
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
if (mac) {
  assert.equal(install(), 0);
} else {
  // Reproduce cmd.exe launched from PowerShell 7, even when CI starts in bash.
  const modulePath = execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    if ($PSVersionTable.PSVersion.Major -ne 7 -or
        ($env:PSModulePath -split ';') -notcontains (Join-Path $PSHOME 'Modules')) { exit 1 }
    [Console]::Write($env:PSModulePath)
  `], { encoding: 'utf8' });
  const restricted = { ...env, PSModulePath: modulePath, PSExecutionPolicyPreference: 'Restricted' };
  const zone = '[ZoneTransfer]\r\nZoneId=3\r\n';
  for (const file of ['Install.cmd', 'Install.ps1', 'files.json', 'payload/' + executable, 'payload/resources/app/internal.mjs']) {
    writeFileSync(join(cwd, file) + ':Zone.Identifier', zone);
  }
  // Control: exercise a real Windows PowerShell refusal without changing Group Policy.
  const launcher = readFileSync(join(cwd, 'Install.cmd'), 'utf8');
  assert.match(launcher, /^(?:[ -~]+\r\n)+$/, 'Expected printable ASCII and CRLF in the extracted launcher');
  writeFileSync(join(cwd, 'Restricted.cmd'), launcher.replace(' -ExecutionPolicy Bypass', ''));
  const refused = spawnSync('cmd.exe', ['/d', '/c', 'Restricted.cmd'], {
    cwd, env: restricted, input: 'INSTALL\r\n', encoding: 'utf8', timeout: 30000,
  });
  if (refused.error) throw refused.error;
  assert.notEqual(refused.status, 0, refused.stdout + refused.stderr);
  absent();
  assert.equal(install('INSTALL\r\n', restricted), 0);
  assert.equal(readFileSync(join(cwd, 'Install.ps1:Zone.Identifier'), 'utf8'), zone);
  console.log('Installed with Restricted, a PowerShell 7 module path and Internet zone markers');
}
assert.deepEqual(legacyState(), before);
const testData = join(home, mac ? 'Library/Application Support/' + internalName : internalName);
mkdirSync(testData, { recursive: true });
writeFileSync(join(testData, 'preferences'), 'test profile data');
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
  assert.equal(field('CFBundleIdentifier'), appId);
  assert.equal(field('CFBundleName'), displayName);
  assert.equal(field('CFBundleIconFile'), 'OpenDesign.icns');
  const icns = digest(join(dest, 'Contents/Resources/OpenDesign.icns'));
  assert.equal(icns, digest(join(import.meta.dirname, 'icons/icon.icns')));
  console.log('Installed ICNS matches source SHA256', icns);
  if (readFileSync(plist, 'utf8').includes('<key>CFBundleIconName</key>')) {
    assert.equal(field('CFBundleIconName'), 'AppIcon');
    assert.ok(statSync(join(dest, 'Contents/Resources/Assets.car')).size > 0);
  }
  assert.throws(() => field('ElectronAsarIntegrity'));
  assert.throws(() => field('CFBundleURLTypes'));
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', dest], { stdio: 'inherit' });
  console.log('Installed codesign --verify --deep --strict passed:', target);
} else {
  execFileSync('python', [join(import.meta.dirname, 'version-info.py'), exe, '--verify-icons'], { stdio: 'inherit' });
  const png = digest(join(dest, 'resources/icon.png'));
  assert.equal(png, digest(join(import.meta.dirname, 'icons/icon.png')));
  console.log('Installed window PNG matches source SHA256', png);
  // Shortcuts without a custom icon inherit the target EXE's first icon group.
  const shortcut = join(cwd, 'OpenDesign.lnk');
  const saved = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', `
    $ErrorActionPreference = 'Stop'
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut($env:CHECK_LINK)
    $link.TargetPath = $env:CHECK_EXE
    $link.Save()
    $saved = $shell.CreateShortcut($env:CHECK_LINK)
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    [Console]::WriteLine((@{
      target = [Environment]::ExpandEnvironmentVariables($saved.TargetPath)
      icon = [string]$saved.IconLocation
    } | ConvertTo-Json -Compress))
  `], { env: { ...env, CHECK_EXE: exe, CHECK_LINK: shortcut }, encoding: 'utf8' }).trim());
  // WScript can expand a short TEMP path. Compare the actual files, then check
  // MS-SHLLINK LinkFlags directly for an icon override, independent of COM formatting.
  const link = readFileSync(shortcut);
  assert.equal(link.readUInt32LE(0), 0x4c, 'Invalid Shell Link header');
  const flags = link.readUInt32LE(0x14);
  const targetMatches = realpathSync.native(saved.target) === realpathSync.native(exe);
  console.log('Shortcut target matches:', targetMatches, 'literal path matches:', saved.target === exe,
    'IconLocation:', JSON.stringify(saved.icon), 'LinkFlags:', flags.toString(16));
  assert.ok(targetMatches, 'Shortcut must target the verified installed EXE');
  // HasIconLocation and HasExpIcon select a separate icon path or environment block.
  assert.equal(flags & (0x40 | 0x4000), 0, 'Shortcut overrides the installed executable icon');
  assert.equal(link.readInt32LE(0x38), 0, 'Shortcut must use the first icon group');
  const metadata = execFileSync('powershell.exe', ['-NoProfile', '-Command',
    '$v = [Diagnostics.FileVersionInfo]::GetVersionInfo($env:CHECK_EXE); $v.FileDescription; $v.ProductName; $v.LegalCopyright'],
    { env: { ...env, CHECK_EXE: exe }, encoding: 'utf8' });
  assert.deepEqual(metadata.trim().split(/\r?\n/), [
    displayName, displayName, 'Copyright (C) 2015 GitHub, Inc. All rights reserved.',
  ]);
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
assert.equal(readFileSync(join(testData, 'preferences'), 'utf8'), 'test profile data');
assert.equal(install(), 0);
const testState = inventory(dest);
rmSync(legacy, { recursive: true });
assert.deepEqual(inventory(dest), testState);
assert.deepEqual(inventory(oldData), before[1]);
rmSync(dest, { recursive: true });
absent();

// Use the same pinned Electron archive as the installer build. The account
// fixtures must run outside the installed application and its user profile.
const testRuntime = mkdtempSync(join(tmpdir(), 'account-electron-'));
try {
  const zip = join(out, 'runtime', 'electron.zip');
  if (mac) execFileSync('ditto', ['-x', '-k', zip, testRuntime]);
  else execFileSync('7z', ['x', zip, '-o' + testRuntime]);
  const electron = join(testRuntime, mac ? 'Electron.app/Contents/MacOS/Electron' : 'electron.exe');
  execFileSync(process.execPath, ['apps/desktop/tests/account-restart.mjs', electron], { timeout: 110000, stdio: 'inherit' });
} finally {
  rmSync(testRuntime, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}

scanTree(screenshot);
const verified = verifiedArchive(out, expected);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `archive=${verified}\nscreenshot=${screenshot}\n`);
}
console.log('Verified single installer ZIP, SHA-256', expected);
