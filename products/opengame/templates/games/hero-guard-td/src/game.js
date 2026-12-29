import { CARDS, ENEMIES, FIELD, STAGES } from './config.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

export class Game {
  constructor() {
    this.reset(0, 'title');
  }

  reset(stage = this.stage, phase = 'playing') {
    this.stage = clamp(Number.isInteger(stage) ? stage : 0, 0, STAGES.length - 1);
    this.phase = phase;
    this.result = null;
    this.tick = 0;
    this.time = 0;
    this.hero = { x: 0, z: FIELD.heroLine, goal: 0, cooldown: .25, focus: null };
    this.hp = this.maxHp = FIELD.gateHealth + this.stage * 2;
    this.gold = 29 + this.stage * 3;
    this.energy = 45;
    this.score = this.kills = this.combo = this.bestCombo = 0;
    this.comboTime = 0;
    this.wave = 0;
    this.upgrades = {};
    this.draft = [];
    this.offered = new Set();
    this.enemies = [];
    this.bolts = [];
    this.towers = [];
    this.events = [];
    this.serial = 0;
    this.seed = this.stage * 107 + 83;
    this.prepareWave(1.1);
  }

  random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  prepareWave(delay) {
    this.formation = STAGES[this.stage].waves[this.wave];
    this.cursor = 0;
    this.spawnTime = delay;
  }

  move(x, z) {
    if (this.phase !== 'playing' || !Number.isFinite(x)) return false;
    this.hero.goal = clamp(x, -FIELD.edge, FIELD.edge);
    if (Number.isFinite(z)) this.hero.focus = this.enemies.find(enemy => enemy.hp > 0 && distance(enemy, { x, z }) < 1.15) ?? null;
    return true;
  }

  build(side) {
    if (this.phase !== 'playing' || this.gold < FIELD.buildCost || this.towers.length === 2) return false;
    const open = [-1, 1].filter(slot => !this.towers.some(tower => tower.side === slot));
    const preferred = side === -1 || side === 1 ? side : this.hero.goal > 0 ? 1 : -1;
    if (side && !open.includes(side)) return false;
    const slot = open.includes(preferred) ? preferred : open[0];
    const tower = { side: slot, x: slot * 6.05, z: 2.6, cooldown: .15 };
    this.towers.push(tower);
    this.gold -= FIELD.buildCost;
    this.emit('build', tower);
    return true;
  }

  pulse() {
    if (this.phase !== 'playing' || this.energy < FIELD.pulseCost || !this.enemies.length) return false;
    const target = this.target(this.hero, false);
    if (!target) return false;
    this.energy -= FIELD.pulseCost;
    const center = { x: target.x, z: target.z };
    this.emit('pulse', center);
    for (const enemy of this.enemies) {
      if (distance(center, enemy) <= 4.5) {
        this.hit(enemy, 72 + (this.upgrades.charge ?? 0) * 34);
        enemy.slow = Math.max(enemy.slow, 1.2);
      }
    }
    return true;
  }

  emit(type, point = {}, extra = {}) {
    this.events.push({ type, x: point.x ?? 0, z: point.z ?? 0, ...extra });
  }

  spawn(type) {
    const kind = ENEMIES[type];
    const lane = [-4.65, 0, 4.65, -2.4, 2.4][(this.serial + this.wave * 2 + this.stage) % 5];
    const hp = Math.round(kind.hp * STAGES[this.stage].power * (1 + this.wave * .13));
    const enemy = {
      id: this.serial++, type, x: type === 'c' ? lane * .55 : lane + this.random() * .8 - .4,
      z: FIELD.spawn, hp, maxHp: hp, cooldown: .48, slow: 0, flash: 0
    };
    this.enemies.push(enemy);
    this.emit('spawn', enemy, { typeId: type });
  }

