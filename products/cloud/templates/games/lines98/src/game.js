import { LEVELS, LINE_LENGTH, MAX_DT, SIZE } from './config.js';

const AXES = [[1, 0], [0, 1], [1, 1], [1, -1]];
const inside = (x, y) => x >= 0 && x < SIZE && y >= 0 && y < SIZE;
const indexOf = (x, y) => y * SIZE + x;
const validCell = cell => Number.isInteger(cell) && cell >= 0 && cell < SIZE * SIZE;

export function findPath(board, from, to) {
  if (!validCell(from) || !validCell(to) || !board[from] || board[to]) return null;
  const previous = Array(board.length).fill(-1);
  const queue = [from];
  previous[from] = from;
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    if (current === to) {
      const path = [to];
      while (path.at(-1) !== from) path.push(previous[path.at(-1)]);
      return path.reverse();
    }
    const x = current % SIZE, y = Math.floor(current / SIZE);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const next = indexOf(x + dx, y + dy);
      if (inside(x + dx, y + dy) && !board[next] && previous[next] === -1) {
        previous[next] = current;
        queue.push(next);
      }
    }
  }
  return null;
}

export function findLines(board, anchors) {
  const lines = new Map();
  for (const cell of anchors) {
    const color = board[cell];
    if (!color) continue;
    for (const [dx, dy] of AXES) {
      let x = cell % SIZE, y = Math.floor(cell / SIZE);
      while (inside(x - dx, y - dy) && board[indexOf(x - dx, y - dy)] === color) {
        x -= dx;
        y -= dy;
      }
      const cells = [];
      while (inside(x, y) && board[indexOf(x, y)] === color) {
        cells.push(indexOf(x, y));
        x += dx;
        y += dy;
      }
      if (cells.length >= LINE_LENGTH) lines.set(cells.join(','), cells);
    }
  }
  return [...lines.values()];
}

export function openingBoard(level) {
  const board = Array(SIZE * SIZE).fill(0);
  level.rows.forEach((row, y) => {
    [...row].forEach((tile, x) => {
      if (tile !== '.') board[indexOf(x, y)] = tile.charCodeAt(0) - 64;
    });
  });
  return board;
}

export class Game {
  constructor() {
    this.tick = 0;
    this.selectLevel(0);
  }

  selectLevel(index) {
    if (!Number.isInteger(index) || !LEVELS[index]) return false;
    this.level = index;
    this.reset('title');
    return true;
  }

  reset(phase = 'playing') {
    const stage = LEVELS[this.level];
    this.phase = phase;
    this.board = openingBoard(stage);
    this.randomState = (0x79b41d + this.level * 0x14c92f) >>> 0;
    this.queue = this.rollBatch();
    this.score = 0;
    this.lines = 0;
    this.moves = 0;
    this.streak = 0;
    this.selected = null;
    this.cooldown = 0;
    this.events = [];
  }

  random() {
    this.randomState = (Math.imul(1664525, this.randomState) + 1013904223) >>> 0;
    return this.randomState / 4294967296;
  }

  rollBatch() {
    const { colors, batch } = LEVELS[this.level];
    return Array.from({ length: batch }, () => 1 + Math.floor(this.random() * colors));
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.cooldown = Math.max(0, this.cooldown - Math.min(dt, MAX_DT));
  }

  tap(cell) {
    if (this.phase !== 'playing' || this.cooldown > 0 || !validCell(cell)) return false;
    if (this.board[cell]) {
      this.selected = this.selected === cell ? null : cell;
      if (this.selected !== null) this.events.push({ type: 'select', color: this.board[cell] });
      return true;
    }
    return this.selected !== null && this.move(this.selected, cell);
  }

  move(from, to) {
    if (this.phase !== 'playing' || this.cooldown > 0) return false;
    const path = findPath(this.board, from, to);
    if (!path) {
      if (validCell(to)) this.events.push({ type: 'blocked', cell: to });
      return false;
    }
    const color = this.board[from];
    this.board[from] = 0;
    this.board[to] = color;
    this.moves++;
    this.selected = null;
    this.cooldown = Math.min(.31, .13 + path.length * .018);
    this.events.push({ type: 'move', path, color, duration: this.cooldown });
    if (!this.clearLines([to], true)) {
      this.streak = 0;
      this.spawn();
    } else if (!this.board.some(Boolean) && this.lines < LEVELS[this.level].goal) {
      this.spawn();
    }
    if (this.lines >= LEVELS[this.level].goal) this.phase = 'victory';
    else if (this.board.every(Boolean)) this.phase = 'gameover';
    if (this.phase !== 'playing') this.events.push({ type: this.phase });
    return true;
  }

