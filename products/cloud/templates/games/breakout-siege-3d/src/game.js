import { ARENA, PLAYER, ZONES, ENEMIES, WAVES, WEAPONS, UPGRADES, PICKUPS } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const angleTo = (a, b) => Math.atan2(b.x - a.x, b.z - a.z);
const unit = (angle) => ({ x: Math.sin(angle), z: Math.cos(angle) });

function coverHit(from, to, covers) {
  let first = Infinity;
  for (const [x, z, w, d] of covers) {
    let enter = 0;
    let leave = 1;
    for (const [a, b, center, size] of [[from.x, to.x, x, w], [from.z, to.z, z, d]]) {
      const delta = b - a;
      const min = center - size / 2;
      const max = center + size / 2;
      if (Math.abs(delta) < 0.000001) {
        if (a < min || a > max) enter = Infinity;
        continue;
      }
      const t1 = (min - a) / delta;
      const t2 = (max - a) / delta;
      enter = Math.max(enter, Math.min(t1, t2));
      leave = Math.min(leave, Math.max(t1, t2));
    }
    if (enter <= leave) first = Math.min(first, enter);
  }
  return first;
}

function actorHit(from, to, actor) {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const x = from.x - actor.x;
  const z = from.z - actor.z;
  const squaredLength = dx * dx + dz * dz;
  const gap = x * x + z * z - actor.radius * actor.radius;
  if (gap <= 0) return 0;
  if (squaredLength === 0) return Infinity;
  const projection = dx * x + dz * z;
  const discriminant = projection * projection - squaredLength * gap;
  if (discriminant < 0) return Infinity;
  const first = (-projection - Math.sqrt(discriminant)) / squaredLength;
  return first >= 0 && first <= 1 ? first : Infinity;
}

export class SiegeGame {
  constructor() {
    this.state = 'title';
    this.zone = 0;
    this.reset();
  }

  reset() {
    this.wave = 0;
    this.score = 0;
    this.xp = 0;
    this.kills = 0;
    this.time = 0;
    this.id = 0;
    this.player = { x: 0, z: 5, yaw: Math.PI, hp: PLAYER.hp, shield: 0, radius: PLAYER.radius, weapon: 'rifle', dash: 0, invulnerable: 0, moving: 0 };
    this.target = null;
    this.enemies = [];
    this.shots = [];
    this.pickups = [];
    this.turrets = [];
    this.drones = [];
    this.events = [];
    this.upgrades = Object.fromEntries(UPGRADES.map(({ id }) => [id, 0]));
    this.offers = [];
    this.queue = [];
    this.spawnDelay = 0;
    this.fireDelay = 0;
  }

  selectZone(index) {
    if (this.state !== 'title' || !Number.isInteger(index) || !ZONES[index]) return false;
    this.zone = index;
    return true;
  }

  start() {
    this.reset();
    this.beginWave();
    return true;
  }

  title() {
    this.reset();
    this.state = 'title';
    return true;
  }

  beginWave() {
    this.queue = [...WAVES[this.wave].units];
    this.spawnDelay = 0.32;
    this.fireDelay = 0;
    this.player.dash = 0;
    this.player.shield = 35 * this.upgrades.shield;
    this.player.invulnerable = 0;
    this.state = 'playing';
    this.emit('wave', this.player, { name: WAVES[this.wave].name });
  }

  pause() {
    if (this.state !== 'playing') return false;
    this.state = 'paused';
    return true;
  }

  resume() {
    if (this.state !== 'paused') return false;
    this.state = 'playing';
    return true;
  }

  nextLevel(id = this.offers[0]?.id) {
    if (this.state !== 'victory' || !this.offers.some((offer) => offer.id === id)) return false;
    for (const pickup of this.pickups) if (pickup.kind === 'xp') this.collect(pickup, false);
    this.pickups = this.pickups.filter((pickup) => pickup.kind !== 'xp');
    this.upgrades[id]++;
    this.player.hp = Math.min(PLAYER.hp, this.player.hp + 16);
    this.wave++;
    this.beginWave();
    return true;
  }

  stats() {
    return {
      score: this.score, level: this.wave + 1, wave: this.wave + 1, totalWaves: WAVES.length,
      health: this.player.hp, maxHealth: PLAYER.hp, shield: this.player.shield, xp: this.xp,
      kills: this.kills, enemies: this.enemies.length + this.queue.length, zone: this.zone + 1,
      elapsed: Math.floor(this.time), dashCooldown: this.player.dash,
    };
  }

