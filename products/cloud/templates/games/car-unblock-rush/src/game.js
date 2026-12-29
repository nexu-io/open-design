import { DIRECTIONS, RULES } from './config.js';
import { LEVELS } from './levels.js';

export function occupiedCells(car) {
  const direction = DIRECTIONS[car.direction];
  return Array.from({ length: car.length }, (_, offset) => ({
    x: car.x - direction.x * offset,
    y: car.y - direction.y * offset,
  }));
}

const inLot = (x, y, size) => x >= 0 && y >= 0 && x < size && y < size;
const cellKey = (x, y, size) => y * size + x;

export function inspectLane(car, cars, size, reverse = false) {
  const occupancy = new Map();
  for (const other of cars) {
    if (other.id === car.id) continue;
    for (const { x, y } of occupiedCells(other)) occupancy.set(cellKey(x, y, size), other.id);
  }

  const direction = DIRECTIONS[car.direction];
  const heading = reverse ? -1 : 1;
  const rearOffset = reverse ? car.length - 1 : 0;
  for (let distance = 1; ; distance++) {
    const offset = heading * distance - rearOffset;
    const x = car.x + offset * direction.x;
    const y = car.y + offset * direction.y;
    if (!inLot(x, y, size)) return { clear: true, distance };
    const blocker = occupancy.get(cellKey(x, y, size));
    if (blocker !== undefined) return { clear: false, distance, blocker };
  }
}

export function solveLevel(level) {
  const used = new Set();
  const ids = new Set();
  for (const car of level.cars) {
    if (ids.has(car.id) || !DIRECTIONS[car.direction] || !Number.isInteger(car.length) || car.length < 1) return null;
    ids.add(car.id);
    for (const { x, y } of occupiedCells(car)) {
      const key = cellKey(x, y, level.size);
      if (!Number.isInteger(x) || !Number.isInteger(y) || !inLot(x, y, level.size) || used.has(key)) return null;
      used.add(key);
    }
  }

  // Removing a car never adds a blocker, so any currently open lane is safe.
  let remaining = level.cars.slice();
  const solution = [];
  while (remaining.length) {
    const car = remaining.find(candidate => inspectLane(candidate, remaining, level.size).clear);
    if (!car) return null;
    solution.push(car.id);
    remaining = remaining.filter(candidate => candidate.id !== car.id);
  }
  return solution;
}

export class Game {
  constructor() {
    this.reset(1);
    this.state = 'title';
  }

  reset(level = this.level) {
    if (!Number.isInteger(level) || !LEVELS[level - 1]) return false;
    this.level = level;
    this.layout = LEVELS[level - 1];
    this.cars = this.layout.cars.slice();
    this.lives = RULES.hearts;
    this.score = 0;
    this.moves = 0;
    this.combo = 0;
    this.history = [];
    this.state = 'playing';
    return true;
  }

  stats() {
    return {
      level: this.level, score: this.score, lives: this.lives, hp: this.lives,
      moves: this.moves, remaining: this.cars.length, totalCars: this.layout.cars.length,
      combo: this.combo, stars: this.state === 'victory' ? Math.max(1, 3 - (this.moves - this.layout.cars.length)) : 0,
      par: this.layout.cars.length,
    };
  }

  hint() {
    if (this.state !== 'playing') return null;
    return this.cars.find(car => inspectLane(car, this.cars, this.layout.size).clear) ?? null;
  }

  move(id, reverse = false) {
    if (this.state !== 'playing') return null;
    const car = this.cars.find(candidate => candidate.id === id);
    if (!car) return null;
    const lane = inspectLane(car, this.cars, this.layout.size, reverse);
    this.history.push({
      cars: this.cars, lives: this.lives, score: this.score,
      moves: this.moves, combo: this.combo,
    });
    this.moves++;
    if (lane.clear) {
      this.cars = this.cars.filter(candidate => candidate !== car);
      this.combo++;
      const points = RULES.scorePerCar + RULES.comboBonus * (this.combo - 1);
      this.score += points;
      if (!this.cars.length) this.state = 'victory';
      return { type: 'exit', car, lane, reverse, points, combo: this.combo };
    }

    this.lives--;
    this.combo = 0;
    if (this.lives === 0) this.state = 'gameover';
    return { type: 'bump', car, lane, reverse };
  }

  undo() {
    if (!['playing', 'gameover', 'victory'].includes(this.state)) return false;
    const previous = this.history.pop();
    if (!previous) return false;
    Object.assign(this, previous);
    this.state = 'playing';
    return true;
  }

  pause() {
    if (this.state !== 'playing') return false;
    this.state = 'paused';
    return true;
  }

  resume() {
    if (this.state !== 'paused') return false;
    this.state = 'playing';
    return true;
  }

  next() {
    return this.state === 'victory' && this.reset(this.level + 1);
  }
}
