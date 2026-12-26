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
