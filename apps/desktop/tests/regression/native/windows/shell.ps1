param([string]$Phase)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Drawing
$desktop = [Windows.Automation.AutomationElement]::RootElement
$all = [Windows.Automation.Condition]::TrueCondition
$children = [Windows.Automation.TreeScope]::Children
$desc = [Windows.Automation.TreeScope]::Descendants
if ($Phase -eq 'toast') {
    $condition = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::NameProperty,'native-probe.png')
    $item = $desktop.FindFirst($desc,$condition)
    if (!$item) { exit 7 }
} else {
    $bar = $desktop.FindAll($children,$all) | Where-Object { $_.Current.ClassName -eq 'Shell_TrayWnd' } | Select-Object -First 1
    $item = $bar.FindAll($desc,$all) | Where-Object { $_.Current.Name -like 'OpenDesign*' -and
        $_.Current.ControlType -eq [Windows.Automation.ControlType]::Button } | Select-Object -First 1
    if (!$item) { exit 7 }
}
$r = $item.Current.BoundingRectangle
if ($r.Width -lt 8 -or $r.Height -lt 5 -or $r.Width -gt 400 -or $r.Height -gt 90) { throw 'Unsafe crop' }
$bmp = New-Object Drawing.Bitmap ([int]$r.Width),([int]$r.Height)
$g = [Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen([int]$r.Left,[int]$r.Top,0,0,$bmp.Size)
$g.Dispose()
$path = if ($Phase -in 'active','toast') { $env:OD_SHOT } else { "$env:OD_SHOT.$Phase.png" }
$bmp.Save($path,[Drawing.Imaging.ImageFormat]::Png)
if ($Phase -eq 'toast') { 'visible'; exit }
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
@{ fill=$fill; track=$track } | ConvertTo-Json -Compress
