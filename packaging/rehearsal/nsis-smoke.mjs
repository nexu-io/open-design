// Real Windows runner only. Do not install over an existing user profile.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
function runFixture(file, args, options = {}) {
  try { execFileSync(file, args, { ...options, timeout: 60000 }); }
  catch (error) {
    const log = join(tmpdir(), 'od-nsis-fixture.log');
    if (existsSync(log)) console.error(readFileSync(log, 'utf16le'));
    throw error;
  }
}
runFixture(join(stage, setup), ['/S']);
assert.deepEqual(inventory(root), JSON.parse(readFileSync(join(stage, 'files.json'))));
process.env.FIXTURE = stage;
process.env.INSTALLED = root;
function checkInstalled() {
  execFileSync('pwsh', ['-NoProfile', '-Command',
    `$ErrorActionPreference = 'Stop'; $stage = $env:FIXTURE
    . ./packaging/rehearsal/inventory.ps1
    Confirm-Inventory $stage $env:INSTALLED
    . ./packaging/rehearsal/registration.ps1
    Confirm-Registration`],
    { stdio: 'pipe', timeout: 30000 });
}
checkInstalled();
writeFileSync(join(root, 'empty'), 'changed');
assert.throws(checkInstalled);
writeFileSync(join(root, 'empty'), '');
checkInstalled();
const copy = join(stage, 'remove-test.exe');
copyFileSync(join(root, uninstall), copy);
runFixture(copy, ['/S', '_?=' + root], { windowsVerbatimArguments: true });
assert.ok(!existsSync(root));

// A locked payload must leave a retryable uninstall. Preserve unrelated files,
// a retargeted shortcut and an unrelated login command under our own value name.
runFixture(join(stage, setup), ['/S']);
execFileSync('pwsh', ['-NoProfile', '-Command', `
  $ErrorActionPreference = 'Stop'
  $stage = $env:FIXTURE
  . ./packaging/rehearsal/registration.ps1
  $copy = Join-Path $stage 'remove-test.exe'
  $handle = [IO.File]::Open($exe, 'Open', 'Read', 'None')
  try {
    if (!(Start-Process $copy -ArgumentList "/S _?=$root" -Wait -PassThru).ExitCode) { throw 'Ignored lock' }
    Confirm-Registration
  } finally { $handle.Dispose() }
  $foreign = Join-Path $root 'not-in-manifest.txt'
  [IO.File]::WriteAllText($foreign, 'keep')
  $shortcut = $shell.CreateShortcut($links[0])
  $shortcut.TargetPath = $copy
  $shortcut.Save()
  if (!(Test-Path $runKey)) { New-Item $runKey | Out-Null }
  New-ItemProperty -LiteralPath $runKey -Name $id -Value $copy | Out-Null
  if ((Start-Process $copy -ArgumentList "/S _?=$root" -Wait -PassThru).ExitCode) { throw 'Retry failed' }
  if ([IO.File]::ReadAllText($foreign) -ne 'keep' -or $shell.CreateShortcut($links[0]).TargetPath -ne $copy -or
      (Get-Item $runKey).GetValue($id) -ne $copy -or (Test-Path $links[1]) -or (Test-Path $key) -or
      (Test-Path $exe) -or (Test-Path $uninstall)) { throw 'Incorrect ownership cleanup' }
  (Get-Item $runKey).DeleteValue($id)
  [IO.File]::Delete($links[0])
  [IO.File]::Delete($foreign)
  [IO.Directory]::Delete($root)
`], { timeout: 120000 });
