import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer, connect } from 'node:net';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, watch, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { command, desktop, diagnose, install, launch, quarantine, stop } from '../intel/launch.mjs';
import { app, temp, out, about, toggle, check, setting, ui, has, wait } from '../intel/ui.mjs';
import { arch, baseline, delivery, dir, download, init, signed, target } from './delivery.mjs';
import { reset, route } from './proxy.mjs';

process.umask(0o077);
const labels = JSON.parse(readFileSync('scripts/signed/labels.json'));
const phase = process.argv[2];
const profile = join(homedir(), 'Library/Application Support/OpenDesign Next Test/unified-v1');
const volume = join(temp, 'signed-volume');
const owned = join(temp, 'signed-owned');
const report = join(out, 'result.json');
const probe = join(temp, 'probe.json');
const marker = 'Draft' + randomBytes(4).toString('hex');
const startup = 'Automatically check for updates at startup';
const leave = 'Leaving will discard any unsent text';
const series = name => Array.from({ length: 10 }, (_, index) => name + (index + 1));
const keys = ['recipient','publicDigest','delivery','baseVerify','baseInstall','baseOpen','setting','baseQuit','draft',
  'targetVerify','targetInstall','targetOpen','settingRetained','createCancel','network','manual','targetQuit','draftRetained',
  ...['portal','auth','pac','loading','refused','refresh'].flatMap(series), 'cleanup'];
