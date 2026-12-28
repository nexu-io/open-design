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

const waveCleared = (time, spawned, wave, enemies) => time >= 6 && spawned >= 5 + wave && enemies === 0;

function replay(id, actions) {
  if (id === 'wave-clear') return { outcomes: actions.map(facts => waveCleared(...facts)) };
  if (id === 'win-loss') return {
    outcomes: actions.map(([time, spawned, wave, enemies, health]) => {
      if (health <= 0) return 'loss';
      return wave === 10 && waveCleared(time, spawned, wave, enemies) ? 'win' : 'continue';
    }),
  };
  if (id !== 'upgrades') throw new Error(`Unknown replay: ${id}`);
  const [before, atDrop, ...choices] = actions;
  const state = { drops: [before, atDrop].map(kills => kills % 7 === 0), power: 1, interval: .23, spread: 1, health: 7, upgrades: 0 };
  for (const choice of choices) {
    if (choice === 'power') state.power++;
    if (choice === 'rate') state.interval = Math.max(.075, state.interval * .78);
    if (choice === 'spread') {
      state.spread = Math.min(5, state.spread + 1);
      state.health = Math.min(Math.max(10, safeDefaults.lives), state.health + 1);
    }
    state.upgrades++;
  }
  return state;
}

function balanceCheck({ lives, fire, enemy, spawn }) {
  const pressure = spawn / fire;
  const noRecovery = lives <= 1 && fire <= .6 && enemy >= 1.6;
  const pass = !noRecovery && pressure <= 3.2;
  return {
    id: 'survival-balance', kind: 'balance', label: 'The turret can keep up with incoming waves', labelZh: '炮台能跟上来敌速度',
    pass,
    expected: noRecovery ? 'Lives > 1, fire > ×0.6, or enemy speed < ×1.6' : '≤ 3.2',
    actual: noRecovery ? `${lives} life · fire ×${fire} · enemy speed ×${enemy}` : pressure.toFixed(2),
    detail: noRecovery
      ? 'One life, slow fire and fast enemies leave too little time to recover before earning an upgrade.'
      : `Estimated enemy pressure at this fire rate is ${pressure.toFixed(2)}, with a limit of 3.2. Lower enemy arrivals or faster fire reduces pressure.`,
    detailZh: noRecovery
      ? '只有一条命，又打得慢、敌人来得快，很难撑到第一次升级。'
      : `按当前射速估算，来敌压力为 ${pressure.toFixed(2)}，上限为 3.2。降低出兵频率或加快射速可减轻压力。`,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runCli();
