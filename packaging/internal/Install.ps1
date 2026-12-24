$ErrorActionPreference = 'Stop'
Write-Host '@DISPLAY@ · 测试版、未签名 / unsigned'
if (!$env:LOCALAPPDATA) { throw 'Missing LOCALAPPDATA' }
$programs = Join-Path $env:LOCALAPPDATA 'Programs'
$destination = Join-Path $programs '@INTERNAL@'
Write-Host '旧版可继续使用。安装或升级测试版请输入 INSTALL。'
if ([Console]::ReadLine() -cne 'INSTALL') { exit 27 }

$payload = Join-Path $PSScriptRoot 'payload'
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'files.json') -Raw -Encoding UTF8 | ConvertFrom-Json
function Confirm-Identity([string]$folder) {
    $dir = Get-Item -LiteralPath $folder -Force
    if (!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Unexpected installation directory'
    }
    foreach ($file in 'resources','resources/app','resources/app/package.json','@INTERNAL@.exe') {
        $item = Get-Item -LiteralPath (Join-Path $folder $file) -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected installation link' }
    }
    $pkg = Get-Content -LiteralPath (Join-Path $folder 'resources/app/package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($pkg.name -cne '@PACKAGE@' -or $pkg.productName -cne '@INTERNAL@' -or
        $pkg.main -cne 'internal.mjs') { throw 'Unexpected application identity' }
}
function Confirm-Payload([string]$folder, $manifest) {
    Confirm-Identity $folder
    foreach ($file in '@INTERNAL@.exe','resources/app/internal.mjs','resources/app/package.json',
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
    if (Test-Path -LiteralPath $folder) {
        try {
            Confirm-Identity $folder
            if (!(Test-Path -LiteralPath (Join-Path $folder 'next-test-files.json') -PathType Leaf)) {
                throw 'Missing receipt'
            }
        } catch { throw "目标位置已有其他应用或无法确认安装收据，未覆盖 $folder" }
        $exe = Join-Path $folder '@INTERNAL@.exe'
        if (Get-Process -Name '@INTERNAL@' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }) {
            throw '请先退出 @DISPLAY@ 测试版，再重新安装。'
        }
        $receipt = Join-Path $folder 'next-test-files.json'
        $previousFiles = Get-Content -LiteralPath $receipt -Raw -Encoding UTF8 | ConvertFrom-Json
        $previousFiles | Add-Member -NotePropertyName 'next-test-files.json' -NotePropertyValue (Get-FileHash -LiteralPath $receipt).Hash
        Confirm-Payload $folder $previousFiles
    }
}
# A scanner may briefly deny rename or deletion. Keep retries bounded and
# avoid pipeline-dependent cmdlets while unwinding a stopped pipeline.
function Invoke-FileChange([scriptblock]$action) {
    for ($attempt = 1; $attempt -le 5; $attempt++) {
        try {
            & $action
            return
        } catch {
            $cause = $_.Exception.GetBaseException()
            if ($attempt -eq 5 -or ($cause -isnot [IO.IOException] -and
                $cause -isnot [UnauthorizedAccessException])) { throw }
            [Threading.Thread]::Sleep(400)
        }
    }
}
function Remove-InstallerDirectory([string]$folder) {
    try {
        Invoke-FileChange { [IO.Directory]::Delete($folder, $true) }
    } catch {
        [Console]::Error.WriteLine("警告：未能完成清理，请稍后手动删除 $folder")
    }
}
Confirm-Destination $destination
Confirm-Payload $payload $manifest
$stage = Join-Path $programs ('.od-install-' + [Guid]::NewGuid())
$previous = $stage + '.previous'
$promoted = $false
[IO.Directory]::CreateDirectory($stage) | Out-Null
try {
    Get-ChildItem -LiteralPath $payload -Force | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination $stage -Recurse -Force
    }
    Confirm-Payload $stage $manifest
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'files.json') -Destination (Join-Path $stage 'next-test-files.json')
    Confirm-Destination $destination
    if (Test-Path -LiteralPath $destination) {
        [Console]::WriteLine("升级期间的备份位置：$previous")
        Invoke-FileChange { [IO.Directory]::Move($destination, $previous) }
    }
    if (Test-Path -LiteralPath $previous) { Confirm-Destination $previous }
    Invoke-FileChange { [IO.Directory]::Move($stage, $destination) }
    $promoted = $true
} finally {
    # Ctrl+C can bypass catch. Never delete an uncommitted backup, even if
    # a different process has occupied the destination during rollback.
    if (!$promoted -and [IO.Directory]::Exists($previous)) {
        try {
            Invoke-FileChange { [IO.Directory]::Move($previous, $destination) }
        } catch {
            [Console]::Error.WriteLine("无法自动回滚，请从 $previous 恢复测试版。")
        }
    }
    if ([IO.Directory]::Exists($stage)) { Remove-InstallerDirectory $stage }
    if ($promoted -and [IO.Directory]::Exists($previous)) { Remove-InstallerDirectory $previous }
}
Write-Host "@DISPLAY@ 已安装到 $destination"
Write-Host "@DISPLAY@ 和已安装的 Open Design 是两个应用，互不影响。"
Write-Host "@DISPLAY@ and the installed Open Design are separate apps. Neither affects the other."
