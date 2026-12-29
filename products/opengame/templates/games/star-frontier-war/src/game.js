import { COLORS, FIELD, FLIGHT, HOSTILES, MODES, SECTORS, clamp } from './config.js';

const { width, height } = FIELD;
const intersects = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 < (a.r + b.r) ** 2;

function positionFor(formation, index, count) {
  const fraction = (index + 1) / (count + 1);
  const wing = index % 2 ? 1 : -1;
  const rank = Math.floor(index / 2);
  switch (formation) {
    case 'wedge': return { x: width * fraction, y: 107 + Math.abs(fraction - 0.5) * 150, delay: index * 0.14, drift: 21 };
    case 'cross': return { x: width / 2 + wing * (39 + rank * 13), y: 118 + rank * 19, delay: rank * 0.28, drift: 73 * wing };
    case 'gate': return { x: width / 2 + wing * (97 + rank * 16), y: 127 + rank * 17, delay: rank * 0.28, drift: 18 * wing };
    case 'sweep': return { x: 57 + (width - 114) * fraction, y: 120 + fraction * 122, delay: index * 0.23, drift: 47 };
  }
}

export class Game {
  constructor() {
    this.reset();
  }

  reset(level = 0, mode = 'patrol', carry) {
    this.phase = 'title';
    this.level = level;
    this.mode = mode;
    this.sector = SECTORS[level];
    this.time = 0;
    this.tick = 0;
    this.score = carry?.score ?? 0;
    this.kills = carry?.kills ?? 0;
    this.combo = 0;
    this.comboTime = 0;
    this.wave = -1;
    this.waveClock = 0;
    this.deployIn = 1.1;
    this.pending = [];
    this.enemies = [];
    this.shots = [];
    this.drops = [];
    this.events = [];
    this.banner = { title: this.sector.name, caption: 'ENTERING SECTOR', time: 2.4 };
    this.player = {
      x: width / 2, y: height - 112, r: FLIGHT.shipRadius,
      hull: carry ? Math.min(FLIGHT.hull, carry.hull + 1) : FLIGHT.hull,
      power: carry?.power ?? 1, cooldown: 0, immunity: 0, bank: 0,
    };
    this.target = { x: this.player.x, y: this.player.y };
  }

  start(level = this.level, mode = this.mode, carry) {
    this.reset(level, mode, carry);
    this.phase = 'playing';
  }

  next() {
    if (this.phase !== 'victory' || this.level >= SECTORS.length - 1) return false;
    const { score, kills, player: { hull, power } } = this;
    this.start(this.level + 1, this.mode, { score, kills, hull, power });
    return true;
  }

