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

const spawnPhase = elapsed => elapsed < 5 ? 'intro' : elapsed < 15 ? 'warmup' : 'traffic';
const spawnInterval = (elapsed, spawn) =>
  (elapsed < 5 ? 1 : elapsed < 15 ? .95 * 1.9 : .95 - Math.min(.28, (elapsed - 15) * .004)) / spawn;

function replay(_id, [initialLane, requestedLane, hits, lives, elapsed, duration, distance, items]) {
  const lane = requestedLane ?? initialLane;
  let coins = 0;
  let invulnerable = false;
  for (const item of items) {
    if (item.z < .88 || item.lane !== lane) continue;
    if (item.type === 'block' && !invulnerable) {
      hits++;
      invulnerable = true;
      if (hits >= lives) break;
    }
    if (item.type === 'coin') coins++;
  }
  return {
    score: Math.floor(distance) + coins * 10,
    phase: spawnPhase(elapsed),
    hits,
    result: hits >= lives ? 'loss' : elapsed >= duration ? 'win' : null,
  };
}

function balanceCheck({ time, speed, lives, spawn }) {
  const lateSpeed = (.31 + time * .004) * speed;
  const visibleApproach = .44 / lateSpeed;
  const recovery = spawnInterval(time, spawn);
  // The one-shield route gets no collision recovery. Extra shields supply a small timing allowance.
  const reactionBudget = .5 - Math.min(lives - 1, 3) * .05;
  return balance('lane-change-window', 'Late-round lane changes leave time to react', '后半程换道留有反应时间',
    reactionBudget, Math.min(visibleApproach, recovery), 's');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runCli();
