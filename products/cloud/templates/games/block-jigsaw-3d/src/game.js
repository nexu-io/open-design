import { COLORS, LEVELS, RULES } from './config.js';

export const cellId = (x, z) => x + ',' + z;
export function bounds(cells) {
  return { w: 1 + Math.max(...cells.map(([x]) => x)), h: 1 + Math.max(...cells.map(([, z]) => z)) };
}
function normalize(cells) {
  const x0 = Math.min(...cells.map(([x]) => x));
  const z0 = Math.min(...cells.map(([, z]) => z));
  return cells.map(([x, z]) => [x - x0, z - z0]);
}
export function clockwise(cells) {
  return normalize(cells.map(([x, z]) => [-z, x]));
}
export function makeLevel(index) {
  const { name, rows, spin } = LEVELS[index];
  const shapes = new Map();
  const cells = [];
  rows.forEach((row, z) => [...row].forEach((label, x) => {
    if (label === '.') return;
    cells.push([x, z]);
    if (!shapes.has(label)) shapes.set(label, []);
    shapes.get(label).push([x, z]);
  }));
  const pieces = [...shapes.keys()].sort().map((id, i) => {
    const solution = shapes.get(id);
    let shape = normalize(solution);
    for (let r = 0; r < spin[i]; r++) shape = clockwise(shape);
    return { id, shape, solution, color: COLORS[i], at: null, award: 0 };
  });
  return { name, cells, holes: new Set(cells.map(([x, z]) => cellId(x, z))), pieces, ...bounds(cells) };
}

export class Puzzle {
  constructor(level = 0, mode = 'relaxed', phase = 'ready') {
    this.reset(level, mode, phase);
  }

  reset(level = 0, mode = 'relaxed', phase = 'playing') {
    this.index = level;
    this.mode = mode;
    this.phase = phase;
    this.level = makeLevel(level);
    this.elapsed = 0;
    this.tick = 0;
    this.score = 0;
    this.moves = 0;
    this.streak = 0;
    this.lastFit = -Infinity;
    this.history = [];
  }

  get remaining() { return Math.max(0, RULES.timeLimits[this.index] - this.elapsed); }
  get filled() { return this.level.pieces.reduce((n, p) => n + (p.at ? p.shape.length : 0), 0); }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    if (this.mode === 'timed' && this.remaining === 0) this.phase = 'loss';
  }

  fits(piece, x, z, shape = piece.shape) {
    if (!Number.isInteger(x) || !Number.isInteger(z)) return false;
    const occupied = new Set();
    for (const other of this.level.pieces) {
      if (other === piece || !other.at) continue;
      for (const [dx, dz] of other.shape) occupied.add(cellId(other.at.x + dx, other.at.z + dz));
    }
    return shape.every(([dx, dz]) => {
      const cell = cellId(x + dx, z + dz);
      return this.level.holes.has(cell) && !occupied.has(cell);
    });
  }

  save(piece) {
    this.history.push({ piece, shape: piece.shape, at: piece.at, award: piece.award, score: this.score, streak: this.streak, lastFit: this.lastFit });
    this.moves++;
  }

  place(piece, x, z) {
    if (this.phase !== 'playing' || !piece || !this.fits(piece, x, z)) return null;
    if (piece.at?.x === x && piece.at.z === z) return { points: 0 };
    this.save(piece);
    const fresh = !piece.at;
    piece.at = { x, z };
    let points = 0;
    if (fresh) {
      this.streak = this.elapsed - this.lastFit <= RULES.streakSeconds ? Math.min(4, this.streak + 1) : 1;
      this.lastFit = this.elapsed;
      points = piece.shape.length * RULES.pointsPerCell * this.streak;
      piece.award = points;
      this.score += points;
    }
    if (this.filled === this.level.cells.length) this.phase = 'win';
    return { points, streak: this.streak };
  }

  remove(piece) {
    if (this.phase !== 'playing' || !piece?.at) return false;
    this.save(piece);
    piece.at = null;
    this.score -= piece.award;
    piece.award = 0;
    this.streak = 0;
    this.lastFit = -Infinity;
    return true;
  }

  rotate(piece, anchor = piece?.at) {
    if (this.phase !== 'playing' || !piece) return false;
    const shape = clockwise(piece.shape);
    if (piece.at && (!anchor || !this.fits(piece, anchor.x, anchor.z, shape))) return false;
    this.save(piece);
    piece.shape = shape;
    if (piece.at) piece.at = anchor;
    return true;
  }

  undo() {
    if (this.phase !== 'playing' || !this.history.length) return false;
    const { piece, shape, at, award, score, streak, lastFit } = this.history.pop();
    Object.assign(piece, { shape, at, award });
    Object.assign(this, { score, streak, lastFit });
    this.moves++;
    return true;
  }
}
