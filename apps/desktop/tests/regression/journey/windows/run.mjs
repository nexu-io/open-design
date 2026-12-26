import { emitResult, verifyReceipts } from "../../ci/receipts.mjs";
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { internalName, appId } from '../../../../src/next-identity.ts';
import { clean, installed, removedHandler } from './checks.mjs';
import { editorPhase } from './host.mjs';
import { assertions } from './assertions.mjs';
import { expected } from './plan.mjs';
import { preparePublic, releaseCommit } from './releases.mjs';
import { smoke } from './smoke.mjs';

const setup = 'OpenDesign-Setup.exe';
const uninstall = 'Uninstall ' + internalName + '.exe';
const receipt = 'next-beta-files.json';

const { values: options } = parseArgs({ options: {
  out: { type: 'string' }, commit: { type: 'string' }, shard: { type: 'string', default: '1/1' },
  wakeOnly: { type: 'boolean' }, tempOnly: { type: 'boolean' }, exe: { type: 'string' }, releases: { type: 'boolean' }, electron: { type: 'string' }, fixture: { type: 'boolean' }, mutations: { type: 'boolean' }, smoke: { type: 'boolean' },
} });
const { commit, shard } = options;
assert.match(commit, /^[0-9a-f]{40}$/);
assert.match(shard, /^[1-9]\d*\/[1-9]\d*$/);
const [index, count] = shard.split('/').map(Number);
assert(index <= count);
const out = resolve(options.out);
mkdirSync(out, { recursive: true });
const results = join(out, 'results.jsonl');
writeFileSync(results, '', { flag: 'wx' });
// All transitions share one Windows profile. Never split them between hosts.
if (index !== 1) process.exit(0);
if (options.tempOnly) assert(!options.releases && !options.exe && !options.fixture && !options.smoke);
const wakeId = process.env.OD_WAKE_ID;
if (options.wakeOnly) {
  assert(hostedWindows() && options.fixture && !options.releases && !options.exe && !options.tempOnly && !process.env.OD_PACKAGE_PATH);
  assert.match(wakeId, /^[0-9a-f-]{36}$/);
}
const plan = options.wakeOnly ? Array.from({ length: 5 }, (_, i) => ({
  id: 'windows.running-upgrade.' + (i + 1), flow: 'update', suite: 'journey', platform: 'win32-x64',
  axes: { scenario: 'running-upgrade', entry: 'link' },
})) : expected(options).filter(row => !options.tempOnly ||
  ['windows.install-cjk', 'windows.final-remove', 'windows.cjk-temp'].includes(row.id));
