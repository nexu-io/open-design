# Loaded by Setup and by the independent post-install check.
$identity = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $stage 'identity.json') | ConvertFrom-Json
$name = $identity.internalName
$id = $identity.appId
$programs = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs'
$root = Join-Path $programs $name
$exe = Join-Path $root "$name.exe"
$uninstall = Join-Path $root "Uninstall $name.exe"
$key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$id"
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$links = @(foreach ($folder in 'Programs','DesktopDirectory') {
    $directory = ([Environment]::GetFolderPath($folder))
    if ($directory -and [IO.Directory]::Exists($directory)) {
        Join-Path $directory "$($identity.display).lnk"
    }
})
$receipt = Join-Path $root $identity.receipt
$values = [ordered]@{
    InstallLocation = $root
    UninstallString = '"' + $uninstall + '"'
    QuietUninstallString = '"' + $uninstall + '" /S'
    DisplayIcon = '"' + $exe + '",0'
    DisplayName = $identity.display
    DisplayVersion = $identity.version
    NoModify = 1
    NoRepair = 1
}
# The signed package identity is checked against Authenticode by Confirm-Tree.
if (!$identity.fixture) { $values.Publisher = $identity.publisher }
$helper = Join-Path $stage 'link.dll'
$stream = [IO.File]::OpenRead($helper)
try {
    if ($identity.helper.output -cne 'link.dll' -or $identity.helper.source -cne 'link.cs' -or
        (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ine $identity.helper.sha256) { throw 'Unexpected setup helper' }
    Add-Type -LiteralPath $helper
} finally { $stream.Dispose() }

function Test-BetaLink($path) {
    try {
        if (![IO.File]::Exists($path) -or ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint)) { return $false }
        return [BetaLink]::Targets($path, $exe) -and [BetaLink]::AppId($path, '') -ceq $id
    } catch { return $false } # Unreadable links are never ours.
}

# Look for an existing owned link even when an earlier name has become free.
function Get-LinkCandidates($primary) {
    $primary
    $dir = Split-Path -Parent $primary
    $base = [IO.Path]::GetFileNameWithoutExtension($primary)
    $pattern = '^' + [regex]::Escape($base) + ' \(Desktop\)( [0-9]+)?\.lnk$'
    foreach ($item in Get-ChildItem -LiteralPath $dir -Filter "$base (Desktop)*.lnk" -File -Force) {
        if ($item.Name -match $pattern) { $item.FullName }
    }
}

function Get-OwnedLinks($primary) {
    Get-LinkCandidates $primary | Where-Object { Test-BetaLink $_ }
}

function Install-Links {
    # Keep existing names, including a pair that already differs. When only
    # one survived, prefer its name even if the primary is now available.
    $survivor = $null
    $missing = @(foreach ($primary in $links) {
        $owned = @(Get-OwnedLinks $primary)
        if ($owned.Count) { $survivor = $owned[0] }
        else { Split-Path -Parent $primary }
    })
    if (!$missing.Count) { return }
    $base = [IO.Path]::GetFileNameWithoutExtension($links[0])
    $number = 0
    if ($survivor) {
        $preferred = Split-Path -Leaf $survivor
        $peer = Join-Path $missing[0] $preferred
        if (!(Test-Path -LiteralPath $peer)) { Add-BetaLink $peer; return }
        # The other folder now has a foreign file at the surviving name.
        # Never fall back to the primary when repairing a fallback pair.
        $number = if ($preferred -ieq "$base.lnk") { 1 } else { 2 }
        $homeDir = Split-Path -Parent $survivor
    }
    do {
        $leaf = if (!$number) { "$base.lnk" }
            elseif ($number -eq 1) { "$base (Desktop).lnk" }
            else { "$base (Desktop) $number.lnk" }
        $number++
        $paths = @($missing | ForEach-Object { Join-Path $_ $leaf })
        $occupied = $paths | Where-Object { Test-Path -LiteralPath $_ }
        if ($survivor) { $destination = Join-Path $homeDir $leaf }
    } while ($occupied -or ($survivor -and (Test-Path -LiteralPath $destination)))
    if ($survivor) {
        # Rename first so that a retry can discover the chosen name.
        if (!(Test-BetaLink $survivor)) { throw 'Shortcut changed during repair' }
        [IO.File]::Move($survivor, $destination)
    }
    foreach ($path in $paths) { Add-BetaLink $path }
}
function Confirm-Record($version, $digest) {
    $values.DisplayVersion = $version
    $values.Inventory = $digest
    $record = Get-ItemProperty -LiteralPath $key
    foreach ($field in $values.Keys) {
        # Earlier installers omitted Publisher. Reject any conflicting value.
        if ($field -eq 'Publisher' -and $null -eq $record.$field) { continue }
        if ($record.$field -cne $values[$field]) { throw 'Unexpected uninstall registration' }
    }
}
function Add-MissingPublisher {
    if ($values.Contains('Publisher') -and $null -eq (Get-ItemProperty -LiteralPath $key).Publisher) {
        New-ItemProperty -LiteralPath $key -Name Publisher -Value $values.Publisher | Out-Null
    }
}
function Confirm-Registration($version = $identity.version, $digest = (Get-FileHash -LiteralPath $receipt).Hash) {
    Confirm-Record $version $digest
    foreach ($link in $links) {
        if (!(Get-OwnedLinks $link)) { throw 'Unexpected shortcut' }
    }
}
function Add-BetaLink($link) {
    $temp = Join-Path $stage ("$([guid]::NewGuid()).lnk")
    try {
        Set-Phase 'shortcut-save'
        [BetaLink]::Save($temp, $exe, $root)
        [void][BetaLink]::AppId($temp, $id)
        [IO.File]::Move($temp, $link)
        Set-Phase 'shortcut'
    } finally { [IO.File]::Delete($temp) }
}

