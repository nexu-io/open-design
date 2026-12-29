import { BOOSTERS, FOOD, GRID, MODES, RENOVATIONS, STAGES } from './config.js';

const SIDE = GRID.size;
const COUNT = SIDE * SIDE;
const rowOf = index => Math.floor(index / SIDE);
const colOf = index => index % SIDE;
const valid = index => Number.isInteger(index) && index >= 0 && index < COUNT;
const adjacent = (a, b) => Math.abs(rowOf(a) - rowOf(b)) + Math.abs(colOf(a) - colOf(b)) === 1;

function neighbors(index) {
  return [index - SIDE, index + SIDE, index - 1, index + 1]
    .filter(next => valid(next) && adjacent(index, next));
}

export function clusterAt(board, index) {
  const tile = board[index];
  if (!tile || tile.boost) return [];
  const visited = new Set([index]);
  const group = [index];
  for (const current of group) {
    for (const next of neighbors(current)) {
      if (visited.has(next)) continue;
      visited.add(next);
      if (board[next]?.food === tile.food && !board[next].boost) group.push(next);
    }
  }
  return group;
}

function linesOn(board, through = null) {
  const matches = new Set();
  for (let line = 0; line < SIDE; line++) {
    for (const across of [true, false]) {
      const at = step => across ? line * SIDE + step : step * SIDE + line;
      let start = 0;
      while (start < SIDE) {
        const food = board[at(start)]?.food;
        let end = start + 1;
        while (food !== undefined && end < SIDE && board[at(end)]?.food === food) end++;
        if (end - start >= 3) {
          const run = Array.from({ length: end - start }, (_, step) => at(start + step));
          if (!through || run.some(index => through.has(index))) {
            for (const index of run) matches.add(index);
          }
        }
        start = end;
      }
    }
  }
  return matches;
}

const boosterFor = size => ['rainbow', 'bomb', 'rocket'].find(key => size >= BOOSTERS[key].minimum);
const starsFor = (moves, total) => moves >= Math.ceil(total * .3) ? 3 : moves >= Math.ceil(total * .12) ? 2 : 1;

export class BistroGame {
  constructor(best = []) {
    this.best = STAGES.map((_, i) => Number.isInteger(best[i]) ? Math.max(0, Math.min(3, best[i])) : 0);
    this.open(0, 0, 'title');
  }

  open(level = this.level, mode = this.mode, phase = 'playing') {
    if (!STAGES[level] || !MODES[mode]) return false;
    this.level = Number(level);
    this.mode = Number(mode);
    this.stage = STAGES[level];
    this.phase = phase;
    this.totalMoves = this.stage.moves - MODES[mode].moveCost;
    this.moves = this.totalMoves;
    this.score = this.turns = this.served = this.boosts = this.stars = 0;
    this.serial = 0;
    this.seed = 11432 + this.level * 7283;
    this.menu = [...new Set(this.stage.rows.join(''))].map(code => FOOD.findIndex(food => food.code === code));
    this.orders = Object.entries(this.stage.orders)
      .map(([code, total]) => ({ food: FOOD.findIndex(food => food.code === code), total, left: total }));
    this.board = this.stage.rows.join('').split('').map(code => this.tile(FOOD.findIndex(food => food.code === code)));
    return true;
  }

  random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  tile(food = this.menu[Math.floor(this.random() * this.menu.length)]) {
    return { id: ++this.serial, food, boost: null };
  }

  get totalStars() {
    return this.best.reduce((total, stars) => total + stars, 0);
  }

  get renovation() {
    return RENOVATIONS.findLast(item => this.totalStars >= item.stars);
  }

  stats() {
    return {
      score: this.score, level: this.level + 1, moves: this.moves, mode: this.mode,
      ordersRemaining: this.orders.reduce((total, order) => total + order.left, 0),
      served: this.served, turns: this.turns, boostersUsed: this.boosts,
      stars: this.stars, totalStars: this.totalStars,
    };
  }

  tap(index) {
    if (this.phase !== 'playing' || !valid(index)) return null;
    const tile = this.board[index];
    if (tile.boost) return this.commit(new Set([index]), index);
    const group = clusterAt(this.board, index);
    if (group.length < 2) return null;
    return this.commit(new Set(group), index, boosterFor(group.length));
  }

