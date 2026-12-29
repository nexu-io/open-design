import { EXIT_ROW, GRID, LEVELS } from './config.js';

export function vehiclesFor(level) {
  const cells = new Map();
  if (level.rows.length !== GRID || level.rows.some(row => row.length !== GRID)) {
    throw new Error(`Invalid grid in ${level.name}`);
  }
  level.rows.forEach((row, y) => [...row].forEach((id, x) => {
    if (id === '.') return;
    if (!cells.has(id)) cells.set(id, []);
    cells.get(id).push({ x, y });
  }));

  const vehicles = Array.from(cells, ([id, points]) => {
    const { x, y } = points[0];
    const axis = points.every(point => point.y === y) ? 'x' : 'y';
    const length = points.length;
    if (length < 2 || length > 3 || !points.every((point, index) =>
      point.x === x + (axis === 'x' ? index : 0) &&
      point.y === y + (axis === 'y' ? index : 0))) {
      throw new Error(`Invalid vehicle ${id} in ${level.name}`);
    }
    return { id, x, y, axis, length };
  });
  const escape = vehicles.find(car => car.id === 'X');
  if (!escape || escape.axis !== 'x' || escape.length !== 2 || escape.y !== EXIT_ROW) {
    throw new Error(`Invalid escape car in ${level.name}`);
  }
  return vehicles;
}

export function motionRange(vehicles, car) {
  const occupied = new Set();
  for (const other of vehicles) {
    if (other === car) continue;
    for (let index = 0; index < other.length; index++) {
      const x = other.x + (other.axis === 'x' ? index : 0);
      const y = other.y + (other.axis === 'y' ? index : 0);
      occupied.add(y * GRID + x);
    }
  }

  const position = car[car.axis];
  const clear = index => car.axis === 'x'
    ? !occupied.has(car.y * GRID + index)
    : !occupied.has(index * GRID + car.x);
  let min = position;
  let max = position;
  while (min > 0 && clear(min - 1)) min--;
  while (max + car.length < GRID && clear(max + car.length)) max++;
  const escape = car.id === 'X' && max + car.length === GRID;
  return { min, max: escape ? GRID : max, escape };
}

// Breadth-first search counts each uninterrupted slide as one move.
export function minimumMoves(level) {
  const queue = [vehiclesFor(level)];
  const signature = cars => cars.map(car => car[car.axis]).join('');
  const visited = new Set([signature(queue[0])]);
  let distance = 1;
  let end = 1;
  for (let head = 0; head < queue.length; head++) {
    const cars = queue[head];
    for (const [index, car] of cars.entries()) {
      const { min, max, escape } = motionRange(cars, car);
      if (escape) return distance;
      for (let position = min; position <= max; position++) {
        if (position === car[car.axis]) continue;
        const next = cars.slice();
        next[index] = { ...car, [car.axis]: position };
        const key = signature(next);
        if (visited.has(key)) continue;
        visited.add(key);
        queue.push(next);
      }
    }
    if (head + 1 === end) {
      distance++;
      end = queue.length;
    }
  }
  return Infinity;
}

export function createGame() {
  const state = { phase: 'title', level: 0, cars: [], moves: 0, score: 0, tick: 0, time: 0, history: [] };
  const load = (level = state.level, phase = 'playing') => {
    if (!Number.isInteger(level) || !LEVELS[level]) return false;
    Object.assign(state, {
      phase, level, cars: vehiclesFor(LEVELS[level]), moves: 0, score: 0, time: 0, history: [],
    });
    return true;
  };
  load(0, 'title');

  function slide(id, position) {
    const car = state.cars.find(vehicle => vehicle.id === id);
    if (state.phase !== 'playing' || !car || !Number.isFinite(position)) return null;
    const previous = car[car.axis];
    const escapeCar = state.cars.find(vehicle => vehicle.id === 'X');
    const wasOpen = motionRange(state.cars, escapeCar).escape;
    const range = motionRange(state.cars, car);
    const next = Math.max(range.min, Math.min(range.max, Math.round(position)));
    if (next === previous) return null;

    state.history.push({ car, previous });
    car[car.axis] = next;
    state.moves++;
    const won = car.id === 'X' && next === GRID;
    const opened = !won && !wasOpen && motionRange(state.cars, escapeCar).escape;
    if (won) {
      state.phase = 'victory';
      state.score = Math.max(100, 1000 - 45 * Math.max(0, state.moves - LEVELS[state.level].par));
    }
    return { car, previous, won, opened };
  }

  function undo() {
    if (state.phase !== 'playing' || !state.history.length) return null;
    const { car, previous } = state.history.pop();
    const from = car[car.axis];
    car[car.axis] = previous;
    state.moves--;
    return { car, previous: from };
  }

  function update(dt) {
    if (state.phase !== 'playing') return;
    state.tick++;
    state.time += dt;
  }

  return { state, load, slide, undo, update };
}