# Shortcuts are user preferences, never proof of ownership. Repair a missing
# shortcut only after the original path is usable. Do not touch a redirected one.
function Repair-Links {
    try { Install-Links } catch { Write-Warning 'Unable to restore shortcut' }
}

function Register-Beta($version, $digest) {
    $values.DisplayVersion = $version
    $values.Inventory = $digest
    Install-Links
    $parent = Split-Path -Parent $key
    if (!(Test-Path -LiteralPath $parent)) { New-Item -Path $parent | Out-Null }
    if (!(Test-Path -LiteralPath $key)) { New-Item -Path $key | Out-Null }
    $existing = Get-Item -LiteralPath $key
    foreach ($field in $existing.GetValueNames()) {
        if (!$values.Contains($field) -or $existing.GetValue($field) -cne $values[$field]) { throw 'Foreign registration' }
    }
    foreach ($field in $values.Keys) {
        if ($null -eq $existing.GetValue($field)) {
            New-ItemProperty -LiteralPath $key -Name $field -Value $values[$field] | Out-Null
            Set-Phase 'registration'
        }
    }
    Confirm-Registration $version $digest
}
function Unregister-Beta($version, $digest) {
    $values.DisplayVersion = $version
    $values.Inventory = $digest
    foreach ($link in $links) {
        Get-LinkCandidates $link | ForEach-Object {
            Remove-OwnedLink $_
        }
    }
    if (Test-Path -LiteralPath $runKey) {
        $run = Get-Item -LiteralPath $runKey
        if (Test-RegistryCommand $run $id @($exe, ('"' + $exe + '"'))) {
            Remove-ItemProperty -LiteralPath $runKey -Name $id
        }
    }
    if (Test-Path -LiteralPath $key) {
        $record = Get-Item -LiteralPath $key
        foreach ($field in $values.Keys) {
            if ($field -in 'UninstallString','QuietUninstallString') {
                if (!(Test-RegistryCommand $record $field $values[$field])) { continue }
            } elseif ($record.GetValue($field) -cne $values[$field]) { continue }
            Remove-ItemProperty -LiteralPath $key -Name $field
        }
        if (!$record.ValueCount -and !$record.SubKeyCount) { Remove-Item -LiteralPath $key }
    }
}

function Get-LinkStamp($stream) { return [SetupDirectory]::LinkStamp($stream) }
function Remove-StampedLink($path, $stamp) {
    [void](Remove-VerifiedFile $path $stamp ([IO.Path]::GetDirectoryName($path)))
}
function Remove-OwnedLink($path) {
    # Shell reads by path and may not share DELETE. Deny writes and renames
    # while it checks ownership, then revalidate identity and bytes on the
    # handle that performs deletion. A replacement between opens survives.
    try {
        if (![IO.File]::Exists($path) -or ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint)) { return }
        $stream = [IO.File]::OpenRead($path)
        try {
            if (!(Test-BetaLink $path)) { return }
            $stamp = Get-LinkStamp $stream
        } finally { $stream.Dispose() }
    } catch { return }
    try { Remove-StampedLink $path $stamp }
    catch [SetupDirectory+UnsafeParentException] {
        # Redirected desktops are optional. Never follow the junction to delete a link.
        Write-Warning 'Shortcut retained because its parent directory could not be verified'
    }
}

