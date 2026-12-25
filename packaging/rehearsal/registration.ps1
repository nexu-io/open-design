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
$links = foreach ($folder in 'Programs','DesktopDirectory') {
    Join-Path ([Environment]::GetFolderPath($folder)) "$($identity.display).lnk"
}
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
Add-Type -Path (Join-Path $stage 'link.cs')
$shell = New-Object -ComObject WScript.Shell

function Test-BetaLink($path) {
    try {
        if (![IO.File]::Exists($path) -or ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint)) { return $false }
        $shortcut = $shell.CreateShortcut($path)
        return $shortcut.TargetPath -ieq $exe -and !$shortcut.Arguments -and [BetaLink]::AppId($path, '') -ceq $id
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
        $shortcut = $shell.CreateShortcut($temp)
        $shortcut.TargetPath = $exe
        $shortcut.WorkingDirectory = $root
        $shortcut.Save()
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
            if (Test-BetaLink $_) { [IO.File]::Delete($_) }
        }
    }
    if (Test-Path -LiteralPath $runKey) {
        $run = Get-Item -LiteralPath $runKey
        if ($run.GetValue($id) -in $exe, ('"' + $exe + '"')) { Remove-ItemProperty -LiteralPath $runKey -Name $id }
    }
    if (Test-Path -LiteralPath $key) {
        $record = Get-Item -LiteralPath $key
        foreach ($field in $values.Keys) {
            if ($record.GetValue($field) -ceq $values[$field]) {
                Remove-ItemProperty -LiteralPath $key -Name $field
            }
        }
        if (!$record.ValueCount -and !$record.SubKeyCount) { Remove-Item -LiteralPath $key }
    }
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
    $created = @()
    try {
        $record = Get-ItemProperty -LiteralPath $key -ErrorAction Stop
        if ($record.InstallLocation -ine $root -or $record.DisplayVersion -cne $identity.version -or
            $record.Inventory -ine (Get-Digest $receipt)) { return }
        if (!$remove) {
            foreach ($location in @($choice, $base, "Registry::HKEY_CLASSES_ROOT\$scheme", "HKLM:\Software\Classes\$scheme")) {
                if (Test-Path -LiteralPath $location -ErrorAction Stop) { return }
            }
            # Create exclusively. Never force an existing value or key.
            foreach ($path in $paths) {
                New-Item -Path $path -ErrorAction Stop | Out-Null
                $created += $path
            }
            New-ItemProperty -LiteralPath $base -Name 'OpenDesignOwner' -Value $owner -PropertyType String -ErrorAction Stop | Out-Null
            New-ItemProperty -LiteralPath $paths[3] -Name '(default)' -Value $command -PropertyType String -ErrorAction Stop | Out-Null
            New-ItemProperty -LiteralPath $base -Name 'URL Protocol' -Value '' -PropertyType String -ErrorAction Stop | Out-Null
            return
        }
        if (!(Test-Path -LiteralPath $base)) { return }
        $created = $paths
    } catch {
        # A foreign association or an unavailable registry must not fail Setup.
        if (!$created.Count) { return }
    }
    try {
        $parent = Get-Item -LiteralPath $base -ErrorAction Stop
        $owns = $parent.GetValue('OpenDesignOwner') -ceq $owner
        if ($remove -and !$owns) { return }
        if ($created.Count -eq 4) {
            $leaf = Get-Item -LiteralPath $paths[3] -ErrorAction Stop
            $value = $leaf.GetValue('')
            if ($remove -and ($value -cne $command -or $parent.GetValue('URL Protocol') -cne '')) { return }
            if ($null -ne $value -and $value -cne $command) { return }
            if ($owns -and $parent.GetValue('URL Protocol') -ceq '') {
                Remove-ItemProperty -LiteralPath $base -Name 'URL Protocol' -ErrorAction Stop
            }
            if ($owns -and $value -ceq $command) {
                Remove-ItemProperty -LiteralPath $paths[3] -Name '(default)' -ErrorAction Stop
            }
        }
        if ($owns) { Remove-ItemProperty -LiteralPath $base -Name 'OpenDesignOwner' -ErrorAction Stop }
        for ($i = $created.Count - 1; $i -ge 0; $i--) {
            $item = Get-Item -LiteralPath $created[$i] -ErrorAction Stop
            if ($item.ValueCount -or $item.SubKeyCount) { break }
            Remove-Item -LiteralPath $created[$i] -ErrorAction Stop
        }
    } catch { return }
}
