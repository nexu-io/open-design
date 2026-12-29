import { COLORS, RULES, STAGES, openingFor } from './config.js';

const { columns, rows, minChain, orbChain, blastRadius, chargeSize, relaxedMoves } = RULES;
const size = columns * rows;

export const cellAt = (row, col) => row * columns + col;
export const rowOf = index => Math.floor(index / columns);
export const colOf = index => index % columns;

function distance(index, other) {
  return Math.hypot(rowOf(index) - rowOf(other), colOf(index) - colOf(other));
}

const neighbors = Array.from({ length: size }, (_, cell) =>
  Array.from({ length: size }, (_, index) => index).filter(index => {
    const gap = distance(cell, index);
    return gap > 0 && gap <= Math.SQRT2;
  }),
);

export class Game {
  constructor() {
    this.level = 0;
    this.mode = 'classic';
    this.reset('title');
  }

  reset(state) {
    this.state = state;
    this.nextId = 1;
    this.seed = Math.imul(this.level + 13, 2654435761) >>> 0;
    this.events = [];
    this.chain = [];
    this.armed = false;
    this.busy = false;
    this.score = 0;
    this.popped = 0;
    this.longest = 0;
    this.blasts = 0;
    this.charge = 0;
    const stage = STAGES[this.level];
    this.moves = stage.moves + (this.mode === 'relaxed' ? relaxedMoves : 0);
    this.goals = stage.goals.map(([color, count]) => ({ color, count, left: count }));
    this.board = openingFor(stage).map(color => this.makeBall(color));
  }

  start() { this.reset('playing'); }
  title() { this.reset('title'); }

  setLevel(level) {
    if (this.state !== 'title' || !Number.isInteger(level) || !STAGES[level]) return false;
    this.level = level;
    this.title();
    return true;
  }

  setMode(mode) {
    if (this.state !== 'title' || !['classic', 'relaxed'].includes(mode)) return false;
    this.mode = mode;
    this.title();
    return true;
  }

  nextLevel() {
    if (this.state !== 'victory') return false;
    if (this.level === STAGES.length - 1) this.title();
    else {
      this.level++;
      this.start();
    }
    return true;
  }

  pause() {
    if (this.state !== 'playing') return false;
    this.cancel();
    this.state = 'paused';
    return true;
  }

  resume() {
    if (this.state !== 'paused') return false;
    this.state = 'playing';
    return true;
  }

  makeBall(color, orb = false) { return { id: this.nextId++, color, orb }; }

  rollColor() {
    this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0;
    return Math.floor(this.seed / 4294967296 * COLORS.length);
  }

  get ready() { return this.state === 'playing' && !this.busy; }

  arm() {
    if (!this.ready || this.charge < chargeSize) return false;
    this.cancel();
    this.armed = !this.armed;
    return true;
  }

  begin(index) {
    if (!this.ready || !this.board[index]) return false;
    this.cancel();
    if (this.armed) {
      this.armed = false;
      this.charge -= chargeSize;
      this.pop([], index);
      return true;
    }
    if (this.board[index].orb) {
      this.pop([], index);
      return true;
    }
    this.chain.push(index);
    this.events.push({ type: 'link', length: 1 });
    return true;
  }

  extend(index) {
    if (!this.ready || !this.chain.length || !this.board[index]) return false;
    const last = this.chain.at(-1);
    if (index === this.chain.at(-2)) {
      this.chain.pop();
      return true;
    }
    if (!neighbors[last].includes(index) || this.chain.includes(index) ||
        this.board[index].orb || this.board[index].color !== this.board[last].color) return false;
    this.chain.push(index);
    this.events.push({ type: 'link', length: this.chain.length });
    return true;
  }

  cancel() { this.chain = []; }

  release() {
    const chain = this.chain;
    this.cancel();
    if (!this.ready || chain.length < minChain) return false;
    this.pop(chain);
    return true;
  }

  pop(chain, blastAt) {
    const hit = new Set(chain);
    const blasts = new Set();
    const blast = center => {
      if (blasts.has(center)) return;
      blasts.add(center);
      for (let index = 0; index < size; index++) {
        if (distance(center, index) > blastRadius) continue;
        hit.add(index);
        if (this.board[index].orb) blast(index);
      }
    };
    if (blastAt !== undefined) blast(blastAt);

    const color = chain.length ? this.board[chain[0]].color : null;
    const drops = [...hit].map(index => ({ index, ...this.board[index] }));
    for (const ball of drops) {
      const goal = this.goals.find(item => item.color === ball.color);
      if (goal) goal.left = Math.max(0, goal.left - 1);
      this.board[ball.index] = null;
    }

    this.moves--;
    this.blasts += blasts.size;
    this.popped += hit.size;
    this.longest = Math.max(this.longest, chain.length);
    const points = hit.size * 100 + Math.max(0, chain.length - minChain) * 75 + blasts.size * 250;
    this.score += points;
    if (chain.length) this.charge = Math.min(chargeSize, this.charge + chain.length);
    const orb = chain.length >= orbChain ? chain.at(-1) : null;
    if (orb !== null) this.board[orb] = this.makeBall(color, true);

    const falls = this.refill();
    this.busy = true;
    this.events.push({ type: 'pop', drops, falls, blasts: [...blasts], orb, points, length: chain.length });
  }

