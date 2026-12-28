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
$parent = Get-Process -Id ([int]$env:OD_PARENT)
[void]$parent.Handle
WaitForCommit
if (!$parent.WaitForExit(30000)) { throw 'Application still running' }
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

export function windowsEnvironment(): NodeJS.ProcessEnv {
  const root = process.env.SystemRoot;
  if (!root) throw Error("Unsupported install");
  return {
    SystemRoot: root, WINDIR: root, PATH: join(root, "System32"),
    TEMP: process.env.TEMP, TMP: process.env.TMP, LOCALAPPDATA: process.env.LOCALAPPDATA,
    USERPROFILE: process.env.USERPROFILE, APPDATA: process.env.APPDATA,
  };
}

export async function windowsInstaller(file: string, item: UpdateRelease, current: string, signal?: AbortSignal): Promise<{
  recheck(deadline: AbortSignal): Promise<void>;
  assertReady(): void;
  install(expires?: number): Promise<void>;
  discard(): void;
}> {
  if (item.platform !== "win32" || item.arch !== "x64") throw Error("Unsupported install");
  const base = windowsEnvironment();
  const shell = join(base.SystemRoot!, "System32/WindowsPowerShell/v1.0/powershell.exe");
  const args = ["-NoProfile", "-NonInteractive", "-Command"];
  const env = {
    ...base, OD_CURRENT_EXE: process.execPath, OD_SETUP: file, OD_DIGEST: item.sha256,
    OD_PARENT: String(process.pid), OD_VERSION: item.version, OD_CURRENT_VERSION: current, OD_EXPIRY: String(item.notAfterMs),
  };
  async function preflight(signal?: AbortSignal) {
    try {
      await promisify(execFile)(shell, [...args, verify + "CheckInstaller"], { env, signal, windowsHide: true, timeout: 60000 });
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === 42) {
        throw new UpdateFailure("reinstall", "This Windows installation requires a new installer");
      }
      throw error;
    }
  }
  await preflight(signal);
  let helper: WindowsHelper | undefined;
  return {
    async recheck(deadline) {
      await preflight(deadline);
      helper = await launchWindowsHelper(env, verify + install, deadline);
    },
    assertReady() {
      if (!helper) throw unavailable();
      helper.assertReady();
    },
    async install(expires) {
      if (!helper) throw unavailable();
      await helper.commit(installDeadline(item.notAfterMs, expires));
    },
    discard() { helper?.discard(); },
  };
}

// Keep the installed-client rehearsal entry point on the same launch path.
export async function prepareWindowsUpdate(file: string, item: UpdateRelease, current: string, signal?: AbortSignal): Promise<(expires?: number) => Promise<void>> {
  const installer = await windowsInstaller(file, item, current, signal);
  return async expires => {
    try {
      await installer.recheck(signal ?? new AbortController().signal);
      await installer.install(expires);
    } finally { installer.discard(); }
  };
}

// The script is fixed by the adapter. cmd sees only a short, constant command,
// even when the script or the UTF-16 paths would exceed its 8191 character limit.
const bootstrap = Buffer.from(`
$ErrorActionPreference = 'Stop'
$body = [ScriptBlock]::Create($env:OD_SCRIPT)
Remove-Item Env:OD_SCRIPT
function WaitForCommit {
  [Console]::Out.WriteLine('READY')
  [Console]::Out.Flush()
  $line = [Console]::In.ReadLine()
  if ($line -cnotmatch '^INSTALL [0-9]+$') { exit 1 }
  $env:OD_EXPIRY = $line.Substring(8)
}
& $body
`, "utf16le").toString("base64");

interface WindowsHelper {
  assertReady(): void;
  commit(expiry: number): Promise<void>;
  discard(): void;
}

function unavailable(): UpdateFailure {
  return new UpdateFailure("launch", "Windows update helper did not start");
}

export async function launchWindowsHelper(
  env: NodeJS.ProcessEnv, script: string, signal?: AbortSignal, timeoutMs = 5000,
): Promise<WindowsHelper> {
  signal?.throwIfAborted();
  if (script.length > 7500) throw unavailable();
  const system = join(env.SystemRoot!, "System32");
  // Keep cmd outside libuv's kill-on-close job. /b shares the hidden console
  // and pipes, /wait makes an early PowerShell exit observable. No user input
  // is interpolated into the command, including the working directory.
  const helper = spawn(join(system, "cmd.exe"), [
    "/d", "/v:off", "/c", "start", '""', "/b", "/wait",
    "WindowsPowerShell\\v1.0\\powershell.exe", "-NoProfile", "-NonInteractive",
    "-WindowStyle", "Hidden", "-EncodedCommand", bootstrap,
  ], {
    cwd: system, env: { ...env, OD_SCRIPT: script }, windowsHide: true, windowsVerbatimArguments: true,
    detached: true, stdio: ["pipe", "pipe", "ignore"],
  });
  const ready = Promise.withResolvers<void>();
  let stopped = false;
  function stop(): void {
    stopped = true;
    ready.reject(unavailable());
  }
  function discard(): void {
    stop();
    helper.stdin.destroy();
    helper.stdout.destroy();
    helper.unref();
  }
  function assertReady(): void {
    if (stopped || helper.exitCode !== null || helper.stdin.destroyed) throw unavailable();
  }
  helper.once("error", stop);
  helper.once("exit", stop);
  helper.stdin.on("error", stop);
  helper.stdout.on("error", stop);
  helper.stdout.once("end", stop);
  let line = "";
  helper.stdout.on("data", chunk => {
    line += chunk.toString("ascii");
    if (line === "READY\r\n" || line === "READY\n") ready.resolve();
    else if (line.length >= 7 || line.includes("\n")) stop();
  });
  const timer = setTimeout(stop, timeoutMs);
  signal?.addEventListener("abort", stop, { once: true });
  try {
    await ready.promise;
    signal?.throwIfAborted();
    assertReady();
    return {
      assertReady, discard,
      async commit(expiry) {
        assertReady();
        try {
          helper.stdin.end("INSTALL " + expiry + "\n");
          await once(helper.stdin, "finish");
        } finally { discard(); }
      },
    };
  } catch (error) {
    discard();
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}
