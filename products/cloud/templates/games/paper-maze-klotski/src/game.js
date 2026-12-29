import { BOARD, LEVELS, SCORING } from './config.js';

export const DIRECTIONS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

export function readBoard(rows) {
  if (rows.length !== BOARD.rows || rows.some(row => row.length !== BOARD.columns || /[^a-zH.]/.test(row))) {
    throw new Error('Invalid board grid');
  }
  const groups = new Map();
  rows.forEach((row, y) => [...row].forEach((id, x) => {
    if (id === '.') return;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push({ x, y });
  }));
  const pieces = [...groups].map(([id, cells]) => {
    const x = Math.min(...cells.map(cell => cell.x));
    const y = Math.min(...cells.map(cell => cell.y));
    const w = Math.max(...cells.map(cell => cell.x)) - x + 1;
    const h = Math.max(...cells.map(cell => cell.y)) - y + 1;
    if (w * h !== cells.length) throw new Error(`Piece ${id} is not rectangular`);
    const kind = id === 'H' ? 'hero' : w > h ? 'wide' : h > w ? 'tall' : 'square';
    return { id, x, y, w, h, kind };
  });
  const hero = pieces.find(piece => piece.id === 'H');
  if (hero?.w !== 2 || hero.h !== 2) throw new Error('The traveler must be two by two');
  return pieces;
}

export function distanceFor(pieces, piece, dx, dy, limit = Math.max(BOARD.columns, BOARD.rows)) {
  if (!piece || Math.abs(dx) + Math.abs(dy) !== 1) return 0;
  for (let step = 1; step <= limit; step++) {
    const x = piece.x + dx * step;
    const y = piece.y + dy * step;
    if (x < 0 || y < 0 || x + piece.w > BOARD.columns || y + piece.h > BOARD.rows ||
        pieces.some(other => other !== piece && x < other.x + other.w && x + piece.w > other.x &&
          y < other.y + other.h && y + piece.h > other.y)) return step - 1;
    if (piece.kind === 'hero' && x === BOARD.gate && y + piece.h === BOARD.rows) return step;
  }
  return limit;
}

export class Game {
  constructor(level = 0) {
    this.tick = 0;
    this.load(level, 'ready');
  }

  load(level, phase = 'playing') {
    if (!Number.isInteger(level) || !LEVELS[level]) return false;
    this.level = level;
    this.phase = phase;
    this.pieces = readBoard(LEVELS[level].rows);
    this.history = [];
    this.score = 0;
    this.elapsed = 0;
    this.chain = 0;
    this.lastSlide = -Infinity;
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    if (this.elapsed - this.lastSlide > SCORING.chainSeconds) this.chain = 0;
  }

  slide(id, direction, cells = 1) {
    if (this.phase !== 'playing' || !Object.hasOwn(DIRECTIONS, direction) || !Number.isInteger(cells) || cells < 1) return false;
    const piece = this.pieces.find(item => item.id === id);
    const [dx, dy] = DIRECTIONS[direction];
    const distance = distanceFor(this.pieces, piece, dx, dy, cells);
    if (!distance) return false;
    const { x, y } = piece;
    this.history.push({ id, x, y, score: this.score });
    this.chain = this.elapsed - this.lastSlide > SCORING.chainSeconds ? 1 : Math.min(this.chain + 1, SCORING.chainLimit);
    this.lastSlide = this.elapsed;
    piece.x += dx * distance;
    piece.y += dy * distance;
    const points = SCORING.slide * this.chain;
    this.score += points;
    if (piece.kind === 'hero' && piece.x === BOARD.gate && piece.y + piece.h === BOARD.rows) {
      const extra = Math.max(0, this.history.length - LEVELS[this.level].par);
      this.score += SCORING.clear + Math.max(0, SCORING.parBonus - extra * SCORING.extraMove);
      this.phase = 'win';
    }
    return { piece, x, y, points };
  }

  undo() {
    if (this.phase !== 'playing' || !this.history.length) return false;
    const previous = this.history.pop();
    const piece = this.pieces.find(item => item.id === previous.id);
    const change = { piece, x: piece.x, y: piece.y };
    piece.x = previous.x;
    piece.y = previous.y;
    this.score = previous.score;
    this.chain = 0;
    this.lastSlide = -Infinity;
    return change;
  }

  getState() {
    const hero = this.pieces.find(piece => piece.id === 'H');
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: hero.x, z: hero.y } },
      phase: this.phase,
      result: ['win', 'loss'].includes(this.phase) ? this.phase : null,
    };
  }

  getStats() {
    return { score: this.score, level: this.level + 1, tick: this.tick,
      moves: this.history.length, combo: this.chain, seconds: this.elapsed };
  }
}
