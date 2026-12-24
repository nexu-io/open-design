# Setup owns all renames. The helper and interactive installer share the same contract.
$journal = Join-Path $programs ".$id.pending"
$extracting = Join-Path $programs ".$id.extracting"
$removing = Join-Path $programs ".$id.removing"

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

# The only registration values that change are version and receipt hash.
# Shortcuts, commands and login entries point to the same fixed path throughout.
function Confirm-Owner($state) {
    $record = Get-ItemProperty -LiteralPath $key
    if ($record.DisplayVersion -cnotin $state.before, $state.after -or
        $record.Inventory -notin $state.oldHash, $state.newHash) { throw 'Registration changed' }
    Confirm-Record $record.DisplayVersion $record.Inventory
}
function Set-Version($state, $version, $digest) {
    Confirm-Owner $state
    Set-ItemProperty -LiteralPath $key -Name DisplayVersion -Value $version
    Set-ItemProperty -LiteralPath $key -Name Inventory -Value $digest
    Confirm-Record $version $digest
}

function Restore-Interrupted {
    if (!(Test-Path -LiteralPath $journal)) { return }
    if ($identity.fixture -or ([IO.File]::GetAttributes($journal) -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Unsafe recovery'
    }
    $state = Get-Content -Raw -Encoding UTF8 -LiteralPath $journal | ConvertFrom-Json
    if ($state.phase -cne 'pending' -or $state.id -cnotmatch '^[a-f0-9]{32}$' -or
        $state.oldHash -notmatch '^[a-f0-9]{64}$' -or $state.newHash -notmatch '^[a-f0-9]{64}$' -or
        (Convert-BetaVersion $state.before) -ge (Convert-BetaVersion $state.after)) { throw 'Invalid recovery state' }
    Close-Extraction $state
    $work = Join-Path $programs ".$id.$($state.id)"
    Confirm-Directory $work
    $previous = Join-Path $work 'previous'
    Confirm-Stopped
    Confirm-Owner $state
    if (Test-Path -LiteralPath $previous) {
        if ((Get-DirectoryId $previous) -cne $state.oldDirectory) { throw 'Different backup' }
        Confirm-Tree $previous $state.before $state.oldHash
        if (Test-Path -LiteralPath $root) {
            if ((Get-DirectoryId $root) -cne $state.newDirectory) { throw 'Different installation' }
            Move-Tree $root (Join-Path $work 'incomplete')
        }
        Move-Tree $previous $root
    }
    if ((Get-DirectoryId $root) -cne $state.oldDirectory) { throw 'Different original' }
    Confirm-Tree $root $state.before $state.oldHash
    Set-Version $state $state.before $state.oldHash
    Repair-Links
    [IO.File]::Move($journal, (Join-Path $work 'restored.json'))
    throw 'Previous version restored. Retry setup to upgrade.'
}

function Upgrade-Beta($work, $state, $incoming) {
    $previous = Join-Path $work 'previous'
    $rescue = Join-Path $work 'OpenDesign-Setup.exe'
    if (!(Test-Path -LiteralPath $rescue)) { [IO.File]::Copy($Source, $rescue) }
    Confirm-Publisher $rescue
    if ((Get-Digest $Source) -ne (Get-Digest $rescue)) { throw 'Setup copy changed' }
    Confirm-Tree $root $state.before $state.oldHash
    Confirm-Record $state.before $state.oldHash
    Confirm-Stopped
    $state.oldDirectory = Get-DirectoryId $root
    $state.newDirectory = Get-DirectoryId $incoming
    Save-Intent $journal $state
    Close-Extraction $state
    try {
        Set-Phase 'backup'
        Move-Tree $root $previous
        Set-Phase 'promote'
        Move-Tree $incoming $root
        if ((Get-DirectoryId $root) -cne $state.newDirectory) { throw 'Different installation' }
        Confirm-Tree $root $state.after $state.newHash
        Set-Phase 'switch-registration'
        Set-Version $state $state.after $state.newHash
        Repair-Links
        [IO.File]::Move($journal, (Join-Path $work 'committed.json'))
    } catch {
        Restore-Interrupted
        throw
    }
}

function Start-Upgrade {
    if ($identity.fixture) { throw 'Unsigned fixtures cannot upgrade installed applications' }
    $record = Get-ItemProperty -LiteralPath $key
    if ((Convert-BetaVersion $record.DisplayVersion) -ge (Convert-BetaVersion $identity.version)) {
        throw 'Expected a higher version'
    }
    $state = @{
        id = [guid]::NewGuid().ToString('N'); phase = 'pending'
        before = $record.DisplayVersion; oldHash = $record.Inventory; after = $identity.version
    }
    Confirm-Stopped
    Confirm-Record $state.before $state.oldHash
    Confirm-Tree $root $state.before $state.oldHash
    $incoming = Open-Extraction $state 'upgrade'
    $work = Split-Path -Parent $incoming
    Set-Phase 'stage-upgrade'
    Expand-Payload $incoming
    $state.newHash = Get-Digest (Join-Path $incoming $identity.receipt)
    Confirm-Tree $incoming $state.after $state.newHash
    Upgrade-Beta $work $state $incoming
}
