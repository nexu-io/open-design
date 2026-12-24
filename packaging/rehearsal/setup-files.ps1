param([ValidateSet('install','uninstall')]$Action, [string]$Source)
$ErrorActionPreference = 'Stop'
# Do not inherit a PowerShell 7 module path from the caller.
$env:PSModulePath = Join-Path $PSHOME 'Modules'
$stage = $PSScriptRoot
. (Join-Path $stage 'registration.ps1')
. (Join-Path $stage 'transaction.ps1')
$entries = @($identity.files) + "Uninstall $name.exe" + $identity.receipt
$intent = Join-Path $programs ".$id.installing"
function Set-Phase($phase) {
    $script:phase = $phase
    if ($identity.fixture -and $env:OD_FIXTURE_STOP -ceq $phase) { exit 23 }
}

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

function Read-Intent($path) {
    if ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) { throw 'Unsafe journal' }
    return Get-Content -Raw -Encoding UTF8 -LiteralPath $path | ConvertFrom-Json
}

# Bind a single staging directory to this exact Setup before the first byte.
# A retry validates the already-written prefix instead of sweeping a directory.
function Open-Extraction($state, $kind) {
    $saved = $null
    $setupHash = Get-Digest $Source
    if (Test-Path -LiteralPath $extracting) {
        $saved = Read-Intent $extracting
        if ($saved.kind -cne $kind -or $saved.id -cnotmatch '^[a-f0-9]{32}$' -or $saved.setup -ne $setupHash) {
            throw 'Rerun the original Setup'
        }
        $state.id = $saved.id
    }
    $target = Join-Path $programs ('.od-install-' + $state.id)
    if ($kind -eq 'upgrade') { $target = Join-Path (Join-Path $programs ".$id.$($state.id)") 'incoming' }
    if ($saved) {
        Confirm-Directory (Split-Path -Parent $target)
        if ((Get-DirectoryId $target) -cne $saved.directory) { throw 'Staging directory changed' }
    } else {
        [void][IO.Directory]::CreateDirectory($target)
        Save-Intent $extracting @{ kind = $kind; id = $state.id; setup = $setupHash; directory = Get-DirectoryId $target }
    }
    return $target
}

function Close-Extraction($state) {
    if (Test-Path -LiteralPath $extracting) {
        if ((Read-Intent $extracting).id -cne $state.id) { throw 'Unexpected extraction' }
        [IO.File]::Delete($extracting)
    }
}

function Test-ExtractedPrefix($path, $reader, $length) {
    if ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked stage file' }
    $prior = [IO.BinaryReader]::new([IO.File]::OpenRead($path))
    $start = $reader.BaseStream.Position
    try {
        $left = $prior.BaseStream.Length
        if ($left -gt $length) { throw 'Longer stage file' }
        while ($left) {
            $n = [int][Math]::Min(1048576L, $left)
            if ([Convert]::ToBase64String($prior.ReadBytes($n)) -cne [Convert]::ToBase64String($reader.ReadBytes($n))) {
                throw 'Different stage file'
            }
            $left -= $n
        }
        if ($prior.BaseStream.Length -eq $length) { return $true }
    } finally { $prior.Dispose() }
    $reader.BaseStream.Position = $start
    [IO.File]::Delete($path)
    return $false
}

