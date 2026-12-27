# Keep the foreground until the editor requests attention, then simulate a user return.
param([ValidateSet('taskbar','window','alt-tab')]$Mode, [int]$Editor)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Foreground {
    [DllImport("user32.dll")] public static extern bool LockSetForegroundWindow(uint code);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(long point);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int x, int y, uint data, UIntPtr extra);
    [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
    public static void Click(int x, int y, IntPtr root) {
        if (GetAncestor(WindowFromPoint(((long)y << 32) | (uint)x), 2) != root || !SetCursorPos(x,y))
            throw new Exception("Unexpected click target");
        mouse_event(2,0,0,0,UIntPtr.Zero);
        mouse_event(4,0,0,0,UIntPtr.Zero);
    }
    public static void AltTab() {
        keybd_event(18,0,0,UIntPtr.Zero);
        keybd_event(9,0,0,UIntPtr.Zero);
        keybd_event(9,0,2,UIntPtr.Zero);
        keybd_event(18,0,2,UIntPtr.Zero);
    }
}
'@
$form = [Windows.Forms.Form]::new()
$form.Text = 'Browser foreground fixture'
$form.StartPosition = 'Manual'
$form.Location = [Drawing.Point]::new(0,0)
$form.Show()
$form.Activate()
try {
    if ([Foreground]::GetForegroundWindow() -ne $form.Handle -or ![Foreground]::LockSetForegroundWindow(1)) {
        throw 'Could not acquire foreground lock'
    }
    $released = Join-Path $env:OD_SMOKE_ROOT release
    [Console]::WriteLine('locked')
    $until = [DateTime]::UtcNow.AddSeconds(12)
    while (!(Test-Path $released) -and [DateTime]::UtcNow -lt $until) {
        [Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 25
    }
    if (!(Test-Path $released) -or [Foreground]::GetForegroundWindow() -ne $form.Handle) { throw 'Lost foreground' }
    [void][Foreground]::LockSetForegroundWindow(2)
    if ($Mode -eq 'alt-tab') {
        [Foreground]::AltTab()
    } elseif ($Mode -eq 'window') {
        $area = [Windows.Forms.Screen]::PrimaryScreen.WorkingArea
        [Foreground]::Click($area.Width/2, $area.Height/2, [IntPtr]$Editor)
    } else {
        Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
        $desktop = [Windows.Automation.AutomationElement]::RootElement
        $all = [Windows.Automation.Condition]::TrueCondition
        $bar = $desktop.FindAll([Windows.Automation.TreeScope]::Children,$all) |
            Where-Object { $_.Current.ClassName -eq 'Shell_TrayWnd' } | Select-Object -First 1
        $buttons = @($bar.FindAll([Windows.Automation.TreeScope]::Descendants,$all) |
            Where-Object { $_.Current.Name -match 'OpenDesign Login|Electron' -and
                $_.Current.ControlType -eq [Windows.Automation.ControlType]::Button })
        if ($buttons.Count -ne 1) { throw 'Expected one editor taskbar button' }
        $r = $buttons[0].Current.BoundingRectangle
        [Foreground]::Click($r.Left+$r.Width/2, $r.Top+$r.Height/2, [IntPtr]$bar.Current.NativeWindowHandle)
    }
    $until = [DateTime]::UtcNow.AddSeconds(3)
    while ([Foreground]::GetForegroundWindow() -ne [IntPtr]$Editor) {
        if ([DateTime]::UtcNow -gt $until) { throw 'Input did not activate the editor' }
        [Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 25
    }
} finally {
    [void][Foreground]::LockSetForegroundWindow(2)
    $form.Dispose()
}
