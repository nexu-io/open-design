import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { promisify } from "node:util";
import { installDeadline } from "./expiry.js";
import type { UpdateRelease } from "./feed.js";
import { UpdateFailure } from "./failure.js";

// Setup owns the transaction, including recovery when the original path is missing.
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
  if (!$script:expected -or $sig.SignerCertificate.GetNameInfo('SimpleName', $false) -cne $script:expected) {
    throw 'Unexpected publisher'
  }
  return $sig.SignerCertificate.Subject
}
function CheckVersion($version) {
  CheckPath (Split-Path -Parent $root)
  CheckPath $root
  CheckPath (Join-Path $root 'resources')
  CheckPath (Join-Path $root 'resources\app')
  CheckPath $package
  $directory = Join-Path $root 'resources\app\distributions'
  CheckPath $directory
  $distribution = Join-Path $directory 'opendesign.json'
  CheckPath $distribution
  $script:expected = (Get-Content -LiteralPath $distribution -Raw -Encoding UTF8 | ConvertFrom-Json).signing.winPublisher
  $pkg = Get-Content -LiteralPath $package -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($pkg.name -cne 'opendesign-next-test' -or $pkg.version -cne $version) { throw 'Unexpected version' }
}
function CheckInstaller {
  CheckVersion $env:OD_CURRENT_VERSION
  # Internal builds predating the signed bootstrap have a DN placeholder, not a SimpleName.
  if ($script:expected -match '^CN=') { exit 42 }
  CheckPath $stage
  $publisher = Publisher $exe
  if ((Publisher $env:OD_SETUP) -cne $publisher -or
      (Get-FileHash -LiteralPath $env:OD_SETUP -Algorithm SHA256).Hash -ine $env:OD_DIGEST) { throw 'Invalid installer' }
  return $publisher
}
`;
const install = String.raw`
# Leave cleanup to the next update check, which verifies the staging receipt.
$parent = Get-Process -Id ([int]$env:OD_PARENT) -ErrorAction SilentlyContinue
if ($parent -and !$parent.WaitForExit(30000)) { throw 'Application still running' }
$publisher = CheckInstaller
try {
  if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge [long]$env:OD_EXPIRY) { throw 'Expired update' }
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
  CheckVersion $env:OD_CURRENT_VERSION
  if ((Publisher $exe) -cne $publisher) { throw 'Invalid restored app' }
}
Start-Process -FilePath $exe -WorkingDirectory $root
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
  try {
    await promisify(execFile)(shell, [...args, verify + "CheckInstaller"], { env, signal, windowsHide: true, timeout: 60000 });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === 42) {
      throw new UpdateFailure("reinstall", "This Windows installation requires a new installer");
    }
    throw error;
  }
  return async expires => {
    env.OD_EXPIRY = String(installDeadline(item.notAfterMs, expires));
    await launchWindowsHelper(env, verify + install);
  };
}

export async function launchWindowsHelper(env: NodeJS.ProcessEnv, script: string): Promise<void> {
  const shell = join(env.SystemRoot!, "System32/WindowsPowerShell/v1.0/powershell.exe");
  const helper = spawn(shell, ["-NoProfile", "-NonInteractive", "-Command", script], {
    env, cwd: process.env.SystemRoot, windowsHide: true, detached: true, stdio: "ignore",
  });
  await once(helper, "spawn");
  helper.unref();
}
