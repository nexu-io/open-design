import { command, diagnose, install, launch, quarantine, stop } from './launch.mjs';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, watch, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { after, before, cleanup, expected, phase, prepare, receive } from './handoff.mjs';
import { UiTimeout, about, app, check, has, out, setting, shot, temp, toggle, ui, wait } from './ui.mjs';
import copy from '../../apps/desktop/src/update-messages.json' with { type: 'json' };
import hints from '../../apps/desktop/src/i18n/recovery.json' with { type: 'json' };

process.umask(0o077);
const dir = join(temp, 'intel-private');
const profile = join(homedir(), 'Library/Application Support/OpenDesign Next Test/unified-v1');
const file = join(out, 'result.json');
const marker = 'IntelDraft' + randomBytes(5).toString('hex');
const now = () => new Date().toISOString();
const keys = ['recipient', 'zip', 'verify999', 'install', 'firstOpen', 'setting', 'login', 'create',
  'localDraft', 'empty', 'expired', 'paused', 'valid', 'firstDownload', 'restartWithText', 'textRetained',
  'clearText', 'download', 'restart', 'oldExited', 'reopened', 'replacement', 'verify1000', 'settingRetained',
  'localDraftRetained', 'recovery999'];
const init = process.argv[2] === 'prepare';
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const result = init ? {
  commit: process.argv[4], run: process.argv[5], started: now(), status: 'fail',
  checks: Object.fromEntries(keys.map(key => [key, { status: 'not-tested', time: now(), screenshots: [],
    evidence: key === 'login' ? 'Guest only' : 'Not reached or not applicable' }])),
} : read(file);
if (init) mkdirSync(out);
function save() { writeFileSync(file, JSON.stringify(result, null, 2)); }
function record(key, status, evidence, ...screenshots) {
  result.checks[key] = { status, time: now(), evidence, screenshots };
  save();
}
let failed = false;
function capture(name) {
  try { return [shot(name)]; }
  catch { console.error('No app window available for failure capture'); return []; }
}
async function step(key, work) {
  const started = Date.now();
  console.log('BEGIN', key);
  record(key, 'fail', 'Started but did not complete');
  try {
    const [evidence, ...screenshots] = await work();
    record(key, 'pass', evidence, ...screenshots);
  } catch (error) {
    const reason = ['UI deadline exceeded', 'ZIP digest mismatch', 'Feed changed during check', 'Polling deadline exceeded',
      'Missing verified digest', 'Launch failed', 'osascript timeout', 'osascript failed', 'xattr failed',
      'Gatekeeper rejected OpenDesign', 'AppTranslocation detected', 'Unexpected installed bundle or executable path']
      .find(message => [error.message, error.stderr?.toString().trim()].includes(message)) ?? 'Required check failed';
    const firstFailure = !failed;
    failed = true;
    record(key, 'fail', reason);
    console.error('Failed check', key, reason);
    if (firstFailure && ['install', 'firstOpen'].includes(key)) await diagnose();
    else if (firstFailure && oldPid) record(key, 'fail', reason, ...capture(key + '-failure'));
    throw error;
  } finally {
    const ms = Date.now() - started;
    result.checks[key].ms = ms;
    save();
    console.log('END', key, result.checks[key].status, ms, 'ms');
  }
}
const cmd = (tool, ...args) => command(tool, args, 90000);
function version(path = app) {
  const pkg = read(join(path, 'Contents/Resources/app/package.json'));
  assert.equal(pkg.name, 'opendesign-next-test');
  return pkg.version;
}
function verify(path, want) {
  const team = '236R69AWW2';
  const id = 'io.open-design.desktop.next.test';
  cmd('codesign', '--verify', '--deep', '--strict', '-R',
    '=anchor apple generic and identifier "' + id + '" and certificate leaf[subject.OU] = "' + team + '"', path);
  cmd('xcrun', 'stapler', 'validate', path);
  const assessment = cmd('/bin/sh', '-c', 'exec /usr/sbin/spctl --assess --type execute -vv "$1" 2>&1', 'assess', path);
  assert.match(assessment, /^source=Notarized Developer ID$/m);
  assert.match(assessment, /^origin=Developer ID Application: .+ \(236R69AWW2\)$/m);
  assert.equal(cmd('lipo', '-archs', join(path, 'Contents/MacOS/OpenDesign')), 'x86_64');
  assert.equal(version(path), want);
  return [{ codesign: 'deep strict', team, id, stapler: 'validated', spctl: 'Notarized Developer ID', arch: 'x86_64', version: want }];
}
function draft(mode) {
  cmd(process.execPath, 'scripts/intel/draft.mjs', app, join(dir, 'isolated-store'), mode, marker);
  return ['Exact local shellStore draft ' + mode + ' and readback in isolated storage, independent of Create'];
}
let oldPid;
let initial;
function unchanged() {
  assert.equal(ui('pid'), oldPid);
  assert.equal(statSync(app).ino, initial);
  assert.equal(version(), before);
}
const folders = () => readdirSync('/Applications').filter(name => name.startsWith('.od-rollback-'));
const stages = () => readdirSync(profile).filter(name => name.startsWith('od-update-'));
const value = text => wait(() => { ui('value', text); return true; }, 10);
async function start() {
  const info = await launch();
  oldPid = info.pid;
  unchanged();
  return [{ version: before, ...info }, shot('guest'), await about(before, 'about999')];
}
let hasText = false;
async function setup() {
  await step('firstOpen', start);
  await step('setting', async () => {
    await toggle();
    assert.equal(read(join(profile, 'desktop-options.json')).data.automaticUpdates, false);
    return [setting + ' changed from on to off', shot('setting')];
  });
  await step('localDraft', () => draft('save'));
  ui('escape');
  await sleep(900);
  try { await wait(() => { ui('value', ''); return true; }, 20); }
  catch (error) {
    if (!(error instanceof UiTimeout)) throw error;
    const screenshot = shot('no-create');
    for (const key of ['create', 'firstDownload', 'restartWithText', 'textRetained', 'clearText']) {
      record(key, 'not-tested', 'No accessible empty Create field in the signed-out home window after 20s', screenshot);
    }
    return;
  }
  await step('create', async () => {
    ui('input', marker);
    await value(marker);
    hasText = true;
    return ['Typed unique marker and compared complete selected text', shot('typed')];
  });
}
const messages = { empty: copy.other.en, expired: hints.updateDate[1], paused: 'No updates available.' };
async function negative(state) {
  return step(state, async () => {
    let notice;
    const feed = await phase(state, async current => {
      if (state === 'empty') await setup();
      unchanged();
      assert.deepEqual(stages(), []);
      assert.deepEqual(folders(), []);
      let staged = false;
      const watchers = [[profile, 'od-update-'], ['/Applications', '.od-rollback-']].map(([path, prefix]) =>
        watch(path, (_, name) => { if (!name || name.startsWith(prefix)) staged = true; }));
      try {
        check();
        await has(messages[state], 35);
        notice = shot(state);
        ui('button', 'OK');
        await sleep(2500);
        assert.equal(staged, false);
        assert.deepEqual(stages(), []);
        assert.deepEqual(folders(), []);
        unchanged();
        if (state === 'paused') assert.equal(read(join(profile, 'opendesign-next-test-test-update.json')).data.sequence, current.sequence);
      } finally { for (const watcher of watchers) watcher.close(); }
    });
    return [{ feed, message: messages[state], version: before, pid: oldPid, inode: initial,
      staging: 'No download or rollback directory events or residual directories' }, notice];
  });
}
async function download(key, feed) {
  await step(key, async () => {
    unchanged();
    assert.deepEqual(folders(), []);
    check();
    await has('Restart to install ' + after + '?', 660);
    const checkpoint = read(join(profile, 'opendesign-next-test-test-update.json')).data;
    assert.equal(checkpoint.sequence, feed.sequence);
    assert.equal(checkpoint.channel, 'test');
    const paths = folders();
    assert.equal(paths.length, 1);
    const candidate = join('/Applications', paths[0], 'OpenDesign.app');
    assert.equal(version(candidate), after);
    return [{ feed, prepared: after, inode: statSync(candidate).ino }, shot(key)];
  });
}
async function upgrade(feed) {
  if (hasText) {
    await download('firstDownload', feed);
    await step('restartWithText', async () => {
      ui('button', 'Restart and update');
      await has(copy.paused.en, 45);
      const screenshot = shot('veto');
      ui('button', 'OK');
      await wait(() => !folders().length);
      unchanged();
      return [{ message: copy.paused.en, pid: oldPid, version: before }, screenshot];
    });
    await step('textRetained', async () => {
      await value(marker);
      return ['Exact original unsent marker after veto', shot('retained')];
    });
    await step('clearText', async () => {
      ui('clear', marker);
      await value('');
      return ['Selected and deleted through the UI, verified empty', shot('cleared')];
    });
  }
  await download('download', feed);
  await step('restart', () => {
    ui('button', 'Restart and update');
    return ['Pressed once with clean editor', 'download.png'];
  });
  await step('oldExited', async () => {
    await wait(() => {
      try { process.kill(Number(oldPid), 0); return false; }
      catch (error) { if (error.code !== 'ESRCH') throw error; return true; }
    }, 120);
    return [{ exitedPid: oldPid }];
  });
  await step('reopened', async () => {
    const pid = await wait(() => ui('pid'), 90);
    assert.notEqual(pid, oldPid);
    assert.equal(statSync(app).ino, result.checks.download.evidence.inode);
    assert.notEqual(statSync(app).ino, initial);
    assert.equal(version(), after);
    await sleep(3000);
    return [{ pid, version: after, inode: statSync(app).ino }, await about(after, 'about1000')];
  });
  await step('replacement', () => {
    const saved = read(join(profile, 'update-recovery.json')).data;
    assert.match(saved.folder, /^\.od-rollback-[a-zA-Z0-9]{6}$/);
    const backup = join('/Applications', saved.folder, 'OpenDesign.app');
    assert.equal(saved.previous, before);
    assert.equal(saved.next, after);
    assert.equal(saved.previousInode, String(initial));
    assert.equal(saved.nextInode, String(statSync(app).ino));
    assert.equal(statSync(backup).ino, initial);
    assert.equal(version(backup), before);
    return [{ rollbackVersion: before, rollbackInode: initial, installedInode: statSync(app).ino }];
  });
  await step('verify1000', () => verify(app, after));
  await step('settingRetained', () => {
    assert.equal(ui('setting', 'OpenDesign', setting), 'off');
    assert.equal(read(join(profile, 'desktop-options.json')).data.automaticUpdates, false);
    return [setting + ' remains off in menu and storage', shot('restored')];
  });
  await step('localDraftRetained', () => draft('read'));
}
async function run() {
  if (init) {
    await step('recipient', () => {
      expected();
      assert.equal(cmd('uname', '-m'), 'x86_64');
      assert.ok(!existsSync(app) && !existsSync(profile));
      prepare(dir);
      return ['Fresh RSA-3072 receiver, digest configured'];
    });
    return;
  }
  let zip;
  await step('zip', async () => {
    const hash = expected();
    zip = await receive(dir, hash);
    return [{ sha256: hash }];
  });
  const unpacked = join(dir, 'unpacked/OpenDesign.app');
  await step('verify999', () => {
    cmd('ditto', '-x', '-k', zip, join(dir, 'unpacked'));
    return verify(unpacked, before);
  });
  await step('install', async () => {
    quarantine(unpacked);
    const installation = await install(unpacked);
    initial = statSync(app).ino;
    return [{ ...installation, inode: initial, ...verify(app, before)[0] }];
  });
  for (const state of ['empty', 'expired', 'paused']) await negative(state);
  await step('valid', async () => [await phase('valid', upgrade)]);
  result.status = 'pass';
  result.finished = now();
  save();
}
try { await run(); }
catch {
  process.exitCode = 1;
  if (oldPid && result.checks.firstOpen.status === 'pass') {
    await step('recovery999', async () => {
      assert.equal(version(), before);
      let running;
      try { running = ui('pid'); } catch (error) { if (error.status !== 2) throw error; }
      const pid = running || (await launch(20)).pid;
      return [{ version: before, pid, observation: running ? 'Still open, no forced restart' : 'Opened once after failure' }, shot('recovery')];
    }).catch(() => console.error('Could not confirm recovery'));
  }
} finally {
  console.log('BEGIN cleanup');
  if (!init && process.exitCode) stop();
  if (!init || process.exitCode) cleanup(dir);
  console.log('END cleanup');
  process.exit(process.exitCode ?? 0);
}
