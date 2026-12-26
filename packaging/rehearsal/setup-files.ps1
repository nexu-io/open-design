param([ValidateSet('install','uninstall')]$Action, [string]$Source)
$ErrorActionPreference = 'Stop'
# Do not inherit a PowerShell 7 module path from the caller.
$env:PSModulePath = Join-Path $PSHOME 'Modules'
$stage = $PSScriptRoot
$phase = 'bootstrap'
function Write-SetupFailure($failure) {
    # Exception text, command lines and paths can contain user data.
    $code = $failure.Exception.GetBaseException().HResult
    $message = "Setup stage $phase failed at line $($failure.InvocationInfo.ScriptLineNumber) HRESULT=$code"
    [Console]::Error.WriteLine($message)
    try {
        $log = Join-Path ([IO.Path]::GetTempPath()) "OpenDesign-Setup-$([guid]::NewGuid()).log"
        $stream = [IO.File]::Open($log, 'CreateNew', 'Write', 'None')
        try {
            $bytes = [Text.Encoding]::UTF8.GetBytes($message)
            $stream.Write($bytes, 0, $bytes.Length)
        } finally { $stream.Dispose() }
    } catch {} # Diagnostics must not change the result.
}
trap { Write-SetupFailure $_; exit 1 }
. (Join-Path $stage 'registration.ps1')
. (Join-Path $stage 'transaction.ps1')
$entries = @($identity.files) + "Uninstall $name.exe" + $identity.receipt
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

# A newer Setup can finish an older installation or removal. Use the
# verified transaction version for the receipt and registration checks,
# without changing the incoming package identity for a subsequent upgrade.
function Set-InstalledActivation($state, [bool]$remove) {
    if ($identity.appId -cne $id -or $identity.internalName -cne $name) { return }
    $identity = $identity.PSObject.Copy()
    $identity.version = $state.version
    Set-BetaActivation $remove
}

