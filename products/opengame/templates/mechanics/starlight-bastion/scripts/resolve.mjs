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
  if (id === 'last-wave') {
    return actions.map(([wave, remaining, enemies, player, crystal]) => {
      if (crystal <= 0 || player <= 0) return 'loss';
      if (remaining || enemies) return null;
      return wave >= 5 ? 'win' : 'upgrade';
    });
  }
  let [choice, rate, damage, shield, player, crystal, wave] = actions;
  if (choice === 0) rate = Math.max(.08, rate * .72);
  if (choice === 1) {
    player = Math.min(100, player + 40);
    crystal = Math.min(100, crystal + 30);
    shield *= .8;
  }
  if (choice === 2) damage++;
  wave++;
  return { rate, damage, shield, player, crystal, wave, remaining: 6 + wave * 2 };
}

function balanceCheck({ move, fire, enemy, spawn }) {
  const wave = 3;
  const shotTime = Math.ceil(4 / 2) * .23 / fire;
  const spawnInterval = Math.max(.24, .95 - wave * .1) / spawn;
  // A short approach to the crystal, including re-aiming from one player radius away.
  const intercept = (295 - 58) / ((34 + wave * 9) * enemy * .75) - 64 / (250 * move) - 295 / 790;
  return balance('elite-intercept', 'Time to intercept a wave-three elite', '第三波精英敌人的拦截时间',
    shotTime, Math.min(spawnInterval, intercept), 's');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runCli();
