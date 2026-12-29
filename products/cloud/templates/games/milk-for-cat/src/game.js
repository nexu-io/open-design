import { LEVELS, TUNING } from './config.js';

export const adjacent = (a, b, size) =>
  Math.abs(a % size - b % size) + Math.abs(Math.floor(a / size) - Math.floor(b / size)) === 1;

export class Puzzle {
  constructor() {
    this.phase = 'ready';
    this.tick = 0;
    this.load(0);
  }

  load(index) {
    if (!Number.isInteger(index) || !LEVELS[index]) return false;
    this.index = index;
    this.level = LEVELS[index];
    this.routes = this.level.routes.map(() => []);
    this.endpoints = new Map();
    this.level.routes.forEach((route, pair) => {
      this.endpoints.set(route[0], pair);
      this.endpoints.set(route.at(-1), pair);
    });
    this.active = null;
    this.cursor = null;
    this.history = [];
    this.events = [];
    this.combo = 0;
    this.moves = 0;
    this.hints = 0;
    this.hint = null;
    return true;
  }

  start(index = this.index) {
    if (!this.load(index)) return false;
    this.phase = 'playing';
    return true;
  }

  title() {
    this.load(this.index);
    this.phase = 'ready';
    return true;
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  next() {
    return this.phase === 'win' && this.start(this.index + 1);
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (this.hint && (this.hint.remaining -= dt) <= 0) this.hint = null;
  }

  get connected() {
    return this.routes.reduce((sum, route, pair) => sum + Number(this.isComplete(route, pair)), 0);
  }

  get filled() {
    return this.endpoints.size + this.routes.reduce((sum, route) =>
      sum + route.filter(cell => !this.endpoints.has(cell)).length, 0);
  }

  get score() {
    const bonus = this.phase === 'win' ? this.level.size ** 2 * TUNING.clearBonusPerTile : 0;
    return this.connected * TUNING.pointsPerDelivery + bonus;
  }

  isValidCell(cell) {
    return Number.isInteger(cell) && cell >= 0 && cell < this.level.size ** 2;
  }

  isComplete(route, pair) {
    return route.length > 1 && this.endpoints.get(route.at(-1)) === pair;
  }

  remember() {
    this.history.push({ routes: this.routes.map(route => route.slice()), combo: this.combo });
    if (this.history.length > TUNING.undoLimit) this.history.shift();
  }

  begin(cell) {
    if (this.phase !== 'playing' || !this.isValidCell(cell)) return false;
    const pair = this.endpoints.get(cell) ?? this.routes.findIndex(route => route.includes(cell));
    if (pair < 0) return false;
    const route = this.routes[pair];
    const position = route.indexOf(cell);
    if (this.endpoints.has(cell) || position < route.length - 1) {
      if (route.length > 1 || route[0] !== cell) {
        this.remember();
        if (this.isComplete(route, pair)) this.combo = 0;
        this.routes[pair] = this.endpoints.has(cell) ? [cell] : route.slice(0, position + 1);
        this.hint = null;
      }
    }
    this.active = pair;
    this.cursor = cell;
    return true;
  }

  extend(cell) {
    if (this.phase !== 'playing' || this.active === null || !this.isValidCell(cell)) return false;
    const pair = this.active;
    const route = this.routes[pair];
    const last = route.at(-1);
    if (cell === last || !adjacent(last, cell, this.level.size)) return false;
    const position = route.indexOf(cell);
    if (position >= 0) {
      this.remember();
      route.length = position + 1;
      this.cursor = cell;
      this.hint = null;
      return true;
    }
    const target = this.endpoints.get(cell);
    if ((target !== undefined && target !== pair) || this.routes.some(other => other !== route && other.includes(cell))) {
      return false;
    }
    this.remember();
    route.push(cell);
    this.cursor = cell;
    this.moves++;
    this.hint = null;
    if (target === pair) {
      this.active = null;
      this.combo++;
      this.events.push({ type: 'delivery', cell, pair, combo: this.combo });
      if (this.connected === this.routes.length && this.filled === this.level.size ** 2) {
        this.phase = 'win';
        this.events.push({ type: 'win', cell, pair });
      }
    } else {
      this.events.push({ type: 'step', pair });
    }
    return true;
  }

  tap(cell) {
    if (this.extend(cell)) return true;
    if (this.active !== null && this.routes[this.active].at(-1) === cell) return true;
    return this.begin(cell);
  }

  undo() {
    if (this.phase !== 'playing' || !this.history.length) return false;
    const snapshot = this.history.pop();
    this.routes = snapshot.routes;
    this.combo = snapshot.combo;
    this.active = null;
    this.cursor = null;
    this.hint = null;
    return true;
  }

  reveal() {
    if (this.phase !== 'playing') return false;
    const mismatched = this.level.routes.findIndex((solution, pair) => {
      const route = this.routes[pair];
      return !this.isComplete(route, pair) || !solution.every(cell => route.includes(cell));
    });
    if (mismatched === -1) return false;
    this.hint = { pair: mismatched, remaining: TUNING.hintSeconds };
    this.hints++;
    return true;
  }

  stats() {
    return {
      tick: this.tick, score: this.score, level: this.index + 1, connected: this.connected,
      pairs: this.routes.length, filled: this.filled, tiles: this.level.size ** 2,
      moves: this.moves, combo: this.combo, hints: this.hints,
    };
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }
  function solve(game) {
    for (const route of game.level.routes) {
      game.begin(route[0]);
      for (const cell of route.slice(1)) {
        if (!game.extend(cell)) return false;
      }
    }
    return game.phase === 'win' && game.filled === game.level.size ** 2;
  }

  check('stage_layouts', 'All ten layouts cover each tile exactly once with adjacent steps.', () =>
    LEVELS.length === 10 && LEVELS.every(({ size, routes }) =>
      new Set(routes.flat()).size === size ** 2 && routes.flat().length === size ** 2 &&
      routes.every(route => route.length > 1 && route.every((cell, i) =>
        cell >= 0 && cell < size ** 2 && (!i || adjacent(route[i - 1], cell, size))))));
  check('campaign', 'All ten stages clear through gameplay and advance in order.', () => {
    const game = new Puzzle();
    game.start();
    return LEVELS.every((_, index) => game.index === index && solve(game) &&
      (index === LEVELS.length - 1 ? !game.next() : game.next()));
  });
  check('collision', 'A route rejects occupied cells, mismatched endpoints and diagonal steps.', () => {
    const game = new Puzzle();
    game.start();
    return game.begin(0) && !game.extend(4) && game.extend(1) && !game.extend(6) &&
      game.begin(4) && game.extend(5) && !game.extend(1) && game.routes[1].join() === '4,5';
  });
  check('full_board', 'Connecting every pair with gaps still requires the player to fill the board.', () => {
    const game = new Puzzle();
    game.start(1);
    const shortcuts = [[5, 6, 2], [1, 0, 4, 8, 12, 13], [9, 10, 11]];
    for (const [start, ...cells] of shortcuts) {
      if (!game.begin(start) || !cells.every(cell => game.extend(cell))) return false;
    }
    return game.connected === 3 && game.filled === 12 && game.phase === 'playing' && !game.next();
  });
  check('editing', 'Reverse routes, backtracking and undo restore prior tile ownership.', () => {
    const game = new Puzzle();
    game.start();
    return game.tap(3) && game.tap(2) && game.extend(1) && game.extend(2) &&
      game.undo() && game.routes[0].join() === '3,2,1' && game.begin(1) && game.extend(0) &&
      game.connected === 1;
  });
  check('timing', 'Tick advances on live updates and freezes during pause, win and stat reads.', () => {
    const game = new Puzzle();
    game.update(0.01);
    game.start();
    game.update(0.01);
    game.pause();
    game.update(0.01);
    const paused = game.stats().tick === 1 && game.stats().tick === 1;
    game.resume();
    game.update(0.01);
    solve(game);
    game.update(0.01);
    return paused && game.tick === 2;
  });
  check('restart_and_hint', 'A hint is temporary and restart clears routes, score and history.', () => {
    const game = new Puzzle();
    game.start(1);
    game.reveal();
    const hint = game.hint.pair === 0;
    game.update(TUNING.hintSeconds);
    const expired = !game.hint;
    game.tap(5);
    game.tap(6);
    game.start();
    return hint && expired && game.index === 1 && game.score === 0 && game.hints === 0 &&
      game.history.length === 0 && game.routes.every(route => !route.length);
  });
  return checks;
}
