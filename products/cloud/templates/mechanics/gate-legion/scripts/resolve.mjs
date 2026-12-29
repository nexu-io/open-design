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

// The authored pairs are in source order. Odd-indexed gates flip when placed in the lane.
export const pairs = [
  ['+10', '−5'], ['×2', '÷2'], ['−8', '+18'], ['÷3', '×2'],
  ['+22', '−15'], ['×2', '÷2'], ['−20', '+16'], ['÷2', '×2'],
];
const gates = pairs.map((pair, index) => index % 2 ? [...pair].reverse() : pair);
const operations = { '+': (n, a) => n + a, '−': (n, a) => n - a, '×': (n, a) => n * a, '÷': (n, a) => Math.floor(n / a) };

function applyGate(op, army) {
  return Math.max(0, Math.min(999, operations[op[0]](army, Number(op.slice(1)))));
}

function replay(id, [start, ...sides]) {
  let army = start;
  for (const [index, side] of sides.entries()) {
    if (army === 0) break;
    army = applyGate(gates[index][side === 'left' ? 0 : 1], army);
  }
  return id === 'zero-army' ? { army, lost: army === 0 } : army;
}

// All gate operations are monotonic. The largest surviving squad dominates every smaller one.
export function optimalMaxArmy(army) {
  return gates.reduce((best, pair) => best === 0 ? 0 : Math.max(...pair.map(op => applyGate(op, best))), army);
}

export function targetEnemy(foe) {
  return Math.floor(optimalMaxArmy(12) * .72 * foe);
}

function balanceCheck({ army, foe }) {
  const maxArmy = optimalMaxArmy(army);
  const enemy = targetEnemy(foe);
  const pass = maxArmy > enemy;
  return {
    id: 'solvable-route', kind: 'balance', label: 'At least one route can beat the enemy camp', labelZh: '至少有一条路线能打赢敌军',
    pass, expected: `> ${enemy}`, actual: String(maxArmy),
    detail: `The best possible route ends with ${maxArmy} soldiers. The enemy has ${enemy}, and a tie loses.`,
    detailZh: `最佳路线最多有 ${maxArmy} 人，敌军有 ${enemy} 人，打平也算失败。`,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runCli();
