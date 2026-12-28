import { COSTS, ENEMIES, HEROES, LEVELS, MODES, STARTING_HEALTH } from './config.js';

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const boundedLevel = (value) => Number.isFinite(value) ? Math.max(0, Math.min(LEVELS.length - 1, Math.trunc(value))) : 0;

function routeFor(points) {
  let length = 0;
  const segments = points.slice(1).map((end, i) => {
    const start = points[i];
    const size = distance(start, end);
    const segment = { start, end, size, offset: length };
    length += size;
    return segment;
  });
  return { segments, length };
}

function locate(route, progress) {
  const segment = route.segments.find((part) => progress < part.offset + part.size) ?? route.segments.at(-1);
  const ratio = Math.max(0, Math.min(1, (progress - segment.offset) / segment.size));
  return {
    x: segment.start.x + (segment.end.x - segment.start.x) * ratio,
    y: segment.start.y + (segment.end.y - segment.start.y) * ratio,
    dx: (segment.end.x - segment.start.x) / segment.size,
  };
}

export function heroStats(hero) {
  const base = HEROES[hero.kind];
  const skill = base.branches[hero.branch];
  return {
    range: base.range + (hero.rank > 0 ? 7 : 0) + (skill?.reach ?? 0),
    damage: Math.round(base.damage * (hero.rank > 0 ? 1.25 : 1) * (skill?.damage ?? 1) * (hero.rank === 3 ? 1.35 : 1)),
    interval: base.interval * (skill?.cadence ?? 1) * (hero.rank === 3 ? .81 : 1),
    splash: (base.splash ?? 0) + (skill?.splash ?? 0),
    pierce: base.pierce,
    slow: skill?.slow,
  };
}

export class Game {
  constructor() {
    this.reset(0, 'campaign', 'title');
  }

  reset(level, mode, phase = 'playing') {
    this.level = boundedLevel(level);
    this.mode = Object.hasOwn(MODES, mode) ? mode : 'campaign';
    this.phase = phase;
    this.stage = LEVELS[this.level];
    this.route = routeFor(this.stage.points);
    this.gold = this.stage.gold + MODES[this.mode].gold;
    this.health = STARTING_HEALTH;
    this.score = 0;
    this.defeated = 0;
    this.tick = 0;
    this.wave = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.activeWave = false;
    this.spawnTimer = 0;
    this.queue = [];
    this.enemies = [];
    this.heroes = this.stage.pads.map(() => null);
    this.events = [];
  }

  emit(type, info = {}) {
    this.events.push({ type, ...info });
  }

  deploy(slot, kind) {
    const base = Object.hasOwn(HEROES, kind) ? HEROES[kind] : null;
    if (!base || !Number.isInteger(slot) || !this.stage.pads[slot] || this.heroes[slot] || this.gold < base.price) return false;
    this.gold -= base.price;
    const hero = { ...this.stage.pads[slot], kind, rank: 0, branch: null, cooldown: 0, aim: -Math.PI / 2, flash: 0 };
    hero.stats = heroStats(hero);
    this.heroes[slot] = hero;
    this.emit('deploy', { x: hero.x, y: hero.y, kind });
    return true;
  }

  upgrade(slot, branch) {
    if (!Number.isInteger(slot)) return false;
    const hero = this.heroes[slot];
    if (!hero || hero.rank >= 3 || (hero.rank === 1 && branch !== 0 && branch !== 1)) return false;
    const cost = [COSTS.train, COSTS.specialize, COSTS.mastery][hero.rank];
    if (this.gold < cost) return false;
    this.gold -= cost;
    if (hero.rank === 1) hero.branch = branch;
    hero.rank += 1;
    hero.stats = heroStats(hero);
    this.emit('upgrade', { x: hero.x, y: hero.y, kind: hero.kind });
    return true;
  }

  startWave() {
    if (this.activeWave || this.wave >= this.stage.waves.length || !this.heroes.some(Boolean)) return false;
    this.queue = this.stage.waves[this.wave].slice();
    this.wave += 1;
    this.activeWave = true;
    this.spawnTimer = .35;
    this.emit('wave', { wave: this.wave });
    return true;
  }

  action(input) {
    const action = typeof input === 'string' ? { type: input } : input;
    if (!action || typeof action !== 'object') return false;
    switch (action.type) {
      case 'start':
        this.reset(action.level ?? this.level, action.mode ?? this.mode);
        return true;
      case 'restart':
        this.reset(this.level, this.mode);
        return true;
      case 'title':
        this.reset(this.level, this.mode, 'title');
        return true;
      case 'select_level':
        if (this.phase !== 'title') return false;
        this.reset(action.level, action.mode ?? this.mode, 'title');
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
        if (this.phase !== 'victory' || this.level === LEVELS.length - 1) return false;
        this.reset(this.level + 1, this.mode);
        return true;
      default:
        if (this.phase !== 'playing') return false;
        if (action.type === 'deploy') return this.deploy(action.slot, action.kind);
        if (action.type === 'upgrade') return this.upgrade(action.slot, action.branch);
        if (action.type === 'start_wave' || action.type === 'primary' || action.type === 'tap') return this.startWave();
        return false;
    }
  }

  spawn(kind) {
    const base = ENEMIES[kind];
    const hp = Math.round(base.hp * this.stage.difficulty * MODES[this.mode].hp);
    this.enemies.push({
      kind, hp, maxHp: hp, progress: 0, age: 0, slow: 0, hit: 0, ...locate(this.route, 0),
    });
  }

