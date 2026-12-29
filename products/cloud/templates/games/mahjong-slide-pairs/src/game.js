import { FACES, LEVELS, RULES } from './config.js';

export function lineLimits(board, axis, index) {
  const row = axis === 'row';
  const length = row ? board[0].length : board.length;
  const line = row ? board[index] : board.map(cells => cells[index]);
  if (!line || !Number.isInteger(index) || index < 0 || line.some(value => value === undefined)) return [0, 0];
  const first = line.findIndex(Boolean);
  return first < 0 ? [0, 0] : [-first, length - 1 - line.findLastIndex(Boolean)];
}

export function slide(board, axis, index, step) {
  if ((axis !== 'row' && axis !== 'column') || !Number.isInteger(step) || !step) return null;
  const [min, max] = lineLimits(board, axis, index);
  if (step < min || step > max) return null;

  const shifted = board.map(row => [...row]);
  const horizontal = axis === 'row';
  const rows = board.length;
  const cols = board[0].length;
  for (let i = 0; i < (horizontal ? cols : rows); i++) {
    if (horizontal) shifted[index][i] = board[index][i - step] || '';
    else shifted[i][index] = board[i - step]?.[index] || '';
  }

  const next = shifted.map(row => [...row]);
  const pairs = [];
  const moved = (r, c) => horizontal ? r === index : c === index;
  // Scan in reading order. Each tile can take part in only one match per move.
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const face = next[r][c];
      if (!face) continue;
      for (const [dy, dx] of [[0, 1], [1, 0]]) {
        if (next[r + dy]?.[c + dx] !== face || (!moved(r, c) && !moved(r + dy, c + dx))) continue;
        next[r][c] = next[r + dy][c + dx] = '';
        pairs.push({ face, cells: [[r, c], [r + dy, c + dx]] });
        break;
      }
    }
  }
  return { axis, index, step, before: board, shifted, next, pairs };
}

export function bestSlide(board) {
  let best = null;
  for (const axis of ['row', 'column']) {
    const count = axis === 'row' ? board.length : board[0].length;
    for (let index = 0; index < count; index++) {
      const [min, max] = lineLimits(board, axis, index);
      for (let step = min; step <= max; step++) {
        if (!step) continue;
        const candidate = slide(board, axis, index, step);
        if (!best || candidate.pairs.length > best.pairs.length ||
          (candidate.pairs.length === best.pairs.length && Math.abs(step) < Math.abs(best.step))) best = candidate;
      }
    }
  }
  return best;
}

export class Game {
  constructor() {
    this.load(0, 'title');
  }

  load(level, phase = 'playing') {
    this.level = Number.isInteger(level) ? Math.max(0, Math.min(LEVELS.length - 1, level)) : this.level ?? 0;
    this.board = LEVELS[this.level].board.map(row => [...row].map(face => face === '.' ? '' : face));
    this.remaining = this.board.flat().filter(Boolean).length / 2;
    this.score = this.moves = this.combo = this.tick = this.elapsed = 0;
    this.history = [];
    this.motion = null;
    this.phase = phase;
    this.result = null;
  }

  get movesLeft() {
    return LEVELS[this.level].moves - this.moves;
  }

  move(axis, index, step) {
    if (this.phase !== 'playing' || this.motion) return null;
    const motion = slide(this.board, axis, index, step);
    if (!motion) return null;
    this.history.push({
      board: this.board, remaining: this.remaining, score: this.score, moves: this.moves, combo: this.combo,
    });
    const count = motion.pairs.length;
    this.combo = count ? Math.min(RULES.maxCombo, this.combo + 1) : 0;
    this.remaining -= count;
    this.moves++;
    motion.points = count * (RULES.pointsPerPair + RULES.comboBonus * (this.combo - 1));
    this.score += motion.points;
    this.board = motion.next;
    this.motion = { ...motion, age: 0, duration: count ? RULES.matchTime : RULES.slideTime };
    return this.motion;
  }

