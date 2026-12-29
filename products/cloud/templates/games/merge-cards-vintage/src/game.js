import { LEVELS, TABLE } from './config.js';

const { size } = TABLE;
const cells = size * size;
const validIndex = index => Number.isInteger(index) && index >= 0 && index < cells;
const neighbors = Array.from({ length: cells }, (_, index) => {
  const column = index % size;
  return [
    index >= size ? index - size : -1,
    column > 0 ? index - 1 : -1,
    column < size - 1 ? index + 1 : -1,
    index + size,
  ].filter(validIndex);
});

export class Game {
  constructor(level = 0) {
    this.tick = 0;
    this.load(level, 'title');
  }

  load(level, phase = 'playing') {
    this.level = level;
    this.stage = LEVELS[level];
    this.phase = phase;
    this.board = Array(cells).fill(0);
    for (const index of this.stage.blocked) this.board[index] = -1;
    for (const [index, rank] of this.stage.seeds) this.board[index] = rank;
    this.turn = 0;
    this.score = 0;
    this.highest = Math.max(0, ...this.board);
    this.bestCombo = 0;
    this.elapsed = 0;
  }

  get card() { return this.stage.hand[this.turn] ?? 0; }
  get nextCard() { return this.stage.hand[this.turn + 1] ?? 0; }
  get remaining() { return this.stage.hand.length - this.turn; }

  update(dt) {
    if (this.phase === 'playing' && dt > 0) {
      this.tick += 1;
      this.elapsed += dt;
    }
  }

  canPlace(index) {
    return validIndex(index) && this.card > 0 && (this.board[index] === 0 || this.board[index] === this.card);
  }

  place(index) {
    if (this.phase !== 'playing' || !this.canPlace(index)) return null;

    let rank = this.card;
    const merges = [];
    if (this.board[index] === rank) merges.push({ from: index, rank: ++rank });
    while (rank < this.stage.target) {
      const from = neighbors[index].find(cell => this.board[cell] === rank);
      if (from === undefined) break;
      this.board[from] = 0;
      merges.push({ from, rank: ++rank });
    }
    this.board[index] = rank;
    this.turn += 1;
    const points = 5 + merges.reduce((sum, entry, step) => sum + entry.rank * 10 * (step + 1), 0);
    this.score += points;
    this.highest = Math.max(this.highest, rank);
    this.bestCombo = Math.max(this.bestCombo, merges.length);

    if (rank >= this.stage.target) this.phase = 'victory';
    else if (!this.board.some((_, cell) => this.canPlace(cell))) this.phase = 'gameover';

    return { index, rank, merges, points };
  }
}

export function runSelfTests() {
  const checks = {
    'Board and deck reset'() {
      const game = new Game();
      game.load(4);
      game.place(0);
      game.load(4);
      return game.board[4] === -1 && game.card === 2 && game.turn === 0 && game.score === 0;
    },
    'Invalid placements preserve the hand'() {
      const game = new Game();
      game.load(2);
      return !game.place(0) && !game.place(6) && !game.place(16) && game.turn === 0 && game.card === 2;
    },
    'Empty cells accept a card'() {
      const game = new Game();
      game.load(0);
      return game.place(15)?.points === 5 && game.board[15] === 1 && game.remaining === 7;
    },
    'Adjacent matches chain to victory'() {
      const game = new Game();
      game.load(0);
      return game.place(9)?.merges.length === 3 && game.board[9] === 4
        && game.board[5] === 0 && game.board[10] === 0 && game.phase === 'victory';
    },
    'Matching occupied cards merge'() {
      const game = new Game();
      game.load(0);
      return game.place(5)?.merges.length === 2 && game.board[5] === 3 && game.score === 85;
    },
    'An exhausted hand ends the deal'() {
      const game = new Game();
      game.load(0);
      game.turn = game.stage.hand.length - 1;
      return Boolean(game.place(15)) && game.phase === 'gameover' && game.remaining === 0;
    },
    'Only active updates advance time'() {
      const game = new Game();
      game.update(0.03);
      game.load(0);
      game.update(0.02);
      game.phase = 'paused';
      game.update(0.03);
      return game.tick === 1 && game.elapsed === 0.02 && !game.place(5);
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    const pass = Boolean(check());
    return [name, { pass, detail: pass ? 'Passed on an isolated game instance.' : 'Expected game state did not match.' }];
  }));
}
