import { CANNON, CATS, ENEMIES, FIELD, MODES, STAGES, WALLET } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export class Game {
  constructor() {
    this.phase = 'title';
    this.level = 0;
    this.mode = 0;
    this.resetBattle();
  }

  get stage() { return STAGES[this.level]; }
  get rules() { return MODES[this.mode]; }
  get capacity() { return WALLET.caps[this.wallet]; }
  get upgradeCost() { return WALLET.prices[this.wallet]; }

  resetBattle() {
    this.time = 0;
    this.energy = WALLET.start;
    this.wallet = 0;
    this.charge = CANNON.initial;
    this.score = 0;
    this.defeated = 0;
    this.deployed = 0;
    this.cooldowns = CATS.map(() => 0);
    this.units = [];
    this.effects = [];
    this.serial = 0;
    const playerHP = 770 + this.level * 55;
    const enemyHP = Math.round(this.stage.hp * this.rules.hp);
    this.bases = [
      { x: FIELD.left, hp: playerHP, maxHp: playerHP, flash: 0 },
      { x: FIELD.right, hp: enemyHP, maxHp: enemyHP, flash: 0 },
    ];
    const tempo = this.mode === 1 ? .76 : 1;
    this.queue = this.stage.waves.flatMap(([time, ...ids]) => ids.map((id, index) => ({
      time: (time + index * 1.28) * tempo, id,
    }))).sort((a, b) => a.time - b.time);
    this.patrolTime = this.queue.at(-1).time + 5 * tempo;
    this.patrolIndex = 0;
  }

  select(level, mode) {
    if (this.phase !== 'title') return false;
    if (Number.isInteger(level)) this.level = clamp(level, 0, STAGES.length - 1);
    if (Number.isInteger(mode)) this.mode = clamp(mode, 0, MODES.length - 1);
    this.resetBattle();
    return true;
  }

  start() {
    this.resetBattle();
    this.phase = 'playing';
    this.effects.push({ type: 'start' });
    return true;
  }

  spawn(id, side) {
    const stats = side === 0 ? CATS.find(cat => cat.id === id) : ENEMIES[id];
    const strength = side === 0 ? 1 + this.level * .045 : this.stage.strength;
    const maxHp = Math.round(stats.hp * strength * (side === 1 ? this.rules.hp : 1));
    const unit = {
      stats, id, side, maxHp, hp: maxHp, serial: this.serial++,
      x: side === 0 ? FIELD.left + 24 : FIELD.right - 24,
      lane: side === 0 ? [-4, 3, 9][this.serial % 3] : [1, 7, -5][this.serial % 3],
      power: Math.round(stats.power * strength * (side === 1 ? this.rules.power : 1)),
      attack: .25, swing: 0, flash: 0, kick: 0, walking: true,
    };
    this.units.push(unit);
    this.effects.push({ type: 'spawn', side, id, x: unit.x, lane: unit.lane });
    return unit;
  }

  deploy(index) {
    const cat = CATS[index];
    if (!cat || this.energy < cat.cost || this.cooldowns[index] > 0 || this.units.filter(unit => unit.side === 0).length >= 30) return false;
    this.energy -= cat.cost;
    this.cooldowns[index] = cat.cooldown;
    this.deployed++;
    this.spawn(cat.id, 0);
    return true;
  }

  upgrade() {
    if (this.upgradeCost === undefined || this.energy < this.upgradeCost) return false;
    this.energy -= this.upgradeCost;
    this.wallet++;
    this.effects.push({ type: 'upgrade', x: FIELD.left + 38, value: this.wallet + 1 });
    return true;
  }

  cannon() {
    if (this.charge < CANNON.recharge) return false;
    this.charge = 0;
    this.effects.push({ type: 'beam' });
    for (const unit of this.units) {
      if (unit.side === 1 && unit.hp > 0) this.hit(unit, CANNON.damage + this.level * 5, CANNON.knockback);
    }
    return true;
  }

  revive() {
    if (this.phase !== 'gameover') return false;
    const home = this.bases[0];
    home.hp = Math.max(1, Math.ceil(home.maxHp * 0.5));
    this.energy = Math.max(this.energy, Math.floor(this.capacity * 0.5));
    this.effects.push({ type: 'beam' });
    for (const unit of this.units) {
      if (unit.side === 1 && unit.hp > 0) {
        unit.x = Math.min(FIELD.right - 24, unit.x + 140);
        unit.kick = Math.max(unit.kick, 24);
      }
    }
    this.phase = 'playing';
    return true;
  }

  action(action) {
    const type = typeof action === 'string' ? action : action?.type ?? action?.action;
    switch (type) {
      case 'start': return this.phase === 'title' && this.start();
      case 'restart': return this.start();
      case 'title':
        this.phase = 'title';
        this.resetBattle();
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
        if (this.phase !== 'victory' || this.level === STAGES.length - 1) return false;
        this.level++;
        return this.start();
      case 'select_stage': return this.select(Number(action.level) - 1, this.mode);
      case 'select_mode': {
        const index = MODES.findIndex(mode => mode.id === action.mode);
        return index >= 0 && this.select(this.level, index);
      }
      default:
        if (this.phase !== 'playing') return false;
        if (['cannon', 'fire', 'fire_cannon'].includes(type)) return this.cannon();
        if (['wallet', 'upgrade', 'upgrade_wallet'].includes(type)) return this.upgrade();
        if (type === 'deploy' || type === 'summon') {
          return this.deploy(Number.isInteger(action.unit) ? action.unit : CATS.findIndex(cat => cat.id === action.unit));
        }
        if (typeof type !== 'string') return false;
        return this.deploy(CATS.findIndex(cat => cat.id === type.replace(/^(deploy|summon)_/, '')));
    }
  }

  hit(target, damage, kick) {
    target.hp = Math.max(0, target.hp - damage);
    target.flash = .16;
    if (target.stats) target.kick = Math.max(target.kick, kick * 6);
    this.effects.push({ type: 'hit', x: target.x, lane: target.lane, damage, side: target.side ?? this.bases.indexOf(target), base: !target.stats });
  }

  fight(unit, fronts, dt) {
    const direction = unit.side === 0 ? 1 : -1;
    const rival = 1 - unit.side;
    const base = this.bases[rival];
    const front = fronts[rival];
    const target = front?.hp > 0 ? front : base;
    const gap = direction * (target.x - unit.x);
    const reach = unit.stats.range + (target.stats ? target.stats.radius * .6 : 12);
    const teammate = fronts[unit.side];
    unit.walking = gap > reach && (unit === teammate || direction * (teammate.x - unit.x) > unit.stats.radius * .75);
    if (unit.walking) unit.x += direction * Math.min(gap - reach, unit.stats.speed * dt);
    if (gap <= reach && unit.attack <= 0 && target.hp > 0) {
      unit.attack = unit.stats.rhythm;
      unit.swing = .27;
      if (unit.stats.range >= 90) this.effects.push({ type: 'shot', x: unit.x, to: target.x, lane: unit.lane, side: unit.side });
      this.hit(target, unit.power, unit.stats.range >= 90 ? 4 : 8);
    }
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.time += dt;
    this.energy = Math.min(this.capacity, this.energy + WALLET.rates[this.wallet] * this.rules.income * dt);
    this.charge = Math.min(CANNON.recharge, this.charge + dt);
    this.cooldowns = this.cooldowns.map(value => Math.max(0, value - dt));
    for (const base of this.bases) base.flash = Math.max(0, base.flash - dt);
    while (this.queue.length && this.queue[0].time <= this.time) this.spawn(this.queue.shift().id, 1);
    if (this.patrolTime <= this.time) {
      const patrol = this.stage.patrol;
      if (this.units.filter(unit => unit.side === 1).length < 26) this.spawn(patrol[this.patrolIndex++ % patrol.length], 1);
      this.patrolTime += this.stage.interval * (this.mode === 1 ? .72 : 1);
    }

    const fronts = [null, null];
    for (const unit of this.units) {
      if (unit.hp <= 0) continue;
      if (!fronts[unit.side] || (unit.side === 0 ? unit.x > fronts[0].x : unit.x < fronts[1].x)) fronts[unit.side] = unit;
    }
    for (const unit of this.units) {
      if (unit.hp <= 0) continue;
      unit.attack -= dt;
      unit.flash = Math.max(0, unit.flash - dt);
      unit.swing = Math.max(0, unit.swing - dt);
      unit.x = clamp(unit.x + (unit.side === 0 ? -1 : 1) * unit.kick * dt, FIELD.left + 16, FIELD.right - 16);
      unit.kick *= Math.exp(-7 * dt);
      this.fight(unit, fronts, dt);
    }
    this.units = this.units.filter(unit => {
      if (unit.hp > 0) return true;
      if (unit.side === 1) {
        this.defeated++;
        this.score += unit.stats.reward * 10;
        this.energy = Math.min(this.capacity, this.energy + unit.stats.reward);
      }
      this.effects.push({ type: 'poof', x: unit.x, lane: unit.lane, side: unit.side });
      return false;
    });
    const [home, rival] = this.bases;
    if (home.hp <= 0 || rival.hp <= 0) {
      const won = home.hp > 0;
      this.phase = won ? 'victory' : 'gameover';
      if (won) this.score += 500 + this.level * 100;
      this.effects.push({ type: 'collapse', x: won ? rival.x : home.x, side: won ? 1 : 0 });
    }
  }

  stats() {
    return {
      score: this.score, level: this.level + 1, stageCount: STAGES.length,
      energy: Math.floor(this.energy), funds: Math.floor(this.energy), capacity: this.capacity,
      hp: this.bases[0].hp, enemyHp: this.bases[1].hp, walletLevel: this.wallet + 1,
      cannonCharge: Math.round(this.charge / CANNON.recharge * 100), deployed: this.deployed,
      defeated: this.defeated, elapsed: Math.floor(this.time),
    };
  }
}

