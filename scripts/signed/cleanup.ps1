$ErrorActionPreference = 'Continue'
$private = "$env:RUNNER_TEMP\win-private"
if (Test-Path $private) { Remove-Item $private -Recurse -Force }
. "$PSScriptRoot\restore.ps1"
Unregister-ScheduledTask -TaskName ODWinRestore -Confirm:$false -ErrorAction SilentlyContinue
if (Test-Path C:\ODWin) {
    Get-Process 'OpenDesign Next Test',base,target -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    foreach ($user in '验收新装','验收升级','ODStandard') {
        if (Test-Path "C:\ODWin\$user.created") { Remove-LocalUser -Name $user }
    }
    Remove-Item C:\ODWin -Recurse -Force
}
