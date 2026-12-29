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

function feeding(volume, size, distance, gain, rivals, elapsed) {
  const radius = Math.sqrt(volume) * 1.3;
  if (size < radius * .78 && distance < radius) volume += gain;
  const rank = 1 + rivals.filter(rival => rival > volume).length;
  return { score: Math.round(volume), rank, result: elapsed < safeDefaults.time ? null : rank === 1 ? 'win' : 'loss' };
}

function replay(id, actions) {
  if (id === 'rival-cap') {
    return actions.map(([cooldown, volume, food]) =>
      cooldown <= 0 && volume < 1100 ? volume + Math.min(food * .38, 70, 1100 - volume) : volume);
  }
  return feeding(...actions);
}

function balanceCheck({ time, speed, rival }) {
  const playerSpeed = 175 * speed;
  const rivalSpeed = 42 * rival;
  // Follow the fixed starter spiral in index order until its food can exceed the rival cap.
  // A subsequent crossing of the central 600 units budgets for a contested patch.
  let distance = 0;
  let x = 600;
  let y = 600;
  let volume = 120;
  for (let index = 0; index < 35 && volume <= 1100; index++) {
    const angle = index * 2.39996;
    const radius = 28 + Math.sqrt(index) * 17;
    const nextX = 600 + Math.cos(angle) * radius;
    const nextY = 600 + Math.sin(angle) * radius;
    distance += Math.hypot(nextX - x, nextY - y);
    x = nextX;
    y = nextY;
    volume += index < 16 ? 20 : 40;
  }
  return balance('foraging-budget', 'Time for the starter food route and a contested crossing', '开局吃食路线和争抢区域所需时间',
    distance / playerSpeed + 600 / playerSpeed, time * Math.min(1, playerSpeed / rivalSpeed), 's');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runCli();
