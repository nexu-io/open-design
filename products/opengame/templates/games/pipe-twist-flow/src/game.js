import { DIRECTIONS, MODES, SETTINGS, STAGES } from './config.js';

export function rotateMask(mask, turns) {
  for (let i = 0; i < turns % 4; i++) mask = ((mask << 1) | (mask >> 3)) & 15;
  return mask;
}

export function makeBoard(stage) {
  const [width, height] = stage.size;
  const tiles = Array.from({ length: width * height }, (_, i) => ({
    x: i % width, y: Math.floor(i / width), base: 0, turns: 0, terminal: '',
  }));
  const position = code => Number(code[0]) + Number(code[1]) * width;
  const paths = stage.routes.map(route => route.split(' '));
  for (const path of paths) {
    for (let i = 1; i < path.length; i++) {
      const a = tiles[position(path[i - 1])];
      const b = tiles[position(path[i])];
      const direction = DIRECTIONS.findIndex(([dx, dy]) => a.x + dx === b.x && a.y + dy === b.y);
      if (direction < 0) throw new Error('Stage routes must join adjacent cells.');
      a.base |= 1 << direction;
      b.base |= 1 << ((direction + 2) % 4);
    }
  }
  const source = position(paths[0][0]);
  const outlet = position(paths[0].at(-1));
  tiles[source].terminal = 'source';
  tiles[outlet].terminal = 'outlet';

  let seed = stage.seed ?? 1;
  for (const tile of tiles) {
    if (!tile.base || tile.terminal) continue;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    tile.turns = stage.twists ? stage.twists[`${tile.x}${tile.y}`] ?? 0 : seed >>> 30;
  }
  return { width, height, tiles, source, outlet, total: tiles.filter(tile => tile.base).length };
}

export function traceFlow(board) {
  const { tiles, width, height, source, outlet, total } = board;
  const masks = tiles.map(tile => rotateMask(tile.base, tile.turns));
  const distance = new Map([[source, 0]]);
  const queue = [source];
  const leaks = [];

  for (let head = 0; head < queue.length; head++) {
    const index = queue[head];
    const { x, y } = tiles[index];
    DIRECTIONS.forEach(([dx, dy], direction) => {
      if (!(masks[index] & (1 << direction))) return;
      const nx = x + dx;
      const ny = y + dy;
      const next = ny * width + nx;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height || !(masks[next] & (1 << ((direction + 2) % 4)))) {
        leaks.push({ index, direction });
      } else if (!distance.has(next)) {
        distance.set(next, distance.get(index) + 1);
        queue.push(next);
      }
    });
  }
  return { distance, leaks, sealed: distance.has(outlet) && distance.size === total && !leaks.length };
}

export class PipeGame {
  constructor() {
    this.tick = 0;
    this.load(0, 'flow', 'title');
  }

  load(level, mode, phase = 'playing') {
    this.level = level;
    this.mode = mode;
    this.phase = phase;
    this.board = makeBoard(STAGES[level]);
    this.flow = traceFlow(this.board);
    this.score = 0;
    this.moves = 0;
    this.elapsed = 0;
    this.charge = 0;
    this.cursor = -1;
    this.credited = new Set(this.flow.distance.keys());
  }

  start(level = this.level, mode = this.mode) {
    if (!Number.isInteger(level) || !STAGES[level] || !Object.hasOwn(MODES, mode)) return false;
    this.load(level, mode);
    return true;
  }

  rotate(index) {
    const tile = this.board.tiles[index];
    if (this.phase !== 'playing' || !Number.isInteger(index) || !tile?.base || tile.terminal) return null;
    this.cursor = index;
    this.moves++;
    tile.turns++;
    this.flow = traceFlow(this.board);
    if (!this.flow.sealed) this.charge = 0;
    let combo = 0;
    for (const connected of this.flow.distance.keys()) {
      if (this.credited.has(connected)) continue;
      this.credited.add(connected);
      combo++;
    }
    const points = combo * SETTINGS.pointsPerPipe;
    this.score += points;
    return { index, points, combo, sealed: this.flow.sealed };
  }

  get remaining() {
    return Math.max(0, SETTINGS.pressureSeconds[this.level] - this.elapsed);
  }

  step(dt) {
    if (this.phase !== 'playing') return '';
    this.tick++;
    this.elapsed += dt;
    if (this.flow.sealed) {
      this.charge += dt;
      if (this.charge >= SETTINGS.chargeSeconds) {
        this.phase = 'victory';
        this.score += SETTINGS.clearBonus;
        return 'victory';
      }
    } else if (this.mode === 'pressure' && this.remaining === 0) {
      this.phase = 'gameover';
      return 'gameover';
    }
    return '';
  }

  state() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    const tile = this.board.tiles[this.cursor];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: tile?.x ?? 0, z: tile?.y ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  stats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, moves: this.moves,
      connected: this.flow.distance.size, total: this.board.total, leaks: this.flow.leaks.length,
      secondsLeft: this.mode === 'pressure' ? Math.ceil(this.remaining) : 0,
    };
  }
}

// Each check owns its board and leaves the live game untouched.
export function runSelfTests() {
  const check = (detail, test) => {
    try { return { pass: Boolean(test()), detail }; }
    catch (error) { return { pass: false, detail: `${detail}: ${error.message}` }; }
  };
  return {
    authoredStages: check('Every stage opens scrambled and has a sealed solution.', () => STAGES.every(stage => {
      const board = makeBoard(stage);
      if (traceFlow(board).sealed) return false;
      board.tiles.forEach(tile => { tile.turns = 0; });
      return traceFlow(board).sealed;
    })),
    quarterTurns: check('Every pipe mask rotates clockwise and wraps after four turns.', () =>
      rotateMask(3, 1) === 6 && rotateMask(10, 1) === 5 && rotateMask(7, 4) === 7),
    dryBranches: check('An outlet connection with a leaking branch cannot clear.', () => {
      const board = makeBoard(STAGES[2]);
      board.tiles.forEach(tile => { tile.turns = 0; });
      board.tiles[13].turns = 1;
      const flow = traceFlow(board);
      return flow.distance.has(board.outlet) && flow.leaks.length > 0 && !flow.sealed;
    }),
    liveTick: check('Only playing steps advance the tick. Stats reads leave it alone.', () => {
      const game = new PipeGame();
      game.step(0.02);
      if (game.stats().tick !== 0) return false;
      game.start();
      game.step(0.02);
      game.phase = 'paused';
      game.step(0.02);
      return game.stats().tick === 1 && game.stats().tick === 1;
    }),
    stageClear: check('Three opening corrections charge the circuit and award a clear.', () => {
      const game = new PipeGame();
      game.start();
      [1, 6, 14].forEach(index => game.rotate(index));
      for (let i = 0; i < 20; i++) game.step(0.04);
      return game.state().result === 'win' && game.score > SETTINGS.clearBonus;
    }),
    pressureLoss: check('Pressure trial loses when the timer runs out with an open circuit.', () => {
      const game = new PipeGame();
      game.start(0, 'pressure');
      game.elapsed = SETTINGS.pressureSeconds[0] - 0.01;
      return game.step(0.02) === 'gameover' && game.state().result === 'loss';
    }),
    fixedTerminals: check('Fixed terminals and invalid cells reject rotation.', () => {
      const game = new PipeGame();
      game.start();
      return game.rotate(0) === null && game.rotate(-1) === null && game.rotate(2) === null && game.moves === 0;
    }),
  };
}