writeFileSync(join(out, 'expected.json'), JSON.stringify(plan, null, 2));
const hosted = hostedWindows();
function hostedWindows() { return process.platform === 'win32' && process.arch === 'x64' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'; }
const stage = resolve('out/rehearsal/installer');
const source = resolve(options.exe ?? process.env.OD_WINDOWS_EXE ?? join(stage, setup));
const scratch = hosted ? mkdtempSync(join(process.env.RUNNER_TEMP, '安装 包 ')) : '';
const root = join(process.env.LOCALAPPDATA ?? '', 'Programs', internalName);
const installer = join(scratch, setup);
const remove = join(scratch, 'remove.exe');
const env = { ...process.env, OD_NAME: internalName, OD_ID: appId, OD_REMOVE: remove, OD_RULE: 'od-' + randomUUID() };
const ps = (action, timeout = 60000) => {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', join(import.meta.dirname, 'observe.ps1'), action],
    { env, timeout, encoding: 'utf8' });
  if (r.error || r.signal || r.status !== 0) throw Error(action + ' ' + (r.error?.code ?? r.status) + ' ' +
    (r.stderr?.match(/observe\.ps1:\d+|FullyQualifiedErrorId\s*:\s*[\w.]+/g) ?? []).join(' '));
  return r.stdout.trim();
};
const state = () => JSON.parse(ps('state'));
const run = (file, args, expected = 0) => {
  const r = spawnSync(file, args, { timeout: 180000, windowsVerbatimArguments: true, stdio: 'ignore' });
  if (r.error || r.signal || r.status !== expected) throw Error('NSIS exit ' + (r.error?.code ?? r.status) + ', expected ' + expected);
};
let available = hosted && existsSync(source);
let isolated = false;
env.OD_SOURCE = source;
if (options.releases) {
  assert.equal(commit, releaseCommit);
  assert(!options.electron && !options.fixture && !options.exe && !options.smoke && !options.mutations);
  available = hosted;
}
const signature = !options.releases && available ? ps('signature') : undefined;
let signed = signature === 'Valid';
assert(!(options.fixture || options.electron) || (!signed && !options.exe && !process.env.OD_WINDOWS_EXE));
let baseline;
let guest;
function checkProfile() {
  const dir = join(process.env.APPDATA, internalName, 'unified-v1');
  const { data } = JSON.parse(readFileSync(join(dir, 'studio-profiles.json')));
  assert.match(data.guest, /^[a-f0-9-]{36}$/, 'invalid guest profile');
  assert(data.active === null && data.owner === null, 'unexpected account');
  assert(existsSync(join(dir, 'profile', 'Partitions', 'studio-v2-guest-' + data.guest)), 'missing partition');
  guest ??= data.guest;
  assert(data.guest === guest, 'guest profile changed');
}
function record(data) {
  const definition = plan.find(item => item.id === data.id);
  assert(definition && definition.flow === data.flow, 'Unplanned case or flow mismatch');
  const row = { v: 1, commit, attempt: 1, ...definition, ...data };
  for (const item of row.steps) {
    if (item.status !== 'pass') continue;
    item.assertion = assertions[item.name];
    assert(item.assertion, 'Missing step assertion: ' + item.name);
  }
  emitResult(results, row);
  console.log(row.id, row.status, row.ms, row.reason ?? '');
  if (row.status === 'fail' || row.status === 'not-run') process.exitCode = 1;
}
function step(name, flow, action, evidence = signed ? 'signed' : 'packaged', enabled = available) {
  const start = Date.now();
  let status = 'pass', reason, shot = null;
  env.OD_CASE = name;
  if (typeof action === 'string') { status = 'blocked'; reason = action; }
  else if (!enabled) {
    status = 'not-run';
    reason = !hosted ? 'Requires GitHub-hosted Windows x64' : !options.releases && !existsSync(source) ? 'Installer missing' : 'Prerequisite failed';
  } else {
    try { action(); }
    catch (error) {
      status = 'fail';
      reason = error.code === 'ERR_ASSERTION' ? 'Unexpected state: ' + error.message.split('\n')[0].slice(0, 70) : error.message;
      if (error.code && error.code !== 'ERR_ASSERTION') reason = error.code;
    }
    try {
      env.OD_SHOT = join(out, name + '.png');
      const snapshot = state();
      writeFileSync(join(out, name + '.json'), JSON.stringify(snapshot));
      ps('capture');
      if (existsSync(env.OD_SHOT)) shot = name + '.png';
    } catch (error) {
      reason = [reason, 'Evidence unavailable', error.code ?? error.message].filter(Boolean).join(' ');
      status = 'fail';
    }
  }
  const row = { id: 'windows.' + name, flow, status, evidence, ms: Date.now() - start,
    steps: [{ name, status, shot }], reason };
  record(row);
  return status === 'pass';
}
const manual = (name, flow, instructions) => step(name, flow, 'Local Studio origin unavailable. ' + instructions, 'simulated');
function verify() {
  installed(state(), signed);
  const files = JSON.parse(readFileSync(join(root, receipt)));
  const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');
  const actual = {};
  for (const entry of readdirSync(root, {recursive: true, withFileTypes: true})) {
    assert(!entry.isSymbolicLink(), 'unexpected link');
    if (entry.isDirectory()) continue;
    const file = join(entry.parentPath, entry.name);
    const key = relative(root, file).split(sep).join('/');
    if (key !== receipt) actual[key] = digest(file);
  }
  assert.deepEqual(actual, files, 'payload hashes');
  if (baseline) assert.deepEqual(files, baseline, 'original payload');
  baseline = files;
}
function launch(action) {
  assert.equal(state().running, false, 'unexpected process');
  ps(action);
  ps('ready');
  checkProfile();
}
function quit() {
  ps('quit');
  assert.equal(state().running, false, 'still running');
}
function uninstallApp() {
  copyFileSync(join(root, uninstall), remove);
  run(remove, ['/S', '_?=' + root]);
}
try {
  if (options.wakeOnly) {
    assert.equal(signature, 'NotSigned');
    clean(state());
    ps('isolate');
    isolated = true;
    fixtureCases();
    verifyReceipts(out, readFileSync(results, 'utf8').trim().split('\n').map(line => JSON.parse(line)));
  } else if (options.releases) publicJourney();
  else internalJourney();
} finally {
  if (isolated && !state().running) ps('release');
}

