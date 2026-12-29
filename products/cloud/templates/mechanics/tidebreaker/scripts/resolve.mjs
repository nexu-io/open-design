import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8');
const { parameters, presets } = JSON.parse(read('../references/settings.json'));
const { cases } = JSON.parse(read('../references/replays.json'));
const frontmatter = read('../SKILL.md').match(/^---\n([\s\S]+?)\n---/)[1];
// This package authors these YAML scalars as JSON strings, a YAML-compatible subset.
const field = key => JSON.parse(frontmatter.match(new RegExp(`^  ${key}: (.+)$`, 'm'))[1]);
const safeDefaults = Object.fromEntries(Object.entries(parameters).map(([id, spec]) => [id, spec.default]));
export const metadata = {
  mechanicId: field('source-game'),
  title: field('title'),
  titleZh: field('title-zh'),
  coreLoop: field('core-loop'),
  coreLoopZh: field('core-loop-zh'),
  endCondition: field('end-condition'),
  endConditionZh: field('end-condition-zh'),
  safeDefaults,
  presets,
};

function ruleChecks() {
  return cases.map(({ id, actions, expected, ...copy }) => {
    const actual = replay(id, actions);
    return {
      id, kind: 'rule', ...copy, pass: JSON.stringify(actual) === JSON.stringify(expected),
      expected: JSON.stringify(expected), actual: JSON.stringify(actual),
    };
  });
}

export function verifyWithParams(params = {}, options = {}) {
  const tuned = Object.fromEntries(Object.entries(parameters).map(([id, spec]) => [
    id, Number.isFinite(params[id]) ? Math.min(spec.max, Math.max(spec.min, params[id])) : spec.default,
  ]));
  const checks = [...ruleChecks(), balanceCheck(tuned)];
  if (options.simulateBroken === true) checks.push({
    id: 'simulated-regression', kind: 'rule',
    label: 'Simulated settlement regression', labelZh: '模拟结算规则改坏',
    pass: false, expected: '1', actual: '0',
    detail: 'A simulated rule edit broke the core settlement formula.',
    detailZh: '模拟改动破坏了核心结算公式。',
  });
  const { presets: _presets, ...report } = metadata;
  const passed = checks.filter(check => check.pass).length;
  const total = checks.length;
  return { ...report, ok: passed === total, total, passed, failed: total - passed, checks };
}

function runCli() {
  for (const { id, actions, expected } of cases) assert.deepEqual(replay(id, actions), expected, id);
  for (const [name, preset] of Object.entries(presets)) {
    const report = verifyWithParams(preset.parameters);
    assert.ok(report.ok, `${name}: ${report.checks.filter(check => !check.pass).map(check => check.detail).join(' ')}`);
  }
  console.log(`${metadata.mechanicId}: ${cases.length} replay cases and ${Object.keys(presets).length} presets passed`);
}


function balance(id, label, labelZh, required, available, unit) {
  const expected = Number(required.toFixed(2)) + ' ' + unit;
  const actual = Number(Math.max(0, available).toFixed(2)) + ' ' + unit;
  return {
    id, kind: 'balance', label, labelZh, pass: available >= required,
    expected: '≥ ' + expected, actual,
    detail: 'Reference scenario requires ' + expected + '. Available with these settings: ' + actual + '.',
    detailZh: '参考场景需要 ' + expected + '。当前设置可提供 ' + actual + '。',
  };
}

const tolerance = gate => .62 - gate * .025;

function crossGate(gate, passed, lane, center, timer) {
  const onLine = Math.abs(lane - center) < tolerance(gate);
  passed += Number(onLine);
  timer += onLine ? 3 : -4;
  const result = gate === 7 ? (passed >= 6 ? 'win' : 'loss') : timer <= 0 ? 'loss' : null;
  return { passed, timer, result };
}

function replay(id, actions) {
  return id === 'qualifying-edge' ? actions.map(facts => crossGate(...facts)) : crossGate(...actions);
}

function balanceCheck({ time, speed, steer }) {
  let passed = 0;
  let deadline = time;
  let elapsed = 0;
  let previousLane = 0;
  let maximumShortfall = 0;
  let requiredStartingTime = 0;
  for (let index = 0; index < 8; index++) {
    const lane = Math.sin(index * 1.5) * .42;
    const segmentTime = (index === 0 ? 160 : 150) / ((40 + passed * 1.4) * speed);
    const shiftTime = Math.abs(lane - previousLane) / (1.22 * steer);
    maximumShortfall = Math.max(maximumShortfall, shiftTime - segmentTime);
    elapsed += segmentTime;
    requiredStartingTime = Math.max(requiredStartingTime, elapsed + time - deadline);
    if (index < 2) {
      deadline -= 4;
      requiredStartingTime = Math.max(requiredStartingTime, elapsed + time - deadline);
    } else {
      deadline += 3;
      passed++;
    }
    previousLane = lane;
  }
  // Add time for speed to settle from the reset speed of 32 to cruising speed.
  return balance('checkpoint-budget', 'A six-gate cruise fits the starting clock', '初始时间足够按巡航速度通过六道门',
    requiredStartingTime + maximumShortfall + .5, time, 's');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runCli();
