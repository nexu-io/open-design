import { COLS, ROWS, LEVELS, TIMING, PULSE_CHARGE } from './config.js';

const SIZE = COLS * ROWS;
export const column = index => index % COLS;
export const row = index => Math.floor(index / COLS);
const adjacent = (first, second) => Math.abs(column(first) - column(second)) + Math.abs(row(first) - row(second)) === 1;
const exchange = (board, a, b) => { [board[a], board[b]] = [board[b], board[a]]; };

function matchGroups(board) {
  const groups = [];
  for (const stride of [1, COLS]) {
    for (let start = 0; start < SIZE; start++) {
      const tile = board[start];
      if (!tile) continue;
      const coordinate = stride === 1 ? column : row;
      if (coordinate(start) > 0 && board[start - stride]?.kind === tile.kind) continue;
      const run = [start];
      const end = stride === 1 ? COLS : ROWS;
      for (let distance = 1; coordinate(start) + distance < end; distance++) {
        const index = start + distance * stride;
        if (board[index]?.kind !== tile.kind) break;
        run.push(index);
      }
      if (run.length >= 3) groups.push({ cells: run, stride });
    }
  }
  return groups;
}

function legalSwap(board, a, b) {
  if (!board[a] || !board[b] || !adjacent(a, b)) return false;
  if (board[a].boost || board[b].boost) return true;
  if (board[a].kind === board[b].kind) return false;
  exchange(board, a, b);
  const valid = matchGroups(board).length > 0;
  exchange(board, a, b);
  return valid;
}

function findMove(board) {
  for (let a = 0; a < SIZE; a++) {
    if (column(a) < COLS - 1 && legalSwap(board, a, a + 1)) return [a, a + 1];
    if (row(a) < ROWS - 1 && legalSwap(board, a, a + COLS)) return [a, a + COLS];
  }
  return null;
}

export class ReefGame {
  constructor() {
    this.tick = 0;
    this.events = [];
    this.setup(0);
    this.phase = 'title';
  }

  setup(level) {
    this.level = level;
    const stage = LEVELS[level];
    this.seed = stage.seed;
    this.mask = Array.from({ length: SIZE }, (_, index) => stage.reef?.[row(index)]?.[column(index)] ?? '.');
    this.pearls = new Set(this.mask.flatMap((mark, index) => mark === 'o' ? [index] : []));
    this.goals = { ...stage.goals };
    this.moves = stage.moves;
    this.score = this.cleared = this.cascade = this.bestCascade = this.charge = 0;
    this.idle = 0;
    this.selected = null;
    this.cursor = null;
    this.transition = null;
    this.armed = false;
    this.events.length = 0;
    this.populate();
  }