  emit(type, actor, extra = {}) {
    this.events.push({ type, x: actor.x, z: actor.z, ...extra });
  }

  get covers() {
    return ZONES[this.zone].covers;
  }

  blocked(x, z, radius) {
    return this.covers.some(([cx, cz, w, d]) =>
      Math.hypot(Math.max(0, Math.abs(x - cx) - w / 2), Math.max(0, Math.abs(z - cz) - d / 2)) < radius);
  }

  move(actor, x, z) {
    const nextX = clamp(actor.x + x, -ARENA.x + actor.radius, ARENA.x - actor.radius);
    const nextZ = clamp(actor.z + z, -ARENA.z + actor.radius, ARENA.z - actor.radius);
    if (!this.blocked(nextX, actor.z, actor.radius)) actor.x = nextX;
    if (!this.blocked(actor.x, nextZ, actor.radius)) actor.z = nextZ;
  }

  dodge(x, z) {
    const player = this.player;
    if (this.state !== 'playing' || player.dash > 0) return false;
    const length = Math.hypot(x, z);
    const heading = length > 0.1 ? { x: x / length, z: z / length } : unit(player.yaw + Math.PI);
    player.dash = PLAYER.dashCooldown;
    player.dashing = PLAYER.dashTime;
    player.dashHeading = heading;
    player.invulnerable = Math.max(player.invulnerable, PLAYER.dashTime);
    this.emit('dash', player, { yaw: Math.atan2(heading.x, heading.z) });
    return true;
  }

  spawn(type) {
    const sequence = this.id + this.wave;
    const offset = ((sequence * 37) % 11 - 5) * 0.91;
    const entrances = [[offset, -9.8], [-6.45, offset - 1], [6.45, offset + 1], [offset, 9.6]];
    const [x, z] = entrances[type === 'boss' ? 0 : sequence % entrances.length];
    const spec = ENEMIES[type];
    const hp = Math.round(spec.hp * (1 + this.wave * 0.058));
    const enemy = { id: ++this.id, type, x, z, hp, maxHp: hp, radius: spec.radius, yaw: 0, fire: 0.8, arrival: 0.32, flash: 0, moving: 0 };
    this.enemies.push(enemy);
    this.emit('spawn', enemy, { color: spec.color });
    return enemy;
  }

  nearest(source, range) {
    let target = null;
    for (const enemy of this.enemies) {
      const gap = distance(source, enemy);
      if (enemy.hp > 0 && enemy.arrival <= 0 && gap < range && coverHit(source, enemy, this.covers) === Infinity) {
        range = gap;
        target = enemy;
      }
    }
    return target;
  }

  shoot(source, yaw, { damage, speed, range, color, blast = 0 }, hostile = false, playerVolley = false) {
    const direction = unit(yaw);
    this.shots.push({
      id: ++this.id, x: source.x, z: source.z, yaw, color, damage, blast, hostile, remaining: range,
      vx: direction.x * speed, vz: direction.z * speed,
    });
    if (!playerVolley) return;
    const muzzle = { x: source.x + direction.x * 0.63, z: source.z + direction.z * 0.63 };
    this.emit('fire', muzzle, { yaw, color, weapon: source.weapon });
  }

  updatePlayer(dt, input) {
    const player = this.player;
    let { x = 0, z = 0 } = input;
    const length = Math.max(1, Math.hypot(x, z));
    x /= length;
    z /= length;
    player.dash = Math.max(0, player.dash - dt);
    player.invulnerable = Math.max(0, player.invulnerable - dt);
    if (player.dashing > 0) {
      const travel = Math.min(dt, player.dashing) * PLAYER.dashSpeed;
      this.move(player, player.dashHeading.x * travel, player.dashHeading.z * travel);
      player.dashing -= dt;
      player.moving = 1;
    } else {
      this.move(player, x * PLAYER.speed * dt, z * PLAYER.speed * dt);
      player.moving = Math.hypot(x, z);
    }
    const weapon = WEAPONS[player.weapon];
    this.fireDelay = Math.max(0, this.fireDelay - dt);
    this.target = this.nearest(player, weapon.range);
    if (!this.target) {
      if (player.moving > 0 && Math.hypot(x, z) > 0.01) player.yaw = Math.atan2(x, z);
      return;
    }
    player.yaw = angleTo(player, this.target);
    if (this.fireDelay > 0) return;
    this.fireDelay = weapon.interval / (1 + 0.25 * this.upgrades.rapid);
    const pellets = weapon.pellets + this.upgrades.spread * 2;
    const blast = Math.max(weapon.blast || 0, this.upgrades.blast ? 1.4 + this.upgrades.blast * 0.28 : 0);
    this.shoot(player, player.yaw, { ...weapon, blast }, false, true);
    for (let i = 1; i < pellets; i++) {
      const side = i % 2 ? -1 : 1;
      const spread = (weapon.spread || 0.12) * Math.ceil(i / 2);
      this.shoot(player, player.yaw + clamp(side * spread, -0.64, 0.64), { ...weapon, damage: weapon.damage * 0.72, blast });
    }
  }