function publicJourney() {
  const missing = 'Public beta.2 is Mac only. No Windows executable in SHA256SUMS.';
  for (const name of ['signature', 'install', 'upgrade'])
    step('beta2-' + name, name === 'upgrade' ? 'update' : 'install', missing, 'signed');
  available = step('beta3-signature', 'install', () => {
    preparePublic(scratch, installer);
    env.OD_SOURCE = installer;
    ps('publisher');
    signed = true;
  }, 'signed');
  const check = (name, flow, action, enabled = available) => step('beta3-' + name, flow, action, 'signed', enabled);
  const install = () => {
    run(installer, ['/S']);
    env.OD_SOURCE = join(root, internalName + '.exe');
    ps('publisher');
    assert.equal(JSON.parse(readFileSync(join(root, 'resources/app/package.json'))).version, '1.0.0-beta.3', 'version');
    verify();
  };
  available = check('install', 'install', () => {
    clean(state());
    assert(!existsSync(join(process.env.APPDATA, internalName)), 'existing profile');
    ps('isolate');
    isolated = true;
    install();
  });
  check('launch', 'native', () => { launch('launch'); });
  check('uninstall', 'uninstall', () => {
    if (state().window) quit();
    uninstallApp();
    assert(!state().directory && !state().registered, 'payload or uninstall entry retained');
  });
  check('cleanup', 'uninstall', () => clean(state()));
  // Keep the exact residue left by beta.3. Do not repair it before reinstall.
  available = check('reinstall', 'install', () => {
    assert(!state().directory && !state().registered, 'existing installation');
    install();
  });
  check('wake', 'native', () => launch('wake'));
  check('remove', 'uninstall', () => {
    if (state().window) quit();
    uninstallApp();
    clean(state());
  });
}
function internalJourney() {
  available = step('install-cjk', 'install', () => {
    clean(state());
    assert(!existsSync(join(process.env.APPDATA, internalName)), 'existing profile');
    if (options.electron || options.fixture) {
      assert.equal(signature, 'NotSigned', 'only the unsigned internal installer may use fixtures');
      assert.equal(JSON.parse(readFileSync(join(stage, 'identity.json'))).fixture, true, 'fixture build required');
    }
    copyFileSync(source, installer);
    ps('isolate');
    isolated = true;
    run(installer, ['/S']);
    verify();
  });
  if (options.tempOnly) {
    available = step('final-remove', 'uninstall', () => { uninstallApp(); clean(state()); });
    return tempInstall();
  }
  const opened = step('first-launch', 'native', () => launch('launch'));
  const editor = options.electron && {
    electron: options.electron, root, work: hosted ? mkdtempSync(join(process.env.RUNNER_TEMP, 'od-editor-')) : '',
    env, out, plan, record, enabled: available,
  };
  if (editor) {
    env.OD_STAGE = stage;
    try {
      if (available) ps('register-test');
      editor.enabled = editorPhase('edit', editor);
    } finally {
      if (available) ps('unregister-test');
    }
  }
  else {
    manual('browser-login', 'login', 'Use system browser with a test identity, follow opendesign-next and verify the same account.');
    manual('project', 'project', 'Open local fixture project A and check title and history.');
    manual('draft', 'project', 'Type an unsent draft and verify exact text after switching views.');
    manual('generate', 'generate', 'Submit once to the fake backend and verify exactly one request and result.');
    manual('download', 'download', 'Download the fixture and compare its bytes.');
    manual('save-as', 'download', 'Save As to a CJK name and compare bytes and original.');
    manual('second-window', 'native', 'Use File > New Window, open B, check drafts and account isolation in both.');
    manual('reconnect', 'recover', 'Disconnect local Studio, retry after reconnect, verify draft and one request.');
    manual('reauth', 'account', 'Expire the fixture session, sign back in, verify A and no account crossover.');
  }
  step('running-install', 'update', () => {
    run(installer, ['/S'], 1);
    verify();
    ps('ready');
  }, undefined, opened);
  step('quit', 'quit', quit, undefined, available && state().window);
  step('restart', 'quit', () => launch('launch'));
  if (editor) editorPhase('continue', editor);
  else manual('resume', 'project', 'Continue the previous project and verify the unsent text and result after restart.');
  step('close', 'quit', quit, undefined, available && state().window);
  step('file-lock', 'uninstall', () => {
    copyFileSync(join(root, uninstall), remove);
    ps('lock', 180000);
    verify();
  });
  step('uninstall', 'uninstall', uninstallApp);
  available = step('cleanup', 'uninstall', () => { clean(state()); if (guest) checkProfile(); });
  available = step('reinstall', 'install', () => { run(installer, ['/S']); verify(); });
  step('wake', 'native', signed ? () => launch('wake') : 'Unsigned NSIS omits activation. Reinstall signed beta and open opendesign-next://open.');
  step('final-remove', 'uninstall', () => {
    if (state().window) quit();
    uninstallApp();
    clean(state());
  });
  if (options.fixture) fixtureCases();
  // The NSIS ownership test intentionally leaves an empty foreign registry key.
  // Verify the real CJK temp install on the clean host before that test.
  tempInstall();
  if (options.smoke) step('nsis-retry', 'install', () => smoke(out), 'simulated', hosted);
}
function tempInstall() {
  step('cjk-temp', 'install', () => {
    clean(state());
    const result = spawnSync(installer, ['/S'], { timeout: 180000, stdio: 'ignore',
      env: { ...env, TEMP: scratch, TMP: scratch } });
    if (result.error || result.signal || result.status !== 0) {
      const log = join(scratch, 'od-nsis-fixture.log');
      const event = existsSync(log) && readFileSync(log, 'utf16le').match(/Setup stage [a-z-]+ failed at line [0-9]+/);
      throw Error('CJK TEMP install exit ' + (result.error?.code ?? result.status) + ' ' + (event?.[0] ?? ''));
    }
    verify();
    uninstallApp();
    clean(state());
  });
}

