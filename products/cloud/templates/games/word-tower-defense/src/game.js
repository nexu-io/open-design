import {
  ENEMIES, MAPS, MAX_RANK, MODES, STAGES, START_HEALTH, TOWERS, pathPoint, towerRange, upgradeCost,
} from './config.js';

const within = (a, b, range) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= range ** 2;

export class Game {
  constructor() {
    this.reset(0, 'scroll', 'ready');
  }

  reset(stage, mode, phase) {
    this.phase = phase;
    this.level = stage;
    this.mode = mode;
    this.stage = STAGES[stage];
    this.map = MAPS[this.stage.map];
    this.gold = this.stage.gold + MODES[mode].gold;
    this.health = START_HEALTH;
    this.score = this.tick = this.kills = this.combo = this.bestCombo = this.wave = 0;
    this.comboTime = this.spawnTime = this.spawned = 0;
    this.selected = -1;
    this.active = false;
    this.enemies = [];
    this.towers = this.map.pads.map(() => null);
    this.events = [];
  }

  action(action) {
    const { type, stage, mode, pad, tower } = typeof action === 'string' ? { type: action } : action ?? {};
    switch (type) {
      case 'select_stage':
        if (this.phase !== 'ready' || !STAGES[stage] || !Number.isInteger(stage) || !Object.hasOwn(MODES, mode ?? this.mode)) return false;
        this.reset(stage, mode ?? this.mode, 'ready');
        return true;
      case 'title': this.reset(this.level, this.mode, 'ready'); return true;
      case 'start':
        if (this.phase !== 'ready') return false;
        this.reset(this.level, this.mode, 'playing');
        return true;
      case 'restart': this.reset(this.level, this.mode, 'playing'); return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'win' || this.level >= STAGES.length - 1) return false;
        this.reset(this.level + 1, this.mode, 'playing');
        return true;
      default:
        if (this.phase !== 'playing') return false;
    }
    switch (type) {
      case 'select_pad':
        if (pad !== -1 && (!Number.isInteger(pad) || !this.map.pads[pad])) return false;
        this.selected = pad;
        return true;
      case 'build': return this.build(pad ?? this.selected, tower);
      case 'upgrade': return this.upgrade(pad ?? this.selected);
      case 'send_wave':
        if (this.active || this.wave >= this.stage.waves.length) return false;
        this.active = true;
        this.wave += 1;
        this.spawnTime = .32;
        this.spawned = 0;
        this.events.push({ type: 'wave', text: 'WAVE ' + this.wave });
        return true;
      default: return false;
    }
  }

  build(pad, type) {
    if (!Number.isInteger(pad) || !this.map.pads[pad] || this.towers[pad] || !Object.hasOwn(TOWERS, type)) return false;
    const { cost, color } = TOWERS[type];
    if (this.gold < cost) return false;
    const [x, y] = this.map.pads[pad];
    this.towers[pad] = { type, rank: 1, x, y, cool: 0 };
    this.selected = pad;
    this.gold -= cost;
    this.events.push({ type: 'build', x, y, color });
    return true;
  }

  upgrade(pad) {
    if (!Number.isInteger(pad)) return false;
    const tower = this.towers[pad];
    if (!tower || tower.rank >= MAX_RANK) return false;
    const cost = upgradeCost(tower.type, tower.rank);
    if (this.gold < cost) return false;
    tower.rank += 1;
    this.selected = pad;
    this.gold -= cost;
    this.events.push({ type: 'upgrade', x: tower.x, y: tower.y, color: TOWERS[tower.type].color });
    return true;
  }

  spawn(code) {
    const kind = ENEMIES[code];
    const mode = MODES[this.mode];
    const hp = Math.round(kind.hp * this.stage.scale * mode.health * (1 + (this.wave - 1) * .095));
    this.enemies.push({
      code, kind, hp, maxHp: hp, speed: kind.speed * mode.speed * (1 + this.level * .014),
      distance: 0, slow: 0, flash: 0, ...pathPoint(this.map, 0),
    });
  }

  fire(tower, target) {
    const spec = TOWERS[tower.type];
    const damage = Math.round(spec.damage * (1 + .77 * (tower.rank - 1)));
    const splash = spec.splash;
    target.hp -= damage;
    target.flash = .13;
    if (spec.slow) target.slow = .86 + .11 * tower.rank;
    if (splash) {
      for (const enemy of this.enemies) {
        if (enemy !== target && enemy.hp > 0 && within(enemy, target, splash + tower.rank * 3)) {
          enemy.hp -= Math.ceil(damage * .67);
          enemy.flash = .13;
        }
      }
    }
    this.events.push({ type: tower.type, x: target.x, y: target.y, fromX: tower.x, fromY: tower.y - 10, color: spec.color });
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick += 1;
    this.comboTime -= dt;
    if (this.comboTime <= 0) this.combo = 0;
    if (!this.active) return;
    const sequence = this.stage.waves[this.wave - 1];
    this.spawnTime -= dt;
    while (this.spawnTime <= 0 && this.spawned < sequence.length) {
      const code = sequence[this.spawned++];
      this.spawn(code);
      this.spawnTime += this.stage.gap * (code === 'b' ? 1.8 : 1);
    }
    for (const enemy of this.enemies) {
      const slow = enemy.slow > 0 ? TOWERS.frost.slow : 1;
      enemy.distance += enemy.speed * slow * dt;
      enemy.slow -= dt;
      enemy.flash -= dt;
      ({ x: enemy.x, y: enemy.y } = pathPoint(this.map, enemy.distance));
    }
    for (const tower of this.towers) {
      if (!tower) continue;
      tower.cool = Math.max(0, tower.cool - dt);
      if (tower.cool > 0) continue;
      let target = null;
      const range = towerRange(tower.type, tower.rank);
      for (const enemy of this.enemies) {
        if (enemy.hp > 0 && enemy.distance < this.map.length && within(tower, enemy, range)
          && (!target || enemy.distance > target.distance)) target = enemy;
      }
      if (!target) continue;
      this.fire(tower, target);
      tower.cool = TOWERS[tower.type].interval * (1 - (tower.rank - 1) * .1);
    }
    this.enemies = this.enemies.filter(enemy => {
      if (enemy.hp <= 0) {
        this.combo += 1;
        this.comboTime = 2.1;
        this.bestCombo = Math.max(this.combo, this.bestCombo);
        this.kills += 1;
        this.gold += enemy.kind.bounty;
        const points = 10 * enemy.kind.bounty + 5 * Math.min(12, this.combo - 1);
        this.score += points;
        this.events.push({ type: 'kill', x: enemy.x, y: enemy.y, color: enemy.kind.color,
          text: '+' + points, combo: this.combo, large: enemy.code === 'b' });
        return false;
      }
      if (enemy.distance < this.map.length) return true;
      this.health = Math.max(0, this.health - enemy.kind.leak);
      this.events.push({ type: 'leak', x: enemy.x, y: enemy.y, text: '−' + enemy.kind.leak });
      return false;
    });
    if (!this.health) {
      this.phase = 'loss';
      this.events.push({ type: 'loss' });
    } else if (!this.enemies.length && this.spawned === sequence.length) {
      this.active = false;
      this.gold += 18 + this.wave * 4;
      this.score += 100 * this.wave;
      if (this.wave === this.stage.waves.length) {
        this.phase = 'win';
        this.events.push({ type: 'win' });
      } else {
        this.events.push({ type: 'clear', text: 'WAVE CLEARED' });
      }
    }
  }

  getStats() {
    return { score: this.score, level: this.level + 1, tick: this.tick, gold: this.gold, health: this.health,
      wave: this.wave, waves: this.stage.waves.length, kills: this.kills, combo: this.combo, bestCombo: this.bestCombo,
      towers: this.towers.filter(Boolean).length };
  }
}

