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
function Confirm-Registration {
    $record = Get-ItemProperty -LiteralPath $key
    foreach ($field in $values.Keys) {
        if ($record.$field -cne $values[$field]) { throw 'Unexpected uninstall registration' }
    }
    foreach ($link in $links) {
        if (!(Test-BetaLink $link)) { throw 'Unexpected shortcut' }
    }
}
function Register-Beta {
    $created = @()
    $registered = $false
    try {
        foreach ($link in $links) {
            $temp = Join-Path (Split-Path -Parent $link) ("$([guid]::NewGuid()).lnk")
            try {
                $shortcut = $shell.CreateShortcut($temp)
                $shortcut.TargetPath = $exe
                $shortcut.WorkingDirectory = $root
                $shortcut.Save()
                [void][BetaLink]::AppId($temp, $id)
                [IO.File]::Move($temp, $link)
                $created += $link
            } finally { [IO.File]::Delete($temp) }
        }
        $parent = Split-Path -Parent $key
        if (!(Test-Path -LiteralPath $parent)) { New-Item -Path $parent | Out-Null }
        New-Item -Path $key | Out-Null
        $registered = $true
        foreach ($field in $values.Keys) {
            New-ItemProperty -LiteralPath $key -Name $field -Value $values[$field] | Out-Null
        }
        Confirm-Registration
    } catch {
        if ($registered) { Remove-Item -LiteralPath $key }
        foreach ($link in $created) { if (Test-BetaLink $link) { [IO.File]::Delete($link) } }
        throw
    }
}
function Unregister-Beta {
    foreach ($link in $links) {
        if (Test-BetaLink $link) { [IO.File]::Delete($link) }
    }
    if (Test-Path -LiteralPath $runKey) {
        $run = Get-Item -LiteralPath $runKey
        if ($run.GetValue($id) -in $exe, ('"' + $exe + '"')) { $run.DeleteValue($id) }
    }
    if (Test-Path -LiteralPath $key) {
        $record = Get-ItemProperty -LiteralPath $key
        if ($record.InstallLocation -ieq $root -and $record.UninstallString -ieq $values.UninstallString -and
            $record.QuietUninstallString -ieq $values.QuietUninstallString) { Remove-Item -LiteralPath $key }
    }
}
