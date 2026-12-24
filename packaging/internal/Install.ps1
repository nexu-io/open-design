$ErrorActionPreference = 'Stop'
Write-Host 'Open Design · 内部测试、未签名 · internal test / unsigned'
if (!$env:LOCALAPPDATA) { throw 'Missing LOCALAPPDATA' }
$programs = Join-Path $env:LOCALAPPDATA 'Programs'
$destination = Join-Path $programs 'Open Design Internal'
if (Test-Path -LiteralPath $destination) { throw 'Internal installation already exists' }
function Stop-LegacyInstall {
    Write-Host '检测到 Open Design 旧版或安装冲突（可能为 0.27.x）。请保留应用和数据，改用干净测试机。'
    exit 27
}
if (Test-Path -LiteralPath (Join-Path $programs 'Open Design')) { Stop-LegacyInstall }
foreach ($root in 'HKCU:\Software','HKLM:\Software','HKLM:\Software\WOW6432Node','HKCU:\Software\WOW6432Node') {
    $base = Join-Path $root 'Microsoft\Windows\CurrentVersion'
    $uninstall = Join-Path $base 'Uninstall\Open Design-release-stable-win'
    $paths = Join-Path $base 'App Paths\Open Design.exe'
    if (Test-Path -LiteralPath $uninstall) {
        $record = Get-ItemProperty -LiteralPath $uninstall
        if ($record.DisplayVersion -like '0.27.*' -or !$record.InstallLocation -or
            (Test-Path -LiteralPath $record.InstallLocation)) { Stop-LegacyInstall }
    }
    if (Test-Path -LiteralPath $paths) { Stop-LegacyInstall }
}
foreach ($process in Get-Process) {
    if ($process.ProcessName -eq 'Open Design') { Stop-LegacyInstall }
    if ($process.Path -and $process.Product -eq 'Open Design') { Stop-LegacyInstall }
}
if (Test-Path -LiteralPath $programs) {
    foreach ($dir in Get-ChildItem -LiteralPath $programs -Directory) {
        if (Test-Path -LiteralPath (Join-Path $dir.FullName 'Open Design.exe')) { Stop-LegacyInstall }
    }
}
Write-Host '若旧版曾移动或改名、放在外置盘，请停止安装。确认没有旧版请输入 INSTALL。'
if ([Console]::ReadLine() -cne 'INSTALL') { exit 27 }

$payload = Join-Path $PSScriptRoot 'payload'
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'files.json') -Raw -Encoding UTF8 | ConvertFrom-Json
function Confirm-Payload([string]$folder) {
    foreach ($file in 'Open Design Internal.exe','resources/app/internal.mjs','resources/app/package.json',
             'resources/app/dist/electron.js','resources/app/distributions/opendesign.json') {
        if (!(Test-Path -LiteralPath (Join-Path $folder $file) -PathType Leaf)) { throw 'Incomplete installer' }
    }
    $files = @(Get-ChildItem -LiteralPath $folder -File -Recurse -Force)
    if (!$files.Count -or $files.Count -ne @($manifest.PSObject.Properties).Count) { throw 'Payload file count mismatch' }
    foreach ($entry in $manifest.PSObject.Properties) {
        $name = $entry.Name
        if ($name -match '(^/|\\|:|(^|/)\.{1,2}(/|$))') { throw 'Invalid manifest path' }
        $path = [IO.Path]::Combine($folder, $name.Replace('/','\'))
        $stream = [IO.File]::OpenRead($path)
        try { $digest = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
        finally { $stream.Dispose() }
        if ($digest -ne $entry.Value) { throw "Payload integrity mismatch at $name" }
    }
}
Confirm-Payload $payload
$stage = Join-Path $programs ('.od-install-' + [Guid]::NewGuid())
[IO.Directory]::CreateDirectory($stage) | Out-Null
Get-ChildItem -LiteralPath $payload -Force | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination $stage -Recurse -Force
}
Confirm-Payload $stage
[IO.Directory]::Move($stage, $destination)
Write-Host "已安装到 $destination"
