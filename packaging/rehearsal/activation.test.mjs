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
  const activation = script.slice(script.indexOf('function Set-BetaActivation'));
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
        $obj | Add-Member ScriptMethod GetValue { param($k) $this.values[$k] }
        return $obj
    }
    function Remove-ItemProperty($LiteralPath, $Name) {
        if ($Name -eq '(default)') { $Name = '' }
        $db[$LiteralPath].Remove($Name)
    }
    function Remove-Item($LiteralPath) {
        if ($db[$LiteralPath].Count) { throw 'Deletion of foreign value' }
        $db.Remove($LiteralPath)
    }
    ${activation}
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
    $db[$protocol]['extra'] = 'preserve'
    Set-BetaActivation $true
    if ($db.Count -ne 1 -or $db[$protocol]['extra'] -ne 'preserve') { throw 'Lost foreign value' }
  `], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});
