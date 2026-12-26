# Only interact with the installer process started here. Never send keys to
# the foreground window or accept a prompt to launch the installed client.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_ACTIONS -ne 'true') { throw 'Hosted only' }
$dir = [IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\') + '\'
$file = [IO.Path]::GetFullPath($env:OD_SOURCE)
if (!$file.StartsWith($dir,[StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe installer' }
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$p = Start-Process -FilePath $file -PassThru
try {
    $deadline = [DateTime]::UtcNow.AddSeconds(75)
    while (!$p.WaitForExit(250)) {
        if ([DateTime]::UtcNow -ge $deadline) { throw 'Installer UI timed out' }
        $p.Refresh()
        if (!$p.MainWindowHandle) { continue }
        $win = [Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
        if (!$win -or $win.Current.ProcessId -ne $p.Id) { continue }
        $condition = [Windows.Automation.PropertyCondition]::new(
            [Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button)
        foreach ($button in $win.FindAll([Windows.Automation.TreeScope]::Descendants,$condition)) {
            if ($button.Current.IsEnabled -and $button.Current.Name.Replace('&','') -in 'Close','Finish','Exit Setup') {
                $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
                break
            }
        }
    }
    exit $p.ExitCode
} finally { if (!$p.HasExited) { $p.Kill() } }
