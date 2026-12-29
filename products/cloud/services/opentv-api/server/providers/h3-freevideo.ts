import { once } from 'node:events';
import { runCommand, spawnManaged } from '../child-processes.ts';
import path from 'node:path';
import { downloadH3Artifact } from './h3-download.ts';

// Update these pins together after checking the upstream release and leaf certificate.
export const freeVideo = {
  version: 'v0.6.29',
  url: 'https://github.com/FlashML-org/FreeVideo/releases/download/v0.6.29/FreeVideo.exe',
  size: 111244112,
  sha256: 'e2f597a247492d319efb628c25c5d0c019a15ee6916baac31088363f5271eead',
  signer: '1b923ffb831bfa150ce946da9720f2c3f4311cde3c7155fae1e358c7a89bb85d', // FlashML LLC
};

export function checkAuthenticode(status: unknown, certificate: unknown) {
  if (status !== 'Valid' || certificate !== freeVideo.signer) {
    throw new Error('FreeVideo Authenticode signature or publisher verification failed');
  }
}

// Only probe Windows trust. No downloaded script, profile, policy override,
// interpolated filename or launcher is executed by the signature probe.
export async function verifyFreeVideo(file: string, signal: AbortSignal) {
  const system = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  const probe = path.win32.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const { stdout } = await runCommand(probe, ['-NoProfile', '-NonInteractive', '-Command', [
    "$ErrorActionPreference = 'Stop'",
    '$s = Get-AuthenticodeSignature -LiteralPath $env:OPENTV_VERIFY_FILE',
    '$hash = [Security.Cryptography.SHA256]::Create().ComputeHash($s.SignerCertificate.RawData)',
    "@{ status = $s.Status.ToString(); certificate = [BitConverter]::ToString($hash).Replace('-', '').ToLowerInvariant() } | ConvertTo-Json -Compress",
  ].join('; ')], {
    signal, timeout: 30_000, windowsHide: true,
    env: { ...process.env, OPENTV_VERIFY_FILE: file },
  });
  const result = JSON.parse(stdout);
  checkAuthenticode(result?.status, result?.certificate);
}

export async function launchFreeVideo(
  dir: string, mirror: boolean, signal: AbortSignal, progress: (bytes: number) => void,
) {
  const file = path.join(dir, 'FreeVideo.exe');
  await downloadH3Artifact(file, freeVideo, signal, progress, verifyFreeVideo);
  signal.throwIfAborted();
  // Do not hand sidecar credentials, Node options or Electron's Node mode to a third-party app.
  const inherited = new Set([
    'systemroot', 'windir', 'comspec', 'systemdrive', 'path', 'pathext', 'temp', 'tmp',
    'username', 'userprofile', 'homedrive', 'homepath', 'appdata', 'localappdata',
    'programdata', 'programfiles', 'programfiles(x86)', 'programw6432', 'public',
    'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy', 'ssl_cert_file', 'requests_ca_bundle',
    'processor_architecture', 'number_of_processors', 'cuda_path', 'cuda_visible_devices',
  ]);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => inherited.has(key.toLowerCase())));
  if (mirror) env.HF_ENDPOINT = 'https://hf-mirror.com';
  // Users must complete Install & launch in the FreeVideo GUI.
  const child = spawnManaged(file, [], { cwd: dir, stdio: 'ignore', env, windowsHide: false });
  await once(child, 'spawn');
  return child;
}
