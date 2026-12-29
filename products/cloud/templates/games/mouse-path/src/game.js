import { adjacent, LEVELS, PALETTES, RULES } from './config.js';

export class MousePath {
  constructor(emit = () => {}) {
    this.emit = emit;
    this.tick = 0;
    this.levelIndex = 0;
    this.phase = 'ready';
    this.resetBoard();
  }

  get level() { return LEVELS[this.levelIndex]; }

  resetBoard() {
    this.routes = this.level.pairs.map(() => []);
    this.terminals = new Map();
    this.level.pairs.forEach((pair, id) => pair.forEach(cell => this.terminals.set(cell, id)));
    this.history = [];
    this.active = -1;
    this.position = this.level.pairs[0][0];
    this.combo = 0;
    this.moves = 0;
    this.elapsed = 0;
    this.savedGesture = false;
    this.measure();
  }

  measure() {
    this.owners = new Int8Array(this.level.size ** 2).fill(-1);
    for (const [cell, id] of this.terminals) this.owners[cell] = id;
    this.routes.forEach((route, id) => route.forEach(cell => { this.owners[cell] = id; }));
    this.filled = this.owners.reduce((count, id) => count + Number(id >= 0), 0);
    this.linked = this.routes.reduce((count, route, id) => count + Number(this.complete(id)), 0);
    this.score = this.linked * RULES.routePoints + (this.filled - this.terminals.size) * RULES.cellPoints;
    if (this.linked === this.routes.length && this.filled === this.owners.length) {
      this.score += RULES.clearBonus;
    }
  }

  complete(id) {
    const path = this.routes[id];
    return path.length > 1 && this.level.pairs[id].includes(path.at(-1));
  }

  remember() {
    if (this.savedGesture) return;
    this.savedGesture = true;
    this.history.push({
      routes: this.routes.map(route => route.slice()),
      active: this.active, position: this.position, combo: this.combo, moves: this.moves,
    });
  }

  setRoute(id, route) {
    this.remember();
    const linked = this.complete(id);
    this.routes[id] = route;
    this.active = id;
    this.position = route.at(-1);
    this.moves++;
    this.measure();
    this.emit('step', { id, cell: this.position, length: route.length });
    if (this.complete(id)) {
      this.active = -1;
      if (!linked) {
        this.combo++;
        this.emit('link', { id, cell: this.position, combo: this.combo });
      }
    } else if (linked) {
      this.combo = 0;
    }
    if (this.linked === this.routes.length && this.filled === this.owners.length) {
      this.phase = 'win';
      this.emit('win', { cell: this.position });
    }
    return true;
  }

  validCell(cell) {
    return Number.isInteger(cell) && cell >= 0 && cell < this.owners.length;
  }

  begin(cell) {
    if (this.phase !== 'playing' || !this.validCell(cell)) return false;
    this.savedGesture = false;
    const id = this.owners[cell];
    if (this.active >= 0 && id === this.active) {
      const path = this.routes[id];
      const previous = path.indexOf(cell);
      if (previous >= 0) return cell === this.position || this.setRoute(id, path.slice(0, previous + 1));
      if (adjacent(this.position, cell, this.level.size)) return this.trace(cell);
    }
    if (this.active >= 0 && id === -1) return this.trace(cell);
    if (id < 0 || (this.active >= 0 && !this.terminals.has(cell))) return false;

    const previous = this.routes[id];
    let route = [cell];
    if (!this.terminals.has(cell)) {
      route = previous.slice(0, previous.indexOf(cell) + 1);
    }
    return this.setRoute(id, route);
  }

  trace(cell) {
    if (this.phase !== 'playing' || this.active < 0 || !this.validCell(cell)) return false;
    const id = this.active;
    const path = this.routes[id];
    const last = path.at(-1);
    if (last === cell) return true;
    if (!adjacent(last, cell, this.level.size) || (this.owners[cell] >= 0 && this.owners[cell] !== id)) {
      return false;
    }
    const previous = path.indexOf(cell);
    return this.setRoute(id, previous >= 0 ? path.slice(0, previous + 1) : [...path, cell]);
  }

  undo() {
    if (this.phase !== 'playing' || this.history.length === 0) return false;
    Object.assign(this, this.history.pop());
    this.savedGesture = false;
    this.measure();
    this.emit('undo');
    return true;
  }

  load(index, phase) {
    if (!Number.isInteger(index) || index < 0 || index >= LEVELS.length) return false;
    this.levelIndex = index;
    this.phase = phase;
    this.resetBoard();
    this.emit('load');
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.elapsed += Math.min(dt, RULES.maxFrameSeconds);
  }

