import { installer as renderInstaller } from './installer.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { digest } from './output.mjs';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { stage } from './stage.mjs';
import { scanTree } from './public-scan.mjs';
import { checkAddition } from './check.mjs';

const source = file => readFileSync(join(import.meta.dirname, file), 'utf8');
const temp = () => mkdtempSync(join(tmpdir(), 'installer-review-'));

test('one checkout, current tree only', () => {
  const workflow = source('../../.github/workflows/next-internal.yml');
  assert.equal(workflow.match(/actions\/checkout@/g).length, 1);
  assert.doesNotMatch(workflow, /preview|ref:|pull_request\.number/);
  assert.doesNotMatch(source('build.mjs'), /argv\[3\]/);
});

test('Mac identity is updated before signing and the captured page has a label', () => {
  const build = source('build.mjs');
  assert.ok(build.includes('identity.py') && build.indexOf('identity.py') < build.indexOf('signBundle(join'));
  assert.match(source('internal.mjs'), /insertCSS/);
  assert.match(source('Install.command'), /测试版、未签名/);
});

test('Next identity covers taskbar, packaged profile, archive and installers', async () => {
  const { archivePath } = await import('./output.mjs');
  assert.match(archivePath('.'), /OpenDesign-.*测试版/);
  assert.match(source('../../apps/desktop/src/electron.ts'), /setAppUserModelId\(testBuild \? appId/);
  assert.match(source('internal.mjs'), /app.getPath\('appData'\), internalName/);
  for (const file of ['Install.command', 'Install.ps1']) {
    const script = renderInstaller(file);
    assert.match(script, /OpenDesign/);
    assert.doesNotMatch(script, /@[A-Z_]+@/);
    assert.match(script, /请先退出/);
    const completion = script.slice(script.indexOf('OpenDesign 已安装到'));
    assert.match(completion, /OpenDesign 和已安装的 Open Design 是两个应用，互不影响。/);
    assert.ok(completion.includes('OpenDesign and the installed Open Design are separate apps. Neither affects the other.'));
    assert.doesNotMatch(script, /mdfind|HKCU|HKLM|Stop-LegacyInstall/);
  }
});

test('Install.cmd clears the inherited module path locally before Windows PowerShell starts', () => {
  const lines = source('Install.cmd').split(/\r?\n/).map(line => line.trim().toLowerCase());
  const reset = lines.indexOf('set "psmodulepath="');
  const launch = lines.findIndex(line => line.startsWith('powershell.exe '));
  assert.ok(lines.indexOf('setlocal') >= 0 && lines.indexOf('setlocal') < reset && reset < launch);
});

test('Install.cmd scopes execution policy to the installer and reports policy refusal', () => {
  const launcher = source('Install.cmd');
  assert.match(launcher, /^powershell\.exe -NoProfile -ExecutionPolicy Bypass /im);
  assert.doesNotMatch(launcher + source('Install.ps1'), /Set-ExecutionPolicy|Unblock-File|Set-ItemProperty/i);
  assert.match(launcher, /MachinePolicy.*UserPolicy/);
  assert.match(launcher, /联系.*管理员/);
  assert.match(launcher, /contact.*administrator/i);
  assert.match(launcher, /if not defined CI pause/i);
});

test('damaged payloads cannot be promoted by either installer', () => {
  assert.match(source('Install.command'), /codesign --verify --deep --strict/);
  assert.match(source('Install.ps1'), /Get-FileHash/);
  assert.doesNotMatch(source('Install.ps1'), /payload\\\*/);
});

test('nested archives and encoded identities are rejected before execution', () => {
  const dir = temp(), marker = 'test.runner@example.invalid';
  const member = Buffer.from('MZ');
  const header = JSON.stringify({ files: { 'data.js': { size: 2, offset: '0' } } });
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(4); prefix.writeUInt32LE(8 + header.length, 4);
  prefix.writeUInt32LE(4 + header.length, 8); prefix.writeUInt32LE(header.length, 12);
  const asar = Buffer.concat([prefix, Buffer.from(header), member]);
  for (const data of [gzipSync(marker), Buffer.from('504b0304', 'hex'), asar, gzipSync(asar),
    Buffer.from(marker).toString('base64'), encodeURIComponent(marker), Buffer.from(marker).toString('hex')]) {
    const file = join(dir, 'disguised.js');
    writeFileSync(file, data);
    assert.throws(() => scanTree(file));
    assert.throws(() => checkAddition(file));
  }
});

test('production graph includes new transitive dependencies, fails closed on missing packages and omits demo', () => {
  const root = temp(), app = join(root, 'output');
  function put(file, data) {
    const path = join(root, 'apps/desktop', file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data));
  }
  put('package.json', { main: 'dist/electron.js', devDependencies: { electron: 'test' }, dependencies: { foo: '1' } });
  put('dist/electron.js', 'export {}');
  put('dist/demo.js', 'export {}');
  put('distributions/opendesign.json', {});
  put('../../contracts/legacy-handoff-v1.json', {});
  put('node_modules/foo/package.json', { name: 'foo', main: 'index.js', dependencies: { bar: '1' } });
  put('node_modules/foo/index.js', 'export {}');
  assert.throws(() => stage(root, join(root, 'incomplete'), 'test'), /bar/);
  put('node_modules/bar/package.json', { name: 'bar', main: 'index.js' });
  put('node_modules/bar/index.js', 'export {}');
  stage(root, app, 'test');
  assert.ok(existsSync(join(app, 'node_modules/bar/index.js')));
  assert.ok(!existsSync(join(app, 'dist/demo.js')));
});

