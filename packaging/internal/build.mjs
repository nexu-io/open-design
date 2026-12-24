import assert from 'node:assert/strict';
import { inventory } from './inventory.mjs';
import { scanTree } from './public-scan.mjs';
import { signBundle } from './adhoc.mjs';
import { checkAddition } from './check.mjs';
import { stage as stageShell } from './stage.mjs';
import { execFileSync as run } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const platform = process.platform;
const mac = platform === 'darwin';
const target = platform + '-' + process.arch;
const version = '46.0.0-beta.7';
const hashes = {
  'darwin-arm64': '1d5387fb3c44ebaaffce0093de20c58e68265898adaf80ea3f430bfca32f7f90',
  'darwin-x64': '8512dde2f9325be40c5a73de25cdf6294b54f2a4b76f4d46f99665a66764c196',
  'win32-x64': 'e677d1fa5545792c55f8c9a2afddcdf185e53391f8756df00caa6541315f5649',
};
if (target !== process.argv[2] || !hashes[target]) throw Error('Unexpected runner architecture');
const src = import.meta.dirname;
const out = resolve('out/internal');
const stage = join(out, 'installer');
const zip = join(out, 'electron.zip');
const base = 'https://github.com/electron/electron/releases/download/v' + version;
mkdirSync(stage, { recursive: true });
run('curl', ['-fLsS', '--retry', '3', '-o', zip, base + '/electron-v' + version + '-' + target + '.zip']);
if (createHash('sha256').update(readFileSync(zip)).digest('hex') !== hashes[target]) {
  throw Error('Electron checksum mismatch');
}
const payload = join(stage, 'payload');
mkdirSync(payload);
if (mac) run('ditto', ['-x', '-k', zip, payload]);
else run('7z', ['x', zip, '-o' + payload]);
const root = mac ? join(payload, 'Open Design Internal.app', 'Contents') : payload;
if (mac) renameSync(join(payload, 'Electron.app'), join(root, '..'));
else renameSync(join(root, 'electron.exe'), join(root, 'Open Design Internal.exe'));
const resources = join(root, mac ? 'Resources' : 'resources');
rmSync(join(resources, 'default_app.asar'));
if (mac) run('python3', [join(src, 'identity.py'), root, JSON.parse(readFileSync('apps/desktop/package.json')).version]);
const allowedNative = inventory(payload, true);
const runtime = mac
  ? join(root, 'Frameworks/Electron Framework.framework/Versions/A/Electron Framework')
  : join(root, 'Open Design Internal.exe');
const baseline = { [relative(stage, runtime)]: null };
scanTree(stage, baseline, runtime);
writeFileSync(join(out, 'addresses.json'), JSON.stringify(baseline));
const app = join(resources, 'app');
mkdirSync(app);
stageShell(resolve('.'), app, version);
copyFileSync(join(src, 'internal.cjs'), join(app, 'internal.cjs'));
copyFileSync(join(src, mac ? 'Install.command' : 'Install.ps1'), join(stage, mac ? 'Install.command' : 'Install.ps1'));
if (!mac) copyFileSync(join(src, 'Install.cmd'), join(stage, 'Install.cmd'));
checkAddition(app);
for (const file of mac ? ['Install.command'] : ['Install.cmd', 'Install.ps1']) checkAddition(join(stage, file));
if (mac) signBundle(join(root, '..'));
assert.deepEqual(inventory(payload, true), allowedNative);
if (!mac) writeFileSync(join(stage, 'files.json'), JSON.stringify(inventory(payload)));
writeFileSync(join(out, 'inventory.json'), JSON.stringify(inventory(stage)));
const label = mac ? 'adhoc-内部测试、临时签名' : 'unsigned-内部测试、未签名';
const archive = join(out, 'Open-Design-internal-test-' + label + '-' + target + '.zip');
if (mac) run('ditto', ['-c', '-k', stage, archive]);
else run('7z', ['a', '-tzip', archive, 'Install.cmd', 'Install.ps1', 'files.json', 'payload'], { cwd: stage });
