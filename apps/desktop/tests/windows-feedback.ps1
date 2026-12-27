$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Disposable CI desktop required' }
$base = 'C:\ODFeedback'
New-Item $base -ItemType Directory | Out-Null
Copy-Item apps/desktop/node_modules/electron/dist "$base\runtime" -Recurse
node --input-type=module -e "import { stage } from './packaging/internal/stage.mjs'; stage(process.cwd(), 'C:/ODFeedback/shell', '46.0.0-beta.7')"
if ($LASTEXITCODE) { throw 'stage' }
New-Item "$base\shell\tests" -ItemType Directory | Out-Null
Copy-Item "$PSScriptRoot\windows-feedback.mjs" "$base\shell\tests"
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Drawing
$desktop = [Windows.Automation.AutomationElement]::RootElement
$all = [Windows.Automation.Condition]::TrueCondition
$children = [Windows.Automation.TreeScope]::Children
$desc = [Windows.Automation.TreeScope]::Descendants
function Measure-Button {
    $bar = $desktop.FindAll($children,$all) | Where-Object { $_.Current.ClassName -eq 'Shell_TrayWnd' } | Select-Object -First 1
    $item = $bar.FindAll($desc,$all) | Where-Object { ($_.Current.Name -match 'OpenDesign|Electron' -or $_.Current.AutomationId -match 'io.open-design.desktop.next.test') -and
        $_.Current.ControlType -eq [Windows.Automation.ControlType]::Button } | Select-Object -First 1
    if (!$item) { return }
$r = $item.Current.BoundingRectangle
if ($r.Width -lt 8 -or $r.Height -lt 5 -or $r.Width -gt 400 -or $r.Height -gt 90) { throw 'Unsafe crop' }
$bmp = New-Object Drawing.Bitmap ([int]$r.Width),([int]$r.Height)
$g = [Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen([int]$r.Left,[int]$r.Top,0,0,$bmp.Size)
$g.Dispose()
# Explorer on Server 2025 draws a blue fill over a gray track under
# the app icon. Read the center scanline of the track, not the icon.
$fill = 0
$track = 0
for ($y=$bmp.Height-10; $y -lt $bmp.Height-3; $y++) {
    $blue = 0
    $gray = 0
    for ($x=4;$x -lt $bmp.Width-4;$x++) {
        $pixel = $bmp.GetPixel($x,$y)
        if ($pixel.B -gt 150 -and $pixel.B -gt $pixel.G+45 -and $pixel.G -gt $pixel.R+45) { $blue++ }
        if ($pixel.R -eq $pixel.G -and $pixel.G -eq $pixel.B -and $pixel.R -ge 120 -and $pixel.R -le 160) { $gray++ }
    }
    if ($blue + $gray -gt $fill + $track) { $fill=$blue; $track=$gray }
}
$bmp.Dispose()
return "fill=$fill track=$track"
}
function Test-Desktop($who, $parameters) {
    $dir = "$base\$who"
    New-Item $dir -ItemType Directory | Out-Null
    if ($parameters.Credential) {
        icacls $dir /grant "*$($account.SID.Value):(OI)(CI)M" | Out-Null
        if ($LASTEXITCODE) { throw 'profile' }
    }
    $proc = Start-Process "$base\runtime\electron.exe" -ArgumentList "--user-data-dir=$dir $base\shell\tests\windows-feedback.mjs" -WorkingDirectory $base -PassThru @parameters
    try {
        foreach ($phase in 'before','direct25','direct75','directUnknown','cleared','known25','known75','knownEnd','unknown25','unknown75','unknownEnd') {
            $until = [DateTime]::UtcNow.AddSeconds(50)
            while (!(Test-Path "$dir\$phase")) {
                if ($proc.HasExited -or [DateTime]::UtcNow -gt $until) { $trace = Get-Content "$dir\stage" -ErrorAction SilentlyContinue
                    if ($trace -match '^[1-7]$') { Write-Host "Last stage $trace" }
                    throw "No $phase on $who ($($proc.ExitCode))" }
                Start-Sleep -Milliseconds 100
            }
            Start-Sleep -Milliseconds 1200
            do {
                $result = Measure-Button
                if ($result) { break }
                Start-Sleep -Milliseconds 150
                if ([DateTime]::UtcNow -gt $until) { throw 'No taskbar button' }
            } while ($true)
            $values = Get-Content "$dir\$phase"
            if ($values -notmatch '^\[[-0-9.,]*\]$') { throw 'Unexpected sample' }
            Write-Host "$who $phase $result calls=$values"
            New-Item "$dir\$phase.done" -ItemType File | Out-Null
        }
        if (!$proc.WaitForExit(10000) -or $proc.ExitCode) { throw 'Electron failed' }
    } finally { if (!$proc.HasExited) { $proc.Kill($true) } }
}
Test-Desktop 'explorerUser' @{}
$secret = ConvertTo-SecureString ('Xa3!' + [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24))) -AsPlainText -Force
$account = New-LocalUser -Name 'ODProbe' -Password $secret
try {
    Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $account
    $cred = [PSCredential]::new("$env:COMPUTERNAME\ODProbe", $secret)
    Test-Desktop 'otherUser' @{ Credential=$cred; LoadUserProfile=$true }
} finally { $secret.Dispose(); Remove-LocalUser -InputObject $account }
