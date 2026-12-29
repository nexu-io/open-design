import { ENDLESS, PALETTE, PIECES, SCORING, SIZE, STAGES } from './config.js';

const spaces = Array.from({ length: SIZE }, (_, i) => i);
const indexAt = (x, y) => y * SIZE + x;

export function makeBoard(rows = []) {
  const board = Array(SIZE * SIZE).fill(0);
  rows.forEach((row, i) => [...row].forEach((color, x) => {
    board[indexAt(x, SIZE - rows.length + i)] = Number(color) || 0;
  }));
  return board;
}

export function fits(board, piece, x, y) {
  return Boolean(piece && Number.isInteger(x) && Number.isInteger(y) &&
    x >= 0 && y >= 0 && x + piece.width <= SIZE && y + piece.height <= SIZE &&
    piece.cells.every(([dx, dy]) => !board[indexAt(x + dx, y + dy)]));
}

function fullLines(board) {
  return {
    rows: spaces.filter(y => spaces.every(x => board[indexAt(x, y)])),
    cols: spaces.filter(x => spaces.every(y => board[indexAt(x, y)])),
  };
}

function boardWith(board, piece, x, y) {
  const next = board.slice();
  piece.cells.forEach(([dx, dy]) => { next[indexAt(x + dx, y + dy)] = piece.color; });
  return next;
}

export class Game {
  constructor() {
    this.tick = 0;
    this.reset(0, 'title');
  }

  reset(level = this.level, phase = 'playing') {
    this.level = level;
    this.stage = STAGES[level] ?? ENDLESS;
    this.phase = phase;
    this.board = makeBoard(this.stage.rows);
    this.score = 0;
    this.lines = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.moves = 0;
    this.reason = '';
    this.deal = 0;
    this.randomState = (level + 2) * 937;
    this.refill();
  }

  refill() {
    const { trays, pool } = this.stage;
    const names = trays[this.deal] ?? Array.from({ length: 3 }, () => {
      this.randomState = (Math.imul(this.randomState, 1664525) + 1013904223) >>> 0;
      return pool[this.randomState % pool.length];
    });
    this.tray = names.map((name, slot) => ({
      ...PIECES[name], name, color: 1 + (this.level + this.deal * 2 + slot) % PALETTE.length,
    }));
    this.deal++;
  }

  preview(slot, x, y) {
    const piece = this.tray[slot];
    if (!fits(this.board, piece, x, y)) return null;
    return fullLines(boardWith(this.board, piece, x, y));
  }

  playable() {
    return this.tray.some(piece => piece &&
      spaces.some(y => spaces.some(x => fits(this.board, piece, x, y))));
  }

  step(dt) {
    if (this.phase === 'playing' && dt > 0) this.tick++;
  }

  place(slot, x, y) {
    if (this.phase !== 'playing') return null;
    const preview = this.preview(slot, x, y);
    if (!preview) return null;
    const piece = this.tray[slot];
    this.board = boardWith(this.board, piece, x, y);
    const { rows, cols } = preview;
    const lines = rows.length + cols.length;
    const cleared = [];
    this.board.forEach((color, index) => {
      const col = index % SIZE;
      const row = Math.floor(index / SIZE);
      if (rows.includes(row) || cols.includes(col)) {
        cleared.push({ x: col, y: row, color });
        this.board[index] = 0;
      }
    });
    this.combo = lines ? this.combo + 1 : 0;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const bonus = Math.max(0, lines + this.combo - 2);
    const points = piece.cells.length * SCORING.block + lines * (SCORING.line + SCORING.chain * bonus);
    this.score += points;
    this.lines += lines;
    this.moves++;
    this.tray[slot] = null;
    if (this.tray.every(piece => !piece)) this.refill();
    if (this.stage.goal && this.lines >= this.stage.goal) {
      this.phase = 'victory';
    } else if (this.stage.moves && this.moves >= this.stage.moves) {
      this.phase = 'gameover';
      this.reason = 'Out of moves';
    } else if (!this.playable()) {
      this.phase = 'gameover';
      this.reason = 'No pieces fit';
    }
    return { piece, x, y, rows, cols, cleared, lines, points, combo: this.combo };
  }
}

export function runSelfTests() {
  const results = {};
  const check = (name, detail, fn) => {
    try { results[name] = { pass: Boolean(fn(new Game())), detail }; }
    catch (error) { results[name] = { pass: false, detail: String(error) }; }
  };
  check('placement', 'Overlap and out-of-bounds drops preserve the tray and score.', game => {
    game.reset();
    return !game.place(0, -1, 0) && !game.place(0, 0, 7) && game.score === 0 && game.tray.every(Boolean);
  });
  check('crossClear', 'A crossing clears two lines and counts the shared cell once.', game => {
    game.reset();
    game.board = makeBoard(['1111111.', '.......1', '.......1', '.......1',
      '.......1', '.......1', '.......1', '.......1']);
    game.tray[0] = { ...PIECES.dot, color: 1 };
    const event = game.place(0, 7, 0);
    return event.lines === 2 && event.cleared.length === 15 && game.board.every(cell => !cell);
  });
  check('stageWin', 'The first stage rewards two consecutive line clears.', game => {
    game.reset();
    game.place(0, 5, 7);
    const event = game.place(2, 6, 6);
    return game.phase === 'victory' && game.lines === 2 && event.combo === 2 && event.points === 160;
  });
  check('trayRefill', 'A new set of three pieces arrives after the third drop.', game => {
    game.reset(-1);
    game.place(0, 0, 0);
    game.place(1, 4, 0);
    game.place(2, 0, 3);
    return game.tray.every(Boolean) && game.deal === 2;
  });
  check('blockedBoard', 'A remaining tray with no legal position ends the run.', game => {
    game.reset(-1);
    game.board = makeBoard(['.111111.', '111111..', '11111.11', '1111.111',
      '111.1111', '11.11111', '1.111111', '.1111111']);
    game.tray[0] = { ...PIECES.dot, color: 1 };
    return Boolean(game.place(0, 0, 0)) && game.phase === 'gameover';
  });
  check('tick', 'Only simulation steps in play advance the tick counter.', game => {
    game.step(0.016);
    game.reset();
    game.step(0.016);
    game.phase = 'paused';
    game.step(0.016);
    return game.tick === 1;
  });
  return results;
}
