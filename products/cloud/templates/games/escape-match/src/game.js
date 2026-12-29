import { SIZE, STAGES, TIMING } from './config.js';

const TOTAL = SIZE * SIZE;
export const row = index => Math.floor(index / SIZE);
export const col = index => index % SIZE;
export const inside = (r, c) => Number.isInteger(r) && Number.isInteger(c) && r >= 0 && r < SIZE && c >= 0 && c < SIZE;
export const adjacent = (a, b) => Math.abs(row(a) - row(b)) + Math.abs(col(a) - col(b)) === 1;
const valid = index => Number.isInteger(index) && index >= 0 && index < TOTAL;
const neighbors = index => [[row(index) - 1, col(index)], [row(index) + 1, col(index)], [row(index), col(index) - 1], [row(index), col(index) + 1]]
  .filter(([r, c]) => inside(r, c)).map(([r, c]) => r * SIZE + c);

function random(seed) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

function matches(board) {
  const runs = [];
  for (const step of [1, SIZE]) {
    for (let line = 0; line < SIZE; line++) {
      const first = step === 1 ? line * SIZE : line;
      let start = 0;
      while (start < SIZE) {
        const gem = board[first + start * step];
        let end = start + 1;
        while (gem && end < SIZE && board[first + end * step]?.color === gem.color) end++;
        if (end - start >= 3) {
          runs.push(Array.from({ length: end - start }, (_, offset) => first + (start + offset) * step));
        }
        start = end;
      }
    }
  }
  return runs;
}

function exchange(board, a, b) {
  [board[a], board[b]] = [board[b], board[a]];
}

function damageArea(cells) {
  const area = new Set(cells);
  for (const index of cells) for (const neighbor of neighbors(index)) area.add(neighbor);
  return area;
}

export class ChamberGame {
  constructor(seed = Math.floor(Math.random() * 4294967296)) {
    this.seed = seed;
    this.tick = 0;
    this.load(0, 'title');
  }

  load(level, phase = 'playing', score = 0) {
    this.level = level;
    this.stage = STAGES[level];
    this.phase = phase;
    this.moves = this.stage.moves;
    this.baseScore = this.score = score;
    this.combo = this.bestCombo = 0;
    this.selected = this.hint = null;
    this.pending = null;
    this.events = [];
    this.serial = 0;
    this.fillRandom = random(this.stage.seed ^ this.seed);
    this.traps = Array(TOTAL).fill(0);
    for (const [r, c, armor = 1] of this.stage.traps) this.traps[r * SIZE + c] = armor;
    this.remaining = this.traps.filter(Boolean).length;
    this.board = this.opening(random(this.stage.seed));
  }

  gem(color) {
    return { id: ++this.serial, color, power: '' };
  }

  opening(rng) {
    while (true) {
      const board = [];
      for (let index = 0; index < TOTAL; index++) {
        const choices = Array.from({ length: this.stage.colors }, (_, color) => color).filter(color =>
          !(col(index) > 1 && board[index - 1].color === color && board[index - 2].color === color) &&
          !(row(index) > 1 && board[index - SIZE].color === color && board[index - 2 * SIZE].color === color));
        board.push(this.gem(choices[Math.floor(rng() * choices.length)]));
      }
      if (this.findMove(board)) return board;
    }
  }

  findMove(board = this.board) {
    let best = null;
    let bestValue = -1;
    for (let a = 0; a < TOTAL; a++) {
      for (const b of [a + 1, a + SIZE]) {
        if (!valid(b) || !adjacent(a, b)) continue;
        if (board[a].power || board[b].power) return [a, b];
        if (board[a].color === board[b].color) continue;
        exchange(board, a, b);
        const runs = matches(board);
        exchange(board, a, b);
        if (!runs.length) continue;
        const hits = damageArea(new Set(runs.flat()));
        const value = [...hits].filter(i => this.traps[i]).length * 10 + Math.max(...runs.map(run => run.length));
        if (value > bestValue) {
          best = [a, b];
          bestValue = value;
        }
      }
    }
    return best;
  }

