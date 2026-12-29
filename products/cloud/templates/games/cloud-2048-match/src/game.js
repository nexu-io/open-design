import { FIELD, STAGES, TIMING } from './config.js';

export function fits(board, column, value) {
  const stack = board[column];
  return Boolean(stack && (stack.length < FIELD.rows || stack.at(-1) === value));
}

// The falling cloud keeps its column. Gravity closes the gap left by its partner.
export function nextMerge(board, column, row) {
  const value = board[column][row];
  if (row > 0 && board[column][row - 1] === value) return { column, row: row - 1 };
  for (const side of [column - 1, column + 1]) {
    if (board[side]?.[row] === value) return { column: side, row };
  }
  return null;
}

export class Game {
  phase = 'title';
  tick = 0;
  events = [];
  motion = null;

  constructor(level = 0) {
    this.select(level);
  }

  select(level) {
    if (!Number.isInteger(level) || !STAGES[level]) return false;
    this.level = level;
    this.stage = STAGES[level];
    if (this.phase === 'title') this.board = this.stage.stacks.map(stack => [...stack]);
    return true;
  }

  start(level = this.level) {
    if (!this.select(level)) return false;
    this.board = this.stage.stacks.map(stack => [...stack]);
    this.score = 0;
    this.moves = 0;
    this.chain = 0;
    this.bestChain = 0;
    this.peak = Math.max(...this.board.flat());
    this.supply = 0;
    this.seed = (this.level + 1) * 9199;
    this.active = this.draw();
    this.next = this.draw();
    this.motion = null;
    this.events.length = 0;
    this.phase = 'playing';
    this.events.push({ type: 'start' });
    return true;
  }

  draw() {
    const prescribed = this.stage.supply[this.supply++];
    if (prescribed) return prescribed;
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    const base = this.level < 3 ? 2 : 4;
    const roll = this.seed / 4294967296;
    return roll < .40 ? base : roll < .75 ? base * 2 : roll < .94 ? base * 4 : base * 8;
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.phase = 'paused';
    this.events.push({ type: 'pause' });
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    this.events.push({ type: 'resume' });
    return true;
  }

  title() {
    this.phase = 'title';
    this.motion = null;
    this.events.length = 0;
    this.select(this.level);
    return true;
  }

  drop(column) {
    if (this.phase !== 'playing' || this.motion || !Number.isInteger(column) || !this.board[column]) return false;
    if (!fits(this.board, column, this.active)) {
      this.events.push({ type: 'blocked', column });
      return false;
    }
    this.moves++;
    this.chain = 0;
    const row = this.board[column].length;
    const time = TIMING.drop + (FIELD.rows - row) * .014;
    this.motion = { type: 'drop', column, row, value: this.active, time, left: time };
    return true;
  }

  advance(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    if (!this.motion) return;
    this.motion.left -= Math.min(dt, TIMING.maxFrame);
    if (this.motion.left > 0) return;
    const { type, column, row, value } = this.motion;
    if (type === 'drop') {
      this.board[column].push(value);
      this.events.push({ type: 'land', column, row, value });
    }
    this.resolve(column, row);
  }

  resolve(column, row) {
    const partner = nextMerge(this.board, column, row);
    if (partner) {
      const value = this.board[column][row] * 2;
      this.board[partner.column].splice(partner.row, 1);
      const destination = partner.column === column ? row - 1 : row;
      this.board[column][destination] = value;
      this.chain++;
      this.bestChain = Math.max(this.bestChain, this.chain);
      this.peak = Math.max(this.peak, value);
      const points = value * this.chain;
      this.score += points;
      this.motion = { type: 'merge', column, row: destination, from: partner, time: TIMING.merge, left: TIMING.merge };
      this.events.push({ type: 'merge', column, row: destination, value, chain: this.chain, points });
      return;
    }

    this.motion = null;
    if (this.peak >= this.stage.goal) {
      this.finish('victory');
      return;
    }
    this.active = this.next;
    this.next = this.draw();
    if (this.moves >= this.stage.moves || !this.board.some((_, lane) => fits(this.board, lane, this.active))) {
      this.finish('gameover');
    }
  }

  finish(phase) {
    this.phase = phase;
    this.events.push({ type: phase });
  }
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, verify) {
    try {
      const pass = Boolean(verify());
      results[name] = { pass, detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }
  function settle(game) {
    for (let frame = 0; game.motion && frame < 100; frame++) game.advance(.05);
  }
  check('stage reset', 'Restart restores the authored stacks, opening queue and score.', () => {
    const game = new Game(1);
    game.start();
    game.drop(0);
    settle(game);
    game.start();
    return game.moves === 0 && game.score === 0 && game.active === 4 && game.board[0].length === 2;
  });
  check('cascade and score', 'Two drops produce an 8 → 16 → 32 chain for 136 points.', () => {
    const game = new Game();
    game.start();
    game.drop(2);
    settle(game);
    game.drop(2);
    settle(game);
    return game.board[2].join() === '32' && game.bestChain === 3 && game.score === 136;
  });
  check('side merge and gravity', 'An adjacent match removes its partner and collapses the stack.', () => {
    const game = new Game();
    game.start();
    game.board = [[4, 16], [], [], [], []];
    game.drop(1);
    settle(game);
    return game.board[0].join() === '16' && game.board[1].join() === '8';
  });
  check('full columns', 'A full lane rejects a non-match and accepts a top merge.', () => {
    const game = new Game();
    game.start();
    game.board[0] = [2, 4, 2, 4, 2, 4, 8];
    if (game.drop(0) || game.moves) return false;
    game.active = 8;
    game.drop(0);
    settle(game);
    return game.board[0].length === FIELD.rows && game.board[0].at(-1) === 16;
  });
  check('simulation clock', 'Only live simulation updates tick and pause freezes the active drop.', () => {
    const game = new Game();
    game.advance(.05);
    game.start();
    game.drop(0);
    game.advance(.05);
    const left = game.motion.left;
    game.pause();
    game.advance(.05);
    if (game.tick !== 1 || game.motion.left !== left || game.drop(1)) return false;
    game.resume();
    return game.tick === 1 && game.motion.left === left;
  });
  check('stage outcomes', 'Reaching the target wins and exhausting the drop limit loses.', () => {
    const winner = new Game();
    winner.start();
    winner.board[2] = [16];
    winner.active = 16;
    winner.drop(2);
    settle(winner);
    const loser = new Game();
    loser.start();
    loser.moves = loser.stage.moves - 1;
    loser.drop(4);
    settle(loser);
    return winner.phase === 'victory' && loser.phase === 'gameover';
  });
  return results;
}
