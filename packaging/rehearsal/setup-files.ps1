param([ValidateSet('install','uninstall')]$Action, [string]$Source)
$ErrorActionPreference = 'Stop'
# Do not inherit a PowerShell 7 module path from the caller.
$env:PSModulePath = Join-Path $PSHOME 'Modules'
$stage = $PSScriptRoot
. (Join-Path $stage 'registration.ps1')
$entries = @($identity.files) + "Uninstall $name.exe"

function Confirm-Directory($path) {
    $attributes = [IO.File]::GetAttributes($path)
    if (!($attributes -band [IO.FileAttributes]::Directory) -or
        ($attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe directory' }
}

function Get-Digest($path) {
    if ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected link' }
    $hash = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($path)
    try { return [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-', '') }
    finally { $stream.Dispose(); $hash.Dispose() }
}

function Expand-Payload($target) {
    $reader = [IO.BinaryReader]::new([IO.File]::OpenRead($Source))
    try {
        $reader.BaseStream.Position = $identity.offset
        $buffer = [byte[]]::new(1048576)
        foreach ($relative in $entries) {
            $path = Join-Path $target $relative
            [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path))
            $length = $reader.ReadInt32()
            if ($length -lt 0) { throw 'Invalid payload' }
            $file = [IO.File]::Open($path, 'CreateNew', 'Write', 'None')
            try {
                while ($length) {
                    $count = $reader.Read($buffer, 0, [Math]::Min($buffer.Length, $length))
                    if (!$count) { throw 'Truncated payload' }
                    $file.Write($buffer, 0, $count)
                    $length -= $count
                }
            } finally { $file.Dispose() }
        }
    } finally { $reader.Dispose() }
}

function Install-Beta {
    if (Test-Path -LiteralPath $root) { throw 'Installation exists' }
    foreach ($path in @($links) + $key) {
        if (Test-Path -LiteralPath $path) { throw 'Registration exists' }
    }
    $incoming = Join-Path $programs ('.od-install-' + [guid]::NewGuid())
    [void][IO.Directory]::CreateDirectory($incoming)
    Expand-Payload $incoming
    [IO.Directory]::Move($incoming, $root)
    try { Register-Beta }
    catch { [IO.Directory]::Move($root, $incoming); throw }
}

function Uninstall-Beta {
    Confirm-Directory $root
    $directories = @{}
    # Check every parent before opening children. Preflight locks before changing any file.
    $files = foreach ($relative in $entries) {
        $path = Join-Path $root $relative
        $parent = $root
        $parts = $relative.Split([IO.Path]::DirectorySeparatorChar)
        for ($i = 0; $i -lt $parts.Length - 1; $i++) {
            $parent = Join-Path $parent $parts[$i]
            if (Test-Path -LiteralPath $parent) { Confirm-Directory $parent; $directories[$parent] = 1 }
        }
        if (Test-Path -LiteralPath $path) {
            if ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked file' }
            [IO.File]::Open($path, 'Open', 'Read', 'None').Dispose()
            $path
        }
    }
    if ((Get-Digest $uninstall) -ne (Get-Digest $Source)) {
        throw 'Different installed uninstaller'
    }
    foreach ($path in $files) { if ($path -ine $uninstall) { [IO.File]::Delete($path) } }
    Unregister-Beta
    [IO.File]::Delete($uninstall)
    foreach ($dir in @($directories.Keys | Sort-Object Length -Descending) + $root) {
        if (![IO.Directory]::GetFileSystemEntries($dir).Length) { [IO.Directory]::Delete($dir) }
    }
}

$mutex = [Threading.Mutex]::new($false, "Local\$id.Setup")
try {
    try { $held = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $held = $true }
    if (!$held) { throw 'Setup in progress' }
    [void][IO.Directory]::CreateDirectory($programs)
    Confirm-Directory $programs
    if ($Action -eq 'install') { Install-Beta } else { Uninstall-Beta }
} finally {
    if ($held) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
