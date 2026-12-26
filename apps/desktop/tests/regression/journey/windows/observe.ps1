param([string]$Action)
$ErrorActionPreference = 'Stop'
$env:PSModulePath = Join-Path $PSHOME "Modules"
$name = $env:OD_NAME
$id = $env:OD_ID
$root = Join-Path $env:LOCALAPPDATA "Programs\$name"
$exe = Join-Path $root "$name.exe"
$key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$id"
$base = 'HKCU:\Software\Classes\opendesign-next'
$journal = Join-Path (Split-Path $root) ".$id.pending"
$links = foreach ($folder in 'Programs','DesktopDirectory') {
    foreach ($leaf in 'OpenDesign.lnk','OpenDesign (Desktop).lnk') {
        Join-Path ([Environment]::GetFolderPath($folder)) $leaf
    }
}
function Clients {
    Get-Process -Name $name -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }
}
function Window {
    Clients | Where-Object { $_.MainWindowHandle -and $_.MainWindowTitle -eq 'OpenDesign' } | Select-Object -First 1
}
function State {
    $record = Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue
    $scheme = Get-Item -LiteralPath $base -ErrorAction SilentlyContinue
    $command = Get-Item -LiteralPath "$base\shell\open\command" -ErrorAction SilentlyContinue
    $shell = New-Object -ComObject WScript.Shell
    $found = @($links | Where-Object { Test-Path -LiteralPath $_ })
    $run = Get-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -ErrorAction SilentlyContinue
    [ordered]@{
        directory = Test-Path -LiteralPath $root
        executable = Test-Path -LiteralPath $exe
        registered = Test-Path -LiteralPath $key
        location = $record.InstallLocation -eq $root
        uninstall = $record.QuietUninstallString -ceq ('"' + $root + '\Uninstall ' + $name + '.exe" /S')
        shortcuts = $found.Count
        targets = @($found | Where-Object { $shell.CreateShortcut($_).TargetPath -eq $exe }).Count
        scheme = Test-Path -LiteralPath $base
        handler = [bool]($scheme -and $command -and $scheme.GetValue('URL Protocol') -ceq '' -and
            $scheme.GetValue('OpenDesignOwner') -ceq "$id|$exe" -and $command.GetValue('') -ceq ('"' + $exe + '" -- "%1"'))
        pending = Test-Path -LiteralPath $journal
        autorun = [bool]($run -and $run.GetValueNames() -contains $id)
        running = [bool](Clients)
        window = [bool](Window)
    }
}
function Capture {
    Add-Type -AssemblyName System.Drawing
    Add-Type -AssemblyName System.Windows.Forms
    $p = Window
    if ($p) {
        Add-Type @'
using System;
using System.Runtime.InteropServices;
public class Frame {
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h,IntPtr dc,int flags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out System.Drawing.Rectangle r);
}
'@ -ReferencedAssemblies System.Drawing
        $r = New-Object Drawing.Rectangle
        $h = $p.MainWindowHandle
        if (![Frame]::GetWindowRect($h,[ref]$r)) { throw 'window bounds' }
        $bmp = New-Object Drawing.Bitmap ($r.Width-$r.X),($r.Height-$r.Y)
        $g = [Drawing.Graphics]::FromImage($bmp)
        $dc = $g.GetHdc()
        try { if (![Frame]::PrintWindow($h,$dc,2)) { throw 'capture' } }
        finally { $g.ReleaseHdc($dc); $g.Dispose() }
    } else {
        # Silent NSIS has no dialog. Capture a read-only inspector, never the host desktop.
        $form = New-Object Windows.Forms.Form
        $form.Text = "Windows state - $env:OD_CASE"
        $form.ClientSize = New-Object Drawing.Size 480,430
        $list = New-Object Windows.Forms.ListView
        $list.Dock = 'Fill'
        $list.View = 'Details'
        $list.GridLines = $true
        [void]$list.Columns.Add('Observed property',260)
        [void]$list.Columns.Add('Value',170)
        foreach ($entry in (State).GetEnumerator()) {
            [void]$list.Items.Add($entry.Key).SubItems.Add([string]$entry.Value)
        }
        $form.Controls.Add($list)
        $form.Show()
        [Windows.Forms.Application]::DoEvents()
        $bmp = New-Object Drawing.Bitmap $form.Width,$form.Height
        $form.DrawToBitmap($bmp,(New-Object Drawing.Rectangle 0,0,$form.Width,$form.Height))
        $form.Dispose()
    }
    $bmp.Save($env:OD_SHOT,[Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
}
switch ($Action) {
    { $_ -in 'register-test','unregister-test' } {
        # Use the real registration code in an isolated process for this unsigned
        # test only. The packaged binary is the sole URI target.
        $stage = $env:OD_STAGE
        . (Join-Path $stage 'registration.ps1')
        if (!$identity.fixture -or $identity.version -ne '1.0.0-beta.4') { throw 'Expected beta fixture' }
        function Get-Digest($path) { (Get-FileHash -LiteralPath $path).Hash }
        $identity.fixture = $false
        Set-BetaActivation ($Action -eq 'unregister-test')
    }
    publisher {
        $sig = Get-AuthenticodeSignature -LiteralPath $env:OD_SOURCE
        $publisher = (Get-Content -Raw -Encoding UTF8 -LiteralPath 'packaging/rehearsal/public.json' | ConvertFrom-Json).windowsPublisher
        if ($sig.Status -ne 'Valid' -or !$sig.TimeStamperCertificate -or
            $sig.SignerCertificate.Issuer -notlike '*Certum*' -or
            $sig.SignerCertificate.GetNameInfo('SimpleName', $false) -cne $publisher) { throw 'Invalid timestamp or publisher' }
    }
    signature { (Get-AuthenticodeSignature -LiteralPath $env:OD_SOURCE).Status.ToString() }
    state { State | ConvertTo-Json -Compress }
    capture { Capture }
    isolate {
        if ((Get-NetFirewallProfile | Where-Object { !$_.Enabled })) { throw 'Firewall inactive' }
        New-NetFirewallRule -Name $env:OD_RULE -DisplayName $env:OD_RULE -Direction Outbound -Program $exe -Action Block | Out-Null
        if (!(Get-NetFirewallRule -Name $env:OD_RULE -PolicyStore ActiveStore)) { throw 'Network isolation missing' }
    }
    release { Remove-NetFirewallRule -Name $env:OD_RULE }
    launch { Start-Process -FilePath $exe }
    wake { Start-Process 'opendesign-next://open' }
    ready {
        Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
        $until = [DateTime]::UtcNow.AddSeconds(40)
        do {
            Start-Sleep -Milliseconds 500
            $p = Window
            if (!$p) { continue }
            $ui = [Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
            $names = $ui.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) |
              ForEach-Object { $_.Current.Name }
            if ($names -contains 'Studio is unavailable' -and $names -contains 'Try again') { exit 0 }
        } while ([DateTime]::UtcNow -lt $until)
        if ($env:OD_UIA) {
            $labels = @($names | Where-Object { $_ } | Select-Object -First 50 | ForEach-Object {
                $_ -replace '(\w+://|[a-z]:\\|\S+@)\S+', '[redacted]'
            })
            @{ window = [bool]$p; labels = $labels } | ConvertTo-Json | Set-Content -Encoding UTF8 -LiteralPath $env:OD_UIA
        }
        throw 'No recovery UI'
    }
    quit {
        $p = Window
        if (!$p -or !$p.CloseMainWindow() -or !$p.WaitForExit(20000)) { throw 'Quit failed' }
    }
    lock {
        $handle = [IO.File]::Open($exe,'Open','Read','None')
        try {
            $p = Start-Process -FilePath $env:OD_REMOVE -ArgumentList "/S _?=$root" -PassThru -Wait
            if ($p.ExitCode -ne 1) { throw 'Expected a refused uninstall' }
        } finally { $handle.Dispose() }
    }
}
