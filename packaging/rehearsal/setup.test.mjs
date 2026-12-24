import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { appId, internalName, packageName } from '../../apps/desktop/src/next-identity.ts';
import { inventory } from '../internal/inventory.mjs';
import { prepare, build, setup, uninstall, main } from './windows.mjs';

function fixture() {
  const stage = mkdtempSync(join(tmpdir(), 'od-registration-'));
  const payload = join(stage, 'payload');
  mkdirSync(join(payload, 'resources/app'), { recursive: true });
  writeFileSync(join(payload, main), Buffer.alloc(1048577, 7));
  const metadata = join(payload, 'resources/app/package.json');
  const pkg = { name: packageName, productName: internalName, version: '1.0.0-beta.17' };
  writeFileSync(metadata, JSON.stringify(pkg));
  writeFileSync(join(stage, 'files.json'), JSON.stringify(inventory(payload)));
  const compile = () => prepare(stage, 'compiler', (tool, args) => {
    if (tool !== 'compiler') writeFileSync(join(stage, uninstall), 'uninstaller');
    else if (!args.includes('/DGENERATE')) writeFileSync(join(stage, setup), 'stub');
    return { status: 0 };
  }, { fixture: true });
  return { stage, payload, metadata, pkg, compile };
}

test('registration uses the staged version and dedicated Next identity, rejects a different product', () => {
  const { stage, metadata, pkg, compile } = fixture();
  compile();
  const identity = JSON.parse(readFileSync(join(stage, 'identity.json')));
  assert.equal(identity.appId, appId);
  assert.equal(identity.version, pkg.version);
  assert.equal(identity.display, 'OpenDesign Beta');
  for (const change of [{ version: 'unknown' }, { productName: 'OpenDesign' }, { name: 'foreign' }]) {
    writeFileSync(metadata, JSON.stringify({ ...pkg, ...change }));
    assert.throws(compile, /package identity/);
  }
});

const ps = spawnSync('pwsh', ['-Version']).status === 0;
test('real extraction, registration collision, retry and manifest-only uninstall', { skip: !ps }, () => {
  const { stage, payload, compile } = fixture();
  compile();
  build(stage, {}, () => {});
  const script = readFileSync(join(stage, 'setup-files.ps1'), 'utf8');
  const functions = script.slice(script.indexOf('function Confirm-Directory'), script.indexOf('$mutex ='));
  const result = spawnSync('pwsh', ['-NoProfile', '-Command', `
    $ErrorActionPreference = 'Stop'
    $stage = (Get-Location).Path
    $identity = Get-Content -Raw identity.json | ConvertFrom-Json
    $programs = $stage
    $id = $identity.appId
    . ./transaction.ps1
    $root = Join-Path $stage 'installed'
    $Source = Join-Path $stage 'OpenDesign-Setup.exe'
    $name = $identity.internalName
    $uninstall = Join-Path $root "Uninstall $name.exe"
    $receipt = Join-Path $root $identity.receipt
    $intent = Join-Path $stage 'pending'
    $values = @{}
    function Get-DirectoryId($dir) { return $dir }
    function Get-ItemPropertyValue { Get-Digest $receipt }
    function Set-Phase($phase) { if ($phase -eq $stop) { throw 'Interrupted' } }
    $entries = @($identity.files) + "Uninstall $name.exe" + $identity.receipt
    $links = @('collision.lnk')
    $key = 'fixture-key'
    function Register-Beta {}
    function Unregister-Beta {}
    ${functions}
    New-Item collision.lnk | Out-Null
    try { Install-Beta; throw 'Missed collision' } catch { if ($_.Exception.Message -ne 'Registration exists') { throw } }
    $links = @()
    $stop = 'extracting'
    try { Install-Beta; throw 'Missed extraction stop' } catch { if ($_.Exception.Message -ne 'Interrupted') { throw } }
    if (!(Test-Path $extracting)) { throw 'Missing extraction record' }
    foreach ($stop in 'prepared','promoted','verified') {
        try { Install-Beta; throw 'Missed interruption' } catch { if ($_.Exception.Message -ne 'Interrupted') { throw } }
        if (!(Test-Path $intent)) { throw 'No durable intent' }
    }
    $stop = ''
    Install-Beta
    if ((Get-FileHash (Join-Path $root "$name.exe")).Hash -ne (Get-FileHash "payload/$name.exe").Hash) { throw 'Bad extraction' }
    $Source = Join-Path $stage "Uninstall $name.exe"
    foreach ($stop in 'unregister','unregistered','receipt-removed','uninstaller-removed') {
        try { Uninstall-Beta; throw 'Missed removal stop' } catch { if ($_.Exception.Message -ne 'Interrupted') { throw } }
        if (!(Test-Path $removing)) { throw 'Missing removal record' }
    }
    $stop = ''
    $Source = Join-Path $stage 'OpenDesign-Setup.exe'
    Install-Beta
    if ((Test-Path $removing) -or (Test-Path $extracting)) { throw 'Stale transaction' }
    $Source = Join-Path $stage "Uninstall $name.exe"
    New-Item installed/keep | Out-Null
    Set-Content installed/resources/app/package.json 'foreign'
    Uninstall-Beta
  `], { cwd: stage, encoding: 'utf8' });
  assert.equal(result.status, 10, result.stderr);
  assert.deepEqual(Object.keys(inventory(join(stage, 'installed'))), ['keep', 'resources/app/package.json']);
  assert.ok(inventory(payload)[main]);
});