  updateEnemy(enemy, dt) {
    const player = this.player;
    const spec = ENEMIES[enemy.type];
    enemy.flash = Math.max(0, enemy.flash - dt);
    enemy.arrival -= dt;
    if (enemy.arrival > 0) return;
    const gap = distance(enemy, player);
    enemy.yaw = angleTo(enemy, player);
    enemy.fire -= dt;
    const clear = coverHit(enemy, player, this.covers) === Infinity;
    const advancing = !clear || gap > Math.max(spec.range - 0.7, enemy.radius + player.radius);
    let x = 0;
    let z = 0;
    if (advancing) {
      const forward = unit(enemy.yaw);
      x = forward.x;
      z = forward.z;
      if (!clear && this.blocked(enemy.x + x * 0.8, enemy.z + z * 0.8, enemy.radius)) {
        const side = unit(enemy.yaw + (enemy.id % 2 ? 1 : -1) * Math.PI / 2);
        const open = !this.blocked(enemy.x + side.x * 0.65, enemy.z + side.z * 0.65, enemy.radius);
        x = side.x * (open ? 1 : -1);
        z = side.z * (open ? 1 : -1);
      }
    }
    for (const neighbor of this.enemies) {
      if (neighbor === enemy || neighbor.hp <= 0) continue;
      const separation = distance(enemy, neighbor);
      if (separation > 0.01 && separation < enemy.radius + neighbor.radius) {
        x += (enemy.x - neighbor.x) / separation * 0.65;
        z += (enemy.z - neighbor.z) / separation * 0.65;
      }
    }
    const length = Math.max(1, Math.hypot(x, z));
    this.move(enemy, x / length * spec.speed * dt, z / length * spec.speed * dt);
    enemy.moving = Math.min(1, Math.hypot(x, z));

    if (enemy.fire > 0) return;
    if (gap < enemy.radius + player.radius + 0.13) {
      this.hurt(spec.damage);
      enemy.fire = 0.86;
    } else if (spec.range && clear && gap < spec.range + 0.2) {
      const boss = enemy.type === 'boss';
      const angles = boss ? [-0.32, -0.16, 0, 0.16, 0.32] : enemy.type === 'heavy' ? [-0.12, 0, 0.12] : [0];
      for (const offset of angles) {
        this.shoot(enemy, enemy.yaw + offset, { damage: spec.damage, speed: boss ? 8.1 : 7, range: 16, color: spec.color }, true);
      }
      enemy.fire = boss ? 1.08 : 1.52 + (enemy.id % 5) * 0.12;
      this.emit('enemyFire', enemy, { color: spec.color, yaw: enemy.yaw });
    }
  }

  hurt(amount) {
    const player = this.player;
    if (player.invulnerable > 0 || player.hp <= 0) return;
    const absorbed = Math.min(player.shield, amount);
    player.shield -= absorbed;
    player.hp = Math.max(0, player.hp - (amount - absorbed));
    player.invulnerable = 0.34;
    this.emit('damage', player, { amount, absorbed });
  }

  damage(enemy, shot, amount) {
    if (enemy.hp <= 0) return;
    const shielded = enemy.type === 'shield' && Math.cos(enemy.yaw - shot.yaw) < -0.42;
    const damage = Math.max(1, Math.round(amount * (shielded ? 0.61 : 1)));
    enemy.hp -= damage;
    enemy.flash = 0.11;
    this.emit('hit', enemy, { amount: damage, color: shot.color, shielded });
    if (enemy.hp > 0) return;
    this.kills++;
    this.score += ENEMIES[enemy.type].score;
    this.emit('kill', enemy, { color: ENEMIES[enemy.type].color, boss: enemy.type === 'boss' });
    this.drop('xp', enemy);
    if (enemy.type === 'boss') {
      this.drop('medkit', enemy, 0.77);
      this.drop('plasma', enemy, -0.77);
    } else if (this.kills % 7 === 5) {
      this.drop(this.wave % 2 === 0 ? 'shotgun' : 'plasma', enemy, 0.68);
    } else if (this.kills % 7 === 0) {
      this.drop('turret', enemy, -0.68);
    } else if (this.kills % 7 === 3 || (this.player.hp < 50 && this.kills % 3 === 0)) {
      this.drop('medkit', enemy, 0.68);
    }
  }

