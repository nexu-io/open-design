param([switch]$CompilerOnly)
$ErrorActionPreference = 'Stop'
$archive = Join-Path $env:RUNNER_TEMP nsis.zip
curl.exe -fL --retry 3 --silent --show-error -o $archive 'https://downloads.sourceforge.net/project/nsis/NSIS%203/3.11/nsis-3.11.zip'
if ($LASTEXITCODE -ne 0) { throw 'NSIS download failed' }
if ((Get-FileHash -Algorithm SHA256 $archive).Hash -ne 'c7d27f780ddb6cffb4730138cd1591e841f4b7edb155856901cdf5f214394fa1') {
    throw 'Unexpected NSIS digest'
}
Expand-Archive $archive (Join-Path $env:RUNNER_TEMP nsis)
$compiler = Join-Path $env:RUNNER_TEMP 'nsis/nsis-3.11/makensis.exe'
"compiler=$compiler" >> $env:GITHUB_OUTPUT

if ($CompilerOnly) { return }
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or !$IsWindows -or
    $env:WINDOWS_SIGNER -cne 'ssign' -or !$env:WINDOWS_PUBLISHER.Trim() -or
    $env:WINDOWS_PUBLISHER -match '[*?]|^\s*CN=') { throw 'Invalid Windows signing configuration' }

# OpenTV scripts/windows-signing/signing.json, ssign v0.1.12
$zip = Join-Path $env:RUNNER_TEMP ssign.zip
Invoke-WebRequest 'https://github.com/Le-Syl21/ssign/releases/download/v0.1.12/ssign-windows-x86_64.zip' -OutFile $zip
if ((Get-FileHash -Algorithm SHA256 $zip).Hash -ne '3f0b435fc705d3ab9009633abb7ea08f8975decafcf36d704c0f0a12efc461e7') {
    throw 'Unexpected ssign digest'
}
Expand-Archive $zip (Join-Path $env:RUNNER_TEMP tools)
$verifier = "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.0.26100.0\x64\signtool.exe"
$sig = Get-AuthenticodeSignature -LiteralPath $verifier
if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.GetNameInfo('SimpleName', $false) -ne 'Microsoft Corporation') {
    throw 'Invalid Windows SDK SignTool'
}
"signTool=$verifier" >> $env:GITHUB_OUTPUT
# ssign caches a bearer token under XDG_RUNTIME_DIR. Restrict inheritance first.
$name = 'od-sign-' + [guid]::NewGuid().ToString('N')
$dir = New-Item -ItemType Directory -Path (Join-Path $env:RUNNER_TEMP $name)
"session=$name" >> $env:GITHUB_OUTPUT
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = [Security.AccessControl.DirectorySecurity]::new()
$acl.SetAccessRuleProtection($true, $false)
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
    $sid, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
Set-Acl -LiteralPath $dir.FullName -AclObject $acl
$actual = Get-Acl -LiteralPath $dir.FullName
$rules = $actual.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
if (!$actual.AreAccessRulesProtected -or $rules.Count -ne 1 -or $rules[0].IdentityReference -ne $sid) {
    throw 'Failed to restrict signing session'
}