  target(source, aim = true) {
    if (aim && this.hero.focus?.hp > 0) return this.hero.focus;
    let best = null;
    let bestWeight = Infinity;
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;
      const weight = aim ? Math.abs(source.x - enemy.x) * 1.65 + (FIELD.gate - enemy.z) : distance(source, enemy);
      if (weight < bestWeight) {
        best = enemy;
        bestWeight = weight;
      }
    }
    return best;
  }

  shoot(source, target, damage, turret = false, lead = 0) {
    this.bolts.push({ x: source.x, z: source.z, target, damage, turret, lead, life: 1.15 });
    if (!lead) this.emit(turret ? 'turret' : 'shoot', source);
  }

  hit(enemy, damage) {
    if (enemy.hp <= 0) return;
    enemy.hp -= damage;
    enemy.flash = .11;
    this.emit('hit', enemy, { damage: Math.round(damage) });
    if (enemy.hp > 0) return;
    const kind = ENEMIES[enemy.type];
    this.combo = this.comboTime > 0 ? this.combo + 1 : 1;
    this.comboTime = 3.25;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const points = kind.score + Math.min(this.combo - 1, 8) * 15;
    this.score += points;
    this.kills++;
    this.gold += kind.gold;
    this.energy = Math.min(100, this.energy + 7);
    this.emit('kill', enemy, { points, combo: this.combo, typeId: enemy.type });
  }

  advanceBolts(dt) {
    for (const bolt of this.bolts) {
      bolt.life -= dt;
      bolt.lead -= dt;
      if (bolt.lead > 0 || bolt.target.hp <= 0 || bolt.life <= 0) continue;
      const enemy = bolt.target;
      const range = distance(bolt, enemy);
      if (range > FIELD.boltSpeed * dt) {
        bolt.x += (enemy.x - bolt.x) / range * FIELD.boltSpeed * dt;
        bolt.z += (enemy.z - bolt.z) / range * FIELD.boltSpeed * dt;
        continue;
      }
      this.hit(enemy, bolt.damage);
      if (!bolt.turret && this.upgrades.frost) enemy.slow = 2;
      if (!bolt.turret && this.upgrades.flare) {
        for (const other of this.enemies) {
          if (other !== enemy && distance(other, enemy) < 1.75) this.hit(other, this.upgrades.flare * 12);
        }
      }
      bolt.life = 0;
    }
    this.bolts = this.bolts.filter(bolt => bolt.life > 0 && bolt.target.hp > 0);
  }

  step(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    this.tick++;
    this.time += dt;
    this.comboTime -= dt;
    this.energy = Math.min(100, this.energy + dt * 3);
    const hero = this.hero;
    hero.x += clamp(hero.goal - hero.x, -FIELD.heroSpeed * dt, FIELD.heroSpeed * dt);
    this.spawnTime -= dt;
    if (this.cursor < this.formation.length && this.spawnTime <= 0) {
      const type = this.formation[this.cursor++];
      this.spawnTime += STAGES[this.stage].gap * (type === ' ' ? .68 : 1);
      if (type !== ' ') this.spawn(type);
    }

    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;
      const kind = ENEMIES[enemy.type];
      const stop = FIELD.gate - (kind.reach ?? 0) - enemy.id % 3 * .29;
      enemy.flash -= dt;
      if (enemy.z < stop) {
        enemy.z = Math.min(stop, enemy.z + kind.speed * (enemy.slow > 0 ? .48 : 1) * dt);
        enemy.slow -= dt;
        continue;
      }
      enemy.cooldown -= dt;
      if (enemy.cooldown <= 0) {
        enemy.cooldown += kind.reach ? 1.75 : 1.26;
        this.hp = Math.max(0, this.hp - kind.attack);
        this.emit('breach', enemy, { ranged: !!kind.reach });
        if (!this.hp) return this.finish('loss');
      }
    }

    hero.cooldown -= dt;
    const target = this.target(hero);
    if (target && hero.cooldown <= 0) {
      hero.cooldown = .61 * .77 ** (this.upgrades.haste ?? 0);
      const damage = (25 + this.stage * 1.45) * (1 + .4 * (this.upgrades.power ?? 0));
      this.shoot(hero, target, damage);
      const extras = this.enemies.filter(enemy => enemy !== target && enemy.hp > 0)
        .sort((a, b) => distance(a, target) - distance(b, target));
      for (let i = 0; i < (this.upgrades.split ?? 0); i++) {
        this.shoot(hero, extras[i] ?? target, damage * .72, false, (i + 1) * .075);
      }
    }
    for (const tower of this.towers) {
      tower.cooldown -= dt;
      const aim = this.target(tower, false);
      if (tower.cooldown > 0 || !aim || distance(tower, aim) > 13.5) continue;
      tower.cooldown = .96;
      this.shoot(tower, aim, (19 + this.stage) * (1 + .5 * (this.upgrades.siege ?? 0)), true);
    }
    this.advanceBolts(dt);
    this.enemies = this.enemies.filter(enemy => enemy.hp > 0);
    if (this.cursor === this.formation.length && !this.enemies.length) {
      if (this.wave === STAGES[this.stage].waves.length - 1) this.finish('win');
      else this.offerCards();
    }
  }

  offerCards() {
    this.phase = 'draft';
    this.draft = [];
    const pool = CARDS.filter(card => !this.offered.has(card.id));
    while (this.draft.length < 3) {
      const [card] = pool.splice(Math.floor(this.random() * pool.length), 1);
      this.draft.push(card);
      this.offered.add(card.id);
    }
    this.emit('draft');
  }

  choose(id) {
    const card = Number.isInteger(id) ? this.draft[id] : this.draft.find(option => option.id === id);
    if (this.phase !== 'draft' || !card) return false;
    this.upgrades[card.id] = (this.upgrades[card.id] ?? 0) + 1;
    if (card.id === 'mason') {
      this.maxHp += 25;
      this.hp = Math.min(this.maxHp, this.hp + 45);
    }
    if (card.id === 'siege') this.gold += 26;
    if (card.id === 'charge') this.energy = Math.min(100, this.energy + 35);
    this.wave++;
    this.hero.focus = null;
    this.draft = [];
    this.phase = 'playing';
    this.prepareWave(1.65);
    this.emit('upgrade', this.hero);
    return true;
  }

  finish(result) {
    this.result = result;
    this.phase = result === 'win' ? 'victory' : 'gameover';
    if (result === 'win') this.score += 250 + this.hp * 5;
    this.emit(result, { z: FIELD.gate });
  }

  action(input) {
    const action = typeof input === 'string' ? { type: input } : input ?? {};
    switch (action.type ?? action.action) {
      case 'start':
        if (this.phase === 'playing' || this.phase === 'draft') return false;
        this.reset(action.stage ?? this.stage);
        return true;
      case 'restart': this.reset(); return true;
      case 'title': this.reset(action.stage ?? this.stage, 'title'); return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.stage >= STAGES.length - 1) return false;
        this.reset(this.stage + 1);
        return true;
      case 'move': case 'aim': return this.move(action.x, action.z);
      case 'build': return this.build(action.side);
      case 'pulse': return this.pulse();
      case 'upgrade': case 'choose': return this.choose(action.id ?? action.index);
      default: return false;
    }
  }
}