export function runSelfTests() {
  const tests = {
    lifecycle(game) {
      return game.phase === 'title' && game.action('start') && game.action('pause')
        && (game.step(1), game.time === 0) && game.action('resume') && game.action('restart');
    },
    deployment(game) {
      game.start();
      return game.action('deploy_basic') && game.units.length === 1
        && game.energy === WALLET.start - CATS[0].cost && !game.action('deploy_basic') && !game.action('titan');
    },
    economy(game) {
      game.start();
      if (!game.action('upgrade_wallet')) return false;
      for (let i = 0; i < 90; i++) game.step(1 / 60);
      return game.wallet === 1 && game.capacity === WALLET.caps[1] && game.energy > WALLET.start - WALLET.prices[0];
    },
    cannon(game) {
      game.start();
      const enemy = game.spawn('brute', 1);
      game.charge = CANNON.recharge;
      const hp = enemy.hp;
      return game.action('fire_cannon') && enemy.hp < hp && enemy.kick > 0 && game.charge === 0 && !game.action('cannon');
    },
    combat(game) {
      game.start();
      const cat = game.spawn('titan', 0);
      const dog = game.spawn('mutt', 1);
      cat.x = 340;
      dog.x = 360;
      for (let i = 0; i < 40; i++) game.step(1 / 60);
      return game.defeated === 1 && game.score > 0 && game.units.every(unit => unit.side === 0);
    },
    campaign(game) {
      game.start();
      game.bases[1].hp = 0;
      game.step(1 / 60);
      return game.phase === 'victory' && game.action('next_level') && game.stats().level === 2
        && game.phase === 'playing' && game.time === 0 && STAGES.length === 10;
    },
    defeat(game) {
      game.start();
      game.bases[0].hp = 0;
      game.step(1 / 60);
      return game.phase === 'gameover' && !game.action('next_level') && game.action('restart') && game.bases[0].hp > 0;
    },
  };
  const details = {
    lifecycle: 'Title, start, frozen pause, resume and restart.',
    deployment: 'Cat price, deployment and cooldown enforcement.',
    economy: 'Wallet capacity and live income after upgrading.',
    cannon: 'Area damage, knockback and recharge lockout.',
    combat: 'An actual strike defeats an enemy and scores bounty.',
    campaign: 'Fortress destruction advances a ten-stage campaign.',
    defeat: 'Home fortress loss and clean retry.',
  };
  return Object.fromEntries(Object.entries(tests).map(([name, test]) => {
    try {
      const pass = Boolean(test(new Game()));
      return [name, { pass, detail: pass ? details[name] : 'Failed: ' + details[name] }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}