function Expand-Payload($target) {
    $reader = [IO.BinaryReader]::new([IO.File]::OpenRead($Source))
    try {
        $reader.BaseStream.Position = $identity.offset
        $buffer = [byte[]]::new(1048576)
        foreach ($relative in $entries) {
            $path = Join-Path $target $relative
            $dir = $target
            $parts = $relative.Split([IO.Path]::DirectorySeparatorChar)
            for ($i = 0; $i -lt $parts.Length - 1; $i++) {
                $dir = Join-Path $dir $parts[$i]
                [void][IO.Directory]::CreateDirectory($dir)
                Confirm-Directory $dir
            }
            $length = $reader.ReadInt32()
            if ($length -lt 0) { throw 'Invalid payload' }
            if ((Test-Path -LiteralPath $path) -and (Test-ExtractedPrefix $path $reader $length)) { continue }
            $file = [IO.File]::Open($path, 'CreateNew', 'Write', 'None')
            try {
                while ($length) {
                    $count = $reader.Read($buffer, 0, [Math]::Min($buffer.Length, $length))
                    if (!$count) { throw 'Truncated payload' }
                    $file.Write($buffer, 0, $count)
                    $length -= $count
                    Set-Phase 'extracting'
                }
            } finally { $file.Dispose() }
        }
    } finally { $reader.Dispose() }
}

function Save-Intent($journal, $state) {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($state | ConvertTo-Json -Compress))
    $tmp = "$journal.$([guid]::NewGuid())"
    $stream = [IO.File]::Open($tmp, 'CreateNew', 'Write', 'None')
    try { $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true) }
    finally { $stream.Dispose() }
    [IO.File]::Move($tmp, $journal)
}

