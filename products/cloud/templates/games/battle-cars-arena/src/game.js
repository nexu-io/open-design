import { ARENA, HEIGHT, MODES, PALETTE, RIGS, STAGES, TUNING, UPGRADES, WIDTH } from './config.js';

export const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const DIST = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const TURN = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

function constrain(car) {
  const { left, right, top, bottom, corner } = ARENA;
  const x = clamp(car.x, left + corner, right - corner);
  const y = clamp(car.y, top + corner, bottom - corner);
  const dx = car.x - x;
  const dy = car.y - y;
  const length = Math.hypot(dx, dy);
  const limit = corner - car.radius;
  if (length <= limit) return;
  car.x = x + dx * limit / length;
  car.y = y + dy * limit / length;
  const outward = (car.vx * dx + car.vy * dy) / length;
  if (outward > 0) {
    car.vx -= outward * dx / length * 1.3;
    car.vy -= outward * dy / length * 1.3;
  }
}

function rig(x, y, angle, spec) {
  return { x, y, angle, aim: angle, vx: 0, vy: 0, cooldown: 0, hit: 0, stun: 0, impact: 0, ...spec };
}

export class Game {
  constructor({ onEvent = () => {} } = {}) {
    this.onEvent = onEvent;
    this.state = 'title';
    this.selected = 1;
    this.mode = 'circuit';
    this.reset();
  }

  reset() {
    this.entryLevel = this.selected;
    this.level = this.selected;
    this.score = 0;
    this.wrecks = 0;
    this.scrap = TUNING.startingScrap;
    this.upgrades = { armor: 0, turrets: 0, saw: 0, rockets: 0 };
    this.player = rig(WIDTH / 2, HEIGHT * 0.69, -Math.PI / 2, {
      hp: TUNING.hp, maxHp: TUNING.hp, radius: 16, color: PALETTE.player,
    });
    this.beginWave();
  }

  beginWave() {
    this.enemies = [];
    this.shots = [];
    this.loot = [];
    this.group = 0;
    this.delay = 0.7;
    this.announce = 1.75;
    this.boost = 0;
    this.boostCharge = 0;
    this.rocketCharge = 0;
    this.player.cooldown = 0;
    this.player.hit = 0;
    this.player.stun = 0;
    this.player.impact = 0;
    this.player.x = WIDTH / 2;
    this.player.y = HEIGHT * 0.69;
    this.player.angle = this.player.aim = -Math.PI / 2;
    this.player.vx = this.player.vy = 0;
  }

  action(action) {
    switch (action) {
      case 'start':
      case 'restart':
        if (action === 'start' && this.state !== 'title') return false;
        if (action === 'restart' && this.state !== 'title') this.selected = this.entryLevel;
        this.reset();
        this.state = 'playing';
        this.onEvent('start', this.player);
        return true;
      case 'title':
        this.state = 'title';
        return true;
      case 'pause':
        if (this.state !== 'playing') return false;
        this.state = 'paused';
        return true;
      case 'resume':
        if (this.state !== 'paused') return false;
        this.state = 'playing';
        return true;
      case 'next_level':
        if (this.state !== 'victory' || this.level >= STAGES.length) return false;
        this.level++;
        this.player.hp = Math.min(this.player.maxHp, this.player.hp + 26);
        this.beginWave();
        this.state = 'playing';
        this.onEvent('start', this.player);
        return true;
      case 'boost':
        if (this.state !== 'playing' || this.boostCharge > 0) return false;
        this.boost = TUNING.boostTime;
        this.boostCharge = TUNING.boostCooldown;
        this.onEvent('boost', this.player);
        return true;
      case 'fire':
      case 'rocket':
        if (this.state !== 'playing' || this.rocketCharge > 0) return false;
        this.launchRocket();
        return true;
      default:
        return false;
    }
  }

