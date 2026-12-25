import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appId, displayName, internalName, packageName } from '../../apps/desktop/src/next-identity.ts';
import { publicAssets } from './public-assets.mjs';
import { reviewedRun } from './proof.mjs';

function system(tool, ...args) {
  return execFileSync(tool, args, { encoding: 'utf8', timeout: 180000 });
}

export function launch(exe, cwd, run = execFileSync) {
  for (const restart of [false, true]) {
    run(exe, ['--internal-install-smoke', ...(restart ? ['--smoke-restart'] : [])], {
      cwd, timeout: 90000, stdio: 'ignore',
      env: { ...Object.fromEntries(['PATH', 'USER', 'LOGNAME', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP',
        'LOCALAPPDATA', 'APPDATA', 'USERPROFILE', 'ProgramFiles', 'ProgramFiles(x86)', 'ComSpec', 'PATHEXT']
        .filter(key => process.env[key]).map(key => [key, process.env[key]])), HOME: cwd, CFFIXED_USER_HOME: cwd, TMPDIR: cwd },
    });
    assert(statSync(join(cwd, restart ? 'restart.png' : 'installed.png')).size > 1024, 'Missing first window');
  }
}

export function checkMac(image, work, version, arch, team, { mounted, checkVersion }, run = system, start = launch) {
  assert.match(team, /^[A-Z0-9]{10}$/);
  const requirement = '=anchor apple generic and certificate leaf[subject.OU] = "' + team + '"';
  run('codesign', '--verify', '--strict', '-R', requirement, image);
  run('xcrun', 'stapler', 'validate', image);
  run('spctl', '--assess', '-t', 'open', '--context', 'context:primary-signature', '-vv', image);
  const installed = join(work, displayName + '.app');
  function verify(app) {
    run('codesign', '--verify', '--deep', '--strict', '-R', requirement + ' and identifier "' + appId + '"', app);
    run('xcrun', 'stapler', 'validate', app);
    run('spctl', '--assess', '--type', 'execute', '-vv', app);
    checkVersion(app, version, arch, run);
  }
  mounted(run, image, join(work, 'volume'), '-readonly', app => {
    verify(app);
    run('ditto', app, installed);
  });
  verify(installed);
  start(join(installed, 'Contents/MacOS', displayName), work);
}

export function checkWindows(setup, work, version, run = system, start = launch) {
  const verify = path => run('pwsh', '-NoProfile', '-NonInteractive', '-File',
    join(import.meta.dirname, 'public-signature.ps1'), path);
  const root = join(process.env.LOCALAPPDATA, 'Programs', internalName);
  const exe = join(root, internalName + '.exe');
  const uninstall = join(root, 'Uninstall ' + internalName + '.exe');
  verify(setup);
  assert(!statSync(root, { throwIfNoEntry: false }), 'Expected a clean user');
  run(setup, '/S');
  verify(exe);
  verify(uninstall);
  const pkg = JSON.parse(readFileSync(join(root, 'resources/app/package.json')));
  assert.deepEqual([pkg.name, pkg.version], [packageName, version]);
  start(exe, work);
  const copy = join(work, 'remove.exe');
  copyFileSync(uninstall, copy);
  verify(copy);
  run(copy, '/S', '_?=' + root);
  assert(!statSync(root, { throwIfNoEntry: false }), 'Uninstall failed');
}

export async function checkPublic(run, target, verify, read) {
  const file = run.plan.files.find(f => f.target === target);
  assert(file, 'Unknown public target');
  const download = await publicAssets(run, read);
  await download('SHA256SUMS');
  const work = mkdtempSync(join(tmpdir(), 'public-check-'));
  try {
    const installer = join(work, file.name);
    writeFileSync(installer, await download(file.name), { flag: 'wx' });
    await verify(installer, work, run.plan.version);
  } finally { rmSync(work, { recursive: true, force: true }); }
}

if (import.meta.main) {
  const target = process.platform + '-' + process.arch;
  assert.equal(target, process.argv[2]);
  const pins = JSON.parse(readFileSync('packaging/rehearsal/public.json'));
  await checkPublic(reviewedRun(process.env), target, process.platform === 'win32' ? checkWindows :
    async (image, work, version) => checkMac(image, work, version, process.arch, pins.appleTeamId,
      await import('../rehearsal/dmg.mjs')));
}
