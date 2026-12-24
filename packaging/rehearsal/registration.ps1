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
        if ($record.$field -cne $values[$field]) { throw 'Unexpected uninstall registration' }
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
