// Real Windows runner only. Do not install over an existing user profile.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { internalName, packageName } from '../../apps/desktop/src/next-identity.ts';
import { inventory } from '../internal/inventory.mjs';
import { build, main, prepare, setup, uninstall } from './windows.mjs';

assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.platform, 'win32');
const root = join(process.env.LOCALAPPDATA, 'Programs', internalName);
assert.ok(!existsSync(root));
function makeFixture(version) {
  const stage = mkdtempSync(join(process.env.RUNNER_TEMP, 'nsis-smoke-'));
  const payload = join(stage, 'payload');
  mkdirSync(join(payload, 'nested folder'), { recursive: true });
  writeFileSync(join(payload, main), Buffer.alloc(131073, 7));
  writeFileSync(join(payload, 'nested folder', '测试.txt'), 'OpenDesign');
  writeFileSync(join(payload, 'empty'), '');
  mkdirSync(join(payload, 'resources/app'), { recursive: true });
  writeFileSync(join(payload, 'resources/app/package.json'), JSON.stringify({
    name: packageName, productName: internalName, version,
  }));
  writeFileSync(join(stage, 'files.json'), JSON.stringify(inventory(payload)));
  prepare(stage, process.env.COMPILER, undefined, { fixture: true });
  build(stage, {}, () => {});
  return stage;
}
let stage = makeFixture('1.0.0-beta.17');
function runFixture(file, args, options = {}) {
  try { execFileSync(file, args, { ...options, timeout: 60000 }); }
  catch (error) {
    const log = join(tmpdir(), 'od-nsis-fixture.log');
    if (existsSync(log)) console.error(readFileSync(log, 'utf16le'));
    throw error;
  }
}
// Interrupt the same transaction at each durable boundary. Every retry must
// resume a verified tree, including partial links and a partially written key.
for (const phase of ['extracting', 'prepared', 'promoted', 'shortcut', 'registration', 'verified']) {
  process.env.OD_FIXTURE_STOP = phase;
  assert.throws(() => execFileSync(join(stage, setup), ['/S'], { timeout: 60000 }), { status: 23 });
}
delete process.env.OD_FIXTURE_STOP;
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
    Confirm-Registration
    if ([SetupDirectory]::Identity($root) -notmatch '^[0-9A-F]{8}:[0-9A-F]{16}$') { throw 'Bad file identity' }`],
    { stdio: 'pipe', timeout: 30000 });
}
checkInstalled();
writeFileSync(join(root, 'empty'), 'changed');
assert.throws(checkInstalled);
writeFileSync(join(root, 'empty'), '');
checkInstalled();
let copy = join(stage, 'remove-test.exe');
copyFileSync(join(root, uninstall), copy);
// A new Setup must resume the old uninstaller even if the registration, receipt
// or uninstaller has already gone away. Use a copy to observe real exit codes.
for (const phase of ['removing', 'payload-removed', 'unregister', 'unregistered', 'receipt-removed', 'uninstaller-removed']) {
  process.env.OD_FIXTURE_STOP = phase;
  assert.throws(() => execFileSync(copy, ['/S', '_?=' + root], {
    windowsVerbatimArguments: true, timeout: 60000,
  }), { status: 23 });
  delete process.env.OD_FIXTURE_STOP;
  if (phase === 'unregistered') {
    stage = makeFixture('1.0.0-beta.18');
    process.env.FIXTURE = stage;
    copy = join(stage, 'remove-test.exe');
    copyFileSync(join(stage, uninstall), copy);
  }
  runFixture(join(stage, setup), ['/S']);
  checkInstalled();
}
execFileSync('pwsh', ['-NoProfile', '-Command', `
  $ErrorActionPreference = 'Stop'
  $stage = $env:FIXTURE
  . ./packaging/rehearsal/registration.ps1
  $cmd = (Get-ItemProperty -LiteralPath $key).QuietUninstallString
  if ($cmd -cne ('"' + $uninstall + '" /S')) { throw 'Bad quiet command' }
  $p = Start-Process -FilePath $env:ComSpec -ArgumentList ('/d /s /c "' + $cmd + '"') -Wait -PassThru
  if ($p.ExitCode -or (Test-Path $key)) { throw 'Registered uninstall failed' }
`], { timeout: 60000 });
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
  $changed = Join-Path $root 'resources/app/package.json'
  [IO.File]::WriteAllText($changed, 'changed')
  New-ItemProperty -LiteralPath $key -Name Foreign -Value 'keep' | Out-Null
  function Set-Phase($phase) {}
  [IO.File]::Delete($links[1])
  $shortcut = $shell.CreateShortcut($links[0])
  $shortcut.TargetPath = $copy
  $shortcut.Save()
  Repair-Links
  if (!(Test-BetaLink $links[1]) -or $shell.CreateShortcut($links[0]).TargetPath -ne $copy) {
    throw 'Missing or redirected shortcut recovery failed'
  }
  if (!(Test-Path $runKey)) { New-Item $runKey | Out-Null }
  New-ItemProperty -LiteralPath $runKey -Name $id -Value $copy | Out-Null
  if ((Start-Process $copy -ArgumentList "/S _?=$root" -Wait -PassThru).ExitCode) { throw 'Retry failed' }
  if ([IO.File]::ReadAllText($foreign) -ne 'keep' -or $shell.CreateShortcut($links[0]).TargetPath -ne $copy -or
      (Get-Item $runKey).GetValue($id) -ne $copy -or (Test-Path $links[1]) -or
      (Get-Item $key).GetValue('Foreign') -ne 'keep' -or (Get-Item $key).ValueCount -ne 1 -or
      [IO.File]::ReadAllText($changed) -ne 'changed' -or
      (Test-Path $exe) -or (Test-Path $uninstall)) { throw 'Incorrect ownership cleanup' }
  Remove-ItemProperty -LiteralPath $runKey -Name $id
  Remove-ItemProperty -LiteralPath $key -Name Foreign
  [IO.File]::Delete($changed)
  [IO.Directory]::Delete((Join-Path $root 'resources/app'))
  [IO.Directory]::Delete((Join-Path $root 'resources'))
  [IO.File]::Delete($links[0])
  [IO.File]::Delete($foreign)
  [IO.Directory]::Delete($root)
`], { timeout: 120000 });
