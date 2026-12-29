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

const jumpVelocity = power => -455 * power;
const acceleration = (vy, hold, gravity) => (hold && vy < 0 ? 1000 : 1500) * gravity;
const lands = (x, oldY, y, vy, roof) =>
  x + 20 > roof.x && x - 20 < roof.x + roof.w && oldY <= roof.y + 1 && y >= roof.y && vy >= 0;

function replay(id, actions) {
  if (id === 'roof-landing') return actions.map(facts => lands(...facts, { x: 0, y: 521, w: 320 }));
  const [jumps, hold] = actions;
  if (jumps >= 2) return { jumps, vy: 0 };
  const launch = jumpVelocity(safeDefaults.jump);
  return { jumps: jumps + 1, vy: launch + acceleration(launch, hold, safeDefaults.gravity) * .02 };
}

function balanceCheck({ speed, jump, gravity, gap }) {
  const dt = 1 / 60;
  const roof = { x: 145 * gap, y: -30, w: 320 };
  // Start at the last overlapping frame and use the second jump at the first apex.
  let y = 0;
  let vy = jumpVelocity(jump);
  let jumpedAgain = false;
  let travel = 0;
  let elapsed = 0;
  while (elapsed < 5) {
    const oldY = y;
    vy += acceleration(vy, true, gravity) * dt;
    if (vy >= 0 && !jumpedAgain) {
      vy = jumpVelocity(jump);
      jumpedAgain = true;
    }
    y += vy * dt;
    elapsed += dt;
    travel += Math.min(365, 250 + elapsed * 1.8) * speed * dt;
    if (vy >= 0 && oldY <= roof.y + 1 && y >= roof.y) break;
  }
  const horizontalReach = y >= roof.y && vy >= 0 ? travel + 40 - 1 : 0;
  return balance('roof-gap', 'Double-jump reach covers the widest uphill gap', '二段跳足以跨过最宽的上坡间隙',
    roof.x, horizontalReach, 'px');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runCli();
