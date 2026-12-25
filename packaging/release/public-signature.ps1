param([Parameter(Mandatory)][string]$Path)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../rehearsal/publisher.ps1')
$pins = Get-Content -Raw (Join-Path $PSScriptRoot '../rehearsal/public.json') | ConvertFrom-Json
$tool = "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.0.26100.0\x64\signtool.exe"
& $tool verify /pa /all /tw $Path *> $null
if ($LASTEXITCODE) { throw 'Invalid Authenticode signature or timestamp' }
$sig = Get-AuthenticodeSignature -LiteralPath $Path
if ($sig.Status -ne 'Valid' -or !$sig.TimeStamperCertificate -or $sig.SignerCertificate.Issuer -notlike '*Certum*') {
    throw 'Untrusted installer or missing time stamp'
}
Confirm-Publisher ($sig.SignerCertificate.GetNameInfo('SimpleName', $false)) $pins.windowsPublisher
