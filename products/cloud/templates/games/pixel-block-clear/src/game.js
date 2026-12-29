import { LEVELS, PALETTE, RULES } from './config.js';

const { columns, rows } = RULES;
const size = columns * rows;
const coords = (index) => [index % columns, Math.floor(index / columns)];

function neighbors(index) {
  const [x, y] = coords(index);
  const adjacent = [];
  if (x > 0) adjacent.push(index - 1);
  if (x < columns - 1) adjacent.push(index + 1);
  if (y > 0) adjacent.push(index - columns);
  if (y < rows - 1) adjacent.push(index + columns);
  return adjacent;
}

const edges = Array.from({ length: size }, (_, index) => neighbors(index));

function groupAt(board, index, seen = new Set()) {
  const color = board[index];
  if (!color || seen.has(index)) return [];
  const group = [index];
  seen.add(index);
  for (let cursor = 0; cursor < group.length; cursor++) {
    for (const next of edges[group[cursor]]) {
      if (board[next] !== color || seen.has(next)) continue;
      group.push(next);
      seen.add(next);
    }
  }
  return group;
}

function groupsOf(board, color) {
  const seen = new Set();
  return board.flatMap((cell, index) => cell === color && !seen.has(index)
    ? [groupAt(board, index, seen)]
    : []);
}

function strike(board, group) {
  if (!group.length) return [];
  const waves = [group];
  if (group.length < RULES.chainMinimum) return waves;
  const color = board[group[0]];
  const origins = group.map(coords);
  const claimed = new Set(group);
  for (const target of groupsOf(board, color)) {
    if (claimed.has(target[0])) continue;
    const reachable = target.some((cell) => {
      const [x, y] = coords(cell);
      return origins.some(([ox, oy]) => Math.abs(x - ox) + Math.abs(y - oy) <= RULES.chainReach);
    });
    if (reachable) waves.push(target);
  }
  return waves;
}

const waveSize = (waves) => waves.reduce((total, group) => total + group.length, 0);

function bestStrike(board, colors) {
  let best = [];
  let count = 0;
  for (const color of colors) {
    for (const group of groupsOf(board, color)) {
      const waves = strike(board, group);
      const cleared = waveSize(waves);
      if (cleared <= count) continue;
      best = waves;
      count = cleared;
    }
  }
  return best;
}

const prepared = LEVELS.map(({ art, extra }) => {
  if (art.length !== rows || art.some((line) => line.length !== columns)) {
    throw new Error('Each mosaic must match the configured board dimensions.');
  }
  const board = Array.from(art.join(''), (symbol) => symbol === '.' ? null : symbol);
  const colors = Object.keys(PALETTE).filter((color) => board.includes(color));
  const scratch = [...board];
  let shots = 0;
  while (scratch.some(Boolean)) {
    const best = bestStrike(scratch, colors);
    if (!best.length) throw new Error('A mosaic uses a color missing from the palette.');
    for (const index of best.flat()) scratch[index] = null;
    shots++;
  }
  return { board, colors, shots: shots + extra };
});

export class Game {
  constructor() {
    this.tick = 0;
    this.phase = 'title';
    this.load(0);
  }

  load(level) {
    this.level = level;
    const { board, colors, shots } = prepared[level];
    this.board = [...board];
    this.colors = colors;
    this.shots = shots;
    this.initial = board.filter(Boolean).length;
    this.remaining = this.initial;
    this.score = 0;
    this.cleared = 0;
    this.combo = 0;
    this.events = [];
  }

  start(level = this.level) {
    if (!Number.isInteger(level) || !prepared[level]) return false;
    this.load(level);
    this.phase = 'playing';
    return true;
  }

  select(level) {
    if (this.phase !== 'title' || !Number.isInteger(level) || !prepared[level]) return false;
    this.load(level);
    return true;
  }

  step() {
    if (this.phase === 'playing') this.tick++;
  }

  clearCell(index) {
    if (!Number.isInteger(index) || index < 0 || index >= size) return false;
    return this.clear(strike(this.board, groupAt(this.board, index)));
  }

  fire(color) {
    if (!this.colors.includes(color)) return false;
    return this.clear(bestStrike(this.board, [color]));
  }

  clear(waves) {
    if (this.phase !== 'playing' || !waves.length) return false;
    const color = this.board[waves[0][0]];
    const count = waveSize(waves);
    for (const index of waves.flat()) this.board[index] = null;
    this.shots--;
    this.cleared += count;
    this.remaining -= count;
    this.combo = Math.max(this.combo, waves.length);
    let points = count * RULES.cellPoints + (waves.length - 1) * RULES.chainBonus;
    if (this.remaining === 0) {
      this.phase = 'victory';
      points += this.shots * RULES.spareBonus;
    } else if (this.shots === 0) {
      this.phase = 'gameover';
    }
    this.score += points;
    this.events.push({ color, waves, points });
    return true;
  }

  state() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  stats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, shots: this.shots,
      cleared: this.cleared, remaining: this.remaining, combo: this.combo,
    };
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  };
  check('readyState', 'A new game reports a connected player and ready phase.', () => {
    const { phase, result, players } = new Game().state();
    return phase === 'ready' && result === null && players['player-1'].connected;
  });
  check('allMosaics', 'Every authored mosaic can be finished within its shot budget.', () =>
    LEVELS.every((_, level) => {
      const game = new Game();
      game.start(level);
      while (game.phase === 'playing') game.clear(bestStrike(game.board, game.colors));
      return game.state().result === 'win' && game.shots >= 0;
    }));
  check('chainScoring', 'A short gap triggers a bonus wave for a large cluster.', () => {
    const game = new Game();
    game.start();
    game.board.fill(null);
    for (const i of [0, 1, 2, 3, 5]) game.board[i] = 'T';
    game.remaining = 6;
    return game.clearCell(0) && game.cleared === 5 && game.combo === 2 &&
      game.score === 5 * RULES.cellPoints + RULES.chainBonus;
  });
  check('launcher', 'The launcher clears its matching color and spends a shot.', () => {
    const game = new Game();
    game.start();
    const before = game.shots;
    return !game.fire('?') && game.fire('P') && game.shots === before - 1 &&
      game.events[0].color === 'P';
  });
  check('emptyAndLoss', 'Empty taps are free and the last missed clear ends the stage.', () => {
    const game = new Game();
    game.start();
    game.shots = 1;
    return !game.clearCell(0) && game.shots === 1 && game.fire('P') &&
      game.state().result === 'loss' && !game.fire('B');
  });
  check('liveTick', 'Stats are passive and paused simulation leaves the tick unchanged.', () => {
    const game = new Game();
    game.step();
    game.start();
    game.step();
    game.stats();
    game.stats();
    game.phase = 'paused';
    game.step();
    return game.stats().tick === 1;
  });
  return checks;
}
