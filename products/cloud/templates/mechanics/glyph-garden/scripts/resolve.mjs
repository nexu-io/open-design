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

const boardSnapshot = [
  [0, 0, 1, 3, 0, 1, 2],
  [1, 2, 0, 0, 1, 2, 3],
  [2, 3, 0, 1, 2, 3, 0],
  [3, 0, 1, 2, 3, 0, 1],
  [0, 1, 2, 3, 0, 1, 2],
  [1, 2, 3, 0, 1, 2, 3],
  [2, 3, 0, 1, 2, 3, 0],
];

function matchingTiles(board) {
  const matched = new Set();
  for (let row = 0; row < 7; row++) {
    for (let column = 0; column < 7; column++) {
      for (const [dr, dc] of [[0, 1], [1, 0]]) {
        const line = [];
        const glyph = board[row][column];
        for (let r = row, c = column; board[r]?.[c] === glyph; r += dr, c += dc) {
          line.push(r * 7 + c);
        }
        if (line.length >= 3) for (const tile of line) matched.add(tile);
      }
    }
  }
  return matched.size;
}

const pointsFor = (tiles, combo, multiplier) => Math.round(tiles * 40 * combo * multiplier);

function replay(_id, [[r1, c1], [r2, c2], moves, score, cascadeMatches]) {
  const board = boardSnapshot.map(row => [...row]);
  if (Math.abs(r1 - r2) + Math.abs(c1 - c2) === 1) {
    [board[r1][c1], board[r2][c2]] = [board[r2][c2], board[r1][c1]];
    const matched = matchingTiles(board);
    if (matched) {
      moves--;
      for (const [index, tiles] of [matched, ...cascadeMatches].entries()) {
        score += pointsFor(tiles, index + 1, safeDefaults.points);
      }
    } else {
      [board[r1][c1], board[r2][c2]] = [board[r2][c2], board[r1][c1]];
    }
  }
  return {
    moves,
    score,
    result: score >= safeDefaults.target ? 'win' : moves <= 0 ? 'loss' : null,
    swappedCells: [board[r1][c1], board[r2][c2]],
  };
}

function balanceCheck({ moves, target, points }) {
  const score = moves * pointsFor(3, 1, points) + Math.floor(moves / 5) * pointsFor(3, 2, points);
  return balance('score-budget', 'Target fits the reference cascade budget', '目标分数符合参考连锁得分',
    target, score, 'pts');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runCli();