  updateShots(dt) {
    this.shots = this.shots.filter((shot) => {
      const speed = Math.hypot(shot.vx, shot.vz);
      const stride = Math.min(dt, shot.remaining / speed);
      const end = { x: shot.x + shot.vx * stride, z: shot.z + shot.vz * stride };
      let first = coverHit(shot, end, this.covers);
      let target = null;
      const candidates = shot.hostile ? [this.player] : this.enemies;
      for (const actor of candidates) {
        if (actor.hp <= 0 || actor.arrival > 0) continue;
        const time = actorHit(shot, end, actor);
        if (time < first) {
          target = actor;
          first = time;
        }
      }
      if (first !== Infinity) {
        shot.x += (end.x - shot.x) * first;
        shot.z += (end.z - shot.z) * first;
        if (target && shot.hostile) this.hurt(shot.damage);
        if (target && !shot.hostile) this.damage(target, shot, shot.damage);
        if (shot.blast) {
          this.emit('blast', shot, { color: shot.color, radius: shot.blast });
          for (const enemy of this.enemies) {
            if (enemy !== target && enemy.arrival <= 0 && distance(shot, enemy) < shot.blast + enemy.radius && coverHit(shot, enemy, this.covers) === Infinity) {
              this.damage(enemy, shot, shot.damage * 0.42);
            }
          }
        } else if (!target) {
          this.emit('spark', shot, { color: shot.color });
        }
        return false;
      }
      Object.assign(shot, end);
      shot.remaining -= stride * speed;
      return shot.remaining > 0.0001 && Math.abs(shot.x) < ARENA.x + 0.7 && Math.abs(shot.z) < ARENA.z + 0.7;
    });
  }

  drop(kind, source, offset = 0) {
    let x = clamp(source.x + offset, -ARENA.x + 0.4, ARENA.x - 0.4);
    if (this.blocked(x, source.z, 0.3)) x = source.x;
    this.pickups.push({ id: ++this.id, kind, x, z: source.z });
  }

  collect(pickup, visible = true) {
    const { kind } = pickup;
    if (kind === 'xp') {
      this.xp += 10;
      this.score += 25;
    } else if (kind === 'medkit') {
      this.player.hp = Math.min(PLAYER.hp, this.player.hp + 32);
    } else if (kind === 'turret') {
      this.turrets.push({ id: ++this.id, x: this.player.x, z: this.player.z, yaw: 0, life: 13, fire: 0 });
    } else {
      this.player.weapon = kind;
    }
    if (visible) this.emit('pickup', this.player, { kind, color: PICKUPS[kind].color, label: kind === 'xp' ? '+10 XP' : PICKUPS[kind].name });
  }

  updateSupport(dt) {
    this.turrets = this.turrets.filter((turret) => (turret.life -= dt) > 0);
    this.drones = Array.from({ length: this.upgrades.drone }, (_, index) => {
      const orbit = this.time * 2.5 + index * Math.PI * 2 / this.upgrades.drone;
      const drone = this.drones[index] || { id: ++this.id, fire: 0 };
      drone.x = this.player.x + Math.sin(orbit) * 1.28;
      drone.z = this.player.z + Math.cos(orbit) * 1.28;
      drone.yaw = orbit + Math.PI / 2;
      if (this.blocked(drone.x, drone.z, 0.19)) {
        drone.x = this.player.x;
        drone.z = this.player.z;
      }
      return drone;
    });
    for (const source of [...this.turrets, ...this.drones]) {
      source.fire -= dt;
      const target = this.nearest(source, 8.5);
      if (!target) continue;
      source.yaw = angleTo(source, target);
      if (source.fire > 0) continue;
      source.fire = source.life ? 0.29 : 0.54;
      this.shoot(source, source.yaw, { damage: source.life ? 15 : 13, speed: 25, range: 9, color: 0x8bfdf2 });
      this.emit('support', source, { color: 0x8bfdf2, yaw: source.yaw });
    }
  }

  finishWave() {
    this.state = 'victory';
    this.target = null;
    this.shots = [];
    const next = (this.wave * 2) % UPGRADES.length;
    if (this.wave + 1 < WAVES.length) {
      this.offers = Array.from({ length: 3 }, (_, i) => UPGRADES[(next + i) % UPGRADES.length]);
    } else {
      for (const pickup of this.pickups) if (pickup.kind === 'xp') this.collect(pickup, false);
      this.pickups = this.pickups.filter((pickup) => pickup.kind !== 'xp');
    }
    this.emit('clear', this.player);
  }

