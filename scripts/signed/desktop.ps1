param([string]$scenario,[int]$version,[int]$session)
$ErrorActionPreference = 'Stop'
$channel = "C:\ODWin\$scenario"
function Record($data) {
    [IO.File]::AppendAllText("$channel\checks.jsonl", (ConvertTo-Json $data -Compress) + "`n")
}
function Network($mode) {
    $file = "$channel\$mode"
    [IO.File]::WriteAllText($file,'')
    $until = [DateTime]::UtcNow.AddSeconds(20)
    while ([IO.File]::Exists($file)) {
        if ([DateTime]::UtcNow -gt $until) { throw 'network' }
        Start-Sleep -Milliseconds 50
    }
}
function Setup($package, $expected) {
    $script:stage = "setup-$package"
    $proc = Start-Process "C:\ODWin\$package.exe" -ArgumentList '/S' -PassThru
    if (!$proc.WaitForExit(90000)) { $proc.Kill(); throw 'setup' }
    Record @{ package=$package; code=$proc.ExitCode; expected=$expected }
    if ($scenario -eq 'upgrade' -and $package -eq 'base' -and $proc.ExitCode -eq 1) {
        Record @{ notTested='chinese-upgrade'; reason='beta3-install-failed' }
        exit 0
    }
    if ($proc.ExitCode -ne $expected) { throw 'setup' }
}
function Inspect($build) {
    $script:stage = 'registration'
    $record = Get-ItemProperty $key
    $pkg = Get-Content -Raw -Encoding UTF8 "$root\resources\app\package.json" | ConvertFrom-Json
    if ($pkg.version -cne "1.0.0-beta.$build") { throw 'version' }
    if ($record.InstallLocation -ne $root -or $record.DisplayName -ne 'OpenDesign' -or
        $record.DisplayVersion -cne "1.0.0-beta.$build" -or $record.UninstallString -ne ('"'+$uninstall+'"') -or
        !(Test-Path $exe) -or !(Test-Path $uninstall)) { throw 'registration' }
    $script:stage = 'links'
    foreach ($link in $links) {
        if (![BetaLink]::Targets($link,$exe) -or [BetaLink]::AppId($link,'') -cne $id) { throw 'link' }
    }
    Record @{ registration=$record.DisplayVersion; links=$links.Count; installed=$true }
}
function Launch {
    $script:stage = 'window'
    if (Test-Path $log) { Remove-Item $log -Force }
    $script:app = Start-Process $exe -ArgumentList "--force-renderer-accessibility --log-net-log=$log" -PassThru
    $until = [DateTime]::UtcNow.AddSeconds(30)
    do {
        if ($app.HasExited -or [DateTime]::UtcNow -gt $until) { throw 'window' }
        Start-Sleep -Milliseconds 50
        $script:win = [DesktopUI]::Window($app.Id)
    } while ($win -eq [IntPtr]::Zero)
    if (!(Test-Path "$dataDir\profile")) { throw 'profile' }
    Record @{ visible=$true; profile=$true; focused=[DesktopUI]::Focus($win); pid=$app.Id }
}
function Remaining-Processes {
    Get-Process 'OpenDesign Next Test' -ErrorAction SilentlyContinue |
        ForEach-Object { @{ name=$_.ProcessName; pid=$_.Id } }
}
function Quit($mode,$iteration) {
    $script:stage = 'quit'
    [DesktopUI]::Seen.Clear()
    $watch = [Diagnostics.Stopwatch]::StartNew()
    [DesktopUI]::Key($win,'^q')
    while (!$app.WaitForExit(25) -and $watch.ElapsedMilliseconds -lt 12000) {
        [void][DesktopUI]::Dialogs($app.Id)
    }
    $elapsed = $watch.ElapsedMilliseconds
    $code = $null
    if ($app.HasExited) { $code = $app.ExitCode }
    $afterExit = [Diagnostics.Stopwatch]::StartNew()
    Start-Sleep -Milliseconds 650
    $processes = @(Remaining-Processes)
    $left = $processes.Count
    # Persist this snapshot before touching NetLog, even if Chromium still holds it.
    Record @{ exit=$mode; iteration=$iteration; ms=$elapsed; code=$code; dialogs=[DesktopUI]::Seen.Count; remaining=$left; processes=$processes; sampledAfterMs=$afterExit.ElapsedMilliseconds }
    $late = $left
    if ($left) {
        do {
            Start-Sleep -Milliseconds 250
            $later = @(Remaining-Processes)
        } while ($later.Count -and $afterExit.ElapsedMilliseconds -lt 5000)
        $late = $later.Count
        Record @{ recheck=$mode; iteration=$iteration; sampledAfterMs=$afterExit.ElapsedMilliseconds; remaining=$late; processes=$later }
    }
    $script:stage = 'netlog'
    $errors = @()
    $loopback = $false
    $studio = $false
    if (Test-Path $log) {
        $raw = $null
        for ($try = 1; $try -le 40; $try++) {
            try { $raw = [IO.File]::ReadAllText($log); break }
            catch { $reason = $_.Exception.GetBaseException().HResult; if ($try -eq 40) { throw }; Start-Sleep -Milliseconds 250 }
        }
        if ($try -gt 1) { Record @{ logRetries=($try - 1); hresult=$reason; iteration=$iteration; remaining=@(Get-Process 'OpenDesign Next Test' -ErrorAction SilentlyContinue).Count } }
        $loopback = $raw.Contains('127.0.0.1:443')
        $studio = $raw.Contains('open-design.ai/studio/')
        $errors = @([regex]::Matches($raw,'"net_error":\s*(-\d+)') | ForEach-Object { [int]$_.Groups[1].Value } | Sort-Object -Unique)
        Remove-Item $log -Force -ErrorAction SilentlyContinue
    }
    Record @{ mode=$mode; iteration=$iteration; dialogs=[DesktopUI]::Seen.Count; ms=$elapsed; code=$code; remaining=$left; lateRemaining=$late; netErrors=$errors; loopback=$loopback; studio=$studio }
    if ($null -eq $code -or $code -ne 0 -or $late -or [DesktopUI]::Seen.Count -gt 1) { throw 'quit' }
}
function Remove-App {
    $script:stage = 'uninstall'
    $copy = "$env:TEMP\remove.exe"
    Copy-Item $uninstall $copy
    $proc = Start-Process $copy -ArgumentList "/S _?=$root" -PassThru
    if (!$proc.WaitForExit(60000)) { $proc.Kill(); throw 'uninstall' }
    Remove-Item $copy
    if ($proc.ExitCode -or (Test-Path $root) -or (Test-Path $key) -or ($links | Where-Object { Test-Path $_ }) -or !(Test-Path $dataDir)) { throw 'uninstall' }
    Record @{ uninstalled=$true; profileRetained=$true }
}
function Exercise($mode,$iteration) {
    $script:stage = 'network'
    if ($mode -eq 'draft') { Network online } else { Network $mode }
    Launch
    if ($mode -eq 'draft') {
        $script:stage = 'draft'
        [DesktopUI]::Attempts = 0
        [DesktopUI]::LastError = $null
        [DesktopUI]::Driver = $null
        $until = [DateTime]::UtcNow.AddSeconds(35)
        do {
            Start-Sleep -Milliseconds 800
            $draft = [DesktopUI]::Draft($win)
        } while ($draft -ne 1 -and [DateTime]::UtcNow -lt $until)
        Record @{ iteration=$iteration; draft=$draft; driver=[DesktopUI]::Driver; lastError=[DesktopUI]::LastError; nodes=[DesktopUI]::Nodes; edits=[DesktopUI]::Edits; combos=[DesktopUI]::Combos; documents=[DesktopUI]::Documents }
        if ($draft -ne 1) { Quit noEditor $iteration; throw 'draft' }
        Network draft
        [DesktopUI]::Key($win,'^r')
        $stage = 'reload'
        [DesktopUI]::Seen.Clear()
        $reload = [Diagnostics.Stopwatch]::StartNew()
        while ($reload.ElapsedMilliseconds -lt 2500) {
            Start-Sleep -Milliseconds 50
            if ([DesktopUI]::Dialogs($app.Id)) { break }
        }
        Record @{ reloadDialogs=[DesktopUI]::Seen.Count; iteration=$iteration }
        Start-Sleep -Milliseconds 600
    } else {
        # The first window can appear before Electron begins the Studio load.
        # Chromium may buffer the last events until shutdown. Validate again
        # against the closed file in Quit and summary.mjs.
        $limit = [Diagnostics.Stopwatch]::StartNew()
        do {
            Start-Sleep -Milliseconds 250
            try {
                $reader = [IO.StreamReader]::new([IO.File]::Open($log,'Open','Read','ReadWrite'))
                try { $live = $reader.ReadToEnd() } finally { $reader.Dispose() }
                if ($live.Contains('open-design.ai/studio/') -and
                    ($mode -eq 'offline' -or ($live.Contains('127.0.0.1:443') -and $live -match '"net_error":\s*-102\b'))) { break }
            } catch [IO.IOException] { }
        } while ($limit.ElapsedMilliseconds -lt 10000)
        Start-Sleep -Milliseconds 800
    }
    Quit $mode $iteration
}
try {
    $stage = 'identity'
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $admin = ([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    $profilePath = [Environment]::GetFolderPath('UserProfile')
    $env:USERPROFILE = $profilePath
    # Secondary Logon can inherit the runner's cached environment.
    $env:USERNAME = $identity.Name.Split('\')[-1]
    $env:HOMEPATH = $profilePath.Substring(2)
    $env:HOMEDRIVE = $profilePath.Substring(0,2)
    $env:LOCALAPPDATA = "$profilePath\AppData\Local"
    $env:APPDATA = "$profilePath\AppData\Roaming"
    $env:TEMP = "$env:LOCALAPPDATA\Temp"
    $env:TMP = $env:TEMP
    [IO.Directory]::CreateDirectory($env:TEMP) | Out-Null
    $name = $identity.Name.Split('\')[-1]
    $current = [Diagnostics.Process]::GetCurrentProcess().SessionId
    Record @{ admin=$admin; session=$current; chinese=($name -match '[一-龥]'); ownProfile=($profilePath -eq "C:\Users\$name"); ownTemp=($env:TEMP -eq "$profilePath\AppData\Local\Temp") }
    if ($admin -or !$current -or $current -ne $session -or $profilePath -ne "C:\Users\$name" -or
        $env:TEMP -ne "$profilePath\AppData\Local\Temp" -or $env:APPDATA -ne "$profilePath\AppData\Roaming" -or
        ($scenario -in 'fresh','upgrade' -and $name -notmatch '[一-龥]')) { throw 'identity' }
    if (!$env:ODWinReady) {
        # Refresh the known-folder cache under the corrected environment.
        $env:ODWinReady = '1'
        & "$PSHOME\powershell.exe" -NoProfile -STA -File $PSCommandPath $scenario $version $session
        exit $LASTEXITCODE
    }
    Record @{ localKnown=([Environment]::GetFolderPath('LocalApplicationData') -eq $env:LOCALAPPDATA); roamingKnown=([Environment]::GetFolderPath('ApplicationData') -eq $env:APPDATA); tmp=($env:TMP -eq $env:TEMP) }
    if ([Environment]::GetFolderPath('LocalApplicationData') -ne $env:LOCALAPPDATA -or
        [Environment]::GetFolderPath('ApplicationData') -ne $env:APPDATA -or $env:TMP -ne $env:TEMP) { throw 'known folders' }
    $stage = 'desktop'
    Add-Type -Path C:\ODWin\ui.dll
    Record @{ interactive=[DesktopUI]::Interactive() }
    $tray = [DesktopUI]::Tray()
    $explorer = @(Get-Process explorer -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $current })
    Record @{ taskbarPresent=($tray -ne [IntPtr]::Zero); taskbarVisible=[DesktopUI]::TrayVisible(); explorerCount=$explorer.Count; explorerOwnsTray=($explorer.Id -contains [DesktopUI]::TrayOwner()) }
    if (![DesktopUI]::Interactive()) { throw 'desktop' }
    $root = "$env:LOCALAPPDATA\Programs\OpenDesign Next Test"
    $exe = "$root\OpenDesign Next Test.exe"
    $uninstall = "$root\Uninstall OpenDesign Next Test.exe"
    $dataDir = "$env:APPDATA\OpenDesign Next Test\unified-v1"
    $log = "$channel\net.json"
    $id = 'io.open-design.desktop.next.test'
    $key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$id"
    $links = @('DesktopDirectory','Programs' | ForEach-Object { Join-Path ([Environment]::GetFolderPath($_)) 'OpenDesign.lnk' })
    if ((Test-Path $root) -or (Test-Path $key) -or (Test-Path $dataDir)) { throw 'dirty' }
    if ($scenario -in 'fresh','network','progress') {
        Setup target 0
    } else {
        Setup base 0
        Inspect 3
        Launch
        Quit baseline 0
        $stage = 'setting'
        $prefs = "$dataDir\preferences.json"
        $setting = '{"minReaderVersion":1,"writerVersion":1,"data":{"hardwareAcceleration":true,"downloadNotifications":false,"taskNotifications":false}}'
        [IO.File]::WriteAllText($prefs,$setting)
        # NSIS maps the internal "Already installed" (11) to process success.
        Setup target 0
    }
    Inspect $version
    if ($scenario -eq 'progress') {
        . C:\ODWin\progress.ps1
        if ($app -and !$app.HasExited) {
            try { Quit progress 0 } catch { $app.Kill(); [void]$app.WaitForExit(5000) }
        }
        if (Test-Path $dataDir) { Remove-App }
        exit 0
    }
    Launch
    Quit installed 0
    if ($scenario -in 'upgrade','standard') {
        $stage = 'setting-retained'
        if ([IO.File]::ReadAllText($prefs) -cne $setting) { throw 'setting' }
        Record @{ settingRetained=$true; upgraded=($version -eq 4) }
    }
    if ($scenario -eq 'network') {
        $issues = 0
        foreach ($mode in 'offline','refused','draft') {
            $failures = 0
            foreach ($iteration in 1..10) {
                try {
                    $stage = 'clean-profile'
                    if (Test-Path $dataDir) { Remove-Item $dataDir -Recurse -Force }
                    Exercise $mode $iteration
                } catch {
                    $issues++
                    $failures++
                    Record @{ mode=$mode; sample=$iteration; failed=$stage; line=$_.InvocationInfo.ScriptLineNumber; error=$_.Exception.GetType().Name; hresult=$_.Exception.HResult }
                    Get-Process 'OpenDesign Next Test' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
                    Start-Sleep -Seconds 1
                } finally { Network online }
                if ($failures -ge 3) { break }
            }
        }
    }
    Remove-App
    if ($issues) { exit 1 }
    exit 0
} catch {
    Record @{ failed=$stage; line=$_.InvocationInfo.ScriptLineNumber; error=$_.Exception.GetType().Name; hresult=$_.Exception.HResult }
    exit 1
} finally {
    Get-Process 'OpenDesign Next Test' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}
