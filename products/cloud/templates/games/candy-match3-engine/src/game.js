import { LEVELS, SIZE, POINTS, MOTION } from './config.js';

const COUNT = SIZE * SIZE;
const row = i => Math.floor(i / SIZE);
const col = i => i % SIZE;
export const adjacent = (a, b) => Math.abs(row(a) - row(b)) + Math.abs(col(a) - col(b)) === 1;
export const validCell = i => Number.isInteger(i) && i >= 0 && i < COUNT;
const swap = (board, a, b) => { [board[a], board[b]] = [board[b], board[a]]; };

export function findRuns(board) {
  const runs = [];
  for (const axis of ['row', 'col']) {
    for (let line = 0; line < SIZE; line++) {
      let run = [];
      for (let offset = 0; offset <= SIZE; offset++) {
        const i = axis === 'row' ? line * SIZE + offset : offset * SIZE + line;
        if (offset === SIZE || !board[i] || board[i].kind !== board[run[0]]?.kind) {
          if (run.length >= 3) runs.push({ cells: run, axis });
          run = [];
        }
        if (offset < SIZE && board[i]) run.push(i);
      }
    }
  }
  return runs;
}

export function findMove(board) {
  for (let a = 0; a < COUNT; a++) {
    if (!board[a]) continue;
    for (const b of [col(a) < SIZE - 1 ? a + 1 : -1, a + SIZE]) {
      if (!board[b] || board[a].kind === board[b].kind) continue;
      swap(board, a, b);
      const matched = findRuns(board).length > 0;
      swap(board, a, b);
      if (matched) return [a, b];
    }
  }
  return null;
}

