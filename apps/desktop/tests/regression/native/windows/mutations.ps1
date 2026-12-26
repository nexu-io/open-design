param([string]$Script)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Hosted only' }
$shell = New-Object -ComObject WScript.Shell
foreach ($folder in 'Programs','DesktopDirectory') {
    $path = Join-Path ([Environment]::GetFolderPath($folder)) 'OpenDesign.lnk'
    $bytes = [IO.File]::ReadAllBytes($path)
    $scenario = if ($folder -eq 'Programs') {'start'} else {'desktop'}
    try {
        $link = $shell.CreateShortcut($path)
        if ($scenario -eq 'start') { $link.TargetPath = "$env:SystemRoot\notepad.exe" }
        else { $link.Arguments = '--unexpected' }
        $link.Save()
        $caught = $false
        try { & $Script $scenario }
        catch { $caught = $_.Exception.Message -eq 'check-link-target' }
        if (!$caught) { throw 'Mutation survived' }
        "Detected $scenario mutation"
    } finally { [IO.File]::WriteAllBytes($path,$bytes) }
}
