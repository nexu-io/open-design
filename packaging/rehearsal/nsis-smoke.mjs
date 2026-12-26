// Real Windows runner only. Do not install over an existing user profile.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { appId, internalName, packageName } from '../../apps/desktop/src/next-identity.ts';
import fixtureNames from './nsis-fixture-names.json' with { type: 'json' };
import { inventory } from '../internal/inventory.mjs';
import { build, main, prepare, runnerEnvironment, setup, uninstall } from './windows.mjs';

assert.equal(runnerEnvironment, 'github-hosted');
assert.equal(process.platform, 'win32');
const root = join(process.env.LOCALAPPDATA, 'Programs', internalName);
assert.ok(!existsSync(root));
const runnerTemp = process.env.RUNNER_TEMP;
// The installer inherits its normal Windows environment. Scope these three
// fixture switches to the synchronous child, including expected failures.
function withFixtureEnv(overrides, run) {
  const saved = new Map();
  try {
    for (const [key, value] of Object.entries(overrides)) {
      assert.ok(['TMP', 'TEMP', 'OD_FIXTURE_STOP'].includes(key));
      saved.set(key, process.env[key]);
      process.env[key] = value;
    }
    return run();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
function setFixture(dir) { process.env.FIXTURE = dir; }
function makeFixture(version, executable) {
  const stage = mkdtempSync(join(runnerTemp, 'nsis-smoke-'));
  const payload = join(stage, 'payload');
  mkdirSync(join(payload, 'nested folder'), { recursive: true });
  if (executable) copyFileSync(executable, join(payload, main));
  else writeFileSync(join(payload, main), Buffer.alloc(131073, 7));
  writeFileSync(join(payload, 'nested folder', fixtureNames.payload), 'OpenDesign');
  writeFileSync(join(payload, 'empty'), '');
  mkdirSync(join(payload, 'resources/app'), { recursive: true });
  writeFileSync(join(payload, 'resources/app/package.json'), JSON.stringify({
    name: packageName, productName: internalName, version, main: 'internal.mjs',
  }));
  writeFileSync(join(stage, 'files.json'), JSON.stringify(inventory(payload)));
  prepare(stage, process.env.COMPILER, undefined, { fixture: true });
  build(stage, {}, () => {});
  return stage;
}
function runFixture(file, args, options = {}) {
  try { execFileSync(file, args, { ...options, timeout: 60000 }); }
  catch (error) {
    const log = join(tmpdir(), 'od-nsis-fixture.log');
    if (existsSync(log)) console.error(readFileSync(log, 'utf16le'));
    throw error;
  }
}
// The real unsigned installer must never attribute this fixture to a company.
// Only the separate PowerShell test process supplies simulated certificate
// results for the signed upgrade path. No installer embeds this substitute.
const scratch = mkdtempSync(join(runnerTemp, 'nsis-version-'));
const program = join(scratch, 'client.exe');
writeFileSync(join(scratch, 'client.cs'),
  'class Client { static void Main() { System.Threading.Thread.Sleep(60000); } }');
runFixture(join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
  ['/nologo', '/platform:x64', '/out:' + program, join(scratch, 'client.cs')]);
// Disposable legacy-client stand-in. Only create fresh fixture names,
// never write an existing registration, shortcut or user profile.
function legacyClient(create) {
  runFixture('pwsh', ['-NoProfile', '-Command', `
    $ErrorActionPreference = 'Stop'
    $legacy = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\od-legacy-coexist-fixture'
    $desktop = [Environment]::GetFolderPath('DesktopDirectory')
    $shortcut = Join-Path $desktop 'Open Design (legacy fixture).lnk'
    $profile = Join-Path $env:RUNNER_TEMP 'od-legacy-coexist-fixture.txt'
    $target = '${program.replaceAll("'", "''")}'
    Add-Type -LiteralPath ./packaging/rehearsal/link.cs
    if (${create ? '$true' : '$false'}) {
      foreach ($path in $legacy,$shortcut,$profile) {
        if (Test-Path -LiteralPath $path) { throw 'Expected a clean fixture' }
      }
      $parent = Split-Path -Parent $legacy
      if (!(Test-Path -LiteralPath $parent)) { New-Item -Path $parent | Out-Null }
      New-Item -Path $legacy | Out-Null
      New-ItemProperty -LiteralPath $legacy -Name DisplayVersion -Value '0.27.0' | Out-Null
      [BetaLink]::Save($shortcut, $target, [IO.Path]::GetDirectoryName($target))
      [IO.File]::WriteAllText($profile, 'legacy draft')
    } else {
      if ((Get-ItemProperty $legacy).DisplayVersion -cne '0.27.0' -or
          !([BetaLink]::Targets($shortcut, $target)) -or
          [IO.File]::ReadAllText($profile) -cne 'legacy draft') { throw 'Legacy client changed' }
      Remove-Item -LiteralPath $legacy,$shortcut,$profile
    }
  `]);
}
legacyClient(true);
const older = makeFixture('1.0.0-beta.1', program);
const newer = makeFixture('1.0.0-beta.2', program);
function withRegistration(script, options = {}) {
  execFileSync('pwsh', ['-NoProfile', '-Command', `
    $ErrorActionPreference = 'Stop'
    $stage = $env:FIXTURE
    . ./packaging/rehearsal/registration.ps1
    . ./packaging/rehearsal/transaction.ps1
    ${script}
  `], { timeout: 60000, ...options });
}
function shortcuts(dir, script) {
  setFixture(dir);
  withRegistration(`
    function Set-Phase($phase) {}
    $snapshots = '${scratch.replaceAll("'", "''")}'
    foreach ($i in 0,1) {
      $primary = $links[$i]
      $fallback = Join-Path (Split-Path -Parent $primary) 'OpenDesign (Desktop).lnk'
      $snapshot = Join-Path $snapshots "$i.bin"
      ${script}
    }
  `);
}
// Start has our target but another AppID. Desktop has our AppID but another target.
function occupy(indices) {
  shortcuts(older, `
    if ((Test-Path $primary) -or (Test-Path $fallback)) { throw 'Expected clean runner' }
    if ($i -notin @(${indices.join(',')})) { continue }
    $target = if ($i) { Join-Path $snapshots 'client.exe' } else { $exe }
    [BetaLink]::Save($primary, $target, [IO.Path]::GetDirectoryName($target))
    $otherId = if ($i) { $id } else { 'example.foreign' }
    [void][BetaLink]::AppId($primary, $otherId)
    [IO.File]::Copy($primary, $snapshot)
  `);
}
function checkCollision(dir, removed = false) {
  shortcuts(dir, `
    if (Test-Path $snapshot) {
      if ((Get-FileHash -LiteralPath $primary).Hash -ne (Get-FileHash -LiteralPath $snapshot).Hash) {
        throw 'Foreign shortcut changed'
      }
    } elseif (Test-Path $primary) { throw 'Unexpected primary shortcut' }
    ${removed ? `
      if ((Test-Path $fallback) -or (Get-OwnedLinks $primary)) { throw 'Orphan shortcut' }
      if (Test-Path $snapshot) {
        [IO.File]::Delete($primary)
        [IO.File]::Delete($snapshot)
      }
    ` : `
      if (!(Test-BetaLink $fallback) -or @(Get-OwnedLinks $primary).Count -ne 1) { throw 'Wrong fallback' }
    `}
  `);
}
function removeFixture(dir) {
  const remove = join(scratch, 'remove.exe');
  copyFileSync(join(root, uninstall), remove);
  runFixture(remove, ['/S', '_?=' + root], { windowsVerbatimArguments: true });
  assert.ok(!existsSync(root));
  checkCollision(dir, true);
}
function interruptInstall(dir, phase, paths = {}) {
  withFixtureEnv({ ...paths, OD_FIXTURE_STOP: phase }, () => {
    assert.throws(() => execFileSync(join(dir, setup), ['/S'], { timeout: 60000 }), { status: 23 });
  });
}
// A completed uninstall drops the registration but deliberately keeps
// foreign files. Exercise both the same installer and a newer one.
for (const dir of [older, newer]) {
  mkdirSync(root, { recursive: true });
  runFixture(join(dir, setup), ['/S']);
  removeFixture(dir);

  runFixture(join(older, setup), ['/S']);
  const note = fixtureNames.foreign;
  writeFileSync(join(root, note), 'keep me');
  const copy = join(scratch, 'uninstall-with-notes.exe');
  copyFileSync(join(root, uninstall), copy);
  runFixture(copy, ['/S', '_?=' + root], { windowsVerbatimArguments: true });
  assert.deepEqual(readdirSync(root), [note]);
  const before = new Set(readdirSync(dirname(root)));
  interruptInstall(dir, dir === older ? 'prepared' : 'preserved');
  const intent = JSON.parse(readFileSync(join(dirname(root), '.' + appId + '.pending')));
  assert.equal(intent.savedName, internalName + ' - Saved files ' + intent.id);
  renameSync(join(dirname(root), '.od-install-' + intent.id), join(dirname(root), '.lost-' + intent.id));
  runFixture(join(dir, setup), ['/S']);
  const saved = readdirSync(dirname(root)).filter(name =>
    name.startsWith(internalName + ' - Saved files ') && !before.has(name));
  assert.equal(saved.length, 1);
  if (dir === newer) assert.equal(saved[0], intent.savedName);
  const transaction = saved[0].split(' ').at(-1);
  const record = join(dirname(root), '.' + appId + '.' + transaction + '.saved.json');
  assert.equal(JSON.parse(readFileSync(record)).savedName, saved[0]);
  assert.deepEqual(inventory(root), JSON.parse(readFileSync(join(dir, 'files.json'))));
  removeFixture(dir);
  assert.equal(readFileSync(join(dirname(root), saved[0], note), 'utf8'), 'keep me');

  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, main), 'unowned');
  assert.throws(() => execFileSync(join(dir, setup), ['/S'], { timeout: 60000 }), { status: 15 });
  assert.equal(readFileSync(join(root, main), 'utf8'), 'unowned');
  assert.deepEqual(readdirSync(root), [main]);
  renameSync(root, join(mkdtempSync(join(dirname(root), 'foreign-')), 'saved'));
  runFixture(join(dir, setup), ['/S']);
  removeFixture(dir);
}
// Users may move the whole saved folder as soon as Setup reports it.
for (const phase of ['preserved', 'registration']) {
  mkdirSync(root);
  writeFileSync(join(root, 'notes.txt'), 'mine');
  interruptInstall(older, phase);
  const journal = join(dirname(root), '.' + appId + '.pending');
  const { id, savedName } = JSON.parse(readFileSync(journal));
  const away = join(dirname(root), 'documents-' + id);
  renameSync(join(dirname(root), savedName), away);
  if (phase === 'preserved') {
    interruptInstall(older, 'verified');
    runFixture(join(older, setup), ['/S']);
  }
  removeFixture(older);
  const record = JSON.parse(readFileSync(join(dirname(root), '.' + appId + '.' + id + '.saved.json')));
  assert.equal(record.savedName, savedName);
  assert.equal(record.savedLocation, 'unconfirmed');
  assert.ok(!existsSync(journal));
  assert.equal(readFileSync(join(away, 'notes.txt'), 'utf8'), 'mine');
}
for (const indices of [[0], [0, 1]]) {
  occupy(indices);
  runFixture(join(older, setup), ['/S']);
  checkCollision(older);
  removeFixture(older);
}
// Only the desktop is occupied. Resume after creating the Start fallback.
occupy([1]);
interruptInstall(older, 'shortcut');
runFixture(join(older, setup), ['/S']);
checkCollision(older);
shortcuts(older, `
  [IO.File]::Delete($fallback)
  Repair-Links
  Confirm-Registration
`);
checkCollision(older);
const fixturePublisher = 'Unsigned CI fixture';
for (const dir of [older, newer]) {
  const file = join(dir, 'identity.json');
  const metadata = JSON.parse(readFileSync(file));
  writeFileSync(file, JSON.stringify({ ...metadata, fixture: false, publisher: fixturePublisher }));
}
function installVersion(dir, status) {
  setFixture(dir);
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    function Get-AuthenticodeSignature {
      $cert = [pscustomobject]@{ Issuer = 'Certum fixture' }
      $cert | Add-Member ScriptMethod GetNameInfo { '${fixturePublisher}' }
      return @{ Status = 'Valid'; TimeStamperCertificate = $true; SignerCertificate = $cert }
    }
    & (Join-Path $env:FIXTURE 'setup-files.ps1') install (Join-Path $env:FIXTURE 'OpenDesign-Setup.exe')
    exit $LASTEXITCODE
  `], { encoding: 'utf8', timeout: 60000 });
  assert.equal(result.status, status, result.stderr);
}
function checkPublisher(upgraded) {
  setFixture(upgraded ? newer : older);
  withRegistration(`
    Confirm-Registration
    if ((Get-ItemProperty -LiteralPath $key).Publisher -cne ${upgraded ? "'Unsigned CI fixture'" : '$null'}) {
      throw 'Wrong publisher'
    }
    # Return to a legacy record for the embedded unsigned uninstaller.
    if (${upgraded ? '$true' : '$false'}) { Remove-ItemProperty -LiteralPath $key -Name Publisher }
  `);
}
checkPublisher(false);
installVersion(older, 11);
const client = spawn(join(root, main), [], { stdio: 'ignore' });
await once(client, 'spawn');
try {
  installVersion(newer, 13);
  assert.equal(client.exitCode, null);
} finally {
  if (client.exitCode === null) {
    const stopped = once(client, 'exit');
    client.kill();
    await stopped;
  }
}
assert.deepEqual(inventory(root), JSON.parse(readFileSync(join(older, 'files.json'))));
// Keep the desktop fallback. Upgrade must restore its peer even though Start is free.
shortcuts(older, 'if (!$i) { [IO.File]::Delete($fallback) }');
installVersion(newer, 0);
checkCollision(newer);
installVersion(older, 12);
assert.deepEqual(inventory(root), JSON.parse(readFileSync(join(newer, 'files.json'))));
checkPublisher(true);
removeFixture(newer);

// Exercise both the embedded PowerShell bootstrap and shortcut staging.
const unicodeTemp = mkdtempSync(join(runnerTemp, fixtureNames.tempPrefix));
const unicodeStage = makeFixture('1.0.0-beta.16');
// Process-only policies exercise the actual bootstrap without editing Windows settings.
setFixture(unicodeStage);
withRegistration(`
  $setup = Join-Path $stage 'OpenDesign-Setup.exe'
  foreach ($policy in 'AllSigned','Restricted') {
    $env:PSExecutionPolicyPreference = $policy
    $p = Start-Process $setup -ArgumentList '/S' -NoNewWindow -PassThru -Wait
    if ($p.ExitCode -ne 1260 -or (Test-Path $root) -or (Test-Path $journal) -or (Test-Path $key)) {
        throw "Policy preflight $policy exit $($p.ExitCode)"
    }
  }
`);
withRegistration(`
  $setup = Join-Path $stage 'OpenDesign-Setup.exe'
  $handle = [IO.File]::Open($setup, 'Open', 'Read', 'None')
  try {
    $env:TEMP = $env:TMP = (New-Item -ItemType Directory (Join-Path $stage 'scanner')).FullName
    $p = Start-Process powershell.exe -WorkingDirectory $stage -PassThru -Wait -ArgumentList '-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File setup-files.ps1 install OpenDesign-Setup.exe'
    $logs = @(Get-ChildItem $env:TEMP -Filter 'OpenDesign-Setup-*.log')
    if ($p.ExitCode -ne 32 -or $logs.Count -ne 2 -or (Test-Path $root) -or (Test-Path $journal) -or (Test-Path $key) -or
        !(($logs | Get-Content) -match 'Win32=32 retries=40[.] The installer file is in use')) { throw "Source lock exit $($p.ExitCode)" }
  } finally { $handle.Dispose() }
`);
// Feed an overlong payload target to the same script without changing machine policy.
const metadataPath = join(unicodeStage, 'identity.json');
const metadataBytes = readFileSync(metadataPath);
try {
  const metadata = JSON.parse(metadataBytes);
  metadata.files.push('nested/'.repeat(40) + 'file');
  writeFileSync(metadataPath, JSON.stringify(metadata));
  const target = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned',
    '-File', join(unicodeStage, 'setup-files.ps1'), 'install', join(unicodeStage, setup)], { encoding: 'utf8', timeout: 15000 });
  assert.equal(target.status, 206, target.stderr);
  assert.match(target.stderr, /stage target-path .*installation path is too long/);
  assert.ok(!existsSync(root));
} finally {
  writeFileSync(metadataPath, metadataBytes);
}
const longTemp = join(runnerTemp, 'deep/folder/'.repeat(24), 'end');
mkdirSync(longTemp, { recursive: true });
const tooLong = withFixtureEnv({ TMP: longTemp }, () => spawnSync(join(unicodeStage, setup), ['/S'], { timeout: 15000 }));
assert.equal(tooLong.status, 206, tooLong.error?.message);
assert.ok(!existsSync(root));
const paths = { TEMP: unicodeTemp, TMP: unicodeTemp };
interruptInstall(unicodeStage, 'shortcut-save', paths);
assert.ok(existsSync(join(root, main)));
withFixtureEnv(paths, () => runFixture(join(unicodeStage, setup), ['/S']));
assert.deepEqual(inventory(root), JSON.parse(readFileSync(join(unicodeStage, 'files.json'))));
shortcuts(unicodeStage, `
  if (!(Test-BetaLink $primary)) { throw 'Missing Unicode shortcut' }
`);
removeFixture(unicodeStage);

let stage = makeFixture('1.0.0-beta.17');
// Interrupt the same transaction at each durable boundary. Every retry must
// resume a verified tree, including partial links and a partially written key.
for (const phase of ['extracting', 'prepared', 'promoted', 'shortcut', 'registration', 'verified']) {
  interruptInstall(stage, phase);
}
runFixture(join(stage, setup), ['/S']);
assert.deepEqual(inventory(root), JSON.parse(readFileSync(join(stage, 'files.json'))));
setFixture(stage);
process.env.INSTALLED = root;
function checkInstalled() {
  withRegistration(`
    . ./packaging/rehearsal/inventory.ps1
    Confirm-Inventory $stage $env:INSTALLED
    Confirm-Registration
    if ([SetupDirectory]::Identity($root) -notmatch '^[0-9A-F]{8}:[0-9A-F]{16}$') { throw 'Bad file identity' }
  `, { timeout: 30000 });
}
checkInstalled();
shortcuts(stage, `
  if (!(Test-BetaLink $primary) -or (Test-Path $fallback)) { throw 'Expected primary shortcut' }
`);
writeFileSync(join(root, 'empty'), 'changed');
assert.throws(checkInstalled);
writeFileSync(join(root, 'empty'), '');
checkInstalled();
let copy = join(stage, 'remove-test.exe');
copyFileSync(join(root, uninstall), copy);
// A new Setup must resume the old uninstaller even if the registration, receipt
// or uninstaller has already gone away. Use a copy to observe real exit codes.
for (const phase of ['removing', 'payload-removed', 'unregister', 'unregistered', 'receipt-removed', 'uninstaller-removed']) {
  withFixtureEnv({ OD_FIXTURE_STOP: phase }, () => {
    assert.throws(() => execFileSync(copy, ['/S', '_?=' + root], {
      windowsVerbatimArguments: true, timeout: 60000,
    }), { status: 23 });
  });
  if (phase === 'unregistered') {
    stage = makeFixture('1.0.0-beta.18');
    setFixture(stage);
    copy = join(stage, 'remove-test.exe');
    copyFileSync(join(stage, uninstall), copy);
  }
  runFixture(join(stage, setup), ['/S']);
  checkInstalled();
}
withRegistration(`
  $cmd = (Get-ItemProperty -LiteralPath $key).QuietUninstallString
  if ($cmd -cne ('"' + $uninstall + '" /S')) { throw 'Bad quiet command' }
  $p = Start-Process -FilePath $env:ComSpec -ArgumentList ('/d /s /c "' + $cmd + '"') -Wait -PassThru
  if ($p.ExitCode -or (Test-Path $key)) { throw 'Registered uninstall failed' }
`);
assert.ok(!existsSync(root));

// Release a real lock only after setup reports the first sharing violation.
// The same process must recover without ever logging the locked path.
runFixture(join(stage, setup), ['/S']);
withRegistration(`
  $copy = Join-Path $stage 'remove-test.exe'
  $env:TEMP = $env:TMP = (New-Item -ItemType Directory (Join-Path $stage 'busy')).FullName
  $handle = [IO.File]::Open($exe, 'Open', 'Read', 'None')
  try {
    $p = Start-Process $copy -ArgumentList "/S _?=$root" -PassThru
    $end = [DateTime]::UtcNow.AddSeconds(20)
    do {
      Start-Sleep -Milliseconds 50
      $log = Get-ChildItem -LiteralPath $env:TEMP -Filter 'OpenDesign-Setup-*.log'
    } until ($log -or $p.HasExited -or [DateTime]::UtcNow -gt $end)
  } finally { $handle.Dispose() }
  if (!$p.WaitForExit(20000) -or $p.ExitCode -or (Test-Path $root) -or (Test-Path $key)) { throw 'Transient lock' }
  if (!$log -or [IO.File]::ReadAllText($log.FullName) -notmatch
      '^Setup stage exclusive-open failed at line [0-9]+ HRESULT=-?[0-9]+ Win32=32 retries=0[.] A file is in use or access is denied[.] Retrying automatically[.]$') { throw 'Lock diagnostics' }
`);

// A locked payload must leave a retryable uninstall. Preserve unrelated files,
// a retargeted shortcut and an unrelated login command under our own value name.
runFixture(join(stage, setup), ['/S']);
withRegistration(`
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
  [BetaLink]::Save($links[0], $copy, $stage)
  [void][BetaLink]::AppId($links[0], $id)
  Repair-Links
  Confirm-Registration
  if ((Test-Path $links[1]) -or !([BetaLink]::Targets($links[0], $copy))) {
    throw 'Missing or redirected shortcut recovery failed'
  }
  if (!(Test-Path $runKey)) { New-Item $runKey | Out-Null }
  New-ItemProperty -LiteralPath $runKey -Name $id -Value $copy | Out-Null
  # A foreign expandable command can resolve to the exact registered command.
  $env:OD_FIXTURE_QUIET = $values.QuietUninstallString
  $raw = '%OD_FIXTURE_QUIET%'
  New-ItemProperty -LiteralPath $key -Name QuietUninstallString -PropertyType ExpandString -Value $raw -Force | Out-Null
  if ((Get-Item $key).GetValue('QuietUninstallString') -cne $values.QuietUninstallString) { throw 'Bad expansion fixture' }
  if ((Start-Process $copy -ArgumentList "/S _?=$root" -Wait -PassThru).ExitCode) {
    $log = Join-Path $env:TEMP 'od-nsis-fixture.log'
    if ((Get-Content -Raw -Encoding Unicode -LiteralPath $log) -match 'Setup stage [a-z-]+ failed at line [0-9]+') {
      throw $Matches[0]
    }
    throw 'Retry failed'
  }
  if ([IO.File]::ReadAllText($foreign) -ne 'keep' -or !([BetaLink]::Targets($links[0], $copy)) -or
      (Get-Item $runKey).GetValue($id) -ne $copy -or (Get-OwnedLinks $links[0]) -or (Get-OwnedLinks $links[1]) -or
      (Get-Item $key).GetValue('Foreign') -ne 'keep' -or (Get-Item $key).ValueCount -ne 2 -or
      (Get-Item $key).GetValueKind('QuietUninstallString') -ne 'ExpandString' -or
      (Get-Item $key).GetValue('QuietUninstallString', $null, 'DoNotExpandEnvironmentNames') -cne $raw -or
      [IO.File]::ReadAllText($changed) -ne 'changed' -or
      (Test-Path $exe) -or (Test-Path $uninstall)) { throw 'Incorrect ownership cleanup' }
  Remove-ItemProperty -LiteralPath $runKey -Name $id
  Remove-ItemProperty -LiteralPath $key -Name Foreign,QuietUninstallString
  [IO.File]::Delete($changed)
  [IO.Directory]::Delete((Join-Path $root 'resources/app'))
  [IO.Directory]::Delete((Join-Path $root 'resources'))
  [IO.File]::Delete($links[0])
  [IO.File]::Delete($foreign)
  [IO.Directory]::Delete($root)
`, { timeout: 120000 });
legacyClient(false);
