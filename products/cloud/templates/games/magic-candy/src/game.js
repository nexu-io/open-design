import { CANDIES, GAME, LEVELS, MODES } from './config.js';

export function neighbors(a, b, size) {
  return Math.abs(a % size - b % size) + Math.abs(Math.floor(a / size) - Math.floor(b / size)) === 1;
}

export class CandyGame {
  constructor(onEvent = () => {}) {
    this.onEvent = onEvent;
    this.phase = 'ready';
    this.level = 0;
    this.mode = 'puzzle';
    this.tick = 0;
    this.bank = 0;
    this.resetBoard();
  }

  get stage() { return LEVELS[this.level]; }
  get score() { return this.bank + this.stageScore; }
  get linked() { return this.paths.reduce((count, path, pair) => count + Number(this.isLinked(path, pair)), 0); }
  get filled() { return this.owners.reduce((count, pair) => count + Number(pair >= 0), 0); }
  get timed() { return this.mode === 'rush'; }

  resetBoard() {
    const { size, routes, seconds } = this.stage;
    this.endpoints = new Int8Array(size * size).fill(-1);
    this.owners = new Int8Array(size * size).fill(-1);
    this.paths = routes.map((route, pair) => {
      this.endpoints[route[0]] = pair;
      this.endpoints[route.at(-1)] = pair;
      this.owners[route[0]] = pair;
      this.owners[route.at(-1)] = pair;
      return [];
    });
    this.active = -1;
    this.cursor = null;
    this.stageScore = 0;
    this.awarded = new Set();
    this.remaining = seconds;
    this.combo = 0;
    this.comboTime = 0;
  }

  selectLevel(level) {
    if (this.phase !== 'ready' || !Number.isInteger(level) || !LEVELS[level]) return false;
    this.level = level;
    this.resetBoard();
    return true;
  }

  selectMode(mode) {
    if (this.phase !== 'ready' || !Object.hasOwn(MODES, mode)) return false;
    this.mode = mode;
    return true;
  }

  start() {
    if (this.phase !== 'ready') return false;
    this.bank = 0;
    this.phase = 'playing';
    return this.restart();
  }

  restart() {
    if (this.phase === 'ready') return this.start();
    this.resetBoard();
    this.phase = 'playing';
    this.onEvent({ type: 'start' });
    return true;
  }

  nextLevel() {
    if (this.phase !== 'win' || this.level === LEVELS.length - 1) return false;
    this.bank += this.stageScore;
    this.level += 1;
    return this.restart();
  }

  title() {
    this.phase = 'ready';
    this.bank = 0;
    this.resetBoard();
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

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick += 1;
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;
    if (!this.timed) return;
    this.remaining = Math.max(0, this.remaining - dt);
    if (this.remaining === 0) this.finish('loss');
  }

  validCell(cell) {
    return Number.isInteger(cell) && cell >= 0 && cell < this.owners.length;
  }

  isLinked(path, pair) {
    return path.length > 1 && this.endpoints[path.at(-1)] === pair;
  }

  trim(pair, length) {
    const path = this.paths[pair];
    if (this.isLinked(path, pair) && length < path.length) {
      this.combo = 0;
      this.comboTime = 0;
    }
    for (const cell of path.splice(length)) this.owners[cell] = this.endpoints[cell];
  }

  selectCell(cell) {
    if (this.phase !== 'playing' || !this.validCell(cell)) return false;
    const pair = this.owners[cell];
    if (pair < 0) return false;
    const path = this.paths[pair];
    const fromEndpoint = this.endpoints[cell] >= 0;
    this.trim(pair, fromEndpoint ? 0 : path.indexOf(cell) + 1);
    if (fromEndpoint) path.push(cell);
    this.active = pair;
    this.cursor = cell;
    this.onEvent({ type: 'pick', pair, cell });
    return true;
  }

