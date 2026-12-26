function ClickAt($x,$y,$right=$false) {
    [void][Native]::SetCursorPos($x,$y)
    Start-Sleep -Milliseconds 150
    $down = if ($right) {8} else {2}
    [Native]::mouse_event($down,0,0,0,0)
    [Native]::mouse_event(($down*2),0,0,0,0)
    Start-Sleep -Milliseconds 600
}
function Button($label) {
    $r = $ui.Current.BoundingRectangle
    $expected = @{ Minimize=8; Maximize=9; Restore=9; Close=20 }[$label]
    $y = [int]$r.Top + 18
    $hits = @()
    for ($x=[int]$r.Right-12; $x -gt $r.Right-190; $x-=6) {
        if ([Native]::SendMessage($h,132,0,($y*65536+$x)) -eq $expected) {
            $hits += $x
        }
    }
    Check ($hits.Count -gt 0) "hit-$label"
    ClickAt $hits[[int][Math]::Floor($hits.Count / 2)] $y
}
function FindItem($label) {
    $condition = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ProcessIdProperty,$p.Id)
    $windows = [Windows.Automation.AutomationElement]::RootElement.FindAll([Windows.Automation.TreeScope]::Children,$condition)
    foreach ($w in $windows) {
        foreach ($el in $w.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)) {
            if ($el.Current.Name.StartsWith($label) -and !$el.Current.BoundingRectangle.IsEmpty) { return $el }
        }
    }
    throw "check-missing-$label"
}
function Pick($label) {
    $r = (FindItem $label).Current.BoundingRectangle
    ClickAt ([int]($r.Left+$r.Width/2)) ([int]($r.Top+$r.Height/2))
}
function DialogKeys($keys) {
    $active = [Windows.Automation.AutomationElement]::FromHandle([Native]::GetForegroundWindow())
    Check ($active.Current.ProcessId -eq $p.Id) 'dialog-focus'
    [Windows.Forms.SendKeys]::SendWait($keys)
    Start-Sleep -Milliseconds 550
}
function FileNameInput($value) {
    [Windows.Forms.Clipboard]::SetText($value)
    DialogKeys '%n'
    DialogKeys '^a^v'
    DialogKeys '{ENTER}'
    [Windows.Forms.Clipboard]::Clear()
}
function ExportFile($reserved) {
    Pick 'Help'
    Pick 'Export diagnostics'
    Start-Sleep -Seconds 1
    Check ([Native]::GetForegroundWindow() -ne $h) 'save-dialog'
    $file = if ($reserved) {'CON.zip'} else { "$([char]0x8bca)$([char]0x65ad).zip" }
    $path = Join-Path $env:OD_SCRATCH $file
    FileNameInput $path
    if ($reserved) {
        $created = @(Get-ChildItem -LiteralPath $env:OD_SCRATCH -File | Where-Object { $_.BaseName -eq 'CON' })
        if ($created.Count) {
            Check ($created[0].Length -eq 0) 'reserved-nonempty'
            throw 'check-reserved-created'
        }
        $warning = FindItem 'The file name'
        Check ($null -ne $warning) 'reserved-warning'
        DialogKeys '{ENTER}'
        DialogKeys '{ESC}'
    } else {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        for ($i=0; $i -lt 30 -and !(Test-Path -LiteralPath $path); $i++) { Start-Sleep -Milliseconds 200 }
        $zip = [IO.Compression.ZipFile]::OpenRead($path)
        try {
            $stream = New-Object IO.StreamReader($zip.GetEntry('diagnostics.json').Open())
            try { $report = $stream.ReadToEnd() | ConvertFrom-Json } finally { $stream.Dispose() }
            Check ($report.platform -eq 'win32' -and $report.arch -eq 'x64' -and $report.schemaVersion -eq 1) 'archive'
        }
        finally { $zip.Dispose() }
        DialogKeys '{ENTER}'
    }
}
function CheckStartup {
    $keyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
    foreach ($enable in $true,$false) {
        Pick 'File'
        Pick 'Desktop Options'
        Pick 'Open at login'
        $run = Get-Item $keyPath
        Check (($run.GetValue($id) -eq ('"' + $exe + '"')) -eq $enable) 'run-key'
    }
}
function CheckFolder {
    Pick 'File'
    Pick 'Desktop Options'
    Pick 'Download location'
    Pick 'Choose folder'
    Start-Sleep -Seconds 1
    Check ([Native]::GetForegroundWindow() -ne $h) 'folder-dialog'
    [Windows.Forms.Clipboard]::SetText($env:OD_SCRATCH)
    DialogKeys '^l'
    DialogKeys '^v'
    DialogKeys '{ENTER}'
    [Windows.Forms.Clipboard]::Clear()
    Pick 'Select Folder'
    Start-Sleep -Seconds 1
    $saved = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $env:APPDATA "$name\unified-v1\desktop-options.json") | ConvertFrom-Json
    Check ($saved.data.directory -eq $env:OD_SCRATCH) 'directory'
}
