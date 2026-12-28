import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { installDeadline } from "./expiry.js";
import type { UpdateRelease } from "./feed.js";
import { UpdateFailure } from "./failure.js";

// A pipe lives only for this attempt. EOF (cancel, crash or timeout) never
// authorizes an install, and no handshake files enter the sealed staging dir.
const handshake = String.raw`
$ErrorActionPreference = 'Stop'
function WaitForCommit {
  $pipe = [IO.Pipes.NamedPipeClientStream]::new('.', $env:OD_PIPE, [IO.Pipes.PipeDirection]::InOut)
  try {
    $pipe.Connect(3000)
    # Hold the original process handle before reporting readiness. No cmdlet
    # discovery or module loading is needed to look up a single process ID.
    $parent = [Diagnostics.Process]::GetProcessById([int]$env:OD_PARENT)
    [void]$parent.Handle
    $proof = [Text.Encoding]::ASCII.GetBytes($env:OD_READY)
    $env:OD_READY = $null
    $pipe.Write($proof, 0, $proof.Length)
    $line = [IO.StreamReader]::new($pipe).ReadLine()
    if ($line -cnotmatch '^INSTALL [0-9]+$') { exit 1 }
    $env:OD_EXPIRY = $line.Substring(8)
    try { $pipe.WriteByte(2) } catch [IO.IOException] { } # Already authorized.
  } finally { $pipe.Dispose() }
  if (!$parent.WaitForExit(30000)) { throw 'Application still running' }
}
`;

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
WaitForCommit
${verify}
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
  start(): Promise<() => void>;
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
    recheck: preflight,
    async start() {
      helper = await launchWindowsHelper(env, install, signal);
      return helper.assertReady;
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
      await installer.start();
      await installer.install(expires);
    } finally { installer.discard(); }
  };
}

// libuv sets JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK on its kill-on-close job.
// A normal, hidden child can therefore start a grandchild outside that job.
// CreateNoWindow gives Windows PowerShell a hidden console from the outset.
// Only the fixed, encoded script is an argument. No cmd.exe parses any values.
const launch = String.raw`
$ErrorActionPreference = 'Stop'
$info = [Diagnostics.ProcessStartInfo]::new()
$info.FileName = [IO.Path]::Combine($PSHOME, 'powershell.exe')
$info.UseShellExecute = $false
$info.CreateNoWindow = $true
$info.Arguments = '-NoProfile -NonInteractive -EncodedCommand ' + $env:OD_SCRIPT
$info.EnvironmentVariables.Remove('OD_SCRIPT')
$child = [Diagnostics.Process]::Start($info)
$child.WaitForExit()
`;

interface WindowsHelper {
  assertReady(): void;
  commit(expiry: number): Promise<void>;
  discard(): void;
}

function unavailable(): UpdateFailure {
  return new UpdateFailure("launch", "Windows update helper did not start");
}

export async function launchWindowsHelper(
  env: NodeJS.ProcessEnv, script: string, signal?: AbortSignal, timeoutMs = 30000,
  trace?: (event: string) => void,
): Promise<WindowsHelper> {
  signal?.throwIfAborted();
  const system = join(env.SystemRoot!, "System32");
  const name = "od-update-" + randomUUID();
  const proof = randomUUID();
  const ready = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<Buffer | undefined>();
  let socket: Socket | undefined;
  let stopped = false;
  function stop(): void {
    stopped = true;
    ready.reject(signal?.aborted ? signal.reason : unavailable());
    reply.resolve(undefined);
  }
  const server = createServer(client => {
    trace?.("pipe connected");
    server.close();
    socket = client;
    client.on("error", stop);
    client.once("end", stop);
    client.once("close", stop);
    let received = "";
    client.on("data", function identify(bytes) {
      received += bytes.toString("latin1");
      if (!proof.startsWith(received)) return stop();
      if (received !== proof) return;
      client.off("data", identify);
      ready.resolve();
    });
  });
  server.maxConnections = 1;
  function discard(): void {
    stop();
    if (server.listening) server.close();
    socket?.destroy();
  }
  function assertReady(): Socket {
    if (stopped || !socket?.writable) throw unavailable();
    return socket;
  }
  const timer = setTimeout(() => { trace?.("readiness timeout"); stop(); }, timeoutMs);
  signal?.addEventListener("abort", stop, { once: true });
  server.on("error", stop);
  try {
    server.listen("\\\\.\\pipe\\" + name, () => {
      if (stopped) return discard();
      try {
        const helper = spawn(join(system, "WindowsPowerShell/v1.0/powershell.exe"),
          ["-NoProfile", "-NonInteractive", "-Command", launch], {
            cwd: system, windowsHide: true, stdio: trace ? ["ignore", "ignore", "pipe"] : "ignore",
            env: { ...env, OD_PIPE: name, OD_READY: proof, OD_SCRIPT: Buffer.from(handshake + script, "utf16le").toString("base64") },
          });
        if (trace) {
          helper.once("spawn", () => trace("outer process started"));
          helper.once("exit", code => trace("outer exit " + code));
          helper.stderr?.on("data", chunk => trace("stderr " + chunk.toString()));
        }
        helper.once("error", stop);
        helper.once("exit", stop);
        helper.unref();
      } catch { stop(); }
    });
    await ready.promise;
    signal?.throwIfAborted();
    assertReady();
    return {
      assertReady, discard,
      async commit(expiry) {
        const pipe = assertReady();
        const timeout = setTimeout(() => reply.resolve(undefined), 2000);
        try {
          pipe.once("data", reply.resolve);
          pipe.write("INSTALL " + expiry + "\n");
          // INSTALL cannot be recalled. Even if the reply is lost, preserve
          // staging and let the next launch settle the pending attempt.
          const ack = await reply.promise;
          if (ack?.length === 1 && ack[0] === 2) trace?.("acknowledged");
        } finally { clearTimeout(timeout); discard(); }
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