export function runSelfTests() {
  // A fresh simulation per check keeps the active board and visual effects untouched.
  const test = (name, check) => {
    try {
      const pass = !!check(new Game());
      return { name, pass, detail: pass ? 'Passed' : 'Unexpected simulation state' };
    } catch (error) {
      return { name, pass: false, detail: error.message };
    }
  };
  return [
    test('Stage selection and start', g => g.action({ type: 'select_stage', stage: 9, mode: 'eclipse' })
      && g.action('start') && g.phase === 'playing' && g.getStats().level === 10 && g.mode === 'eclipse'),
    test('Build and upgrade economy', g => {
      g.action('start');
      const startingGold = g.gold;
      return g.action({ type: 'build', pad: 2, tower: 'thorn' }) && !g.action({ type: 'build', pad: 2, tower: 'frost' })
        && g.action('upgrade') && g.towers[2].rank === 2 && g.gold === startingGold - 42 - upgradeCost('thorn', 1);
    }),
    test('Paused clock and stable reads', g => {
      g.update(.02);
      g.action('start'); g.update(.02); g.action('pause'); g.update(.02);
      const paused = g.getStats().tick === 1 && g.getStats().tick === 1;
      g.action('resume'); g.update(.02);
      return paused && g.getStats().tick === 2;
    }),
    test('Frost and splash target effects', g => {
      g.spawn('g'); g.spawn('s');
      const [guard, shade] = g.enemies;
      g.fire({ type: 'frost', rank: 1, x: 0, y: 0 }, guard);
      g.fire({ type: 'ember', rank: 1, x: 0, y: 0 }, guard);
      return guard.slow > 0 && guard.hp < guard.maxHp && shade.hp < shade.maxHp;
    }),
    test('Combat awards gold and combo score', g => {
      g.action('start');
      g.action({ type: 'build', pad: 2, tower: 'ember' });
      g.action('send_wave');
      const gold = g.gold;
      for (let step = 0; step < 480; step++) g.update(1 / 60);
      return g.kills > 1 && g.gold > gold && g.score > 0;
    }),
    test('Gate defeat and restart', g => {
      g.action('start'); g.action('send_wave');
      g.health = 1;
      g.spawn('s'); g.enemies[0].distance = g.map.length;
      g.update(.02);
      return g.phase === 'loss' && g.action('restart') && g.health === START_HEALTH && g.tick === 0;
    }),
    test('Final wave and next stage', g => {
      g.action('start');
      g.wave = g.stage.waves.length - 1;
      g.action('send_wave');
      g.spawned = g.stage.waves.at(-1).length;
      g.spawnTime = 2;
      g.update(.02);
      return g.phase === 'win' && g.action('next_level') && g.level === 1 && g.phase === 'playing' && g.wave === 0;
    }),
  ];
}
