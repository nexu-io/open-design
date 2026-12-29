import { LEVELS, POINTS, SIZE, TIMING } from './config.js';

const COUNT = SIZE * SIZE;
const row = i => Math.floor(i / SIZE);
const col = i => i % SIZE;
const adjacent = (a, b) => Number.isInteger(a) && Number.isInteger(b)
  && a >= 0 && b >= 0 && a < COUNT && b < COUNT
  && Math.abs(row(a) - row(b)) + Math.abs(col(a) - col(b)) === 1;
const exchange = (board, a, b) => { [board[a], board[b]] = [board[b], board[a]]; };
const tile = kind => ({ kind, special: null });
const isCombo = (a, b) => a.special === 'rainbow' || b.special === 'rainbow' || Boolean(a.special && b.special);

function randomSource(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function runs(board) {
  const result = [];
  for (const axis of ['row', 'col']) {
    for (let line = 0; line < SIZE; line++) {
      const indices = Array.from({ length: SIZE }, (_, n) => axis === 'row' ? line * SIZE + n : n * SIZE + line);
      for (let start = 0; start < SIZE;) {
        const first = board[indices[start]];
        let end = start + 1;
        if (first && first.special !== 'rainbow') {
          while (end < SIZE) {
            const next = board[indices[end]];
            if (!next || next.special === 'rainbow' || next.kind !== first.kind) break;
            end++;
          }
          if (end - start >= 3) result.push({ axis, cells: indices.slice(start, end) });
        }
        start = end;
      }
    }
  }
  return result;
}

function canSwap(board, a, b) {
  if (!adjacent(a, b)) return false;
  if (isCombo(board[a], board[b])) return true;
  exchange(board, a, b);
  const valid = runs(board).length > 0;
  exchange(board, a, b);
  return valid;
}

function legalMove(board) {
  for (let a = 0; a < COUNT; a++) {
    const neighbors = [col(a) < SIZE - 1 ? a + 1 : -1, a + SIZE];
    for (const b of neighbors) {
      if (canSwap(board, a, b)) return [a, b];
    }
  }
  return null;
}

function createBoard(level, random, opening = []) {
  const fixed = new Map(opening.map(([r, c, kind]) => [r * SIZE + c, kind]));
  // An edited opening that cannot be filled falls back to a free board.
  for (let attempt = 0; ; attempt++) {
    if (attempt === 8) fixed.clear();
    const board = Array.from({ length: COUNT }, (_, i) => tile(fixed.get(i) ?? Math.floor(random() * level.kinds)));
    let matches = runs(board);
    for (let repair = 0; matches.length && repair < COUNT; repair++) {
      for (const { cells } of matches) {
        for (const i of cells) if (!fixed.has(i)) board[i] = tile(Math.floor(random() * level.kinds));
      }
      matches = runs(board);
    }
    if (!matches.length && legalMove(board)) return board;
  }
}

export class MatchGame {
  constructor() {
    this.phase = 'ready';
    this.selectStage(0);
  }

  selectStage(index) {
    if (!Number.isInteger(index) || index < 0 || index >= LEVELS.length) return false;
    this.index = index;
    const level = LEVELS[index];
    this.random = randomSource(1907 + index * 2917);
    this.board = createBoard(level, this.random, level.opening);
    this.goals = { ...level.goals };
    this.clover = new Set(level.clover);
    this.moves = level.moves;
    this.score = 0;
    this.combo = 0;
    this.tick = 0;
    this.idle = 0;
    this.step = null;
    this.events = [];
    this.hint = null;
    return true;
  }

  start(index = this.index) {
    if (!this.selectStage(index)) return false;
    this.phase = 'playing';
    this.events.push({ type: 'start' });
    return true;
  }

  animate(type, duration, data = {}) {
    this.step = { type, duration, elapsed: 0, ...data };
  }

  swap(a, b) {
    if (this.phase !== 'playing' || this.step || !adjacent(a, b)) return false;
    this.idle = 0;
    this.combo = 0;
    this.animate('swap', TIMING.swap, { a, b });
    return true;
  }

  advance(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    if (!this.step) {
      this.idle += dt;
      if (!this.hint && this.idle >= TIMING.hint) {
        const level = LEVELS[this.index];
        const [a, b] = level.intro ?? [];
        this.hint = this.moves === level.moves && canSwap(this.board, a, b) ? level.intro : legalMove(this.board);
      }
      return;
    }
    const step = this.step;
    step.elapsed += dt;
    if (step.elapsed < step.duration) return;

    switch (step.type) {
      case 'swap': {
        exchange(this.board, step.a, step.b);
        const matches = runs(this.board);
        const combo = isCombo(this.board[step.a], this.board[step.b]);
        if (!matches.length && !combo) {
          this.events.push({ type: 'invalid' });
          this.animate('undo', TIMING.swap, { a: step.a, b: step.b });
        } else {
          this.moves--;
          this.hint = null;
          this.resolve(matches, [step.b, step.a], combo);
        }
        break;
      }
      case 'undo':
        exchange(this.board, step.a, step.b);
        this.step = null;
        break;
      case 'clear':
        this.drop(step);
        break;
      case 'fall': {
        const matches = runs(this.board);
        if (matches.length) this.resolve(matches);
        else this.settle();
        break;
      }
      case 'shuffle':
        this.step = null;
        break;
    }
  }

  resolve(matches, preferred = [], combo = false) {
    const hit = new Set(matches.flatMap(match => match.cells));
    const upgrades = new Map();
    const blasts = [];
    const queue = [];
    if (combo) {
      queue.push(...preferred.filter(i => this.board[i].special));
      for (const i of preferred) hit.add(i);
    } else {
      const longestFirst = [...matches].sort((a, b) => b.cells.length - a.cells.length);
      for (const { axis, cells } of longestFirst) {
        if (cells.length < 4 || cells.some(i => upgrades.has(i))) continue;
        const center = cells[Math.floor(cells.length / 2)];
        const where = [...preferred, center, ...cells].find(i => cells.includes(i) && !this.board[i].special);
        if (where !== undefined) upgrades.set(where, { kind: this.board[where].kind, special: cells.length >= 5 ? 'rainbow' : axis });
      }
    }
    queue.push(...[...hit].filter(i => this.board[i].special));
    const activated = new Set();
    for (const i of queue) {
      if (activated.has(i)) continue;
      activated.add(i);
      const { special, kind } = this.board[i];
      const partnerIndex = preferred.find(other => other !== i);
      const partner = combo && preferred.includes(i) ? this.board[partnerIndex] : null;
      const color = partner?.kind ?? kind;
      blasts.push({ index: i, special });
      for (let target = 0; target < COUNT; target++) {
        const sameLine = (special === 'row' && row(i) === row(target))
          || (special === 'col' && col(i) === col(target));
        const rainbowHit = special === 'rainbow'
          && (partner?.special === 'rainbow' || this.board[target].kind === color);
        if (!sameLine && !rainbowHit) continue;
        upgrades.delete(target);
        hit.add(target);
        if (this.board[target].special && !activated.has(target)) queue.push(target);
      }
    }
    this.combo++;
    let points = 0;
    const cells = [];
    for (const i of hit) {
      const { kind, special } = this.board[i];
      if (this.goals[kind] > 0 && special !== 'rainbow') this.goals[kind]--;
      if (this.clover.delete(i)) {
        if (this.goals.clover > 0) this.goals.clover--;
        points += POINTS.clover;
      }
      cells.push({ index: i, kind, upgrade: upgrades.get(i)?.special });
      points += POINTS.tile * Math.min(this.combo, 5);
    }
    this.score += points;
    this.events.push({ type: 'match', cells, blasts, points, combo: this.combo });
    this.animate('clear', TIMING.clear, { hit, upgrades });
  }

  drop({ hit, upgrades }) {
    for (const i of hit) this.board[i] = upgrades.get(i) ?? null;
    const offsets = Array(COUNT).fill(0);
    for (let c = 0; c < SIZE; c++) {
      let target = SIZE - 1;
      for (let r = SIZE - 1; r >= 0; r--) {
        const piece = this.board[r * SIZE + c];
        if (!piece) continue;
        this.board[target * SIZE + c] = piece;
        offsets[target * SIZE + c] = target - r;
        target--;
      }
      const missing = target + 1;
      for (let r = target; r >= 0; r--) {
        this.board[r * SIZE + c] = tile(Math.floor(this.random() * LEVELS[this.index].kinds));
        offsets[r * SIZE + c] = missing;
      }
    }
    this.animate('fall', TIMING.fall, { offsets });
  }

  reshuffle() {
    const board = this.board.slice();
    for (let attempt = 0; attempt < 72; attempt++) {
      for (let i = board.length - 1; i > 0; i--) {
        exchange(board, i, Math.floor(this.random() * (i + 1)));
      }
      if (!runs(board).length && legalMove(board)) {
        this.board = board;
        return;
      }
    }
    this.board = createBoard(LEVELS[this.index], this.random);
  }

  settle() {
    this.step = null;
    if (Object.values(this.goals).every(n => n === 0)) this.phase = 'win';
    else if (this.moves <= 0) this.phase = 'loss';
    if (this.phase !== 'playing') {
      this.events.push({ type: this.phase });
      return;
    }
    if (!legalMove(this.board)) {
      this.reshuffle();
      this.events.push({ type: 'shuffle' });
      this.animate('shuffle', TIMING.shuffle);
    }
  }
}

export function runSelfTests() {
  const check = (detail, test) => {
    try { return { pass: Boolean(test()), detail }; }
    catch (error) { return { pass: false, detail: `${detail}: ${error.message}` }; }
  };
  const next = game => game.advance(1);
  const start = (level = 0) => { const game = new MatchGame(); game.start(level); return game; };
  const opening = (game, a, b) => { game.swap(a, b); next(game); };
  return {
    stageOpenings: check('Every stage starts without matches and has a legal swap.', () =>
      LEVELS.every((level, i) => {
        const game = start(i);
        return !runs(game.board).length && canSwap(game.board, ...level.intro);
      })),
    invalidSwap: check('An invalid swap bounces back without spending a move.', () => {
      const game = start();
      const before = game.board.slice();
      for (let a = 0; a < COUNT - 1; a++) {
        if (!adjacent(a, a + 1)) continue;
        exchange(game.board, a, a + 1);
        const invalid = !runs(game.board).length;
        exchange(game.board, a, a + 1);
        if (!invalid) continue;
        opening(game, a, a + 1);
        next(game);
        return game.moves === LEVELS[0].moves && before.every((piece, i) => piece === game.board[i]);
      }
      return false;
    }),
    stripe: check('Peach Orchard’s opening creates a stripe and spends one move.', () => {
      const game = start(1);
      opening(game, 31, 24);
      return game.moves === LEVELS[1].moves - 1
        && [...game.step.upgrades.values()].some(piece => piece.special === 'row');
    }),
    rainbow: check('A five-match creates a rainbow that clears the swapped color.', () => {
      const game = start(3);
      opening(game, 23, 22);
      const created = [...game.step.upgrades.values()].some(piece => piece.special === 'rainbow');
      const other = game.board[1].kind;
      const count = game.board.filter((piece, i) => i !== 0 && piece.kind === other).length;
      game.step = null;
      game.board[0] = { kind: 5, special: 'rainbow' };
      opening(game, 0, 1);
      return created && game.step.hit.size >= count + 1;
    }),
    cascade: check('Gravity fills every slot and cascades finish on a playable board.', () => {
      const game = start();
      opening(game, 24, 17);
      next(game);
      const fell = game.step.type === 'fall' && game.step.offsets.some(n => n > 0);
      for (let i = 0; game.step && i < 100; i++) next(game);
      return fell && game.board.every(Boolean) && !game.step && !runs(game.board).length && legalMove(game.board);
    }),
    goals: check('Matching on clover collects it. Completing the goals wins on the last move.', () => {
      const game = start(2);
      game.goals = { 2: 1, clover: 3 };
      game.moves = 1;
      opening(game, 24, 17);
      for (let i = 0; game.step && i < 100; i++) next(game);
      const won = game.phase === 'win' && game.clover.size <= 3;
      const lost = start();
      lost.moves = 0;
      lost.settle();
      return won && lost.phase === 'loss';
    }),
    clock: check('Simulation frames drive the tick only during play.', () => {
      const game = new MatchGame();
      next(game);
      const ready = game.tick === 0;
      game.start();
      next(game);
      game.phase = 'paused';
      next(game);
      return ready && game.tick === 1;
    }),
  };
}
