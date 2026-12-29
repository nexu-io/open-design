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

const cometHealth = wave => 2 + Math.floor(wave / 3);

function replay(id, actions) {
  if (id === 'wave-clear') {
    const [wave, remaining, comets, shield] = actions;
    return [shield, shield - 2].map(value => remaining === 0 && comets === 0
      ? { wave: wave + 1, remaining: 5 + (wave + 1) * 2, shield: Math.min(5, value + 1) }
      : { wave, remaining, shield: value });
  }
  const [wave, initialShield, initialHp, hits, stationHit, shipHit, invulnerable, initialScore] = actions;
  const hp = initialHp - hits;
  const destroyed = hp <= 0;
  const shield = initialShield - Number(!destroyed && (stationHit || (shipHit && invulnerable <= 0)));
  const score = initialScore + (destroyed ? 25 * wave : 0);
  return { shield, score, hp, lost: shield <= 0 };
}

function balanceCheck({ ship, fire, comet, spawn }) {
  const wave = 3;
  const firingTime = cometHealth(wave) * .12 / fire;
  const spawnInterval = Math.max(.3, 1 - wave * .06) / spawn;
  // Top-edge spawn to the station's collision radius, using the largest, fastest comet.
  const approach = (360 + 50 - 37 - 55) / ((75 + wave * 7) * comet);
  const reposition = 100 / (310 * ship);
  const projectileTime = (360 + 50) / 760;
  return balance('intercept-budget', 'Time to intercept a wave-three comet', '第三波彗星的拦截时间',
    firingTime, Math.min(spawnInterval, approach - reposition - projectileTime), 's');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runCli();
