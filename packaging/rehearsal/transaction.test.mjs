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

test('Setup restores a launchable previous app and draft with missing or retargeted shortcuts', { skip: !ps }, () => {
  const root = mkdtempSync(join(tmpdir(), 'od-transaction-'));
  const registration = script('registration.ps1');
  const repair = registration.slice(registration.indexOf('function Repair-Links'), registration.indexOf('function Register-Beta'));
  const main = new URL('../../apps/desktop/dist/main.js', import.meta.url).href;
  const probe = `
    import { bootstrapDesktopShell } from '${main}';
    import assert from 'node:assert/strict';
    import { readFileSync } from 'node:fs';
    assert.equal(readFileSync(new URL('./app', import.meta.url), 'utf8'), '1.0.0-beta.9');
    const runtime = bootstrapDesktopShell(process.argv[2]);
    const draft = { draftId: 'recovery', revision: 1, payloadJson: '"kept"', updatedAtMs: 1234 };
    if (process.argv[3] === 'save') runtime.shellStore.saveDraft(draft);
    assert.deepEqual(runtime.shellStore.getDraft('recovery'), draft);
    assert.equal(runtime.shutdown(), 'complete');
  `;
  writeFileSync(join(root, 'probe.mjs'), probe);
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
    ${registration.slice(registration.indexOf('function Get-LinkCandidates'), registration.indexOf('function Confirm-Record'))}
    ${repair}
    function Add-BetaLink($path) { [IO.File]::WriteAllText($path, 'owned') }
    function Test-BetaLink($path) { return [IO.File]::Exists($path) -and [IO.File]::ReadAllText($path) -eq 'owned' }
    # Existing split names must survive. When one disappears, reuse the
    # remaining name even if both primary locations have become free.
    $links = @(foreach ($folder in 'Start','Desktop') {
        $dir = [IO.Directory]::CreateDirectory((Join-Path $programs $folder))
        Join-Path $dir.FullName 'OpenDesign.lnk'
    })
    $fallback = @($links -replace '\\.lnk$', ' (Desktop).lnk')
    [IO.File]::WriteAllText($links[0], 'foreign')
    [IO.File]::WriteAllText($fallback[1], 'foreign')
    Install-Links
    foreach ($link in $links) {
        $numbered = $link -replace '\\.lnk$', ' (Desktop) 2.lnk'
        if (!(Test-BetaLink $numbered)) { throw 'Expected shared numbered fallback' }
        [IO.File]::Delete($numbered)
    }
    [IO.File]::Delete($links[0])
    [IO.File]::Delete($fallback[1])
    Add-BetaLink $fallback[0]
    Add-BetaLink $links[1]
    Repair-Links
    if (!(Test-BetaLink $fallback[0]) -or !(Test-BetaLink $links[1]) -or
        (Test-Path $links[0]) -or (Test-Path $fallback[1])) { throw 'Split shortcuts changed' }
    [IO.File]::Delete($links[1])
    Repair-Links
    if (!(Test-BetaLink $fallback[1]) -or (Test-Path $links[1])) { throw 'Lost existing name' }
    # A foreign replacement blocks the surviving fallback. Neither side
    # should revert to the primary or leave a second owned shortcut behind.
    [IO.File]::WriteAllText($fallback[1], 'foreign')
    Repair-Links
    foreach ($link in $links) {
        $numbered = $link -replace '\\.lnk$', ' (Desktop) 2.lnk'
        if (!(Test-BetaLink $numbered) -or @(Get-OwnedLinks $link).Count -ne 1) {
            throw 'Blocked fallback split the pair'
        }
    }
    if ([IO.File]::ReadAllText($fallback[1]) -ne 'foreign') { throw 'Foreign replacement changed' }
    function Confirm-Publisher {}
    function Add-MissingPublisher {}
    function Get-Process { if ($busy) { return @{ Path = $exe } } }
    function Get-DirectoryId($dir) { return [IO.File]::ReadAllText((Join-Path $dir 'app')) }
    function Confirm-Tree($dir, $version, $hash) {
        Confirm-Files $dir $hash
        if ((Get-DirectoryId $dir) -cne $version) { throw 'Unexpected app' }
    }
    function Get-ItemProperty { return $record }
    function Set-ItemProperty($LiteralPath, $Name, $Value) { $record[$Name] = $Value }
    function Confirm-Record($version, $digest) {
        if ($version -cne $record.DisplayVersion -or $digest -ne $record.Inventory) { throw 'Bad registration' }
    }
    function Set-Phase($phase) {}
    function Payload($dir, $version) {
        [void][IO.Directory]::CreateDirectory($dir)
        [IO.File]::WriteAllText((Join-Path $dir 'app'), $version)
        [IO.File]::Copy((Join-Path $programs probe.mjs), (Join-Path $dir probe.mjs))
        $receipt = Join-Path $dir $identity.receipt
        [IO.File]::WriteAllText($receipt, (@{ app = Get-Digest (Join-Path $dir 'app'); 'probe.mjs' = Get-Digest (Join-Path $dir probe.mjs) } | ConvertTo-Json))
        return Get-Digest $receipt
    }
    foreach ($bad in '1.2.3', '1.0.0-beta.02', '1.0.0-alpha.1') {
        try { Convert-BetaVersion $bad; throw 'Invalid version accepted' }
        catch { if ($_.Exception.Message -notlike 'Expected a canonical*') { throw } }
    }
    $old = '1.0.0-beta.9'
    $new = $identity.version
    $before = Payload $root $old
    $data = Join-Path $programs 'profile'
    & node (Join-Path $root probe.mjs) $data save
    if ($LASTEXITCODE) { throw 'Unable to save draft' }
    $record = @{ DisplayVersion = $old; Inventory = $before }
    foreach ($step in 0..5) {
        $links = @(Join-Path $programs "shortcut-$step.lnk")
        $retargeted = $step -in 2,4
        if ($retargeted) { [IO.File]::WriteAllText($links[0], 'foreign') }
        $state = @{ id = [guid]::NewGuid().ToString('N'); before = $old; version = $new; oldHash = $before }
        $work = Join-Path $programs ".$id.$($state.id)"
        $incoming = Join-Path $work incoming
        $previous = Join-Path $work previous
        $state.digest = Payload $incoming $new
        $state.oldDirectory = Get-DirectoryId $root
        $state.directory = Get-DirectoryId $incoming
        if ($step -eq 5) {
            Upgrade-Beta $state $incoming
            Confirm-Record $new $state.digest
            Confirm-Tree $root $new $state.digest
            Confirm-Tree $previous $old $before
            if (!(Test-Path (Join-Path $work 'committed.json'))) { throw 'Commit missing' }
            break
        }
        Save-Intent $state 'switching'
        if ($step -ge 1) { Move-Tree $root $previous }
        if ($step -ge 2) { Move-Tree $incoming $root }
        if ($step -eq 2) {
            [IO.File]::WriteAllText((Join-Path $root app), 'foreign')
            try { Invoke-Setup install; throw 'Moved foreign directory' }
            catch { if ($_.Exception.Message -ne 'Different installation') { throw } }
            if (!(Test-Path $previous) -or !(Test-Path $journal)) { throw 'Lost recovery state' }
            [IO.File]::WriteAllText((Join-Path $root app), $new)
        }
        if ($step -ge 3) { $record.DisplayVersion = $new }
        if ($step -ge 4) { $record.Inventory = $state.digest }
        try { Invoke-Setup install; throw 'Recovery missed' }
        catch { if ($_.Exception.Message -notlike 'Previous version restored*') { throw } }
        if (Test-Path $journal) { throw 'Intent remains' }
        Confirm-Record $old $before
        Confirm-Tree $root $old $before
        $expectedLink = if ($retargeted) { 'foreign' } else { 'owned' }
        if ([IO.File]::ReadAllText($links[0]) -ne $expectedLink) { throw 'Shortcut ownership lost' }
        if (@(Get-OwnedLinks $links[0]).Count -ne 1) { throw 'Missing or duplicate shortcut' }
        & node (Join-Path $root probe.mjs) $data read
        if ($LASTEXITCODE) { throw 'Restored app or draft unavailable' }
    }
    function Expect-Stop($why) {
        try { Get-UpgradeBase; throw 'Reinstall accepted' }
        catch { if ($_.Exception.Message -cne $why) { throw } }
    }
    Expect-Stop 'Already installed'
    $identity.version = $old
    Expect-Stop 'Newer version installed'
    $busy = $true
    Expect-Stop 'Application running'
    $busy = $false
    $identity.version = $new
    [IO.File]::WriteAllText((Join-Path $root 'next-test-files.json'), '{}')
    try { Get-UpgradeBase; throw 'ZIP accepted' }
    catch { if ($_.Exception.Message -ne 'File mismatch') { throw } }
  `);
  const result = spawnSync('pwsh', ['-NoProfile', '-File', join(root, 'check.ps1')], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('uninstall preserves a shortcut swapped after the ownership check', { skip: !ps }, () => {
  const registration = script('registration.ps1');
  const setup = script('setup-files.ps1');
  const root = mkdtempSync(join(tmpdir(), 'od-link-swap-'));
  const file = join(root, 'race.ps1');
  writeFileSync(file, `
    $ErrorActionPreference = 'Stop'
    function Set-Phase($phase) { $script:phase = $phase }
    ${setup.slice(setup.indexOf('function Get-SetupErrorCode'), setup.indexOf('trap {'))}
    ${setup.slice(setup.indexOf('function Invoke-SetupIO'), setup.indexOf('function Remove-Payload'))}
    $values = @{}
    $links = @(Join-Path $PSScriptRoot 'OpenDesign.lnk')
    $key = $runKey = Join-Path $PSScriptRoot 'missing'
    function Get-LinkCandidates($primary) { $primary }
    ${registration.slice(registration.indexOf('function Unregister-Beta'), registration.indexOf('function Set-BetaActivation'))}
    function Test-BetaLink($path) {
        $owned = [IO.File]::ReadAllText($path) -ceq 'owned'
        if ($owned -and $swap) {
            $script:attempted = $true
            try {
                [IO.File]::Move($path, "$path.old")
                [IO.File]::WriteAllText($path, 'foreign')
            } catch [IO.IOException] { $script:blocked = $true }
        }
        return $owned
    }
    ${process.platform === 'win32' ? "Add-Type -Path ./packaging/rehearsal/link.cs" : `
    # Unix allows rename while the read handle is held. Model the native
    # stamp comparison at the second open, using the actual file bytes.
    class SetupDirectory {
        static [string] LinkStamp([IO.Stream]$stream) { return (Get-FileHash -InputStream $stream).Hash }
    }
    function Remove-VerifiedFile($path, $stamp, $parent) {
        if ((Get-FileHash -LiteralPath $path).Hash -eq $stamp) { [IO.File]::Delete($path) }
    }`}
    [IO.File]::WriteAllText($links[0], 'owned')
    $swap = $true
    Unregister-Beta
    if (!$attempted) { throw 'No replacement attempted' }
    if (!$blocked -and (![IO.File]::Exists($links[0]) -or [IO.File]::ReadAllText($links[0]) -cne 'foreign')) {
        throw 'Removed the replacement'
    }
    if ($blocked -and (Test-Path $links[0])) { throw 'Failed to remove locked original' }
    $swap = $false
    # Force the second race too. Even a byte-identical replacement has a
    # different file ID while the original is still present under another name.
    if ($IsWindows) {
        $originalRemove = (Get-Command Remove-VerifiedFile).ScriptBlock
        function Remove-VerifiedFile($path, $stamp, $parent) {
            [IO.File]::Move($path, "$path.previous")
            [IO.File]::WriteAllText($path, 'owned')
            & $originalRemove $path $stamp $parent
        }
        [IO.File]::WriteAllText($links[0], 'owned')
        Unregister-Beta
        if (!(Test-Path $links[0]) -or !(Test-Path "$($links[0]).previous")) { throw 'File ID ignored' }
        Set-Item Function:Remove-VerifiedFile $originalRemove
    }
    [IO.File]::WriteAllText($links[0], 'owned')
    Unregister-Beta
    if (Test-Path $links[0]) { throw 'Owned shortcut remains' }
  `);
  const result = spawnSync('pwsh', ['-NoProfile', '-File', file], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});
