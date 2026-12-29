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

const orderReward = tier => [0, 15, 35, 75, 150][tier] ?? 0;
const mergeTier = (left, right) => left === right && left >= 0 && left < 4 ? left + 1 : null;
const ovenReady = cooldown => cooldown <= 0;
const outcome = (elapsed, coins) => coins >= safeDefaults.goal ? 'win' : elapsed >= safeDefaults.time ? 'loss' : 'continue';

function replay(id, actions) {
  if (id === 'merge-tiers') return { tiers: actions.map(([left, right]) => mergeTier(left, right)) };
  if (id === 'order-rewards') return { rewards: actions.map(orderReward) };
  if (id !== 'cooldown-timeout') throw new Error(`Unknown replay: ${id}`);
  const [warm, ready, beforeLimit, limit, short, goal] = actions;
  return { oven: [ovenReady(warm), ovenReady(ready)], outcomes: [outcome(beforeLimit, short), outcome(limit, short), outcome(limit, goal)] };
}

// Find the quickest order mix for each revenue target in $5 increments. Use the three
// starting items (dough, dough, bun) when possible and count each merge and oven tap.
// This estimates an orderly run with matching customers and a budget for spotting
// and serving each order. Random order availability can make an actual run slower.
function estimatedRevenue(time, cooldown) {
  const startingBoards = [[0, 0, 1], [0, 0], []];
  const limit = parameters.goal.max / 5;
  const costs = Array.from({ length: limit + 1 }, () => startingBoards.map(() => Infinity));
  costs[0][0] = 0;
  for (let revenue = 0; revenue < limit; revenue++) {
    for (const [boardIndex, board] of startingBoards.entries()) {
      if (!Number.isFinite(costs[revenue][boardIndex])) continue;
      for (const tier of [1, 2, 3, 4]) {
        const dough = 2 ** tier;
        const serveStartingBun = boardIndex === 0 && tier === 1;
        const used = serveStartingBun ? [1] : board;
        const taps = dough - used.reduce((units, item) => units + 2 ** item, 0);
        const merges = taps + used.length - 1;
        const seconds = taps * (.25 + cooldown) + merges * .55 + 3.5;
        const next = Math.min(limit, revenue + orderReward(tier) / 5);
        const nextBoard = serveStartingBun ? 1 : 2;
        costs[next][nextBoard] = Math.min(costs[next][nextBoard], costs[revenue][boardIndex] + seconds);
      }
    }
  }
  return costs.findLastIndex(boards => boards.some(cost => cost <= time)) * 5;
}

function balanceCheck({ time, goal, cooldown }) {
  const revenue = estimatedRevenue(time, cooldown);
  return {
    id: 'sales-achievable', kind: 'balance', label: 'There is time to earn the sales target', labelZh: '营业额目标有机会在限时内达成',
    pass: revenue >= goal, expected: `≥ $${goal}`, actual: `$${revenue}`,
    detail: `At a steady pace, baking, merging and serving orders can bring in about $${revenue} in ${time} seconds.`,
    detailZh: `按稳定的烘烤、合成和交单节奏，${time} 秒内预计能赚到约 $${revenue}。`,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runCli();
