$ErrorActionPreference = 'Stop'
$hostsPath = "$env:SystemRoot\System32\drivers\etc\hosts"
$backup = 'C:\ODWin\hosts.original'
$rule = 'ODWin-OnlyDesktop'
function Restore-Network {
    $policy = New-Object -ComObject HNetCfg.FwPolicy2
    $policy.Rules.Remove($rule)
    if (Test-Path $backup) {
        [IO.File]::WriteAllBytes($hostsPath, [IO.File]::ReadAllBytes($backup))
        Clear-DnsClientCache
        Remove-Item $backup
    }
}
Restore-Network
foreach ($kind in 1,2,4) {
    if (Test-Path "C:\ODWin\restore-$kind") {
        $policy = New-Object -ComObject HNetCfg.FwPolicy2
        $profileName = @{1='Domain';2='Private';4='Public'}[$kind]
        Set-NetFirewallProfile -Profile $profileName -Enabled False
        Remove-Item "C:\ODWin\restore-$kind"
    }
}
if (Test-Path C:\ODWin\audit.csv) {
    & auditpol.exe /restore /file:C:\ODWin\audit.csv | Out-Null
    if ($LASTEXITCODE) { throw 'audit restore' }
    Remove-Item C:\ODWin\audit.csv
}