function makeRandom(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export class Game {
  constructor(emit = () => {}) {
    this.emit = emit;
    this.load(0);
  }

  load(index, phase = 'title') {
    this.index = index;
    this.level = LEVELS[index];
    this.random = makeRandom(this.level.seed);
    this.phase = phase;
    this.score = this.tick = this.combo = this.bestCombo = this.matches = this.stripes = this.idle = 0;
    this.moves = this.level.moves;
    this.anim = this.selected = this.hint = null;
    const marks = Array.from({ length: COUNT }, (_, i) => this.level.pattern?.[row(i)]?.[col(i)]);
    this.mask = marks.map(mark => mark !== '#');
    this.glaze = marks.map(mark => mark === '*' ? 2 : +(mark === '+'));
    this.glazeTotal = this.remainingGlaze;
    this.fill(this.level.opening);
  }

  piece(kind = Math.floor(this.random() * this.level.colors)) {
    return { kind, stripe: null };
  }

  fill(opening = false) {
    do {
      this.board = Array(COUNT).fill(null);
      for (let i = 0; i < COUNT; i++) {
        if (!this.mask[i]) continue;
        let tile;
        do {
          tile = this.piece();
        } while (
          (col(i) > 1 && tile.kind === this.board[i - 1]?.kind && tile.kind === this.board[i - 2]?.kind) ||
          (row(i) > 1 && tile.kind === this.board[i - SIZE]?.kind && tile.kind === this.board[i - SIZE * 2]?.kind)
        );
        this.board[i] = tile;
      }
      if (opening) {
        [0, 0, 1, 0].forEach((kind, offset) => { this.board[25 + offset] = this.piece(kind); });
      }
    } while (findRuns(this.board).length || !(this.available = findMove(this.board)));
    if (opening) this.available = [27, 28];
  }

  get remainingGlaze() {
    return this.glaze.reduce((total, layers) => total + layers, 0);
  }

  get canMove() {
    return this.phase === 'playing' && !this.anim;
  }

  showHint() {
    if (!this.canMove) return false;
    this.hint = this.available;
    return true;
  }

  attempt(a, b) {
    if (!this.canMove || !validCell(a) || !validCell(b) || !adjacent(a, b) || !this.board[a] || !this.board[b]) return false;
    this.selected = this.hint = null;
    this.idle = this.combo = 0;
    this.animate('swap', MOTION.swap, { a, b });
    this.emit({ type: 'swap' });
    return true;
  }

  animate(type, duration, data = {}) {
    this.anim = { type, duration, time: 0, ...data };
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (!this.anim) {
      this.idle += dt;
      if (this.idle >= MOTION.hint) this.showHint();
      return;
    }

    const anim = this.anim;
    anim.time += dt;
    if (anim.time < anim.duration) return;
    this.anim = null;

    if (anim.type === 'swap' || anim.type === 'return') {
      swap(this.board, anim.a, anim.b);
      if (anim.type === 'return') return;
      const runs = findRuns(this.board);
      if (!runs.length) {
        this.animate('return', MOTION.swap, animPair(anim));
        this.emit({ type: 'reject' });
        return;
      }
      this.moves--;
      this.clear(runs, [anim.b, anim.a]);
    } else if (anim.type === 'clear') {
      for (const i of anim.removed) this.board[i] = null;
      for (const [i, axis] of anim.created) this.board[i].stripe = axis;
      this.drop();
    } else {
      const runs = findRuns(this.board);
      if (runs.length) this.clear(runs);
      else this.settle();
    }
  }

  clear(runs, preferred = []) {
    this.combo++;
    this.bestCombo = Math.max(this.combo, this.bestCombo);
    const removed = new Set(runs.flatMap(run => run.cells));
    const created = new Map();
    for (const { cells, axis } of runs) {
      if (cells.length < 4) continue;
      const pivot = [...preferred, ...cells.slice(1), cells[0]].find(i => cells.includes(i) && !created.has(i) && !this.board[i].stripe);
      if (pivot !== undefined) created.set(pivot, axis);
    }

    let fired = 0;
    for (const i of removed) {
      const stripe = this.board[i]?.stripe;
      if (!stripe) continue;
      fired++;
      for (let offset = 0; offset < SIZE; offset++) {
        const hit = stripe === 'row' ? row(i) * SIZE + offset : offset * SIZE + col(i);
        if (this.board[hit]) removed.add(hit);
      }
      this.emit({ type: 'stripe', i, axis: stripe, kind: this.board[i].kind });
    }

    let glazeHit = 0;
    for (const i of removed) {
      if (this.glaze[i]) {
        this.glaze[i]--;
        glazeHit++;
      }
    }
    for (const i of created.keys()) removed.delete(i);
    const points = POINTS * (removed.size + created.size) * Math.min(this.combo, 8) + 70 * glazeHit + 100 * fired;
    this.score += points;
    this.matches += runs.length;
    this.stripes += created.size;
    this.animate('clear', MOTION.clear, { removed, created });
    this.emit({ type: 'match', cells: [...removed].map(i => ({ i, kind: this.board[i].kind })), points, combo: this.combo, created: created.size, glaze: glazeHit });
  }

  drop() {
    const origins = new Map();
    for (let x = 0; x < SIZE; x++) {
      const slots = [];
      const tiles = [];
      for (let y = SIZE - 1; y >= 0; y--) {
        const i = y * SIZE + x;
        if (this.mask[i]) slots.push(i);
        if (this.board[i]) tiles.push({ tile: this.board[i], y });
      }
      for (const [n, i] of slots.entries()) {
        this.board[i] = tiles[n]?.tile ?? this.piece();
        const from = tiles[n]?.y ?? row(slots.at(-1)) - (n - tiles.length + 1);
        if (from !== row(i)) origins.set(i, from);
      }
    }
    this.animate('fall', MOTION.fall, { origins });
  }

  settle() {
    if (this.score >= this.level.goal && this.remainingGlaze === 0) {
      this.phase = 'victory';
      this.emit({ type: 'victory' });
    } else if (this.moves === 0) {
      this.phase = 'gameover';
      this.emit({ type: 'gameover' });
    } else {
      this.available = findMove(this.board);
      if (!this.available) {
        this.fill();
        this.animate('shuffle', .35);
        this.emit({ type: 'shuffle' });
      }
    }
  }
}

function animPair({ a, b }) {
  return { a, b };
}
