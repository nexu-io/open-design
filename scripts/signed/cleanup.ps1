$ErrorActionPreference = 'Stop'
$private = "$env:RUNNER_TEMP\win-private"
$out = "$env:RUNNER_TEMP\win-results"
$restored = $false
$removed = $false
try {
    if (Test-Path C:\ODWin) {
        . "$PSScriptRoot\restore.ps1"
        $restored = $true
        Unregister-ScheduledTask -TaskName ODWinRestore -Confirm:$false -ErrorAction SilentlyContinue
    } else { $restored = $true }
} finally {
    foreach ($scenario in 'fresh','upgrade','standard','network','progress') {
        $checks = "C:\ODWin\$scenario\checks.jsonl"
        if (Test-Path $checks) { Copy-Item $checks "$out\$scenario.jsonl" -ErrorAction Continue }
    }
    foreach ($proc in Get-Process 'OpenDesign Next Test',base,target -ErrorAction SilentlyContinue) {
        if ($proc.Path -like 'C:\ODWin\*.exe' -or $proc.Path -like 'C:\Users\*\AppData\Local\Programs\OpenDesign Next Test\OpenDesign Next Test.exe') {
            $proc.Kill($true)
            [void]$proc.WaitForExit(5000)
        }
    }
    foreach ($path in $private,'C:\ODWin\base.exe','C:\ODWin\target.exe') {
        if (Test-Path $path) { Remove-Item $path -Recurse -Force -ErrorAction Continue }
    }
    $removed = !(Test-Path $private) -and !(Test-Path C:\ODWin\base.exe) -and !(Test-Path C:\ODWin\target.exe)
    foreach ($user in '验收新装','验收升级','ODStandard','ODNetwork','ODProgress') {
        if (Test-Path "C:\ODWin\$user.created") { Remove-LocalUser -Name $user -ErrorAction Continue }
    }
    if ($restored -and (Test-Path C:\ODWin)) { Remove-Item C:\ODWin -Recurse -Force -ErrorAction Continue }
    if (Test-Path $out) {
        @{ networkRestored=$restored; packagesRemoved=$removed; workRemoved=!(Test-Path C:\ODWin) } |
            ConvertTo-Json -Compress | Set-Content "$out\cleanup.jsonl"
    }
    if (!$removed -or (Test-Path C:\ODWin)) { throw 'Incomplete cleanup' }
}
