import { CAPACITY, COINS, COMBO_SECONDS, LEVELS } from './config.js';

const top = pile => pile.at(-1);

export function transferCount(wells, from, to) {
  if (from === to || !Number.isInteger(from) || !Number.isInteger(to)) return 0;
  const source = wells[from];
  const target = wells[to];
  if (!source?.length || !target || target.length >= CAPACITY) return 0;
  const color = top(source);
  if (target.length && top(target) !== color) return 0;
  let run = 1;
  while (source[source.length - 1 - run] === color) run++;
  return Math.min(run, CAPACITY - target.length);
}

export function applyTransfer(wells, from, to, count) {
  const source = wells[from];
  const target = wells[to];
  const color = top(source);
  target.push(...source.splice(-count));
  const merged = target.length === CAPACITY && target.every(coin => coin === color);
  if (merged) target.length = 0;
  return merged;
}

export class CoinGame {
  constructor(index = 0) {
    this.tick = 0;
    this.load(index, 'ready');
  }

  load(index, phase = 'playing') {
    this.index = index;
    this.level = LEVELS[index];
    this.wells = this.level.wells.map(well => [...well]);
    this.goal = this.wells.reduce((sum, well) => sum + well.length, 0) / CAPACITY;
    this.phase = phase;
    this.score = 0;
    this.merges = 0;
    this.moves = 0;
    this.combo = 0;
    this.elapsed = 0;
    this.lastMerge = -Infinity;
    this.selected = -1;
    this.vault = {};
    this.history = [];
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    if (this.elapsed - this.lastMerge > COMBO_SECONDS) this.combo = 0;
  }

  choose(index) {
    if (this.phase !== 'playing' || !Number.isInteger(index) || !this.wells[index]) return null;
    if (index === this.selected) {
      this.selected = -1;
      return { type: 'cancel' };
    }
    if (this.selected >= 0) {
      const moved = this.move(this.selected, index);
      if (moved?.type !== 'blocked') return moved;
      if (!this.wells[index].length || top(this.wells[index]) === top(this.wells[this.selected])) return moved;
    }
    if (!this.wells[index].length) return { type: 'blocked', index };
    this.selected = index;
    return { type: 'pick', index, color: top(this.wells[index]) };
  }

  move(from, to) {
    if (this.phase !== 'playing') return null;
    const count = transferCount(this.wells, from, to);
    if (!count) return { type: 'blocked', index: to };
    const source = this.wells[from];
    const target = this.wells[to];
    const color = top(source);
    const start = source.length - count;
    const end = target.length;
    this.history.push({
      wells: this.wells.map(well => [...well]), score: this.score, moves: this.moves,
      merges: this.merges, vault: { ...this.vault },
    });
    const merged = applyTransfer(this.wells, from, to, count);
    this.moves++;
    this.selected = -1;
    let points = 0;
    if (merged) {
      this.combo = this.elapsed - this.lastMerge <= COMBO_SECONDS ? this.combo + 1 : 1;
      this.lastMerge = this.elapsed;
      this.vault[color] = (this.vault[color] ?? 0) + 1;
      this.merges++;
      points = 100 * this.combo + 50 * (this.vault[color] - 1);
      this.score += points;
    }
    if (this.merges === this.goal) this.phase = 'win';
    else if (!this.wells.some((_, a) => this.wells.some((__, b) => transferCount(this.wells, a, b)))) this.phase = 'loss';
    return { type: 'move', from, to, count, start, end, color, merged, points, combo: this.combo };
  }

  undo() {
    if (!['playing', 'loss'].includes(this.phase) || !this.history.length) return null;
    Object.assign(this, this.history.pop());
    this.phase = 'playing';
    this.combo = 0;
    this.lastMerge = -Infinity;
    this.selected = -1;
    return { type: 'undo' };
  }
}

// Verified source/destination pairs, using zero-based well numbers.
const ROUTES = [
  '02 10 21 02',
  '23 12 01 02 30 13',
  '14 01 05 20 30 53 24 32 31 43',
  '05 10 20 30 23 12 15 40 42 43 04',
  '35 45 34 13 15 01 41 24 23 02 40 24',
  '16 01 07 06 20 27 32 46 43 42 14 31 03 51 53 57 45',
  '37 57 15 63 26 27 12 27 02 42 34 43 74 37 30 43 64 16 41 01 51 07 52 05 65 36',
  '67 17 47 01 06 04 26 32 03 60 17 10 16 20 32 43 74 21 32 43 04 54 56 15',
  '68 18 58 01 26 12 35 21 46 12 34 43 21 34 48 38 53 65 74 56 07 03 65 53 63 06 15 71 25 24 62 27',
  '68 76 87 76 16 16 31 73 41 37 31 23 02 07 40 34 54 01 60 23 72 53 51 05',
];

function replay(game, route) {
  return route.split(' ').every(pair => game.move(Number(pair[0]), Number(pair[1]))?.type === 'move');
}

export function runSelfTests() {
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const game = new CoinGame();
  const solved = LEVELS.length === ROUTES.length && ROUTES.every((route, index) => {
    const stage = new CoinGame(index);
    stage.load(index);
    return replay(stage, route) && stage.phase === 'win' && stage.wells.every(well => !well.length);
  });
  const valid = LEVELS.every(({ wells }) => {
    const pile = wells.join('');
    return wells.length % 3 === 0 && wells.includes('') &&
      wells.every(well => well.length <= CAPACITY && !/^([A-Z])\1{3}$/.test(well)) &&
      [...new Set(pile)].every(color => COINS[color] && [...pile].filter(coin => coin === color).length % CAPACITY === 0);
  });
  const before = JSON.stringify(game.wells);
  game.step(0.016);
  const frozen = game.tick === 0;
  game.load(0);
  game.step(0.016);
  game.phase = 'paused';
  game.step(0.016);
  const ticks = frozen && game.tick === 1;
  game.phase = 'playing';
  const blocked = game.move(0, 1)?.type === 'blocked' && JSON.stringify(game.wells) === before;
  game.move(0, 2);
  const undo = game.undo()?.type === 'undo' && game.moves === 0 && JSON.stringify(game.wells) === before;
  replay(game, ROUTES[0]);
  const win = game.phase === 'win' && game.merges === game.goal && game.score > 0;
  const double = new CoinGame(4);
  double.load(4);
  replay(double, ROUTES[4]);
  const upgraded = double.vault.G === 2 && double.combo === double.goal;
  game.load(0);
  game.wells = ['GRJ', 'JRGJ', 'RRBR'].map(pile => [...pile]);
  game.move(1, 0);
  const loss = game.phase === 'loss' && game.undo()?.type === 'undo' && game.phase === 'playing';
  return {
    layouts: check(valid, 'Coin counts and well capacity are valid in every stage.'),
    solvable: check(solved, 'A complete winning route was replayed for each of the ten stages.'),
    clock: check(ticks, 'Only a playing simulation step advances the tick.'),
    matching: check(blocked, 'Different top colors cannot be transferred.'),
    undo: check(undo, 'Undo restores the previous wells and move count.'),
    merge: check(win && upgraded, 'Full sets score, build a combo and upgrade a vault mint when repeated.'),
    deadlock: check(loss, 'A blocked board ends the stage and undo reopens it.'),
  };
}