  getState() {
    const size = this.level.size;
    return {
      selfId: 'player-1',
      players: {
        'player-1': { connected: true, x: this.position % size, z: Math.floor(this.position / size) },
      },
      phase: this.phase,
      result: this.phase === 'win' || this.phase === 'loss' ? this.phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.levelIndex + 1, tick: this.tick, moves: this.moves,
      routes: this.linked, totalRoutes: this.routes.length, filled: this.filled,
      totalCells: this.owners.length, elapsed: this.elapsed, combo: this.combo,
    };
  }

  // Grid coordinates are zero-based. Bridge callers may also supply a flat cell index.
  action(input) {
    const action = typeof input === 'string' ? { type: input } : input ?? {};
    const { type, cell = -1, x, z, level } = action;
    const size = this.level.size;
    const hasCoordinates = Number.isInteger(x) && Number.isInteger(z) && x >= 0 && z >= 0 && x < size && z < size;
    const target = hasCoordinates ? z * size + x : cell;
    switch (type) {
      case 'start': return this.load(level === undefined ? this.levelIndex : level - 1, 'playing');
      case 'restart': return this.load(this.levelIndex, 'playing');
      case 'home': return this.load(this.levelIndex, 'ready');
      case 'select_stage': return this.phase === 'ready' && this.load(level - 1, 'ready');
      case 'next_level': return this.load(this.levelIndex + 1, 'playing');
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'begin_path': return this.begin(target);
      case 'trace': return this.trace(target);
      case 'end_path':
        if (this.phase !== 'playing') return false;
        this.active = -1;
        this.savedGesture = false;
        return true;
      case 'undo': return this.undo();
      default: return false;
    }
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, verify) {
    try {
      checks[name] = { pass: Boolean(verify()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }
  function draw(game, path) {
    return game.begin(path[0]) && path.slice(1).every(cell => game.trace(cell));
  }
  const start = () => {
    const game = new MousePath();
    game.action('start');
    return game;
  };

  check('stageLayouts', 'All ten solutions use every cell once and only take orthogonal steps.', () =>
    LEVELS.length === 10 && LEVELS.every(({ solution, size }) =>
      solution.length <= PALETTES.length && new Set(solution.flat()).size === size ** 2 &&
      solution.every(path => path.length > 1 && path.every((cell, i) =>
        cell >= 0 && cell < size ** 2 && (i === 0 || adjacent(path[i - 1], cell, size))))));
  check('allStagesClear', 'Every authored route wins through the public gameplay rules.', () =>
    LEVELS.every(({ solution }, index) => {
      const game = new MousePath();
      game.action({ type: 'start', level: index + 1 });
      return solution.every(path => draw(game, path)) && game.getState().result === 'win';
    }));
  check('collision', 'Foreign endpoints, diagonals and occupied tiles block a moving route.', () => {
    const game = start();
    return draw(game, [15, 14, 13]) && game.begin(5) && game.trace(9) &&
      !game.trace(13) && game.trace(10) && !game.trace(6) && !game.trace(15) && game.position === 10;
  });
  check('incompleteCoverage', 'All pairs can be linked while unfilled squares still prevent victory.', () => {
    const game = start();
    return [[15, 14, 13, 12, 8, 4], [0, 1, 2, 6], [5, 9, 10, 11]]
      .every(path => draw(game, path)) &&
      game.phase === 'playing' && game.linked === 3 && game.filled < game.owners.length;
  });
  check('reverseAndUndo', 'Routes work from cheese to mouse and undo restores the whole gesture.', () => {
    const game = start();
    const path = game.level.solution[0].slice().reverse();
    return draw(game, path) && game.linked === 1 && game.undo() &&
      game.linked === 0 && game.routes[0].length === 0 && game.score === 0;
  });
  check('liveClock', 'Only live playing frames advance the tick, and paused input is ignored.', () => {
    const game = start();
    game.step(1 / 60);
    game.action('pause');
    game.step(1 / 60);
    const before = game.getStats().tick;
    const paused = !game.begin(15) && game.getStats().tick === before;
    game.action('resume');
    game.step(1 / 60);
    return paused && game.getStats().tick === 2;
  });
  check('restartAndAdvance', 'Restart and next stage reset the board and keep the live tick monotonic.', () => {
    const game = start();
    game.step(1 / 60);
    draw(game, game.level.solution[0]);
    game.action('restart');
    return game.score === 0 && game.getStats().tick === 1 &&
      game.action('next_level') && game.getStats().level === 2 && game.phase === 'playing';
  });
  return checks;
}
