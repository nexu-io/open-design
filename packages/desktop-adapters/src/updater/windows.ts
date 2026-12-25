import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { promisify } from "node:util";
import { installDeadline } from "./expiry.js";
import type { UpdateRelease } from "./feed.js";

// beta.nsi uses a fixed per-user root and refuses non-empty destinations.
// Keep a complete, directly launchable sibling even if the helper is killed.
const verify = String.raw`
$ErrorActionPreference = 'Stop'
$root = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs\OpenDesign Next Test'
$exe = Join-Path $root 'OpenDesign Next Test.exe'
$package = Join-Path $root 'resources\app\package.json'
$stage = Split-Path -Parent $env:OD_SETUP
if ($exe -ine $env:OD_CURRENT_EXE) { throw 'Unexpected installation' }
function CheckPath($path) {
  $entry = Get-Item -LiteralPath $path -Force
  if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected installation link' }
}
function Publisher($file) {
  CheckPath $file
  $sig = Get-AuthenticodeSignature -LiteralPath $file
  if ($sig.Status -ne 'Valid' -or !$sig.TimeStamperCertificate -or
      $sig.SignerCertificate.Issuer -notlike '*Certum*') { throw 'Invalid signature' }
  return $sig.SignerCertificate.Subject
}
function CheckVersion($version) {
  CheckPath (Split-Path -Parent $root)
  CheckPath $root
  CheckPath (Join-Path $root 'resources')
  CheckPath (Join-Path $root 'resources\app')
  CheckPath $package
  $pkg = Get-Content -LiteralPath $package -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($pkg.name -cne 'opendesign-next-test' -or $pkg.version -cne $version) { throw 'Unexpected version' }
}
function CheckInstaller {
  CheckVersion $env:OD_CURRENT_VERSION
  CheckPath $stage
  $publisher = Publisher $exe
  if ((Publisher $env:OD_SETUP) -cne $publisher -or
      (Get-FileHash -LiteralPath $env:OD_SETUP -Algorithm SHA256).Hash -ine $env:OD_DIGEST) { throw 'Invalid installer' }
  return $publisher
}
`;
const install = String.raw`
# Match the bounded scanner-lock retry policy in packaging/internal/Install.ps1.
function MoveDirectory($from, $to) {
  for ($attempt = 1; $attempt -le 5; $attempt++) {
    try {
      CheckPath $from
      [IO.Directory]::Move($from, $to)
      return
    } catch {
      $cause = $_.Exception.GetBaseException()
      if ($attempt -eq 5 -or ($cause -isnot [IO.IOException] -and
          $cause -isnot [UnauthorizedAccessException])) { throw }
      [Threading.Thread]::Sleep(400)
    }
  }
}
$backup = $root + '.previous-' + [Guid]::NewGuid()
$moved = $false
try {
  $parent = Get-Process -Id ([int]$env:OD_PARENT) -ErrorAction SilentlyContinue
  if ($parent -and !$parent.WaitForExit(30000)) { throw 'Application still running' }
  $publisher = CheckInstaller
  function CheckExpiry {
    if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge [long]$env:OD_EXPIRY) { throw 'Expired update' }
  }
  if (!$env:OD_RECHECKED) { CheckExpiry }
  $expired = $false
  try {
    if ($env:OD_RECHECKED) { CheckExpiry }
    MoveDirectory $root $backup
    $moved = $true
    if ($env:OD_RECHECKED) { CheckExpiry }
    $child = Start-Process -FilePath $env:OD_SETUP -ArgumentList '/S' -Wait -PassThru
    if ($child.ExitCode -ne 0) { throw 'Install failed' }
    CheckVersion $env:OD_VERSION
    if ((Publisher $exe) -cne $publisher) { throw 'Wrong publisher' }
    $stream = [IO.File]::OpenRead($exe)
    try {
      $reader = [IO.BinaryReader]::new($stream)
      $stream.Position = 60
      $stream.Position = $reader.ReadInt32()
      if ($reader.ReadUInt32() -ne 17744 -or $reader.ReadUInt16() -ne 34404) { throw 'Not x64' }
    } finally { $stream.Dispose() }
  } catch {
    $expired = $_.Exception.Message -eq 'Expired update'
    if ($moved) {
      if ([IO.Directory]::Exists($root)) { MoveDirectory $root ($backup + '.incomplete') }
      MoveDirectory $backup $root
    }
    CheckVersion $env:OD_CURRENT_VERSION
    if ((Publisher $exe) -cne $publisher) { throw 'Invalid restored app' }
  }
  Start-Process -FilePath $exe -WorkingDirectory $root
  if ($expired) {
    Add-Type -AssemblyName System.Windows.Forms
    $message = if ([Globalization.CultureInfo]::CurrentUICulture.Name -like 'zh*') {
      '更新已过期，未安装。已重新打开当前版本。'
    } else { 'The update expired and was not installed. Reopened the current version.' }
    [System.Windows.Forms.MessageBox]::Show($message, 'OpenDesign')
  }
} finally {
  CheckPath $stage
  CheckPath $env:OD_SETUP
  [IO.File]::Delete($env:OD_SETUP)
  [IO.Directory]::Delete($stage)
}
`;

export async function prepareWindowsUpdate(file: string, item: UpdateRelease, current: string, signal?: AbortSignal): Promise<(expires?: number) => Promise<void>> {
  if (item.platform !== "win32" || item.arch !== "x64" || !process.env.SystemRoot) throw Error("Unsupported install");
  const shell = join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe");
  const args = ["-NoProfile", "-NonInteractive", "-Command"];
  const env = {
    SystemRoot: process.env.SystemRoot, WINDIR: process.env.SystemRoot,
    TEMP: process.env.TEMP, TMP: process.env.TMP, LOCALAPPDATA: process.env.LOCALAPPDATA,
    USERPROFILE: process.env.USERPROFILE, APPDATA: process.env.APPDATA,
    PATH: join(process.env.SystemRoot, "System32"), OD_CURRENT_EXE: process.execPath, OD_SETUP: file, OD_DIGEST: item.sha256,
    OD_PARENT: String(process.pid), OD_VERSION: item.version, OD_CURRENT_VERSION: current, OD_EXPIRY: String(item.notAfterMs),
  };
  await promisify(execFile)(shell, [...args, verify + "CheckInstaller"], { env, signal, windowsHide: true, timeout: 60000 });
  return async expires => {
    const deadline = installDeadline(item.notAfterMs, expires);
    const helper = spawn(shell, [...args, verify + install], {
      env: expires === undefined ? env : { ...env, OD_EXPIRY: String(deadline), OD_RECHECKED: "1" },
      cwd: process.env.SystemRoot, windowsHide: true, detached: true, stdio: "ignore",
    });
    await once(helper, "spawn");
    helper.unref();
  };
}
