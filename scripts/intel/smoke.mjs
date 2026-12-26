import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, ui, wait, out, shot, about, toggle, check, has, temp } from './ui.mjs';
import { command, diagnose, install, launch, quarantine, stop } from './launch.mjs';

const version = '1.0.0-beta.3';
const name = 'OpenDesign-' + version + '-darwin-x64.dmg';
const base = 'https://github.com/nexu-io/open-design/releases/download/desktop-next-v' + version + '/';
const digest = '61befc2d7157ae24ec54afed01b03b5e0774612eed180f22e1ef9ca2862434c2';
const dmg = join(temp, name);
const volume = join(temp, 'intel-image');
const source = join(volume, 'OpenDesign.app');
const result = { status: 'fail', checks: {} };
mkdirSync(out);
const save = () => writeFileSync(join(out, 'result.json'), JSON.stringify(result, null, 2));
async function step(key, work) {
  const start = Date.now();
  console.log('BEGIN', key);
  const item = result.checks[key] = { status: 'fail', start: new Date().toISOString() };
  save();
  try {
    item.evidence = await work();
    item.status = 'pass';
  } finally {
    item.ms = Date.now() - start;
    console.log('END', key, item.status, item.ms, 'ms');
    save();
  }
}
function download(file) {
  command('curl', ['--proto', '=https', '--proto-redir', '=https', '-fsSL', '--max-time', '90',
    '-o', join(temp, file), base + file], 95000);
}
let mounted = false;
try {
  await step('download', () => {
    download('SHA256SUMS');
    assert.ok(readFileSync(join(temp, 'SHA256SUMS'), 'utf8').split(/\r?\n/).includes(digest + '  ' + name));
    download(name);
    assert.equal(command('shasum', ['-a', '256', dmg]).split(' ')[0], digest);
    return digest;
  });
  await step('mount', () => {
    quarantine(dmg);
    command('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', volume, dmg], 60000);
    mounted = true;
    command('codesign', ['--verify', '--deep', '--strict', '-R',
      '=anchor apple generic and identifier "io.open-design.desktop.next.test" and certificate leaf[subject.OU] = "236R69AWW2"', source], 45000);
    command('xcrun', ['stapler', 'validate', source], 45000);
    assert.equal(command('lipo', ['-archs', join(source, 'Contents/MacOS/OpenDesign')]), 'x86_64');
    return 'Quarantined DMG, signed and stapled Intel application';
  });
  await step('install', () => install(source));
  await step('detach', () => {
    command('hdiutil', ['detach', volume], 20000);
    mounted = false;
    command('spctl', ['--assess', '--type', 'execute', '-vv', app], 60000);
    return 'Accepted';
  });
  await step('firstOpen', async () => ({ ...await launch(), screenshot: shot('home') }));
  await step('about', () => about(version, 'about'));
  await step('setting', async () => {
    const label = 'Automatically check for updates at startup';
    await toggle(label);
    return { label, before: 'on', after: 'off', screenshot: shot('setting') };
  });
  await step('create', async () => {
    ui('escape');
    await sleep(1000);
    ui('input', 'IntelDraft');
    await wait(() => { ui('value', 'IntelDraft'); return true; });
    shot('create');
    ui('clear', 'IntelDraft');
    await wait(() => { ui('value', ''); return true; });
    return ['create.png', shot('cleared')];
  });
  await step('manualCheck', async () => {
    check();
    await has('No updates available.', 75);
    const notice = shot('notice');
    ui('button', 'OK');
    return notice;
  });
  result.status = 'pass';
  save();
} catch (error) {
  console.error('Smoke failure', error.code ?? error.status ?? error.name);
  if (error.stderr) console.error(String(error.stderr).slice(0, 300));
  await diagnose();
} finally {
  stop();
  if (mounted) {
    try { command('hdiutil', ['detach', volume], 10000); } catch { console.error('Detach failed'); }
  }
  process.exit(result.status === 'pass' ? 0 : 1);
}
