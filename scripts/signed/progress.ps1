# Run last under a separate throwaway account. Nothing here is a prerequisite
# for the installation, upgrade or exit samples.
$settings = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
$destination = "$channel\sample.webp"
$tunnel = $null
$changed = $false
$evidence = $false
function Capture-Icon($name) {
    $script:stage = "icon-$name"
    $result = "C:\ODWin\frames\$name.done"
    [IO.File]::WriteAllText("$channel\$name.request",'')
    $limit = [DateTime]::UtcNow.AddSeconds(4)
    while (![IO.File]::Exists($result) -and [DateTime]::UtcNow -lt $limit) { Start-Sleep -Milliseconds 50 }
    if (![IO.File]::Exists($result)) {
        Record @{ frame=$name; captured=$false; iconError='observer-timeout' }
        return
    }
    $info = [IO.File]::ReadAllText($result) | ConvertFrom-Json
    Record @{ frame=$name; elapsed=$timer.ElapsedMilliseconds; forwarded=$tunnel.Bytes; captured=$info.captured; buttons=$info.buttons; matches=$info.matches; iconError=$info.iconError }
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
    $verified = [ProgressUI]::CheckImage($win,$app.Id)
    Record @{ copyImage=$verified; width=[ProgressUI]::Width; height=[ProgressUI]::Height }
    if (!$verified) { throw 'image not identified' }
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
    $moments = @(2600,6500,17500)
    $next = 1
    $stage = 'file'
    $lastSize = -1
    while ($timer.ElapsedMilliseconds -lt 60000) {
        if (Test-Path $destination) {
            $size = (Get-Item $destination).Length
            if ($lastSize -ne $size) {
                $lastSize = $size
                Record @{ observedSize=$size; elapsed=$timer.ElapsedMilliseconds; forwarded=$tunnel.Bytes }
            }
            if ($size -ge 41210) { break }
        }
        if ($next -le 3 -and $timer.ElapsedMilliseconds -ge $moments[$next-1]) {
            Capture-Icon "during$next"
            $next++
        }
        Start-Sleep -Milliseconds 100
    }
    $ms = $timer.ElapsedMilliseconds
    if (!(Test-Path $destination)) { throw 'missing output' }
    $stage = 'digest'
    $digest = [Security.Cryptography.SHA256]::Create()
    try {
        $stream = [IO.File]::OpenRead($destination)
        try { $hash = [BitConverter]::ToString($digest.ComputeHash($stream)).Replace('-','').ToLowerInvariant() }
        finally { $stream.Dispose() }
    } finally { $digest.Dispose() }
    $bytes = (Get-Item $destination).Length
    $match = $bytes -eq 41210 -and $hash -ceq '716dc56430e759f96bd4d8ef8069ec510944d65baebac99194ca65888517152a'
    Record @{ saved=$true; size=$bytes; sha256=$hash; expectedImage=$match; ms=$ms }
    Start-Sleep -Milliseconds 1600
    Capture-Icon after
    $evidence = $match -and $ms -ge 8000 -and $tunnel.Bytes -ge $bytes
    foreach ($frame in 'before','during1','during2','after') {
        if (!(Test-Path "C:\ODWin\frames\$frame.png")) { $evidence = $false }
    }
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
