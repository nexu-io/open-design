import { DIRECTIONS, LEVELS, SETTINGS } from './config.js';

const opposite = { R: 'L', L: 'R', U: 'D', D: 'U' };
const wrap = (value, size) => (value % size + size) % size;
const countMatches = (board, target) => board.reduce(
  (count, tile, index) => count + Number(tile === target[index]), 0,
);

export function shiftBoard(board, size, direction, line) {
  const { x, y } = DIRECTIONS[direction];
  const shifted = board.slice();
  for (let offset = 0; offset < size; offset++) {
    const index = x ? line * size + offset : offset * size + line;
    const next = wrap(offset + x + y, size);
    shifted[x ? line * size + next : next * size + line] = board[index];
  }
  return shifted;
}

function stageData(level) {
  const target = level.target.join('').split('');
  const size = level.target.length;
  const scramble = level.scramble.split(' ').map(([direction, line]) => [direction, Number(line) - 1]);
  const board = scramble.reduce((current, [direction, line]) => shiftBoard(current, size, direction, line), target);
  const solution = scramble.reverse().map(([direction, line]) => [opposite[direction], line]);
  return { target, size, board, solution };
}

export class Puzzle {
  constructor() {
    this.tick = 0;
    this.load(0, 'title');
  }

  load(index, phase = 'playing') {
    if (!Number.isInteger(index) || index < 0 || index >= LEVELS.length) return false;
    this.index = index;
    this.level = LEVELS[index];
    Object.assign(this, stageData(this.level));
    this.phase = phase;
    this.matches = countMatches(this.board, this.target);
    this.history = [];
    this.moves = 0;
    this.score = 0;
    this.combo = 0;
    this.stars = 0;
    this.time = 0;
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.time += dt;
  }

  shift(direction, line) {
    if (this.phase !== 'playing' || !Object.hasOwn(DIRECTIONS, direction) ||
        !Number.isInteger(line) || line < 0 || line >= this.size) return null;
    const before = this.board;
    const previousMatches = this.matches;
    this.history.push({ board: before, matches: previousMatches, score: this.score, combo: this.combo, direction, line });
    this.board = shiftBoard(before, this.size, direction, line);
    this.matches = countMatches(this.board, this.target);
    this.moves++;
    const amount = this.matches - previousMatches;
    this.combo = amount > 0 ? this.combo + 1 : 0;
    const points = Math.max(0, amount) * SETTINGS.matchPoints * this.combo;
    this.score += points;
    if (this.matches === this.board.length) {
      this.phase = 'victory';
      this.stars = this.moves <= this.level.par ? 3 : this.moves <= this.level.par + 4 ? 2 : 1;
      this.score += SETTINGS.clearPoints + (this.level.budget - this.moves) * 75;
    } else if (this.moves === this.level.budget) {
      this.phase = 'gameover';
    }
    return { before, direction, line, points, combo: this.combo, phase: this.phase };
  }

  undo() {
    if (!['playing', 'gameover'].includes(this.phase) || !this.history.length) return null;
    const before = this.board;
    const { board, matches, score, combo, direction, line } = this.history.pop();
    Object.assign(this, { board, matches, score, combo, phase: 'playing' });
    this.moves--;
    return { before, direction: opposite[direction], line, points: 0, combo: 0, phase: this.phase };
  }
}

export function verifyPuzzle() {
  const test = (name, detail, check) => [name, { pass: Boolean(check()), detail }];
  return Object.fromEntries([
    test('authored_stages', 'Ten square stages use valid symbols and open with a scrambled board.', () =>
      LEVELS.length === 10 && LEVELS.every((level) => {
        const { board, target, size, solution } = stageData(level);
        return level.target.every((row) => row.length === size) &&
          target.every((tile) => Object.hasOwn(DIRECTIONS, tile)) &&
          solution.every(([direction, line]) => Object.hasOwn(DIRECTIONS, direction) && line >= 0 && line < size) &&
          countMatches(board, target) < board.length && solution.length === level.par && level.par < level.budget;
      })),
    test('stage_solutions', 'The authored solution clears every stage within its three-star target.', () =>
      LEVELS.every((_, index) => {
        const puzzle = new Puzzle();
        puzzle.load(index);
        for (const [direction, line] of puzzle.solution) puzzle.shift(direction, line);
        return puzzle.phase === 'victory' && puzzle.stars === 3 && puzzle.matches === puzzle.board.length;
      })),
    test('cyclic_shifts', 'Rows and columns wrap in both directions and each shift is reversible.', () => {
      const board = 'RUDLRULDD'.split('');
      const row = shiftBoard(board, 3, 'R', 0);
      const column = shiftBoard(board, 3, 'U', 0);
      return row.join('') === 'DRULRULDD' && column.join('') === 'LUDLRURDD' &&
        shiftBoard(row, 3, 'L', 0).join('') === board.join('') &&
        shiftBoard(column, 3, 'D', 0).join('') === board.join('');
    }),
    test('move_budget', 'Running out of shifts ends the stage, and undo recovers a shift.', () => {
      const puzzle = new Puzzle();
      puzzle.load(0);
      for (let move = 0; move < puzzle.level.budget; move++) puzzle.shift('R', 0);
      const lost = puzzle.phase === 'gameover' && !puzzle.shift('L', 1);
      puzzle.undo();
      return lost && puzzle.phase === 'playing' && puzzle.moves === puzzle.level.budget - 1;
    }),
    test('undo_scoring', 'Undo restores the board, score, match count, and streak.', () => {
      const puzzle = new Puzzle();
      puzzle.load(2);
      const { board, matches } = puzzle;
      const original = puzzle.shift(...puzzle.solution[0]);
      puzzle.undo();
      return original && puzzle.board === board && puzzle.matches === matches &&
        puzzle.moves === 0 && puzzle.score === 0 && puzzle.combo === 0;
    }),
    test('live_clock', 'Only a valid gameplay step advances the clock.', () => {
      const puzzle = new Puzzle();
      puzzle.step(0.02);
      puzzle.load(0);
      puzzle.step(0.02);
      puzzle.phase = 'paused';
      puzzle.step(0.02);
      return puzzle.tick === 1 && puzzle.time === 0.02;
    }),
    test('input_guards', 'Invalid lines, directions, and stage selections leave the board intact.', () => {
      const puzzle = new Puzzle();
      puzzle.load(0);
      return !puzzle.shift('toString', 0) && !puzzle.shift('R', 3) &&
        !puzzle.load(-1) && puzzle.moves === 0 && puzzle.index === 0;
    }),
  ]);
}
