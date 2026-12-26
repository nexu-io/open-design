param([string]$Scenario, [string]$Scratch)
$ErrorActionPreference = 'Stop'
$identity = @{ display = 'OpenDesign'; internalName = 'Fixture'; appId = 'fixture' }
$start = Join-Path $Scratch ([string][char]0x83dc + ' menu')
$desktop = Join-Path $Scratch ([string][char]0x684c + ' desktop')
function Read-Folder([string]$folder) {
    if ($folder -eq 'DesktopDirectory') {
        if ($Scenario -eq 'desktop-absent') { return '' }
        return $desktop
    }
    if ($folder -eq 'Programs') {
        if ($Scenario -eq 'programs-absent') { return '' }
        return $start
    }
    throw 'Unexpected folder'
}
foreach ($dir in $start, $desktop) { [void][IO.Directory]::CreateDirectory($dir) }
$path = Join-Path $PWD 'packaging/rehearsal/registration.ps1'
$body = [IO.File]::ReadAllText($path)
$begin = $body.IndexOf('$links =')
$end = $body.IndexOf('$receipt =')
if ($begin -lt 0 -or $end -le $begin) { exit 90 }
$fragment = $body.Substring($begin, $end - $begin)
$test = $fragment.Replace('[Environment]::GetFolderPath($folder)', 'Read-Folder $folder')
if ($test -eq $fragment) { exit 91 }
try { . ([scriptblock]::Create($test)) }
catch { exit 11 }
$wanted = @(foreach ($folder in 'Programs','DesktopDirectory') {
    $dir = Read-Folder $folder
    if ($dir) { Join-Path $dir 'OpenDesign.lnk' }
})
if (@($links).Count -ne $wanted.Count -or (Compare-Object $wanted @($links))) { exit 12 }