export function runSelfTests() {
  const check = (detail, run) => {
    try { return { pass: run(new Game()) === true, detail }; }
    catch (error) { return { pass: false, detail: `${detail} ${error.message}` }; }
  };
  return {
    phaseAndClock: check('The clock advances in play and freezes on pause.', game => {
      game.step(.02);
      game.action('start');
      game.step(.02);
      game.action('pause');
      game.step(.02);
      return game.tick === 1 && game.action('resume') && game.phase === 'playing';
    }),
    movement: check('Hero movement is bounded and advances during simulation.', game => {
      game.action('start');
      game.action({ type: 'move', x: 50 });
      game.step(.02);
      return game.hero.goal === FIELD.edge && game.hero.x > 0 && game.hero.x < FIELD.edge;
    }),
    scoring: check('Defeats pay out once and rapid kills increase the combo.', game => {
      game.spawn('r');
      game.spawn('r');
      game.hit(game.enemies[0], 500);
      game.hit(game.enemies[0], 500);
      game.hit(game.enemies[1], 500);
      return game.kills === 2 && game.combo === 2 && game.score === 215;
    }),
    fortifications: check('Building spends supply, reserves a socket, and fires in range.', game => {
      game.action('start');
      const fresh = game.build(-1);
      const occupied = game.build(-1);
      game.spawn('r');
      game.enemies[0].z = -4;
      game.step(.16);
      return fresh && !occupied && game.gold === 29 - FIELD.buildCost && game.bolts.some(bolt => bolt.turret);
    }),
    roguelikeDraft: check('Clearing a wave deals three different cards and choice advances the wave.', game => {
      game.action('start');
      game.cursor = game.formation.length;
      game.step(.02);
      const deal = game.draft;
      return new Set(deal.map(card => card.id)).size === 3 && game.choose(0)
        && game.wave === 1 && game.upgrades[deal[0].id] === 1 && game.phase === 'playing';
    }),
    victoryAndAdvance: check('Clearing the last wave wins and opens the next stage with fresh stats.', game => {
      game.action('start');
      game.wave = 2;
      game.prepareWave(1);
      game.cursor = game.formation.length;
      game.step(.02);
      return game.result === 'win' && game.score > 0 && game.action('next_level')
        && game.stage === 1 && game.score === 0 && game.tick === 0;
    }),
    lossAndRestart: check('A breached gate ends the run and restart clears combat state.', game => {
      game.action('start');
      game.hp = 1;
      game.spawn('r');
      Object.assign(game.enemies[0], { z: FIELD.gate, cooldown: 0 });
      game.step(.02);
      return game.result === 'loss' && game.action('restart') && game.hp === FIELD.gateHealth && !game.enemies.length;
    })
  };
}
