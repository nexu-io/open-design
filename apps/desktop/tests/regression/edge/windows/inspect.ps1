param([string]$Action)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_ACTIONS -ne 'true' -or
    $env:OD_ID -notmatch '^edge-[a-f0-9-]{36}$') { throw 'Hosted disposable fixture required' }
$key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$env:OD_ID"
$locations = @($env:EDGE_Programs, $env:EDGE_DesktopDirectory)
switch ($Action) {
    registered { Test-Path -LiteralPath $key }
    acp { [Text.Encoding]::Default.CodePage }
    stale {
        if (Test-Path -LiteralPath $key) { throw 'Occupied key' }
        # A fresh hosted profile may not have the Uninstall parent yet.
        $record = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($key.Substring(6))
        try { $record.SetValue('DisplayVersion', '0.27.0') }
        finally { $record.Dispose() }
        if ((Get-Item -LiteralPath $key).GetValue('DisplayVersion') -cne '0.27.0') { throw 'Missing stale fixture' }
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
        # WScript.Shell is the source of the original ANSI conversion bug.
        # Query Explorer's Unicode link metadata independently of the installer.
        $shell = New-Object -ComObject Shell.Application
        $exe = Join-Path $env:EDGE_ROOT "$env:OD_NAME.exe"
        $targets = foreach ($folder in $locations) {
            $namespace = $shell.NameSpace($folder)
            foreach ($file in Get-ChildItem -LiteralPath $folder -Filter '*.lnk' -File) {
                try {
                    $link = $namespace.ParseName($file.Name).GetLink
                    if ($link.Path -ieq $exe -and !$link.Arguments) { $folder }
                } catch {}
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
