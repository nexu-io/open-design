import { BUSINESSES, GOODS, LEVELS, RULES, money } from './config.js';

export const salePrice = (game, index) => Math.floor(game.prices[index] * (1 - game.stage.fee));
export const occupied = game => game.stock.reduce((total, position) => total + position.units, 0);
export const equity = (game, index) => Math.floor(BUSINESSES[index].cost * game.stage.scale * RULES.resale);
export const stakeCost = (game, index) => BUSINESSES[index].cost * game.stage.scale;
export const wealth = game => game.cash
  + game.stock.reduce((total, position, index) => total + position.units * salePrice(game, index), 0)
  + game.stakes.reduce((total, count, index) => total + count * equity(game, index), 0);

function quote(game, index, day) {
  const good = GOODS[index];
  const wave = good.curve[(day - 1 + game.level * (index + 1)) % good.curve.length];
  const noise = Math.sin(day * 37 + index * 23 + game.level * 13) * game.stage.swing;
  return Math.max(1, Math.round(good.base * game.stage.scale * (wave + noise)));
}

export function payout(game, index, day = game.day + 1) {
  const cycle = [0.72, 1, 1.26, 0.9, 1.45];
  return Math.floor(stakeCost(game, index) * BUSINESSES[index].yield * cycle[(day + index * 2 + game.level) % cycle.length]);
}

export function tradeLimit(game, index, type) {
  return type === 'buy'
    ? Math.min(game.stage.space - occupied(game), Math.floor(game.cash / game.prices[index]))
    : game.stock[index].units;
}

export function createGame() {
  const game = { phase: 'ready', level: 0, cleared: new Set() };

  function setup(level, phase) {
    game.level = level;
    game.stage = LEVELS[level];
    game.phase = phase;
    game.day = 1;
    game.cash = game.stage.cash;
    game.stock = GOODS.map(() => ({ units: 0, cost: 0 }));
    game.stakes = BUSINESSES.map(() => 0);
    game.history = GOODS.map((_, index) => [quote(game, index, 1)]);
    game.prices = game.history.map(([first]) => first);
    game.tick = 0;
    game.elapsed = 0;
    game.trades = 0;
    game.combo = 0;
    game.profit = 0;
    game.income = 0;
    game.notice = game.stage.story;
    game.effect = null;
  }

  function finish() {
    if (wealth(game) < game.stage.goal) return;
    game.phase = 'win';
    game.cleared.add(game.level);
    game.effect = { kind: 'win', text: 'TARGET HIT' };
  }

  function trade(type, index, amount) {
    if (!Number.isInteger(index) || !GOODS[index]) return false;
    const limit = tradeLimit(game, index, type);
    const units = amount === 'max' ? limit : Math.min(limit, Number.isInteger(amount) && amount > 0 ? amount : 1);
    if (!units) return false;
    const position = game.stock[index];
    if (type === 'buy') {
      const total = units * game.prices[index];
      position.units += units;
      position.cost += total;
      game.cash -= total;
      game.notice = 'Bought ' + units + ' × ' + GOODS[index].name + ' for ' + money(total) + '.';
      game.effect = { kind: 'buy', text: '−' + money(total) };
    } else {
      const revenue = units * salePrice(game, index);
      const cost = units === position.units ? position.cost : Math.round(position.cost * units / position.units);
      const profit = revenue - cost;
      position.units -= units;
      position.cost -= cost;
      game.cash += revenue;
      game.profit += profit;
      game.combo = profit > 0 ? game.combo + 1 : 0;
      game.notice = 'Sold ' + units + ' × ' + GOODS[index].name + ' for ' + money(revenue) + '.';
      const text = profit >= 0 ? '+' + money(profit) : '−' + money(-profit);
      game.effect = { kind: profit > 0 ? 'profit' : 'sell', text: game.combo > 1 ? text + '  ×' + game.combo : text };
    }
    game.trades++;
    return true;
  }

  function invest(type, index) {
    if (!Number.isInteger(index) || !BUSINESSES[index]) return false;
    const cost = stakeCost(game, index);
    if (type === 'invest') {
      if (game.cash < cost || game.stakes[index] >= RULES.maxStakes || game.day === game.stage.days) return false;
      game.cash -= cost;
      game.stakes[index]++;
      game.notice = BUSINESSES[index].name + ' will pay its first dividend tomorrow.';
      game.effect = { kind: 'invest', text: 'STAKE OPENED' };
    } else {
      if (game.stakes[index] === 0) return false;
      game.stakes[index]--;
      game.cash += equity(game, index);
      game.notice = 'Cashed out one stake in ' + BUSINESSES[index].name + '.';
      game.effect = { kind: 'sell', text: '+' + money(equity(game, index)) };
    }
    return true;
  }

  function advance() {
    if (game.day >= game.stage.days) {
      game.phase = 'loss';
      game.notice = 'The market closed before you reached your target.';
      game.effect = { kind: 'loss', text: 'MARKET CLOSED' };
      return;
    }
    game.day++;
    game.prices = GOODS.map((_, index) => quote(game, index, game.day));
    game.prices.forEach((price, index) => game.history[index].push(price));
    const income = game.stakes.reduce((total, count, index) => total + count * payout(game, index, game.day), 0);
    game.cash += income;
    game.income += income;
    const bargain = GOODS.reduce((best, good, index) => (
      game.prices[index] / good.base < game.prices[best] / GOODS[best].base ? index : best
    ), 0);
    game.notice = income ? 'Your businesses paid ' + money(income) + ' in dividends.'
      : 'Best relative price today: ' + GOODS[bargain].name + '.';
    game.effect = { kind: income ? 'profit' : 'bell', text: income ? '+' + money(income) + ' DIVIDENDS' : 'DAY ' + game.day };
  }

  game.step = dt => {
    if (game.phase !== 'playing') return;
    game.tick++;
    game.elapsed += dt;
  };

  game.action = (action, data = {}) => {
    const { index, amount } = data;
    if (action === 'select' && game.phase === 'ready' && Number.isInteger(index) && LEVELS[index]) {
      setup(index, 'ready');
    } else if (action === 'title') {
      setup(game.level, 'ready');
    } else if ((action === 'start' && game.phase === 'ready') || action === 'restart') {
      setup(game.level, 'playing');
    } else if (action === 'next_level' && LEVELS[game.level + 1] && ['ready', 'win'].includes(game.phase)) {
      setup(game.level + 1, game.phase === 'win' ? 'playing' : 'ready');
    } else if (action === 'pause' && game.phase === 'playing') {
      game.phase = 'paused';
    } else if (action === 'resume' && game.phase === 'paused') {
      game.phase = 'playing';
    } else {
      if (game.phase !== 'playing') return false;
      if (action === 'buy' || action === 'sell') {
        if (!trade(action, index, amount)) return false;
      } else if (action === 'invest' || action === 'divest') {
        if (!invest(action, index)) return false;
      } else if (action === 'advance_day' || action === 'next_day') {
        advance();
      } else {
        return false;
      }
      if (game.phase === 'playing') finish();
    }
    return true;
  };

  setup(0, 'ready');
  return game;
}

