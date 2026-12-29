import { BOARD, COMBO_WINDOW, LEVELS, RANKS } from './config.js';

const slots = BOARD.columns ** 2;
const validCell = index => Number.isInteger(index) && index >= 0 && index < slots;

export class Palace {
  constructor() {
    this.tick = 0;
    this.reset(0, 'title');
  }

  reset(level = this.level, phase = 'playing') {
    this.level = Number.isInteger(level) && LEVELS[level] ? level : 0;
    const { seed, draw, goal, time } = LEVELS[this.level];
    this.board = Array.from({ length: slots }, (_, index) => seed[index] ?? null);
    this.draw = draw;
    this.goal = goal;
    this.time = time ?? 0;
    this.cursor = 0;
    this.phase = phase;
    this.score = 0;
    this.tribute = 0;
    this.merges = 0;
    this.combo = 0;
    this.elapsed = 0;
    this.lastMerge = -Infinity;
    this.highest = Math.max(...Object.values(seed));
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.elapsed += dt;
    this.tick += 1;
    if (this.time && this.elapsed >= this.time) this.phase = 'gameover';
    if (this.elapsed - this.lastMerge > COMBO_WINDOW) this.combo = 0;
  }

  summon(index = this.board.indexOf(null)) {
    if (this.phase !== 'playing' || !validCell(index) || this.board[index] !== null || this.cursor >= this.draw.length) return;
    const rank = this.draw[this.cursor++];
    this.board[index] = rank;
    this.highest = Math.max(this.highest, rank);
    this.checkEnd();
    return { type: 'summon', index, rank };
  }

  move(from, to) {
    if (this.phase !== 'playing' || !validCell(from) || !validCell(to) || from === to) return;
    const rank = this.board[from];
    if (rank === null) return;
    if (this.board[to] === null) {
      this.board[to] = rank;
      this.board[from] = null;
      return { type: 'move', index: to, rank };
    }
    if (rank !== this.board[to] || rank >= RANKS.length - 1) return { type: 'reject', index: to };
    const promoted = rank + 1;
    this.board[to] = promoted;
    this.board[from] = null;
    this.highest = Math.max(this.highest, promoted);
    this.combo = this.elapsed - this.lastMerge <= COMBO_WINDOW ? this.combo + 1 : 1;
    this.lastMerge = this.elapsed;
    this.merges += 1;
    const points = promoted * 100 * Math.min(this.combo, 5);
    const coins = promoted * 3 + Math.min(this.combo - 1, 4);
    this.score += points;
    this.tribute += coins;
    this.checkEnd();
    return { type: 'merge', index: to, rank: promoted, points, coins, combo: this.combo };
  }

  checkEnd() {
    if (this.highest >= this.goal) {
      this.phase = 'victory';
      return;
    }
    if (this.cursor < this.draw.length && this.board.includes(null)) return;
    if (findPair(this.board)) return;
    this.phase = 'gameover';
  }

  get remaining() {
    return this.draw.length - this.cursor;
  }
}

function findPair(board) {
  for (let rank = 0; rank < RANKS.length - 1; rank++) {
    const from = board.indexOf(rank);
    const to = board.indexOf(rank, from + 1);
    if (from >= 0 && to >= 0) return [from, to];
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test(new Palace())), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }

  check('summon', 'A vacant cell draws the next rank and uses one summon.', game => {
    game.reset(0);
    return game.summon(0)?.rank === 0 && game.board[0] === 0 && game.remaining === 2 && !game.summon(0);
  });
  check('promotion', 'Matching ranks promote once and pay tribute. Different ranks stay put.', game => {
    game.reset(0);
    game.summon(0);
    const rejected = game.move(0, 10)?.type === 'reject';
    const promoted = game.move(0, 5);
    return rejected && promoted.rank === 1 && game.board[0] === null && game.score === 100 && game.tribute === 3;
  });
  check('movement', 'An empty destination accepts a piece without drawing or scoring.', game => {
    game.reset(0);
    return game.move(5, 2)?.type === 'move' && game.board[2] === 0 && game.board[5] === null && game.score === 0 && game.remaining === 3;
  });
  check('clock', 'Only playing steps advance the clock, and paused time preserves combos.', game => {
    game.step(1);
    game.reset(0);
    game.summon(0);
    game.move(0, 5);
    game.phase = 'paused';
    game.step(COMBO_WINDOW + 1);
    const frozen = game.tick === 0 && game.combo === 1 && !game.summon();
    game.phase = 'playing';
    game.step(COMBO_WINDOW + 1);
    return frozen && game.tick === 1 && game.combo === 0;
  });
  check('combo', 'Successive promotions award a combo bonus and complete the edict.', game => {
    game.reset(0);
    game.summon(0);
    game.move(0, 5);
    game.step(0.2);
    const result = game.move(5, 10);
    return result.combo === 2 && result.points === 400 && game.highest === 2 && game.phase === 'victory';
  });
  check('loss', 'A blocked court or an expired chapter bell ends the round.', game => {
    game.reset(0);
    game.goal = RANKS.length;
    game.board.fill(RANKS.length - 1);
    game.board[0] = null;
    game.summon(0);
    const full = game.phase === 'gameover';
    game.reset(3);
    game.step(game.time);
    return full && game.phase === 'gameover';
  });
  check('chapters', 'All ten chapters can reach their configured promotion goal.', game => LEVELS.every((_, level) => {
    game.reset(level);
    for (let turn = 0; turn < 100 && game.phase === 'playing'; turn++) {
      const pair = findPair(game.board);
      if (pair) game.move(...pair);
      else if (!game.summon()) break;
    }
    return game.phase === 'victory';
  }));
  return checks;
}
