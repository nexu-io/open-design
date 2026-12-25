import { installer as renderInstaller } from './installer.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { inventory } from './inventory.mjs';

const installer = renderInstaller('Install.ps1');
const binary = 'OpenDesign Next Test.exe';
const anchor = 'Confirm-Destination $previous';
const stopPipeline = `
$ErrorActionPreference = 'Stop'
$gate = [Threading.ManualResetEvent]::new($false)
$ps = [PowerShell]::Create()
try {
    $ps.Runspace.SessionStateProxy.SetVariable('gate', $gate)
    $null = $ps.AddCommand((Join-Path $PSScriptRoot 'Install.ps1'))
    $operation = $ps.BeginInvoke()
    if (!$gate.WaitOne(15000)) { throw "Installer missed stop point: $($ps.Streams.Error)" }
    $ps.Stop()
    if ($ps.InvocationStateInfo.State -ne 'Stopped') { throw 'Pipeline did not stop' }
    [Console]::WriteLine('PipelineStopped')
} finally { $ps.Dispose() }
`;

function upgrade(t, injection, stop = false) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'next upgrade ')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const programs = join(root, 'Programs');
  const dest = join(programs, 'OpenDesign Next Test');
  const payload = join(root, 'payload');
  for (const dir of [dest, payload]) {
    for (const name of [binary, 'resources/app/internal.mjs', 'resources/app/dist/electron.js',
      'resources/app/distributions/opendesign.json', 'resources/app/package.json']) {
      const file = join(dir, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, name.endsWith('package.json') ? JSON.stringify({
        name: 'opendesign-next-test', productName: 'OpenDesign Next Test', main: 'internal.mjs',
      }) : dir === dest ? 'v1' : 'v2');
    }
  }
  writeFileSync(join(dest, 'next-test-files.json'), JSON.stringify(inventory(dest)));
  const original = inventory(dest);
  writeFileSync(join(root, 'files.json'), JSON.stringify(inventory(payload)));
  assert.ok(installer.includes(anchor));
  writeFileSync(join(root, 'Install.ps1'), installer.replace(anchor, () => anchor + '\n' + injection + '\n'));
  writeFileSync(join(root, 'stop.ps1'), stopPipeline);
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', stop ? 'stop.ps1' : 'Install.ps1'], {
    cwd: root, input: 'INSTALL\r\n', encoding: 'utf8', timeout: 45000, env: { ...process.env, LOCALAPPDATA: root },
  });
  if (result.error) throw result.error;
  const output = result.stdout + result.stderr;
  const backups = readdirSync(programs).filter(name => name.endsWith('.previous')).map(name => join(programs, name));
  return { dest, original, backups, output, warnings: result.stderr, status: result.status };
}

const windows = { skip: process.platform !== 'win32' };
test('Windows PowerShell 5.1 pipeline stop restores the complete previous app', windows, t => {
  const r = upgrade(t, `
    if ($PSVersionTable.PSVersion.ToString() -notlike '5.1.*') { throw 'Expected Windows PowerShell 5.1' }
    $null = $gate.Set()
    Start-Sleep -Seconds 60`, true);
  assert.equal(r.status, 0, r.output);
  assert.match(r.output, /PipelineStopped/);
  assert.deepEqual(r.backups, []);
  assert.deepEqual(inventory(r.dest), r.original);
});

test('Windows rollback conflict and locked staging cleanup preserve recovery path', windows, t => {
  const r = upgrade(t, `
    $lock = [IO.File]::OpenRead((Join-Path $stage 'OpenDesign Next Test.exe'))
    $null = [IO.Directory]::CreateDirectory($destination)
    [IO.File]::WriteAllText((Join-Path $destination 'occupied'), 'other')`);
  assert.notEqual(r.status, 0);
  assert.equal(r.backups.length, 1, r.output);
  assert.deepEqual(inventory(r.backups[0]), r.original);
  const staging = r.backups[0].slice(0, -'.previous'.length);
  assert.equal(readFileSync(join(staging, binary), 'utf8'), 'v2');
  assert.ok(r.warnings.split(/\r?\n/).some(line => line.includes(staging) && !line.includes(r.backups[0])), r.output);
  assert.equal(readFileSync(join(r.dest, 'occupied'), 'utf8'), 'other');
  assert.ok(r.warnings.includes(r.backups[0]), r.output);
});

const lockOld = "$lock = [IO.File]::OpenRead((Join-Path $previous 'OpenDesign Next Test.exe'))";
test('Windows locked previous file warns without failing a committed upgrade', windows, t => {
  const r = upgrade(t, lockOld);
  assert.equal(readFileSync(join(r.dest, binary), 'utf8'), 'v2');
  assert.equal(r.status, 0, r.output);
  assert.equal(r.backups.length, 1);
  assert.ok(r.warnings.includes(r.backups[0]), r.output);
});

test('Windows retries cleanup until a temporary file handle closes', windows, t => {
  const r = upgrade(t, lockOld + `
    $release = [PowerShell]::Create()
    $null = $release.AddScript('param($handle) [Threading.Thread]::Sleep(600); $handle.Dispose()').AddArgument($lock)
    $null = $release.BeginInvoke()`);
  assert.equal(r.status, 0, r.output);
  assert.deepEqual(r.backups, []);
  assert.equal(readFileSync(join(r.dest, binary), 'utf8'), 'v2');
});

const shell = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const noShell = process.platform !== 'win32' && spawnSync(shell, ['-Version']).error?.code === 'ENOENT';
const probe = readFileSync(new URL('../../apps/desktop/tests/update-windows.mjs', import.meta.url), 'utf8');
const restart = probe.slice(probe.indexOf('    if ($env:OD_ACTION'), probe.indexOf('`], { env:'));
for (const [scenario, running] of [['installed', true], ['missing', false], ['other directory', false]]) {
  test(`Windows restart check with an unreadable process and app ${scenario}`, { skip: noShell }, () => {
    const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', String.raw`
      $ErrorActionPreference = 'Stop'
      $env:OD_ACTION = 'verify'
      $env:OD_INSTALLED = 'C:/Programs/OpenDesign Next Test.exe'
      function Get-Process($Name, $ErrorAction) {
        if ($Name -cne 'OpenDesign Next Test') { throw 'Expected a process name filter' }
        $protected = [pscustomobject]@{}
        $protected | Add-Member ScriptProperty Path { throw 'Access denied' }
        $protected
        if ('${scenario}' -eq 'installed') { [pscustomobject]@{ Path = $env:OD_INSTALLED } }
        if ('${scenario}' -eq 'other directory') { [pscustomobject]@{ Path = 'C:/Other/OpenDesign Next Test.exe' } }
      }
      ${restart}
    `], { encoding: 'utf8', timeout: 15000 });
    assert.ifError(result.error);
    assert.equal(result.status, running ? 0 : 1, result.stderr);
    if (!running) assert.match(result.stderr, /No restarted application/);
  });
}
