import { COLS, ROWS, FALL_TIME, STAGES } from './config.js';

const SIZE = COLS * ROWS;
const validCell = index => Number.isInteger(index) && index >= 0 && index < SIZE;
const adjacent = (a, b) => a !== b &&
  Math.abs(a % COLS - b % COLS) <= 1 &&
  Math.abs(Math.floor(a / COLS) - Math.floor(b / COLS)) <= 1;

const opening = stage => stage.rows.join('').split('').map(n => 2 ** (Number(n) + stage.offset));
const mergeValue = sum => 2 ** Math.min(900, Math.ceil(Math.log2(sum)));

function openingPair(board) {
  for (let a = 0; a < SIZE; a++) {
    for (let b = a + 1; b < SIZE; b++) {
      if (board[a] === board[b] && adjacent(a, b)) return [a, b];
    }
  }
  return null;
}

export class NumberLink {
  constructor(random = Math.random) {
    this.random = random;
    this.load(0, 'ready');
  }

  load(level, phase = 'playing') {
    this.level = level;
    this.stage = STAGES[level];
    this.board = opening(this.stage);
    this.phase = phase;
    this.score = this.tick = this.turns = this.longest = this.settling = 0;
    this.bestTile = Math.max(...this.board);
    this.path = [];
    this.sum = 0;
  }

  start() {
    if (!['ready', 'win', 'loss'].includes(this.phase)) return false;
    this.load(this.level);
    return true;
  }

  next() {
    if (this.phase !== 'win' || this.level >= STAGES.length - 1) return false;
    this.load(this.level + 1);
    return true;
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.cancel();
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (!this.settling) return;
    this.settling = Math.max(0, this.settling - dt);
    if (this.settling) return;
    if (this.stage.goal && this.bestTile >= this.stage.goal) this.phase = 'win';
    else if (this.turns >= this.stage.moves || !openingPair(this.board)) this.phase = 'loss';
  }

  begin(index) {
    if (this.phase !== 'playing' || this.settling || !validCell(index) || this.path.length) return false;
    this.path.push(index);
    this.sum = this.board[index];
    return true;
  }

  extend(index) {
    if (!this.path.length || !validCell(index)) return false;
    const previous = this.path.at(-1);
    const value = this.board[index];
    if (index === this.path.at(-2)) {
      this.sum -= this.board[this.path.pop()];
      return true;
    }
    if (!adjacent(previous, index) || this.path.includes(index)) return false;
    const last = this.board[previous];
    if (value !== last && (this.path.length === 1 || value !== last * 2)) return false;
    this.path.push(index);
    this.sum += value;
    return true;
  }

  preview() {
    return this.path.length > 1 ? mergeValue(this.sum) : 0;
  }

  cancel() {
    this.path.length = 0;
    this.sum = 0;
  }

  refillValue() {
    const floor = this.stage.goal
      ? this.stage.offset + (this.stage.boost || 0)
      : Math.max(0, Math.log2(this.bestTile) - 7);
    const roll = this.random();
    return 2 ** (floor + (roll < 0.43 ? 1 : roll < 0.75 ? 2 : roll < 0.94 ? 3 : 4));
  }

  commit() {
    if (this.path.length < 2) {
      this.cancel();
      return null;
    }
    const path = [...this.path];
    const at = path.at(-1);
    const value = this.preview();
    this.cancel();
    this.turns++;
    this.longest = Math.max(this.longest, path.length);
    this.bestTile = Math.max(this.bestTile, value);
    const points = value * Math.max(1, path.length - 1);
    this.score += points;
    for (const index of path) this.board[index] = 0;
    this.board[at] = value;

    const drops = [];
    for (let col = 0; col < COLS; col++) {
      let destRow = ROWS - 1;
      for (let row = ROWS - 1; row >= 0; row--) {
        const from = row * COLS + col;
        if (!this.board[from]) continue;
        const to = destRow-- * COLS + col;
        this.board[to] = this.board[from];
        if (to !== from || from === at) drops.push({ to, fromRow: row, merged: from === at });
      }
      for (let row = destRow; row >= 0; row--) {
        const to = row * COLS + col;
        this.board[to] = this.refillValue();
        drops.push({ to, fromRow: row - destRow - 1, merged: false });
      }
    }
    this.settling = FALL_TIME;
    return { at, path, value, points, drops };
  }

  link(indices) {
    if (!Array.isArray(indices) || indices.length < 2 || this.path.length || !this.begin(indices[0])) return null;
    for (const index of indices.slice(1)) {
      if (!this.extend(index) || this.path.at(-1) !== index || this.path.length < 2) {
        this.cancel();
        return null;
      }
    }
    if (this.path.length !== indices.length) {
      this.cancel();
      return null;
    }
    return this.commit();
  }
}

export function runSelfTests() {
  const checks = {
    authoredBoards() {
      return STAGES.every(stage => stage.rows.length === ROWS && stage.rows.every(row => row.length === COLS) &&
        (!stage.goal || stage.goal > Math.max(...opening(stage))) && openingPair(opening(stage)));
    },
    diagonalAndEscalation() {
      const game = new NumberLink();
      game.start();
      game.board.splice(0, 8, 2, 4, 8, 8, 8, 8, 2, 4);
      return game.begin(0) && !game.extend(1) && game.extend(6) && game.extend(7) && game.preview() === 8;
    },
    backtrackAndCancel() {
      const game = new NumberLink();
      game.start();
      const before = [...game.board];
      game.begin(0);
      game.extend(1);
      const reversed = game.extend(0) && game.sum === 2 && game.path.length === 1;
      game.cancel();
      return reversed && !game.path.length && game.board.every((value, i) => value === before[i]);
    },
    gravityAndScore() {
      const game = new NumberLink(() => 0);
      game.start();
      game.board.fill(0);
      game.board[0] = game.board[1] = 2;
      const result = game.link([0, 1]);
      return result.value === 4 && game.score === 4 && game.turns === 1 &&
        game.board[26] === 4 && game.board.every(Boolean) && result.drops.length === SIZE && !game.begin(0);
    },
    atomicInvalidLink() {
      const game = new NumberLink();
      game.start();
      return !game.link([0, 1, 29]) && !game.link([0, 1, 0, 1]) && !game.turns && !game.path.length;
    },
    liveTickAndPause() {
      const game = new NumberLink();
      game.step(0.01);
      if (game.tick !== 0) return false;
      game.start();
      game.step(0.01);
      game.pause();
      game.step(0.01);
      if (game.tick !== 1) return false;
      game.resume();
      game.step(0.01);
      return game.tick === 2;
    },
    winAdvanceAndLoss() {
      const game = new NumberLink(() => 0);
      game.start();
      game.link([0, 1, 2, 3, 4]);
      game.step(FALL_TIME);
      if (game.phase !== 'win' || !game.next() || game.level !== 1 || game.turns !== 0) return false;
      game.turns = game.stage.moves - 1;
      game.link([10, 11]);
      game.step(FALL_TIME);
      return game.phase === 'loss' && game.start() && game.turns === 0;
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? 'Verified on a fresh simulation.' : 'Unexpected simulation result.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
