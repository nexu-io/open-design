import { runnerEnvironment } from './windows.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

test('only the beta.3+ main bundle declares the exact focus scheme', () => {
  const result = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['-B', '-c', `
from activation import declare
import plistlib, json, tempfile
from pathlib import Path
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    app = root / "Resources/app"
    (app / "distributions").mkdir(parents=True)
    helper = root / "Frameworks/Helper.app/Contents/Info.plist"
    helper.parent.mkdir(parents=True)
    helper.write_bytes(b"unchanged")
    plist = root / "Info.plist"
    original = plistlib.dumps({"CFBundleIdentifier": "io.open-design.desktop.next.test"})
    plist.write_bytes(original)
    def version(value):
        (app / "package.json").write_text(json.dumps({"name": "opendesign-next-test", "version": value}))
    for v in ["1.0.0-alpha.0", "1.0.0-beta.1", "1.0.0-beta.2"]:
        version(v)
        declare(root)
        assert plist.read_bytes() == original
    manifest = app / "distributions/opendesign.json"
    version("1.0.0-beta.3")
    for schemes in [["od"], ["opendesign-next", "openmotion"], []]:
        manifest.write_text(json.dumps({"protocols": schemes}))
        try: declare(root)
        except ValueError: pass
        else: raise AssertionError("foreign channel")
        assert plist.read_bytes() == original
    manifest.write_text(json.dumps({"protocols": ["opendesign-next"]}))
    for v in ["1.0.0-beta.3", "1.0.0-beta.10"]:
        version(v)
        plist.write_bytes(original)
        declare(root)
        types = plistlib.loads(plist.read_bytes())["CFBundleURLTypes"]
        assert len(types) == 1 and types[0]["CFBundleURLSchemes"] == ["opendesign-next"]
        assert helper.read_bytes() == b"unchanged"
        try: declare(root)
        except ValueError: pass
        else: raise AssertionError("overwrote existing declaration")
`], { cwd: import.meta.dirname, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

import { readFileSync } from 'node:fs';

const pwsh = spawnSync('pwsh', ['-Version']).status === 0;
test('per-user activation skips existing handlers and rolls back only owned values', { skip: !pwsh }, () => {
  const script = readFileSync(new URL('registration.ps1', import.meta.url), 'utf8');
  const activation = script.slice(script.indexOf('function Unregister-Beta'));
  // Use an in-memory registry even on Windows. Never load the real Setup entry.
  const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    $id = 'io.open-design.desktop.next.test'
    $name = 'OpenDesign Next Test'
    $root = 'C:\\Users\\Fixture User\\AppData\\Local\\Programs\\OpenDesign Next Test'
    $exe = "$root\\$name.exe"
    $identity = @{version='1.0.0-beta.3';fixture=$false}
    $recordData = @{InstallLocation=$root; DisplayVersion=$identity.version; Inventory='digest'}
    $db = @{}
    $protocol = 'HKCU:\\Software\\Classes\\opendesign-next'
    $leafPath = "$protocol\\shell\\open\\command"
    function Start-Transaction {
        $script:snapshot = @{}
        foreach ($k in $db.Keys) { $script:snapshot[$k] = $db[$k].Clone() }
    }
    function Get-Transaction { @{Status='Active'} }
    function Use-Transaction($TransactedScript, [switch]$UseTransaction) {
        if (!$UseTransaction) { throw "Transaction required" }
        & $TransactedScript
    }
    function Undo-Transaction { $script:db = $script:snapshot }
    function Complete-Transaction {}
    function Get-ItemProperty { $recordData }
    function Get-Digest { 'digest' }
    function Test-Path($LiteralPath) { $db.ContainsKey($LiteralPath) -or $LiteralPath -like $collision }
    function New-Item($Path) {
        if ($db.ContainsKey($Path)) { throw 'Unexpected overwrite' }
        $db[$Path] = @{}
    }
    function New-ItemProperty($LiteralPath, $Name, $Value) {
        if ($Name -eq $fail) { throw 'Simulated interrupted write' }
        if ($Name -eq '(default)') { $Name = '' }
        $db[$LiteralPath][$Name] = $Value
    }
    function Get-Item($LiteralPath) {
        $obj = [pscustomobject]@{ values=$db[$LiteralPath]; ValueCount=$db[$LiteralPath].Count
            SubKeyCount=@($db.Keys | Where-Object { $_.StartsWith("$LiteralPath\\") }).Count }
        $obj | Add-Member ScriptMethod GetValueNames { $this.values.Keys }
        $obj | Add-Member ScriptMethod GetValueKind { param($k) $kind }
        $obj | Add-Member ScriptMethod GetValue {
            param($k, $default, $options)
            $raw = $this.values[$k]
            if ($kind -eq 'ExpandString' -and $options -ne 'DoNotExpandEnvironmentNames') {
                return [Environment]::ExpandEnvironmentVariables($raw)
            }
            return $raw
        }
        $obj | Add-Member ScriptMethod OpenSubKey {
            param($subkey, $writable)
            if (!$writable -or $subkey -cne 'shell\\open\\command') { throw 'Wrong key' }
            $leaf = [pscustomobject]@{ values=$db[$leafPath] }
            $leaf | Add-Member ScriptMethod DeleteValue { param($k) $this.values.Remove($k) }
            $leaf | Add-Member ScriptMethod Close {}
            return $leaf
        }
        return $obj
    }
    function Remove-ItemProperty($LiteralPath, $Name) {
        # The Windows provider matches raw value names before translating display names.
        if (!$db[$LiteralPath].ContainsKey($Name)) { throw 'No such registry value' }
        $db[$LiteralPath].Remove($Name)
    }
    function Remove-Item($LiteralPath) {
        if ($db[$LiteralPath].Count) { throw 'Deletion of foreign value' }
        $db.Remove($LiteralPath)
    }
    ${activation}
    $kind = 'String'
    foreach ($collision in @('*UserChoice','Registry::*','HKLM:*',$protocol)) {
        Set-BetaActivation $false
        if ($db.Count) { throw 'Overrode existing handler' }
    }
    $collision = 'none'
    foreach ($fail in @('OpenDesignOwner','(default)','URL Protocol')) {
        Set-BetaActivation $false
        if ($db.Count) { throw "Partial write left behind at $fail" }
    }
    $fail = 'none'
    foreach ($version in '1.0.0-beta.1','1.0.0-beta.2','1.0.0-alpha.0') {
        $identity.version = $recordData.DisplayVersion = $version
        Set-BetaActivation $false
        if ($db.Count) { throw 'Registered an earlier package' }
    }
    $identity.version = $recordData.DisplayVersion = '1.0.0-beta.3'
    Set-BetaActivation $false
    $expected = '"' + $exe + '" -- "%1"'
    if ($db[$leafPath][''] -cne $expected -or $db[$protocol]['URL Protocol'] -cne '') { throw 'Missing command' }
    $env:OD_FIXTURE_COMMAND = $expected
    $kind = 'ExpandString'
    $db[$leafPath][''] = '%OD_FIXTURE_COMMAND%'
    Set-BetaActivation $true
    if (!$db.ContainsKey($leafPath) -or $db[$leafPath][''] -cne '%OD_FIXTURE_COMMAND%') { throw 'Removed expanded command' }
    $kind = 'String'
    $db[$leafPath][''] = 'foreign'
    Set-BetaActivation $true
    if ($db[$leafPath][''] -cne 'foreign') { throw 'Changed foreign command' }
    $db[$leafPath][''] = $expected
    $recordData.Inventory = 'other'
    Set-BetaActivation $true
    if (!$db.ContainsKey($leafPath)) { throw 'Ignored receipt mismatch' }
    $recordData.Inventory = 'digest'
    Set-BetaActivation $true
    if ($db.Count) { throw 'Owned registration remains' }
    Set-BetaActivation $false
    # beta.3 died after the command write, before enabling the scheme.
    $db[$protocol].Remove('URL Protocol')
    $identity.version = $recordData.DisplayVersion = '1.0.0-beta.4'
    Set-BetaActivation $false
    if (!$db[$protocol].ContainsKey('URL Protocol')) { throw 'Incomplete beta.3 upgrade' }
    $db[$protocol].Remove('URL Protocol')
    $db[$leafPath].Remove('')
    Set-BetaActivation $true
    if ($db.Count) { throw 'Partial uninstall not resumed' }
    Set-BetaActivation $false
    $db[$leafPath]['foreign'] = 'keep'
    Set-BetaActivation $true
    if ($db[$leafPath].ContainsKey('') -or $db[$leafPath]['foreign'] -cne 'keep') { throw 'Wrong command cleanup' }
    $db.Clear()
    Set-BetaActivation $false
    $db[$protocol]['extra'] = 'preserve'
    Set-BetaActivation $true
    if ($db.Count -ne 1 -or $db[$protocol]['extra'] -ne 'preserve') { throw 'Lost foreign value' }
    $links = @()
    $runKey = 'run'
    $key = 'uninstall'
    $env:OD_FIXTURE_EXE = $exe
    $values = @{UninstallString=$exe; QuietUninstallString="$exe /S"}
    $db[$runKey] = @{$id='%OD_FIXTURE_EXE%'}
    $db[$key] = @{UninstallString='%OD_FIXTURE_EXE%'; QuietUninstallString="$exe /S"}
    $kind = 'ExpandString'
    Unregister-Beta 'version' 'digest'
    if (!$db[$runKey].ContainsKey($id) -or $db[$key].Count -ne 2) { throw 'Removed foreign launch or uninstall command' }
  `], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

// Only the disposable Windows job touches a real HKCU hive. Kill the process
// after every write has run, immediately before the transaction commits.
test('Windows PowerShell rolls back killed protocol installation and removal', {
  skip: process.platform !== 'win32' || runnerEnvironment !== 'github-hosted',
}, () => {
  const source = readFileSync(new URL('registration.ps1', import.meta.url), 'utf8');
  const scheme = 'od-test-' + crypto.randomUUID();
  const activation = source.slice(source.indexOf('function Test-RegistryCommand')).replace("'opendesign-next'", "'" + scheme + "'");
  function run(command, killed = false) {
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
      $ErrorActionPreference = 'Stop'
      $id = 'io.open-design.desktop.next.test'
      $name = 'OpenDesign Next Test'
      $root = $env:RUNNER_TEMP
      $exe = Join-Path $root 'fixture.exe'
      $identity = @{version='1.0.0-beta.4';fixture=$false}
      $key = 'HKCU:\\Software\\Classes\\${scheme}'
      function Get-ItemProperty { @{InstallLocation=$root; DisplayVersion=$identity.version; Inventory='digest'} }
      function Get-Digest { 'digest' }
      ${activation}
      ${killed ? `function Complete-Transaction {
          [Console]::WriteLine('before commit')
          [Diagnostics.Process]::GetCurrentProcess().Kill()
      }` : ''}
      try { ${command} } finally {
        # Surface provider failures hidden by optional activation. Never print registry data.
        foreach ($failure in $Error) {
          [Console]::Error.WriteLine(('line {0}: {1} ({2})' -f $failure.InvocationInfo.ScriptLineNumber,
            $failure.Exception.GetType().Name, $(if ($failure.Exception.InnerException) { $failure.Exception.InnerException.GetType().Name })))
        }
      }
    `], { encoding: 'utf8', timeout: 30000 });
    if (killed) {
      assert.match(result.stdout, /before commit/, result.stderr);
      assert.notEqual(result.status, 0);
    } else assert.equal(result.status, 0, result.stderr);
  }
  const absent = "if (Test-Path $key) { throw 'Unexpected protocol' }";
  const present = `if ((Get-Item "$key\\shell\\open\\command").GetValue('') -cne ('"' + $exe + '" -- "%1"') -or
    (Get-Item $key).GetValue('URL Protocol') -cne '') { throw 'Incomplete protocol' }`;
  run(absent);
  run('Set-BetaActivation $false', true);
  run(absent + '\nSet-BetaActivation $false\n' + present);
  run('Set-BetaActivation $true', true);
  run(`${present}
    $path = "$key\\shell\\open\\command"
    $expected = '"' + $exe + '" -- "%1"'
    function Set-CommandValue($text, $kind) {
        $writable = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Software\\Classes\\${scheme}\\shell\\open\\command", $true)
        try { $writable.SetValue('', $text, $kind) }
        finally { $writable.Close() }
    }
    foreach ($raw in '"%RUNNER_TEMP%\\fixture.exe" -- "%1"', $expected) {
        $leaf = Get-Item -LiteralPath $path
        Set-CommandValue $raw ExpandString
        if ($leaf.GetValue('') -cne $expected) { throw 'Expected equivalent expanded command' }
        Set-BetaActivation $true
        $actual = Get-Item -LiteralPath $path
        if ($actual.GetValueKind('') -ne 'ExpandString' -or
            $actual.GetValue('', $null, 'DoNotExpandEnvironmentNames') -cne $raw) { throw 'Changed foreign command' }
    }
    Set-CommandValue $expected String
    Set-BetaActivation $true
    ${absent}`);
});
