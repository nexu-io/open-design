import { FACES, SCORING, STAGES, TIMING } from './config.js';

const wrap = (number, size) => ((number % size) + size) % size;

function lineCells(board, axis, line) {
  const length = axis === 'r' ? board[0].length : board.length;
  return Array.from({ length }, (_, index) => axis === 'r' ? [line, index] : [index, line]);
}

function rotate(board, axis, line, steps) {
  const cells = lineCells(board, axis, line);
  const values = cells.map(([r, c]) => board[r][c]);
  cells.forEach(([r, c], index) => {
    board[r][c] = values[wrap(index - steps, values.length)];
  });
}

function neighbors(board, r, c) {
  return [[r, c + 1], [r + 1, c], [r, c - 1], [r - 1, c]]
    .filter(([row, col]) => board[row]?.[col] === board[r]?.[c]);
}

function firstPair(board) {
  for (const [r, row] of board.entries()) {
    for (const [c, tile] of row.entries()) {
      if (!tile) continue;
      const [twin] = neighbors(board, r, c);
      if (twin) return [[r, c], twin];
    }
  }
  return null;
}

function slideOptions(board) {
  const moves = [];
  for (const [axis, count] of [['r', board.length], ['c', board[0].length]]) {
    for (let line = 0; line < count; line++) {
      const cells = lineCells(board, axis, line);
      if (cells.every(([r, c]) => board[r][c] === board[cells[0][0]][cells[0][1]])) continue;
      for (let distance = 1; distance <= Math.floor(cells.length / 2); distance++) {
        moves.push({ kind: 'slide', axis, line, steps: distance });
        if (distance * 2 < cells.length) moves.push({ kind: 'slide', axis, line, steps: -distance });
      }
    }
  }
  return moves.sort((a, b) => Math.abs(a.steps) - Math.abs(b.steps));
}

function findHint(board, slides) {
  const pair = firstPair(board);
  if (pair) return { kind: 'pair', cells: pair };
  if (slides < 1) return null;
  const trial = board.map(row => row.slice());
  const options = slideOptions(trial);
  for (const move of options) {
    rotate(trial, move.axis, move.line, move.steps);
    const found = firstPair(trial);
    rotate(trial, move.axis, move.line, -move.steps);
    if (found) return move;
  }
  if (slides < 2) return null;
  for (const move of options) {
    rotate(trial, move.axis, move.line, move.steps);
    for (const next of slideOptions(trial)) {
      rotate(trial, next.axis, next.line, next.steps);
      const found = firstPair(trial);
      rotate(trial, next.axis, next.line, -next.steps);
      if (found) return move;
    }
    rotate(trial, move.axis, move.line, -move.steps);
  }
  return null;
}

export class MahjongGame {
  constructor(onEvent = () => {}, random = Math.random) {
    this.onEvent = onEvent;
    this.random = random;
    this.load(0, 'title');
  }

  load(index, phase = 'playing') {
    if (!Number.isInteger(index) || !STAGES[index]) return false;
    const stage = STAGES[index];
    this.level = index;
    this.phase = phase;
    this.board = stage.rows.map(row => Array.from(row, tile => tile === '.' ? null : tile));
    for (const fold of stage.folds) rotate(this.board, ...fold);
    this.score = this.tick = this.combo = this.comboTime = this.hintTime = this.shuffles = 0;
    this.slides = stage.slides;
    this.pairs = this.totalPairs = this.board.flat().filter(Boolean).length / 2;
    this.selected = this.hint = null;
    this.message = 'Tap matching neighbors or drag a line to wrap it around.';
    this.onEvent({ type: 'load' });
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;
    this.hintTime = Math.max(0, this.hintTime - dt);
    if (!this.hintTime) this.hint = null;
  }

  match(r, c) {
    const tile = this.board[r]?.[c];
    if (!tile) {
      this.selected = null;
      return false;
    }
    const [row, col] = this.selected ?? [];
    if (row === r && col === c) {
      this.selected = null;
      return true;
    }
    if (this.board[row]?.[col] === tile && Math.abs(row - r) + Math.abs(col - c) === 1) {
      this.combo++;
      this.comboTime = TIMING.combo;
      const points = SCORING.pair + SCORING.combo * (this.combo - 1);
      this.score += points;
      this.pairs--;
      this.board[row][col] = this.board[r][c] = null;
      this.selected = this.hint = null;
      this.message = this.combo > 1 ? `Pair cleared · ${this.combo}× combo` : 'Pair cleared!';
      this.onEvent({ type: 'pair', cells: [[row, col], [r, c]], points, combo: this.combo, tile });
      this.finishIfNeeded();
      return true;
    }
    this.selected = [r, c];
    this.hint = null;
    this.message = neighbors(this.board, r, c).length
      ? 'Tap its matching neighbor.'
      : 'Slide a row or column to bring a twin alongside.';
    this.onEvent({ type: 'tap', tile });
    return true;
  }

  slide(axis, line, steps) {
    if (!['r', 'c'].includes(axis) || !Number.isInteger(line) || !Number.isSafeInteger(steps)) return false;
    const lines = axis === 'r' ? this.board.length : this.board[0].length;
    if (line < 0 || line >= lines || !this.slides) return false;
    const cells = lineCells(this.board, axis, line);
    steps %= cells.length;
    if (!steps) return false;
    const before = cells.map(([r, c]) => this.board[r][c]);
    if (before.every((tile, index) => tile === before[wrap(index - steps, before.length)])) return false;
    rotate(this.board, axis, line, steps);
    this.slides--;
    this.selected = this.hint = null;
    this.message = 'Pair any matching neighbors.';
    this.onEvent({ type: 'slide', axis, line, steps });
    this.finishIfNeeded();
    return true;
  }

