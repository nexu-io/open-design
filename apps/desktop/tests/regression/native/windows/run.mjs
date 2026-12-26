import { emitResult } from "../../ci/receipts.mjs";
import { protocolFixture } from './protocol.mjs';
import { assign } from './groups.mjs';
import { assertions } from './checks.mjs';
import { manual } from './manual.mjs';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rmSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { appId, internalName } from '../../../../src/next-identity.ts';

const { values: { out, shard, commit } } = parseArgs({ options: {
  out: { type: 'string' }, shard: { type: 'string', default: '1/1' }, commit: { type: 'string' },
} });
const [index, total] = shard.split('/').map(Number);
if (!/^[a-f0-9]{40}$/.test(commit) || !/^[1-9]\d*\/[1-9]\d*$/.test(shard) || index > total) throw Error('Invalid revision or shard');
const cases = {
  start: 'install', desktop: 'install', accessibility: 'accessibility', language: 'language',
  menu: 'menu', minimize: 'chrome', maximize: 'chrome', fullscreen: 'menu', single: 'links',
  text: 'clipboard', contextText: 'context', contextLink: 'context', close: 'close', quit: 'quit',
  bounds: 'bounds', crash: 'health', about: 'help', startup: 'startup', folder: 'folder',
  reserved: 'save', diagnostics: 'diagnostics', scale125: 'accessibility', scale150: 'accessibility', scale200: 'accessibility',
  activationFixture: 'protocol', jobProbe: 'dock-taskbar', downloadProbe: 'dock-taskbar', toastProbe: 'notification-center', gpuOption: 'acceleration',
  ...Object.fromEntries(Object.entries(manual).map(([k, [feature]]) => [k, feature])),
};
for (const key of Object.keys(cases)) {
  if (!manual[key] && !assertions[key]) throw Error('Missing assertion description for ' + key);
}
const tasks = assign(cases, manual, index, total);
const plan = tasks.map(({ name: scenario }) => ({
  id: 'native.' + scenario + '.win32-x64', suite: 'journey', flow: 'native', platform: 'win32-x64',
  axes: { scenario, os: 'windows-2025', package: 'unsigned-internal' }, features: [cases[scenario]],
}));
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'expected.json'), JSON.stringify(plan, null, 2), { flag: 'wx' });
writeFileSync(join(out, 'manual.md'), [
  '# Windows 10/11 人工验收',
  '只用隔离测试账号和本地服务。每项保存脱敏截图，记录系统版本、缩放和结果，测试后恢复原设置。',
  'Server 2025 的通知策略、任务栏、显示器、虚拟 GPU、锁屏和睡眠不能代表用户电脑。',
  ...Object.entries(manual).map(([name, [,why,check]]) => '- ' + name + (why ? '　' : '（不适用）') + check),
].join('\n'));
const results = join(out, 'results.jsonl');
writeFileSync(results, '', { flag: 'wx' });
const hosted = process.platform === 'win32' && process.arch === 'x64' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  /^win25/.test(process.env.ImageOS ?? '');
const installer = resolve('out/rehearsal/installer/OpenDesign-Setup.exe');
const observer = resolve(process.env.OD_JOURNEY ?? join(import.meta.dirname, '../../journey/windows'), 'observe.ps1');
const env = { ...process.env, OD_NAME: internalName, OD_ID: appId, OD_OBSERVER: observer, OD_RULE: 'native-' + randomUUID() };
function execute(file, args, timeout) {
  const r = spawnSync(file, args, { env, timeout, encoding: 'utf8', windowsVerbatimArguments: file.endsWith('Setup.exe') || file.endsWith(env.OD_RULE + '.exe') });
  if (r.error || r.signal || r.status !== 0) throw Error([r.error?.code ?? r.status,
    ...new Set(r.stderr?.match(/check-[a-zA-Z-]+|(?:probe|observe|interactions)\.ps1:\d+|FullyQualifiedErrorId\s*:\s*[\w.]+/g))].join(' '));
  return r.stdout.trim();
}
const ps = (action, script = observer) => execute('powershell.exe', ['-STA','-NoProfile','-NonInteractive','-File',script,action], 50000);
const state = () => JSON.parse(ps('state'));
let isolated = false, installed = false, problem;
try {
  if (hosted && plan.some(item => !manual[item.axes.scenario])) {
    const initial = state();
    if (initial.directory || initial.registered || initial.shortcuts || initial.running || initial.scheme ||
        existsSync(join(env.APPDATA, internalName))) throw Error('Requires clean runner');
    if (!JSON.parse(readFileSync(join(installer, '../identity.json'))).fixture) throw Error('Unsigned fixture required');
    ps('isolate');
    isolated = true;
    execute(installer, ['/S'], 180000);
    installed = true;
    env.OD_SCRATCH = join(env.RUNNER_TEMP, env.OD_RULE);
    mkdirSync(env.OD_SCRATCH);
    if (index === 1) writeFileSync(join(out,'mutations.txt'), ps(join(import.meta.dirname,'probe.ps1'),join(import.meta.dirname,'mutations.ps1')));
  }
} catch (e) { problem = e.code ?? e.message; process.exitCode = 1; }
try {
  let activeGroup;
  for (const [position, item] of plan.entries()) {
    const { group } = tasks[position];
    const name = item.axes.scenario;
    const start = Date.now();
    let status = 'pass', reason;
    env.OD_CASE = name;
    env.OD_SHOT = resolve(out, name + '.png');
    const scale = name.startsWith('scale');
    const feedback = name.endsWith('Probe');
    const simulated = scale || feedback || name === 'activationFixture';
    const label = simulated ? 'simulated input ' : 'native ';
    if (manual[name]) {
      const [, why, check] = manual[name];
      status = why ? 'blocked' : 'invalid';
      reason = why ?? check;
    } else if (!installed || problem) { status = 'not-run'; reason = problem ?? 'Requires GitHub-hosted windows-2025 x64'; }
    else try {
      if (group !== activeGroup) {
        if (activeGroup && state().running) ps('quit');
        activeGroup = group;
      }
      if (feedback) {
        if (state().running) ps('quit');
        const runtime = join(env.OD_SCRATCH, 'runtime');
        const electron = join(runtime, 'electron.exe');
        if (!existsSync(electron)) {
          mkdirSync(runtime);
          execute('7z.exe', ['x', resolve('out/rehearsal/runtime/electron.zip'), '-o' + runtime], 30000);
        }
        execute(electron, [join(import.meta.dirname, 'feedback.mjs')], 55000);
      } else if (name === 'activationFixture') {
        protocolFixture(env, installer, observer, ps, state);
      } else {
        if (scale) {
          if (state().running) ps('quit');
          ps(name, join(import.meta.dirname, 'scale.ps1'));
          ps('ready');
        } else if (!['start','desktop'].includes(name) && !state().running) { ps('launch'); ps('ready'); }
        ps(name, join(import.meta.dirname, 'probe.ps1'));
      }
      if (!existsSync(env.OD_SHOT)) throw Error('Missing capture');
    } catch (e) {
      if (!simulated) {
        try { ps('reset', join(import.meta.dirname, 'recover.ps1')); } catch { /* Keep the original failure. */ }
      }
      try {
        if (state().running) ps('quit');
      } catch {
        try { ps('reset', join(import.meta.dirname, 'reset.ps1')); }
        catch { problem = 'Failed to close the isolated test client'; process.exitCode = 1; }
      }
      if (feedback && e.message === '7' && !existsSync(env.OD_SHOT)) {
        status = 'blocked';
        reason = 'UI Automation returned no Explorer button or test banner (shell.ps1 exit 7). Follow manual acceptance steps.';
      } else {
        status = 'fail';
        reason = e.code ?? e.message;
        process.exitCode = 1;
      }
    }
    const shot = existsSync(env.OD_SHOT) ? name + '.png' : null;
    const row = { ...item, v: 1, status, reason, evidence: !manual[name] && installed && !simulated ? 'packaged' : 'simulated',
      commit, ms: Date.now() - start, attempt: 1, steps: [{ name: label + name, status, shot,
        assertion: status === 'pass' ? assertions[name] : undefined }] };
    emitResult(results, row);
    console.log(group, name, status, row.ms, reason ?? '');
  }
} finally {
  try {
    if (installed) {
      if (state().running) ps('quit');
      const root = join(env.LOCALAPPDATA, 'Programs', internalName);
      const remove = join(env.RUNNER_TEMP, env.OD_RULE + '.exe');
      copyFileSync(join(root, 'Uninstall ' + internalName + '.exe'), remove);
      execute(remove, ['/S', '_?=' + root], 90000);
      rmSync(remove);
      if (env.OD_SCRATCH) rmSync(env.OD_SCRATCH, { recursive: true, force: true });
    }
  } finally { if (isolated && !state().running) ps('release'); }
}