  update(dt, input = {}) {
    if (this.state !== 'playing') return;
    this.time += dt;
    this.spawnDelay -= dt;
    if (this.queue.length && this.spawnDelay <= 0) {
      this.spawn(this.queue.shift());
      this.spawnDelay = Math.max(0.38, ARENA.spawnInterval - this.wave * 0.042);
    }
    this.updatePlayer(dt, input);
    for (const enemy of this.enemies) this.updateEnemy(enemy, dt);
    this.updateSupport(dt);
    this.updateShots(dt);
    this.enemies = this.enemies.filter((enemy) => enemy.hp > 0);
    if (!this.enemies.includes(this.target)) this.target = null;
    if (this.player.hp <= 0) {
      this.state = 'gameover';
      this.target = null;
      this.emit('defeat', this.player);
      return;
    }
    this.pickups = this.pickups.filter((pickup) => {
      const gap = distance(pickup, this.player);
      if (pickup.kind === 'xp' && gap > ARENA.pickupRadius && gap < 2.45 && coverHit(pickup, this.player, this.covers) === Infinity) {
        const direction = unit(angleTo(pickup, this.player));
        pickup.x += direction.x * dt * 5.5;
        pickup.z += direction.z * dt * 5.5;
      }
      if (gap > ARENA.pickupRadius || coverHit(pickup, this.player, this.covers) !== Infinity) return true;
      this.collect(pickup);
      return false;
    });
    if (!this.queue.length && !this.enemies.length) this.finishWave();
  }
}

export function runSelfTests() {
  const tests = [
    ['Zone and restart', (game) => {
      if (!game.selectZone(2) || game.selectZone(3)) return false;
      game.start();
      game.player.hp = 1;
      game.score = 200;
      game.start();
      return game.state === 'playing' && game.stats().zone === 3 && game.player.hp === 100 && game.score === 0;
    }],
    ['Pause and resume', (game) => {
      game.start();
      game.pause();
      const time = game.time;
      game.update(0.03, { x: 1, z: 0 });
      return game.time === time && game.resume() && game.state === 'playing';
    }],
    ['Movement, cover and dodge', (game) => {
      game.start();
      game.player.x = -2.6;
      game.player.z = 5.6;
      game.update(0.03, { x: -1 });
      const stopped = game.player.x === -2.6;
      game.player.x = 0;
      const dodged = game.dodge(1, 0) && !game.dodge(1, 0);
      game.update(0.03);
      return stopped && dodged && game.player.x > 0.4 && game.player.invulnerable > 0;
    }],
    ['Auto-fire, elimination and XP', (game) => {
      game.start();
      game.queue = [];
      const enemy = game.spawn('rusher');
      Object.assign(enemy, { x: 0, z: 4.1, hp: 10, arrival: 0 });
      for (let frame = 0; frame < 30 && game.state === 'playing'; frame++) game.update(0.025);
      return game.kills === 1 && game.xp === 10 && game.score === 100 && game.state === 'victory';
    }],
    ['Hostile shots and defeat', (game) => {
      game.start();
      game.player.hp = 7;
      game.shoot({ x: 0, z: 4 }, 0, { damage: 10, speed: 25, range: 4, color: 0xff0000 }, true);
      for (let frame = 0; frame < 4; frame++) game.update(0.03);
      return game.state === 'gameover' && game.player.hp === 0;
    }],
    ['Upgrade selection and progression', (game) => {
      game.start();
      game.finishWave();
      const hasThree = game.offers.length === 3;
      const declined = !game.nextLevel('invalid');
      return hasThree && declined && game.nextLevel('drone') && game.upgrades.drone === 1 && game.stats().wave === 2;
    }],
    ['Boss and final victory', (game) => {
      game.start();
      game.wave = WAVES.length - 1;
      game.beginWave();
      const hasBoss = game.queue[0] === 'boss';
      const boss = game.spawn('boss');
      game.damage(boss, { yaw: 0, color: 0xffffff }, boss.hp);
      game.finishWave();
      return hasBoss && game.kills === 1 && game.state === 'victory' && !game.nextLevel() && game.score > 1000;
    }],
  ];
  return Object.fromEntries(tests.map(([name, test]) => {
    try {
      const pass = test(new SiegeGame());
      return [name, { pass, detail: pass ? 'Passed with isolated simulation state.' : 'Simulation result differed from the expected outcome.' }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}
