param([string]$AppId, [string]$Root, [string]$Version, [switch]$Removed)
$ErrorActionPreference = 'Stop'
$key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$AppId"
if ($Removed) {
    if (Test-Path -LiteralPath $key) { throw 'Uninstall registration remains' }
    exit 0
}
$record = Get-ItemProperty -LiteralPath $key
if ($record.DisplayVersion -cne $Version -or $record.InstallLocation -ine $Root) {
    throw 'Unexpected uninstall registration'
}
