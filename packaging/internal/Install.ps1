$ErrorActionPreference = 'Stop'
Write-Host 'Open Design · 测试版、未签名 · Beta / unsigned'
if (!$env:LOCALAPPDATA) { throw 'Missing LOCALAPPDATA' }
$programs = Join-Path $env:LOCALAPPDATA 'Programs'
$destination = Join-Path $programs 'Open Design Beta'
Write-Host '旧版可继续使用。安装或升级测试版请输入 INSTALL。'
if ([Console]::ReadLine() -cne 'INSTALL') { exit 27 }

$payload = Join-Path $PSScriptRoot 'payload'
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'files.json') -Raw -Encoding UTF8 | ConvertFrom-Json
function Confirm-Identity([string]$folder) {
    $dir = Get-Item -LiteralPath $folder -Force
    if (!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Unexpected installation directory'
    }
    foreach ($file in 'resources','resources/app','resources/app/package.json','Open Design Beta.exe') {
        $item = Get-Item -LiteralPath (Join-Path $folder $file) -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected installation link' }
    }
    $pkg = Get-Content -LiteralPath (Join-Path $folder 'resources/app/package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($pkg.name -cne 'open-design-beta' -or $pkg.productName -cne 'Open Design Beta' -or
        $pkg.main -cne 'internal.mjs') { throw 'Unexpected application identity' }
}
function Confirm-Payload([string]$folder, $manifest) {
    Confirm-Identity $folder
    foreach ($file in 'Open Design Beta.exe','resources/app/internal.mjs','resources/app/package.json',
             'resources/app/dist/electron.js','resources/app/distributions/opendesign.json') {
        if (!(Test-Path -LiteralPath (Join-Path $folder $file) -PathType Leaf)) { throw 'Incomplete installer' }
    }
    $items = @(Get-ChildItem -LiteralPath $folder -Recurse -Force)
    if ($items | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }) {
        throw 'Unexpected payload link'
    }
    $files = @($items | Where-Object { !$_.PSIsContainer })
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
function Confirm-Destination([string]$folder) {
    if (Get-Process -Name 'Open Design Beta' -ErrorAction SilentlyContinue) {
        throw '请先退出 Open Design Beta，再重新安装。'
    }
    if (Test-Path -LiteralPath $folder) {
        Confirm-Identity $folder
        $receipt = Join-Path $folder 'beta-files.json'
        $previousFiles = Get-Content -LiteralPath $receipt -Raw -Encoding UTF8 | ConvertFrom-Json
        $previousFiles | Add-Member -NotePropertyName 'beta-files.json' -NotePropertyValue (Get-FileHash -LiteralPath $receipt).Hash
        Confirm-Payload $folder $previousFiles
    }
}
Confirm-Destination $destination
Confirm-Payload $payload $manifest
$stage = Join-Path $programs ('.od-install-' + [Guid]::NewGuid())
$previous = $stage + '.previous'
[IO.Directory]::CreateDirectory($stage) | Out-Null
try {
    Get-ChildItem -LiteralPath $payload -Force | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination $stage -Recurse -Force
    }
    Confirm-Payload $stage $manifest
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'files.json') -Destination (Join-Path $stage 'beta-files.json')
    Confirm-Destination $destination
    if (Test-Path -LiteralPath $destination) {
        [IO.Directory]::Move($destination, $previous)
    }
    try {
        if (Test-Path -LiteralPath $previous) { Confirm-Destination $previous }
        [IO.Directory]::Move($stage, $destination)
    } catch {
        if (Test-Path -LiteralPath $previous) {
            try { [IO.Directory]::Move($previous, $destination) }
            catch { throw "请从 $previous 恢复测试版。" }
        }
        throw
    }
    if (Test-Path -LiteralPath $previous) { [IO.Directory]::Delete($previous, $true) }
} finally {
    if (Test-Path -LiteralPath $stage) { [IO.Directory]::Delete($stage, $true) }
}
Write-Host "已安装到 $destination"