  extend(cell) {
    if (this.phase !== 'playing' || this.active < 0 || !this.validCell(cell)) return false;
    const pair = this.active;
    const path = this.paths[pair];
    if (!neighbors(path.at(-1), cell, this.stage.size)) return false;
    const earlier = path.indexOf(cell);
    if (earlier >= 0) {
      this.trim(pair, earlier + 1);
      this.cursor = cell;
      return true;
    }
    if (this.owners[cell] !== -1 && this.endpoints[cell] !== pair) return false;
    path.push(cell);
    this.owners[cell] = pair;
    this.cursor = cell;
    if (this.endpoints[cell] !== pair) {
      this.onEvent({ type: 'step', pair, cell, length: path.length });
      return true;
    }
    this.active = -1;
    let points = 0;
    if (!this.awarded.has(pair)) {
      this.awarded.add(pair);
      this.combo += 1;
      this.comboTime = GAME.comboSeconds;
      points = GAME.pairPoints + (this.combo - 1) * GAME.comboPoints;
      this.stageScore += points;
    }
    this.onEvent({ type: 'link', pair, cell, points, combo: this.combo });
    if (this.linked === this.paths.length && this.filled === this.owners.length) {
      this.stageScore += GAME.stagePoints + (this.timed ? Math.ceil(this.remaining) * 10 : 0);
      this.finish('win');
    }
    return true;
  }

  finish(phase) {
    this.phase = phase;
    this.active = -1;
    this.onEvent({ type: phase });
  }
}

export function runSelfTests() {
  const fresh = (mode = 'puzzle') => {
    const game = new CandyGame();
    game.selectMode(mode);
    game.start();
    return game;
  };
  const draw = (game, route) => {
    const [first, ...steps] = route;
    return game.selectCell(first) && steps.every((cell) => game.extend(cell));
  };
  const checks = [
    ['Handcrafted solutions', () => LEVELS.every(({ routes, size }, index) => {
      const cells = routes.flat();
      const game = new CandyGame();
      game.selectLevel(index);
      game.start();
      return routes.length <= CANDIES.length && routes.every((route) => route.length >= 2
        && route.every((cell, step) => game.validCell(cell) && (!step || neighbors(route[step - 1], cell, size))))
        && new Set(cells).size === size ** 2 && cells.length === size ** 2
        && routes.every((route) => draw(game, route)) && game.phase === 'win';
    }), 'All ten authored solutions cover their board and clear in simulation.'],
    ['Crossing and diagonal guards', () => {
      const game = fresh();
      return game.selectCell(0) && !game.extend(3) && !game.extend(4) && game.cursor === 0
        && draw(game, game.stage.routes[2]) && game.selectCell(2) && !game.extend(5) && game.extend(1);
    }, 'Rejects foreign endpoints, occupied tiles, and diagonals.'],
    ['Undo and re-route', () => {
      const game = fresh();
      const route = game.stage.routes[0];
      return game.selectCell(0) && game.extend(1) && game.extend(0) && game.owners[1] === -1
        && draw(game, route) && game.selectCell(2) && game.linked === 0 && game.owners[1] === -1;
    }, 'Backtracking frees cells and a finished pair can be edited from either end.'],
    ['Full-board objective', () => {
      const game = new CandyGame();
      game.selectLevel(1);
      game.start();
      const routes = game.stage.routes.map((route, pair) => pair === 2 ? [route[0], route.at(-1)] : route);
      return routes.every((route) => draw(game, route)) && game.linked === routes.length
        && game.phase === 'playing' && game.filled < game.owners.length;
    }, 'Linking every pair still requires covering the whole board.'],
    ['Pause and rush timeout', () => {
      const game = fresh('rush');
      game.update(0.25);
      const time = game.remaining;
      game.pause();
      game.update(1);
      if (game.tick !== 1 || game.remaining !== time || game.selectCell(0) || !game.resume()) return false;
      game.update(time);
      return game.phase === 'loss' && game.tick === 2;
    }, 'Only live updates change the clock and tick. Rush can end in loss.'],
    ['Scoring and progression', () => {
      const game = fresh();
      const [route] = game.stage.routes;
      draw(game, route);
      draw(game, route);
      if (game.score !== GAME.pairPoints || !game.stage.routes.slice(1).every((path) => draw(game, path))) return false;
      const total = game.score;
      return game.phase === 'win' && game.nextLevel() && game.level === 1
        && game.score === total && game.restart() && game.score === total && game.linked === 0;
    }, 'Pairs score once per attempt. Advancing banks the score and retry preserves it.'],
  ];
  return Object.fromEntries(checks.map(([name, test, detail]) => {
    try { return [name, { pass: Boolean(test()), detail }]; }
    catch (error) { return [name, { pass: false, detail: error.message }]; }
  }));
}
