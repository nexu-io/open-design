import { STAGES, TUNING } from './config.js';

const same = (a, b) => a && b && a.x === b.x && a.y === b.y;
const grid = rows => rows.map(row => Array.from(row, cell => cell === '#' ? 0 : null));

function occupied(board) {
  const cells = [];
  board.forEach((row, y) => row.forEach((type, x) => {
    if (type !== null) cells.push({ x, y, type });
  }));
  return cells;
}

// Coordinates one cell beyond the board form a playable perimeter.
export function findPath(board, a, b) {
  if (same(a, b)) return null;

  function open(from, to) {
    const dx = Math.sign(to.x - from.x);
    const dy = Math.sign(to.y - from.y);
    for (let x = from.x + dx, y = from.y + dy; dx || dy; x += dx, y += dy) {
      const end = x === to.x && y === to.y;
      if (!(end && same(to, b)) && board[y]?.[x] != null) return false;
      if (end) break;
    }
    return true;
  }

  if ((a.x === b.x || a.y === b.y) && open(a, b)) return [a, b];
  // A direct path was blocked, so the remaining candidates must actually turn.
  for (const corner of [{ x: a.x, y: b.y }, { x: b.x, y: a.y }]) {
    if (!same(a, corner) && !same(b, corner) && open(a, corner) && open(corner, b)) return [a, corner, b];
  }

  let best = null;
  let distance = Infinity;
  function consider(p, q, length) {
    if (length >= distance || !open(a, p) || !open(p, q) || !open(q, b)) return;
    distance = length;
    best = [a, p, q, b];
  }
  if (a.x !== b.x) {
    for (let y = -1; y <= board.length; y++) {
      if (y === a.y || y === b.y) continue;
      consider({ x: a.x, y }, { x: b.x, y }, Math.abs(a.y - y) + Math.abs(b.y - y) + Math.abs(a.x - b.x));
    }
  }
  if (a.y !== b.y) {
    for (let x = -1; x <= board[0].length; x++) {
      if (x === a.x || x === b.x) continue;
      consider({ x, y: a.y }, { x, y: b.y }, Math.abs(a.x - x) + Math.abs(b.x - x) + Math.abs(a.y - b.y));
    }
  }
  return best;
}

export function findMatch(board) {
  const seen = new Map();
  for (const cell of occupied(board)) {
    const others = seen.get(cell.type) ?? [];
    for (const candidate of others) {
      if (findPath(board, candidate, cell)) return [candidate, cell];
    }
    others.push(cell);
    seen.set(cell.type, others);
  }
  return null;
}

function shuffle(items, random) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function deal(board, types, random) {
  const pending = board.map(row => row.slice());
  const solution = [];
  // Assign species in a legal removal order, so every deal has a complete solution.
  for (const type of shuffle(types, random)) {
    const cells = occupied(pending);
    let a;
    let b;
    for (let attempt = 0; attempt < 22; attempt++) {
      const first = cells[Math.floor(random() * cells.length)];
      const second = cells[Math.floor(random() * cells.length)];
      if (findPath(pending, first, second)) {
        [a, b] = [first, second];
        break;
      }
    }
    if (!a) {
      // Two column tops can always connect above the board. In one column, use
      // consecutive occupied cells, which have only open water between them.
      a = cells[0];
      b = cells.find(cell => cell.x !== a.x) ?? cells[1];
    }
    pending[a.y][a.x] = pending[b.y][b.x] = null;
    board[a.y][a.x] = board[b.y][b.x] = type;
    solution.push([a, b]);
  }
  return solution;
}

export class Game {
  constructor(emit = () => {}, random = Math.random) {
    this.emit = emit;
    this.random = random;
    this.phase = 'title';
    this.stage = 0;
    this.mode = 'timed';
    this.score = this.pairs = this.total = this.tick = this.elapsed = this.combo = 0;
    this.remaining = STAGES[0].seconds;
    this.board = [];
    this.selected = null;
  }

  start(stage = this.stage, mode = this.mode) {
    if (!Number.isInteger(stage) || !STAGES[stage] || !['timed', 'relaxed'].includes(mode)) return false;
    this.stage = stage;
    this.mode = mode;
    const level = STAGES[stage];
    this.board = grid(level.rows);
    this.total = occupied(this.board).length / 2;
    deal(this.board, Array.from({ length: this.total }, (_, i) => i % level.species), this.random);
    this.phase = 'playing';
    this.remaining = level.seconds;
    this.selected = null;
    this.score = this.pairs = this.combo = this.tick = this.elapsed = 0;
    this.lastMatch = -Infinity;
    this.emit({ type: 'start' });
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.elapsed += dt;
    if (this.elapsed - this.lastMatch > TUNING.comboWindow) this.combo = 0;
    if (this.mode === 'timed') {
      this.remaining = Math.max(0, this.remaining - dt);
      if (!this.remaining) {
        this.phase = 'gameover';
        this.emit({ type: 'loss' });
      }
    }
  }