  swap(a, b) {
    if (this.phase !== 'playing' || !valid(a) || !valid(b) || !adjacent(a, b)) return null;
    const before = this.board.slice();
    const first = before[a], second = before[b];
    if (!first.boost && !second.boost && first.food === second.food) return null;
    [this.board[a], this.board[b]] = [second, first];
    const shifted = this.board.slice();
    let matched = new Set();
    const colors = new Map();
    if (first.boost || second.boost) {
      if (first.boost) {
        matched.add(b);
        colors.set(b, second.food);
      }
      if (second.boost) {
        matched.add(a);
        colors.set(a, first.food);
      }
    } else {
      matched = linesOn(this.board, new Set([a, b]));
    }
    const shift = { type: 'swap', before, after: shifted, duration: .14 };
    if (!matched.size) {
      this.board = before;
      return { valid: false, events: [shift, { ...shift, before: shifted, after: before }] };
    }
    return this.commit(matched, matched.has(b) ? b : a, boosterFor(matched.size), [shift], colors, true);
  }

  commit(matched, pivot, boost, events = [], colors = new Map(), cascade = false) {
    this.moves--;
    this.turns++;
    this.clear(matched, pivot, boost, events, colors, 1);
    for (let combo = 2; cascade && combo <= 5 && this.orders.some(order => order.left); combo++) {
      const next = linesOn(this.board);
      if (!next.size) break;
      this.clear(next, next.values().next().value, boosterFor(next.size), events, new Map(), combo);
    }

    if (this.orders.every(order => order.left === 0)) {
      this.phase = 'victory';
      this.stars = starsFor(this.moves, this.totalMoves);
      this.best[this.level] = Math.max(this.best[this.level], this.stars);
      this.score += this.moves * 55;
    } else if (this.moves === 0) {
      this.phase = 'gameover';
    } else if (!this.hasMove()) this.restorePair(events);
    return { valid: true, events };
  }

  restorePair(events) {
    const before = this.board.slice();
    const firstByFood = new Map();
    for (const [index, tile] of this.board.entries()) {
      if (firstByFood.has(tile.food)) {
        const target = neighbors(firstByFood.get(tile.food))[0];
        [this.board[index], this.board[target]] = [this.board[target], this.board[index]];
        events.push({ type: 'shuffle', before, after: this.board.slice(), duration: .32 });
        return;
      }
      firstByFood.set(tile.food, index);
    }
  }

  hasMove() {
    return this.board.some((tile, index) => tile.boost || neighbors(index).some(next => this.board[next].food === tile.food));
  }

  clear(matched, pivot, boost, events, colors, combo) {
    const before = this.board.slice();
    const hits = [...matched];
    const blasts = [];
    for (const index of hits) {
      const tile = before[index];
      if (!tile.boost) continue;
      blasts.push({ index, kind: tile.boost, axis: tile.axis });
      this.boosts++;
      for (let next = 0; next < COUNT; next++) {
        const dx = Math.abs(colOf(index) - colOf(next));
        const dy = Math.abs(rowOf(index) - rowOf(next));
        const reaches = tile.boost === 'rocket' ? (tile.axis === 'row' ? dy === 0 : dx === 0)
          : tile.boost === 'bomb' ? dx <= 1 && dy <= 1
            : before[next].food === (colors.get(index) ?? tile.food);
        if (reaches && !matched.has(next)) {
          matched.add(next);
          hits.push(next);
        }
      }
    }

    // An existing booster can detonate or chain but cannot be used as a craft base.
    if (boost && before[pivot].boost) boost = null;
    const removed = [];
    for (const index of hits) {
      const tile = before[index];
      if (boost && index === pivot) {
        const group = [...matched];
        const width = Math.max(...group.map(colOf)) - Math.min(...group.map(colOf));
        const height = Math.max(...group.map(rowOf)) - Math.min(...group.map(rowOf));
        this.board[index] = { ...tile, boost, axis: width >= height ? 'row' : 'column' };
        continue;
      }
      const order = this.orders.find(item => item.food === tile.food && item.left > 0);
      if (order) {
        order.left--;
        this.served++;
      }
      removed.push(index);
      this.board[index] = null;
    }
    const points = removed.length * (15 + 5 * (combo - 1)) + blasts.length * 60 + (boost ? 35 : 0);
    this.score += points;
    const revealed = this.board.slice();
    this.drop();
    events.push({
      type: 'clear', before, revealed, after: this.board.slice(), removed, blasts, points,
      pivot, boost, combo, duration: blasts.length ? .58 : .43,
      orders: this.orders.map(order => ({ ...order })), score: this.score,
    });
  }