  clearLines(anchors, earned) {
    const lines = findLines(this.board, anchors);
    if (!lines.length) return false;
    const cells = [...new Set(lines.flat())].map(cell => ({ cell, color: this.board[cell] }));
    cells.forEach(({ cell }) => { this.board[cell] = 0; });
    if (earned) this.streak++;
    const multiplier = Math.max(1, Math.min(this.streak, 5));
    const points = (cells.length * 20 + (lines.length - 1) * 50) * multiplier;
    this.score += points;
    this.lines += lines.length;
    this.events.push({ type: 'clear', cells, lines, points, multiplier });
    return true;
  }

  spawn() {
    const free = this.board.flatMap((color, cell) => color ? [] : [cell]);
    const cells = [];
    for (const color of this.queue) {
      if (!free.length) break;
      const [cell] = free.splice(Math.floor(this.random() * free.length), 1);
      this.board[cell] = color;
      cells.push({ cell, color });
    }
    this.queue = this.rollBatch();
    this.events.push({ type: 'spawn', cells });
    this.clearLines(cells.map(({ cell }) => cell), false);
  }
}

export function runSelfTests() {
  const check = (test, detail) => {
    try {
      return { pass: Boolean(test()), detail };
    } catch (error) {
      return { pass: false, detail: `${detail} (${error.message})` };
    }
  };
  const started = () => {
    const game = new Game();
    game.reset();
    return game;
  };
  return {
    handcraftedStages: check(() => LEVELS.length === 10 && LEVELS.every(level => {
      const board = openingBoard(level);
      return level.rows.length <= SIZE && level.rows.every(row => row.length <= SIZE)
        && board.every(color => color >= 0 && color <= level.colors)
        && board.some(Boolean) && !findLines(board, [...board.keys()]).length;
    }), 'All ten authored boards open with valid colors and no pre-cleared lines.'),
    routeAround: check(() => {
      const board = Array(SIZE * SIZE).fill(0);
      board[0] = board[1] = 1;
      return findPath(board, 0, 2)?.join() === '0,9,10,11,2';
    }, 'A piece takes an orthogonal detour around a blocker.'),
    unreachable: check(() => {
      const game = started();
      game.board.fill(0);
      game.board[0] = game.board[1] = game.board[SIZE] = 1;
      return !game.move(0, SIZE + 1) && game.moves === 0 && game.board[0] === 1;
    }, 'An enclosed piece cannot jump and an invalid move spends no turn.'),
    crossingLines: check(() => {
      const game = started();
      game.board.fill(0);
      [20, 30, 40, 50, 60, 24, 32, 48, 56].forEach(cell => { game.board[cell] = 2; });
      return game.clearLines([40, 20], true) && game.lines === 2
        && game.score === 230 && !game.board.some(Boolean);
    }, 'Intersecting diagonals count as two lines and their shared stone scores once.'),
    forecast: check(() => {
      const game = started();
      game.board.fill(0);
      game.board[0] = 1;
      const preview = game.queue.join();
      return game.move(0, 1) && game.events.find(event => event.type === 'spawn')
        ?.cells.map(piece => piece.color).join() === preview;
    }, 'A non-clearing move places the forecast colors.'),
    clearAndWin: check(() => {
      const game = started();
      game.lines = LEVELS[0].goal - 1;
      return game.move(23, 32) && game.phase === 'victory' && game.score === 100
        && game.events.every(event => event.type !== 'spawn');
    }, 'A successful line skips the batch and reaches victory at the goal.'),
    lossAndClock: check(() => {
      const game = started();
      game.update(.016);
      game.phase = 'paused';
      game.update(.016);
      game.phase = 'playing';
      game.board = game.board.map((_, cell) => 1 + (cell % SIZE + Math.floor(cell / SIZE) * 2) % 5);
      game.board[1] = 0;
      game.queue = [2, 3, 4];
      return game.move(0, 1) && game.phase === 'gameover' && game.tick === 1;
    }, 'A full board ends the round, and a paused update leaves the tick unchanged.'),
  };
}
