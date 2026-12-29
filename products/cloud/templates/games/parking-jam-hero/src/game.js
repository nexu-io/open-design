import { DIRECTIONS, LEVELS, PALETTES, RULES } from './config.js';

export function readLevel(level) {
  const width = level.rows[0].length;
  const depth = level.rows.length;
  const groups = new Map();
  for (const [z, row] of level.rows.entries()) {
    if (row.length !== width) throw new Error(`${level.name} has an uneven row`);
    for (const [x, id] of [...row].entries()) {
      if (id === '.') continue;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push({ x, z });
    }
  }
  const cars = [...groups].sort(([left], [right]) => left.localeCompare(right)).map(([id, cells], index) => {
    const first = cells[0];
    const last = cells.at(-1);
    const heading = level.headings[index];
    const dir = DIRECTIONS[heading];
    const length = cells.length;
    if (!dir || length < 2 || length > 3 ||
        (dir.x && (last.z !== first.z || last.x - first.x !== length - 1)) ||
        (dir.z && (last.x !== first.x || last.z - first.z !== length - 1))) {
      throw new Error(`${level.name} has an invalid vehicle ${id}`);
    }
    return {
      id, heading, dir, cells, length,
      x: (first.x + last.x - width + 1) / 2,
      z: (first.z + last.z - depth + 1) / 2,
      palette: PALETTES[(index + Math.floor(index / PALETTES.length)) % PALETTES.length],
      cleared: false,
    };
  });
  if (cars.length !== level.headings.length) throw new Error(`${level.name} has unused headings`);
  return { width, depth, cars };
}

export function findBlocker(board, car) {
  const { x: dx, z: dz } = car.dir;
  const nose = dx + dz > 0 ? car.cells.at(-1) : car.cells[0];
  let x = nose.x + dx;
  let z = nose.z + dz;
  while (x >= 0 && x < board.width && z >= 0 && z < board.depth) {
    const blocker = board.cars.find(other => !other.cleared && other.cells.some(cell => cell.x === x && cell.z === z));
    if (blocker) return { car: blocker, gap: Math.abs(x - nose.x) + Math.abs(z - nose.z) - 1 };
    x += dx;
    z += dz;
  }
  return null;
}

export class ParkingGame {
  constructor() {
    this.tick = 0;
    this.load(0);
  }

  load(index, phase = 'ready') {
    if (!Number.isInteger(index) || !LEVELS[index]) return false;
    this.index = index;
    this.board = readLevel(LEVELS[index]);
    this.phase = phase;
    this.score = 0;
    this.strikes = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.cleared = 0;
    this.moves = 0;
    this.motion = null;
    this.focus = { x: 0, z: 0 };
    return true;
  }

  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.focus.x, z: this.focus.z } },
      phase: this.phase,
      result: this.phase === 'win' || this.phase === 'loss' ? this.phase : null,
    };
  }

  getStats() {
    return {
      tick: this.tick, score: this.score, level: this.index + 1, moves: this.moves,
      cleared: this.cleared, remaining: this.board.cars.length - this.cleared,
      strikes: this.strikes, combo: this.combo, bestCombo: this.bestCombo,
    };
  }

  send(action) {
    if (typeof action === 'string') action = { type: action };
    if (!action) return false;
    switch (action.type) {
      case 'start': return this.phase === 'ready' && this.load(this.index, 'playing');
      case 'restart': return this.load(this.index, 'playing');
      case 'select_level': return this.phase !== 'playing' && this.load(action.level - 1);
      case 'menu': return this.load(this.index);
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        return this.phase === 'win' && this.load(this.index + 1, 'playing');
      case 'move':
      case 'tap':
      case 'swipe':
        return this.move(action);
      default: return false;
    }
  }

  move({ id, carId, direction }) {
    if (this.phase !== 'playing' || this.motion) return false;
    const car = this.board.cars.find(entry => entry.id === (id ?? carId) && !entry.cleared);
    if (!car) return false;
    if (direction && direction !== car.heading) return { type: 'wrong', car };
    const hit = findBlocker(this.board, car);
    const size = car.dir.x ? this.board.width : this.board.depth;
    const offset = car.x * car.dir.x + car.z * car.dir.z;
    const travel = hit ? Math.min(0.44, 0.15 + hit.gap * 0.11) : size / 2 + car.length / 2 + 1.35 - offset;
    this.moves++;
    this.focus = { x: car.x, z: car.z };
    this.motion = { car, hit, travel, elapsed: 0, progress: 0, distance: 0 };
    return { type: hit ? 'blocked' : 'drive', car, blocker: hit?.car };
  }

  update(dt) {
    if (this.phase !== 'playing') return null;
    this.tick++;
    if (!this.motion) return null;
    const motion = this.motion;
    const { car, hit, travel } = motion;
    motion.elapsed += dt;
    const time = hit ? RULES.bumpSeconds : RULES.exitSeconds;
    const t = motion.progress = Math.min(1, motion.elapsed / time);
    motion.distance = travel * (hit ? Math.sin(t * Math.PI) : t * t * (2 - t));
    this.focus = { x: car.x + car.dir.x * motion.distance, z: car.z + car.dir.z * motion.distance };
    if (t < 1) return null;

    this.motion = null;
    if (hit) {
      this.combo = 0;
      if (++this.strikes >= RULES.maxStrikes) this.phase = 'loss';
      return { type: 'strike', car, blocker: hit.car };
    }

    car.cleared = true;
    this.cleared++;
    this.combo++;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const points = RULES.baseScore + (this.combo - 1) * RULES.comboStep;
    this.score += points;
    if (this.cleared === this.board.cars.length) {
      if (!this.strikes) this.score += RULES.perfectBonus;
      this.phase = 'win';
    }
    return { type: 'exit', car, points, combo: this.combo };
  }
}