# Expanded environment references can resolve to the same executable today.
# Only exact, literal REG_SZ commands belong to this installation.
function Test-RegistryCommand($record, $field, [string[]]$expected) {
    if ($record.GetValueNames() -notcontains $field -or $record.GetValueKind($field) -ne 'String') { return $false }
    $raw = $record.GetValue($field, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    return [Array]::IndexOf($expected, $raw) -ge 0
}

# Optional, per-user activation. Setup already validated the installed receipt.
# Never set a system default or edit a UserChoice, even on uninstall.
function Set-BetaActivation([bool]$remove) {
    if ($identity.fixture -or $identity.version -cnotmatch '^1\.0\.0-beta\.([3-9]|[1-9][0-9]+)$' -or
        $id -cne 'io.open-design.desktop.next.test' -or $name -cne 'OpenDesign Next Test') { return }
    $scheme = 'opendesign-next'
    $base = "HKCU:\Software\Classes\$scheme"
    $choice = "HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\$scheme\UserChoice"
    $paths = @($base, "$base\shell", "$base\shell\open", "$base\shell\open\command")
    $command = '"' + $exe + '" -- "%1"'
    $owner = "$id|$exe"
    $active = $false
    try {
        $record = Get-ItemProperty -LiteralPath $key -ErrorAction Stop
        if ($record.InstallLocation -ine $root -or $record.DisplayVersion -cne $identity.version -or
            $record.Inventory -ine (Get-Digest $receipt)) { return }
        if (!$remove) {
            foreach ($location in @($choice, "HKLM:\Software\Classes\$scheme")) {
                if (Test-Path -LiteralPath $location -ErrorAction Stop) { return }
            }
            if (!(Test-Path -LiteralPath $base) -and (Test-Path -LiteralPath "Registry::HKEY_CLASSES_ROOT\$scheme")) { return }
        }
        # Setup runs Windows PowerShell 5.1. Enlist the registry provider in a
        # single OS transaction so process termination also rolls back writes.
        Start-Transaction -Independent -ErrorAction Stop
        $active = $true
        $tx = @{ UseTransaction = $true; ErrorAction = 'Stop' }
        $hasCommand = $false
        $marker = $null
        if (Test-Path -LiteralPath $base @tx) {
            $parent = Get-Item -LiteralPath $base @tx
            if ($parent.GetValue('OpenDesignOwner') -cne $owner) { return }
            $marker = $parent.GetValue('URL Protocol')
            if (Test-Path -LiteralPath $paths[3] @tx) {
                $leaf = Get-Item -LiteralPath $paths[3] @tx
                if ($leaf.GetValueNames() -contains '') {
                    if (!(Test-RegistryCommand $leaf '' $command)) { return }
                    $hasCommand = $true
                }
            }
            # beta.3 could stop between writes. Never replace a changed value.
            if ($null -ne $marker -and $marker -cne '') { return }
        } elseif ($remove) { return }
        else {
            New-Item -Path $base @tx | Out-Null
            New-ItemProperty -LiteralPath $base -Name 'OpenDesignOwner' -Value $owner -PropertyType String @tx | Out-Null
        }
        if (!$remove) {
            foreach ($path in $paths[1..3]) {
                if (!(Test-Path -LiteralPath $path @tx)) { New-Item -Path $path @tx | Out-Null }
            }
            if (!$hasCommand) {
                New-ItemProperty -LiteralPath $paths[3] -Name '(default)' -Value $command -PropertyType String @tx | Out-Null
            }
            if ($null -eq $marker) {
                New-ItemProperty -LiteralPath $base -Name 'URL Protocol' -Value '' -PropertyType String @tx | Out-Null
            }
        } else {
            if ($null -ne $marker) { Remove-ItemProperty -LiteralPath $base -Name 'URL Protocol' @tx }
            if ($hasCommand) {
                # Remove-ItemProperty matches raw names. The displayed
                # '(default)' is actually unnamed and cannot bind to -Name.
                Use-Transaction -TransactedScript {
                    $leaf = $parent.OpenSubKey('shell\open\command', $true)
                    try { $leaf.DeleteValue('') }
                    finally { $leaf.Close() }
                } @tx
            }
            Remove-ItemProperty -LiteralPath $base -Name 'OpenDesignOwner' @tx
            for ($i = 3; $i -ge 0; $i--) {
                if (!(Test-Path -LiteralPath $paths[$i] @tx)) { continue }
                $item = Get-Item -LiteralPath $paths[$i] @tx
                if ($item.ValueCount -or $item.SubKeyCount) { break }
                Remove-Item -LiteralPath $paths[$i] @tx
            }
        }
        Complete-Transaction -ErrorAction Stop
        $active = $false
    } catch {
        # Activation is optional. Do not fall back to unprotected writes.
    } finally {
        # A provider error can abort the transaction before control gets
        # here. Undo-Transaction then throws even with SilentlyContinue.
        if ($active) {
            try {
                if ((Get-Transaction -ErrorAction Stop).Status -eq 'Active') {
                    Undo-Transaction -ErrorAction Stop
                }
            } catch [System.Transactions.TransactionAbortedException] {
                # The transaction can also abort after the status check.
            }
        }
    }
}