  drop() {
    for (let col = 0; col < SIDE; col++) {
      let write = SIDE - 1;
      for (let row = SIDE - 1; row >= 0; row--) {
        const tile = this.board[row * SIDE + col];
        if (tile) this.board[write-- * SIDE + col] = tile;
      }
      while (write >= 0) this.board[write-- * SIDE + col] = this.tile();
    }
  }
}

export function runSelfTests() {
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const make = () => {
    const game = new BistroGame();
    game.open();
    return game;
  };
  const game = make();
  const initial = JSON.stringify(game.board);
  const first = game.tap(0);
  const tapPassed = first?.valid && game.moves === 18 && game.score > 0
    && game.orders[0].left < 12 && game.board.every(Boolean) && new Set(game.board.map(tile => tile.id)).size === COUNT;
  game.open();
  const reset = JSON.stringify(game.board) === initial && game.moves === 19 && game.score === 0;

  const swap = make();
  const swapStart = JSON.stringify(swap.board);
  const rejected = swap.swap(0, 6) === null && swap.swap(1, 2) === null
    && !swap.swap(6, 13)?.valid && JSON.stringify(swap.board) === swapStart && swap.turns === 0;
  let accepted = false;
  for (let a = 0; a < COUNT && !accepted; a++) {
    for (const b of neighbors(a)) {
      if (swap.swap(a, b)?.valid) {
        accepted = swap.turns === 1 && swap.score > 0;
        break;
      }
    }
  }

  const boosts = make();
  boosts.board[0] = { ...boosts.board[0], boost: 'rocket', axis: 'row' };
  boosts.board[1] = { ...boosts.board[1], boost: 'bomb' };
  boosts.board[8] = { ...boosts.board[8], boost: 'rainbow' };
  const chain = boosts.tap(0)?.events[0];

  const win = make();
  win.moves = 1;
  win.orders.forEach(order => { order.left = order.food === 0 ? 1 : 0; });
  win.tap(0);
  const won = win.phase === 'victory' && win.moves === 0 && win.best[0] === 1 && win.tap(0) === null;
  win.open(1, 1);
  const progressed = win.level === 1 && win.moves === STAGES[1].moves - 4 && win.best[0] === 1;

  const loss = make();
  loss.moves = 1;
  loss.tap(0);

  return {
    authoredStages: check(STAGES.length === 12 && STAGES.every((stage, index) => {
      const draft = make();
      draft.open(index);
      return stage.rows.length === SIDE && stage.rows.every(row => row.length === SIDE)
        && draft.board.every(tile => FOOD[tile.food]) && draft.hasMove()
        && draft.orders.every(order => draft.menu.includes(order.food) && order.total > 0);
    }), 'All 12 stages have full, playable opening boards and available order ingredients.'),
    popAndRefill: check(tapPassed && reset, 'A pop serves food, spends one move, scores, refills and restarts deterministically.'),
    swapValidation: check(rejected && accepted, 'Invalid swaps roll back without spending a move. Line matches spend exactly one.'),
    boosterCrafting: check(first?.events[0].boost === 'rocket' && boosterFor(7) === 'bomb' && boosterFor(9) === 'rainbow', 'Groups of five, seven and nine craft the three kitchen boosters.'),
    boosterChain: check(chain?.blasts.length === 3 && boosts.boosts === 3 && chain.removed.length > SIDE && boosts.turns === 1, 'A whisk chains into a bomb and rainbow within the same move.'),
    serviceVictory: check(won && progressed, 'Finishing the order on the last move wins, awards a star and carries progress to the next stage.'),
    serviceLoss: check(loss.phase === 'gameover' && loss.moves === 0 && loss.stats().ordersRemaining > 0 && loss.swap(0, 1) === null, 'Running out of moves with open orders ends service and locks the board.'),
  };
}
