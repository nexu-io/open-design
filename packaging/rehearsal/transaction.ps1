# Setup owns all renames. The helper and interactive installer share the same contract.
$journal = Join-Path $programs ".$id.pending"

# One active journal for both entry points. Flush the successor before atomically
# replacing the old phase. A crash leaves either phase independently resumable.
function Save-Intent($state, $phase) {
    $replace = $state.phase
    $state.phase = $phase
    $bytes = [Text.Encoding]::UTF8.GetBytes(($state | ConvertTo-Json -Compress))
    $tmp = "$journal.$([guid]::NewGuid())"
    $stream = [IO.File]::Open($tmp, 'CreateNew', 'Write', 'None')
    try { $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true) }
    finally { $stream.Dispose() }
    if ($replace) { [IO.File]::Replace($tmp, $journal, [NullString]::Value) }
    else { [IO.File]::Move($tmp, $journal) }
}

function Get-Incoming($state) {
    if ($state.id -cnotmatch '^[a-f0-9]{32}$') { throw 'Invalid staging identity' }
    return Join-Path $programs ('.od-install-' + $state.id)
}

# Only absence can retire a lost stage. Access errors and changed identities must still stop recovery.
function Test-Missing($path) {
    try { [void][IO.File]::GetAttributes($path); return $false }
    catch [IO.FileNotFoundException], [IO.DirectoryNotFoundException] { return $true }
}

function Move-Leftovers($saved, $expected) {
    [SetupDirectory]::Preserve($root, $saved, $expected)
}

function Close-Prepared($state) {
    # Keep one durable relative-name receipt per preserved tree, even if
    # the incoming directory disappeared and a new transaction must start.
    if ($state.leftovers -and $script:preservedFiles -ceq $state.savedName) {
        [IO.File]::Move($journal, (Join-Path $programs ".$id.$($state.id).saved.json"))
    } else { [IO.File]::Delete($journal) }
}

function Invoke-Setup($action) {
    Set-Phase 'preflight'
    $install = $action -eq 'install'
    if ($install -and !$identity.fixture) { Confirm-Publisher $Source }
    $resume = $null
    if (Test-Path -LiteralPath $journal) {
        if ([IO.File]::GetAttributes($journal) -band [IO.FileAttributes]::ReparsePoint) { throw 'Unsafe journal' }
        $saved = Get-Content -Raw -Encoding UTF8 -LiteralPath $journal | ConvertFrom-Json
        $state = @{}
        foreach ($field in $saved.PSObject.Properties) { $state[$field.Name] = $field.Value }
        switch -CaseSensitive ($state.phase) {
            'extracting' {
                $incoming = Get-Incoming $state
                $missing = Test-Missing $incoming
                if (!$missing -and (Get-DirectoryId $incoming) -cne $state.directory) { throw 'Staging directory changed' }
                if (!$missing -and $install -and $state.setup -eq (Get-Digest $Source)) {
                    $resume = $state
                } else {
                    # The other package cannot authenticate partial bytes. Retain
                    # them for inspection without blocking uninstall or reinstall.
                    [IO.File]::Delete($journal)
                    if (!$install -and !(Test-Path -LiteralPath $root)) { return }
                }
            }
            'prepared' {
                $installed = Complete-Install $state
                Close-Prepared $state
                if (!$installed -and !$install) { return }
                if ($installed -and $install -and $state.setup -eq (Get-Digest $Source)) { return }
            }
            'switching' {
                Restore-Interrupted $state
                if ($install) { throw 'Previous version restored. Retry setup to upgrade.' }
            }
            { $_ -cin 'removing','unregister' } {
                Complete-Removal $state
                if (!$install) { return }
            }
            default { throw 'Unknown Setup phase' }
        }
    }
    if ($install) { Install-Beta $resume } else { Uninstall-Beta }
}

function Convert-BetaVersion([string]$value) {
    if ($value -cnotmatch '^(?:(?:0|[1-9][0-9]{0,5})\.){2}(?:0|[1-9][0-9]{0,5})-beta\.(?:0|[1-9][0-9]{0,5})$') {
        throw 'Expected a canonical beta version'
    }
    return [version]($value.Replace('-beta.', '.'))
}

function Confirm-Publisher($path) {
    $sig = Get-AuthenticodeSignature -LiteralPath $path
    if ($sig.Status -ne 'Valid' -or !$sig.TimeStamperCertificate -or
        $sig.SignerCertificate.Issuer -notlike '*Certum*' -or
        $sig.SignerCertificate.GetNameInfo('SimpleName', $false) -cne $identity.publisher) {
        throw 'Unexpected publisher'
    }
}

function Confirm-Tree($dir, $version, $digest) {
    Confirm-Files $dir $digest
    if ($identity.fixture) { return }
    $app = Join-Path $dir "$name.exe"
    Confirm-Publisher $app
    Confirm-Publisher (Join-Path $dir "Uninstall $name.exe")
    $reader = [IO.BinaryReader]::new([IO.File]::OpenRead($app))
    try {
        $reader.BaseStream.Position = 60
        $reader.BaseStream.Position = $reader.ReadInt32()
        if ($reader.ReadUInt32() -ne 17744 -or $reader.ReadUInt16() -ne 34404) { throw 'Expected x64' }
    } finally { $reader.Dispose() }
    $pkg = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $dir 'resources/app/package.json') | ConvertFrom-Json
    if ($pkg.name -cne $identity.packageName -or $pkg.productName -cne $name -or
        $pkg.main -cne 'internal.mjs' -or $pkg.version -cne $version) { throw 'Unexpected package' }
}