  tap(index) {
    if (this.phase !== 'playing' || this.pending || !valid(index)) return false;
    this.hint = null;
    if (this.board[index].power) return this.swap(index);
    if (this.selected !== null && adjacent(this.selected, index)) return this.swap(this.selected, index);
    this.selected = this.selected === index ? null : index;
    return true;
  }

  swap(a, b = a) {
    if (this.phase !== 'playing' || this.pending || !valid(a) || !valid(b)) return false;
    if (a === b ? !this.board[a].power : !adjacent(a, b)) return false;
    this.selected = this.hint = null;
    this.combo = 0;
    exchange(this.board, a, b);
    const runs = matches(this.board);
    const bombs = [...new Set([a, b])].filter(index => this.board[index].power);
    if (!runs.length && !bombs.length) {
      this.events.push({ type: 'swap' });
      this.pending = { time: TIMING.swap, restore: [a, b] };
      return true;
    }
    this.moves--;
    this.events.push({ type: 'swap' });
    this.pending = { time: TIMING.swap, runs, bombs, preferred: [b, a] };
    return true;
  }

  clear(runs, bombs, preferred) {
    this.combo++;
    this.bestCombo = Math.max(this.combo, this.bestCombo);
    const hits = new Set(runs.flat());
    const spawned = new Map();
    const intersections = [...hits].filter(index => runs.filter(run => run.includes(index)).length > 1);
    for (const index of intersections) {
      if (!this.board[index].power) spawned.set(index, 'blast');
    }
    for (const run of runs.filter(group => group.length >= 4)) {
      if (intersections.some(index => run.includes(index))) continue;
      const index = [...preferred, run[Math.floor(run.length / 2)], ...run]
        .find(cell => run.includes(cell) && !this.board[cell].power);
      if (index !== undefined) spawned.set(index, run.length >= 5 ? 'blast' : row(run[0]) === row(run[1]) ? 'row' : 'column');
    }
    for (const index of bombs) hits.add(index);
    let detonated = 0;
    // A Set iterator includes cells added by chained detonations.
    for (const index of hits) {
      const power = this.board[index].power;
      if (!power) continue;
      detonated++;
      for (let cell = 0; cell < TOTAL; cell++) {
        const inBlast = Math.abs(row(cell) - row(index)) <= 2 && Math.abs(col(cell) - col(index)) <= 2;
        if (power === 'row' && row(cell) === row(index) ||
            power === 'column' && col(cell) === col(index) || power === 'blast' && inBlast) hits.add(cell);
      }
    }
    const breaks = [];
    const strikes = [];
    for (const index of damageArea(hits)) {
      if (!this.traps[index]) continue;
      strikes.push(index);
      if (--this.traps[index] === 0) breaks.push(index);
    }
    this.remaining -= breaks.length;
    const points = (hits.size * 15 + strikes.length * 35 + breaks.length * 135 + detonated * 80) * this.combo;
    this.score += points;
    const cells = [...hits].map(index => ({ index, color: this.board[index].color }));
    this.events.push({ type: 'clear', cells, strikes, breaks, points, combo: this.combo, detonated, spawned: [...spawned] });
    for (const index of hits) {
      if (spawned.has(index)) this.board[index].power = spawned.get(index);
      else this.board[index] = null;
    }
    this.pending = { time: TIMING.clear, drop: true };
  }

  drop() {
    const origins = new Map();
    for (let c = 0; c < SIZE; c++) {
      let target = SIZE - 1;
      for (let r = SIZE - 1; r >= 0; r--) {
        const gem = this.board[r * SIZE + c];
        if (!gem) continue;
        this.board[target * SIZE + c] = gem;
        target--;
      }
      for (let r = target; r >= 0; r--) {
        const gem = this.gem(Math.floor(this.fillRandom() * this.stage.colors));
        this.board[r * SIZE + c] = gem;
        origins.set(gem.id, r - target - 1);
      }
    }
    this.events.push({ type: 'drop', origins });
    this.pending = { time: TIMING.fall, cascade: true };
  }

