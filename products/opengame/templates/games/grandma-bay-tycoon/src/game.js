import { ACTION_POINTS, DECOR, ECONOMY, GOODS, PLOTS, RECIPES, STAGES } from './config.js';

export class BayGame {
  constructor() {
    this.reset(0, 'ready');
  }

  reset(index, phase = 'playing') {
    this.index = index;
    this.stage = STAGES[index];
    this.phase = phase;
    this.time = this.stage.time;
    this.elapsed = 0;
    this.tick = 0;
    this.score = 0;
    this.coins = ECONOMY.startingCoins;
    this.decor = 0;
    this.delivered = 0;
    this.harvested = 0;
    this.combo = 0;
    this.lastDelivery = -Infinity;
    this.selected = { x: 0, y: 0 };
    this.stock = Object.fromEntries(Object.keys(GOODS).map(item => [item, 0]));
    this.plots = PLOTS.map((plot, i) => ({ ...plot, left: i === 0 ? 0 : -1 }));
    this.fishLeft = 0;
    this.kitchen = null;
    this.events = [];
  }

  get order() { return this.stage.orders[this.delivered]; }

  has(needs) {
    return Object.entries(needs).every(([item, amount]) => this.stock[item] >= amount);
  }

  spend(needs) {
    for (const [item, amount] of Object.entries(needs)) this.stock[item] -= amount;
  }

  emit(kind, message, point) {
    this.events.push({ kind, message, point });
  }

  takeEvents() {
    return this.events.splice(0);
  }

  finishIfReady() {
    if (!this.order && this.decor >= this.stage.decor) {
      this.score += Math.ceil(this.time) * 5;
      this.phase = 'win';
      this.emit('win', 'Chapter complete', ACTION_POINTS.deliver);
    }
  }

  advance(dt) {
    if (this.phase !== 'playing') return;
    this.tick += 1;
    this.elapsed += dt;
    this.time = Math.max(0, this.time - dt);
    if (!this.time) {
      this.phase = 'loss';
      this.emit('loss', 'The last ferry has left', ACTION_POINTS.deliver);
      return;
    }
    for (const plot of this.plots.slice(0, this.stage.plots)) {
      if (plot.left > 0) plot.left = Math.max(0, plot.left - dt);
    }
    this.fishLeft = Math.max(0, this.fishLeft - dt);
    if (this.kitchen) {
      this.kitchen.left -= dt;
      if (this.kitchen.left <= 0) {
        const item = this.kitchen.item;
        this.stock[item] += 1;
        this.kitchen = null;
        this.emit('cooked', GOODS[item].name + ' ready', ACTION_POINTS.cook);
      }
    }
  }

  plot(index) {
    if (!Number.isInteger(index) || index < 0 || index >= this.stage.plots) return false;
    const plot = this.plots[index];
    this.selected = plot;
    if (plot.left > 0) return this.hint('Still growing', plot);
    if (plot.left < 0) {
      plot.left = GOODS[plot.crop].time;
      this.emit('plant', 'Planted', plot);
    } else {
      plot.left = -1;
      this.stock[plot.crop] += 1;
      this.harvested += 1;
      this.score += 15;
      this.emit('harvest', '+1 ' + GOODS[plot.crop].name, plot);
    }
    return true;
  }

  hint(message, point) {
    this.emit('hint', message, point);
    return false;
  }

