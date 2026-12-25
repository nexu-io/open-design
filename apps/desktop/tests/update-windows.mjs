// Run only in a disposable Windows VM with all non-loopback adapters disconnected.
// The installed runtime executes its own adapter. No shipping entry point or feed override.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
// Keep the test's expected version independent of the packaging implementation.
export const rehearsalVersion = '1.0.0-beta.999';

export function checkInputs(args, interfaces) {
  const [flag, action, current, setup, digest] = args;
  assert.ok(flag === '--isolated-vm' && ['stage', 'verify'].includes(action) && args.length === 5);
  assert.ok(Object.values(interfaces).flat().every(entry => entry.internal), 'Disconnect all VM adapters');
  assert.match(current, /^1\.0\.0-beta\.(?:0|[1-9]\d{0,2})$/);
  assert.notEqual(current, rehearsalVersion);
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.match(setup, /\.exe$/i);
  return { action, current, setup, digest };
}

async function run() {
  assert.equal(process.platform, 'win32');
  assert.equal(process.arch, 'x64');
  const args = process.argv.slice(2);
  const { action, current, setup, digest } = checkInputs(args, networkInterfaces());
  const { internalName, appId, packageName } = await import('../dist/next-identity.js');
  const root = join(process.env.LOCALAPPDATA, 'Programs', internalName);
  const exe = join(root, internalName + '.exe');
  const app = join(root, 'resources/app');
  const expected = action === 'verify' ? rehearsalVersion : current;
  const target = resolve(setup);
  for (const path of [root, exe, app, target]) {
    assert.equal(realpathSync.native(path).toLowerCase(), path.toLowerCase());
    assert.ok(!lstatSync(path).isSymbolicLink());
  }
  const meta = JSON.parse(readFileSync(join(app, 'package.json')));
  assert.equal(meta.name, packageName);
  assert.equal(meta.version, expected);
  const { windowsPublisher } = JSON.parse(readFileSync(new URL('../../../packaging/rehearsal/public.json', import.meta.url)));
  const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA',
    'LOCALAPPDATA', 'PATH', 'ProgramFiles', 'ProgramFiles(x86)', 'ComSpec', 'PATHEXT']
    .filter(key => process.env[key]).map(key => [key, process.env[key]]));
  const shell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', String.raw`
    $ErrorActionPreference = 'Stop'
    $env:PSModulePath = Join-Path $PSHOME Modules
    foreach ($path in $env:OD_INSTALLED, $env:OD_TARGET) {
      $sig = Get-AuthenticodeSignature -LiteralPath $path
      if ($sig.Status -ne 'Valid' -or !$sig.TimeStamperCertificate -or
          $sig.SignerCertificate.Issuer -notlike '*Certum*' -or
          $sig.SignerCertificate.GetNameInfo('SimpleName', $false) -cne $env:OD_PUBLISHER) { throw 'Bad signer' }
    }
    $record = Get-ItemProperty -LiteralPath "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$env:OD_APP"
    if ($record.DisplayVersion -cne $env:OD_EXPECTED -or $record.InstallLocation -ine (Split-Path $env:OD_INSTALLED)) {
      throw 'Bad registration'
    }
    if ($env:OD_ACTION -eq 'verify') {
      $name = [IO.Path]::GetFileNameWithoutExtension($env:OD_INSTALLED)
      $running = Get-Process -Name $name -ErrorAction SilentlyContinue | Where-Object {
        try { $_.Path -ieq $env:OD_INSTALLED } catch { $false }
      }
      if (!$running) { throw 'No restarted application' }
    }
  `], { env: { ...env, OD_APP: appId, OD_ACTION: action, OD_INSTALLED: exe, OD_TARGET: target,
    OD_PUBLISHER: windowsPublisher, OD_EXPECTED: expected }, timeout: 60000 });
  const workspace = join(tmpdir(), 'od-verified-' + digest.slice(0, 24));
  const data = join(workspace, 'draft');
  const load = name => import(pathToFileURL(join(app, name)).href);
  const draft = { draftId: 'probe', revision: 1, payloadJson: JSON.stringify(current), updatedAtMs: 1234 };
  if (action === 'verify') {
    assert.equal(realpathSync.native(workspace).toLowerCase(), workspace.toLowerCase());
    assert.equal(readFileSync(join(workspace, 'baseline'), 'utf8'), current + ' ' + digest);
    const { bootstrapDesktopShell } = await load('dist/main.js');
    const runtime = bootstrapDesktopShell(data);
    try { assert.deepEqual(runtime.shellStore.getDraft('probe'), draft); }
    finally { assert.equal(runtime.shutdown(), 'complete'); }
    console.log('PASS installed version, registration, running app and cross-version SQLite draft');
    return;
  }
  if (process.execPath.toLowerCase() !== exe.toLowerCase()) {
    assert.equal(process.env.ELECTRON_RUN_AS_NODE, undefined);
    execFileSync(exe, [process.argv[1], ...args], {
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit', timeout: 300000,
    });
    console.log('Helper started. After the app restarts, run verify in the same VM.');
    return;
  }
  assert.equal(process.env.ELECTRON_RUN_AS_NODE, '1');
  const bytes = readFileSync(target);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), digest);
  mkdirSync(workspace);
  const { githubStage } = await import('./update-github.mjs');
  const { stageUpdate, prepareWindowsUpdate } = await load('node_modules/@open-design/desktop-adapters/dist/index.js');
  const { bootstrapDesktopShell } = await load('dist/main.js');
  const runtime = bootstrapDesktopShell(data);
  try { runtime.shellStore.saveDraft(draft); }
  finally { assert.equal(runtime.shutdown(), 'complete'); }
  writeFileSync(join(workspace, 'baseline'), current + ' ' + digest, { flag: 'wx' });
  const staged = await githubStage(workspace, bytes, { platform: 'win32', arch: 'x64', version: current },
    rehearsalVersion, stageUpdate);
  assert.equal(staged.item.sha256, digest);
  const install = await prepareWindowsUpdate(staged.file, staged.item, current);
  await install();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