  tap(x, y) {
    if (this.phase !== 'playing' || !Number.isInteger(x) || !Number.isInteger(y)) return false;
    const type = this.board[y]?.[x];
    if (type == null) return false;
    const cell = { x, y };
    const previous = this.selected;
    if (same(previous, cell)) {
      this.selected = null;
      return true;
    }
    this.selected = cell;
    if (!previous) {
      this.emit({ type: 'select', cell });
      return true;
    }
    const path = this.board[previous.y][previous.x] === type && findPath(this.board, previous, cell);
    if (!path) {
      this.combo = 0;
      this.emit({ type: 'miss', cells: [previous, cell] });
      return true;
    }

    this.selected = null;
    this.board[y][x] = this.board[previous.y][previous.x] = null;
    this.combo = Math.min(TUNING.comboCap, this.combo + 1);
    this.lastMatch = this.elapsed;
    const points = TUNING.matchPoints + (this.combo - 1) * TUNING.comboStep;
    this.score += points;
    this.pairs++;
    this.emit({ type: 'match', path, species: type, points, combo: this.combo });
    if (this.pairs === this.total) {
      this.phase = 'victory';
      this.emit({ type: 'win' });
    } else if (!findMatch(this.board)) {
      this.reshuffle(true);
    }
    return true;
  }

  hint() {
    if (this.phase !== 'playing') return false;
    const cells = findMatch(this.board);
    if (!cells) return false;
    this.selected = null;
    this.combo = 0;
    this.score = Math.max(0, this.score - TUNING.hintCost);
    this.emit({ type: 'hint', cells });
    return true;
  }

  reshuffle(automatic = false) {
    if (this.phase !== 'playing') return false;
    const types = new Map();
    for (const { type } of occupied(this.board)) types.set(type, (types.get(type) ?? 0) + 1);
    const pairs = [];
    for (const [type, count] of types) {
      for (let i = 0; i < count / 2; i++) pairs.push(type);
    }
    deal(this.board, pairs, this.random);
    this.selected = null;
    this.combo = 0;
    if (!automatic) this.score = Math.max(0, this.score - TUNING.shuffleCost);
    this.emit({ type: 'shuffle', automatic });
    return true;
  }

  action(name, data = {}) {
    switch (name) {
      case 'start': return this.start(data.stage ?? this.stage, data.mode ?? this.mode);
      case 'restart': return this.start();
      case 'select_stage':
        if (this.phase !== 'title' || !Number.isInteger(data.stage) || !STAGES[data.stage]) return false;
        this.stage = data.stage;
        return true;
      case 'set_mode':
        if (this.phase !== 'title' || !['timed', 'relaxed'].includes(data.mode)) return false;
        this.mode = data.mode;
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        return this.phase === 'victory' && this.start(this.stage + 1);
      case 'menu':
        this.phase = 'title';
        this.selected = null;
        return true;
      case 'tap': return this.tap(data.x ?? data.col, data.y ?? data.row);
      case 'hint': return this.hint();
      case 'shuffle': return this.reshuffle();
      default: return false;
    }
  }
}

export function runSelfTests() {
  const a = { x: 0, y: 0 };
  const b = { x: 2, y: 0 };
  const tests = {};
  function check(name, pass, detail) {
    tests[name] = { pass: Boolean(pass), detail };
  }
  check('straight_link', findPath([[0, null, 0]], a, b)?.length === 2, 'An open row connects directly.');
  check('outside_link', findPath([[0, 1, 0]], a, b)?.length === 4, 'A blocked row can connect around the outer edge in two turns.');
  const wall = [[1,1,1,1],[1,0,1,1],[1,1,0,1],[1,1,1,1]];
  check('blocked_link', !findPath(wall, { x: 1, y: 1 }, { x: 2, y: 2 }), 'Occupied tiles block enclosed endpoints.');
  check('corner_link', findPath([[0, null], [1, 0]], a, { x: 1, y: 1 })?.length === 3, 'An open corner can connect diagonally placed fish.');
  let seed = 135;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const solvable = STAGES.every(level => {
    const board = grid(level.rows);
    const count = occupied(board).length;
    if (count % 2 || level.rows.some(row => row.length !== board[0].length)) return false;
    const solution = deal(board, Array.from({ length: count / 2 }, (_, i) => i % level.species), random);
    return solution.every(([first, second]) => {
      if (board[first.y][first.x] !== board[second.y][second.x] || !findPath(board, first, second)) return false;
      board[first.y][first.x] = board[second.y][second.x] = null;
      return true;
    }) && !occupied(board).length;
  });
  check('all_stages_solvable', solvable, 'Every authored layout clears in its generated solution order.');
  const game = new Game(undefined, random);
  game.start();
  game.action('pause');
  game.update(10);
  const paused = game.tick === 0 && game.elapsed === 0;
  game.action('resume');
  game.update(0.05);
  while (game.phase === 'playing' && game.pairs < game.total) {
    const pair = findMatch(game.board);
    if (!pair) break;
    for (const cell of pair) game.tap(cell.x, cell.y);
  }
  check('simulation_and_win', paused && game.tick === 1 && game.phase === 'victory' && game.score > 0 && game.action('next_level') && game.stage === 1, 'Updates pause, matching earns points, and victory unlocks the next dive.');
  game.remaining = 0.01;
  game.update(0.05);
  const lost = game.phase === 'gameover';
  game.start(0, 'relaxed');
  game.update(500);
  check('timed_and_relaxed', lost && game.phase === 'playing' && game.tick === 1, 'Timed mode runs out of air while relaxed mode keeps playing.');
  return tests;
}
