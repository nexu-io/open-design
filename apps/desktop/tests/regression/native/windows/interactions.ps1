function ClickAt($x,$y,$right=$false) {
    [void][Native]::SetCursorPos($x,$y)
    Start-Sleep -Milliseconds 150
    $down = if ($right) {8} else {2}
    [Native]::mouse_event($down,0,0,0,0)
    [Native]::mouse_event(($down*2),0,0,0,0)
    Start-Sleep -Milliseconds 600
}
function Button($label) {
    $index = @{ Minimize=2; Maximize=3; Restore=3; Close=5 }[$label]
    $rect = [Native]::ButtonRect($h,$index)
    Check ($rect.right -gt $rect.left -and $rect.bottom -gt $rect.top) "caption-$label"
    ClickAt ([int](($rect.left + $rect.right)/2)) ([int](($rect.top + $rect.bottom)/2))
    [void][Native]::SetCursorPos(300,250)
}
function FindItem($label) {
    $condition = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ProcessIdProperty,$p.Id)
    $windows = [Windows.Automation.AutomationElement]::RootElement.FindAll([Windows.Automation.TreeScope]::Children,$condition)
    foreach ($w in $windows) {
        foreach ($el in $w.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)) {
            if ($el.Current.Name -and $el.Current.Name.StartsWith($label) -and !$el.Current.BoundingRectangle.IsEmpty) { return $el }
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
            @{ reserved = ($created[0].Name -ieq 'CON.zip'); bytes = $created[0].Length } |
                ConvertTo-Json -Compress | Set-Content -Encoding ASCII "$env:OD_SHOT.json"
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
        if ($enable) { Check ($run.GetValue($id) -eq ('"' + $exe + '"')) 'run-key' }
        else { Check ($run.GetValueNames() -notcontains $id) 'run-key-not-removed' }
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
    $dialogHandle = [Native]::GetForegroundWindow()
    $dialog = [Windows.Automation.AutomationElement]::FromHandle($dialogHandle)
    Check ($dialog.Current.ProcessId -eq $p.Id -and $dialogHandle -ne $h) 'folder-owner'
    # IDOK does not depend on the current Windows shell's button label.
    $ok = [Native]::GetDlgItem($dialogHandle,1)
    Check ($ok -ne [IntPtr]::Zero) 'folder-idok'
    $button = [Windows.Automation.AutomationElement]::FromHandle($ok)
    # The shell's split button is not consistently a UIA Button. Use the
    # dialog's default command, then independently read the persisted path.
    Check ($button.Current.IsEnabled) 'folder-disabled'
    Check ([Native]::PostMessage($dialogHandle,0x111,[IntPtr]1,$ok)) 'folder-confirm'
    $prefs = Join-Path $env:APPDATA "$name\unified-v1\desktop-options.json"
    for ($i=0; $i -lt 40 -and !(Test-Path -LiteralPath $prefs); $i++) { Start-Sleep -Milliseconds 200 }
    Check ([Native]::GetForegroundWindow() -eq $h) 'folder-modal-still-open'
    Check (Test-Path -LiteralPath $prefs) 'folder-not-persisted'
    $saved = Get-Content -Raw -Encoding UTF8 -LiteralPath $prefs | ConvertFrom-Json
    Check ($saved.data.directory -eq $env:OD_SCRATCH) 'directory'
}