  refill() {
    const falls = [];
    for (let col = 0; col < columns; col++) {
      let target = rows - 1;
      for (let row = rows - 1; row >= 0; row--) {
        const ball = this.board[cellAt(row, col)];
        if (!ball) continue;
        this.board[cellAt(target, col)] = ball;
        if (row !== target) falls.push({ id: ball.id, from: row, to: target });
        target--;
      }
      for (let row = target; row >= 0; row--) {
        const ball = this.makeBall(this.rollColor());
        this.board[cellAt(row, col)] = ball;
        falls.push({ id: ball.id, from: row - target - 1, to: row });
      }
    }
    return falls;
  }

  findChain() {
    for (let center = 0; center < size; center++) {
      const ball = this.board[center];
      if (ball.orb) continue;
      const matching = neighbors[center].filter(index =>
        !this.board[index].orb && this.board[index].color === ball.color,
      );
      if (matching.length >= 2) return [matching[0], center, matching[1]];
    }
    return [];
  }

  settle() {
    if (!this.busy) return;
    this.busy = false;
    if (this.goals.every(goal => goal.left === 0)) this.state = 'victory';
    else if (this.moves === 0) this.state = 'gameover';
    else if (!this.findChain().length && !this.board.some(ball => ball.orb)) {
      const color = this.board[0].color;
      const cells = [0, 1, 2];
      for (const index of cells) this.board[index].color = color;
      this.events.push({ type: 'mix', cells });
    }
  }

  drainEvents() { return this.events.splice(0); }

  stats() {
    return {
      score: this.score, level: this.level + 1, moves: this.moves, popped: this.popped,
      longest: this.longest, blasts: this.blasts, charge: this.charge, chain: this.chain.length,
      goalsRemaining: this.goals.reduce((sum, goal) => sum + goal.left, 0),
    };
  }
}

export function runSelfTests() {
  const results = {};
  const check = (name, detail, fn) => {
    try { results[name] = { pass: Boolean(fn()), detail }; }
    catch (error) { results[name] = { pass: false, detail: error.message }; }
  };
  const first = () => {
    const game = new Game();
    game.start();
    return game;
  };
  const trace = (game, cells) => {
    game.begin(cells[0]);
    cells.slice(1).forEach(cell => game.extend(cell));
    return game.release();
  };

  check('stage_openings', 'All twelve openings are full, have goals and offer a chain.', () =>
    STAGES.every((_, level) => {
      const game = new Game();
      return game.setLevel(level) && game.board.length === size && game.board.every(ball => COLORS[ball.color])
        && game.findChain().length === minChain && game.goals.every(goal => goal.left > 0);
    }));
  check('trace_validation', 'Wrong colors and distant cells fail, diagonal links and backtracking work.', () => {
    const game = first();
    return game.begin(0) && !game.extend(2) && !game.extend(41) && game.extend(7)
      && game.extend(0) && game.chain.length === 1 && !game.release() && game.moves === STAGES[0].moves;
  });
  check('pop_and_refill', 'A legal chain spends one move, scores, completes falls and reduces its goal.', () => {
    const game = first();
    if (!trace(game, [0, 1, 7])) return false;
    const event = game.drainEvents().at(-1);
    const blocked = !game.begin(0);
    game.settle();
    return blocked && game.moves === STAGES[0].moves - 1 && game.score === 300
      && game.goals[0].left === 9 && event.falls.some(fall => fall.from < 0)
      && new Set(game.board.map(ball => ball.id)).size === size && game.ready;
  });
  check('blast_orb', 'A six-ball chain creates an orb that pops its surrounding cells when tapped.', () => {
    const game = first();
    if (!trace(game, [0, 6, 1, 7, 13, 14])) return false;
    game.settle();
    const orb = game.board.findIndex(ball => ball.orb);
    const before = game.popped;
    return orb >= 0 && game.begin(orb) && game.blasts === 1 && game.popped >= before + 6;
  });
  check('charged_blast', 'A charged blast can be aimed at the board and spends its charge.', () => {
    const game = first();
    game.charge = chargeSize;
    return game.arm() && game.begin(14) && game.charge === 0 && game.popped === 9;
  });
  check('stage_outcomes', 'Victory takes priority on the last move, and a missed goal ends the round.', () => {
    const game = first();
    game.moves = 1;
    trace(game, [0, 1, 7]);
    game.settle();
    if (game.state !== 'gameover') return false;
    game.start();
    game.moves = 1;
    for (const goal of game.goals) goal.left = goal.color === 0 ? 3 : 0;
    trace(game, [0, 1, 7]);
    game.settle();
    return game.state === 'victory' && game.nextLevel() && game.level === 1 && game.ready;
  });
  check('pause_and_replay', 'Pause clears a held chain and replay restores the selected mode.', () => {
    const game = new Game();
    game.setMode('relaxed');
    game.start();
    game.begin(0);
    if (!game.pause() || game.chain.length || game.begin(0) || !game.resume()) return false;
    game.start();
    return game.score === 0 && game.moves === STAGES[0].moves + relaxedMoves;
  });
  return results;
}