  finishIfNeeded() {
    if (!this.pairs) this.phase = 'victory';
    else if (!this.slides && !firstPair(this.board)) this.phase = 'gameover';
    else return;
    this.onEvent({ type: this.phase });
  }

  shuffle() {
    const tiles = this.board.flat().filter(Boolean).sort().filter((_, index) => index % 2 === 0);
    for (let index = tiles.length - 1; index > 0; index--) {
      const swap = Math.floor(this.random() * (index + 1));
      [tiles[index], tiles[swap]] = [tiles[swap], tiles[index]];
    }
    const width = this.board[0].length;
    const offset = Math.floor(this.random() * (width * this.board.length - tiles.length * 2 + 1));
    this.board = this.board.map((row, r) => row.map((_, c) => {
      const index = r * width + (r % 2 ? width - c - 1 : c) - offset;
      return tiles[Math.floor(index / 2)] ?? null;
    }));
    this.combo = this.comboTime = 0;
    this.shuffles++;
    this.hint = this.selected = null;
    this.message = 'Tiles shuffled. Look for matching neighbors.';
    this.onEvent({ type: 'shuffle' });
    return true;
  }

  action(action) {
    const { type, level, row, col, axis, line, steps } = typeof action === 'string' ? { type: action } : action ?? {};
    if (type === 'start' || type === 'restart') return this.load(level ?? this.level);
    if (type === 'title') return this.load(level ?? this.level, 'title');
    if (type === 'next_level' && this.phase === 'victory') return this.load(this.level + 1);
    if (type === 'resume' && this.phase === 'paused') {
      this.phase = 'playing';
      return true;
    }
    if (this.phase !== 'playing') return false;
    if (type === 'pause') {
      this.phase = 'paused';
      return true;
    }
    if (type === 'tap') return Number.isInteger(row) && Number.isInteger(col) && this.match(row, col);
    if (type === 'slide') return this.slide(axis === 'row' ? 'r' : axis === 'column' ? 'c' : axis, line, steps);
    if (type === 'shuffle') return this.shuffle();
    if (type === 'hint') {
      this.hint = findHint(this.board, this.slides);
      this.hintTime = TIMING.hint;
      if (this.hint?.kind === 'pair') this.message = 'Hint · Tap the two glowing tiles.';
      else if (this.hint) {
        const { axis: direction, line: index, steps: distance } = this.hint;
        const way = direction === 'r' ? (distance > 0 ? 'right' : 'left') : (distance > 0 ? 'down' : 'up');
        this.message = `Hint · Slide ${direction === 'r' ? 'row' : 'column'} ${index + 1} ${way} ${Math.abs(distance)}.`;
      } else this.message = 'Try Shuffle to bring twins together.';
      this.onEvent({ type: 'hint' });
      return true;
    }
    return false;
  }
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test(new MahjongGame(() => {}, () => 0.25))), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }
  check('clearRoutes', 'Every authored board clears by reversing its folds and pairing neighbors.', game =>
    STAGES.every((stage, index) => {
      game.load(index);
      if (!stage.rows.every(row => row.length === stage.rows[0].length && [...row].every(tile => tile === '.' || FACES[tile]))) return false;
      for (const [axis, line, steps] of [...stage.folds].reverse()) game.slide(axis, line, -steps);
      let pair;
      while ((pair = firstPair(game.board))) {
        for (const [r, c] of pair) game.match(r, c);
      }
      return game.phase === 'victory' && game.pairs === 0;
    }));
  check('adjacency', 'Only orthogonal twins score.', game => {
    game.board = [['A', 'B', 'B'], [null, 'A', null]];
    game.match(0, 0);
    game.match(1, 1);
    if (game.score !== 0) return false;
    game.match(0, 1);
    game.match(0, 2);
    return game.score === SCORING.pair && game.board[0][1] === null;
  });
  check('wrap', 'Both line axes wrap and preserve tile counts.', game => {
    game.load(0);
    game.board = [['A', 'B'], ['C', 'D']];
    return game.slide('r', 0, 1) && game.slide('c', 1, -1) &&
      game.board.flat().join('') === 'BDCA' && game.slides === STAGES[0].slides - 2;
  });
  check('hint', 'A board without neighbors suggests a slide.', game => {
    game.load(0);
    game.board = [['A', 'B'], ['B', 'A']];
    game.action('hint');
    return game.hint?.kind === 'slide' && game.score === 0;
  });
  check('shuffle', 'Shuffle keeps all tiles and makes the whole board clearable.', game =>
    STAGES.every((_, index) => {
      game.load(index);
      const before = game.board.flat().filter(Boolean).sort().join('');
      game.shuffle();
      if (game.board.flat().filter(Boolean).sort().join('') !== before) return false;
      let pair;
      while ((pair = firstPair(game.board))) for (const [r, c] of pair) game.match(r, c);
      return game.phase === 'victory';
    }));
  check('pausedClock', 'The simulation clock advances only during play.', game => {
    game.update(0.016);
    game.action('start');
    game.update(0.016);
    game.action('pause');
    game.update(0.016);
    if (game.tick !== 1) return false;
    game.action('resume');
    game.update(0.016);
    return game.tick === 2;
  });
  check('roundTransitions', 'Running out of slides ends a blocked round and restart resets it.', game => {
    game.load(0);
    game.board = [['A', 'B', 'A', 'B'], ['C', null, null, 'C']];
    game.slides = 1;
    game.slide('r', 0, 1);
    if (game.phase !== 'gameover') return false;
    game.action('restart');
    return game.phase === 'playing' && game.score === 0 && game.slides === STAGES[0].slides;
  });
  return results;
}
