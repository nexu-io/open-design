import { LEVELS, RULES } from './config.js';

function neighbors(index, size) {
  const col = index % size;
  const cells = [];
  if (col > 0) cells.push(index - 1);
  if (col < size - 1) cells.push(index + 1);
  if (index >= size) cells.push(index - size);
  if (index < size * (size - 1)) cells.push(index + size);
  return cells;
}

export class MergeGame {
  constructor(level = 0, levels = LEVELS) {
    this.levels = levels;
    this.tick = 0;
    this.load(level);
  }

  load(level, phase = 'title') {
    this.level = level;
    this.stage = this.levels[level];
    this.size = this.stage.rows.length;
    this.serial = 0;
    this.board = [...this.stage.rows.join('')].map(value => value === '.' ? null : this.tile(Number(value)));
    this.phase = phase;
    this.score = this.turns = this.combo = this.elapsed = this.feedIndex = 0;
    this.lastMerge = -Infinity;
    this.best = Math.max(...this.board.map(tile => tile?.value ?? 0));
    this.lastCell = null;
  }

  tile(value) {
    return { id: ++this.serial, value };
  }

  get movesLeft() { return this.stage.moves - this.turns; }
  get next() { return Number(this.stage.feed[this.feedIndex] ?? 0); }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.elapsed += dt;
    this.tick++;
  }

  cluster(index) {
    const value = this.board[index]?.value;
    if (!value) return [];
    const found = new Set([index]);
    for (const cell of found) {
      for (const neighbor of neighbors(cell, this.size)) {
        if (this.board[neighbor]?.value === value) found.add(neighbor);
      }
    }
    return [...found];
  }

  hasMove() {
    return this.board.some((tile, index) => tile &&
      ((index % this.size < this.size - 1 && this.board[index + 1]?.value === tile.value) ||
       this.board[index + this.size]?.value === tile.value));
  }

  settle() {
    for (let col = 0; col < this.size; col++) {
      const tiles = [];
      for (let row = this.size - 1; row >= 0; row--) {
        const index = row * this.size + col;
        if (this.board[index]) tiles.push(this.board[index]);
        this.board[index] = null;
      }
      tiles.forEach((tile, offset) => {
        this.board[(this.size - 1 - offset) * this.size + col] = tile;
      });
    }
  }

  refill(pivot) {
    const value = this.next;
    if (!value) return;
    const origin = pivot % this.size;
    let distance = this.size;
    let column = -1;
    for (let col = 0; col < this.size; col++) {
      const offset = Math.abs(origin - col);
      if (!this.board[col] && offset < distance) {
        distance = offset;
        column = col;
      }
    }
    if (column < 0) return;
    let index = column;
    while (index + this.size < this.board.length && !this.board[index + this.size]) index += this.size;
    this.board[index] = this.tile(value);
    this.feedIndex++;
  }

  merge(pivot) {
    if (this.phase !== 'playing' || !Number.isInteger(pivot)) return null;
    const cells = this.cluster(pivot);
    if (cells.length < 2) return null;

    const previous = this.board.slice();
    const value = this.board[pivot].value + 1;
    const fused = this.tile(value);
    cells.forEach(index => { this.board[index] = null; });
    this.board[pivot] = fused;
    this.turns++;
    this.combo = this.elapsed - this.lastMerge <= RULES.comboSeconds
      ? Math.min(RULES.maxCombo, this.combo + 1) : 1;
    this.lastMerge = this.elapsed;
    this.best = Math.max(this.best, value);
    const points = value * cells.length * 10 * this.combo;
    this.score += points;
    this.settle();
    this.lastCell = this.board.indexOf(fused);

    if (value >= this.stage.goal) {
      this.phase = 'victory';
    } else {
      this.refill(pivot);
      if (!this.movesLeft || !this.hasMove()) this.phase = 'gameover';
    }
    return { previous, cells, pivot, fused, destination: this.lastCell, points, combo: this.combo };
  }
}