  randomKind() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(this.seed / 4294967296 * LEVELS[this.level].kinds);
  }

  populate() {
    do {
      this.board = Array(SIZE).fill(null);
      for (let index = 0; index < SIZE; index++) {
        if (this.mask[index] === '#') continue;
        const left = column(index) >= 2 && this.board[index - 1]?.kind === this.board[index - 2]?.kind
          ? this.board[index - 1]?.kind : -1;
        const above = row(index) >= 2 && this.board[index - COLS]?.kind === this.board[index - COLS * 2]?.kind
          ? this.board[index - COLS]?.kind : -1;
        let kind = this.randomKind();
        while (kind === left || kind === above) kind = this.randomKind();
        this.board[index] = { kind };
      }
      this.hint = findMove(this.board);
    } while (!this.hint);
  }

  start(level = this.level) {
    if (!Number.isInteger(level) || !LEVELS[level]) return false;
    this.setup(level);
    this.phase = 'playing';
    this.events.push({ type: 'start' });
    return true;
  }

  setTransition(type, details = {}) {
    this.transition = { type, time: 0, duration: TIMING[type === 'reject' ? 'swap' : type], ...details };
  }

  tap(index) {
    if (this.phase !== 'playing' || this.transition || !this.board[index]) return false;
    this.cursor = index;
    this.idle = 0;
    if (this.armed) return this.pulse(index);
    const previous = this.selected;
    if (previous !== null && adjacent(previous, index)) return this.swap(previous, index);
    this.selected = index === previous ? null : index;
    if (this.selected !== null) this.events.push({ type: 'pick' });
    return true;
  }

  swap(a, b) {
    if (this.phase !== 'playing' || this.transition || this.armed || !this.board[a] || !this.board[b] || !adjacent(a, b)) return false;
    this.cursor = b;
    this.selected = null;
    this.idle = 0;
    this.cascade = 0;
    const valid = legalSwap(this.board, a, b);
    const triggers = [];
    if (this.board[a].boost) triggers.push(b);
    if (this.board[b].boost) triggers.push(a);
    this.setTransition('swap', { a, b, valid, triggers });
    this.events.push({ type: 'swap' });
    if (valid) this.moves--;
    return true;
  }

  togglePulse() {
    if (this.phase !== 'playing' || this.transition || this.charge < PULSE_CHARGE) return false;
    this.armed = !this.armed;
    this.selected = null;
    this.idle = 0;
    return true;
  }

  pulse(index) {
    if (this.phase !== 'playing' || this.transition || this.charge < PULSE_CHARGE || !this.board[index]) return false;
    this.armed = false;
    this.charge = 0;
    this.cascade = 0;
    this.idle = 0;
    this.cursor = index;
    this.selected = null;
    this.clear([], [], this.radius(index, 1), true);
    return true;
  }

  radius(center, distance) {
    return this.board.flatMap((tile, index) => tile && Math.abs(column(index) - column(center)) <= distance
      && Math.abs(row(index) - row(center)) <= distance ? [index] : []);
  }

  clear(groups, preferred = [], activated = [], pulse = false) {
    const cells = new Set(activated);
    const hits = new Map();
    for (const group of groups) {
      for (const index of group.cells) {
        cells.add(index);
        hits.set(index, (hits.get(index) ?? 0) + 1);
      }
    }
    const crossing = [...hits].filter(([, count]) => count > 1).map(([index]) => index);
    const longest = groups.reduce((best, group) => !best || group.cells.length > best.cells.length ? group : best, null);
    let reward = null;
    if (!pulse && !activated.length && (crossing.length || longest?.cells.length >= 4)) {
      const choices = crossing.length ? crossing : longest.cells;
      const index = preferred.find(cell => choices.includes(cell) && !this.board[cell].boost)
        ?? choices.find(cell => !this.board[cell].boost);
      if (index !== undefined) {
        const boost = crossing.length || longest.cells.length >= 5 ? 'burst' : longest.stride === 1 ? 'row' : 'column';
        reward = { index, tile: { kind: this.board[index].kind, boost } };
      }
    }
    const blasts = [];
    for (const index of cells) {
      const { boost } = this.board[index];
      if (!boost) continue;
      blasts.push({ index, boost });
      const affected = boost === 'burst' ? this.radius(index, 2) : this.board.flatMap((tile, cell) => {
        const aligned = boost === 'row' ? row(cell) === row(index) : column(cell) === column(index);
        return tile && aligned ? [cell] : [];
      });
      affected.forEach(cell => cells.add(cell));
    }
    this.cascade++;
    this.bestCascade = Math.max(this.bestCascade, this.cascade);
    const pieces = [...cells].map(index => {
      const { kind } = this.board[index];
      const pearl = this.pearls.delete(index);
      if (this.goals[kind] > 0) this.goals[kind]--;
      return { index, kind, pearl };
    });
    const points = pieces.length * 10 * this.cascade + pieces.filter(piece => piece.pearl).length * 40;
    this.score += points;
    this.cleared += pieces.length;
    if (!pulse) this.charge = Math.min(PULSE_CHARGE, this.charge + pieces.length);
    this.setTransition('clear', { cells, reward });
    this.events.push({ type: 'clear', pieces, points, combo: this.cascade, blasts, pulse, reward, center: this.cursor });
  }

  fall() {
    const { cells, reward } = this.transition;
    cells.forEach(index => { this.board[index] = null; });
    if (reward) this.board[reward.index] = reward.tile;
    const offsets = new Map();
    for (let x = 0; x < COLS; x++) {
      const slots = this.mask.flatMap((mark, index) => mark !== '#' && column(index) === x ? [index] : []);
      const survivors = slots.flatMap(index => this.board[index] ? [{ index, tile: this.board[index] }] : []);
      let incoming = 0;
      for (let position = slots.length - 1; position >= 0; position--) {
        const index = slots[position];
        const survivor = survivors.pop();
        this.board[index] = survivor?.tile ?? { kind: this.randomKind() };
        offsets.set(index, survivor ? row(survivor.index) - row(index) : row(slots[0]) - row(index) - ++incoming);
      }
    }
    this.setTransition('fall', { offsets });
  }

  settle() {
    this.transition = null;
    this.idle = 0;
    if (Object.values(this.goals).every(count => count === 0) && this.pearls.size === 0) {
      this.phase = 'victory';
      this.events.push({ type: 'win' });
    } else if (this.moves === 0) {
      this.phase = 'gameover';
      this.events.push({ type: 'loss' });
    } else {
      this.hint = findMove(this.board);
      if (!this.hint) {
        this.populate();
        this.setTransition('shuffle');
        this.events.push({ type: 'shuffle' });
      }
    }
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (!this.transition) {
      this.idle += dt;
      return;
    }
    const transition = this.transition;
    transition.time += dt;
    if (transition.time < transition.duration) return;
    switch (transition.type) {
      case 'swap': {
        const { a, b, valid, triggers } = transition;
        exchange(this.board, a, b);
        if (valid) this.clear(matchGroups(this.board), [b, a], triggers);
        else {
          this.setTransition('reject', { a, b });
          this.events.push({ type: 'reject' });
        }
        break;
      }
      case 'reject':
        exchange(this.board, transition.a, transition.b);
        this.transition = null;
        break;
      case 'clear':
        this.fall();
        break;
      case 'fall': {
        const groups = matchGroups(this.board);
        if (groups.length) this.clear(groups);
        else this.settle();
        break;
      }
      case 'shuffle':
        this.transition = null;
        break;
    }
  }
}

