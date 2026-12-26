# Like nsis-smoke.mjs, supply a certificate result in a disposable PowerShell
# process only. No changes to any executable or embedded installer script.
param([string]$Action)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Hosted fixture only' }
$stage = $env:OD_FIXTURE_DIR
$metadata = Get-Content -LiteralPath (Join-Path $stage 'identity.json') -Raw | ConvertFrom-Json
if ($metadata.publisher -cne 'Unsigned CI fixture' -or $metadata.internalName -cne $env:OD_NAME) { throw 'Fixture required' }
$installed = Join-Path $env:LOCALAPPDATA "Programs\$env:OD_NAME"
function Get-AuthenticodeSignature([string]$LiteralPath) {
    # Reject only the newly promoted version. Both old and staged trees have
    # already passed checks. The real Upgrade-Beta catch must restore the old one.
    if ($env:OD_REJECT_PROMOTION -eq '1' -and $LiteralPath -eq (Join-Path $installed "$env:OD_NAME.exe")) {
        $pkg = Get-Content -LiteralPath (Join-Path $installed 'resources/app/package.json') -Raw | ConvertFrom-Json
        if ($pkg.version -ceq '1.0.0-beta.4') {
            [IO.File]::WriteAllText($env:OD_REJECTED, 'promoted')
            return @{ Status = 'NotSigned' }
        }
    }
    $cert = [pscustomobject]@{ Issuer = 'Certum fixture' }
    $cert | Add-Member ScriptMethod GetNameInfo { 'Unsigned CI fixture' }
    return @{ Status = 'Valid'; TimeStamperCertificate = $true; SignerCertificate = $cert }
}
if ($Action -eq 'activation') {
    . (Join-Path $stage 'registration.ps1')
    function Get-Digest($path) { (Get-FileHash -LiteralPath $path).Hash }
    Set-BetaActivation ($env:OD_REMOVE_HANDLER -eq '1')
    exit 0
}
$source = if ($Action -eq 'install') { Join-Path $stage 'OpenDesign-Setup.exe' }
          else { Join-Path $stage "Uninstall $env:OD_NAME.exe" }
& (Join-Path $stage 'setup-files.ps1') $Action $source
exit $LASTEXITCODE
