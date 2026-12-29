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

function replay(id, actions) {
  if (id === 'fall-timeout') {
    const [time, delivered] = actions;
    const remaining = Math.max(0, time - 7);
    return { remaining, x: [95, 950, 1820][delivered], result: remaining === 0 ? 'loss' : null };
  }
  const [buffer, coyote, wallGrace, wallDir] = actions;
  if (buffer > 0 && coyote > 0) return { vy: -625 * safeDefaults.jump, vx: 0, lock: 0 };
  if (buffer > 0 && wallGrace > 0) return { vy: -650 * safeDefaults.jump, vx: -wallDir * 390, lock: .17 };
  return { vy: 0, vx: 0, lock: 0 };
}

function balanceCheck({ time, run, jump, gravity }) {
  const launch = 625 * jump;
  const acceleration = 1500 * gravity;
  const ordinaryGaps = [[90, 55], [80, 70], [80, 75], [80, 60], [80, 60]];
  const runSpeed = 320 * run;
  for (const [gap, rise] of ordinaryGaps) {
    const discriminant = launch ** 2 - 2 * acceleration * rise;
    const reach = discriminant < 0 ? 0 : runSpeed * (launch + Math.sqrt(discriminant)) / acceleration;
    if (reach < gap) {
      return balance('delivery-route', 'Ground jump reaches the next ordinary roof', '普通跳跃足以到达下一座屋顶', gap, reach, 'px');
    }
  }
  const distance = 3115 - 95;
  const wallRecovery = 2 * (.17 + 650 * jump / acceleration);
  return balance('delivery-route', 'Travel, wall recovery and one fall fit the shift', '跑动、蹬墙和一次坠落都在值班时限内',
    distance / runSpeed + wallRecovery + 7, time, 's');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runCli();
