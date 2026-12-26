param([string]$Action)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_ACTIONS -ne 'true' -or
    $env:OD_ID -notmatch '^edge-[a-f0-9-]{36}$') { throw 'Hosted disposable fixture required' }
$key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$env:OD_ID"
$locations = @($env:EDGE_Programs, $env:EDGE_DesktopDirectory)
switch ($Action) {
    acp { [Text.Encoding]::Default.CodePage }
    stale {
        if (Test-Path -LiteralPath $key) { throw 'Occupied key' }
        New-Item -Path $key | Out-Null
        New-ItemProperty -LiteralPath $key -Name DisplayVersion -Value '0.27.0' | Out-Null
    }
    clear {
        $record = Get-Item -LiteralPath $key
        if ($record.ValueCount -ne 1 -or $record.SubKeyCount -or
            $record.GetValue('DisplayVersion') -cne '0.27.0') { throw 'Stale record changed' }
        Remove-Item -LiteralPath $key
    }
    lock {
        $stream = [IO.File]::Open($env:EDGE_LOCK,'Open','Read','None')
        try {
            $proc = Start-Process powershell.exe -ArgumentList @('-NoProfile','-NonInteractive','-File',
                ('"' + $env:EDGE_WRAPPER + '"'),'uninstall') -PassThru -Wait -NoNewWindow
            exit $proc.ExitCode
        } finally { $stream.Dispose() }
    }
    state {
        $record = Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue
        $shell = New-Object -ComObject WScript.Shell
        $exe = Join-Path $env:EDGE_ROOT "$env:OD_NAME.exe"
        $targets = foreach ($folder in $locations) {
            foreach ($file in Get-ChildItem -LiteralPath $folder -Filter '*.lnk' -File) {
                try { if ($shell.CreateShortcut($file.FullName).TargetPath -ieq $exe) { $folder } } catch {}
            }
        }
        [ordered]@{
            targets = @($targets | Sort-Object -Unique).Count
            registered = Test-Path -LiteralPath $key
            location = $record.InstallLocation -ieq $env:EDGE_ROOT
            version = $record.DisplayVersion
            digest = $record.Inventory
        } | ConvertTo-Json -Compress
    }
    default { throw 'Unknown action' }
}
