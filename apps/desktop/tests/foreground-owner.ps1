# A separate foreground process exercises Windows' refusal path without sending input.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Foreground {
    [DllImport("user32.dll")] public static extern bool LockSetForegroundWindow(uint code);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
'@
$form = [Windows.Forms.Form]::new()
$form.Text = 'Browser foreground fixture'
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
} finally {
    [void][Foreground]::LockSetForegroundWindow(2)
    $form.Dispose()
}