test('the workflow gates the actual installed main and packaging scripts', async () => {
  assert.match(source('verify.sh'), /guard-packaging/);
  const { inspect } = await import('./guard-packaging.mjs');
  for (const probe of ['ipcMain', 'safeStorage.encryptString()', 'AUTHORIZED_BRAND',
    'require("node:vm")', 'import "node:wasi"', 'require("node:sqlite")',
    'protocol.handle("https")', 'const env = {...process.env}']) {
    assert.throws(() => inspect(probe), /F[23]/);
  }
});

test('unquoted assignments stay blocked outside the pinned runtime and on mutation', () => {
  const dir = temp(), file = join(dir, 'runtime');
  const baseline = { runtime: null };
  writeFileSync(file, 'password=placeholder');
  assert.throws(() => scanTree(dir), /blocked: unquoted/);
  scanTree(dir, baseline);
  scanTree(dir, baseline);
  writeFileSync(file, 'password=changedvalue');
  assert.throws(() => scanTree(dir, baseline), /Changed runtime/);
});

test('Electron helpers without an explicit executable inherit their bundle name', { skip: process.platform === 'win32' }, async () => {
  const contents = join(temp(), 'Contents');
  for (const suffix of ['', ' Helper (Renderer)']) {
    const base = suffix ? join(contents, 'Frameworks/Electron' + suffix + '.app/Contents') : contents;
    mkdirSync(join(base, 'MacOS'), { recursive: true });
    writeFileSync(join(base, 'MacOS/Electron' + suffix), 'fixture');
    writeFileSync(join(base, 'Info.plist'), `<?xml version="1.0"?>
      <plist version="1.0"><dict><key>CFBundleName</key><string>Electron${suffix}</string>
      <key>CFBundleIdentifier</key><string>com.github.Electron${suffix ? '.helper' : ''}</string>
      <key>CFBundleIconName</key><string>PreviousIcon</string>
      <key>ElectronAsarIntegrity</key><dict/></dict></plist>`);
  }
  mkdirSync(join(contents, 'Resources'));
  writeFileSync(join(contents, 'Resources/Assets.car'), 'stale');
  // Simulate actool succeeding with a catalog that names the wrong icon.
  writeFileSync(join(contents, 'xcrun'), `#!/bin/sh
echo catalog > "$4/Assets.car"
echo '<plist version="1.0"><dict><key>CFBundleIconName</key><string>Other</string></dict></plist>' > "$4/Info.plist"
`, { mode: 0o755 });
  const log = execFileSync('python3', [join(import.meta.dirname, 'identity.py'), contents,
    '1.0.0-alpha.0', 'OpenDesign', 'io.open-design.desktop.next.test'],
    { env: { ...process.env, PATH: contents + ':' + process.env.PATH }, encoding: 'utf8' });
  assert.match(log, /Layered AppIcon unavailable, using ICNS only: actool did not declare AppIcon/);
  const info = readFileSync(join(contents, 'Info.plist'), 'utf8');
  assert.match(info, /<key>CFBundleIconFile<\/key>\s*<string>OpenDesign\.icns<\/string>/);
  assert.equal(digest(join(contents, 'Resources/OpenDesign.icns')), digest(join(import.meta.dirname, 'icons/icon.icns')));
  assert.doesNotMatch(info, /CFBundleIconName/);
  assert.equal(existsSync(join(contents, 'Resources/Assets.car')), false);
  assert.match(info, /io\.open-design\.desktop\.next\.test/);
  assert.doesNotMatch(info, /Electron|CFBundleURLTypes/);
  const helper = 'OpenDesign Helper (Renderer)';
  assert.ok(existsSync(join(contents, 'Frameworks', helper + '.app/Contents/MacOS', helper)));
});

test('Windows icon resources round-trip all six frames and reject a changed frame', () => {
  const result = execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-B', '-c', `
from windows_icons import GROUP, resources, verify
group, images = resources()
def read(kind, number):
    return group if kind == GROUP else images[number]
verify(read, 1)
images[1] = bytes([images[1][0] ^ 1]) + images[1][1:]
try:
    verify(read, 1)
except ValueError as error:
    print(error)
else:
    raise AssertionError("Accepted modified icon")
`], { cwd: import.meta.dirname, encoding: 'utf8' });
  assert.match(result, /matches all 6 ICO frames/);
  assert.match(result, /differs from the source ICO/);
});
