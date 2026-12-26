import { emitResult } from "../ci/receipts.mjs";
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import assert from 'node:assert/strict';
import { native } from './native.mjs';
import { extract } from './packages.mjs';

const { values: args } = parseArgs({
  options: Object.fromEntries(['out', 'commit', 'seed', 'cases', 'shard'].map((k) => [k, { type: 'string' }])),
});
const commit = args.commit ?? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const platform = process.platform + '-' + process.arch;
const seed = Number(args.seed ?? 20261226);
const cases = Number(args.cases ?? 16);
const [part, total] = (args.shard ?? '1/1').split('/').map(Number);
assert.match(commit, /^[a-f0-9]{40}$/);
assert(Number.isSafeInteger(seed) && Number.isSafeInteger(cases) && cases >= 0);
assert(Number.isInteger(part) && Number.isInteger(total) && part > 0 && part <= total);
const out = resolve(args.out ?? 'upgrade-results');
mkdirSync(out, { recursive: true });
const file = join(out, 'results.jsonl');
const files = [
  'data-layout',
  'studio-profiles',
  'preferences',
  'desktop-options',
  'boot-sentinel',
  'window-state',
  'shell',
  'account',
  'recent',
  'health-beta',
  'health-beta-consent',
  'update-recovery',
  'receipt',
  'cohort',
  'checkpoint',
  'agent-backups-seen',
];
const faults = ['truncate', 'empty', 'garbage', 'future', 'readonly'];
const plan = [];
function add(key, version, actions) {
  const id = 'smoke:upgrade:' + key + ':' + platform;
  const axes = { from: 'beta.' + version, operations: actions.join(','), login: 'simulated' };
  plan.push({ identity: { id, platform, suite: 'smoke', flow: 'recover', axes }, version, actions });
}
for (const version of [1, 2, 3]) add('from-' + version, version, ['restart']);
for (const action of ['downgrade', 'future-reader', 'parallel', 'restore', 'copy', 'migrate', 'power', 'legacy'])
  add(action, 3, [action]);
for (const action of ['kill', 'full', 'wal-loss', 'lock']) add(action, 4, [action]);
for (const name of files) for (const mode of faults) add(name + '-' + mode, 4, [name + ':' + mode]);
let state = seed >>> 0;
function pick(array) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return array[Math.floor((state / 2 ** 32) * array.length)];
}
for (let i = 0; i < cases; i++)
  add('seed-' + seed + '-' + i, 4, [
    pick(['restore', 'copy', 'migrate']),
    pick(['power', 'kill', 'full', 'restart']),
    pick(files) + ':' + pick(faults),
  ]);
if (process.platform !== 'linux') {
  for (const version of [1, 2, 3]) add('electron-' + version, version, ['electron', 'upgrade']);
  for (const mode of ['roundtrip', 'missing']) add('electron-' + mode, 3, ['electron', mode]);
}
const selected = plan.filter((_, i) => i % total === part - 1);
assert(selected.length);
writeFileSync(
  join(out, 'expected.json'),
  JSON.stringify(
    selected.map((c) => c.identity),
    null,
    2,
  ),
);
writeFileSync(file, '');
const work = mkdtempSync(join(realpathSync(tmpdir()), 'upgrade-'));
const packages = new Map();
const counts = { pass: 0, fail: 0, blocked: 0, 'not-run': 0, invalid: 0 };
function execute(source, version, actions) {
  const dir = mkdtempSync(join(work, 'case-'));
  try {
    const result = spawnSync(
      process.execPath,
      [join(import.meta.dirname, 'scenario.mjs'), dir, source, JSON.stringify(actions)],
      {
        env: { ...process.env, UPGRADE_VERSION: String(version) },
        encoding: 'utf8',
        timeout: 25000,
        killSignal: 'SIGKILL',
      },
    );
    if (result.error || result.signal || result.status !== 0) throw Error(result.error?.code ?? 'scenario exited ' + result.status);
    const steps = JSON.parse(result.stdout.trim().split('\n').at(-1));
    assert(steps.length && steps.every(s => ["pass", "fail"].includes(s.status)));
    const failures = steps.filter((s) => s.status === 'fail').map((s) => s.assertion);
    return { steps, status: failures.length ? 'fail' : 'pass', reason: failures.join(' | ') || undefined };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
try {
  for (const { identity, version, actions } of selected) {
    const started = Date.now();
    let result;
    try {
      if (version !== 4 && !packages.has(version)) {
        packages.set(version, null);
        packages.set(version, extract(work, version));
      }
      const source = version === 4 ? '4' : packages.get(version);
      if (!source) throw Error('archive unavailable');
      result = actions[0] === 'electron' ? native(work, source, actions[1]) : execute(source, version, actions);
      if (result.status === 'fail' && actions.length > 1 && actions[0] !== 'electron') {
        let minimal = actions;
        for (let length = 1; length < actions.length; length++) {
          const candidates = actions.map((_, i) =>
            length === 1 ? [actions[i]] : actions.filter((_, j) => i !== j),
          );
          const match = candidates.find((seq) => execute(source, version, seq).reason === result.reason);
          if (match) {
            minimal = match;
            break;
          }
        }
        result.reason += ' | minimal=' + minimal.join(',');
      }
    } catch (error) {
      result = {
        steps: [],
        status: 'blocked',
        reason: 'Harness or release input unavailable: ' + (error.code ?? error.name),
      };
      if (process.env.UPGRADE_DEBUG) console.error(error.name, error.code);
    }
    counts[result.status]++;
    emitResult(file, {
        v: 1,
        ...identity,
        commit,
        attempt: 1,
        ms: Date.now() - started,
        evidence: 'simulated',
        ...result,
      });
  }
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 3 });
}
console.log(platform, counts);
if (counts.fail || counts.blocked) process.exitCode = 1;
