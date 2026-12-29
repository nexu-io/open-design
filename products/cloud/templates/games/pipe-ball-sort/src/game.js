import { COINS, LEVELS } from './config.js';

export class Game {
  constructor(level = 0) {
    this.load(level, 'title');
  }

  load(level, phase = 'playing') {
    this.level = level;
    this.rules = LEVELS[level];
    this.stacks = this.rules.start.map(stack => [...stack]);
    this.stacks.push(...this.rules.unlocks.map(() => []));
    this.open = this.rules.slots;
    this.phase = phase;
    this.selected = -1;
    this.dealt = 0;
    this.moves = 0;
    this.merges = 0;
    this.score = 0;
    this.tick = 0;
    this.event = null;
    this.seconds = 0;
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.seconds += dt;
  }

  canMerge(index) {
    const stack = this.stacks[index];
    return !!stack && index < this.open && stack.length === this.rules.capacity
      && stack[0] < COINS.length - 1 && stack.every(coin => coin === stack[0]);
  }

  mergeIndex() {
    return this.canMerge(this.selected) ? this.selected : this.stacks.findIndex((_, index) => this.canMerge(index));
  }

  dealIndex() {
    if (this.dealt >= this.rules.deals.length) return -1;
    return this.stacks.findIndex((stack, index) => index < this.open && !stack.length);
  }

  transferable(from, to) {
    if (from === to || from < 0 || to < 0 || from >= this.open || to >= this.open) return 0;
    const source = this.stacks[from];
    const dest = this.stacks[to];
    const coin = source.at(-1);
    if (coin === undefined || (dest.length && dest.at(-1) !== coin)) return 0;
    let run = 0;
    while (source[source.length - 1 - run] === coin) run++;
    return Math.min(run, this.rules.capacity - dest.length);
  }

  tap(index) {
    if (index < 0 || index >= this.open) return this.signal('blocked', { index, message: 'Merge stacks to unlock this tray.' });
    if (this.selected === index) {
      this.selected = -1;
      return this.signal('select', { index: -1 });
    }
    const from = this.selected;
    const count = this.transferable(from, index);
    if (count) {
      const source = this.stacks[from];
      const dest = this.stacks[index];
      const start = source.length - count;
      const height = dest.length;
      const coins = source.splice(start);
      dest.push(...coins);
      this.selected = -1;
      this.moves++;
      this.score += count * 5;
      this.signal('move', { from, index, coins, start, height });
      this.checkLoss();
      return true;
    }
    if (this.stacks[index].length) {
      this.selected = index;
      return this.signal('select', { index, mismatch: from >= 0 });
    }
    return false;
  }

  deal() {
    const index = this.dealIndex();
    if (index < 0) return this.signal('blocked', { index, message: 'Leave an empty tray for the next deal.' });
    const coins = [...this.rules.deals[this.dealt++]];
    this.stacks[index].push(...coins);
    this.selected = -1;
    this.moves++;
    this.signal('deal', { index, coins });
    this.checkLoss();
    return true;
  }

  merge(index = this.mergeIndex()) {
    if (!this.canMerge(index)) return this.signal('blocked', { index, message: 'Fill a tray with matching coins to merge.' });
    const coin = this.stacks[index][0] + 1;
    const points = COINS[coin].value * 20;
    this.stacks[index] = [coin];
    this.selected = -1;
    this.moves++;
    this.merges++;
    this.score += points;
    const unlocked = this.rules.unlocks.includes(this.merges) ? this.open++ : -1;
    this.signal('merge', { index, coin, points, unlocked });
    if (coin === this.rules.target) this.phase = 'victory';
    else this.checkLoss();
    return true;
  }

  checkLoss() {
    if (this.dealIndex() >= 0 || this.mergeIndex() >= 0) return;
    for (let from = 0; from < this.open; from++) {
      for (let to = 0; to < this.open; to++) {
        if (!this.stacks[to].length && this.stacks[from].every(coin => coin === this.stacks[from][0])) continue;
        if (this.transferable(from, to)) return;
      }
    }
    this.phase = 'gameover';
  }

  signal(type, data) {
    this.event = { type, ...data };
    return type !== 'blocked';
  }
}

export function runSelfTests() {
  const game = new Game();
  const check = (pass, detail) => ({ pass: !!pass, detail });
  const results = {
    initial_state: check(game.phase === 'title' && game.tick === 0 && game.open === 5, 'Starts at the title with five open trays.'),
  };
  game.load(0);
  game.tap(0);
  game.tap(1);
  results.matching_only = check(game.moves === 0 && game.stacks[0].length === 2, 'Different top coins cannot be stacked.');
  game.tap(0);
  game.tap(2);
  game.tap(0);
  game.tap(1);
  results.group_transfer = check(game.stacks[1].join() === '0,0,0' && game.moves === 2, 'Matching coins fill available spaces.');
  game.deal();
  results.finite_deal = check(game.stacks[0][0] === 0 && game.dealIndex() === -1, 'A deal uses one packet and one empty tray.');
  game.merge(1);
  results.merge_unlock = check(game.stacks[1][0] === 1 && game.open === 6 && game.merges === 1, 'A matching full stack upgrades and unlocks a tray.');
  game.tap(2);
  game.tap(1);
  game.merge(1);
  results.target_win = check(game.phase === 'victory' && game.stacks[1][0] === 2, 'Minting the target denomination wins the stage.');
  game.load(0);
  game.update(.016);
  game.phase = 'paused';
  game.update(.016);
  game.phase = 'playing';
  game.dealt = 1;
  game.stacks = [[0], [1], [2], [3], [4], []];
  game.checkLoss();
  results.clock_and_loss = check(game.tick === 1 && game.phase === 'gameover', 'Only live updates tick, and a blocked board ends the stage.');
  return results;
}
