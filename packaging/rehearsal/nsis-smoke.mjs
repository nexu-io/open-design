// Real Windows runner only. Do not install over an existing user profile.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { internalName } from '../../apps/desktop/src/next-identity.ts';
import { inventory } from '../internal/inventory.mjs';
import { build, main, prepare, setup, uninstall } from './windows.mjs';

assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.platform, 'win32');
const stage = mkdtempSync(join(process.env.RUNNER_TEMP, 'nsis-smoke-'));
const root = join(process.env.LOCALAPPDATA, 'Programs', internalName);
assert.ok(!existsSync(root));
const payload = join(stage, 'payload');
mkdirSync(join(payload, 'nested folder'), { recursive: true });
writeFileSync(join(payload, main), Buffer.alloc(131073, 7));
writeFileSync(join(payload, 'nested folder', '测试.txt'), 'OpenDesign');
writeFileSync(join(payload, 'empty'), '');
writeFileSync(join(stage, 'files.json'), JSON.stringify(inventory(payload)));
prepare(stage, process.env.COMPILER, undefined, { fixture: true });
build(stage, {}, () => {});
execFileSync(join(stage, setup), ['/S'], { timeout: 60000 });
assert.deepEqual(inventory(root), JSON.parse(readFileSync(join(stage, 'files.json'))));
process.env.FIXTURE = stage;
process.env.INSTALLED = root;
function checkInstalled() {
  execFileSync('pwsh', ['-NoProfile', '-Command',
    '. ./packaging/rehearsal/inventory.ps1; Confirm-Inventory $env:FIXTURE $env:INSTALLED'],
    { stdio: 'pipe', timeout: 30000 });
}
checkInstalled();
writeFileSync(join(root, 'empty'), 'changed');
assert.throws(checkInstalled);
writeFileSync(join(root, 'empty'), '');
checkInstalled();
const copy = join(stage, 'remove-test.exe');
copyFileSync(join(root, uninstall), copy);
execFileSync(copy, ['/S', '_?=' + root], { windowsVerbatimArguments: true, timeout: 60000 });
assert.ok(!existsSync(root));
