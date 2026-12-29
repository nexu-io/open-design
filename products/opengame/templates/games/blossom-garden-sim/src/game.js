import { BED, FLOWERS, LEVELS, RULES } from './config.js';

const adjacent = (a, b) =>
  Math.abs(a % BED.columns - b % BED.columns) +
  Math.abs(Math.floor(a / BED.columns) - Math.floor(b / BED.columns)) === 1;

function readPlot(symbol) {
  if (symbol === '.') return null;
  if (symbol === '#') return { stone: true };
  if (symbol === 'o') return { tier: 1, growth: 0 };
  return { tier: symbol.toUpperCase().charCodeAt(0) - 64, growth: symbol === symbol.toUpperCase() ? 2 : 1 };
}

export function createGame() {
  return {
    tick: 0, phase: 'ready', levelIndex: 0, board: [], selection: -1,
    moves: 0, bouquets: 0, bestTier: 0, score: 0, combo: 0, elapsed: 0,
  };
}

export function prepare(game, index, phase = 'playing') {
  if (!Number.isInteger(index) || !LEVELS[index]) return false;
  Object.assign(game, {
    phase, levelIndex: index, board: Array.from(LEVELS[index].rows.join(''), readPlot),
    selection: -1, moves: 0, bouquets: 0, bestTier: 0, score: 0, combo: 0, elapsed: 0,
  });
  return true;
}

export function advance(game, dt) {
  if (game.phase !== 'playing') return;
  game.tick += 1;
  game.elapsed += dt;
}

function spend(game, event) {
  const level = LEVELS[game.levelIndex];
  game.moves += 1;
  game.selection = event.type === 'merge' ? event.index : -1;
  if (event.type === 'merge' || event.type === 'harvest') {
    game.combo = Math.min(game.combo + 1, RULES.maxCombo);
    const points = event.type === 'merge' ? RULES.mergePoints : RULES.harvestPoints;
    event.points = points * event.tier + RULES.comboPoints * (game.combo - 1);
    event.combo = game.combo;
    game.score += event.points;
  } else {
    game.combo = 0;
  }
  if (game.bouquets >= level.bouquets && game.bestTier >= level.rare) game.phase = 'win';
  else if (game.moves >= level.turns) game.phase = 'loss';
  return event;
}

export function play(game, type, index, other = game.selection) {
  if (game.phase !== 'playing' || !Number.isInteger(index) || index < 0 || index >= game.board.length) return null;
  const plot = game.board[index];
  if (plot?.stone) return { type: 'blocked', index };
  if (type === 'tap') {
    if (!plot) type = 'plant';
    else if (plot.growth < 2) type = 'water';
    else if (other === index) type = 'harvest';
    else {
      const source = game.board[other];
      type = source?.growth === 2 && source.tier === plot.tier && plot.tier < FLOWERS.length && adjacent(other, index)
        ? 'merge' : 'select';
    }
  }
  switch (type) {
    case 'plant':
      if (plot) return null;
      game.board[index] = { tier: 1, growth: 0 };
      return spend(game, { type, index, tier: 1 });
    case 'water':
      if (!plot || plot.growth >= 2) return null;
      plot.growth += 1;
      return spend(game, { type, index, tier: plot.tier, growth: plot.growth });
    case 'select':
      if (plot?.growth !== 2) return null;
      game.selection = index;
      return { type, index, tier: plot.tier };
    case 'merge': {
      const source = game.board[other];
      if (!Number.isInteger(other) || !adjacent(other, index) || plot?.growth !== 2 ||
        source?.growth !== 2 || plot.tier !== source.tier || plot.tier >= FLOWERS.length) return null;
      const tier = plot.tier + 1;
      game.board[other] = null;
      game.board[index] = { tier, growth: 2 };
      return spend(game, { type, index, other, tier });
    }
    case 'harvest':
      if (plot?.growth !== 2) return null;
      game.board[index] = null;
      game.bouquets += 1;
      game.bestTier = Math.max(game.bestTier, plot.tier);
      return spend(game, { type, index, tier: plot.tier });
    default:
      return null;
  }
}

export function runSelfTests() {
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const test = createGame();
  prepare(test, 0);
  play(test, 'tap', 0);
  play(test, 'tap', 0);
  const bud = test.board[0].growth === 1;
  play(test, 'tap', 0);
  const growth = bud && test.board[0].growth === 2 && test.moves === 3;
  const invalid = play(test, 'merge', 5, 0) === null && test.moves === 3;
  play(test, 'tap', 5);
  const merge = play(test, 'tap', 6);
  const harvest = play(test, 'tap', 6);
  const selection = merge?.type === 'merge' && !test.board[5] && merge.tier === 2;
  const scoring = harvest?.combo === 2 && test.bestTier === 2 && test.score > 200;
  play(test, 'harvest', 0);
  play(test, 'water', 9);
  play(test, 'harvest', 9);
  const victory = test.phase === 'win' && test.bouquets === 3;
  prepare(test, 0);
  for (let i = 0; i < LEVELS[0].turns; i += 1) {
    const empty = test.board.indexOf(null);
    if (empty >= 0) play(test, 'plant', empty);
    else play(test, 'water', test.board.findIndex(plot => plot?.growth < 2));
  }
  const loss = test.phase === 'loss' && play(test, 'harvest', 5) === null;
  prepare(test, 0);
  advance(test, 0.016);
  test.phase = 'paused';
  advance(test, 0.016);
  const stages = LEVELS.length >= 8 && LEVELS.length <= 12 && LEVELS.every(level =>
    level.rows.length === BED.rows && level.rows.every(row => row.length === BED.columns && /^[.o#A-Ea-e]+$/.test(row)));
  return {
    growth: check(growth, 'Sow and water twice to grow a mature bloom in three turns.'),
    adjacency: check(invalid, 'Diagonal merges are rejected without spending a turn.'),
    merge: check(selection, 'Tapping neighboring identical blooms upgrades the destination.'),
    harvest: check(scoring, 'Picking the upgraded bloom increases score, combo, and rarity.'),
    victory: check(victory, 'Picking the required bouquets and rare bloom wins the garden.'),
    loss: check(loss, 'Exhausted turns end the garden and disable plot actions.'),
    timing: check(stages && test.tick === 1 && test.elapsed === 0.016, 'All stages have valid beds and paused simulation never advances.'),
  };
}