function Confirm-Files($dir, $digest) {
    Confirm-Directory $dir
    $manifest = Join-Path $dir $identity.receipt
    if ((Get-Digest $manifest) -ine $digest) { throw 'Wrong inventory' }
    $expected = Get-Content -Raw -Encoding UTF8 -LiteralPath $manifest | ConvertFrom-Json
    $queue = [Collections.Generic.Queue[string]]::new()
    $queue.Enqueue($dir)
    $count = 0
    while ($queue.Count) {
        $parent = $queue.Dequeue()
        foreach ($entry in [IO.Directory]::GetFileSystemEntries($parent)) {
            $attr = [IO.File]::GetAttributes($entry)
            if ($attr -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected link' }
            if ($attr -band [IO.FileAttributes]::Directory) {
                if (![IO.Directory]::GetFileSystemEntries($entry).Length) { throw 'Unexpected folder' }
                $queue.Enqueue($entry)
            } elseif ($entry -ine $manifest) {
                $relative = $entry.Substring($dir.Length + 1).Replace('\','/')
                if ($relative -eq 'next-test-files.json' -or $expected.$relative -ine (Get-Digest $entry)) { throw 'File mismatch' }
                $count++
            }
        }
    }
    if (!$count -or $count -ne @($expected.PSObject.Properties).Count) { throw 'Unexpected payload' }
}

function Install-Beta {
    Set-Phase 'preflight'
    if (!$identity.fixture) { Confirm-Publisher $Source }
    Restore-Interrupted
    if (Test-Path -LiteralPath $removing) { Complete-Removal }
    if (Test-Path -LiteralPath $intent) {
        if ([IO.File]::GetAttributes($intent) -band [IO.FileAttributes]::ReparsePoint) { throw 'Unsafe journal' }
        $state = Get-Content -Raw -Encoding UTF8 -LiteralPath $intent | ConvertFrom-Json
        if ($state.phase -cne 'prepared' -or $state.id -cnotmatch '^[a-f0-9]{32}$' -or
            $state.setup -ne (Get-Digest $Source)) { throw 'Use the original Setup to recover' }
        Close-Extraction $state
        $incoming = Join-Path $programs ('.od-install-' + $state.id)
    } else {
        if (Test-Path -LiteralPath $root) { Start-Upgrade; return }
        foreach ($path in @($links) + $key) {
            if (Test-Path -LiteralPath $path) { throw 'Registration exists' }
        }
        Set-Phase 'extract'
        $state = @{ id = [guid]::NewGuid().ToString('N'); phase = 'prepared'; setup = Get-Digest $Source }
        $incoming = Open-Extraction $state 'first'
        Expand-Payload $incoming
        $state.digest = Get-Digest (Join-Path $incoming $identity.receipt)
        Confirm-Files $incoming $state.digest
        Save-Intent $intent $state
        Close-Extraction $state
        Set-Phase 'prepared'
    }
    if (Test-Path -LiteralPath $incoming) {
        Confirm-Files $incoming $state.digest
        [IO.Directory]::Move($incoming, $root)
    }
    Set-Phase 'promoted'
    Confirm-Tree $root $identity.version $state.digest
    Register-Beta $state.digest
    Set-Phase 'verified'
    [IO.File]::Delete($intent)
}

# At this boundary all owned payload entries have been handled. Only the two
# fixed metadata paths can still be removed, even when resuming from another Setup.
function Complete-Removal {
    $state = Read-Intent $removing
    if ($state.phase -cne 'unregister' -or $state.digest -notmatch '^[a-f0-9]{64}$' -or
        $state.uninstaller -notmatch '^[a-f0-9]{64}$' -or !$state.version) { throw 'Invalid removal record' }
    if (Test-Path -LiteralPath $root) {
        if ((Get-DirectoryId $root) -cne $state.directory) { throw 'Different installation' }
        foreach ($file in $receipt, $uninstall) {
            $expected = if ($file -eq $receipt) { $state.digest } else { $state.uninstaller }
            if ((Test-Path -LiteralPath $file) -and (Get-Digest $file) -ine $expected) { throw 'Changed metadata' }
        }
        $values.Inventory = $state.digest
        $values.DisplayVersion = $state.version
        Unregister-Beta
        Set-Phase 'unregistered'
        [IO.File]::Delete($receipt)
        Set-Phase 'receipt-removed'
        [IO.File]::Delete($uninstall)
        Set-Phase 'uninstaller-removed'
        if (![IO.Directory]::GetFileSystemEntries($root).Length) { [IO.Directory]::Delete($root) }
    }
    [IO.File]::Delete($removing)
    if ($state.changed) { exit 10 }
}

function Uninstall-Beta {
    if (Test-Path -LiteralPath $removing) { Complete-Removal; return }
    Confirm-Directory $root
    Set-Phase 'uninstall'
    if ((Test-Path -LiteralPath $intent) -or (Test-Path -LiteralPath $journal)) { throw 'Finish setup first' }
    $values.Inventory = Get-Digest $receipt
    if ($values.Inventory -ine (Get-ItemPropertyValue -LiteralPath $key -Name Inventory)) { throw 'Changed receipt' }
    $hashes = Get-Content -Raw -Encoding UTF8 -LiteralPath $receipt | ConvertFrom-Json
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
    $changed = $false
    foreach ($path in $files) {
        if ($path -ieq $uninstall -or $path -ieq $receipt) { continue }
        $relative = $path.Substring($root.Length + 1).Replace('\','/')
        if ($hashes.$relative -ine (Get-Digest $path)) { $changed = $true; continue }
        [IO.File]::Delete($path)
    }
    foreach ($dir in @($directories.Keys | Sort-Object Length -Descending)) {
        if (![IO.Directory]::GetFileSystemEntries($dir).Length) { [IO.Directory]::Delete($dir) }
    }
    Save-Intent $removing @{
        phase = 'unregister'; directory = Get-DirectoryId $root; version = $identity.version
        digest = $values.Inventory; uninstaller = Get-Digest $Source; changed = $changed
    }
    Set-Phase 'unregister'
    Complete-Removal
}

$mutex = [Threading.Mutex]::new($false, "Local\$id.Setup")
try {
    try { $held = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $held = $true }
    if (!$held) { throw 'Setup in progress' }
    [void][IO.Directory]::CreateDirectory($programs)
    Confirm-Directory $programs
    if ($Action -eq 'install') { Install-Beta } else { Uninstall-Beta }
} catch {
    [Console]::Error.WriteLine("Setup stage $phase failed at line $($_.InvocationInfo.ScriptLineNumber)")
    exit 1
} finally {
    if ($held) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
