import { ECONOMY as rules, LEVELS, SHOPS } from './config.js';

export class BusinessGame {
  constructor() {
    this.level = 0;
    this.mode = 'classic';
    this.events = [];
    this.reset('title');
  }

  get district() { return LEVELS[this.level]; }
  get target() { return this.district.goal * this.district.scale; }
  get opened() { return this.shops.filter(shop => shop.rank > 0).length; }

  reset(phase) {
    this.phase = phase;
    this.cash = this.district.seed * this.district.scale;
    this.revenue = 0;
    this.tick = 0;
    this.elapsed = 0;
    this.combo = 0;
    this.lastCollect = -Infinity;
    this.shops = this.district.shops.map(id => ({
      id, rank: 0, manager: false, progress: 0, running: false, bank: 0,
    }));
    this.events.length = 0;
  }

  preview(level, mode) {
    if (this.phase !== 'title' || !LEVELS[level]) return false;
    this.level = level;
    this.mode = mode === 'rush' ? 'rush' : 'classic';
    this.reset('title');
    return true;
  }

  opening(shop) { return SHOPS[shop.id].cost * this.district.scale; }
  upgrade(shop) {
    return Math.round((SHOPS[shop.id].sale * 1.45 + 7) * rules.upgradeGrowth ** (shop.rank - 1)) * this.district.scale;
  }
  hiring(shop) { return SHOPS[shop.id].hire * this.district.scale; }
  sale(shop) { return Math.round(SHOPS[shop.id].sale * (1 + (shop.rank - 1) * rules.saleGrowth)) * this.district.scale; }
  duration(shop) {
    return SHOPS[shop.id].time / (this.district.speed * rules.boostFactor ** Math.floor(shop.rank / rules.boostEvery));
  }
  get rate() {
    return this.shops.reduce((total, shop) => total + (shop.manager ? this.sale(shop) / this.duration(shop) : 0), 0);
  }

  pay(price) {
    if (this.cash < price) return false;
    this.cash -= price;
    return true;
  }

  credit(amount, index, manual) {
    if (manual) {
      this.combo = this.elapsed - this.lastCollect <= rules.comboWindow ? Math.min(rules.maxCombo, this.combo + 1) : 1;
      this.lastCollect = this.elapsed;
      amount = Math.round(amount * (1 + (this.combo - 1) * rules.comboBonus));
    }
    this.cash += amount;
    this.revenue += amount;
    this.events.push({ type: manual ? 'collect' : 'deposit', index, amount, combo: manual ? this.combo : 0 });
  }

  operate(type, index) {
    const shop = Number.isInteger(index) ? this.shops[index] : null;
    if (!shop) return false;
    if (type === 'open' && !shop.rank && this.pay(this.opening(shop))) {
      shop.rank = 1;
      shop.running = true;
    } else if (type === 'upgrade' && shop.rank && shop.rank < rules.maxRank && this.pay(this.upgrade(shop))) {
      shop.rank++;
    } else if (type === 'hire' && shop.rank && !shop.manager && this.pay(this.hiring(shop))) {
      shop.manager = true;
      shop.running = true;
      if (shop.bank) {
        this.credit(shop.bank, index, false);
        shop.bank = 0;
      }
    } else if (type === 'sell' && shop.rank && !shop.running && !shop.bank) {
      shop.running = true;
    } else if (type === 'collect' && shop.bank) {
      this.credit(shop.bank, index, true);
      shop.bank = 0;
      shop.running = true;
    } else {
      return false;
    }
    this.events.push({ type, index });
    this.finish();
    return true;
  }

  dispatch(action) {
    const type = typeof action === 'string' ? action : action?.type;
    switch (type) {
      case 'start':
        if (this.phase !== 'title') return false;
        this.reset('playing');
        return true;
      case 'restart':
        this.reset('playing');
        return true;
      case 'title':
        this.reset('title');
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.level + 1 >= LEVELS.length) return false;
        this.level++;
        this.reset('playing');
        return true;
      default:
        return this.phase === 'playing' && this.operate(type, action?.index ?? 0);
    }
  }

  finish() {
    if (this.revenue >= this.target && this.opened === this.shops.length) this.phase = 'victory';
    else if (this.mode === 'rush' && this.elapsed >= this.district.rush) this.phase = 'gameover';
  }

  step(seconds) {
    if (this.phase !== 'playing' || !Number.isFinite(seconds) || seconds <= 0) return;
    const dt = Math.min(seconds, rules.maxStep, this.mode === 'rush' ? this.district.rush - this.elapsed : Infinity);
    this.tick++;
    this.elapsed += dt;
    for (const [index, shop] of this.shops.entries()) {
      if (!shop.running) continue;
      shop.progress += dt / this.duration(shop);
      if (shop.progress < 1) continue;
      const amount = this.sale(shop);
      if (shop.manager) {
        shop.progress -= 1;
        this.credit(amount, index, false);
      } else {
        shop.progress = 0;
        shop.bank = amount;
        shop.running = false;
        this.events.push({ type: 'ready', index });
      }
    }
    this.finish();
  }
}

export function runSelfTests() {
  const stepFor = (game, seconds) => {
    for (let i = 0; i < Math.ceil(seconds / rules.maxStep); i++) game.step(rules.maxStep);
  };
  const checks = {
    'Opening costs': game => game.dispatch('start') && !game.dispatch({ type: 'open', index: 1 }) &&
      game.dispatch('open') && game.shops[0].rank === 1 && game.cash === 45,
    'Manual collection': game => {
      game.dispatch('start');
      game.dispatch('open');
      stepFor(game, 1.5);
      return game.revenue === 0 && game.dispatch('collect') && game.revenue === 15 && game.shops[0].running;
    },
    'Rapid collections': game => {
      game.dispatch('start');
      game.dispatch('open');
      stepFor(game, 1.5);
      game.dispatch('collect');
      stepFor(game, 1.5);
      game.dispatch('collect');
      return game.combo === 2 && game.revenue === 32;
    },
    'Upgrade and manager': game => {
      game.dispatch('start');
      game.dispatch('open');
      stepFor(game, 1.5);
      game.dispatch('collect');
      game.dispatch('upgrade');
      stepFor(game, 1.5);
      game.dispatch('collect');
      const before = game.revenue;
      if (game.shops[0].rank !== 2 || !game.dispatch('hire')) return false;
      stepFor(game, 3);
      return game.revenue >= before + 52 && game.rate > 0;
    },
    'Pause and restart': game => {
      game.dispatch('start');
      game.dispatch('open');
      game.step(.04);
      game.dispatch('pause');
      stepFor(game, 2);
      const frozen = game.tick === 1 && game.elapsed === .04 && !game.dispatch('upgrade');
      game.dispatch('resume');
      game.step(.04);
      return frozen && game.tick === 2 && game.dispatch('restart') && game.tick === 0 && game.opened === 0;
    },
    'District clearance': game => {
      game.dispatch('start');
      game.cash = 1000;
      for (let index = 0; index < game.shops.length; index++) game.dispatch({ type: 'open', index });
      game.revenue = game.target - 1;
      stepFor(game, 1.5);
      game.dispatch('collect');
      return game.phase === 'victory' && game.dispatch('next_level') && game.level === 1 && game.revenue === 0;
    },
    'Rush deadline': game => {
      game.preview(0, 'rush');
      game.dispatch('start');
      stepFor(game, game.district.rush + 1);
      return game.phase === 'gameover' && game.elapsed === game.district.rush && game.revenue === 0;
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = Boolean(check(new BusinessGame()));
      return [name, { pass, detail: pass ? 'Passed with an isolated simulation.' : 'The expected game rule failed.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