  act(action, args = {}) {
    switch (action) {
      case 'select_level':
        if (this.phase !== 'ready' || !Number.isInteger(args.index) || !STAGES[args.index]) return false;
        this.reset(args.index, 'ready');
        return true;
      case 'title':
        this.reset(this.index, 'ready');
        return true;
      case 'start':
        if (this.phase !== 'ready') return false;
        this.reset(Number.isInteger(args.index) && STAGES[args.index] ? args.index : this.index);
        return true;
      case 'restart':
        this.reset(this.index);
        return true;
      case 'next_level':
        if (this.phase !== 'win' || !STAGES[this.index + 1]) return false;
        this.reset(this.index + 1);
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      default:
        if (this.phase !== 'playing') return false;
    }
    if (action === 'plot') return this.plot(args.index);
    if (!Object.hasOwn(ACTION_POINTS, action)) return false;
    const point = ACTION_POINTS[action];
    this.selected = point;
    if (action === 'fish') {
      if (this.fishLeft > 0) return this.hint('Boat is out fishing', point);
      this.fishLeft = ECONOMY.fishTime;
      this.stock.fish += 1;
      this.harvested += 1;
      this.score += 15;
      this.emit('fish', '+1 Fresh catch', point);
    }
    if (action === 'cook') {
      if (!RECIPES.includes(args.recipe)) return false;
      if (this.kitchen) return this.hint('Kitchen is busy', point);
      const recipe = GOODS[args.recipe];
      if (!this.has(recipe.needs)) return this.hint('Gather the ingredients', point);
      this.spend(recipe.needs);
      this.kitchen = { item: args.recipe, left: recipe.time };
      this.emit('cook', 'On the stove', point);
    }
    if (action === 'deliver') {
      if (!this.order || !this.has(this.order.needs)) return this.hint('Order still needs ingredients', point);
      this.spend(this.order.needs);
      this.coins += this.order.pay;
      this.delivered += 1;
      this.combo = this.elapsed - this.lastDelivery <= ECONOMY.comboWindow ? this.combo + 1 : 1;
      this.lastDelivery = this.elapsed;
      const points = 100 * this.combo;
      this.score += points;
      this.emit('deliver', this.combo > 1 ? '×' + this.combo + ' combo · +' + points : '+' + points + ' · Order served', point);
    }
    if (action === 'decorate') {
      if (this.decor === ECONOMY.maxDecor) return this.hint('The bay is fully decorated', point);
      if (this.coins < ECONOMY.decorCost) return this.hint('Earn shells by serving an order', point);
      this.coins -= ECONOMY.decorCost;
      this.score += 75;
      this.emit('decorate', DECOR[this.decor], point);
      this.decor += 1;
    }
    this.finishIfReady();
    return true;
  }

  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.selected.x, z: this.selected.y } },
      phase: this.phase,
      result: this.phase === 'win' || this.phase === 'loss' ? this.phase : null,
    };
  }

  getStats() {
    return {
      tick: this.tick, score: this.score, level: this.index + 1, coins: this.coins,
      delivered: this.delivered, orders: this.stage.orders.length, decorated: this.decor,
      harvested: this.harvested, combo: this.combo, time: Math.ceil(this.time),
    };
  }
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, run) {
    try {
      results[name] = { pass: Boolean(run(new BayGame())), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }
  check('liveClock', 'Reads are pure and pausing stops the simulation.', game => {
    game.act('start');
    game.advance(0.01);
    game.getStats();
    game.act('pause');
    game.advance(1);
    return game.getStats().tick === 1 && game.getState().phase === 'paused' && game.act('resume');
  });
  check('orchard', 'The starting fruit harvests once and regrows only after planting.', game => {
    game.act('start');
    game.act('plot', { index: 0 });
    game.act('plot', { index: 0 });
    if (game.act('plot', { index: 0 })) return false;
    game.advance(GOODS.mango.time);
    return game.act('plot', { index: 0 }) && game.stock.mango === 2 && game.score === 30;
  });
  check('dock', 'The boat must return before another catch can be collected.', game => {
    game.act('start');
    const first = game.act('fish');
    const blocked = !game.act('fish');
    game.advance(ECONOMY.fishTime);
    return first && blocked && game.act('fish') && game.stock.fish === 2;
  });
  check('kitchen', 'Cooking consumes ingredients and produces a dish once.', game => {
    game.act('start');
    game.act('plot', { index: 0 });
    game.act('fish');
    game.act('cook', { recipe: 'bowl' });
    game.advance(GOODS.bowl.time);
    return game.stock.mango === 0 && game.stock.fish === 0 && game.stock.bowl === 1 && !game.kitchen;
  });
  check('chapter', 'Orders, decoration targets, combos and next chapter work together.', game => {
    game.act('start', { index: 1 });
    game.stock.fish = 2;
    game.stock.coconut = game.stock.mango = 1;
    if (game.act('decorate')) return false;
    game.act('deliver');
    game.act('deliver');
    if (game.phase !== 'playing' || game.combo !== 2) return false;
    game.act('decorate');
    return game.getState().result === 'win' && game.act('next_level') && game.index === 2 && game.delivered === 0;
  });
  check('lastFerry', 'Running out of time loses the round and restart clears its state.', game => {
    game.act('start');
    game.advance(game.stage.time);
    const lost = game.getState().result === 'loss' && !game.act('fish');
    return lost && game.act('restart') && game.time === game.stage.time && game.tick === 0;
  });
  return results;
}
