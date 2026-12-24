$ErrorActionPreference = 'Stop'
$stage = Resolve-Path 'out/rehearsal/installer'
$root = Join-Path $env:LOCALAPPDATA 'Programs/Open Design Beta'
$vendors = Get-Content -Raw (Join-Path $stage vendors.json) | ConvertFrom-Json -AsHashtable
function Confirm-Signature([string]$Path, [string]$Relative) {
    $vendor = $Relative -and $vendors.ContainsKey($Relative)
    $timestamp = @(if (!$vendor) { '/tw' })
    & $env:SIGNTOOL verify /pa /all @timestamp $Path *> $null
    if ($LASTEXITCODE) { throw "Invalid signature or timestamp on $Path" }
    $sig = Get-AuthenticodeSignature -LiteralPath $Path
    if ($sig.Status -ne 'Valid') { throw "Untrusted file $Path" }
    if ($vendor) {
        if ((Get-FileHash -LiteralPath $Path).Hash -ne $vendors[$Relative]) { throw 'Vendor file changed' }
        & $env:SIGNTOOL verify /pa /all /tw $Path *> $null
        $result = $LASTEXITCODE
        if ($result -notin 0, 2) { throw "Vendor verification failed on $Relative" }
        if ($result -eq 2 -or !$sig.TimeStamperCertificate) {
            Write-Warning "Review vendor timestamp before use: $Relative"
        }
        return
    }
    if (!$sig.TimeStamperCertificate) { throw "Missing timestamp on $Path" }
    $cert = $sig.SignerCertificate
    $tsa = @($sig.TimeStamperCertificate.IssuerName.EnumerateRelativeDistinguishedNames() |
        Where-Object { !$_.HasMultipleElements -and $_.GetSingleElementType().Value -eq '2.5.4.10' } |
        ForEach-Object { $_.GetSingleElementValue() })
    if ($cert.Issuer -notlike '*Certum*' -or
        $cert.GetNameInfo('SimpleName', $false) -cne $env:WINDOWS_PUBLISHER -or
        ($script:thumbprint -and $script:thumbprint -ne $cert.Thumbprint) -or
        $tsa.Count -ne 1 -or $tsa[0] -cnotin 'Asseco Data Systems S.A.', 'DigiCert, Inc.', 'Sectigo Limited') {
        throw "Unexpected Certum publisher or timestamp issuer on $Path"
    }
    $script:thumbprint = $cert.Thumbprint
}
$setup = Join-Path $stage 'Open-Design-Beta-Setup.exe'
Confirm-Signature $setup
if (Test-Path -LiteralPath $root) { throw 'Expected a clean install' }
if ((Start-Process $setup -ArgumentList '/S' -PassThru -Wait).ExitCode) { throw 'Installation failed' }
$uninstall = Join-Path $root 'Uninstall Open Design Beta.exe'
Confirm-Signature $uninstall
Confirm-Signature (Join-Path $root 'Open Design Beta.exe')
Get-ChildItem -LiteralPath $root -File -Recurse -Force |
    Where-Object { $_.Extension -in '.exe', '.dll' } |
    ForEach-Object { Confirm-Signature $_.FullName ([IO.Path]::GetRelativePath($root, $_.FullName)) }
if ((Start-Process $uninstall -ArgumentList '/S' -PassThru -Wait).ExitCode -or (Test-Path -LiteralPath $root)) {
    throw 'Uninstall failed'
}
# A vendor timestamp warning must not become the GitHub shell exit status.
exit 0
