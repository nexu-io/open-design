# Run last under a separate throwaway account. Nothing here is a prerequisite
# for the installation, upgrade or exit samples.
$settings = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
$destination = "$channel\sample.webp"
$tunnel = $null
$changed = $false
$evidence = $false
function Capture-Icon($name) {
    $script:stage = "icon-$name"
    if (![ProgressUI]::Icon("$channel\$name.png")) { throw 'unverified button bounds' }
    Record @{ frame=$name; elapsed=$timer.ElapsedMilliseconds; forwarded=$tunnel.Bytes }
}
try {
    $stage = 'taskbar'
    if (![DesktopUI]::TrayVisible() -or !($explorer.Id -contains [DesktopUI]::TrayOwner())) {
        Record @{ notTested='no-visible-explorer-taskbar' }
        return
    }
    $stage = 'helper'
    Add-Type -Path C:\ODWin\progress.dll
    $stage = 'open'
    Launch
    if (![ProgressUI]::Place($win)) { throw 'placement' }
    Start-Sleep -Seconds 14
    [DesktopUI]::Key($win,'{ESC}')
    Start-Sleep -Seconds 1
    $stage = 'image'
    if (![ProgressUI]::CheckImage($win,$app.Id)) { throw 'image not identified' }
    Record @{ copyImage=$true; width=448; height=448 }
    $stage = 'pac'
    if ((Get-Item $settings).GetValueNames() -contains 'AutoConfigURL') { throw 'existing proxy' }
    $tunnel = New-Object ImageTunnel
    $timer = [Diagnostics.Stopwatch]::StartNew()
    Capture-Icon before
    $stage = 'pac'
    New-ItemProperty $settings -Name AutoConfigURL -Value $tunnel.PacUrl -PropertyType String | Out-Null
    $changed = $true
    [ImageTunnel]::Refresh()
    Start-Sleep -Seconds 2
    $stage = 'save-image-as'
    $tunnel.Armed = $true
    [ProgressUI]::Save($win,$app.Id)
    $deadline = [DateTime]::UtcNow.AddSeconds(35)
    while (![ProgressUI]::SaveDialog($app.Id)) {
        if ([DateTime]::UtcNow -gt $deadline) { throw 'no save dialog' }
        Start-Sleep -Milliseconds 100
    }
    Record @{ saveDialog=$true; forwarded=$tunnel.Bytes }
    [ProgressUI]::Submit($app.Id,$destination)
    $timer.Restart()
    foreach ($i in 1..3) {
        Start-Sleep -Milliseconds 2900
        if (Test-Path $destination) { break }
        Capture-Icon "during$i"
    }
    $stage = 'file'
    while (!(Test-Path $destination) -and $timer.ElapsedMilliseconds -lt 60000) { Start-Sleep -Milliseconds 100 }
    $ms = $timer.ElapsedMilliseconds
    if (!(Test-Path $destination)) { throw 'missing output' }
    $hash = (Get-FileHash $destination -Algorithm SHA256).Hash.ToLowerInvariant()
    $bytes = (Get-Item $destination).Length
    $match = $bytes -eq 41210 -and $hash -ceq '716dc56430e759f96bd4d8ef8069ec510944d65baebac99194ca65888517152a'
    Record @{ saved=$true; size=$bytes; sha256=$hash; expectedImage=$match; ms=$ms }
    Start-Sleep -Milliseconds 1600
    Capture-Icon after
    $evidence = $match -and $ms -ge 8000 -and $tunnel.Bytes -ge $bytes -and (Test-Path "$channel\during2.png")
} catch {
    Record @{ failed=$stage; line=$_.InvocationInfo.ScriptLineNumber; error=$_.Exception.GetBaseException().GetType().Name }
} finally {
    if ($changed) {
        Remove-ItemProperty $settings -Name AutoConfigURL
        [ImageTunnel]::Refresh()
    }
    if ($tunnel) {
        $tunnel.Dispose()
        Record @{ pac=$tunnel.PacRequests; tunnels=$tunnel.Connections; limited=$tunnel.Limited; forwarded=$tunnel.Bytes; proxyRestored=(!$changed -or (Get-Item $settings).GetValueNames() -notcontains 'AutoConfigURL') }
    }
    Record @{ evidenceReady=$evidence }
}
