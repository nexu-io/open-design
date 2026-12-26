param([string]$Case)
$ErrorActionPreference = 'Stop'
. $env:OD_OBSERVER noop
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class Native {
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int n);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
}
'@
function Check($ok,$message) { if (!$ok) { throw "check-$message" } }
function Names {
    $ui.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) |
        ForEach-Object { $_.Current.Name }
}
function Keys($keys) {
    Check ([Native]::GetForegroundWindow() -eq $h) 'focus'
    [Windows.Forms.SendKeys]::SendWait($keys)
    Start-Sleep -Milliseconds 850
}
function Button($label) {
    $condition = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::NameProperty,$label)
    $element = $ui.FindFirst([Windows.Automation.TreeScope]::Descendants,$condition)
    Check ($null -ne $element) "missing-$label"
    $element.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    Start-Sleep -Milliseconds 700
}
function VerifyLink($folder) {
    $path = Join-Path ([Environment]::GetFolderPath($folder)) 'OpenDesign.lnk'
    Check (Test-Path -LiteralPath $path) 'missing-link'
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
    Check ($link.TargetPath -ieq $exe -and !$link.Arguments -and $link.WorkingDirectory -ieq $root) 'link-target'
}
if ($Case -in 'start','desktop') {
    VerifyLink $(if ($Case -eq 'start') {'Programs'} else {'DesktopDirectory'})
    Capture
    exit
}
$p = Window
Check ($null -ne $p) 'window'
$h = $p.MainWindowHandle
$ui = [Windows.Automation.AutomationElement]::FromHandle($h)
[void][Native]::SetForegroundWindow($h)
Start-Sleep -Milliseconds 300
switch ($Case) {
    accessibility {
        $labels = Names
        Check ($labels -contains 'Studio is unavailable' -and $labels -contains 'Try again') 'recovery'
    }
    language {
        Check ((Get-UICulture).TwoLetterISOLanguageName -eq 'en' -and (Names) -contains 'Try again') 'locale'
    }
    menu {
        $labels = Names
        foreach ($item in 'File','Edit','View','Go','Window','Help') { Check ($labels -contains $item) "menu-$item" }
    }
    minimize {
        try {
            Button 'Minimize'
            Check ([Native]::IsIconic($h)) 'minimize'
            Capture
        } finally { [void][Native]::ShowWindow($h,9) }
        Check (![Native]::IsIconic($h)) 'restore'
        exit
    }
    maximize {
        try {
            if ([Native]::IsZoomed($h)) { [void][Native]::ShowWindow($h,9) }
            Button 'Maximize'
            Check ([Native]::IsZoomed($h)) 'maximize'
            Capture
            Button 'Restore'
            Check (![Native]::IsZoomed($h)) 'restore'
        } finally { [void][Native]::ShowWindow($h,9) }
        exit
    }
    fullscreen {
        $before = $ui.Current.BoundingRectangle
        Keys '{F11}'
        try {
            $rect = $ui.Current.BoundingRectangle
            $screen = [Windows.Forms.Screen]::FromHandle($h).Bounds
            Check ($rect.Width -eq $screen.Width -and $rect.Height -eq $screen.Height -and $rect -ne $before) 'fullscreen'
            Capture
        } finally { Keys '{F11}' }
        Check ($ui.Current.BoundingRectangle -eq $before) 'return'
        exit
    }
    single {
        [void][Native]::ShowWindow($h,6)
        Check ([Native]::IsIconic($h)) 'precondition'
        $second = Start-Process -FilePath $exe -PassThru
        Check ($second.WaitForExit(10000)) 'second'
        Start-Sleep -Seconds 1
        Check ((Window).Id -eq $p.Id -and @(Clients | Where-Object MainWindowHandle).Count -eq 1 -and
            ![Native]::IsIconic($h) -and (Names) -contains 'Try again') 'original'
    }
    text {
        [Windows.Forms.Clipboard]::Clear()
        Keys '^a'
        Keys '^c'
        Check ([Windows.Forms.Clipboard]::GetText().Contains('Studio is unavailable')) 'clipboard'
    }
    close { Button 'Close'; Check ($p.WaitForExit(12000) -and !(Clients)) 'exit' }
    quit { Keys '^q'; Check ($p.WaitForExit(12000) -and !(Clients)) 'quit' }
    default { throw 'check-unknown' }
}
Capture
