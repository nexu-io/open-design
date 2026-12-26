# Only interact with the installer process started here. Never send keys to
# the foreground window or accept a prompt to launch the installed client.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_ACTIONS -ne 'true') { throw 'Hosted only' }
$dir = [IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\') + '\'
$file = [IO.Path]::GetFullPath($env:OD_SOURCE)
if (!$file.StartsWith($dir,[StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe installer' }
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class InstallerUI {
    delegate bool Visit(IntPtr window, IntPtr ctx);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit cb, IntPtr ctx);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid);
    [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr w, int id);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr w);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr w, uint msg, IntPtr a, IntPtr b);
    public static bool Advance(uint pid) {
        bool clicked = false;
        EnumWindows(delegate(IntPtr w, IntPtr unused) {
            uint owner;
            GetWindowThreadProcessId(w, out owner);
            if (owner != pid || !IsWindowVisible(w)) return true;
            // The NSIS wizard enables Next on the completed progress page
            // before showing Close or Exit Setup. Never touch a message box.
            IntPtr next = GetDlgItem(w, 1);
            if (next == IntPtr.Zero || GetDlgItem(w, 2) == IntPtr.Zero ||
                !IsWindowEnabled(next) || !IsWindowVisible(next)) return true;
            clicked = PostMessage(next, 0x00F5, IntPtr.Zero, IntPtr.Zero);
            return !clicked;
        }, IntPtr.Zero);
        return clicked;
    }
}
'@
$p = Start-Process -FilePath $file -PassThru
try {
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    $seen = $false
    while (!$p.WaitForExit(300)) {
        if ([DateTime]::UtcNow -ge $deadline) { exit 90 }
        if ([InstallerUI]::Advance($p.Id)) { $seen = $true }
    }
    if (!$seen) { exit 91 }
    exit $p.ExitCode
} finally { if (!$p.HasExited) { $p.Kill() } }
