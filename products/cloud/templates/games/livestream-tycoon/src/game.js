import { RULES, STAGES, UPGRADES } from './config.js';

export class StudioGame {
  constructor() {
    this.load(0, 'title');
  }

  load(index, phase = 'playing') {
    this.index = index;
    this.stage = STAGES[index];
    this.phase = phase;
    this.time = this.stage.seconds;
    this.tick = 0;
    this.elapsed = 0;
    this.score = 0;
    this.wallet = 30 * this.stage.scale;
    this.gifts = 0;
    this.combo = 0;
    this.lastTap = -Infinity;
    this.nextGift = RULES.giftInterval;
    this.viewers = this.stage.viewers;
    this.boost = 0;
    this.taps = 0;
    this.levels = Object.fromEntries(UPGRADES.map(({ id }) => [id, 0]));
  }

  get multiplier() {
    const comboBonus = Math.min(RULES.maxComboBonus, Math.floor(this.combo / RULES.comboEvery) * 0.25);
    return (1 + comboBonus) * this.trendMultiplier;
  }

  get trendMultiplier() {
    return this.boost > 0 ? 1.65 + this.levels.topic * 0.15 : 1;
  }

  get tapValue() {
    return Math.round((4 + 3 * this.levels.mic) * this.stage.scale * this.multiplier);
  }

  cost(id) {
    const upgrade = UPGRADES.find(item => item.id === id);
    return upgrade ? Math.round(upgrade.cost * this.stage.scale * RULES.upgradeGrowth ** this.levels[id]) : Infinity;
  }

  update(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    const step = Math.min(dt, RULES.maxFrame, this.time);
    this.tick++;
    this.elapsed += step;
    this.time = Math.max(0, this.time - step);
    this.boost = Math.max(0, this.boost - step);
    if (this.elapsed - this.lastTap > RULES.comboWindow) this.combo = 0;
    if (this.elapsed >= this.nextGift) {
      this.nextGift += RULES.giftInterval;
      const audience = 1 + this.levels.lights * 0.36 + Math.min(0.8, this.taps * 0.015);
      this.gifts += Math.round((1 + this.levels.host * 4) * this.stage.scale * audience * this.trendMultiplier);
      this.viewers = Math.round(this.stage.viewers * audience * this.trendMultiplier);
    }
    if (this.time <= 0) this.phase = 'gameover';
  }

  act(type, value) {
    if (type === 'stage' && this.phase === 'title' && Number.isInteger(value) && STAGES[value]) {
      this.load(value, 'title');
    } else if (type === 'title') {
      this.load(this.index, 'title');
    } else if ((type === 'start' && this.phase === 'title') || type === 'restart') {
      this.load(this.index);
    } else if (type === 'next_level' && this.phase === 'victory' && STAGES[this.index + 1]) {
      this.load(this.index + 1);
    } else if (type === 'pause' && this.phase === 'playing') {
      this.phase = 'paused';
    } else if (type === 'resume' && this.phase === 'paused') {
      this.phase = 'playing';
    } else if (this.phase === 'playing') {
      if (type === 'stream') return this.stream();
      if (type === 'collect') return this.collect();
      if (type === 'upgrade') return this.upgrade(value);
      return null;
    } else {
      return null;
    }
    return { type: 'phase' };
  }

  stream() {
    const gap = this.elapsed - this.lastTap;
    if (gap < RULES.tapInterval) return null;
    this.combo = gap <= RULES.comboWindow ? this.combo + 1 : 1;
    this.lastTap = this.elapsed;
    this.taps++;
    const amount = this.tapValue;
    this.gifts += amount;
    return { type: 'stream', amount, combo: this.combo };
  }

  collect() {
    if (!this.gifts) return null;
    const amount = this.gifts;
    this.gifts = 0;
    this.wallet += amount;
    this.score += amount;
    if (this.score >= this.stage.goal) this.phase = 'victory';
    return { type: 'collect', amount };
  }

  upgrade(id) {
    const price = this.cost(id);
    if (price > this.wallet || this.levels[id] >= RULES.upgradeLimit) return null;
    this.wallet -= price;
    this.levels[id]++;
    if (id === 'topic') this.boost = this.stage.rush;
    return { type: 'upgrade', id };
  }
}

export function runSelfTests() {
  const results = {};
  const check = (name, detail, test) => {
    try { results[name] = { pass: Boolean(test()), detail }; }
    catch (error) { results[name] = { pass: false, detail: String(error) }; }
  };
  const fresh = () => {
    const game = new StudioGame();
    game.act('start');
    return game;
  };
  check('stageSelection', 'All ten stages start with escalating gift goals.', () =>
    STAGES.length === 10 && STAGES.every((stage, index) => {
      const game = new StudioGame();
      game.act('stage', index);
      game.act('start');
      return game.phase === 'playing' && game.stage === stage && (!index || stage.goal > STAGES[index - 1].goal);
    }));
  check('tapAndCombo', 'Repeated taps build a timed combo and deposit gifts.', () => {
    const game = fresh();
    for (let tap = 0; tap < 5; tap++) {
      game.act('stream');
      game.update(0.05);
      game.update(0.05);
    }
    const earned = game.combo === 5 && game.gifts > 20 && game.score === 0;
    for (let frame = 0; frame < 20; frame++) game.update(0.05);
    return earned && game.combo === 0;
  });
  check('giftCollection', 'Collecting transfers gifts to score and wallet exactly once.', () => {
    const game = fresh();
    const { amount } = game.act('stream');
    const startingWallet = game.wallet;
    game.act('collect');
    return game.score === amount && game.wallet === startingWallet + amount && game.gifts === 0 && !game.act('collect');
  });
  check('upgradeEffects', 'Purchases debit the wallet, improve the studio, and reject unaffordable upgrades.', () => {
    const game = fresh();
    const before = game.tapValue;
    if (game.act('upgrade', 'host')) return false;
    game.act('upgrade', 'mic');
    if (game.wallet !== 4 || game.tapValue <= before) return false;
    game.wallet = 1000;
    for (const id of ['host', 'lights', 'topic']) game.act('upgrade', id);
    for (let frame = 0; frame < 21; frame++) game.update(0.05);
    return game.gifts >= 10 && game.viewers > game.stage.viewers && game.boost > 0;
  });
  check('pauseAndClock', 'Only live updates advance the tick and consume time.', () => {
    const game = fresh();
    game.update(0.04);
    const time = game.time;
    game.act('pause');
    game.update(0.05);
    if (game.time !== time || game.tick !== 1 || game.act('stream')) return false;
    game.act('resume');
    game.update(0.04);
    return game.tick === 2 && game.time < time;
  });
  check('victoryAndAdvance', 'Meeting the goal wins and the next stage starts fresh.', () => {
    const game = fresh();
    game.gifts = game.stage.goal;
    game.act('collect');
    if (game.phase !== 'victory') return false;
    game.act('next_level');
    return game.index === 1 && game.phase === 'playing' && game.score === 0 && game.tick === 0;
  });
  check('lossAndRetry', 'An expired session loses, and retry resets the session.', () => {
    const game = fresh();
    game.time = 0.03;
    game.update(0.05);
    if (game.phase !== 'gameover') return false;
    game.act('restart');
    return game.time === game.stage.seconds && game.phase === 'playing' && game.tick === 0;
  });
  return results;
}