  attack(hero) {
    const { range, damage, interval, splash, pierce, slow } = hero.stats;
    let target;
    for (const enemy of this.enemies) {
      if (enemy.hp > 0 && (!target || enemy.progress > target.progress) && distance(hero, enemy) <= range) target = enemy;
    }
    if (!target) return;
    hero.cooldown = interval;
    hero.aim = Math.atan2(target.y - hero.y, target.x - hero.x);
    hero.flash = .24;
    this.emit('attack', { x: hero.x, y: hero.y, tx: target.x, ty: target.y, kind: hero.kind, splash });
    for (const enemy of this.enemies) {
      if (enemy !== target && (!splash || enemy.hp <= 0 || distance(target, enemy) > splash)) continue;
      const multiplier = pierce ? 1 : ENEMIES[enemy.kind].armor ?? 1;
      enemy.hp -= Math.round(damage * multiplier * (enemy === target ? 1 : .72));
      enemy.hit = .15;
      if (slow) enemy.slow = 1.5;
    }
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick += 1;
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;
    if (this.queue.length) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawn(this.queue.shift());
        this.spawnTimer += this.stage.spacing;
      }
    }
    for (const enemy of this.enemies) {
      enemy.age += dt;
      enemy.slow = Math.max(0, enemy.slow - dt);
      enemy.hit = Math.max(0, enemy.hit - dt);
      enemy.progress += ENEMIES[enemy.kind].speed * MODES[this.mode].speed * (enemy.slow ? .52 : 1) * dt;
      Object.assign(enemy, locate(this.route, enemy.progress));
    }
    for (const hero of this.heroes) {
      if (!hero) continue;
      hero.flash = Math.max(0, hero.flash - dt);
      hero.cooldown = Math.max(0, hero.cooldown - dt);
      if (!hero.cooldown) this.attack(hero);
    }
    this.enemies = this.enemies.filter((enemy) => {
      const base = ENEMIES[enemy.kind];
      if (enemy.hp <= 0) {
        this.combo += 1;
        this.comboTime = 1.3;
        this.defeated += 1;
        this.gold += base.gold;
        const points = base.gold * 10 + Math.max(0, this.combo - 1) * 15;
        this.score += points;
        this.emit('defeat', { x: enemy.x, y: enemy.y, kind: enemy.kind, points, combo: this.combo });
        return false;
      }
      if (enemy.progress < this.route.length) return true;
      this.health = Math.max(0, this.health - base.breach);
      this.emit('breach', enemy);
      return false;
    });
    if (!this.health) {
      this.phase = 'gameover';
      this.emit('loss');
    } else if (this.activeWave && !this.queue.length && !this.enemies.length) {
      this.activeWave = false;
      if (this.wave === this.stage.waves.length) {
        this.score += this.health * 100;
        this.phase = 'victory';
        this.emit('win');
      } else {
        const bonus = 24 + this.wave * 8;
        this.gold += bonus;
        this.emit('clear', { bonus });
      }
    }
  }

  getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, gold: this.gold,
      health: this.health, wave: this.wave, defeated: this.defeated,
      heroes: this.heroes.filter(Boolean).length,
    };
  }
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test(new Game())), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }
  check('phaseAndTick', 'Ready and pause freeze the counter, and reading stats never changes it.', (game) => {
    game.update(.03);
    const ready = game.getState().phase === 'ready' && game.tick === 0;
    game.action('start');
    game.update(.03);
    game.action('pause');
    game.update(.03);
    return ready && game.getStats().tick === 1 && game.getStats().tick === 1 && game.getState().phase === 'paused' && game.action('resume');
  });
  check('deployment', 'A hero occupies one valid site and costs gold exactly once.', (game) => {
    game.action('start');
    const placed = game.action({ type: 'deploy', slot: 1, kind: 'archer' });
    return placed && !game.action({ type: 'deploy', slot: 1, kind: 'mage' }) &&
      !game.action({ type: 'deploy', slot: 100, kind: 'archer' }) && game.gold === game.stage.gold - HEROES.archer.price;
  });
  check('specialization', 'Branch selection spends gold and applies its distinct combat effect.', (game) => {
    game.action('start');
    game.gold = 500;
    game.deploy(0, 'mage');
    game.upgrade(0);
    const interval = game.heroes[0].stats.interval;
    return !game.upgrade(0) && game.upgrade(0, 1) && game.heroes[0].stats.slow &&
      game.heroes[0].stats.interval < interval && game.upgrade(0) && !game.upgrade(0);
  });
  check('waveCombat', 'A real wave advances, takes damage, awards gold and clears.', (game) => {
    game.action('start');
    game.deploy(1, 'mage');
    game.deploy(3, 'knight');
    const gold = game.gold;
    const called = game.action('start_wave') && !game.action('start_wave');
    for (let frame = 0; frame < 1500 && game.activeWave; frame += 1) game.update(.03);
    return called && !game.activeWave && game.defeated === 5 && game.gold > gold;
  });
  check('terminalStates', 'Final waves win, gate breaches can lose, and progression and restart reset state.', (game) => {
    game.action('start');
    game.wave = game.stage.waves.length;
    game.activeWave = true;
    game.update(.03);
    if (game.getState().result !== 'win' || !game.action('next_level') || game.level !== 1) return false;
    game.health = 1;
    game.spawn('wisp');
    game.enemies[0].progress = game.route.length;
    game.update(.03);
    return game.getState().result === 'loss' && game.action('restart') && game.health === STARTING_HEALTH && game.tick === 0;
  });
  check('campaignData', 'All ten stages have valid paths, deployment sites and wave rosters.', (game) => {
    return LEVELS.length === 10 && LEVELS.every((level, index) => {
      game.reset(index, 'siege');
      return game.route.length > 500 && level.pads.length === 9 && level.waves.length >= 3 &&
        level.waves.every((wave) => wave.length && wave.every((kind) => Boolean(ENEMIES[kind])));
    });
  });
  return results;
}
