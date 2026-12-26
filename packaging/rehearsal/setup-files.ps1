param([ValidateSet('install','uninstall')]$Action, [string]$Source)
$ErrorActionPreference = 'Stop'
$tempPath = if ($env:TMP) { $env:TMP } else { $env:TEMP }
if ($tempPath.Length -ge 260) {
    [Console]::Error.WriteLine('Setup stage temporary-directory failed Win32=206. The temporary path is too long. Set TMP and TEMP to a shorter private folder and retry.')
    exit 206
}
# Do not inherit a PowerShell 7 module path from the caller.
$env:PSModulePath = Join-Path $PSHOME 'Modules'
$stage = $PSScriptRoot
$phase = 'bootstrap'
$script:lockRetries = 0
function Get-SetupErrorCode($exception) {
    $cause = $exception.GetBaseException()
    if ($cause -is [ComponentModel.Win32Exception]) { return $cause.NativeErrorCode }
    if (($cause.HResult -band 0xffff0000) -eq 0x80070000) { return $cause.HResult -band 0xffff }
    return 0
}
function Test-RetryableIO($exception) {
    # ERROR_SHARING_VIOLATION, ERROR_LOCK_VIOLATION, ERROR_USER_MAPPED_FILE
    $code = Get-SetupErrorCode $exception
    # A mapped image can deny DELETE. Only retry the verified operation.
    return $code -in 32,33,1224 -or ($code -eq 5 -and $phase -eq 'verified-delete')
}
function Write-SetupNote($path, $bytes) {
    try {
        $stream = [IO.File]::Open($path, 'CreateNew', 'Write', 'None')
        try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
    } catch {} # Optional diagnostics must not change the result.
}
$defaultHint = 'Setup could not verify or install OpenDesign. Check the application folder and shortcuts, then retry.'
function Write-SetupFailure($failure, $hint = $defaultHint) {
    # Exception text, command lines and paths can contain user data.
    $code = $failure.Exception.GetBaseException().HResult
    $native = Get-SetupErrorCode $failure.Exception
    $message = "Setup stage $phase failed at line $($failure.InvocationInfo.ScriptLineNumber) HRESULT=$code Win32=$native retries=$([int]$script:lockRetries). $hint"
    if ($script:preservedFiles) { $message += " Saved folder: $script:preservedFiles" }
    [Console]::Error.WriteLine($message)
    try {
        $log = Join-Path ([IO.Path]::GetTempPath()) "OpenDesign-Setup-$([guid]::NewGuid()).log"
        Write-SetupNote $log ([Text.Encoding]::UTF8.GetBytes($message))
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

# Walk real directories only. An unreadable entry is a failure, never
# evidence that a path is absent or safe to replace.
function Get-TreeEntries($dir) {
    $queue = [Collections.Generic.Queue[string]]::new()
    $queue.Enqueue($dir)
    while ($queue.Count) {
        $parent = $queue.Dequeue()
        foreach ($path in [IO.Directory]::GetFileSystemEntries($parent)) {
            $attr = [IO.File]::GetAttributes($path)
            if ($attr -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected link' }
            $folder = [bool]($attr -band [IO.FileAttributes]::Directory)
            if ($folder) { $queue.Enqueue($path) }
            @{ path = $path; relative = $path.Substring($dir.Length + 1).Replace('\','/'); folder = $folder }
        }
    }
}

function Confirm-Files($dir, $digest) {
    Confirm-Directory $dir
    $manifest = Join-Path $dir $identity.receipt
    if ((Get-Digest $manifest) -ine $digest) { throw 'Wrong inventory' }
    $expected = Get-Content -Raw -Encoding UTF8 -LiteralPath $manifest | ConvertFrom-Json
    $count = 0
    foreach ($entry in Get-TreeEntries $dir) {
        if ($entry.folder) {
            if (![IO.Directory]::GetFileSystemEntries($entry.path).Length) { throw 'Unexpected folder' }
        } elseif ($entry.path -ine $manifest) {
            $relative = $entry.relative
            if ($relative -eq 'next-test-files.json' -or $expected.$relative -ine (Get-Digest $entry.path)) { throw 'File mismatch' }
            $count++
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
function Get-LeftoverDirectory {
    if (Test-Path -LiteralPath $key) { throw 'Unowned installation files' }
    $directory = Get-DirectoryId $root
    $reserved = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($file in $entries) { [void]$reserved.Add($file.Replace('\', '/')) }
    foreach ($entry in Get-TreeEntries $root) {
        if ($reserved.Contains($entry.relative)) { throw 'Unowned installation files' }
    }
    return $directory
}

function Complete-Install($state) {
    $incoming = Get-Incoming $state
    $staged = !(Test-Missing $incoming)
    if ($staged) {
        if ((Get-DirectoryId $incoming) -cne $state.directory) { throw 'Staging directory changed' }
        Confirm-Tree $incoming $state.version $state.digest
    }
    $current = if (!(Test-Missing $root)) { Get-DirectoryId $root }
    if ($current -and $current -cnotin $state.directory,$state.leftovers) { throw 'Different installation' }
    if ($staged -and (Test-Path -LiteralPath $key)) { throw 'Registration exists' }
    if ($state.leftovers) {
        if ($state.savedName -cne "$name - Saved files $($state.id)") { throw 'Unexpected saved name' }
        $saved = Join-Path $programs $state.savedName
        if ($current -ceq $state.leftovers) {
            if ((Get-LeftoverDirectory) -cne $state.leftovers) { throw 'Different installation' }
            if (!$staged) { return $false }
            Move-Leftovers $saved $state.leftovers
        }
        # A user may have taken the saved tree elsewhere after the rename.
        $location = if (Test-Missing $saved) { 'unconfirmed' } else {
            if ((Get-DirectoryId $saved) -cne $state.leftovers) { throw 'Different saved directory' }
            $script:preservedFiles = $state.savedName
        }
        if ($location -ne $state.savedLocation) { $state.savedLocation = $location; Save-Intent $state 'prepared' }
        Set-Phase 'preserved'
    }
    if ($staged) { [IO.Directory]::Move($incoming, $root) }
    elseif (!$current) { return $false }
    Set-Phase 'promoted'
    if ((Get-DirectoryId $root) -cne $state.directory) { throw 'Different installation' }
    Confirm-Tree $root $state.version $state.digest
    Register-Beta $state.version $state.digest
    Set-Phase 'verified'
    Set-InstalledActivation $state $false
    return $true
}

function Install-Beta($state) {
    $leftovers = $null
    $upgrade = Test-Path -LiteralPath $key
    if ($upgrade) {
        if (Test-Missing $root) { throw 'Registration exists' }
        $record = Get-UpgradeBase
    } elseif (!(Test-Missing $root)) {
        $leftovers = Get-LeftoverDirectory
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
        if ($leftovers) { $state.savedName = "$name - Saved files $($state.id)" }
        Save-Intent $state 'prepared'
        Set-Phase 'prepared'
        if (!(Complete-Install $state)) { throw 'Lost staging directory' }
        Close-Prepared $state
    }
}

# Share one ten-second retry budget across setup or removal. Reopen and reverify on
# every attempt. Never retry ownership or reparse failures.
function Invoke-SetupIO([scriptblock]$operation) {
    while ($true) {
        try { return & $operation }
        catch {
            if (!(Test-RetryableIO $_.Exception) -or $script:lockRetries -ge 40) { throw }
            if (!$script:lockRetries) { Write-SetupFailure $_ 'A file is in use or access is denied. Retrying automatically.' }
            $script:lockRetries++
            [Threading.Thread]::Sleep(250)
        }
    }
}

function Remove-VerifiedFile($path, $expected, $parent = $root) {
    Set-Phase 'verified-delete'
    Invoke-SetupIO { [SetupDirectory]::RemoveVerified($parent, $path, $expected) }
}

# A newer installer may resume this removal. Walk the previous receipt, never
# the new payload list. Only normalized relative names below the old root qualify.
function Remove-Payload($state) {
    Set-Phase 'removal-inventory'
    if ($state.digest -ine (Get-ItemPropertyValue -LiteralPath $key -Name Inventory) -or
        ([IO.File]::GetAttributes($receipt) -band [IO.FileAttributes]::ReparsePoint) -or
        $state.uninstaller -ine (Invoke-SetupIO { Get-Digest $uninstall })) {
        throw 'Changed removal inventory'
    }
    # Parse exactly the inventory bytes we authenticated, even during a rename.
    $inputFile = Invoke-SetupIO { [IO.File]::OpenRead($receipt) }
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
            Set-Phase 'exclusive-open'
            Invoke-SetupIO { [IO.File]::Open($path, 'Open', 'Read', 'None').Dispose() }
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
    Set-Phase 'uninstall-preflight'
    Confirm-Directory $root
    Complete-Removal @{
        directory = Get-DirectoryId $root; version = $identity.version
        digest = Invoke-SetupIO { Get-Digest $receipt }
        uninstaller = Invoke-SetupIO { Get-Digest $Source }
        changed = $false
    }
}

$mutex = [Threading.Mutex]::new($false, "Local\$id.Setup")
try {
    try { $held = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $held = $true }
    if (!$held) { throw 'Setup in progress' }
    if ($Action -eq 'install') {
        Set-Phase 'target-path'
        # The incoming directory is longer than the final program directory.
        $incoming = Get-Incoming @{ id = '0' * 32 }
        foreach ($relative in $entries) {
            if ($incoming.Length + 1 + $relative.Length -ge 260) { throw [IO.PathTooLongException]::new() }
        }
        foreach ($link in $links) {
            if ($link.Length -ge 260) { throw [IO.PathTooLongException]::new() }
        }
        Set-Phase 'source-open'
        # Hold a shared read handle through verification, extraction and recovery.
        $sourceHandle = Invoke-SetupIO { [IO.File]::OpenRead($Source) }
    }
    [void][IO.Directory]::CreateDirectory($programs)
    Confirm-Directory $programs
    Invoke-Setup $Action
    if ($Action -eq 'install' -and $links.Count -lt 2) { [Console]::Out.Write('MissingShortcutFolder') }
    if ($preservedFiles) { exit 14 }
} catch {
    $failure = $_
    $retryable = Test-RetryableIO $failure.Exception
    $code, $hint = if ($failure.Exception.Message -ceq 'Different saved directory') {
        18, 'The saved folder was replaced. Check the saved folder under Programs and retry.'
    } elseif ($Action -eq 'uninstall') {
        if ($retryable) { 16, 'Files are in use or access is denied. Close OpenDesign, check permissions and retry.' }
        else { 1, 'OpenDesign could not be uninstalled. Quit OpenDesign and retry.' }
    } elseif ($phase -eq 'source-open' -and $retryable) {
        32, 'The installer file is in use. Wait for scanning to finish and retry.'
    } elseif ($failure.Exception.GetBaseException() -is [IO.PathTooLongException]) {
        206, 'The installation path is too long. Use a Windows profile with a shorter path and retry.'
    } elseif ($script:restored) {
        17, 'The upgrade was interrupted. The previous version was restored. Retry setup to upgrade.'
    } else {
        switch -CaseSensitive ($failure.Exception.Message) {
            'Already installed' { exit 11 }
            'Newer version installed' { 12, 'A newer version of OpenDesign is installed. You cannot install an older version.' }
            'Application running' { 13, 'OpenDesign is running. Quit OpenDesign and try again.' }
            'Unowned installation files' { 15, 'Setup found files it cannot verify. Move the OpenDesign Next Test folder under Programs to a safe location and retry.' }
            default { 1, $defaultHint }
        }
    }
    Write-SetupFailure $failure $hint
    exit $code
} finally {
    if ($script:preservedFiles) {
        Write-SetupNote (Join-Path $stage 'saved.txt') ([Text.Encoding]::Unicode.GetBytes($script:preservedFiles))
    }
    if ($sourceHandle) { $sourceHandle.Dispose() }
    if ($held) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
