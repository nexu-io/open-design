import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { promisify } from "node:util";
import type { UpdateRelease } from "./feed.js";

// beta.nsi uses a fixed per-user root and refuses non-empty destinations.
// Keep a complete, directly launchable sibling even if the helper is killed.
const verify = String.raw`
$ErrorActionPreference = 'Stop'
$root = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs\OpenDesign Next Test'
$exe = Join-Path $root 'OpenDesign Next Test.exe'
if ($exe -ine $env:OD_CURRENT_EXE) { throw 'Unexpected installation' }
function Publisher($file) {
  $sig = Get-AuthenticodeSignature -LiteralPath $file
  if ($sig.Status -ne 'Valid') { throw 'Invalid signature' }
  return $sig.SignerCertificate.Subject
}
$publisher = Publisher $exe
function CheckInstaller {
  if ((Publisher $env:OD_SETUP) -cne $publisher -or
      (Get-FileHash -LiteralPath $env:OD_SETUP -Algorithm SHA256).Hash -ine $env:OD_DIGEST) { throw 'Invalid installer' }
}
CheckInstaller
`;
const install = String.raw`
$parent = Get-Process -Id ([int]$env:OD_PARENT) -ErrorAction SilentlyContinue
if ($parent -and !$parent.WaitForExit(30000)) { throw 'Application still running' }
$backup = $root + '.previous-' + [Guid]::NewGuid()
$package = Join-Path $root 'resources\app\package.json'
function CheckVersion($version) {
  $pkg = Get-Content -LiteralPath $package -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($pkg.name -cne 'opendesign-next-test' -or $pkg.version -cne $version) { throw 'Unexpected version' }
}
CheckVersion $env:OD_CURRENT_VERSION
CheckInstaller
if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge [long]$env:OD_EXPIRY) { throw 'Expired update' }
[IO.Directory]::Move($root, $backup)
try {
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
  if ([IO.Directory]::Exists($root)) { [IO.Directory]::Move($root, $backup + '.incomplete') }
  [IO.Directory]::Move($backup, $root)
}
# Never launch a partially restored directory if either move above failed.
Start-Process -FilePath $exe -WorkingDirectory $root
[IO.File]::Delete($env:OD_SETUP)
`;

export async function prepareWindowsUpdate(file: string, item: UpdateRelease, current: string): Promise<() => Promise<void>> {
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
  await promisify(execFile)(shell, [...args, verify], { env, windowsHide: true, timeout: 60000 });
  return async () => {
    const helper = spawn(shell, [...args, verify + install], {
      env, cwd: process.env.SystemRoot, windowsHide: true, detached: true, stdio: "ignore",
    });
    await once(helper, "spawn");
    helper.unref();
  };
}