function Get-DirectoryId($dir) { return [SetupDirectory]::Identity($dir) }

function Confirm-Stopped {
    if (Get-Process -Name $name -ErrorAction SilentlyContinue | Where-Object { !$_.Path -or $_.Path -ieq $exe }) {
        throw 'Application running'
    }
}

function Move-Tree($from, $to) {
    for ($attempt = 1; $attempt -le 5; $attempt++) {
        Confirm-Directory $from
        try { [IO.Directory]::Move($from, $to); return }
        catch [IO.IOException], [UnauthorizedAccessException] {
            if ($attempt -eq 5) { throw }
            [Threading.Thread]::Sleep(400)
        }
    }
}

# Upgrade changes the version and receipt hash and fills missing publisher metadata.
# Shortcuts, commands and login entries point to the same fixed path throughout.
function Confirm-Owner($state) {
    $record = Get-ItemProperty -LiteralPath $key
    if ($record.DisplayVersion -cnotin $state.before, $state.version -or
        $record.Inventory -notin $state.oldHash, $state.digest) { throw 'Registration changed' }
    Confirm-Record $record.DisplayVersion $record.Inventory
}
function Set-Version($state, $version, $digest) {
    Confirm-Owner $state
    Set-ItemProperty -LiteralPath $key -Name DisplayVersion -Value $version
    Set-ItemProperty -LiteralPath $key -Name Inventory -Value $digest
    Confirm-Record $version $digest
}

function Restore-Interrupted($state) {
    if ($identity.fixture -or $state.id -cnotmatch '^[a-f0-9]{32}$' -or
        $state.oldHash -notmatch '^[a-f0-9]{64}$' -or $state.digest -notmatch '^[a-f0-9]{64}$' -or
        (Convert-BetaVersion $state.before) -ge (Convert-BetaVersion $state.version)) { throw 'Invalid recovery state' }
    $work = Join-Path $programs ".$id.$($state.id)"
    Confirm-Directory $work
    $previous = Join-Path $work 'previous'
    Confirm-Stopped
    Confirm-Owner $state
    if (Test-Path -LiteralPath $previous) {
        if ((Get-DirectoryId $previous) -cne $state.oldDirectory) { throw 'Different backup' }
        Confirm-Tree $previous $state.before $state.oldHash
        if (Test-Path -LiteralPath $root) {
            if ((Get-DirectoryId $root) -cne $state.directory) { throw 'Different installation' }
            Move-Tree $root (Join-Path $work 'incomplete')
        }
        Move-Tree $previous $root
    }
    if ((Get-DirectoryId $root) -cne $state.oldDirectory) { throw 'Different original' }
    Confirm-Tree $root $state.before $state.oldHash
    Set-Version $state $state.before $state.oldHash
    Repair-Links
    [IO.File]::Move($journal, (Join-Path $work 'restored.json'))
    $script:restored = $true
}

function Upgrade-Beta($state, $incoming) {
    $work = Join-Path $programs ".$id.$($state.id)"
    [void][IO.Directory]::CreateDirectory($work)
    Confirm-Directory $work
    $previous = Join-Path $work 'previous'
    $rescue = Join-Path $work 'OpenDesign-Setup.exe'
    if (!(Test-Path -LiteralPath $rescue)) {
        $copy = Join-Path $work "$([guid]::NewGuid()).exe"
        [IO.File]::Copy($Source, $copy)
        [IO.File]::Move($copy, $rescue)
    }
    Confirm-Publisher $rescue
    if ((Get-Digest $Source) -ne (Get-Digest $rescue)) { throw 'Setup copy changed' }
    Confirm-Tree $root $state.before $state.oldHash
    Confirm-Record $state.before $state.oldHash
    Confirm-Stopped
    $state.oldDirectory = Get-DirectoryId $root
    if ((Get-DirectoryId $incoming) -cne $state.directory) { throw 'Staging directory changed' }
    Save-Intent $state 'switching'
    Set-Phase 'switching'
    try {
        Set-Phase 'backup'
        Move-Tree $root $previous
        Set-Phase 'promote'
        Move-Tree $incoming $root
        if ((Get-DirectoryId $root) -cne $state.directory) { throw 'Different installation' }
        Confirm-Tree $root $state.version $state.digest
        Set-Phase 'switch-registration'
        Set-Version $state $state.version $state.digest
        Add-MissingPublisher
        Repair-Links
        [IO.File]::Move($journal, (Join-Path $work 'committed.json'))
    } catch {
        Restore-Interrupted $state
        throw
    }
}

function Get-UpgradeBase {
    if ($identity.fixture) { throw 'Unsigned fixtures cannot upgrade installed applications' }
    $record = Get-ItemProperty -LiteralPath $key
    $installed = Convert-BetaVersion $record.DisplayVersion
    $incoming = Convert-BetaVersion $identity.version
    Confirm-Stopped
    Confirm-Record $record.DisplayVersion $record.Inventory
    Confirm-Tree $root $record.DisplayVersion $record.Inventory
    if ($installed -eq $incoming) { throw 'Already installed' }
    if ($installed -gt $incoming) { throw 'Newer version installed' }
    return $record
}
