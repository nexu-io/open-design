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
    if (![IO.File]::Exists($path) -or ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint)) { return $false }
    $shortcut = $shell.CreateShortcut($path)
    return $shortcut.TargetPath -ieq $exe -and !$shortcut.Arguments -and [BetaLink]::AppId($path, '') -ceq $id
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
        if (!(Test-BetaLink $link)) { throw 'Unexpected shortcut' }
    }
}
function Add-BetaLink($link) {
    $temp = Join-Path (Split-Path -Parent $link) ("$([guid]::NewGuid()).lnk")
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
    foreach ($link in $links) {
        try {
            if (!(Test-Path -LiteralPath $link)) { Add-BetaLink $link }
            if (!(Test-BetaLink $link)) { Write-Warning 'Custom shortcut retained' }
        } catch { Write-Warning 'Unable to restore shortcut' }
    }
}

function Register-Beta($version, $digest) {
    $values.DisplayVersion = $version
    $values.Inventory = $digest
    foreach ($link in $links) {
        if (Test-Path -LiteralPath $link) {
            if (!(Test-BetaLink $link)) { throw 'Foreign shortcut' }
        } else { Add-BetaLink $link }
    }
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
        if (Test-BetaLink $link) { [IO.File]::Delete($link) }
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
        $value = $null
        $marker = $null
        if (Test-Path -LiteralPath $base @tx) {
            $parent = Get-Item -LiteralPath $base @tx
            if ($parent.GetValue('OpenDesignOwner') -cne $owner) { return }
            $marker = $parent.GetValue('URL Protocol')
            if (Test-Path -LiteralPath $paths[3] @tx) {
                $value = (Get-Item -LiteralPath $paths[3] @tx).GetValue('')
            }
            # beta.3 could stop between writes. Never replace a changed value.
            if (($null -ne $value -and $value -cne $command) -or
                ($null -ne $marker -and $marker -cne '')) { return }
        } elseif ($remove) { return }
        else {
            New-Item -Path $base @tx | Out-Null
            New-ItemProperty -LiteralPath $base -Name 'OpenDesignOwner' -Value $owner -PropertyType String @tx | Out-Null
        }
        if (!$remove) {
            foreach ($path in $paths[1..3]) {
                if (!(Test-Path -LiteralPath $path @tx)) { New-Item -Path $path @tx | Out-Null }
            }
            if ($null -eq $value) {
                New-ItemProperty -LiteralPath $paths[3] -Name '(default)' -Value $command -PropertyType String @tx | Out-Null
            }
            if ($null -eq $marker) {
                New-ItemProperty -LiteralPath $base -Name 'URL Protocol' -Value '' -PropertyType String @tx | Out-Null
            }
        } else {
            if ($null -ne $marker) { Remove-ItemProperty -LiteralPath $base -Name 'URL Protocol' @tx }
            if ($null -ne $value) { Remove-ItemProperty -LiteralPath $paths[3] -Name '(default)' @tx }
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
        if ($active) { Undo-Transaction -ErrorAction SilentlyContinue }
    }
}
