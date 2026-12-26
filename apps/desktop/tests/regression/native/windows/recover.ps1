# Clear only menus and modal dialogs owned by this newly installed test client.
$ErrorActionPreference = 'Stop'
. $env:OD_OBSERVER noop
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class Focus {
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
'@
for ($i=0; $i -lt 4; $i++) {
    $active = [Windows.Automation.AutomationElement]::FromHandle([Focus]::GetForegroundWindow())
    if ($active.Current.ProcessId -notin @(Clients | ForEach-Object Id)) { break }
    [Windows.Forms.SendKeys]::SendWait('{ESC}')
    Start-Sleep -Milliseconds 350
}
if ((Window) -and !(Test-Path $env:OD_SHOT)) { Capture }