  move(x, y) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    this.target.x = clamp(x, 25, width - 25);
    this.target.y = clamp(y, 180, height - 54);
    return true;
  }

  emit(type, x, y, extra = {}) {
    this.events.push({ type, x, y, ...extra });
  }

  deploy() {
    this.wave++;
    this.waveClock = 0;
    const wave = this.sector.waves[this.wave];
    const armor = MODES[this.mode].armor;
    if (!wave) {
      const hp = Math.round((87 + this.level * 17) * armor);
      this.enemies.push({
        type: 'boss', x: width / 2, y: -64, r: 48, hp, maxHp: hp,
        shotIn: 2.7, attack: 0, age: 0, color: this.sector.hue,
      });
      this.banner = { title: this.sector.boss, caption: 'GUARDIAN INBOUND', time: 2.6 };
      this.emit('warning', width / 2, 134);
      return;
    }
    this.banner = { title: 'Fleet ' + (this.wave + 1), caption: 'INTERCEPT FORMATION', time: 1.45 };
    for (let i = 0; i < wave.count; i++) {
      const slot = positionFor(wave.formation, i, wave.count);
      const spec = HOSTILES[wave.type];
      const hp = Math.round((spec.hp + Math.floor(this.level / 4)) * armor);
      this.pending.push({
        type: wave.type, home: slot.x, x: slot.x, y: -34, row: slot.y, r: spec.radius,
        drift: slot.drift, delay: slot.delay, age: 0, hp, maxHp: hp,
        shotIn: 1.75 + (i % 4) * 0.32, color: spec.color,
        supply: wave.supply && i === Math.floor(wave.count / 2),
      });
    }
  }

  plasma() {
    const p = this.player;
    const lanes = p.power === 1 ? [-13, 13] : p.power === 2 ? [-17, 0, 17] : [-23, -9, 9, 23];
    for (const lane of lanes) {
      this.shots.push({
        x: p.x + lane, y: p.y - 12 + Math.abs(lane) * 0.12, r: p.power === 4 ? 5 : 4,
        vx: lane * (p.power > 2 ? 2.1 : 0.7), vy: -645, friendly: true, damage: p.power === 4 ? 2 : 1,
      });
    }
    p.cooldown = p.power > 2 ? 0.16 : 0.20;
    this.emit('plasma', p.x, p.y - 13, { power: p.power });
  }

  hostileShot(x, y, angle, speed, heavy = false) {
    const velocity = (speed + this.level * 7) * MODES[this.mode].shotSpeed;
    this.shots.push({ x, y, vx: Math.sin(angle) * velocity, vy: Math.cos(angle) * velocity, r: heavy ? 7 : 5, heavy });
  }

  enemyFire(enemy) {
    const aim = clamp(Math.atan2(this.player.x - enemy.x, Math.max(35, this.player.y - enemy.y)), -1.02, 1.02);
    if (enemy.type !== 'boss') {
      const spread = enemy.type === 'warden' ? [-0.28, 0, 0.28] : enemy.type === 'striker' ? [-0.14, 0.14] : [0];
      for (const angle of spread) this.hostileShot(enemy.x, enemy.y + 12, aim + angle, 134);
      enemy.shotIn = (HOSTILES[enemy.type].cadence - this.level * 0.06) * MODES[this.mode].enemyFire;
      return;
    }

    const patterns = this.sector.attacks;
    const pattern = patterns[enemy.attack % patterns.length];
    enemy.attack++;
    const fire = (x, angle, speed = 159) => this.hostileShot(x, enemy.y + 25, angle, speed, true);
    switch (pattern) {
      case 'aim':
        for (const offset of [-0.17, 0, 0.17]) fire(enemy.x, aim + offset, 207);
        break;
      case 'curtain': {
        const gap = Math.round(this.player.x / 44);
        for (let i = 0; i < 10; i++) if (Math.abs(i - gap) > 1) fire(18 + i * 44, 0, 173);
        break;
      }
      case 'cross':
        for (let i = 0; i < 5; i++) {
          fire(enemy.x - 39, -0.56 + i * 0.24);
          fire(enemy.x + 39, -0.4 + i * 0.24);
        }
        break;
      case 'spiral': {
        const phase = enemy.attack % 2 ? -0.09 : 0.09;
        for (let i = 0; i < 13; i++) fire(enemy.x, -1.18 + i * 0.19 + phase, 143 + i * 6);
        break;
      }
      case 'fan':
        for (let i = 0; i < 7 + Math.floor(this.level / 3); i++) fire(enemy.x, -0.79 + i * 0.24);
        break;
    }
    enemy.shotIn = (enemy.hp < enemy.maxHp * 0.4 ? 0.92 : 1.46) * MODES[this.mode].enemyFire;
    this.emit('volley', enemy.x, enemy.y + 25);
  }

  destroy(enemy) {
    const boss = enemy.type === 'boss';
    this.kills++;
    this.combo = this.comboTime > 0 ? this.combo + 1 : 1;
    this.comboTime = FLIGHT.comboWindow;
    const points = Math.round((boss ? 1500 : HOSTILES[enemy.type].points) *
      (1 + Math.min(this.combo - 1, 9) * 0.1) * MODES[this.mode].score);
    this.score += points;
    this.emit(boss ? 'boss-down' : 'burst', enemy.x, enemy.y, { color: enemy.color, points, combo: this.combo });
    if (enemy.supply) this.drops.push({ x: enemy.x, y: enemy.y, r: 16, age: 0 });
    if (boss) {
      this.phase = 'victory';
      this.shots.length = 0;
    }
  }

  damage(x, y) {
    if (this.player.immunity > 0) return;
    this.player.hull--;
    this.player.immunity = FLIGHT.immunity;
    this.combo = 0;
    this.comboTime = 0;
    this.emit('damage', x, y, { critical: this.player.hull === 0 });
    if (this.player.hull === 0) this.phase = 'gameover';
  }

  advanceEnemies(dt) {
    this.waveClock += dt;
    while (this.pending.length && this.pending[0].delay <= this.waveClock) {
      this.enemies.push(this.pending.shift());
    }
    for (const enemy of this.enemies) {
      enemy.age += dt;
      if (enemy.type === 'boss') {
        enemy.y = Math.min(156, enemy.y + 125 * dt);
        enemy.x = width / 2 + Math.sin(enemy.age * (0.88 + this.level * 0.045)) * 100;
      } else {
        const spec = HOSTILES[enemy.type];
        enemy.y = Math.min(-34 + enemy.age * spec.speed, enemy.row) + Math.max(0, enemy.age - 9) * 96;
        enemy.x = clamp(enemy.home + Math.sin(enemy.age * 1.5) * enemy.drift, 25, width - 25);
      }
      enemy.shotIn -= dt;
      if (enemy.shotIn <= 0 && enemy.y > 68 && enemy.y < this.player.y - 25) this.enemyFire(enemy);
      if (intersects(enemy, this.player)) this.damage(this.player.x, this.player.y);
    }
  }

  advanceShots(dt) {
    const shots = this.shots;
    this.shots = [];
    for (const shot of shots) {
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      if (shot.x < -24 || shot.x > width + 24 || shot.y < -48 || shot.y > height + 34) continue;
      if (shot.friendly) {
        const hit = this.enemies.find(enemy => enemy.hp > 0 && intersects(shot, enemy));
        if (hit) {
          hit.hp -= shot.damage;
          hit.flash = 0.09;
          if (hit.hp <= 0) this.destroy(hit);
          else this.emit('spark', shot.x, shot.y, { color: hit.color });
          if (this.phase === 'victory') return;
          continue;
        }
      } else if (intersects(shot, this.player)) {
        this.damage(shot.x, shot.y);
        if (this.phase === 'gameover') return;
        continue;
      }
      this.shots.push(shot);
    }
  }

  advanceDrops(dt) {
    this.drops = this.drops.filter(drop => {
      drop.age += dt;
      const p = this.player;
      const distance = Math.hypot(p.x - drop.x, p.y - drop.y);
      if (distance < 125) {
        drop.x += (p.x - drop.x) * Math.min(1, dt * 5.4);
        drop.y += (p.y - drop.y) * Math.min(1, dt * 5.4);
      } else {
        drop.y += 91 * dt;
      }
      if (intersects(drop, p)) {
        const powered = p.power < FLIGHT.maxPower;
        if (powered) p.power++;
        else p.hull = Math.min(FLIGHT.hull, p.hull + 1);
        this.score += 150;
        this.emit('supply', p.x, p.y, { label: powered ? 'PLASMA UP' : 'HULL RECHARGED' });
        return false;
      }
      return drop.y < height + 20;
    });
  }

  step(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    this.tick++;
    this.time += dt;
    this.banner.time -= dt;
    this.comboTime -= dt;
    if (this.comboTime <= 0) this.combo = 0;
    const p = this.player;
    const easing = 1 - Math.exp(-FLIGHT.steering * dt);
    p.bank = clamp((this.target.x - p.x) / 85, -1, 1);
    p.x += (this.target.x - p.x) * easing;
    p.y += (this.target.y - p.y) * easing;
    p.immunity = Math.max(0, p.immunity - dt);
    p.cooldown -= dt;
    if (p.cooldown <= 0) this.plasma();

    if (!this.enemies.length && !this.pending.length) {
      this.deployIn -= dt;
      if (this.deployIn <= 0) this.deploy();
    } else {
      this.deployIn = 1.32;
    }

    for (const enemy of this.enemies) enemy.flash = Math.max(0, (enemy.flash || 0) - dt);
    this.advanceEnemies(dt);
    if (this.phase === 'playing') this.advanceShots(dt);
    this.enemies = this.enemies.filter(enemy => enemy.hp > 0 && enemy.y < height + 70);
    if (this.phase === 'playing') this.advanceDrops(dt);
  }

  drainEvents() {
    return this.events.splice(0);
  }
}
