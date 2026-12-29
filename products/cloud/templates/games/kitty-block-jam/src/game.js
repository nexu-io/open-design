import { DIRECTIONS, LEVELS, RULES } from './config.js';

export function slide(level, pieces, piece, direction, steps = 1) {
  const vector = DIRECTIONS[direction];
  const result = { dx: 0, dy: 0, exit: false };
  if (!vector || !Number.isInteger(steps) || steps < 1) return result;

  const occupied = new Set(level.walls.map(([x, y]) => y * level.cols + x));
  for (const other of pieces) {
    if (other.id === piece.id) continue;
    for (const [x, y] of other.cells) occupied.add((y + other.y) * level.cols + x + other.x);
  }
  const { x: vx, y: vy } = vector;
  const gate = level.gates.find(candidate => candidate.id === piece.id && candidate.direction === direction);
  const inside = ([x, y]) => x >= 0 && x < level.cols && y >= 0 && y < level.rows;
  const blocked = ([x, y]) => occupied.has(y * level.cols + x);
  const limit = Math.min(steps, vx ? level.cols : level.rows);
  for (let distance = 1; distance <= limit; distance += 1) {
    const coords = piece.cells.map(([cx, cy]) => [piece.x + cx + vx * distance, piece.y + cy + vy * distance]);
    if (coords.some(cell => inside(cell) && blocked(cell))) break;
    const outside = !coords.every(inside);
    if (outside) {
      result.exit = Boolean(gate && coords.every(([x, y]) => {
        const lane = vx ? y : x;
        if (lane < gate.offset || lane >= gate.offset + gate.width) return false;
        // The tail must also have a clear path after the leading cells leave.
        for (let cell = [x + vx, y + vy]; inside(cell); cell = [cell[0] + vx, cell[1] + vy]) {
          if (blocked(cell)) return false;
        }
        return true;
      }));
      break;
    }
    result.dx = vx * distance;
    result.dy = vy * distance;
  }
  return result;
}

export class Game {
  constructor() {
    this.load(0, 'cozy', 'ready');
  }

  load(index, mode = this.mode, phase = 'playing') {
    if (!Number.isInteger(index) || !LEVELS[index] || !['cozy', 'challenge'].includes(mode)) return false;
    this.index = index;
    this.mode = mode;
    this.level = LEVELS[index];
    this.phase = phase;
    this.pieces = this.level.pieces.map(piece => ({ ...piece }));
    this.score = 0;
    this.moves = 0;
    this.chain = 0;
    this.tick = 0;
    this.seconds = 0;
    this.x = 0;
    this.z = 0;
    this.history = [];
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick += 1;
    this.seconds += Math.min(dt, RULES.maxFrameSeconds);
  }

  setPaused(paused) {
    if (this.phase !== (paused ? 'playing' : 'paused')) return false;
    this.phase = paused ? 'paused' : 'playing';
    return true;
  }

  move(id, direction, steps = 1) {
    if (this.phase !== 'playing') return null;
    const piece = this.pieces.find(candidate => candidate.id === id);
    if (!piece) return null;
    const result = slide(this.level, this.pieces, piece, direction, steps);
    if (!result.exit && !result.dx && !result.dy) return null;
    this.history.push({
      pieces: this.pieces, score: this.score, moves: this.moves, chain: this.chain, x: this.x, z: this.z,
    });
    this.moves += 1;
    this.x = piece.x + result.dx;
    this.z = piece.y + result.dy;
    this.chain = result.exit ? this.chain + 1 : 0;
    const points = result.exit ? RULES.pointsPerCat + RULES.chainBonus * (this.chain - 1) : 0;
    this.score += points;
    this.pieces = result.exit
      ? this.pieces.filter(candidate => candidate !== piece)
      : this.pieces.map(candidate => candidate === piece ? { ...piece, x: this.x, y: this.z } : candidate);

    if (!this.pieces.length) {
      this.phase = 'win';
      this.score += RULES.finishBonus;
    } else if (this.mode === 'challenge' && this.moves >= this.level.limit) {
      this.phase = 'loss';
    }
    return { ...result, piece, direction, points, chain: this.chain };
  }

  undo() {
    if (!['playing', 'loss'].includes(this.phase) || !this.history.length) return false;
    Object.assign(this, this.history.pop());
    this.phase = 'playing';
    return true;
  }

  state() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.x, z: this.z } },
      phase: this.phase,
      result: ['win', 'loss'].includes(this.phase) ? this.phase : null,
    };
  }

  stats() {
    return {
      score: this.score, level: this.index + 1, tick: this.tick, moves: this.moves,
      seconds: this.seconds, rescued: this.level.pieces.length - this.pieces.length,
      remaining: this.pieces.length, combo: this.chain,
    };
  }
}