// Independent of the real installer journey. The unsigned NSIS stub forbids
// upgrades and activation, so exercise the original scripts in a child process.
function fixtureCases() {
  const previous = resolve('out/rehearsal/previous');
  function copyFixture(folder, label) {
    // Match the NSIS plugin staging path. The real installer is still run from a CJK path.
    const target = mkdtempSync(join(process.env.RUNNER_TEMP, 'od-stage-' + label + '-'));
    const metadata = JSON.parse(readFileSync(join(folder, 'identity.json')));
    assert.equal(metadata.fixture, true, 'expected a compiler fixture');
    for (const file of [setup, uninstall, 'registration.ps1', 'transaction.ps1', 'setup-files.ps1', 'link.cs', 'link.dll']) {
      copyFileSync(join(folder, file), join(target, file));
    }
    writeFileSync(join(target, 'identity.json'), JSON.stringify({
      ...metadata, fixture: false, publisher: 'Unsigned CI fixture',
    }));
    return target;
  }
  function transaction(folder, action, expected = 0, extra = {}) {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
      join(import.meta.dirname, 'transaction.ps1'), action], {
      env: { ...env, OD_FIXTURE_DIR: folder, ...extra }, encoding: 'utf8', timeout: 180000,
    });
    if (r.error || r.signal || r.status !== expected) throw Error('Fixture exit ' + (r.error?.code ?? r.status) + ' ' +
      (r.stderr?.match(/Setup stage [a-z-]+ failed at line \d+|transaction\.ps1:\d+/g) ?? []).join(' '));
  }
  const simulated = (name, flow, action) => step(name, flow, action, 'simulated');
  let older, newer;
  if (options.wakeOnly) {
    older = copyFixture(previous, 'older');
    newer = copyFixture(stage, 'newer');
    transaction(older, 'install');
    installed(state(), true);
    const base = join(process.env.LOCALAPPDATA, 'od-wake-' + wakeId);
    for (const { id } of plan) {
      const start = Date.now();
      const errors = [];
      const shot = id + '.png';
      env.OD_CASE = id;
      env.OD_SHOT = join(out, shot);
      env.OD_UIA = join(out, id + '.uia.json');
      assert.equal(state().running, false, 'previous launch still active');
      writeFileSync(base + '.jsonl', '');
      writeFileSync(base + '.png', '');
      let phase = 'wake';
      try {
        launch('wake');
        phase = 'upgrade';
        transaction(newer, 'install', 13);
        installed(state(), true);
        phase = 'after-upgrade';
        ps('ready');
        checkProfile();
      } catch (e) { errors.push(phase + ' ' + (e.code ?? e.message)); }
      try { ps('capture'); } catch { errors.push('capture failed'); }
      try { quit(); } catch { errors.push('quit failed'); }
      const trace = readFileSync(base + '.jsonl', 'utf8');
      writeFileSync(join(out, id + '.jsonl'), trace);
      if (readFileSync(base + '.png').length) copyFileSync(base + '.png', join(out, id + '.page.png'));
      const events = trace.split('\n').filter(Boolean).map(line => JSON.parse(line));
      if (!events.some(e => e.received)) errors.push('no protocol activation');
      if (!events.some(e => e.registered)) errors.push('no registered recovery observed');
      const status = errors.length ? 'fail' : 'pass';
      record({ id, flow: 'update', status, evidence: 'simulated', ms: Date.now() - start,
        reason: errors.join(', ') || undefined, steps: [{ name: 'running-upgrade', status, shot: existsSync(env.OD_SHOT) ? shot : null }] });
    }
    transaction(older, 'uninstall');
    clean(state());
    return;
  }
  available = simulated('previous', 'install', () => {
    clean(state());
    older = copyFixture(previous, 'older');
    newer = copyFixture(stage, 'newer');
    transaction(older, 'install');
    installed(state(), true);
  });
  simulated('running-upgrade', 'update', () => {
    launch('wake');
    try {
      transaction(newer, 'install', 13);
      installed(state(), true);
      ps('ready');
      checkProfile();
    } finally { quit(); }
  });
  simulated('rollback', 'update', () => {
    const rejected = join(scratch, 'promoted');
    const old = readFileSync(join(root, receipt));
    transaction(newer, 'install', 17, { OD_REJECT_PROMOTION: '1', OD_REJECTED: rejected });
    assert(existsSync(rejected), 'promotion was not reached');
    assert(old.equals(readFileSync(join(root, receipt))), 'previous receipt lost');
    const original = baseline;
    baseline = undefined;
    try { verify(); } finally { baseline = original; }
    installed(state(), true);
    launch('wake');
    quit();
  });
  simulated('upgrade', 'update', () => {
    transaction(newer, 'install');
    verify();
    installed(state(), true);
  });
  simulated('remove-handler', 'uninstall', () => {
    installed(state(), true);
    transaction(newer, 'uninstall');
    clean(state());
  });
  available = simulated('register-again', 'install', () => {
    clean(state());
    transaction(newer, 'install');
    installed(state(), true);
    verify();
  });
  simulated('shell-wake', 'native', () => launch('wake'));
  simulated('shell-quit', 'quit', quit);
  if (options.mutations) simulated('mutations', 'native', () => {
    const file = join(newer, 'registration.ps1');
    const original = readFileSync(file, 'utf8');
    const toggle = remove => transaction(newer, 'activation', 0, { OD_REMOVE_HANDLER: remove ? '1' : '0' });
    function broken(remove) {
      const code = original.replace('function Set-BetaActivation([bool]$remove) {',
        'function Set-BetaActivation([bool]$remove) {\n    if (' + (remove ? '$remove' : '!$remove') + ') { return }');
      assert.notEqual(code, original);
      try { writeFileSync(file, code); toggle(remove); }
      finally { writeFileSync(file, original); }
    }
    broken(true);
    assert.throws(() => removedHandler(state()), /scheme/);
    toggle(true);
    removedHandler(state());
    broken(false);
    assert.throws(() => installed(state(), true), /handler/);
    toggle(false);
    installed(state(), true);
  });
  simulated('fixture-cleanup', 'uninstall', () => {
    transaction(newer, 'uninstall');
    clean(state());
  });
}