export function runSelfTests() {
  const tests = {};
  function check(name, detail, test) {
    try {
      const pass = Boolean(test(new ParkingGame()));
      tests[name] = { pass, detail: pass ? detail : 'Assertion failed' };
    } catch (error) {
      tests[name] = { pass: false, detail: error.message };
    }
  }
  function settle(game) {
    while (game.motion) game.update(RULES.maxDelta);
  }
  function solve(game) {
    while (game.phase === 'playing') {
      const car = game.board.cars.find(entry => !entry.cleared && !findBlocker(game.board, entry));
      if (!car) return false;
      game.send({ type: 'move', id: car.id });
      settle(game);
    }
    return game.phase === 'win';
  }

  check('allStages', 'All 10 authored layouts clear with legal moves.', game =>
    LEVELS.every((_, index) => game.load(index, 'playing') && solve(game)));
  check('readyState', 'The bridge starts ready with a connected player and zero score.', game =>
    game.getState().phase === 'ready' && game.getState().players['player-1'].connected && game.getStats().score === 0);
  check('simulationClock', 'Only playing simulation frames advance the tick.', game => {
    game.update(0.01);
    game.send('start');
    game.update(0.01);
    game.send('pause');
    game.update(0.01);
    const pausedTick = game.getStats().tick;
    game.send('resume');
    game.update(0.01);
    return pausedTick === 1 && game.getStats().tick === 2;
  });
  check('blockedLane', 'A blocked car stays parked and three bumps end the round.', game => {
    game.send('start');
    for (let i = 0; i < RULES.maxStrikes; i++) {
      if (game.send({ type: 'move', id: 'C' })?.type !== 'blocked') return false;
      settle(game);
    }
    return game.getState().result === 'loss' && game.cleared === 0 && !game.board.cars[2].cleared;
  });
  check('wrongSwipe', 'Swipes against the painted lane never consume a move.', game => {
    game.send('start');
    return game.send({ type: 'swipe', id: 'A', direction: 'N' })?.type === 'wrong' && game.moves === 0;
  });
  check('scoringAndAdvance', 'Clean exits build a combo and a win unlocks the next stage.', game => {
    game.send('start');
    return solve(game) && game.score === 850 && game.bestCombo === 4 &&
      game.send('next_level') && game.getStats().level === 2 && game.phase === 'playing';
  });
  check('restart', 'Restart restores cars, moves, strikes and score.', game => {
    game.send('start');
    game.send({ type: 'tap', id: 'A' });
    settle(game);
    game.send('restart');
    return game.cleared === 0 && game.moves === 0 && game.strikes === 0 &&
      game.score === 0 && game.board.cars.every(car => !car.cleared);
  });
  return tests;
}
