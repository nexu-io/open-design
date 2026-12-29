import { LEVELS, SIZE, TIMING, POINTS, BOOSTERS } from './config.js';

const COUNT = SIZE * SIZE;
export const rowOf = cell => Math.floor(cell / SIZE);
export const colOf = cell => cell % SIZE;
const valid = cell => Number.isInteger(cell) && cell >= 0 && cell < COUNT;
export const adjacent = (a, b) => valid(a) && valid(b)
  && Math.abs(rowOf(a) - rowOf(b)) + Math.abs(colOf(a) - colOf(b)) === 1;

function shuffleSeed(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function exchange(board, a, b) {
  [board[a], board[b]] = [board[b], board[a]];
}

export function findRuns(board) {
  const runs = [];
  for (const axis of ['row', 'column']) {
    for (let line = 0; line < SIZE; line++) {
      let cells = [];
      let color;
      for (let step = 0; step <= SIZE; step++) {
        const cell = axis === 'row' ? line * SIZE + step : step * SIZE + line;
        const gem = step < SIZE ? board[cell] : null;
        const next = gem?.boost === 'prism' ? undefined : gem?.color;
        if (next !== color || next === undefined) {
          if (cells.length >= 3) runs.push({ axis, cells });
          cells = [];
          color = next;
        }
        if (next !== undefined) cells.push(cell);
      }
    }
  }
  return runs;
}

function groupRuns(runs) {
  const groups = [];
  for (const run of runs) {
    const group = { runs: [run], cells: new Set(run.cells) };
    for (let index = groups.length - 1; index >= 0; index--) {
      const previous = groups[index];
      if (!run.cells.some(cell => previous.cells.has(cell))) continue;
      group.runs.push(...previous.runs);
      for (const cell of previous.cells) group.cells.add(cell);
      groups.splice(index, 1);
    }
    groups.push(group);
  }
  return groups;
}

function inBlast(board, cell, target, boost, color) {
  if (boost === 'prism') return color === -1 || board[target]?.color === color;
  const rows = Math.abs(rowOf(cell) - rowOf(target));
  const cols = Math.abs(colOf(cell) - colOf(target));
  return (boost === 'row' && !rows) || (boost === 'column' && !cols)
    || (boost === 'burst' && rows <= 1 && cols <= 1);
}

function swappedBoosters(board, a, b) {
  const first = board[a];
  const second = board[b];
  const triggers = new Map();
  const doublePrism = first.boost === 'prism' && second.boost === 'prism';
  if (first.boost) triggers.set(a, doublePrism ? -1 : second.color);
  if (second.boost) triggers.set(b, doublePrism ? -1 : first.color);
  return triggers;
}

function findMove(board, seals) {
  let best = null;
  let value = -1;
  for (let cell = 0; cell < COUNT; cell++) {
    for (const other of [cell + 1, cell + SIZE]) {
      if (!adjacent(cell, other)) continue;
      exchange(board, cell, other);
      const runs = findRuns(board);
      const cells = new Set(runs.flatMap(run => run.cells));
      for (const [trigger, color] of swappedBoosters(board, cell, other)) {
        cells.add(trigger);
        for (let target = 0; target < COUNT; target++) {
          if (inBlast(board, trigger, target, board[trigger].boost, color)) cells.add(target);
        }
      }
      exchange(board, cell, other);
      if (!cells.size) continue;
      const rating = [...cells].reduce((sum, hit) => sum + (seals?.[hit] ? 20 : 1), 0);
      if (rating > value) {
        value = rating;
        best = [cell, other];
      }
      if (!seals) return best;
    }
  }
  return best;
}

export class Game {
  constructor(emit = () => {}) {
    this.emit = emit;
    this.load(0);
  }

  load(index, phase = 'title') {
    this.index = index;
    this.level = LEVELS[index];
    this.random = shuffleSeed(this.level.seed);
    this.seals = this.level.map.join('').split('').map(mark => Number(mark) || 0);
    this.remaining = this.seals.filter(Boolean).length;
    this.moves = this.level.moves;
    this.score = this.tick = this.combo = this.bestCombo = this.boosters = this.idle = 0;
    this.selected = this.hint = this.animation = null;
    this.phase = phase;
    this.board = this.freshBoard();
    this.emit('reset');
  }

  gem() {
    return { color: Math.floor(this.random() * this.level.colors), boost: null };
  }

  freshBoard(boosts = []) {
    let board;
    do {
      board = [];
      for (let cell = 0; cell < COUNT; cell++) {
        let gem;
        do {
          gem = this.gem();
        } while (
          (colOf(cell) > 1 && board[cell - 1].color === gem.color && board[cell - 2].color === gem.color)
          || (rowOf(cell) > 1 && board[cell - SIZE].color === gem.color && board[cell - SIZE * 2].color === gem.color)
        );
        board.push(gem);
      }
      for (const [cell, boost] of boosts) board[cell].boost = boost;
    } while (!findMove(board));
    return board;
  }

  get canMove() {
    return this.phase === 'playing' && !this.animation;
  }

  select(cell) {
    if (!this.canMove || !valid(cell)) return false;
    if (adjacent(this.selected, cell)) return this.swap(this.selected, cell);
    this.selected = this.selected === cell ? null : cell;
    this.idle = 0;
    this.hint = null;
    this.emit('select');
    return true;
  }

  showHint() {
    if (!this.canMove) return false;
    this.hint = findMove(this.board, this.seals);
    return Boolean(this.hint);
  }

  animate(kind, time, data = {}) {
    this.animation = { kind, time, elapsed: 0, ...data };
  }

  swap(a, b) {
    if (!this.canMove || !adjacent(a, b)) return false;
    this.selected = this.hint = null;
    this.idle = 0;
    this.animate('swap', TIMING.swap, { a, b });
    this.emit('swap');
    return true;
  }

  activate(cell) {
    if (!this.canMove || !valid(cell) || !this.board[cell].boost) return false;
    this.selected = this.hint = null;
    this.idle = 0;
    this.moves--;
    this.combo = 0;
    this.clear([], new Map([[cell, this.board[cell].color]]));
    return true;
  }

  clear(runs, triggers = new Map(), preferred = []) {
    this.combo++;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const hits = new Set(triggers.keys());
    const creations = new Map();
    for (const group of groupRuns(runs)) {
      for (const cell of group.cells) hits.add(cell);
      const long = group.runs.find(run => run.cells.length >= 5);
      const crossing = group.runs.length > 1;
      const four = group.runs.find(run => run.cells.length === 4);
      if (!long && !crossing && !four) continue;
      const cross = crossing && group.runs[0].cells.find(cell =>
        group.runs.some(run => run.axis !== group.runs[0].axis && run.cells.includes(cell)));
      const candidates = long?.cells ?? (crossing ? [cross, ...group.cells] : four.cells);
      const cell = [...preferred.filter(item => candidates.includes(item)), ...candidates]
        .find(item => valid(item) && !this.board[item].boost);
      if (cell === undefined) continue;
      creations.set(cell, long ? 'prism' : crossing ? 'burst' : four.axis);
    }

    const beams = [];
    // Set iteration also visits gems added by a booster, so chained boosters fire once.
    for (const cell of hits) {
      const gem = this.board[cell];
      if (!gem?.boost) continue;
      const { boost } = gem;
      beams.push({ cell, boost, color: gem.color });
      const color = triggers.get(cell) ?? gem.color;
      for (let target = 0; target < COUNT; target++) {
        if (inBlast(this.board, cell, target, boost, color)) hits.add(target);
      }
    }

    let earned = hits.size * POINTS.gem * this.combo;
    const broken = [];
    const gems = [];
    for (const cell of hits) {
      gems.push({ cell, color: this.board[cell].color });
      if (this.seals[cell] && --this.seals[cell] === 0) {
        this.remaining--;
        broken.push(cell);
        earned += POINTS.seal;
      }
    }
    this.score += earned;
    this.boosters += beams.length;
    this.animate('clear', TIMING.clear, { hits, creations });
    this.emit('clear', { gems, beams, broken, earned, combo: this.combo, creations });
  }

  fall({ hits, creations }) {
    for (const cell of hits) {
      this.board[cell] = creations.has(cell)
        ? { ...this.board[cell], boost: creations.get(cell) }
        : null;
    }
    const origins = new Map();
    for (let col = 0; col < SIZE; col++) {
      let target = SIZE - 1;
      for (let row = SIZE - 1; row >= 0; row--) {
        const from = row * SIZE + col;
        if (!this.board[from]) continue;
        const to = target * SIZE + col;
        this.board[to] = this.board[from];
        if (to !== from) origins.set(to, row);
        target--;
      }
      const missing = target + 1;
      for (; target >= 0; target--) {
        const to = target * SIZE + col;
        this.board[to] = this.gem();
        origins.set(to, target - missing);
      }
    }
    this.animate('fall', TIMING.fall, { origins });
  }

  finish(animation) {
    const { kind, a, b } = animation;
    if (kind === 'swap') {
      exchange(this.board, a, b);
      const triggers = swappedBoosters(this.board, a, b);
      const runs = findRuns(this.board);
      if (!runs.length && !triggers.size) {
        this.animate('return', TIMING.swap, { a, b });
        this.emit('reject');
        return;
      }
      this.moves--;
      this.combo = 0;
      this.clear(runs, triggers, [b, a]);
    } else if (kind === 'return') {
      exchange(this.board, a, b);
    } else if (kind === 'clear') {
      this.fall(animation);
    } else if (kind === 'fall') {
      const runs = findRuns(this.board);
      if (runs.length) {
        this.clear(runs);
      } else if (!this.remaining || !this.moves) {
        this.phase = this.remaining ? 'gameover' : 'victory';
        this.emit(this.phase);
      } else if (!findMove(this.board)) {
        const boosts = this.board.flatMap((gem, cell) => gem.boost ? [[cell, gem.boost]] : []);
        this.board = this.freshBoard(boosts);
        this.animate('shuffle', 0.4);
        this.emit('shuffle');
      }
    }
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (this.animation) {
      this.animation.elapsed += dt;
      if (this.animation.elapsed >= this.animation.time) {
        const finished = this.animation;
        this.animation = null;
        this.finish(finished);
      }
      return;
    }
    this.idle += dt;
    if (!this.hint && this.idle >= TIMING.hint) this.showHint();
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, test, detail) {
    try { checks[name] = { pass: Boolean(test()), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  }
  const start = () => { const game = new Game(); game.load(0, 'playing'); return game; };
  const settle = game => {
    for (let frame = 0; game.animation && frame < 1000; frame++) game.update(1 / 30);
    return !game.animation;
  };
  const plain = color => ({ color, boost: null });

  check('Ten playable stages', () => LEVELS.every((level, index) => {
    const game = start();
    game.load(index);
    return game.board.length === COUNT && game.seals.length === COUNT && game.remaining > 0
      && !findRuns(game.board).length && findMove(game.board);
  }), 'Every expedition opens on a stable board with a legal move.');
  check('Rejects invalid swaps', () => {
    const game = start();
    const original = JSON.stringify(game.board);
    const moves = game.moves;
    const hint = findMove(game.board);
    if (game.swap(0, 2)) return false;
    for (let cell = 0; cell < COUNT - 1; cell++) {
      if (!adjacent(cell, cell + 1)) continue;
      if (hint[0] === cell && hint[1] === cell + 1) continue;
      exchange(game.board, cell, cell + 1);
      const matched = findRuns(game.board).length;
      exchange(game.board, cell, cell + 1);
      if (matched) continue;
      return game.swap(cell, cell + 1) && settle(game) && game.moves === moves
        && JSON.stringify(game.board) === original;
    }
    return false;
  }, 'Distant swaps are rejected and a non-match returns without spending a move.');
  check('Scores and settles', () => {
    const game = start();
    const moves = game.moves;
    return game.swap(...findMove(game.board)) && settle(game) && game.moves === moves - 1
      && game.score > 0 && game.board.every(Boolean) && !findRuns(game.board).length;
  }, 'A match costs one move, scores, refills and resolves all cascades.');
  check('Creates all boosters', () => {
    const game = start();
    const forms = [
      [[8, 9, 10, 11], 'row'], [[2, 10, 18, 26], 'column'],
      [[8, 9, 10, 11, 12], 'prism'], [[8, 9, 10, 1, 17], 'burst'],
    ];
    return forms.every(([cells, expected]) => {
      game.board = Array.from({ length: COUNT }, (_, cell) => plain((rowOf(cell) + colOf(cell)) % 5));
      for (const cell of cells) game.board[cell] = plain(5);
      game.clear(findRuns(game.board), new Map(), [cells[1]]);
      return game.animation.creations.get(cells[1]) === expected && BOOSTERS[expected];
    });
  }, 'Lines of four, lines of five and crossings create beams, prisms and novas.');
  check('Chains boosters and chips seals', () => {
    const game = start();
    game.board[0].boost = 'row';
    game.board[3].boost = 'column';
    game.seals[3] = 2;
    game.seals[SIZE + 3] = 1;
    const moves = game.moves;
    return game.activate(0) && game.boosters === 2 && game.seals[3] === 1
      && game.seals[SIZE + 3] === 0 && game.moves === moves - 1;
  }, 'A beam triggers other boosters and removes one layer from each seal it hits.');
  check('Resolves victory and loss', () => {
    return [true, false].every(winning => {
      const game = start();
      const [a, b] = findMove(game.board);
      exchange(game.board, a, b);
      const hit = findRuns(game.board)[0].cells[0];
      exchange(game.board, a, b);
      game.seals.fill(winning ? 0 : 2);
      if (winning) game.seals[hit] = 1;
      game.remaining = winning ? 1 : COUNT;
      game.moves = 1;
      game.swap(a, b);
      return settle(game) && game.phase === (winning ? 'victory' : 'gameover');
    });
  }, 'The final move resolves fully before the result is decided.');
  check('Ticks only while playing', () => {
    const game = new Game();
    game.update(1 / 60);
    if (game.tick !== 0) return false;
    game.load(0, 'playing');
    game.update(1 / 60);
    game.phase = 'paused';
    game.update(1 / 60);
    return game.tick === 1;
  }, 'Ready and paused updates leave the live simulation counter unchanged.');
  return checks;
}
