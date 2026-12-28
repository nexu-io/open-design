import { ENEMIES, LEVELS, MODES, MAX_RANK, SKILL_COST, TOWERS } from './config.js';

export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const upgradeCost = (tower) => Math.ceil(TOWERS[tower.type].cost * (.65 + .32 * (tower.rank - 1)));
export const towerRange = (tower) => TOWERS[tower.type].range + 13 * (tower.rank - 1);

export function makeRoute(points) {
  const segments = [];
  let length = 0;
  points.slice(1).forEach(([x, y], index) => {
    const [originX, originY] = points[index];
    const size = Math.hypot(x - originX, y - originY);
    segments.push({ x: originX, y: originY, dx: x - originX, dy: y - originY, start: length, size });
    length += size;
  });
  return { segments, length };
}

export function routePoint(route, progress) {
  const segment = route.segments.find(({ start, size }) => progress <= start + size) ?? route.segments.at(-1);
  const ratio = Math.max(0, Math.min(1, (progress - segment.start) / segment.size));
  return { x: segment.x + segment.dx * ratio, y: segment.y + segment.dy * ratio };
}

export class Game {
  constructor(emit = () => {}) {
    this.emit = emit;
    this.tick = 0;
    this.setup(0, 'classic');
  }

  setup(level, mode, phase = 'title') {
    this.levelIndex = level;
    this.mode = mode;
    this.level = LEVELS[level];
    this.route = makeRoute(this.level.path);
    this.phase = phase;
    this.coins = this.level.coins + MODES[mode].coins;
    this.lives = MODES[mode].lives;
    this.score = this.wave = this.kills = this.combo = this.bestCombo = this.elapsed = 0;
    this.charge = 35;
    this.comboTimer = 0;
    this.prep = 14;
    this.active = false;
    this.selected = null;
    this.mergeFrom = null;
    this.slots = this.level.slots.map(([x, y], id) => ({ x, y, id, tower: null }));
    this.enemies = [];
    this.queue = [];
    this.spawnIn = 0;
  }

  selectLevel(level) {
    if (this.phase !== 'title' || !LEVELS[level] || !Number.isInteger(level)) return false;
    this.setup(level, this.mode);
    return true;
  }

  selectMode(mode) {
    if (this.phase !== 'title' || !Object.hasOwn(MODES, mode)) return false;
    this.setup(this.levelIndex, mode);
    return true;
  }

  action(command, options = {}) {
    if ((command === 'start' && this.phase === 'title') || command === 'restart') {
      this.setup(this.levelIndex, this.mode, 'playing');
      this.emit('start');
      return true;
    }
    if (command === 'title') {
      this.setup(this.levelIndex, this.mode);
      return true;
    }
    if (command === 'pause' && this.phase === 'playing') {
      this.phase = 'paused';
      return true;
    }
    if (command === 'resume' && this.phase === 'paused') {
      this.phase = 'playing';
      return true;
    }
    if (command === 'next_level' && this.phase === 'victory' && this.levelIndex < LEVELS.length - 1) {
      this.setup(this.levelIndex + 1, this.mode, 'playing');
      this.emit('start');
      return true;
    }
    if (command === 'select_level') return this.selectLevel(options.level);
    if (command === 'select_mode') return this.selectMode(options.mode);
    if (this.phase !== 'playing') return false;
    const slot = this.slots[options.slot ?? this.selected];
    switch (command) {
      case 'select_slot': return this.choose(slot);
      case 'build': case 'deploy': return this.build(slot, options.tower ?? options.towerType);
      case 'upgrade': return this.upgrade(slot);
      case 'merge': return options.target === undefined ? this.armMerge(slot) : this.merge(slot, this.slots[options.target]);
      case 'cancel': this.selected = this.mergeFrom = null; return true;
      case 'skill': return this.skill();
      case 'start_wave': return this.launchWave();
      default: return false;
    }
  }

  choose(slot) {
    if (!slot) return false;
    if (this.mergeFrom !== null) {
      const source = this.slots[this.mergeFrom];
      if (source !== slot) return this.merge(source, slot);
      this.mergeFrom = null;
    }
    this.selected = slot.id;
    this.emit('select');
    return true;
  }

  build(slot, type) {
    if (!Object.hasOwn(TOWERS, type) || !slot || slot.tower || this.coins < TOWERS[type].cost) return false;
    this.coins -= TOWERS[type].cost;
    slot.tower = { type, rank: 1, cooldown: .14, angle: -Math.PI / 2, firedAt: -10 };
    this.selected = this.mergeFrom = null;
    this.emit('build', { ...slot, color: TOWERS[type].color, label: TOWERS[type].name });
    return true;
  }

  upgrade(slot) {
    const tower = slot?.tower;
    if (!tower || tower.rank >= MAX_RANK || this.coins < upgradeCost(tower)) return false;
    this.coins -= upgradeCost(tower);
    tower.rank++;
    this.emit('build', { ...slot, color: TOWERS[tower.type].color, label: 'RANK ' + tower.rank });
    return true;
  }

  canMerge(source, target) {
    const tower = source?.tower;
    return !!(tower && target?.tower && source !== target && tower.rank < MAX_RANK &&
      tower.type === target.tower.type && tower.rank === target.tower.rank);
  }

  armMerge(slot) {
    if (!this.slots.some((target) => this.canMerge(slot, target))) return false;
    this.selected = this.mergeFrom = slot.id;
    this.emit('select');
    return true;
  }