  upgrade(key) {
    const spec = UPGRADES[key];
    if (this.state !== 'victory' || this.level === STAGES.length || !Object.hasOwn(this.upgrades, key)) return false;
    const rank = this.upgrades[key];
    const cost = spec.cost + rank * 2;
    if (rank >= TUNING.maxUpgrade || this.scrap < cost) return false;
    this.scrap -= cost;
    this.upgrades[key]++;
    if (key === 'armor') {
      this.player.maxHp += 27;
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 42);
    }
    this.onEvent('upgrade', this.player);
    return true;
  }

  spawnGroup() {
    const group = STAGES[this.level - 1].groups[this.group++];
    const lanes = [[200, 151], [112, 203], [288, 205]];
    group.forEach((kind, index) => {
      const [x, y] = lanes[index];
      const spec = RIGS[kind];
      const hp = Math.round(spec.hp * (1 + (this.level - 1) * 0.055) * MODES[this.mode].enemyHp);
      const car = rig(x, y, Math.PI / 2, { ...spec, kind, hp, maxHp: hp, cooldown: 0.5 + index * 0.35 });
      this.enemies.push(car);
      this.onEvent('spawn', car);
    });
  }

  steer(car, angle, speed, dt, traction) {
    car.angle += TURN(car.angle, angle) * Math.min(1, dt * 9);
    const blend = 1 - Math.exp(-traction * dt);
    car.vx += (Math.cos(car.angle) * speed - car.vx) * blend;
    car.vy += (Math.sin(car.angle) * speed - car.vy) * blend;
    car.x += car.vx * dt;
    car.y += car.vy * dt;
    constrain(car);
    car.cooldown -= dt;
    car.hit = Math.max(0, car.hit - dt);
    car.stun = Math.max(0, car.stun - dt);
    car.impact = Math.max(0, car.impact - dt);
  }

  closestEnemy(car) {
    return this.enemies.reduce((best, rival) => {
      if (rival.hp <= 0) return best;
      return !best || DIST(car, rival) < DIST(car, best) ? rival : best;
    }, null);
  }

  shoot(car, angle, { hostile = false, rocket = false, offset = 0 } = {}) {
    const speed = rocket ? 365 : hostile ? 247 : 480;
    const x = car.x + Math.cos(angle) * 18 - Math.sin(angle) * offset;
    const y = car.y + Math.sin(angle) * 18 + Math.cos(angle) * offset;
    this.shots.push({
      x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      damage: hostile ? (car.kind === 'monster' ? 15 : 10) * MODES[this.mode].enemyDamage : 13 + this.upgrades.turrets * 2,
      rocket, hostile, life: rocket ? 0.86 : 0.95,
    });
    if (!offset || offset < 0) this.onEvent(rocket ? 'rocket' : hostile ? 'enemyFire' : 'fire', { x, y, angle });
  }

  launchRocket() {
    const p = this.player;
    const target = this.closestEnemy(p);
    const angle = target ? Math.atan2(target.y - p.y, target.x - p.x) : p.angle;
    p.aim = angle;
    this.shoot(p, angle, { rocket: true });
    if (this.upgrades.rockets >= 2) this.shoot(p, angle + 0.17, { rocket: true, offset: 7 });
    this.rocketCharge = TUNING.rocketCooldown - this.upgrades.rockets * 0.55;
  }

  damage(car, amount, flicker = true) {
    if (car.hp <= 0) return;
    car.hp = Math.max(0, car.hp - amount);
    if (flicker) car.hit = car === this.player ? 0.24 : 0.12;
    this.onEvent(car === this.player ? 'hurt' : 'hit', car, Math.round(amount));
    if (car.hp > 0) return;
    this.onEvent('wreck', car);
    if (car === this.player) return;
    this.wrecks++;
    this.score += car.kind === 'monster' ? 650 : car.kind === 'bruiser' ? 220 : 125;
    this.loot.push({ x: car.x, y: car.y, value: car.kind === 'monster' ? 4 : car.kind === 'bruiser' ? 2 : 1 });
  }

  collide(a, b, playerContact = false) {
    const distance = DIST(a, b);
    const overlap = a.radius + b.radius - distance;
    if (overlap <= 0) return;
    const nx = distance ? (b.x - a.x) / distance : 1;
    const ny = distance ? (b.y - a.y) / distance : 0;
    a.x -= nx * overlap * 0.54;
    a.y -= ny * overlap * 0.54;
    b.x += nx * overlap * 0.46;
    b.y += ny * overlap * 0.46;
    const impact = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
    if (impact <= 0) return;
    const impulse = impact * 0.64;
    a.vx -= nx * impulse;
    a.vy -= ny * impulse;
    b.vx += nx * impulse;
    b.vy += ny * impulse;
    if (!playerContact || impact < 45 || b.impact > 0) return;
    b.impact = 0.25;
    const boosted = this.boost > 0;
    this.damage(b, impact * (boosted ? 0.22 : 0.067) + this.upgrades.saw * 8);
    if (boosted) {
      b.stun = b.kind === 'monster' ? 0.24 : 0.55;
      this.onEvent('slam', b);
      for (const rival of this.enemies) {
        if (rival === b || rival.hp <= 0) continue;
        const distance = DIST(b, rival);
        if (distance <= 0 || distance >= TUNING.shockRadius) continue;
        const falloff = 1 - distance / TUNING.shockRadius;
        rival.vx += (rival.x - b.x) / distance * falloff * 155;
        rival.vy += (rival.y - b.y) / distance * falloff * 155;
        rival.stun = Math.max(rival.stun, falloff * 0.45);
        this.damage(rival, (16 + this.upgrades.saw * 4) * falloff);
      }
    } else if (a.hit <= 0) {
      this.damage(a, b.damage * MODES[this.mode].enemyDamage);
      this.onEvent('ram', b);
    }
  }

  updateShots(dt) {
    for (const shot of this.shots) {
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      shot.life -= dt;
      const outside = shot.x < ARENA.left || shot.x > ARENA.right || shot.y < ARENA.top || shot.y > ARENA.bottom;
      const targets = shot.hostile ? [this.player] : this.enemies;
      const target = targets.find(car => car.hp > 0 && DIST(shot, car) <= car.radius + (shot.rocket ? 6 : 3));
      if (shot.rocket && (outside || target || shot.life <= 0)) {
        this.onEvent('blast', shot);
        const radius = 64 + this.upgrades.rockets * 9;
        for (const enemy of this.enemies) {
          const distance = DIST(shot, enemy);
          if (distance > radius) continue;
          this.damage(enemy, (53 + this.upgrades.rockets * 15) * (1 - 0.54 * distance / radius));
          enemy.stun = 0.23;
        }
      } else if (target && (!shot.hostile || target.hit <= 0)) {
        this.damage(target, shot.damage);
      }
      if (outside || target) shot.life = 0;
    }
    this.shots = this.shots.filter(shot => shot.life > 0);
  }

  collect(item) {
    this.scrap += item.value;
    this.score += item.value * 20;
    this.onEvent('scrap', item, item.value);
  }

  update(dt, input = { x: 0, y: 0 }) {
    if (this.state !== 'playing') return;
    const p = this.player;
    this.announce = Math.max(0, this.announce - dt);
    this.boost = Math.max(0, this.boost - dt);
    this.boostCharge = Math.max(0, this.boostCharge - dt);
    this.rocketCharge = Math.max(0, this.rocketCharge - dt);
    const move = Math.min(1, Math.hypot(input.x, input.y));
    this.steer(p, move > 0.06 ? Math.atan2(input.y, input.x) : p.angle,
      this.boost > 0 ? TUNING.boostSpeed : TUNING.driveSpeed * move, dt, this.boost > 0 ? 8 : 5);

    const target = this.closestEnemy(p);
    p.aim = target ? Math.atan2(target.y - p.y, target.x - p.x) : p.angle;
    if (target && p.cooldown <= 0 && DIST(p, target) < 365) {
      const rank = this.upgrades.turrets;
      if (rank) {
        this.shoot(p, p.aim, { offset: -6 });
        this.shoot(p, p.aim, { offset: 6 });
      } else this.shoot(p, p.aim);
      p.cooldown = TUNING.cannonDelay - rank * 0.045;
    }

    for (const e of this.enemies) {
      const angle = Math.atan2(p.y - e.y, p.x - e.x);
      const distance = DIST(p, e);
      const approach = e.kind === 'gunner' && distance < 164 ? angle + (distance < 105 ? 2.2 : 1.3) : angle;
      this.steer(e, e.stun > 0 ? e.angle + 2.3 : approach, e.stun > 0 ? e.speed * 0.2 : e.speed, dt, 4.1);
      e.aim = angle;
      if (e.fire && e.cooldown <= 0 && distance < 320) {
        this.shoot(e, angle, { hostile: true });
        e.cooldown = e.fire;
      }
    }
    for (let i = 0; i < this.enemies.length; i++) {
      const enemy = this.enemies[i];
      if (enemy.hp <= 0) continue;
      this.collide(p, enemy, true);
      for (let j = i + 1; j < this.enemies.length; j++) this.collide(enemy, this.enemies[j]);
      constrain(enemy);
    }
    constrain(p);
    this.updateShots(dt);
    this.enemies = this.enemies.filter(enemy => enemy.hp > 0);
    this.loot = this.loot.filter(item => {
      const distance = DIST(p, item);
      if (distance < 58 && distance > 0) {
        const pull = Math.min(1, dt * 8);
        item.x += (p.x - item.x) * pull;
        item.y += (p.y - item.y) * pull;
      }
      if (distance > 23) return true;
      this.collect(item);
      return false;
    });

    const groups = STAGES[this.level - 1].groups;
    if (p.hp <= 0) {
      this.state = 'gameover';
      this.onEvent('loss', p);
    } else if (this.enemies.length === 0) {
      this.delay -= dt;
      if (this.delay > 0) return;
      if (this.group < groups.length) {
        this.spawnGroup();
        this.delay = 0.85;
      } else {
        for (const item of this.loot) this.collect(item);
        this.loot = [];
        this.score += this.level * 100;
        this.state = 'victory';
        this.onEvent('win', p);
      }
    }
  }

  stats() {
    return {
      score: this.score, level: this.level, health: this.player.hp, maxHealth: this.player.maxHp,
      scrap: this.scrap, wrecks: this.wrecks, enemies: this.enemies.length,
      x: this.player.x, y: this.player.y,
      boost: this.boostCharge, rocket: this.rocketCharge,
    };
  }
}
