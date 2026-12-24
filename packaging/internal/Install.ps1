$ErrorActionPreference = 'Stop'
Write-Host 'Open Design · 内部测试、未签名 · internal test / unsigned'
if (!$env:LOCALAPPDATA) { throw 'Missing LOCALAPPDATA' }
$programs = Join-Path $env:LOCALAPPDATA 'Programs'
$keys = @(
    'Microsoft\Windows\CurrentVersion\Uninstall\Open Design-release-stable-win'
    'Microsoft\Windows\CurrentVersion\App Paths\Open Design.exe'
)
$locations = @(Join-Path $programs 'Open Design')
foreach ($root in 'HKCU:\Software','HKLM:\Software','HKLM:\Software\WOW6432Node','HKCU:\Software\WOW6432Node') {
    foreach ($key in $keys) { $locations += Join-Path $root $key }
}
foreach ($location in $locations) {
    if (Test-Path -LiteralPath $location) {
        Write-Host '检测到已有 Open Design（可能为 0.27.x）。已停止安装，请保留旧版和数据，改用干净测试机。'
        exit 27
    }
}
$destination = Join-Path $programs 'Open Design Internal'
New-Item -ItemType Directory -Path $destination | Out-Null
Copy-Item -Path "$PSScriptRoot\payload\*" -Destination $destination -Recurse
Write-Host "已安装到 $destination"
