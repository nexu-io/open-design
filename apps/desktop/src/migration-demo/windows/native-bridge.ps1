# Windows-only native interop: PowerShell 5.1/.NET registry and WScript Shell links.
# No elevation, policy bypass, process termination, UserChoice mutation, or network.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$request = ConvertFrom-Json ([Console]::In.ReadToEnd())
# Node already resolves and validates the OS temp directory (including a
# possible junction); do not independently select a different TEMP/TMP.
$root = Get-Item -LiteralPath $request.root -Force
if (!$root.PSIsContainer -or $root.Name -notmatch '^od-inplace-win-poc-[A-Za-z0-9]+$' -or
    ($root.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    $root.Parent.FullName -ine $request.tempRoot -or
    !(Test-Path -LiteralPath (Join-Path $root.FullName 'fixture.json') -PathType Leaf)) { throw 'Not a disposable fixture' }
$registry = @{
  oldUninstall = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\OD-Inplace-Windows-PoC'
  nextUninstall = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\OM-Inplace-Windows-PoC'
  oldAppPath = 'Software\Microsoft\Windows\CurrentVersion\App Paths\Open Design Migration PoC.exe'
  nextAppPath = 'Software\Microsoft\Windows\CurrentVersion\App Paths\OpenMotion Migration PoC.exe'
  oldProtocol = 'Software\Classes\od-inplace-poc'
  nextProtocol = 'Software\Classes\openmotion'
}
$cu = [Microsoft.Win32.RegistryKey]::OpenBaseKey('CurrentUser', 'Registry64')
function Assert-ProtocolAvailable($schemes) {
  # Never steal another user's/machine's registered handler. For HKCU the
  # transaction separately checks and snapshots the exact tree before writing.
  foreach ($view in @('Registry64', 'Registry32')) {
    $machine = [Microsoft.Win32.RegistryKey]::OpenBaseKey('LocalMachine', $view)
    try {
      foreach ($scheme in $schemes) {
        $key = $machine.OpenSubKey("Software\Classes\$scheme")
        if ($null -ne $key) { $key.Close(); throw 'Machine protocol already registered' }
        foreach ($choice in @('UserChoice','UserChoiceLatest')) {
          $key = $cu.OpenSubKey("Software\Microsoft\Windows\Shell\Associations\UrlAssociations\$scheme\$choice")
          if ($null -ne $key) { $key.Close(); throw 'Existing user protocol choice' }
        }
      }
    } finally { $machine.Close() }
  }
}
function Get-RegTree($key, $relative) {
  $values = @()
  foreach ($name in $key.GetValueNames()) {
    $kind = $key.GetValueKind($name).ToString()
    if ($kind -notin @('String','DWord')) { throw 'Unsupported registry value type' }
    $values += [pscustomobject]@{name=$name; kind=$kind; data=$key.GetValue($name)}
  }
  [pscustomobject]@{path=$relative; values=$values}
  foreach ($child in $key.GetSubKeyNames()) {
    $sub = $key.OpenSubKey($child)
    try {
      $rel = if ($relative -eq '') { $child } else { "$relative\$child" }
      Get-RegTree $sub $rel
    } finally { $sub.Close() }
  }
}
function Read-Reg($path) {
  $key = $cu.OpenSubKey($path)
  if ($null -eq $key) { return $null }
  try { return [pscustomobject]@{keys=@(Get-RegTree $key '')} } finally { $key.Close() }
}
function Canonical-Reg($value) {
  if ($null -eq $value) { return 'null' }
  $keys = @()
  # Both actual and expected records are PSCustomObjects. Use explicit
  # property expressions so enumeration order cannot affect Windows PS 5.1.
  foreach ($k in ($value.keys | Sort-Object -Property { $_.path.ToLowerInvariant() })) {
    $values = @()
    foreach ($v in ($k.values | Sort-Object -Property { $_.name.ToLowerInvariant() })) {
      $values += [ordered]@{name=$v.name.ToLowerInvariant(); kind=$v.kind; data=$v.data}
    }
    $keys += [ordered]@{path=$k.path.ToLowerInvariant(); values=$values}
  }
  return ConvertTo-Json -InputObject $keys -Depth 20 -Compress
}
function Write-Reg($path, $value, $expected) {
  if ((Canonical-Reg (Read-Reg $path)) -cne (Canonical-Reg $expected)) { throw 'Registry owner changed before write' }
  $cu.DeleteSubKeyTree($path, $false)
  $cu.Flush()
  if ($null -eq $value) { return }
  foreach ($entry in $value.keys) {
    $target = if ($entry.path -eq '') { $path } else { "$path\$($entry.path)" }
    $key = $cu.CreateSubKey($target)
    try {
      foreach ($v in $entry.values) {
        if ($v.kind -eq 'DWord') { $key.SetValue($v.name, [int]$v.data, 'DWord') }
        elseif ($v.kind -eq 'String') { $key.SetValue($v.name, [string]$v.data, 'String') }
        else { throw 'Unsupported registry value type' }
      }
      $key.Flush()
    } finally { $key.Close() }
  }
}
function Link-Path($id) {
  $folder = if ($id -eq 'startMenu') { 'Programs' } else { 'Desktop' }
  $dir = $shell.SpecialFolders.Item($folder)
  if (!(Test-Path -LiteralPath $dir -PathType Container)) { throw 'Shortcut directory unavailable' }
  # Only the clean same-volume test layout is supported, not redirected
  # corporate/OneDrive folders. Keep temporary links outside Shell discovery.
  if ([IO.Path]::GetPathRoot($dir) -ine [IO.Path]::GetPathRoot($root.FullName)) { throw 'Shortcut volume differs from fixture' }
  return Join-Path $dir 'Open Design Migration PoC.lnk'
}
function Read-Link($path) {
  try { $info = Get-Item -LiteralPath $path -Force -ErrorAction Stop }
  catch [System.Management.Automation.ItemNotFoundException] { return $null }
  if ($info.PSIsContainer -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe shortcut' }
  $link = $shell.CreateShortcut($path)
  return @{
    target=$link.TargetPath; arguments=$link.Arguments; workingDirectory=$link.WorkingDirectory
    iconLocation=$link.IconLocation; description=$link.Description
    bytes=[Convert]::ToBase64String([IO.File]::ReadAllBytes($path))
  }
}
function Write-Link($path, $value, $expected) {
  # Recheck type and don't follow a reparse-point link.
  $prior = Read-Link $path
  if (($null -eq $prior) -ne ($null -eq $expected) -or ($null -ne $prior -and $prior.bytes -cne $expected.bytes)) { throw 'Shortcut changed before write' }
  if ($null -eq $value) {
    if ($null -ne $prior) { [IO.File]::Delete($path) }
    return
  }
  $temp = Join-Path $root.FullName ("shortcut-" + [Guid]::NewGuid().ToString() + '.lnk')
  try {
    if ($value.bytes) { [IO.File]::WriteAllBytes($temp, [Convert]::FromBase64String($value.bytes)) }
    else {
      $link = $shell.CreateShortcut($temp)
      $link.TargetPath = $value.target
      $link.Arguments = $value.arguments
      $link.WorkingDirectory = $value.workingDirectory
      $link.IconLocation = $value.iconLocation
      $link.Description = $value.description
      $link.Save()
    }
    if ($null -eq $prior) { [IO.File]::Move($temp, $path) }
    else { [IO.File]::Replace($temp, $path, $null) }
  } finally { if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
}
try {
  $result = $null
  if ($request.action -eq 'eligible') { Assert-ProtocolAvailable @('openmotion','od-inplace-poc') }
  elseif ($request.action -eq 'idle') {
    # Stubs have no background processes. Fail closed, never kill by name.
    if (Get-Process -Name 'Open Design Migration PoC','OpenMotion Migration PoC','Uninstall Old PoC','Uninstall Next PoC' -ErrorAction SilentlyContinue) { throw 'Close the fixture app first' }
  }
  elseif ($registry.ContainsKey($request.id)) {
    if ($request.action -eq 'read') { $result = Read-Reg $registry[$request.id] }
    elseif ($request.action -eq 'write') {
      if ($request.mode -notin @('forward','restore')) { throw 'Unknown write mode' }
      # Restore only compensates the owned HKCU tree with compare-before-write;
      # an unrelated machine/default registration must not block that cleanup.
      if ($request.mode -eq 'forward' -and $null -ne $request.value) {
        if ($request.id -eq 'oldProtocol') { Assert-ProtocolAvailable @('od-inplace-poc') }
        if ($request.id -eq 'nextProtocol') { Assert-ProtocolAvailable @('openmotion') }
      }
      Write-Reg $registry[$request.id] $request.value $request.expected
    } else { throw 'Unknown registry operation' }
  }
  elseif ($request.id -in @('startMenu','desktop')) {
    $shell = New-Object -ComObject WScript.Shell
    $path = Link-Path $request.id
    if ($request.action -eq 'read') { $result = Read-Link $path }
    elseif ($request.action -eq 'write') {
      if ($request.mode -notin @('forward','restore')) { throw 'Unknown write mode' }
      Write-Link $path $request.value $request.expected
    }
    else { throw 'Unknown shortcut operation' }
  } else { throw 'Unknown fixture operation' }
  # Windows PowerShell 5.1 may emit nothing for a top-level null. The
  # native caller expects one valid JSON response for every operation.
  if ($null -eq $result) { [Console]::WriteLine('null') }
  else { [Console]::WriteLine((ConvertTo-Json -InputObject $result -Depth 20 -Compress)) }
} finally { $cu.Close() }