  undo() {
    if (!['playing', 'gameover'].includes(this.phase) || this.motion || !this.history.length) return false;
    Object.assign(this, this.history.pop(), { phase: 'playing', result: null });
    return true;
  }

  update(dt, landed = () => {}) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    if (!this.motion) return;
    const motion = this.motion;
    motion.age += dt;
    if (!motion.landed && motion.age >= RULES.slideTime) {
      motion.landed = true;
      landed(motion);
    }
    if (motion.age < motion.duration) return;
    this.motion = null;
    if (!this.remaining) {
      this.phase = 'victory';
      this.result = 'win';
    } else if (!this.movesLeft || !bestSlide(this.board)) {
      this.phase = 'gameover';
      this.result = 'loss';
    }
  }
}

export function runSelfTests() {
  const test = (name, check) => {
    try {
      const detail = check();
      return [name, { pass: true, detail }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  };
  const expect = (condition, detail) => { if (!condition) throw new Error(detail); };
  return Object.fromEntries([
    test('Stage layouts', () => {
      for (const { name, board } of LEVELS) {
        const faces = [...board.join('').replaceAll('.', '')];
        expect(board.every(row => row.length === board[0].length), name + ' must be rectangular.');
        expect(faces.length && faces.every(face => FACES[face] && faces.filter(other => other === face).length === 2), name + ' must have complete pairs.');
        expect(bestSlide(board.map(row => [...row].map(face => face === '.' ? '' : face))), name + ' needs an opening slide.');
      }
      return LEVELS.length + ' rectangular stages with complete pairs and legal openers.';
    }),
    test('Solid edges', () => {
      const board = [['A', '', 'B', ''], ['', '', '', '']];
      expect(!slide(board, 'row', 0, -1) && !slide(board, 'row', 0, 2), 'A tile crossed the edge.');
      expect(slide(board, 'row', 0, 1).shifted[0].join('.') === '.A..B', 'The line failed to shift rigidly.');
      return 'Both tiles move together and stop at the edge.';
    }),
    test('Orthogonal pairs', () => {
      const board = [['A', '', 'B'], ['', 'A', 'B'], ['', '', '']];
      const move = slide(board, 'column', 1, -1);
      expect(move.pairs.length === 1 && move.pairs[0].face === 'A' && move.next[0][2] === 'B', 'Only a moved neighbor may trigger a pair.');
      return 'A column creates a horizontal pair and leaves unrelated tiles intact.';
    }),
    test('Score and undo', () => {
      const game = new Game();
      game.load(0);
      const before = game.board;
      game.move('row', 0, 1);
      game.update(1);
      expect(game.score === 100 && game.remaining === 2 && game.moves === 1, 'Pair rewards were incorrect.');
      expect(game.undo() && game.board === before && !game.score && !game.moves && !game.combo, 'Undo did not restore the turn.');
      return 'An undo restores tiles, moves, score and streak.';
    }),
    test('Live ticks', () => {
      const game = new Game();
      game.update(0.01);
      expect(game.tick === 0, 'The title advanced the simulation.');
      game.load(0);
      game.update(0.01);
      game.phase = 'paused';
      game.update(0.01);
      expect(game.tick === 1 && game.elapsed === 0.01, 'A paused frame advanced the simulation.');
      return 'Only playing frames advance the clock.';
    }),
    test('Terminal states', () => {
      const game = new Game();
      game.load(0);
      game.board = [['A', '', ''], ['', 'A', '']];
      game.remaining = 1;
      game.moves = LEVELS[0].moves - 1;
      game.move('row', 0, 1);
      game.update(1);
      expect(game.result === 'win', 'The last pair should win on the final move.');
      game.load(0);
      game.moves = LEVELS[0].moves - 1;
      game.move('row', 0, -1);
      game.update(1);
      expect(game.result === 'loss', 'An exhausted move budget should end the game.');
      return 'The final move can clear the stage or exhaust the budget.';
    }),
  ]);
}
