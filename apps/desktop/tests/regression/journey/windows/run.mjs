import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { internalName, appId } from '../../../../src/next-identity.ts';
import { inventory } from '../../../../../../packaging/internal/inventory.mjs';
import { main, setup, uninstall, receipt } from '../../../../../../packaging/rehearsal/windows.mjs';
import { clean, installed } from './checks.mjs';
import { smoke } from './smoke.mjs';

const { values: options } = parseArgs({ options: {
  out: { type: 'string' }, commit: { type: 'string' }, shard: { type: 'string', default: '1/1' },
  exe: { type: 'string' }, smoke: { type: 'boolean' },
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
const hosted = process.platform === 'win32' && process.arch === 'x64' && process.env.RUNNER_ENVIRONMENT === 'github-hosted';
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
  if (r.status !== 0) throw Error(action + ' ' + (r.error?.code ?? r.status) + ' ' +
    (r.stderr?.match(/observe\.ps1:\d+|FullyQualifiedErrorId\s*:\s*[\w.]+/g) ?? []).join(' '));
  return r.stdout.trim();
};
const state = () => JSON.parse(ps('state'));
const run = (file, args, expected = 0) => {
  const r = spawnSync(file, args, { timeout: 180000, windowsVerbatimArguments: true, stdio: 'ignore' });
  if (r.status !== expected) throw Error('NSIS exit ' + (r.error?.code ?? r.status) + ', expected ' + expected);
};
let available = hosted && existsSync(source);
let isolated = false;
let signed = false;
let baseline;
function step(name, flow, action, evidence = signed ? 'signed' : 'packaged', enabled = available) {
  const start = Date.now();
  let status = 'pass', reason, shot = null;
  env.OD_CASE = name;
  if (typeof action === 'string') { status = 'blocked'; reason = action; }
  else if (!enabled) {
    status = 'not-run';
    reason = !hosted ? 'Requires GitHub-hosted Windows x64' : !existsSync(source) ? 'Installer missing' : 'Prerequisite failed';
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
  const row = { v: 1, id: 'windows.' + name, suite: 'journey', flow, axes: { scenario: name },
    status, evidence, platform: 'win32-x64', commit, ms: Date.now() - start, attempt: 1,
    steps: [{ name, status, shot }], reason };
  appendFileSync(results, JSON.stringify(row) + '\n');
  console.log(name, status, row.ms, reason ?? '');
  if (status === 'fail' || status === 'not-run') process.exitCode = 1;
  return status === 'pass';
}
const manual = (name, flow, instructions) => step(name, flow, 'Local Studio origin unavailable. ' + instructions, 'simulated');
function verify() {
  installed(state(), signed);
  const files = inventory(root);
  delete files[receipt];
  assert.deepEqual(files, JSON.parse(readFileSync(join(root, receipt))), 'payload hashes');
  if (baseline) assert.deepEqual(files, baseline, 'original payload');
  baseline = files;
}
function launch(action) {
  assert.equal(state().running, false, 'unexpected process');
  ps(action);
  ps('ready');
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
  available = step('install-cjk', 'install', () => {
    clean(state());
    assert(!existsSync(join(process.env.APPDATA, internalName)), 'existing profile');
    copyFileSync(source, installer);
    ps('isolate');
    isolated = true;
    run(installer, ['/S']);
    verify();
  });
  const opened = step('first-launch', 'native', () => launch('launch'));
  manual('browser-login', 'login', 'Use system browser with a test identity, follow opendesign-next and verify the same account.');
  manual('project', 'project', 'Open local fixture project A and check title and history.');
  manual('draft', 'project', 'Type an unsent draft and verify exact text after switching views.');
  manual('generate', 'generate', 'Submit once to the fake backend and verify exactly one request and result.');
  manual('download', 'download', 'Download the fixture and compare its bytes.');
  manual('save-as', 'download', 'Save As to a CJK name and compare bytes and original.');
  manual('second-window', 'native', 'Use File > New Window, open B, check drafts and account isolation in both.');
  manual('reconnect', 'recover', 'Disconnect local Studio, retry after reconnect, verify draft and one request.');
  manual('reauth', 'account', 'Expire the fixture session, sign back in, verify A and no account crossover.');
  step('running-install', 'update', () => {
    run(installer, ['/S'], 1);
    verify();
    ps('ready');
  }, undefined, opened);
  step('quit', 'quit', quit, undefined, available && state().window);
  step('restart', 'quit', () => launch('launch'));
  manual('resume', 'project', 'Continue the previous project and verify the unsent text and result after restart.');
  step('close', 'quit', quit, undefined, available && state().window);
  step('file-lock', 'uninstall', () => {
    copyFileSync(join(root, uninstall), remove);
    ps('lock', 180000);
    verify();
  });
  step('uninstall', 'uninstall', uninstallApp);
  available = step('cleanup', 'uninstall', () => clean(state()));
  available = step('reinstall', 'install', () => { run(installer, ['/S']); verify(); });
  step('wake', 'native', signed ? () => launch('wake') : 'Unsigned NSIS omits activation. Reinstall signed beta and open opendesign-next://open.');
  step('final-remove', 'uninstall', () => {
    if (state().window) quit();
    uninstallApp();
    clean(state());
  });
  if (options.smoke) step('nsis-retry', 'install', () => smoke(out), 'simulated', hosted);
} finally {
  if (isolated && !state().running) ps('release');
}