export function runSelfTests() {
  const checks = [
    ['Simulation clock', 'Only playing frames advance the clock.', game => {
      game.step(0.02);
      const ready = game.tick === 0;
      game.action('start');
      game.step(0.02);
      game.action('pause');
      game.step(0.02);
      const paused = game.tick === 1 && !game.action('advance_day');
      game.action('resume');
      game.step(0.02);
      return ready && paused && game.tick === 2;
    }],
    ['Purchase accounting', 'Max buys spend available cash without overfilling inventory.', game => {
      game.action('start');
      const cash = game.cash;
      const price = game.prices[0];
      const limit = tradeLimit(game, 0, 'buy');
      return game.action('buy', { index: 0, amount: 'max' }) && occupied(game) === limit
        && game.cash === cash - price * limit && !game.action('buy', { index: 0 });
    }],
    ['Profitable resale', 'A day-three sale records the spread and removes cost basis.', game => {
      game.action('start');
      const entry = game.prices[0];
      game.action('buy', { index: 0, amount: 2 });
      game.action('advance_day');
      game.action('advance_day');
      const spread = salePrice(game, 0) - entry;
      game.action('sell', { index: 0 });
      game.action('sell', { index: 0 });
      return game.profit === spread * 2 && spread > 0 && game.combo === 2 && game.stock[0].cost === 0;
    }],
    ['Business income', 'An owned stake pays at the next opening and can be sold.', game => {
      game.action('start');
      const startingCash = game.cash;
      const dividend = payout(game, 0);
      game.action('invest', { index: 0 });
      game.action('advance_day');
      game.action('divest', { index: 0 });
      return game.income === dividend && game.stakes[0] === 0
        && game.cash === startingCash - stakeCost(game, 0) + dividend + equity(game, 0);
    }],
    ['Deadline and restart', 'The last day stays playable, then closes. Restart clears the run.', game => {
      game.action('start');
      for (let day = 1; day < game.stage.days; day++) game.action('advance_day');
      const finalDay = game.phase === 'playing' && game.day === game.stage.days;
      game.action('advance_day');
      const lost = game.phase === 'loss';
      game.action('restart');
      return finalDay && lost && game.day === 1 && game.cash === game.stage.cash;
    }],
    ['Target and progression', 'Trading can clear the opening stage and unlock the next run.', game => {
      game.action('start');
      game.action('buy', { index: 0, amount: 'max' });
      for (let day = 2; day <= 4 && game.phase === 'playing'; day++) game.action('advance_day');
      if (game.phase === 'playing') {
        game.action('sell', { index: 0, amount: 'max' });
        game.action('buy', { index: 1, amount: 'max' });
        game.action('advance_day');
      }
      return game.phase === 'win' && game.cleared.has(0) && game.action('next_level')
        && game.phase === 'playing' && game.level === 1 && game.day === 1;
    }]
  ];
  return Object.fromEntries(checks.map(([name, detail, check]) => [name, { pass: check(createGame()), detail }]));
}
