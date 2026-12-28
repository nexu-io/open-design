param([string]$Setup, [string]$Work, [string]$Version, [string]$Name, [string]$AppId)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../rehearsal/publisher.ps1')
$publisher = (Get-Content -Raw (Join-Path $PSScriptRoot '../rehearsal/public.json') | ConvertFrom-Json).windowsPublisher
$tool = "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.0.26100.0\x64\signtool.exe"
function Confirm-ReleaseFile($Path) {
    & $tool verify /pa /all /tw $Path *> $null
    if ($LASTEXITCODE) { throw 'Invalid signature or timestamp' }
    $sig = Get-AuthenticodeSignature -LiteralPath $Path
    if ($sig.Status -ne 'Valid' -or !$sig.TimeStamperCertificate -or $sig.SignerCertificate.Issuer -notlike '*Certum*') {
        throw 'Unexpected Authenticode trust'
    }
    Confirm-Publisher ($sig.SignerCertificate.GetNameInfo('SimpleName', $false)) $publisher
    if ($script:thumbprint -and $sig.SignerCertificate.Thumbprint -ne $script:thumbprint) { throw 'Publisher changed' }
    $script:thumbprint = $sig.SignerCertificate.Thumbprint
}
$root = Join-Path $env:LOCALAPPDATA "Programs/$Name"
$key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$AppId"
if ((Test-Path -LiteralPath $root) -or (Test-Path -LiteralPath $key)) { throw 'Expected clean runner' }
Confirm-ReleaseFile $Setup
# Only clean paths that were absent on this disposable runner. Never execute
# an uninstaller that failed its own trust check.
if ($env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:RUNNER_OS -cne 'Windows' -or
    $Name -cne 'OpenDesign Next Test' -or $AppId -cne 'io.open-design.desktop.next.test') { throw 'Unexpected verification context' }
$copy = Join-Path $Work 'uninstall.exe'
if (Test-Path -LiteralPath $copy) { throw 'Expected empty work directory' }
try {
    if ((Start-Process $Setup -ArgumentList '/S' -PassThru -Wait).ExitCode) { throw 'Install failed' }
    $exe = Join-Path $root "$Name.exe"
    $uninstall = Join-Path $root "Uninstall $Name.exe"
    Confirm-ReleaseFile $uninstall
    Copy-Item -LiteralPath $uninstall -Destination $copy
    Confirm-ReleaseFile $copy
    try {
        Confirm-ReleaseFile $exe
        $stream = [IO.File]::OpenRead($exe)
        try {
            $pe = [System.Reflection.PortableExecutable.PEReader]::new($stream)
            if ($pe.PEHeaders.CoffHeader.Machine -ne 'Amd64') {
                New-Item -ItemType File (Join-Path $Work 'wrong-architecture') | Out-Null
                throw 'Expected x64 application'
            }
        } finally { $stream.Dispose() }
        $record = Get-ItemProperty -LiteralPath $key
        $pkg = Get-Content -Raw -LiteralPath (Join-Path $root 'resources/app/package.json') | ConvertFrom-Json
        if ($record.DisplayVersion -cne $Version -or $record.InstallLocation -ine $root -or $pkg.version -cne $Version) {
            throw 'Unexpected installed version'
        }
        $proc = Start-Process $exe -ArgumentList '--internal-install-smoke' -WorkingDirectory $Work -PassThru
        if (!$proc.WaitForExit(90000) -or $proc.ExitCode -ne 0 -or (Get-Item (Join-Path $Work 'installed.png')).Length -le 1024) {
            throw 'Launch failed'
        }
    } finally {
        # NSIS requires the unquoted install directory as the final argument.
        $result = Start-Process $copy -ArgumentList "/S _?=$root" -PassThru -Wait
        if ($result.ExitCode -ne 0 -or (Test-Path -LiteralPath $root) -or (Test-Path -LiteralPath $key)) {
            throw 'Uninstall failed'
        }
    }
} finally {
    # Check removal above before fallback cleanup so a broken uninstall fails CI.
    foreach ($path in $copy, $root, $key) {
        if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction Continue }
    }
}
