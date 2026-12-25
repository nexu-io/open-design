$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'inventory.ps1')
. (Join-Path $PSScriptRoot 'publisher.ps1')
$stage = Resolve-Path 'out/rehearsal/installer'
$identity = Get-Content -Raw (Join-Path $stage identity.json) | ConvertFrom-Json
$root = Join-Path $env:LOCALAPPDATA "Programs/$($identity.internalName)"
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
        $vendorCert = $sig.SignerCertificate
        Write-Host "Vendor $Relative subject=$($vendorCert.Subject) issuer=$($vendorCert.Issuer) thumbprint=$($vendorCert.Thumbprint)"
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
    Confirm-Publisher ($cert.GetNameInfo('SimpleName', $false)) $env:WINDOWS_PUBLISHER
    $tsa = @($sig.TimeStamperCertificate.IssuerName.EnumerateRelativeDistinguishedNames() |
        Where-Object { !$_.HasMultipleElements -and $_.GetSingleElementType().Value -eq '2.5.4.10' } |
        ForEach-Object { $_.GetSingleElementValue() })
    if ($cert.Issuer -notlike '*Certum*' -or
        ($script:thumbprint -and $script:thumbprint -ne $cert.Thumbprint) -or
        $tsa.Count -ne 1 -or $tsa[0] -cnotin 'Asseco Data Systems S.A.', 'DigiCert, Inc.', 'Sectigo Limited') {
        throw "Unexpected Certum publisher or timestamp issuer on $Path"
    }
    $script:thumbprint = $cert.Thumbprint
}
$setup = Join-Path $stage 'OpenDesign-Setup.exe'
Confirm-Signature $setup
if (Test-Path -LiteralPath $root) { throw 'Expected a clean install' }
if ((Start-Process $setup -ArgumentList '/S' -PassThru -Wait).ExitCode) { throw 'Installation failed' }
$uninstall = Join-Path $root "Uninstall $($identity.internalName).exe"
Confirm-Signature $uninstall
Confirm-Signature (Join-Path $root "$($identity.internalName).exe")
Confirm-Inventory $stage $root
. (Join-Path $PSScriptRoot 'registration.ps1')
Confirm-Registration
Get-ChildItem -LiteralPath $root -File -Recurse -Force |
    Where-Object { $_.Extension -in '.exe', '.dll', '.node', '.ocx', '.sys' } |
    ForEach-Object { Confirm-Signature $_.FullName ([IO.Path]::GetRelativePath($root, $_.FullName)) }
# NSIS Chapter 3.2.2: run a copy so it can remove the original. _?= must be last and unquoted.
$copy = Join-Path $env:RUNNER_TEMP ('od-uninstall-' + [guid]::NewGuid().ToString('N') + '.exe')
Copy-Item -LiteralPath $uninstall -Destination $copy
try {
    Confirm-Signature $copy
    $proc = Start-Process -FilePath $copy -ArgumentList "/S _?=$root" -PassThru -Wait
    if (Test-Path -LiteralPath $key) { throw 'Registration remains' }
    foreach ($link in $links) { if (Get-OwnedLinks $link) { throw 'Shortcut remains' } }
    if ($proc.ExitCode -ne 0 -or (Test-Path -LiteralPath $root)) { throw "Uninstall failed ($($proc.ExitCode))" }
} finally {
    Remove-Item -LiteralPath $copy -Force
}
exit 0
