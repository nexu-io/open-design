param([string]$Case)
$ErrorActionPreference = 'Stop'
. $env:OD_OBSERVER noop
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class Native {
 [StructLayout(LayoutKind.Sequential)]
 public struct Rect { public int left, top, right, bottom; }
 [StructLayout(LayoutKind.Sequential)]
 public struct Caption {
   public int size;
   public Rect title;
   [MarshalAs(UnmanagedType.ByValArray, SizeConst=6)] public int[] state;
   [MarshalAs(UnmanagedType.ByValArray, SizeConst=6)] public Rect[] buttons;
 }
 [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h,int m,IntPtr w, ref Caption l);
 public static Rect ButtonRect(IntPtr h, int index) {
   var c = new Caption { size = Marshal.SizeOf(typeof(Caption)), state = new int[6], buttons = new Rect[6] };
   SendMessage(h,0x033F,IntPtr.Zero,ref c);
   return c.buttons[index];
 }
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern void mouse_event(int f,int x,int y,int d,int i);
 [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int t,bool r);
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int n);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
 [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr h,int id);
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
. "$PSScriptRoot/interactions.ps1"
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
# Caption tooltips are owned by the Electron process too. Move off the
# previous button before asking Windows for the client's main HWND.
[void][Native]::SetCursorPos(300,250)
$until = [DateTime]::UtcNow.AddSeconds(4)
do {
    Start-Sleep -Milliseconds 250
    $p = Window
} while (!$p -and [DateTime]::UtcNow -lt $until)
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
        } finally { if ([Native]::IsZoomed($h)) { [void][Native]::ShowWindow($h,9) } }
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
        Check ((Window).Id -eq $p.Id) 'original'
        Check (@(Clients | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero }).Count -eq 1) 'count'
        Check (![Native]::IsIconic($h)) 'activation'
        Check ((Names) -contains 'Try again') 'content'
    }
    text {
        [Windows.Forms.Clipboard]::Clear()
        Keys '^a'
        Keys '^c'
        Check ([Windows.Forms.Clipboard]::GetText().Contains('Studio is unavailable')) 'clipboard'
    }
    contextText {
        Keys '^a'
        $r = (FindItem 'Studio is unavailable').Current.BoundingRectangle
        [Windows.Forms.Clipboard]::Clear()
        ClickAt ([int]$r.Left+15) ([int]$r.Top+15) $true
        Pick 'Copy'
        Check ([Windows.Forms.Clipboard]::GetText().Contains('Studio is unavailable')) 'copy'
    }
    contextLink {
        $r = (FindItem 'Try again').Current.BoundingRectangle
        [Windows.Forms.Clipboard]::Clear()
        ClickAt ([int]$r.Left+10) ([int]$r.Top+10) $true
        Pick 'Copy Link'
        Check ([Windows.Forms.Clipboard]::GetText() -ceq 'https://open-design.ai/studio/') 'link'
    }
    bounds {
        [void][Native]::ShowWindow($h,9)
        Check ([Native]::MoveWindow($h,60,65,790,550,$true)) 'move'
        Start-Sleep -Seconds 1
        $before = $ui.Current.BoundingRectangle
        Check ($p.CloseMainWindow() -and $p.WaitForExit(10000)) 'close'
        Start-Process $exe
        $until = [DateTime]::UtcNow.AddSeconds(15)
        do {
            Start-Sleep -Milliseconds 500
            $current = Window
        } while (!$current -and [DateTime]::UtcNow -lt $until)
        Check ($current -and $current.Id -ne $p.Id) 'reopened'
        Start-Sleep -Seconds 3
        $after = [Windows.Automation.AutomationElement]::FromHandle((Window).MainWindowHandle).Current.BoundingRectangle
        Check ($before -eq $after -and $after.Width -eq 790) 'position'
    }
    crash {
        $renderer = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($p.Id)" | Where-Object {
            $_.ExecutablePath -eq $exe -and $_.CommandLine -match '--type=renderer' })
        Check ($renderer.Count -eq 1) 'renderer-selection'
        Stop-Process -Id $renderer[0].ProcessId -Force
        $until = [DateTime]::UtcNow.AddSeconds(12)
        do {
            Start-Sleep -Milliseconds 500
            $replacement = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($p.Id)" | Where-Object {
                $_.ExecutablePath -eq $exe -and $_.CommandLine -match '--type=renderer' -and
                $_.ProcessId -ne $renderer[0].ProcessId })
            if ($replacement.Count -and (Names) -contains 'Try again') { break }
        } while ([DateTime]::UtcNow -lt $until)
        Check ($replacement.Count -gt 0) 'missing-renderer'
        Check ((Window).Id -eq $p.Id -and (Names) -contains 'Try again') 'recovered'
    }
    about {
        Pick 'Help'
        Pick 'About OpenDesign'
        $panel = [Windows.Automation.AutomationElement]::FromHandle([Native]::GetForegroundWindow())
        $version = $panel.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) |
            Where-Object { $_.Current.Name.Contains('1.0.0-beta.4') }
        Check ($panel.Current.ProcessId -eq $p.Id -and $version) 'version'
        DialogKeys '{ESC}'
    }
    startup { CheckStartup }
    gpuOption {
        Pick 'File'
        Pick 'Desktop Options'
        Pick 'Hardware acceleration'
        Pick 'Restart now'
        Check ($p.WaitForExit(12000)) 'restart'
        $until = [DateTime]::UtcNow.AddSeconds(20)
        do {
            Start-Sleep -Milliseconds 500
            $next = Window
        } while (!$next -and [DateTime]::UtcNow -lt $until)
        Check ($next -and $next.Id -ne $p.Id) 'new-client'
        $p = $next
        $h = $p.MainWindowHandle
        $ui = [Windows.Automation.AutomationElement]::FromHandle($h)
        Start-Sleep -Seconds 3
        $path = Join-Path $env:APPDATA "$name\unified-v1\preferences.json"
        $prefs = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
        Check ($prefs.data.hardwareAcceleration -eq $false) 'gpu-setting'
        Pick 'File'
        Pick 'Desktop Options'
        $toggle = (FindItem 'Hardware acceleration').GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern)
        Check ($toggle.Current.ToggleState -eq [Windows.Automation.ToggleState]::Off) 'unchecked'
        DialogKeys '{ESC}'
        DialogKeys '{ESC}'
    }
    folder { CheckFolder }
    diagnostics { ExportFile $false }
    reserved { ExportFile $true }
    { $_ -like 'scale*' } {
        $ratio = [int]$Case.Substring(5) / 100
        $r = (FindItem 'Try again').Current.BoundingRectangle
        Check ($r.Width -ge 100*$ratio -and $r.Width -le 115*$ratio -and $ui.Current.BoundingRectangle.Contains($r)) 'scaled-link'
    }
    close { Button 'Close'; Check ($p.WaitForExit(12000) -and !(Clients)) 'exit' }
    quit { Keys '^q'; Check ($p.WaitForExit(12000) -and !(Clients)) 'quit' }
    default { throw 'check-unknown' }
}
Capture