  finish() {
    this.pending = null;
    if (!this.remaining) {
      this.score += this.moves * 120;
      this.phase = 'victory';
      this.events.push({ type: 'victory' });
    } else if (!this.moves) {
      this.phase = 'gameover';
      this.events.push({ type: 'gameover' });
    } else if (!this.findMove()) {
      this.board = this.opening(this.fillRandom);
      this.events.push({ type: 'shuffle' });
    }
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (!this.pending) return;
    this.pending.time -= dt;
    if (this.pending.time > 0) return;
    const next = this.pending;
    if (next.restore) {
      exchange(this.board, ...next.restore);
      this.events.push({ type: 'reject' });
      this.pending = { time: TIMING.swap, settle: true };
    } else if (next.settle) {
      this.pending = null;
    } else if (next.drop) {
      this.drop();
    } else if (next.cascade) {
      const runs = matches(this.board);
      if (runs.length) this.clear(runs, [], []);
      else this.finish();
    } else {
      this.clear(next.runs, next.bombs, next.preferred);
    }
  }
}

export function runSelfTests() {
  const checks = {};
  const add = (name, detail, test) => {
    try { checks[name] = { pass: Boolean(test()), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  };
  const fresh = () => {
    const game = new ChamberGame(31);
    game.load(0);
    return game;
  };
  const settle = game => {
    for (let i = 0; game.pending && i < 1000; i++) game.update(0.05);
    return !game.pending;
  };
  add('authoredChambers', 'All ten openings are stable, playable and populated with traps.', () =>
    STAGES.every((stage, level) => {
      const game = fresh();
      game.load(level);
      return game.remaining === stage.traps.length && !matches(game.board).length && Boolean(game.findMove());
    }));
  add('matchingSwap', 'A match spends one move, awards points and refills the board.', () => {
    const game = fresh();
    return game.swap(...game.findMove()) && settle(game) && game.moves === game.stage.moves - 1 &&
      game.score > 0 && game.board.every(Boolean) && !matches(game.board).length;
  });
  add('invalidSwap', 'An unmatched swap reverses without spending a move.', () => {
    const game = fresh();
    const opening = [...game.board];
    for (let a = 0; a < TOTAL; a++) {
      const b = a + 1;
      if (!valid(b) || !adjacent(a, b)) continue;
      game.swap(a, b);
      if (game.pending.restore) return settle(game) && game.moves === game.stage.moves &&
        game.board.every((gem, index) => gem === opening[index]);
      game.load(0);
    }
    return false;
  });
  add('chainBlast', 'Charged gems can trigger one another and break armored traps.', () => {
    const game = fresh();
    game.board[24].power = 'row';
    game.board[23].power = 'column';
    game.traps[24] = 2;
    game.tap(24);
    game.update(1);
    const effect = game.events.find(event => event.type === 'clear');
    return effect.detonated === 2 && game.traps[24] === 1 && game.moves === game.stage.moves - 1;
  });
  add('rescueOnLastMove', 'Clearing the last trap wins even when the move counter reaches zero.', () => {
    const game = fresh();
    game.traps.fill(0);
    game.traps[24] = game.remaining = game.moves = 1;
    game.board[24].power = 'blast';
    game.tap(24);
    return settle(game) && game.phase === 'victory' && game.moves === 0 && game.remaining === 0;
  });
  add('outOfMoves', 'An uncleared chamber is lost when the moves run out.', () => {
    const game = fresh();
    game.traps.fill(0);
    game.traps[0] = game.remaining = game.moves = 1;
    game.board[48].power = 'row';
    game.tap(48);
    return settle(game) && game.phase === 'gameover' && game.remaining === 1;
  });
  add('liveClock', 'Simulation ticks advance only while the chamber is playing.', () => {
    const game = fresh();
    game.update(0.016);
    game.phase = 'paused';
    game.update(0.016);
    return game.tick === 1;
  });
  return checks;
}
