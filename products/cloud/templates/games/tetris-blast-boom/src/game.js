import { BONUS_PIECES, GRID, LEVELS, SCORE, SHAPES, TRAY_SIZE } from './config.js';

const cellIndex = (col, row) => row * GRID + col;

export function fits(board, piece, col, row) {
  return Boolean(piece && Number.isInteger(col) && Number.isInteger(row) &&
    col >= 0 && row >= 0 && col + piece.width <= GRID && row + piece.height <= GRID &&
    piece.cells.every(([x, y]) => !board[cellIndex(col + x, row + y)]));
}

export function canMove(board, tray) {
  return tray.some(piece => {
    if (!piece) return false;
    for (let row = 0; row <= GRID - piece.height; row++) {
      for (let col = 0; col <= GRID - piece.width; col++) {
        if (fits(board, piece, col, row)) return true;
      }
    }
    return false;
  });
}

function makeBoard(level) {
  const board = Array.from({ length: GRID ** 2 }, (_, index) => {
    const col = index % GRID;
    const row = Math.floor(index / GRID);
    const filled = level.rows.includes(row) || level.columns.includes(col) ||
      level.accents?.some(([x, y]) => x === col && y === row);
    return filled ? 1 + (col * 2 + row * 3 + Math.floor(col / 3)) % 7 : 0;
  });
  for (const [name, col, row, carve = true] of level.plan) {
    if (!carve) continue;
    for (const [x, y] of SHAPES[name].cells) board[cellIndex(col + x, row + y)] = 0;
  }
  return board;
}

function completedLines(board) {
  const rows = [], columns = [];
  for (let line = 0; line < GRID; line++) {
    let row = true, column = true;
    for (let pos = 0; pos < GRID; pos++) {
      row &&= Boolean(board[cellIndex(pos, line)]);
      column &&= Boolean(board[cellIndex(line, pos)]);
    }
    if (row) rows.push(line);
    if (column) columns.push(line);
  }
  return { rows, columns };
}

export class Game {
  constructor() {
    this.reset(0, 'title');
  }

  reset(index = this.stage, phase = 'playing') {
    if (!Number.isInteger(index) || !LEVELS[index]) return false;
    this.stage = index;
    this.phase = phase;
    this.level = LEVELS[index];
    this.goal = this.level.rows.length + this.level.columns.length;
    this.board = makeBoard(this.level);
    this.cursor = 0;
    this.random = 173 + 97 * index;
    this.score = 0;
    this.lines = 0;
    this.chain = 0;
    this.bestChain = 0;
    this.moves = 0;
    this.tick = 0;
    this.elapsed = 0;
    this.refill();
    return true;
  }

  refill() {
    this.tray = Array.from({ length: TRAY_SIZE }, () => {
      const index = this.cursor++;
      const planned = this.level.plan[index];
      this.random = (1664525 * this.random + 1013904223) >>> 0;
      const name = planned?.[0] ?? BONUS_PIECES[this.random % BONUS_PIECES.length];
      return { ...SHAPES[name], name, color: (index * 2 + this.stage + 1) % 7 + 1 };
    });
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
  }

  place(slot, col, row) {
    if (this.phase !== 'playing' || !Number.isInteger(slot)) return null;
    const piece = this.tray[slot];
    if (!fits(this.board, piece, col, row)) return null;

    const placed = piece.cells.map(([x, y]) => ({ x: col + x, y: row + y, color: piece.color }));
    for (const cell of placed) this.board[cellIndex(cell.x, cell.y)] = cell.color;
    this.tray[slot] = null;
    this.moves++;

    const { rows, columns } = completedLines(this.board);
    const lineCount = rows.length + columns.length;
    const cleared = [];
    if (lineCount) {
      this.board.forEach((color, index) => {
        const x = index % GRID, y = Math.floor(index / GRID);
        if (!rows.includes(y) && !columns.includes(x)) return;
        cleared.push({ x, y, color });
        this.board[index] = 0;
      });
    }

    this.chain = lineCount ? this.chain + 1 : 0;
    this.bestChain = Math.max(this.bestChain, this.chain);
    this.lines += lineCount;
    const points = piece.cells.length * SCORE.cell + lineCount * SCORE.line +
      Math.max(0, lineCount - 1) * SCORE.multi + Math.max(0, this.chain - 1) * SCORE.chain;
    this.score += points;

    if (this.lines >= this.goal) {
      this.phase = 'victory';
    } else {
      if (this.tray.every(piece => !piece)) this.refill();
      if (!canMove(this.board, this.tray)) this.phase = 'gameover';
    }
    return { placed, cleared, rows, columns, points, lineCount, chain: this.chain };
  }
}

export function runSelfTests() {
  const checks = {
    openingState() {
      const game = new Game();
      return game.phase === 'title' && game.board.length === 64 && game.tray.length === TRAY_SIZE;
    },
    placementValidation() {
      const game = new Game();
      game.reset();
      const before = JSON.stringify(game);
      return !game.place(0, -1, 7) && !game.place(0, 0, 7) && !game.place(0, 3.5, 7) &&
        JSON.stringify(game) === before;
    },
    crossingClear() {
      const game = new Game();
      game.reset(1);
      game.place(0, 6, 3);
      game.place(1, 2, 6);
      const hit = game.place(2, 6, 6);
      return hit.rows[0] === 6 && hit.columns[0] === 6 && hit.cleared.length === 15 &&
        game.lines === 2 && game.phase === 'victory';
    },
    chainAndScoring() {
      const game = new Game();
      game.reset();
      const first = game.place(0, 3, 7), second = game.place(1, 1, 6);
      return second.chain === 2 && game.bestChain === 2 && game.score === first.points + second.points &&
        second.points > first.points + SCORE.cell && game.moves === 2;
    },
    blockedTray() {
      const game = new Game();
      game.reset();
      game.board.fill(0);
      for (let index = 0; index < GRID ** 2; index++) {
        if ((index + Math.floor(index / GRID)) % 2 === 0) game.board[index] = 1;
      }
      game.tray[0] = { ...SHAPES.dot, color: 2 };
      game.place(0, 1, 0);
      return game.phase === 'gameover' && !canMove(game.board, game.tray);
    },
    authoredSolutions() {
      for (const [index, level] of LEVELS.entries()) {
        const game = new Game();
        game.reset(index);
        for (const [step, [, col, row]] of level.plan.entries()) {
          if (!game.place(step % TRAY_SIZE, col, row)) {
            throw Error(`Stage ${index + 1}, move ${step + 1} could not be placed`);
          }
          if (game.phase === 'victory') break;
        }
        if (game.phase !== 'victory') throw Error(`Stage ${index + 1} ended with ${game.lines}/${game.goal} lines`);
      }
      return true;
    },
    simulationTick() {
      const game = new Game();
      game.update(0.02);
      game.reset();
      game.update(0.02);
      game.phase = 'paused';
      game.update(0.02);
      return game.tick === 1 && game.elapsed === 0.02;
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? 'Passed' : 'Unexpected simulation state' }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}
