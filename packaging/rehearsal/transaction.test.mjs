import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ps = spawnSync('pwsh', ['-Version']).status === 0;
const script = name => readFileSync(new URL(name, import.meta.url), 'utf8');

test('Windows helper leaves both renames and recovery to Setup', () => {
  const helper = script('../../packages/desktop-adapters/src/updater/windows.ts');
  assert.doesNotMatch(helper, /MoveDirectory|Directory\]::Move|\.previous-|Move-Item/);
  assert.match(helper, /WaitForExit[\s\S]*CheckInstaller[\s\S]*OD_EXPIRY[\s\S]*Start-Process -FilePath \$env:OD_SETUP/);
  assert.match(helper, /winPublisher/);
});

test('Setup reopens a durable transaction at each rename and registration boundary', { skip: !ps }, () => {
  const root = mkdtempSync(join(tmpdir(), 'od-transaction-'));
  const files = script('setup-files.ps1');
  const commands = files.slice(files.indexOf('function Confirm-Directory'), files.indexOf('function Install-Beta'));
  // Exercise the production journal, filesystem and hash checks. Substitute platform
  // trust, file IDs and HKCU on this disposable filesystem.
  writeFileSync(join(root, 'check.ps1'), `
    $ErrorActionPreference = 'Stop'
    $programs = $PSScriptRoot
    $id = 'next'
    $root = Join-Path $programs installed
    $identity = @{ receipt = 'receipt.json'; version = '1.0.0-beta.12' }
    $Source = Join-Path $programs 'Setup.exe'
    [IO.File]::WriteAllText($Source, 'setup')
    ${commands}
    ${script('transaction.ps1')}
    function Confirm-Publisher {}
    function Confirm-Stopped {}
    function Get-DirectoryId($dir) { return [IO.File]::ReadAllText((Join-Path $dir 'app')) }
    function Confirm-Tree($dir, $version, $hash) {
        Confirm-Files $dir $hash
        if ((Get-DirectoryId $dir) -cne $version) { throw 'Unexpected app' }
    }
    function Get-ItemProperty { return $record }
    function Set-ItemProperty($LiteralPath, $Name, $Value) { $record[$Name] = $Value }
    function Confirm-Registration($version, $digest) {
        if ($version -cne $record.DisplayVersion -or $digest -ne $record.Inventory) { throw 'Bad registration' }
    }
    function Set-Phase($phase) {}
    function Payload($dir, $version) {
        [void][IO.Directory]::CreateDirectory($dir)
        [IO.File]::WriteAllText((Join-Path $dir 'app'), $version)
        $receipt = Join-Path $dir $identity.receipt
        [IO.File]::WriteAllText($receipt, (@{ app = Get-Digest (Join-Path $dir 'app') } | ConvertTo-Json))
        return Get-Digest $receipt
    }
    foreach ($bad in '1.2.3', '1.0.0-beta.02', '1.0.0-alpha.1') {
        try { Convert-BetaVersion $bad; throw 'Invalid version accepted' }
        catch { if ($_.Exception.Message -notlike 'Expected a canonical*') { throw } }
    }
    $old = '1.0.0-beta.9'
    $new = $identity.version
    $before = Payload $root $old
    $record = @{ DisplayVersion = $old; Inventory = $before }
    foreach ($step in 0..5) {
        $state = @{ phase = 'pending'; id = [guid]::NewGuid().ToString('N'); before = $old; after = $new; oldHash = $before }
        $work = Join-Path $programs ".$id.$($state.id)"
        $incoming = Join-Path $work incoming
        $previous = Join-Path $work previous
        $state.newHash = Payload $incoming $new
        $state.oldDirectory = Get-DirectoryId $root
        $state.newDirectory = Get-DirectoryId $incoming
        if ($step -eq 5) {
            Upgrade-Beta $work $state $incoming
            Confirm-Registration $new $state.newHash
            Confirm-Tree $root $new $state.newHash
            Confirm-Tree $previous $old $before
            if (!(Test-Path (Join-Path $work 'committed.json'))) { throw 'Commit missing' }
            break
        }
        Save-Intent $journal $state
        if ($step -ge 1) { Move-Tree $root $previous }
        if ($step -ge 2) { Move-Tree $incoming $root }
        if ($step -eq 2) {
            [IO.File]::WriteAllText((Join-Path $root app), 'foreign')
            try { Restore-Interrupted; throw 'Moved foreign directory' }
            catch { if ($_.Exception.Message -ne 'Different installation') { throw } }
            if (!(Test-Path $previous) -or !(Test-Path $journal)) { throw 'Lost recovery state' }
            [IO.File]::WriteAllText((Join-Path $root app), $new)
        }
        if ($step -ge 3) { $record.DisplayVersion = $new }
        if ($step -ge 4) { $record.Inventory = $state.newHash }
        try { Restore-Interrupted; throw 'Recovery missed' }
        catch { if ($_.Exception.Message -notlike 'Previous version restored*') { throw } }
        if (Test-Path $journal) { throw 'Intent remains' }
        Confirm-Registration $old $before
        Confirm-Tree $root $old $before
    }
    try { Start-Upgrade; throw 'Reinstall accepted' }
    catch { if ($_.Exception.Message -ne 'Expected a higher version') { throw } }
    [IO.File]::WriteAllText((Join-Path $root 'next-test-files.json'), '{}')
    try { Confirm-Files $root $record.Inventory; throw 'ZIP accepted' }
    catch { if ($_.Exception.Message -ne 'File mismatch') { throw } }
  `);
  const result = spawnSync('pwsh', ['-NoProfile', '-File', join(root, 'check.ps1')], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});