export function runSelfTests() {
  const fresh = () => { const game = new ReefGame(); game.start(); return game; };
  const finish = game => {
    for (let step = 0; game.transition && step < 260; step++) game.update(.04);
    return !game.transition;
  };
  const tests = {
    'Playable stage openings': () => LEVELS.every((_, index) => {
      const game = fresh();
      return game.start(index) && !matchGroups(game.board).length && game.hint
        && game.mask.every((mark, cell) => (mark === '#') === (game.board[cell] === null))
        && game.pearls.size === game.mask.filter(mark => mark === 'o').length;
    }),
    'Rejected swap restores board': () => {
      const game = fresh();
      const before = JSON.stringify(game.board);
      const moves = game.moves;
      const cell = game.board.findIndex((_, index) => column(index) < COLS - 1 && !legalSwap(game.board, index, index + 1));
      return game.swap(cell, cell + 1) && finish(game) && before === JSON.stringify(game.board) && moves === game.moves;
    },
    'Match spends one move and scores': () => {
      const game = fresh();
      return game.swap(...game.hint) && finish(game) && game.moves === LEVELS[0].moves - 1 && game.score >= 30
        && game.cleared >= 3 && game.charge >= 3 && !matchGroups(game.board).length;
    },
    'Four in a row creates a line booster': () => {
      const game = fresh();
      const cells = [0, 1, 2, 3];
      cells.forEach(index => { game.board[index] = { kind: 0 }; });
      game.clear([{ cells, stride: 1 }], [2]);
      game.update(1);
      return game.transition.type === 'fall' && game.board.some(tile => tile?.boost === 'row');
    },
    'Pulse collects pearls without spending a move': () => {
      const game = fresh();
      game.start(2);
      game.charge = PULSE_CHARGE;
      const pearl = [...game.pearls][0];
      return game.togglePulse() && game.tap(pearl) && !game.pearls.has(pearl) && game.charge === 0
        && game.moves === LEVELS[2].moves && game.score >= 40;
    },
    'Win takes priority on the final move': () => {
      const game = fresh();
      game.goals = {};
      game.moves = 1;
      return game.swap(...game.hint) && finish(game) && game.phase === 'victory';
    },
    'Loss and pause stop simulation ticks': () => {
      const game = fresh();
      game.phase = 'paused';
      game.update(1);
      if (game.tick !== 0) return false;
      game.phase = 'playing';
      game.moves = 1;
      if (!game.swap(...game.hint) || !finish(game) || game.phase !== 'gameover') return false;
      const tick = game.tick;
      game.update(1);
      return tick > 0 && game.tick === tick;
    },
  };
  return Object.fromEntries(Object.entries(tests).map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? 'Passed' : 'Unexpected simulation state' }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}
