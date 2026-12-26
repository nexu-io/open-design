import { execFile, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { app, out, temp, ui, wait } from './ui.mjs';

const key = join(temp, 'intel-private/receiver.key');
export function command(tool, args, timeout = 15000) {
  const result = spawnSync(tool, args, { timeout, killSignal: 'SIGKILL', encoding: 'utf8', maxBuffer: 8388608 });
  if (result.error || result.status !== 0) {
    throw Error(tool + (result.error?.code === 'ETIMEDOUT' ? ' timeout' : ' failed'), { cause: result.error });
  }
  return result.stdout.trim();
}
export function quarantine(path) {
  const flag = '0083;' + Math.floor(Date.now() / 1000).toString(16) + ';IntelRehearsal;' + randomUUID();
  command('xattr', ['-w', 'com.apple.quarantine', flag, path]);
  assert.equal(command('xattr', ['-p', 'com.apple.quarantine', path]), flag);
}
export async function install(source, folder = 'finder-copy') {
  assert.ok(!existsSync(app));
  const stage = join(realpathSync(temp), folder);
  mkdirSync(stage, { mode: 0o700 });
  const staged = join(stage, 'OpenDesign.app');
  const script = `on run argv
    set origin to (POSIX file (item 1 of argv)) as alias
    set destination to (POSIX file (item 2 of argv)) as alias
    with timeout of 80 seconds
      tell application "Finder"
        set copied to duplicate origin to destination
        activate
        reveal copied
        select copied
      end tell
    end timeout
  end run`;
  command('osascript', ['-e', script, source, stage], 90000);
  await sleep(1500);
  ui('finderCopy', staged);
  command('osascript', ['-e', 'tell application "Finder" to open (POSIX file "/Applications" as alias)']);
  await sleep(1500);
  const target = command('osascript', ['-e', 'tell application "Finder" to POSIX path of (target of front Finder window as alias)']);
  assert.equal(target, '/Applications/');
  ui('finderMove');
  await wait(() => !existsSync(staged) && existsSync(app), 45);
  const flag = command('xattr', ['-p', 'com.apple.quarantine', app]);
  assert.match(flag, /^[0-9a-f]+;/i);
  return { method: 'Finder duplicate and Move Item Here', path: app, quarantineFlags: flag.split(';')[0] };
}
export function desktop(name) {
  assert.ok(!existsSync(key));
  command('screencapture', ['-x', '-m', join(out, name)], 5000);
}
export async function diagnose() {
  if (existsSync(key)) return;
  console.log('BEGIN diagnostics');
  try { desktop('failure-desktop.png'); } catch { console.error('Desktop capture failed'); }
  const commands = {
    windows: [join(temp, 'intel-ui'), ['inventory']],
    dialogs: [join(temp, 'intel-ui'), ['inspect']],
    processes: ['ps', ['-axo', 'pid,ppid,state,comm']],
    mounts: ['/sbin/mount', []],
    quarantine: ['xattr', ['-p', 'com.apple.quarantine', app]],
    assessment: ['/usr/sbin/spctl', ['--assess', '--type', 'execute', '-vv', app]],
    policy: ['/usr/bin/log', ['show', '--last', '5m', '--style', 'compact', '--info', '--predicate',
      'process IN {"syspolicyd", "CoreServicesUIAgent", "XprotectService", "XProtectService", "AppleSystemPolicy"} OR subsystem CONTAINS[c] "AppleSystemPolicy" OR senderImagePath CONTAINS[c] "AppleSystemPolicy"']],
  };
  await Promise.all(Object.entries(commands).map(([name, [tool, args]]) => new Promise(resolve => {
    execFile(tool, args, { timeout: name === 'assessment' ? 45000 : 12000, killSignal: 'SIGKILL',
      encoding: 'utf8', maxBuffer: 8388608 }, (error, stdout, stderr) => {
      const text = [stdout, stderr].join('\n')
        .replace(/https?:\/\/[^\s]+/gi, '[url]').replace(/[a-z0-9_+-]{48,}/gi, '[redacted]');
      const status = error ? error.code ?? error.signal ?? 'failed' : 0;
      try { writeFileSync(join(out, name + '.txt'), 'status=' + status + '\n' + text); }
      catch { console.error('Could not persist', name); }
      resolve();
    });
  })));
  console.log('END diagnostics');
}
let opener;
export function stop() {
  if (opener && opener.exitCode === null) opener.kill('SIGKILL');
  spawnSync(join(temp, 'intel-ui'), ['stop'], { timeout: 4000, killSignal: 'SIGKILL', stdio: 'ignore' });
}
export async function launch(seconds = 180, screenshot = 'gatekeeper.png', settle = 5000) {
  opener = spawn('/usr/bin/open', [app], { stdio: 'ignore', timeout: seconds * 1000, killSignal: 'SIGKILL' });
  opener.unref();
  let failed = false;
  opener.once('error', () => { failed = true; });
  let confirmed = false;
  const pid = await wait(() => {
    if (!confirmed && ui('gatekeeper') === 'Open') {
      desktop(screenshot);
      assert.equal(ui('approve'), 'Open');
      confirmed = true;
      console.log('Confirmed normal Gatekeeper Open');
    }
    if (failed || opener.exitCode || opener.signalCode) throw Error('Launch failed');
    return ui('pid');
  }, seconds);
  await sleep(settle);
  assert.equal(ui('pid'), pid);
  return { pid, bundle: app, executable: app + '/Contents/MacOS/OpenDesign', confirmation: confirmed ? screenshot : 'No Open dialog observed' };
}
