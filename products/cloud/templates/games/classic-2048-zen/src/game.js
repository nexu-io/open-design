import { CELL_COUNT, FOUR_CHANCE, STAGES, TITLE_BOARD } from './config.js';

export const DIRECTIONS = ['left', 'up', 'right', 'down'];

function linesFor(direction) {
  const vertical = direction === 'up' || direction === 'down';
  const reverse = direction === 'down' || direction === 'right';
  return Array.from({ length: CELL_COUNT }, (_, line) =>
    Array.from({ length: CELL_COUNT }, (_, pos) => {
      const step = reverse ? CELL_COUNT - 1 - pos : pos;
      return vertical ? step * CELL_COUNT + line : line * CELL_COUNT + step;
    }),
  );
}

export function slide(board, direction) {
  const next = board.map(() => 0);
  const travel = [];
  const merges = [];
  for (const line of linesFor(direction)) {
    const occupied = line.filter(index => board[index]);
    let output = 0;
    for (let i = 0; i < occupied.length; i++) {
      const from = occupied[i];
      const to = line[output++];
      const value = board[from];
      travel.push({ from, to, value });
      if (value === board[occupied[i + 1]]) {
        travel.push({ from: occupied[++i], to, value });
        next[to] = value * 2;
        merges.push({ index: to, value: next[to] });
      } else {
        next[to] = value;
      }
    }
  }
  return {
    board: next,
    travel,
    merges,
    changed: travel.some(tile => tile.from !== tile.to),
    points: merges.reduce((sum, tile) => sum + tile.value, 0),
  };
}

export function canMove(board) {
  return board.includes(0) || board.some((value, index) =>
    (index % CELL_COUNT < CELL_COUNT - 1 && board[index + 1] === value) ||
    board[index + CELL_COUNT] === value,
  );
}

function spawn(board, random) {
  const vacancies = board.map((value, index) => value ? -1 : index).filter(index => index >= 0);
  if (vacancies.length === 0) return -1;
  const index = vacancies[Math.floor(random() * vacancies.length)];
  board[index] = random() < FOUR_CHANCE ? 4 : 2;
  return index;
}

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.title();
  }

  title() {
    this.level = 0;
    this.reset('ready', [...TITLE_BOARD]);
  }

  reset(phase, board) {
    Object.assign(this, {
      board, phase, result: null, score: 0, moves: 0, tick: 0, combo: 0, endless: false,
    });
  }

  start(level = this.level) {
    this.level = level;
    const opening = STAGES[level].opening;
    const board = opening ? [...opening] : Array(CELL_COUNT ** 2).fill(0);
    if (!opening) {
      spawn(board, this.random);
      spawn(board, this.random);
    }
    this.reset('playing', board);
  }

  move(direction) {
    if (this.phase !== 'playing' || !DIRECTIONS.includes(direction)) return null;
    const turn = slide(this.board, direction);
    if (!turn.changed) return null;
    this.board = turn.board;
    turn.spawned = spawn(this.board, this.random);
    this.score += turn.points;
    this.moves++;
    this.combo = turn.merges.length ? this.combo + 1 : 0;
    if (!this.endless && this.highest >= STAGES[this.level].goal) {
      this.finish('win');
    } else if (!canMove(this.board)) {
      this.finish('loss');
    }
    return turn;
  }

  finish(result) {
    this.phase = result;
    this.result = result;
  }

  continueRun() {
    if (this.phase !== 'win') return false;
    this.endless = true;
    this.phase = 'playing';
    this.result = null;
    if (!canMove(this.board)) this.finish('loss');
    return true;
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  get highest() {
    return Math.max(...this.board);
  }
}

export function runSelfTests() {
  const tests = {};
  function check(name, detail, test) {
    try {
      tests[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      tests[name] = { pass: false, detail: error.message };
    }
  }
  const fresh = () => new Game(() => 0.5);
  const boardWith = (...values) => [...values, ...Array(CELL_COUNT ** 2 - values.length).fill(0)];

  check('singleMergePerTile', 'Four twos yield two fours and eight points.', () => {
    const turn = slide(boardWith(2, 2, 2, 2), 'left');
    return turn.board.slice(0, 4).join() === '4,4,0,0' && turn.points === 8;
  });
  check('directionalOrder', 'Right and down merge from the destination edge.', () => {
    const horizontal = slide(boardWith(2, 2, 2), 'right').board;
    const vertical = slide(horizontal, 'down').board;
    return horizontal.slice(0, 4).join() === '0,0,2,4' && vertical.slice(-4).join() === '0,0,2,4';
  });
  check('classicOpening', 'Classic starts with two tiles and reset counters.', () => {
    const game = fresh();
    game.start(0);
    return game.board.filter(Boolean).length === 2 && game.moves === 0 && game.tick === 0;
  });
  check('legalTurnOnly', 'Only changed turns add a tile and count as a move.', () => {
    const game = fresh();
    game.start(0);
    game.board = boardWith(2);
    return game.move('left') === null && game.moves === 0 && game.move('right').spawned >= 0 &&
      game.moves === 1 && game.board.filter(Boolean).length === 2;
  });
  check('stageWinAndContinue', 'Reaching a stage goal sets win and can continue in endless play.', () => {
    const game = fresh();
    game.start(1);
    game.board = boardWith(16, 16);
    game.move('left');
    return game.phase === 'win' && game.result === 'win' && game.score === 32 &&
      game.continueRun() && game.phase === 'playing' && game.result === null;
  });
  check('fullBoardLoss', 'A full board with no adjacent matches loses after a spawn.', () => {
    const game = fresh();
    game.start(0);
    game.board = [4, 8, 4, 0, 4, 8, 4, 8, 8, 4, 8, 4, 4, 8, 4, 8];
    game.move('right');
    return game.phase === 'loss' && game.result === 'loss' && !canMove(game.board);
  });
  check('stageResetAndPause', 'Each handcrafted opening can move and pause preserves the board.', () => {
    const game = fresh();
    return STAGES.slice(1).every((stage, index) => {
      game.start(index + 1);
      return game.board !== stage.opening && game.board.join() === stage.opening.join() &&
        DIRECTIONS.some(direction => slide(game.board, direction).changed) &&
        game.pause() && game.move('left') === null && game.resume() && game.score === 0;
    });
  });
  return tests;
}