# Never merge an unregistered tree into executable search paths. Keep its
# directory identity and all contents together in a fresh sibling instead.
function Confirm-Leftovers {
    Confirm-Directory $root
    $reserved = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($file in $entries) { [void]$reserved.Add($file.Replace('/', '\')) }
    $queue = [Collections.Generic.Queue[string]]::new()
    $queue.Enqueue($root)
    while ($queue.Count) {
        foreach ($path in [IO.Directory]::GetFileSystemEntries($queue.Dequeue())) {
            $attr = [IO.File]::GetAttributes($path)
            $relative = $path.Substring($root.Length + 1).Replace('/', '\')
            if (($attr -band [IO.FileAttributes]::ReparsePoint) -or $reserved.Contains($relative)) {
                throw 'Unowned installation files'
            }
            if ($attr -band [IO.FileAttributes]::Directory) { $queue.Enqueue($path) }
        }
    }
}

function Complete-Install($state) {
    $incoming = Get-Incoming $state
    if (Test-Path -LiteralPath $incoming) {
        if ((Get-DirectoryId $incoming) -cne $state.directory) { throw 'Staging directory changed' }
        Confirm-Tree $incoming $state.version $state.digest
        if ($state.leftovers -and !(Test-Missing $root)) {
            if ((Test-Path -LiteralPath $key) -or (Get-DirectoryId $root) -cne $state.leftovers) {
                throw 'Unowned installation files'
            }
            Confirm-Leftovers
            $saved = Join-Path $programs "$name - Saved files $([guid]::NewGuid())"
            [IO.Directory]::Move($root, $saved)
            if ((Get-DirectoryId $saved) -cne $state.leftovers) { throw 'Different saved directory' }
            Set-Phase 'preserved'
        }
        [IO.Directory]::Move($incoming, $root)
    }
    Set-Phase 'promoted'
    if ((Get-DirectoryId $root) -cne $state.directory) { throw 'Different installation' }
    Confirm-Tree $root $state.version $state.digest
    Register-Beta $state.version $state.digest
    Set-Phase 'verified'
    Set-InstalledActivation $state $false
    [IO.File]::Delete($journal)
    if ($state.leftovers) { $script:preservedFiles = $true }
}

function Install-Beta($state) {
    $upgrade = Test-Path -LiteralPath $key
    if ($upgrade) {
        if (Test-Missing $root) { throw 'Registration exists' }
        $record = Get-UpgradeBase
    } elseif (!(Test-Missing $root)) {
        $leftovers = Get-DirectoryId $root
        Confirm-Leftovers
    }
    if (!$state) {
        $state = @{ id = [guid]::NewGuid().ToString('N'); setup = Get-Digest $Source; version = $identity.version }
        $incoming = Get-Incoming $state
        [void][IO.Directory]::CreateDirectory($incoming)
        $state.directory = Get-DirectoryId $incoming
        Save-Intent $state 'extracting'
    }
    $incoming = Get-Incoming $state
    Set-Phase 'extract'
    Expand-Payload $incoming
    $state.digest = Get-Digest (Join-Path $incoming $identity.receipt)
    Confirm-Tree $incoming $identity.version $state.digest
    if ($upgrade) {
        $state.before = $record.DisplayVersion
        $state.oldHash = $record.Inventory
        Upgrade-Beta $state $incoming
        # A failed or interrupted switch must leave the previous handler intact.
        Set-InstalledActivation $state $false
    } else {
        $state.leftovers = $leftovers
        Save-Intent $state 'prepared'
        Set-Phase 'prepared'
        Complete-Install $state
    }
}

function Remove-VerifiedFile($path, $expected) {
    return [SetupDirectory]::RemoveVerified($root, $path, $expected)
}

# A newer installer may resume this removal. Walk the previous receipt, never
# the new payload list. Only normalized relative names below the old root qualify.
function Remove-Payload($state) {
    if ($state.digest -ine (Get-ItemPropertyValue -LiteralPath $key -Name Inventory) -or
        ([IO.File]::GetAttributes($receipt) -band [IO.FileAttributes]::ReparsePoint) -or
        $state.uninstaller -ine (Get-Digest $uninstall)) {
        throw 'Changed removal inventory'
    }
    # Parse exactly the inventory bytes we authenticated, even during a rename.
    $inputFile = [IO.File]::OpenRead($receipt)
    try {
        if ((Get-FileHash -InputStream $inputFile -Algorithm SHA256).Hash -ine $state.digest) {
            throw 'Changed removal inventory'
        }
        $inputFile.Position = 0
        $reader = [IO.StreamReader]::new($inputFile)
        try { $hashes = $reader.ReadToEnd() | ConvertFrom-Json }
        finally { $reader.Dispose() }
    } finally { $inputFile.Dispose() }
    $directories = @{}
    $files = foreach ($entry in $hashes.PSObject.Properties) {
        $relative = $entry.Name
        if ($relative -match '[:\\]|(^|/)(\.{1,2}|)(/|$)|[. ](/|$)' -or $entry.Value -notmatch '^[a-f0-9]{64}$') {
            throw 'Invalid removal inventory'
        }
        $path = $root
        $parts = $relative.Split('/')
        for ($i = 0; $i -lt $parts.Length - 1; $i++) {
            $path = Join-Path $path $parts[$i]
            if (Test-Path -LiteralPath $path) { Confirm-Directory $path; $directories[$path] = 1 }
        }
        $path = Join-Path $path $parts[-1]
        if (Test-Path -LiteralPath $path) {
            if ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked file' }
            [IO.File]::Open($path, 'Open', 'Read', 'None').Dispose()
            if ($path -ine $uninstall -and $path -ine $receipt) { @{ path = $path; digest = $entry.Value } }
        }
    }
    if (!$state.phase) { Save-Intent $state 'removing' }
    Set-Phase 'removing'
    foreach ($file in $files) {
        if (!(Remove-VerifiedFile $file.path $file.digest)) { $state.changed = $true; continue }
        Set-Phase 'payload-removed'
    }
    foreach ($dir in @($directories.Keys | Sort-Object Length -Descending)) {
        if (![IO.Directory]::GetFileSystemEntries($dir).Length) { [IO.Directory]::Delete($dir) }
    }
    Save-Intent $state 'unregister'
    Set-Phase 'unregister'
}

function Complete-Removal($state) {
    if ($state.digest -notmatch '^[a-f0-9]{64}$' -or $state.uninstaller -notmatch '^[a-f0-9]{64}$' -or
        !$state.version) { throw 'Invalid removal record' }
    if (Test-Path -LiteralPath $root) {
        if ((Get-DirectoryId $root) -cne $state.directory) { throw 'Different installation' }
        if ($state.phase -cne 'unregister') { Remove-Payload $state }
        foreach ($file in $receipt, $uninstall) {
            $expected = if ($file -eq $receipt) { $state.digest } else { $state.uninstaller }
            if ((Test-Path -LiteralPath $file) -and (Get-Digest $file) -ine $expected) { throw 'Changed metadata' }
        }
        Set-InstalledActivation $state $true
        Unregister-Beta $state.version $state.digest
        Set-Phase 'unregistered'
        if (!(Remove-VerifiedFile $receipt $state.digest)) { throw 'Changed metadata' }
        Set-Phase 'receipt-removed'
        if (!(Remove-VerifiedFile $uninstall $state.uninstaller)) { throw 'Changed metadata' }
        Set-Phase 'uninstaller-removed'
        if (![IO.Directory]::GetFileSystemEntries($root).Length) { [IO.Directory]::Delete($root) }
    }
    [IO.File]::Delete($journal)
    if ($state.changed -and $Action -ne 'install') { exit 10 }
}

function Uninstall-Beta {
    Set-Phase 'uninstall'
    Confirm-Directory $root
    Complete-Removal @{
        directory = Get-DirectoryId $root; version = $identity.version
        digest = Get-Digest $receipt; uninstaller = Get-Digest $Source; changed = $false
    }
}

$mutex = [Threading.Mutex]::new($false, "Local\$id.Setup")
try {
    try { $held = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $held = $true }
    if (!$held) { throw 'Setup in progress' }
    [void][IO.Directory]::CreateDirectory($programs)
    Confirm-Directory $programs
    Invoke-Setup $Action
    if ($preservedFiles) { exit 14 }
} catch {
    # Only a fully verified same-version installation can offer to launch.
    switch -CaseSensitive ($_.Exception.Message) {
        'Already installed' { exit 11 }
        'Newer version installed' { exit 12 }
        'Application running' { exit 13 }
    }
    Write-SetupFailure $_
    if ($_.Exception.Message -ceq 'Unowned installation files') { exit 15 }
    exit 1
} finally {
    if ($held) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
