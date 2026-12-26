import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { unlinkSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { appId, internalName, packageName } from '../../apps/desktop/src/next-identity.ts';
import { inventory } from '../internal/inventory.mjs';
import { runnerEnvironment, prepare, build, setup, uninstall, main } from './windows.mjs';

function fixture(version = '1.0.0-beta.17') {
  const stage = mkdtempSync(join(tmpdir(), 'od-registration-用户 空格-'));
  const payload = join(stage, 'payload');
  mkdirSync(join(payload, 'resources/app'), { recursive: true });
  writeFileSync(join(payload, main), Buffer.alloc(1048577, 7));
  const metadata = join(payload, 'resources/app/package.json');
  const pkg = { name: packageName, productName: internalName, version };
  writeFileSync(metadata, JSON.stringify(pkg));
  writeFileSync(join(stage, 'files.json'), JSON.stringify(inventory(payload)));
  const compile = () => prepare(stage, 'compiler', (tool, args) => {
    if (tool.endsWith('csc.exe')) {
      if (process.platform === 'win32') return spawnSync(tool, args, { cwd: stage });
      writeFileSync(join(stage, 'link.dll'), 'MZfixture');
    } else if (tool !== 'compiler') writeFileSync(join(stage, uninstall), 'uninstaller');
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
  assert.equal(identity.display, 'OpenDesign');
  for (const change of [{ version: 'unknown' }, { productName: 'OpenDesign' }, { name: 'foreign' }]) {
    writeFileSync(metadata, JSON.stringify({ ...pkg, ...change }));
    assert.throws(compile, /package identity/);
  }
});

test('reject extra, missing, replaced or mismatched setup binaries before signing', () => {
  for (const change of ['extra', 'elf', 'missing', 'replace', 'source', 'output']) {
    const { stage, compile } = fixture();
    compile();
    const dll = join(stage, 'link.dll');
    if (change === 'extra') writeFileSync(join(stage, 'extra.dat'), 'MZextra');
    if (change === 'elf') writeFileSync(join(stage, 'extra.bin'), Buffer.from('7f454c46', 'hex'));
    if (change === 'missing') unlinkSync(dll);
    if (change === 'replace') writeFileSync(dll, 'MZreplacement');
    if (change === 'source') writeFileSync(join(stage, 'link.cs'), 'different source');
    if (change === 'output') {
      const path = join(stage, 'identity.json');
      const identity = JSON.parse(readFileSync(path));
      identity.helper.output = 'other.dll';
      writeFileSync(path, JSON.stringify(identity));
    }
    assert.throws(() => build(stage, {}, () => assert.fail('reached signer')), /setup (binary|helper)|ENOENT/);
  }
});

const ps = spawnSync('pwsh', ['-Version']).status === 0;
// Exercise the actual handle implementation on Windows. Other hosts can
// still check which paths and digests the transaction passes to it.
const removal = process.platform === 'win32' ? 'Add-Type -Path (Join-Path $stage "link.cs")' : `
    function Remove-VerifiedFile($path, $expected) {
        if (!(Test-Path -LiteralPath $path)) { return $true }
        if ((Get-Digest $path) -ine $expected) { return $false }
        [IO.File]::Delete($path)
        return $true
    }
`;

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
    function Get-DirectoryId($dir) { Confirm-Directory $dir; return 'fixture' }
    function Get-ItemPropertyValue { Get-Digest $receipt }
    function Set-Phase($phase) { if ($phase -eq $stop) { throw 'Interrupted' } }
    $entries = @($identity.files) + "Uninstall $name.exe" + $identity.receipt
    $links = @('collision.lnk')
    $key = 'fixture-key'
    function Register-Beta {}
    function Set-BetaActivation {}
    function Unregister-Beta {
        # The receipt passed preflight. Replace it during registry cleanup.
        if ($swap) { [IO.File]::WriteAllText($receipt, 'replacement') }
    }
    ${functions}
    ${removal}
    New-Item collision.lnk,fixture-key | Out-Null
    try { Invoke-Setup install; throw 'Missed collision' } catch { if ($_.Exception.Message -ne 'Registration exists') { throw } }
    Remove-Item fixture-key
    $stop = 'extracting'
    try { Invoke-Setup install; throw 'Missed extraction stop' } catch { if ($_.Exception.Message -ne 'Interrupted') { throw } }
    if (!(Test-Path $journal)) { throw 'Missing extraction record' }
    foreach ($stop in 'prepared','promoted','verified') {
        try { Invoke-Setup install; throw 'Missed interruption' } catch { if ($_.Exception.Message -ne 'Interrupted') { throw } }
        if (!(Test-Path $journal)) { throw 'No durable intent' }
    }
    $stop = ''
    Invoke-Setup install
    if ((Get-FileHash (Join-Path $root "$name.exe")).Hash -ne (Get-FileHash "payload/$name.exe").Hash) { throw 'Bad extraction' }
    $Source = Join-Path $stage "Uninstall $name.exe"
    foreach ($stop in 'unregister','unregistered','receipt-removed','uninstaller-removed') {
        try { Invoke-Setup uninstall; throw 'Missed removal stop' } catch { if ($_.Exception.Message -ne 'Interrupted') { throw } }
        if (!(Test-Path $journal)) { throw 'Missing removal record' }
    }
    $stop = ''
    $Source = Join-Path $stage 'OpenDesign-Setup.exe'
    Invoke-Setup install
    if (Test-Path $journal) { throw 'Stale transaction' }
    $Source = Join-Path $stage "Uninstall $name.exe"
    New-Item installed/keep | Out-Null
    Set-Content installed/resources/app/package.json 'foreign'
    $swap = $true
    $original = [IO.File]::ReadAllBytes($receipt)
    try { Invoke-Setup uninstall; throw 'Deleted replacement' }
    catch { if ($_.Exception.Message -ne 'Changed metadata') { throw } }
    if ([IO.File]::ReadAllText($receipt) -cne 'replacement') { throw 'Lost replacement' }
    Write-Output "preserved replacement"
    [IO.File]::WriteAllBytes($receipt, $original)
    $swap = $false
    Invoke-Setup uninstall
  `], { cwd: stage, encoding: 'utf8' });
  assert.equal(result.status, 10, result.stderr);
  assert.match(result.stdout, /preserved replacement/);
  assert.deepEqual(Object.keys(inventory(join(stage, 'installed'))), ['keep', 'resources/app/package.json']);
  assert.ok(inventory(payload)[main]);
});

test('every interrupted Setup state accepts install A, install B or uninstall', { skip: !ps }, () => {
  const a = fixture('1.0.0-beta.3');
  const b = fixture('1.0.0-beta.4');
  // The newer uninstaller cannot use its own file list to finish an old removal.
  writeFileSync(join(a.payload, 'resources/only-in-A'), 'previous');
  for (const item of [a, b]) {
    writeFileSync(join(item.stage, 'files.json'), JSON.stringify(inventory(item.payload)));
    item.compile();
    build(item.stage, {}, () => {});
  }
  const setupScript = readFileSync(join(a.stage, 'setup-files.ps1'), 'utf8');
  const functions = setupScript.slice(setupScript.indexOf('function Confirm-Directory'), setupScript.indexOf('$mutex ='));
  // Use real payloads, journals, renames and receipts. Substitute platform trust,
  // directory IDs, HKCU and shortcuts. The Windows job checks those separately.
  const script = join(a.stage, 'matrix.ps1');
  writeFileSync(script, `
    param($other)
    $ErrorActionPreference = 'Stop'
    $builds = @{ A = $PSScriptRoot; B = $other }
    $id = 'matrix'
    $stage = $programs = $PSScriptRoot
    $name = '${internalName}'
    $links = @()
    . "$PSScriptRoot/transaction.ps1"
    ${functions}
    ${removal}
    function Get-DirectoryId($dir) { Confirm-Directory $dir; return 'fixture' }
    function Confirm-Publisher {}
    function Add-MissingPublisher {}
    function Confirm-Stopped {}
    function Repair-Links {}
    function Confirm-Tree($dir, $version, $digest) {
        Confirm-Files $dir $digest
        $pkg = Get-Content -Raw (Join-Path $dir 'resources/app/package.json') | ConvertFrom-Json
        if ($pkg.version -cne $version) { throw 'Wrong payload version' }
    }
    function Get-ItemProperty { return $registry }
    function Get-ItemPropertyValue { return $registry.Inventory }
    function Set-ItemProperty($LiteralPath, $Name, $Value) { $registry[$Name] = $Value }
    function Register-Beta($version, $digest) {
        [IO.File]::WriteAllText($key, 'registered')
        $registry.DisplayVersion = $version
        Set-Phase 'registration'
        $registry.Inventory = $digest
    }
    function Unregister-Beta { [IO.File]::Delete($key); $registry.Clear() }
    function Confirm-Record($version, $digest) {
        if ($registry.DisplayVersion -cne $version -or $registry.Inventory -ne $digest) { throw 'Stale registration' }
    }
    function Set-Phase($phase) { if ($phase -eq $stop) { throw 'Interrupted' } }
    function Run-Package($package, $stop = '') {
        $script:preservedFiles = $null
        $stage = $builds.A
        if ($package -eq 'B') { $stage = $builds.B }
        $identity = Get-Content -Raw (Join-Path $stage identity.json) | ConvertFrom-Json
        $identity.fixture = $false
        $entries = @($identity.files) + "Uninstall $name.exe" + $identity.receipt
        if ($package -eq 'remove') {
            $Source = Join-Path $stage "Uninstall $name.exe"
            Invoke-Setup uninstall
        } else {
            $Source = Join-Path $stage 'OpenDesign-Setup.exe'
            Invoke-Setup install
        }
    }
    function Initialize-Scenario($scenario) {
        $programs = Join-Path $PSScriptRoot $scenario
        [void][IO.Directory]::CreateDirectory($programs)
        $journal = Join-Path $programs ".$id.pending"
        $root = Join-Path $programs installed
        $key = Join-Path $programs key
        $receipt = Join-Path $root 'next-beta-files.json'
        $uninstall = Join-Path $root "Uninstall $name.exe"
        $registry = @{}
    }
    function Stop-Package($package, $point) {
        try { Run-Package $package $point; throw 'Missed interruption' }
        catch { if ($_.Exception.Message -ne 'Interrupted') { throw } }
    }
    # Interrupted package, interruption point, durable phase.
    $rows = @(
        'A extracting extracting', 'A prepared prepared', 'A promoted prepared', 'A verified prepared',
        'B extracting extracting', 'B switching switching',
        'A extracting extracting lost', 'A prepared prepared lost', 'B extracting extracting lost',
        'remove removing removing', 'remove payload-removed removing', 'remove unregister unregister',
        'remove unregistered unregister', 'remove receipt-removed unregister', 'remove uninstaller-removed unregister'
    )
    foreach ($row in $rows) {
        $from, $point, $expected, $lost = $row.Split(' ')
        foreach ($next in 'A','B','remove') {
            Write-Output "$row -> $next"
            . Initialize-Scenario "$from-$point-$next-$lost"
            if ($from -ne 'A') { Run-Package A }
            Stop-Package $from $point
            $saved = Get-Content -Raw $journal | ConvertFrom-Json
            if ($saved.phase -cne $expected) { throw 'Wrong phase' }
            if ($lost) { [IO.Directory]::Move((Get-Incoming $saved), (Join-Path $programs 'away')) }
            try { Run-Package $next }
            catch {
                if ($expected -eq 'switching' -and $next -ne 'remove' -and
                    $_.Exception.Message -like 'Previous version restored*') {
                    Confirm-Record '1.0.0-beta.3' (Get-Digest $receipt)
                    if ($next -eq 'B') { Run-Package B }
                } elseif ($from -ne 'B' -or $next -ne 'A' -or $_.Exception.Message -ne 'Already installed') {
                    throw
                }
            }
            if (Test-Path $journal) { throw 'Stale journal' }
            if ($next -eq 'remove') {
                if ((Test-Path $root) -or $registry.Count) { throw 'Removal incomplete' }
                Run-Package B
            }
            $version = if ($next -eq 'A') { '1.0.0-beta.3' } else { '1.0.0-beta.4' }
            Confirm-Record $version (Get-Digest $receipt)
            $identity = Get-Content -Raw (Join-Path $builds.A identity.json) | ConvertFrom-Json
            Confirm-Tree $root $version $registry.Inventory
        }
    }
    # Reproduce the review fixture with real renames, receipts and directory IDs.
    if (!$IsWindows) {
        function Get-DirectoryId($dir) {
            Confirm-Directory $dir
            if ($IsMacOS) { return (& stat -f '%d:%i' $dir) }
            return (& stat -c '%d:%i' -- $dir)
        }
        function Move-Leftovers($saved, $expected) {
            if ((Get-DirectoryId $root) -cne $expected) { throw 'Changed original' }
            [IO.Directory]::Move($root, $saved)
        }
    } else { function Get-DirectoryId($dir) { [SetupDirectory]::Identity($dir) } }
    # Taking a whole saved folder away must not block recovery at any boundary.
    foreach ($point in 'preserved','promoted','registration','verified') {
        foreach ($next in 'A','B','remove','interrupt') {
            . Initialize-Scenario "taken-$point-$next"
            [void][IO.Directory]::CreateDirectory($root)
            [IO.File]::WriteAllText((Join-Path $root notes.txt), 'mine')
            Stop-Package A $point
            $intent = Get-Content -Raw $journal | ConvertFrom-Json
            $away = Join-Path $programs documents
            [IO.Directory]::Move((Join-Path $programs $intent.savedName), $away)
            if ($next -eq 'interrupt') {
                Stop-Package A 'verified'
                if ($script:preservedFiles -or (Get-Content -Raw $journal | ConvertFrom-Json).savedLocation -cne 'unconfirmed') {
                    throw 'Stale saved location on interruption'
                }
                Run-Package A
            } else { Run-Package $next }
            $history = Get-Content -Raw (Join-Path $programs ".$id.$($intent.id).saved.json") | ConvertFrom-Json
            if ($script:preservedFiles -or (Test-Path $journal) -or $history.savedName -cne $intent.savedName -or
                $history.savedLocation -cne 'unconfirmed' -or (Get-DirectoryId $away) -cne $intent.leftovers -or
                (Get-Content (Join-Path $away notes.txt)) -cne 'mine') { throw "Relocation failed $point $next" }
            if ($next -eq 'remove') {
                if ((Test-Path $root) -or (Test-Path $key)) { throw 'Removal blocked' }
            } else {
                $version = if ($next -eq 'B') { '1.0.0-beta.4' } else { '1.0.0-beta.3' }
                Confirm-Record $version (Get-Digest $receipt)
                Confirm-Tree $root $version $registry.Inventory
            }
        }
    }
    foreach ($case in 'prepared','preserved','registration','replace-original','replace-saved','conflict','link') {
        . Initialize-Scenario $case
        [void][IO.Directory]::CreateDirectory($root)
        [IO.File]::WriteAllText((Join-Path $root notes.txt), 'A')
        $original = Get-DirectoryId $root
        $point = if ($case -eq 'replace-saved') { 'preserved' } elseif ($case -eq 'registration') { $case }
                 elseif ($case -eq 'preserved') { $case } else { 'prepared' }
        Stop-Package A $point
        $intent = Get-Content -Raw $journal | ConvertFrom-Json
        $leaf = "$name - Saved files $($intent.id)"
        if ($intent.savedName -cne $leaf -or $intent.leftovers -cne $original) { throw 'No saved mapping' }
        if ($point -ne 'prepared' -and $script:preservedFiles -cne $leaf) { throw 'Missing failure notice' }
        if ($case -ne 'registration') { [IO.Directory]::Move((Get-Incoming $intent), (Join-Path $programs away)) }
        if ($case -like 'replace-*' -or $case -in 'conflict','link') {
            $changed = if ($case -eq 'replace-saved') { Join-Path $programs $leaf } else { $root }
            if ($case -eq 'link') {
                New-Item -ItemType $(if ($IsWindows) { 'Junction' } else { 'SymbolicLink' }) -Path (Join-Path $root link) -Target (Join-Path $programs away) | Out-Null
            } elseif ($case -eq 'conflict') { [IO.File]::WriteAllText((Join-Path $root "$name.exe"), 'other') }
            else {
                [IO.Directory]::Move($changed, (Join-Path $programs original))
                [void][IO.Directory]::CreateDirectory($changed)
                [IO.File]::WriteAllText((Join-Path $changed notes.txt), 'B')
            }
            try { Run-Package A; throw 'Accepted changed tree' }
            catch { if ($_.Exception.Message -notin 'Unexpected link','Unowned installation files','Different saved directory','Different installation') { throw } }
            if (!(Test-Path $journal) -or (Test-Path $key)) { throw 'Unsafe recovery' }
            continue
        }
        Run-Package B
        $first = $script:preservedFiles
        if (!$first -or ($case -ne 'prepared' -and $first -cne $leaf) -or (Test-Path $journal) -or
            (Get-DirectoryId (Join-Path $programs $first)) -cne $original) { throw 'Lost personal tree' }
        Confirm-Record '1.0.0-beta.4' (Get-Digest $receipt)
        Run-Package remove
        [void][IO.Directory]::CreateDirectory($root)
        [IO.File]::WriteAllText((Join-Path $root notes.txt), 'B')
        Run-Package A
        if ($first -ceq $script:preservedFiles -or (Get-Content (Join-Path $programs "$first/notes.txt")) -cne 'A' -or
            (Get-Content (Join-Path $programs "$script:preservedFiles/notes.txt")) -cne 'B' -or
            @(Get-ChildItem -Force $programs -Filter '*.saved.json').Count -ne 2) { throw 'Missing individual receipts' }
    }
  `);
  const result = spawnSync('pwsh', ['-NoProfile', '-File', script, b.stage], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.stdout.match(/ -> /g)?.length, 45);
});

const nsis = readFileSync(new URL('beta.nsi', import.meta.url), 'utf8');
test('the shared installer and uninstaller probe respects the first configured policy', { skip: !ps }, () => {
  const probe = nsis.match(/-Command "([^"]*Get-ExecutionPolicy[^"]*)"/)[1].replaceAll('$$', '$');
  for (const [policies, status] of [
    ['Undefined Undefined Undefined RemoteSigned AllSigned', 0],
    ['RemoteSigned Undefined Undefined Restricted Undefined', 0],
    ['Undefined AllSigned RemoteSigned Undefined Undefined', 1260],
    ['Undefined Undefined Restricted RemoteSigned Undefined', 1260],
    ['Undefined Undefined Undefined Undefined Undefined', 0],
  ]) {
    const result = spawnSync('pwsh', ['-NoProfile', '-Command', `
      function Get-ExecutionPolicy { '${policies}'.Split(' ') | ForEach-Object { [pscustomobject]@{ ExecutionPolicy = $_ } } }
      ${probe}
    `], { encoding: 'utf8' });
    assert.equal(result.status, process.platform === 'win32' ? status : status % 256, policies + result.stderr);
  }
});

test('Setup reports failure in the install section and exits without a Completed page', () => {
  assert.match(nsis, /SendMessage \$HWNDPARENT .*\$\(NotInstalled\)/);
  assert.match(nsis, /MessageBox MB_ICONSTOP\|MB_OK .*\$Failure" \/SD IDOK\s+Quit/);
  assert.doesNotMatch(nsis, /Page custom ShowFailure/);
  assert.doesNotMatch(nsis, /MessageBox .*\$1/);
  for (const id of ['NotInstalled', 'Conflict', 'Preserved', 'MissingFolder', 'LongTemp', 'Busy', 'AlreadyInstalled', 'NewerInstalled', 'Running']) {
    for (const language of ['ENGLISH', 'SIMPCHINESE']) assert.ok(nsis.includes('LangString ' + id + ' ${LANG_' + language + '}'));
  }
});

test('silent setup uses the same path-free guidance as interactive setup', () => {
  const script = readFileSync(new URL('setup-files.ps1', import.meta.url), 'utf8');
  for (const id of ['Failed', 'SavedChanged', 'LongTemp', 'LongTarget', 'SourceBusy', 'Busy', 'RemoveFailed', 'Running', 'NewerInstalled', 'Conflict', 'Restored']) {
    const line = nsis.split('\n').find(row => row.startsWith('LangString ' + id + ' ${LANG_ENGLISH}'));
    const hint = line.split('"')[1];
    assert.doesNotMatch(hint, /[$\\]/);
    assert.ok(script.includes(hint), id);
  }
});

test('interactive removal explains the retained profile before starting', () => {
  assert.match(nsis, /Function un.onInit[\s\S]*MB_DEFBUTTON2[\s\S]*Abort[\s\S]*FunctionEnd/);
  assert.match(nsis, /projects and settings.*\$APPDATA\\\$\{INTERNAL\}/);
  assert.match(nsis, /项目和设置.*\$APPDATA\\\$\{INTERNAL\}/);
});

test('only signed registrations include the verified publisher and older records remain valid', { skip: !ps }, () => {
  const source = readFileSync(new URL('registration.ps1', import.meta.url), 'utf8');
  const publisher = JSON.parse(readFileSync(new URL('public.json', import.meta.url))).windowsPublisher;
  assert.equal(publisher, '上海智启心源人工智能科技有限公司');
  const result = spawnSync('pwsh', ['-NoProfile', '-Command', `
    $ErrorActionPreference = 'Stop'
    function Get-ItemProperty { return $record }
    function New-ItemProperty($LiteralPath, $Name, $Value) { $record.Add($Name, $Value) }
    ${source.slice(source.indexOf('function Confirm-Record'), source.indexOf('function Confirm-Registration'))}
    foreach ($fixture in $true, $false) {
        $identity = @{ fixture = $fixture; publisher = '${publisher}' }
        ${source.slice(source.indexOf('$values ='), source.indexOf('$helper ='))}
        if ($values.Contains('Publisher') -eq $fixture) { throw 'Wrong fixture attribution' }
        $record = @{} + $values
        $record.Remove('Publisher')
        $record.DisplayVersion = 'old'
        $record.Inventory = 'hash'
        Confirm-Record old hash
        Add-MissingPublisher
        if ($fixture -and $record.Contains('Publisher')) { throw 'Unsigned publisher' }
        if (!$fixture -and $record.Publisher -cne $identity.publisher) { throw 'Publisher not repaired' }
        if (!$fixture) {
            $record.Publisher = 'Other'
            try { Confirm-Record old hash; throw 'Wrong publisher accepted' }
            catch { if ($_.Exception.Message -ne 'Unexpected uninstall registration') { throw } }
        }
    }
    exit 0
  `], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('uninstall and retry retain a junction desktop shortcut and finish cleanup', {
  skip: process.platform !== 'win32' || runnerEnvironment !== 'github-hosted',
}, () => {
  const { stage, compile } = fixture();
  compile();
  build(stage, {}, () => {});
  const registration = readFileSync(join(stage, 'registration.ps1'), 'utf8');
  const setupScript = readFileSync(join(stage, 'setup-files.ps1'), 'utf8');
  // Redirect the fixture's known folders and HKCU key only. Keep the real
  // shortcut, registration, inventory and recovery functions.
  const file = join(stage, 'junction.ps1');
  writeFileSync(file, `
    $ErrorActionPreference = 'Stop'
    $env:PSModulePath = Join-Path $PSHOME Modules
    $stage = $PSScriptRoot
    $programs = (New-Item -ItemType Directory (Join-Path $stage ([char]::ConvertFromUtf32(0x1f680)))).FullName
    $identity = Get-Content -Raw (Join-Path $stage identity.json) | ConvertFrom-Json
    $id = 'od-test-' + [guid]::NewGuid()
    $name = $identity.internalName
    $root = Join-Path $programs $name
    $exe = Join-Path $root "$name.exe"
    $uninstall = Join-Path $root "Uninstall $name.exe"
    $key = "HKCU:\\Software\\$id"
    $runKey = "$key\\Run"
    $company = Join-Path $stage ('OneDrive - ' + [char]0x516c + [char]0x53f8)
    $start = New-Item -ItemType Directory -Path (Join-Path $company Start) -Force
    $target = New-Item -ItemType Directory -Path (Join-Path $stage Redirected)
    $desktop = Join-Path $company Desktop
    New-Item -ItemType Junction -Path $desktop -Target $target.FullName | Out-Null
    function Get-TestLinks {
        ${registration.slice(registration.indexOf('$links ='), registration.indexOf('$receipt ='))
          .replace('([Environment]::GetFolderPath($folder))', '$folders[$folder]')}
        $links
    }
    $folders = @{ Programs = $start.FullName; DesktopDirectory = $desktop }
    $links = @(Get-TestLinks)
    ${registration.slice(registration.indexOf('$receipt ='))}
    . (Join-Path $stage transaction.ps1)
    ${setupScript.slice(setupScript.indexOf('function Get-SetupErrorCode'), setupScript.indexOf('trap {'))}
    ${setupScript.slice(setupScript.indexOf('$entries ='), setupScript.indexOf('$mutex ='))}
    $both = $folders
    foreach ($folders in @(@{ Programs = $start.FullName }, @{ DesktopDirectory = $start.FullName }, @{})) {
        $links = @(Get-TestLinks)
        if ($links.Count -ne $folders.Count) { throw 'Missing known folder' }
        $Source = Join-Path $stage 'OpenDesign-Setup.exe'
        Invoke-Setup install
        Confirm-Registration
        $Source = Join-Path $stage "Uninstall $name.exe"
        Invoke-Setup uninstall
        if ((Test-Path $key) -or (Test-Path $root) -or (Test-Path $journal) -or
            (Get-ChildItem $start.FullName)) { throw 'Optional shortcut cleanup' }
    }
    $folders = $both
    $links = @(Get-TestLinks)
    $Source = Join-Path $stage 'OpenDesign-Setup.exe'
    Invoke-Setup install
    Confirm-Registration
    $before = (Get-FileHash -LiteralPath $links[1]).Hash
    $Source = Join-Path $stage "Uninstall $name.exe"
    # Replay the durable unregister phase after a stop just before metadata deletion.
    function Set-Phase($phase) { if ($phase -eq 'unregistered' -and $stop) { throw 'Interrupted' } }
    $stop = $true
    try { Invoke-Setup uninstall; throw 'Missed stop' }
    catch { if ($_.Exception.Message -ne 'Interrupted') { throw } }
    if ((Test-Path $key) -or (Test-Path $exe) -or (Test-Path $links[0]) -or !(Test-Path $journal)) {
        throw 'Unregister incomplete'
    }
    $stop = $false
    $warnings = @(Invoke-Setup uninstall 3>&1 | Where-Object { $_ -is [Management.Automation.WarningRecord] })
    if (!$warnings.Count) { throw 'Missing shortcut warning' }
    if ((Test-Path $journal) -or (Test-Path $root) -or (Test-Path $key) -or
        (Get-FileHash -LiteralPath $links[1]).Hash -cne $before) { throw 'Incorrect junction cleanup' }
  `);
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', file], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});
