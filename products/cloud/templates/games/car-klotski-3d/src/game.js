import { EXIT_POSITION, LEVELS, SIZE } from './config.js';

export function positionOf(vehicle, position = vehicle.start) {
  return vehicle.axis === 'x' ? { x: position, z: vehicle.lane } : { x: vehicle.lane, z: position };
}

function occupancy(vehicles, positions, omit = -1) {
  const grid = new Int8Array(SIZE * SIZE).fill(-1);
  vehicles.forEach((vehicle, index) => {
    if (index === omit) return;
    for (let cell = 0; cell < vehicle.length; cell++) {
      const { x, z } = positionOf(vehicle, positions[index] + cell);
      grid[z * SIZE + x] = index;
    }
  });
  return grid;
}

export function slideRange(vehicles, positions, index) {
  const vehicle = vehicles[index];
  const grid = occupancy(vehicles, positions, index);
  const empty = cell => {
    const { x, z } = positionOf(vehicle, cell);
    return grid[z * SIZE + x] === -1;
  };
  let min = positions[index];
  let max = min;
  while (min > 0 && empty(min - 1)) min--;
  while (max + vehicle.length < SIZE && empty(max + vehicle.length)) max++;
  return { min, max, canExit: index === 0 && max + vehicle.length === SIZE };
}

export function createGame() {
  let level, phase, positions, previous, moves, tick, elapsed, score, exitTime, selected;

  function load(index, nextPhase = 'playing') {
    level = Math.max(0, Math.min(LEVELS.length - 1, Math.trunc(index)));
    phase = nextPhase;
    positions = LEVELS[level].vehicles.map(vehicle => vehicle.start);
    previous = [];
    moves = tick = elapsed = score = exitTime = 0;
    selected = -1;
  }

  function range(index) {
    return slideRange(LEVELS[level].vehicles, positions, index);
  }

  function move(index, destination) {
    if (phase !== 'playing' || exitTime > 0 || !Number.isInteger(index) ||
        index < 0 || index >= positions.length || !Number.isFinite(destination)) return null;
    const { min, max, canExit } = range(index);
    const escaped = canExit && destination >= max + 0.45;
    const from = positions[index];
    const to = escaped ? EXIT_POSITION : Math.max(min, Math.min(max, Math.round(destination)));
    if (from === to) return null;
    const laneWasClear = index === 0 ? canExit : range(0).canExit;
    previous.push({ index, from });
    positions[index] = to;
    moves++;
    if (escaped) exitTime = 0.72;
    return { index, from, to, escaped, cleared: !laneWasClear && range(0).canExit };
  }

  function undo() {
    if (phase !== 'playing' || exitTime > 0 || !previous.length) return null;
    const { index, from } = previous.pop();
    positions[index] = from;
    moves--;
    selected = index;
    return index;
  }

  function step(dt) {
    if (phase !== 'playing' || dt <= 0) return false;
    tick++;
    elapsed += dt;
    if (exitTime === 0) return false;
    exitTime = Math.max(0, exitTime - dt);
    if (exitTime > 0) return false;
    phase = 'win';
    score = Math.max(100, 1000 - Math.max(0, moves - LEVELS[level].par) * 75);
    return true;
  }

  load(0, 'ready');
  return {
    load, range, move, undo, step,
    pause() { if (phase === 'playing') phase = 'paused'; },
    resume() { if (phase === 'paused') phase = 'playing'; },
    select(index) { selected = index; },
    get level() { return level; },
    get phase() { return phase; },
    get vehicles() { return LEVELS[level].vehicles; },
    get positions() { return positions; },
    get selected() { return selected; },
    get exiting() { return exitTime > 0; },
    get canUndo() { return previous.length > 0 && exitTime === 0; },
    getStats() { return { score, level: level + 1, moves, tick, elapsed, par: LEVELS[level].par }; },
    getState() {
      const { x, z } = positionOf(LEVELS[level].vehicles[0], positions[0]);
      return { selfId: 'player-1', players: { 'player-1': { connected: true, x, z } },
        phase, result: phase === 'win' ? 'win' : null };
    },
  };
}

// Breadth-first search counts a slide of any length as one move, including the escape.
export function shortestSolution(level) {
  const { vehicles } = level;
  const initial = vehicles.map(vehicle => vehicle.start);
  const queue = [{ positions: initial, path: [] }];
  const seen = new Set([initial.join('')]);
  for (let entry = 0; entry < queue.length; entry++) {
    const { positions, path } = queue[entry];
    for (let index = 0; index < vehicles.length; index++) {
      const { min, max, canExit } = slideRange(vehicles, positions, index);
      if (canExit) return [...path, [index, EXIT_POSITION]];
      for (let to = min; to <= max; to++) {
        if (to === positions[index]) continue;
        const next = positions.slice();
        next[index] = to;
        const code = next.join('');
        if (seen.has(code)) continue;
        seen.add(code);
        queue.push({ positions: next, path: [...path, [index, to]] });
      }
    }
  }
  return null;
}

export function runSelfTests() {
  const check = (detail, run) => {
    try { return { pass: Boolean(run()), detail }; }
    catch (error) { return { pass: false, detail: `${detail} (${error.message})` }; }
  };
  return {
    boards: check('All stages have distinct, in-bounds occupied cells.', () => LEVELS.every(level => {
      const cells = new Set();
      return level.vehicles.every(vehicle => {
        for (let k = 0; k < vehicle.length; k++) {
          const { x, z } = positionOf(vehicle, vehicle.start + k);
          const index = z * SIZE + x;
          if (x < 0 || z < 0 || x >= SIZE || z >= SIZE || cells.has(index)) return false;
          cells.add(index);
        }
        return true;
      });
    })),
    par: check('Every authored stage has a shortest solution equal to its par.', () =>
      LEVELS.every(level => shortestSolution(level)?.length === level.par)),
    collision: check('Slides stop at the first blocker and cannot jump over it.', () => {
      const game = createGame();
      game.load(0);
      const move = game.move(0, 99);
      return move?.to === 1 && !move.escaped && game.move(0, 99) === null;
    }),
    undo: check('Undo restores the vehicle position and the move count.', () => {
      const game = createGame();
      game.load(0);
      return game.move(1, 3)?.cleared && game.undo() === 1 &&
        game.positions[1] === 1 && game.getStats().moves === 0;
    }),
    clock: check('Only stepping live play advances the clock.', () => {
      const game = createGame();
      game.step(0.02);
      if (game.getStats().tick !== 0) return false;
      game.load(0);
      game.step(0.02);
      game.pause();
      game.step(0.02);
      game.resume();
      game.step(0.02);
      return game.getStats().tick === 2 && game.getStats().tick === 2;
    }),
    escape: check('An open lane allows the hero to exit and earns a perfect score at par.', () => {
      const game = createGame();
      game.load(0);
      for (const [index, to] of shortestSolution(LEVELS[0])) game.move(index, to);
      for (let frame = 0; frame < 16; frame++) game.step(0.05);
      return game.getState().result === 'win' && game.getStats().score === 1000;
    }),
  };
}