  merge(source, target) {
    if (!this.canMerge(source, target)) return false;
    source.tower = null;
    target.tower.rank++;
    this.selected = target.id;
    this.mergeFrom = null;
    this.charge = Math.min(100, this.charge + 13);
    this.emit('merge', { ...target, color: TOWERS[target.tower.type].color, label: 'FUSION!' });
    return true;
  }

  launchWave() {
    if (this.active || this.wave >= this.level.waves.length) return false;
    this.queue = this.level.waves[this.wave].flatMap(([type, count, delay]) =>
      Array.from({ length: count }, () => ({ type, delay })));
    this.wave++;
    this.active = true;
    this.spawnIn = .28;
    this.emit('wave', { label: 'WAVE ' + this.wave, x: 195, y: 145 });
    return true;
  }

  spawn(type) {
    const spec = ENEMIES[type];
    const mode = MODES[this.mode];
    const stageScale = 1 + this.levelIndex * .07 + this.levelIndex ** 2 * .012;
    const maxHp = Math.round(spec.hp * mode.hp * stageScale * (1 + (this.wave - 1) * .06));
    this.enemies.push({ ...routePoint(this.route, 0), type, progress: 0, hp: maxHp, maxHp, speed: spec.speed * mode.speed,
      age: 0, slow: 0, hit: 0, dead: false });
  }

  damage(enemy, amount) {
    if (enemy.dead) return;
    enemy.hp -= amount;
    enemy.hit = .16;
    if (enemy.hp > 0) return;
    enemy.dead = true;
    this.kills++;
    this.combo++;
    this.comboTimer = 2.25;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const bounty = ENEMIES[enemy.type].bounty;
    const points = bounty * (10 + Math.min(this.combo - 1, 15));
    this.score += points;
    this.coins += bounty;
    this.charge = Math.min(100, this.charge + (enemy.type === 'boss' ? 18 : 5));
    this.emit('pop', { ...enemy, color: ENEMIES[enemy.type].color, label: this.combo >= 3 ? this.combo + '× COMBO' : '+' + points });
  }

  fire(slot, tower, target) {
    const spec = TOWERS[tower.type];
    const damage = spec.damage * (1 + (tower.rank - 1) * .68);
    tower.angle = Math.atan2(target.y - slot.y, target.x - slot.x);
    tower.firedAt = this.elapsed;
    tower.cooldown = spec.rate / (1 + .11 * (tower.rank - 1));
    this.emit('shot', { x: slot.x, y: slot.y, targetX: target.x, targetY: target.y, type: tower.type, color: spec.color });
    if (tower.type === 'boom') {
      for (const enemy of this.enemies) {
        if (distance(enemy, target) < 43 + tower.rank * 4) {
          this.damage(enemy, enemy === target ? damage : damage * .60);
        }
      }
    } else {
      if (tower.type === 'fizz') target.slow = 1.35 + tower.rank * .25;
      this.damage(target, damage * (tower.type === 'pop' && target.slow > 0 ? 1.35 : 1));
    }
  }

  skill() {
    const enemies = this.enemies.filter((enemy) => !enemy.dead && enemy.progress > 34);
    if (this.charge < SKILL_COST || !enemies.length) return false;
    this.charge -= SKILL_COST;
    this.emit('skill', { x: 195, y: 385, color: '#ffdf84', label: 'SUGAR RUSH!' });
    for (const enemy of enemies) {
      enemy.slow = 2.5;
      this.damage(enemy, 72 + this.levelIndex * 7);
    }
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.elapsed += dt;
    this.comboTimer = Math.max(0, this.comboTimer - dt);
    if (!this.comboTimer) this.combo = 0;
    if (!this.active) {
      this.prep = Math.max(0, this.prep - dt);
      if (!this.prep) this.launchWave();
    }
    if (!this.active) return;

    this.spawnIn -= dt;
    while (this.queue.length && this.spawnIn <= 0) {
      const { type, delay } = this.queue.shift();
      this.spawn(type);
      this.spawnIn += delay;
    }
    for (const enemy of this.enemies) {
      enemy.age += dt;
      enemy.hit = Math.max(0, enemy.hit - dt);
      enemy.slow = Math.max(0, enemy.slow - dt);
      enemy.progress += enemy.speed * dt * (enemy.slow > 0 ? .54 : 1);
      Object.assign(enemy, routePoint(this.route, enemy.progress));
      if (enemy.progress < this.route.length) continue;
      enemy.dead = true;
      this.lives = Math.max(0, this.lives - (enemy.type === 'boss' ? 4 : 1));
      this.emit('leak', { ...enemy, color: '#ff887f', label: 'BREACH!' });
      if (!this.lives) {
        this.phase = 'gameover';
        this.emit('loss');
        return;
      }
    }
    for (const slot of this.slots) {
      const tower = slot.tower;
      if (!tower) continue;
      tower.cooldown = Math.max(0, tower.cooldown - dt);
      let target;
      for (const enemy of this.enemies) {
        if (!enemy.dead && (!target || enemy.progress > target.progress) && distance(slot, enemy) <= towerRange(tower)) target = enemy;
      }
      if (target && tower.cooldown === 0) this.fire(slot, tower, target);
    }
    this.enemies = this.enemies.filter((enemy) => !enemy.dead);
    if (this.queue.length || this.enemies.length) return;
    this.active = false;
    if (this.wave === this.level.waves.length) {
      this.phase = 'victory';
      this.score += this.lives * 100;
      this.emit('win');
      return;
    }
    this.coins += 24 + this.wave * 6;
    this.prep = 10;
    this.emit('clear', { label: 'WAVE CLEAR', x: 195, y: 145 });
  }
}