const read = path => JSON.parse(readFileSync(path));
mkdirSync(out, { recursive: true });
const result = existsSync(report) ? read(report) : {
  commit: process.argv[7], run: process.argv[8], arch, signed, target, baseline, status: 'fail',
  login: labels.login, checks: Object.fromEntries(keys.map(key => [key, { status: 'not-tested' }])),
};
const save = () => writeFileSync(report, JSON.stringify(result, null, 2));
async function step(key, work) {
  const started = Date.now();
  const item = result.checks[key] = { status: 'fail', started: new Date().toISOString() };
  console.log('BEGIN', key);
  save();
  try {
    item.evidence = await work();
    item.status = 'pass';
  } catch (error) {
    const reason = error.stderr?.toString().trim() ?? error.message;
    item.failure = /^(?:[a-zA-Z0-9 ]{1,60} (?:failed|timeout|mismatch)|UI deadline exceeded|Gatekeeper rejected OpenDesign|AppTranslocation detected|Polling deadline exceeded|Missing menu item|AXPress failed)$/.test(reason)
      ? reason : error.name === 'AssertionError' ? 'assertion' : 'check failed';
    item.line = error.stack?.match(/signed\/\w+\.mjs:\d+/)?.[0];
    console.log('FAIL', key, item.failure, item.line);
    throw error;
  } finally {
    item.ms = Date.now() - started;
    save();
    console.log('END', key, item.status, item.ms);
  }
}
const cmd = (tool, ...args) => command(tool, args, 90000);
const version = source => {
  const pkg = read(join(source, 'Contents/Resources/app/package.json'));
  assert.equal(pkg.name, 'opendesign-next-test');
  return pkg.version;
};
function verify(source, expected) {
  const team = '236R69AWW2';
  const id = 'io.open-design.desktop.next.test';
  cmd('codesign', '--verify', '--deep', '--strict', '-R',
    '=anchor apple generic and identifier "' + id + '" and certificate leaf[subject.OU] = "' + team + '"', source);
  cmd('xcrun', 'stapler', 'validate', source);
  const assessment = cmd('/bin/sh', '-c', 'exec /usr/sbin/spctl --assess --type execute -vv "$1" 2>&1', 'assess', source);
  assert.match(assessment, /^source=Notarized Developer ID$/m);
  assert.match(assessment, /^origin=Developer ID Application: .+ \(236R69AWW2\)$/m);
  assert.equal(cmd('lipo', '-archs', join(source, 'Contents/MacOS/OpenDesign')), arch === 'x64' ? 'x86_64' : 'arm64');
  assert.equal(version(source), expected);
  return { team, id, version: expected, arch, signature: 'deep strict', stapled: true, notarized: true };
}
async function setup(key, dmg, expected) {
  const source = join(volume, 'OpenDesign.app');
  await step(key + 'Verify', () => {
    quarantine(dmg);
    cmd('hdiutil', 'attach', '-readonly', '-nobrowse', '-mountpoint', volume, dmg);
    return verify(source, expected);
  });
  await step(key + 'Install', async () => {
    if (key === 'target') {
      assert.equal(version(app), baseline);
      renameSync(app, join(dir, 'previous.app'));
    }
    const info = await install(source, key + '-copy');
    cmd('hdiutil', 'detach', volume);
    const inode = statSync(app).ino;
    if (key === 'target') assert.notEqual(inode, result.checks.baseInstall.evidence.inode);
    return { ...info, inode, ...verify(app, expected) };
  });
  await step(key + 'Open', async () => {
    const info = await launch(180, key + '-gate.png');
    if (key === 'base') assert.equal(info.confirmation, 'base-gate.png');
    return { ...info, about: await about(expected, key + '-about') };
  });
}
function draft(mode) {
  assert.ok(existsSync(join(profile, 'shell-state.sqlite')));
  cmd(process.execPath, 'scripts/intel/draft.mjs', app, profile, mode, marker);
  return { mode, exact: true, store: 'shell-state.sqlite', version: version(app) };
}
const processes = () => command('ps', ['-axo', 'comm=']).split('\n').filter(line => line.trim().startsWith(app + '/'));
async function quit(allowQuestion = false) {
  const pid = ui('pid');
  ui('quit');
  let questions = 0;
  await wait(() => {
    if (!processes().length) return true;
    if (allowQuestion && !questions) {
      ui('has', leave);
      ui('button', 'Discard and leave');
      questions++;
    }
    return false;
  }, 18);
  await sleep(400);
  assert.equal(processes().length, 0);
  assert.throws(() => process.kill(Number(pid), 0), { code: 'ESRCH' });
  return { pid, quitRequests: 1, questions, remaining: 0 };
}
const value = text => wait(() => { ui('value', text); return true; }, 25);
async function type() {
  await value('');
  ui('input', marker);
  await value(marker);
}
async function snapshot(name) {
  await sleep(500);
  desktop(name + '.png');
}
async function create() {
  ui('escape');
  await sleep(800);
  await type();
  ui('quit');
  await has(leave, 12);
  await snapshot('cancel');
  ui('button', 'Cancel');
  await sleep(700);
  await value(marker);
  await snapshot('retained');
  ui('clear', marker);
  await value('');
  return { questions: 1, cancel: true, exact: true };
}
function network() {
  const electron = createRequire(join(process.cwd(), 'apps/desktop/package.json'))('electron');
  try {
    command(electron, ['scripts/signed/network.mjs', 'probe', temp, signed ? 'signed' : 'public'], 180000);
  } finally {
    reset();
    if (existsSync(join(temp, 'probe-stage'))) result.probeStage = readFileSync(join(temp, 'probe-stage'), 'utf8');
    if (existsSync(probe)) {
      for (const row of read(probe)) result.checks[row.key] = { ...row, status: row.status ?? 'fail' };
    }
  }
  assert.equal(read(probe).length, 30);
  return { reader: signed ? 'installed update-network.js' : '47ab74ef update-network.js', fixture: 'system PAC, HTTP' };
}
async function manual() {
  const pid = ui('pid');
  const inode = statSync(app).ino;
  let stage = false;
  const watches = [[profile, 'od-update-'], ['/Applications', '.od-rollback-']].map(([path, prefix]) =>
    watch(path, (_, file) => { if (!file || file.startsWith(prefix)) stage = true; }));
  try {
    check();
    await has('No updates available.', 45);
    await snapshot('no-updates');
    ui('button', 'OK');
    await sleep(750);
    assert.equal(ui('pid'), pid);
    assert.equal(statSync(app).ino, inode);
    assert.equal(version(app), target);
    assert.equal(stage, false);
    return { message: 'No updates available.', pid, version: target, staged: false };
  } finally { for (const watcher of watches) watcher.close(); }
}
async function refusedPage(port) {
  const socket = connect(port, '127.0.0.1');
  try {
    const [error] = await once(socket, 'error', { signal: AbortSignal.timeout(2500) });
    assert.equal(error.code, 'ECONNREFUSED');
  } finally { socket.destroy(); }
  await wait(() => {
    desktop('refused.png');
    try {
      command(join(temp, 'ocr'), [join(out, 'refused.png'), 'recovery'], 12000);
      return true;
    } catch { return false; }
  }, 30);
}
async function offline(kind, key) {
  const sockets = new Set();
  let seen = 0;
  const server = createServer(socket => {
    sockets.add(socket);
    socket.on('error', () => sockets.delete(socket));
    socket.on('data', data => {
      if (data.toString().startsWith('CONNECT open-design.ai:443 ')) seen++;
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  if (kind === 'refused') server.close();
  let pac;
  try {
    if (kind === 'refresh') {
      await launch(60, 'unexpected.png', 5000);
      // Opening a native menu activates the newly launched Electron app and
      // initializes accessibility before inspecting the renderer's Create field.
      await about(target, 'refresh-about');
      assert.equal(ui('setting', 'OpenDesign', signed ? setting : startup), 'off');
      ui('escape');
      await sleep(800);
      // Some fresh renderers only publish the text area after a mouse focus.
      // This click cannot substitute for exact AX/clipboard readback.
      desktop('placeholder.png');
      try {
        const point = command(join(temp, 'ocr'), [join(out, 'placeholder.png'), 'create'], 12000);
        ui('focusCreate', ...point.split(' '));
      } catch { console.log('No visible placeholder match, using AX focus'); }
      await type();
    }
    pac = await route(port, 'open-design.ai');
    if (kind === 'refresh') {
      const before = seen;
      ui('reload');
      await has(leave, 12);
      ui('button', 'Discard and leave');
      await wait(() => seen > before, 15);
    } else {
      await launch(60, 'unexpected.png', 300);
      if (kind === 'refused') await refusedPage(port);
      else await wait(() => seen > 0, 15);
    }
    assert.ok(pac.hits());
    if (key === kind + '1') await snapshot(kind);
    const exit = await quit(true);
    if (kind === 'loading') assert.equal(exit.questions, 1);
    return { ...exit, pacHits: pac.hits(), connections: seen, refusedPage: kind === 'refused',
      reloadQuestions: kind === 'refresh' ? 1 : 0 };
  } finally {
    for (const socket of sockets) socket.destroy();
    server.close();
    pac?.close();
  }
}
async function exercise() {
  let image, base;
  const fetchBase = () => step('publicDigest', () => { base = download(); return 'published and pinned SHA-256 match'; });
  if (!signed) await fetchBase();
  await step('delivery', async () => {
    const { image: received, ...hashes } = await delivery(base);
    image = join(dir, 'target.dmg');
    renameSync(received, image);
    return hashes;
  });
  if (signed) await fetchBase();
  await setup('base', base, baseline);
  const automatic = () => read(join(profile, 'desktop-options.json')).data.automaticUpdates;
  await step('setting', async () => {
    await toggle(startup);
    assert.equal(automatic(), false);
    return 'on to off';
  });
  await step('baseQuit', quit);
  await step('draft', () => draft('save'));
  await setup('target', image, target);
  await step('settingRetained', () => {
    assert.equal(ui('setting', 'OpenDesign', signed ? setting : startup), 'off');
    assert.equal(automatic(), false);
    return 'off in menu and storage';
  });
  await step('network', network).catch(() => console.error('Probe failed, continuing independent checks'));
  await step('manual', manual);
  await step('createCancel', create);
  await step('targetQuit', quit);
  await step('draftRetained', () => draft('read'));
  for (const kind of ['loading', 'refused', 'refresh']) {
    for (const key of series(kind)) {
      try { await step(key, () => offline(kind, key)); }
      catch (error) {
        if (error.status === 1 && /Gatekeeper|Translocation|bundle/.test(String(error.stderr))) throw error;
        await snapshot(key.replace(/\d+$/, '') + '-failure');
        stop();
        reset();
        await wait(() => !processes().length, 12);
        break;
      }
    }
  }
  assert.ok(keys.every(key => key === 'cleanup' || result.checks[key].status === 'pass'));
}
function cleanup() {
  const failures = [];
  function clean(work) { try { work(); } catch { failures.push(false); } }
  clean(() => rmSync(join(dir, 'receiver.key'), { force: true }));
  clean(reset);
  if (existsSync(owned)) {
    stop();
    if (existsSync(volume)) clean(() => cmd('hdiutil', 'detach', '-force', volume));
    for (const path of [dir, app, profile, join(temp, 'probe-user'), join(temp, 'base-copy'), join(temp, 'target-copy')]) {
      clean(() => rmSync(path, { force: true, recursive: true, maxRetries: 3 }));
    }
  }
  assert.ok(!failures.length && !existsSync(dir));
  return labels.clean;
}
function publish() {
  const dest = join(temp, 'signed-results');
  mkdirSync(dest, { recursive: true });
  result.screenshots = [];
  for (const file of readdirSync(out).filter(name => /^[a-z-]+\.png$/.test(name))) {
    try {
      command(join(temp, 'ocr'), [join(out, file)], 12000);
      renameSync(join(out, file), join(dest, file));
      result.screenshots.push(file);
    } catch { console.log('Withheld screenshot', file); }
  }
  result.status = keys.every(key => result.checks[key].status === 'pass') ? 'pass' : 'fail';
  writeFileSync(join(dest, 'result.json'), JSON.stringify(result, null, 2));
}
try {
  if (phase === 'prepare') await step('recipient', () => {
    assert.ok(!existsSync(app) && !existsSync(profile) && !existsSync(dir));
    writeFileSync(owned, 'fresh');
    return init();
  });
  else if (phase === 'exercise') await exercise();
  else if (phase === 'cleanup') {
    try { await step('cleanup', cleanup); } finally { publish(); }
    assert.equal(result.status, 'pass');
  } else throw Error();
  process.exit(0);
} catch {
  if (phase === 'exercise' && !existsSync(join(dir, 'receiver.key'))) await diagnose().catch(() => console.error('Capture failed'));
  process.exit(1);
}
