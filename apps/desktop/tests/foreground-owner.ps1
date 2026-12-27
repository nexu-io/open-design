# The foreground process observes Explorer and owns all simulated input.
param([ValidateSet('taskbar','window','allowed')]$Mode, [int]$Editor, [int]$EditorProcess)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms,UIAutomationClient,UIAutomationTypes,System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Runtime.InteropServices;
public static class Foreground {
    [DllImport("user32.dll")] public static extern bool LockSetForegroundWindow(uint code);
    [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int process);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(long point);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int x, int y, uint data, UIntPtr extra);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int command);
    public static void Click(int x, int y, IntPtr root) {
        if (GetAncestor(WindowFromPoint(((long)y << 32) | (uint)x), 2) != root || !SetCursorPos(x,y))
            throw new Exception("Unexpected click target");
        System.Threading.Thread.Sleep(80);
        mouse_event(2,0,0,0,UIntPtr.Zero);
        System.Threading.Thread.Sleep(60);
        mouse_event(4,0,0,0,UIntPtr.Zero);
    }
    // Explorer uses a warm highlight on the otherwise neutral button.
    public static int Warm(int x, int y, int w, int h) {
        using (var bmp = new Bitmap(w,h)) {
            using (var g = Graphics.FromImage(bmp)) g.CopyFromScreen(x,y,0,0,bmp.Size);
            int count = 0;
            for (int i=0; i<w; ++i) for (int j=0; j<h; ++j) {
                Color c = bmp.GetPixel(i,j);
                if (c.R > c.G + 12 && c.R > c.B + 8) ++count;
            }
            return count;
        }
    }
}
'@
function Wait-ForWindow([IntPtr]$Expected) {
    $until = [DateTime]::UtcNow.AddSeconds(3)
    while ([Foreground]::GetForegroundWindow() -ne $Expected) {
        if ([DateTime]::UtcNow -gt $until) { throw "$Mode did not activate the expected window" }
        [Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 25
    }
}
function Write-WindowState($Phase) {
    $fg = [Foreground]::GetForegroundWindow()
    $minimized = [Foreground]::IsIconic([IntPtr]$Editor)
    $down = [Foreground]::GetAsyncKeyState(1) -lt 0
    [Console]::Error.WriteLine("$Mode $Phase editor=$Editor owner=$($form.Handle) foreground=$fg minimized=$minimized leftDown=$down")
    if ($down) { throw 'Mouse button still down' }
    if ($Phase -eq 'before' -and ($fg -ne $form.Handle -or $minimized)) { throw 'Invalid starting foreground' }
}
function Measure-Button([IntPtr]$Expected, [int]$Count) {
    for ($i=0; $i -lt $Count; $i++) {
        [Windows.Forms.Application]::DoEvents()
        if ([Foreground]::GetForegroundWindow() -ne $Expected) { throw 'Lost foreground during sampling' }
        [Foreground]::Warm($r.Left,$r.Top,$r.Width,$r.Height)
        Start-Sleep -Milliseconds 100
    }
}
$area = [Windows.Forms.Screen]::PrimaryScreen.WorkingArea
# Start each trial after the previous editor activation has completed.
Wait-ForWindow ([IntPtr]$Editor)
$form = [Windows.Forms.Form]::new()
$form.Text = 'Browser foreground fixture'
$form.StartPosition = 'Manual'
$form.Location = [Drawing.Point]::new(0,0)
$form.Show()
try {
    # The hidden PowerShell console can also suppress the first ShowWindow call.
    [void][Foreground]::ShowWindow($form.Handle, 5)
    if (![Foreground]::IsWindowVisible($form.Handle)) { throw 'Foreground fixture is hidden' }
    $form.Activate()
    Wait-ForWindow $form.Handle
    [Windows.Forms.Application]::DoEvents()
    $point = $form.PointToScreen([Drawing.Point]::new(40,40))
    [Foreground]::Click($point.X,$point.Y,$form.Handle)
    Wait-ForWindow $form.Handle
    $desktop = [Windows.Automation.AutomationElement]::RootElement
    $all = [Windows.Automation.Condition]::TrueCondition
    $bar = $desktop.FindAll([Windows.Automation.TreeScope]::Children,$all) |
        Where-Object { $_.Current.ClassName -eq 'Shell_TrayWnd' } | Select-Object -First 1
    $buttons = @($bar.FindAll([Windows.Automation.TreeScope]::Descendants,$all) |
        Where-Object { $_.Current.Name -match 'OpenDesign Login|Electron' -and
            $_.Current.ControlType -eq [Windows.Automation.ControlType]::Button })
    if ($buttons.Count -ne 1) { throw 'Expected one editor taskbar button' }
    $r = $buttons[0].Current.BoundingRectangle
    if ($r.Width -lt 8 -or $r.Height -lt 10 -or $r.Width -gt 400 -or $r.Height -gt 90) { throw 'Unsafe crop' }
    $baseline = Measure-Button $form.Handle 5
    if ($Mode -eq 'allowed') {
        if (![Foreground]::AllowSetForegroundWindow($EditorProcess)) { throw 'Could not allow activation' }
    } elseif (![Foreground]::LockSetForegroundWindow(1)) { throw 'Could not acquire foreground lock' }
    $released = Join-Path $env:OD_SMOKE_ROOT release
    [Console]::WriteLine('ready')
    $until = [DateTime]::UtcNow.AddSeconds(12)
    while (!(Test-Path $released) -and [DateTime]::UtcNow -lt $until) {
        [Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 25
    }
    if (!(Test-Path $released)) { throw 'Login did not finish' }
    $limit = 100
    [Console]::Error.WriteLine("$Mode baseline=[$baseline]")
    if (($baseline | Measure-Object -Maximum).Maximum -ge $limit) { throw 'Previous highlight still visible' }
    if ($Mode -ne 'allowed') {
        $samples = Measure-Button $form.Handle 21
        [Console]::Error.WriteLine("$Mode warm pixels background=[$samples]")
        if (($samples[10..20] | Measure-Object -Maximum).Maximum -lt $limit) { throw 'No attention after one second' }
        [void][Foreground]::LockSetForegroundWindow(2)
        Write-WindowState 'before'
        if ($Mode -eq 'window') {
            [Foreground]::Click($area.Width/2, $area.Height/2, [IntPtr]$Editor)
        } else {
            [Foreground]::Click($r.Left+$r.Width/2, $r.Top+$r.Height/2, [IntPtr]$bar.Current.NativeWindowHandle)
        }
    }
    try { Wait-ForWindow ([IntPtr]$Editor) }
    finally { Write-WindowState 'after' }
    [void][Foreground]::SetCursorPos($area.Width/2, $area.Height/2)
    # The last of Windows' four flashes may finish after the user returns.
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $lastLit = -1
    $after = do {
        $elapsed = $clock.ElapsedMilliseconds
        $pixels = Measure-Button ([IntPtr]$Editor) 1
        if ($pixels -ge $limit) { $lastLit = $elapsed }
        $pixels
    } while ($elapsed -lt 5000)
    [Console]::Error.WriteLine("$Mode foreground=[$after] lastLitMs=$lastLit sampledMs=$elapsed")
    if ($lastLit -ge 2000) { throw 'Attention after the two-second settling period' }
} finally {
    [void][Foreground]::LockSetForegroundWindow(2)
    $form.Dispose()
}
