# Explorer belongs to the runner's login. Query UI Automation from that
# account. The other user can request only the five fixed button captures.
$ErrorActionPreference = 'Stop'
$folder = 'C:\ODWin\frames'
Add-Type -Path C:\ODWin\ui.dll
Add-Type -Path C:\ODWin\progress.dll
$until = [DateTime]::UtcNow.AddSeconds(250)
while ([DateTime]::UtcNow -lt $until) {
    foreach ($name in 'before','during1','during2','during3','after') {
        if (![IO.File]::Exists("C:\ODWin\progress\$name.request") -or [IO.File]::Exists("$folder\$name.done")) { continue }
        $captured = $false
        $reason = $null
        try {
            $owner = Get-Process -Id ([DesktopUI]::TrayOwner())
            if ($owner.ProcessName -ne 'explorer' -or $owner.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId) { throw 'shell' }
            $captured = [ProgressUI]::Icon("$folder\$name.png")
        } catch { $reason = $_.Exception.GetBaseException().GetType().Name }
        $data = @{ buttons=[ProgressUI]::Buttons; matches=[ProgressUI]::Matches; captured=$captured; iconError=$reason }
        [IO.File]::WriteAllText("$folder\$name.tmp", (ConvertTo-Json $data -Compress))
        [IO.File]::Move("$folder\$name.tmp","$folder\$name.done")
        if ($name -eq 'after') { exit 0 }
    }
    Start-Sleep -Milliseconds 50
}
