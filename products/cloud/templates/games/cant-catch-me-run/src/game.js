import { CRITTERS, FIELD, GATES, PICKUP_ORDER, PICKUP_SPOTS, RUN, STAGES } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const inside = (body, margin = 0) => {
  body.x = clamp(body.x, FIELD.left + margin, FIELD.right - margin);
  body.y = clamp(body.y, FIELD.top + margin, FIELD.bottom - margin);
};

export class Game {
  constructor() {
    this.reset(0, 'title');
  }

  get stage() { return STAGES[this.level]; }
  get score() { return this.points + Math.floor(this.elapsed * 10); }
  get remaining() { return Math.max(0, this.stage.seconds - this.elapsed); }

  reset(level, mode = 'playing') {
    this.level = Number.isInteger(level) ? clamp(level, 0, STAGES.length - 1) : 0;
    this.mode = mode;
    this.player = { x: 180, y: 354, vx: 0, vy: 0, faceX: 0, faceY: -1, radius: RUN.radius };
    this.aim = null;
    this.axis = { x: 0, y: 0 };
    this.events = [];
    this.chasers = [];
    this.pickups = [];
    this.traps = this.stage.traps.map(([x, y]) => ({ x, y, fuse: 0, cooldown: 0 }));
    this.elapsed = 0;
    this.tick = 0;
    this.points = 0;
    this.coins = 0;
    this.crashes = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.shield = 0;
    this.frost = 0;
    this.grace = 0;
    this.dashTimer = 0;
    this.dashCooldown = 0;
    this.wave = 0;
    this.spawnIn = 0.35;
    this.pickupWave = 0;
    this.pickupIn = 1.4;
  }

  emit(kind, x = this.player.x, y = this.player.y, label = '') {
    this.events.push({ kind, x, y, label });
  }

  drainEvents() {
    return this.events.splice(0);
  }

  steer(x, y) {
    if (Number.isFinite(x) && Number.isFinite(y)) {
      this.aim = { x, y };
      inside(this.aim, this.player.radius);
      return true;
    }
    return false;
  }

  setAxis(x, y) {
    this.axis.x = Number.isFinite(x) ? clamp(x, -1, 1) : 0;
    this.axis.y = Number.isFinite(y) ? clamp(y, -1, 1) : 0;
  }

  direction() {
    const { player, axis, aim } = this;
    const keyboard = Boolean(axis.x || axis.y);
    const x = keyboard ? axis.x : aim ? aim.x - player.x : 0;
    const y = keyboard ? axis.y : aim ? aim.y - player.y : 0;
    const length = Math.hypot(x, y);
    const magnitude = keyboard ? Math.min(1, length) : Math.min(1, length / 21);
    return length > 0.01 ? { x: x / length, y: y / length, magnitude } : { x: 0, y: 0, magnitude: 0 };
  }

  dash() {
    if (this.mode !== 'playing' || this.dashCooldown > 0) return false;
    const direction = this.direction();
    if (direction.magnitude) {
      this.player.faceX = direction.x;
      this.player.faceY = direction.y;
    }
    this.dashTimer = RUN.dashTime;
    this.dashCooldown = RUN.dashCooldown;
    this.emit('dash');
    return true;
  }

  movePlayer(dt) {
    const player = this.player;
    if (this.dashTimer > 0) {
      player.vx = player.faceX * RUN.dashSpeed;
      player.vy = player.faceY * RUN.dashSpeed;
    } else {
      const direction = this.direction();
      const ease = Math.min(1, RUN.acceleration * dt);
      player.vx += (direction.x * direction.magnitude * RUN.speed - player.vx) * ease;
      player.vy += (direction.y * direction.magnitude * RUN.speed - player.vy) * ease;
      if (direction.magnitude > 0.1) {
        player.faceX = direction.x;
        player.faceY = direction.y;
      }
    }
    player.x += player.vx * dt;
    player.y += player.vy * dt;
    inside(player, player.radius);
  }

  spawnChaser() {
    const [gate, kind] = this.stage.waves[this.wave % this.stage.waves.length];
    const [x, y] = GATES[gate];
    this.wave += 1;
    this.chasers.push({
      x, y, kind, radius: CRITTERS[kind].radius, vx: 0, vy: 0,
      angle: Math.atan2(this.player.y - y, this.player.x - x), age: 0, dead: false, cycle: 0,
    });
    this.emit('spawn', x, y);
  }

  moveChasers(dt) {
    const slow = this.frost > 0 ? 0.44 : 1;
    for (const chaser of this.chasers) {
      const kind = CRITTERS[chaser.kind];
      chaser.age += dt;
      if (chaser.age < RUN.spawnGrace) continue;
      chaser.cycle += dt * slow;
      const lead = chaser.kind === 'scout' ? 0.54 : 0;
      const dx = clamp(this.player.x + this.player.vx * lead, FIELD.left, FIELD.right) - chaser.x;
      const dy = clamp(this.player.y + this.player.vy * lead, FIELD.top, FIELD.bottom) - chaser.y;
      const desired = Math.atan2(dy, dx);
      const delta = Math.atan2(Math.sin(desired - chaser.angle), Math.cos(desired - chaser.angle));
      const burst = chaser.kind === 'sprinter' && chaser.cycle % 3 > 2.42;
      const turn = kind.steer * dt * slow * (burst ? 0.42 : 1);
      chaser.angle += clamp(delta, -turn, turn);
      const speed = kind.speed * this.stage.pace * slow * (burst ? 1.46 : 1);
      chaser.vx = Math.cos(chaser.angle) * speed;
      chaser.vy = Math.sin(chaser.angle) * speed;
      chaser.x += chaser.vx * dt;
      chaser.y += chaser.vy * dt;
      inside(chaser);
    }
  }

  dropPickup() {
    const kind = PICKUP_ORDER[this.pickupWave % PICKUP_ORDER.length];
    const start = (this.pickupWave * 3 + this.level * 2) % PICKUP_SPOTS.length;
    for (let offset = 0; offset < PICKUP_SPOTS.length; offset += 1) {
      const [x, y] = PICKUP_SPOTS[(start + offset) % PICKUP_SPOTS.length];
      const point = { x, y };
      if (distance(point, this.player) < 37 || this.pickups.some((pickup) => distance(point, pickup) < 33) ||
          this.traps.some((trap) => distance(point, trap) < 32)) continue;
      this.pickups.push({ ...point, kind, life: kind === 'coin' ? 13 : 10 });
      break;
    }
    this.pickupWave += 1;
  }

  collectPickups(dt) {
    this.pickups = this.pickups.filter((pickup) => {
      pickup.life -= dt;
      if (distance(pickup, this.player) > this.player.radius + 12) return pickup.life > 0;
      if (pickup.kind === 'coin') {
        this.coins += 1;
        this.points += RUN.coinValue;
        this.emit('coin', pickup.x, pickup.y, '+' + RUN.coinValue);
      } else {
        if (pickup.kind === 'shield') this.shield = RUN.shieldTime;
        if (pickup.kind === 'frost') this.frost = RUN.frostTime;
        this.emit(pickup.kind, pickup.x, pickup.y, pickup.kind === 'shield' ? 'BUBBLE SHIELD' : 'CHILL!');
      }
      return false;
    });
  }

  awardCrash(x, y, count, kind = 'crash') {
    this.combo = this.comboTimer > 0 ? Math.min(5, this.combo + 1) : 1;
    this.comboTimer = RUN.comboTime;
    const award = RUN.crashValue * count * this.combo;
    this.crashes += count;
    this.points += award;
    this.emit(kind, x, y, this.combo > 1 ? '×' + this.combo + '  +' + award : '+' + award);
  }

  active(chaser) { return !chaser.dead && chaser.age >= RUN.spawnGrace; }

  updateTraps(dt) {
    for (const trap of this.traps) {
      trap.cooldown = Math.max(0, trap.cooldown - dt);
      if (trap.fuse > 0) {
        trap.fuse -= dt;
        if (trap.fuse > 0) continue;
        trap.fuse = 0;
        trap.cooldown = RUN.trapCooldown;
        let caught = 0;
        for (const chaser of this.chasers) {
          if (this.active(chaser) && distance(trap, chaser) <= RUN.trapRadius) {
            chaser.dead = true;
            caught += 1;
          }
        }
        if (caught) this.awardCrash(trap.x, trap.y, caught, 'trap');
        else this.emit('trap', trap.x, trap.y);
      } else if (trap.cooldown === 0 && distance(trap, this.player) < this.player.radius + 15) {
        trap.fuse = RUN.trapFuse;
        this.emit('arm', trap.x, trap.y);
      }
    }
  }

  resolveContacts() {
    for (let index = 0; index < this.chasers.length; index += 1) {
      const a = this.chasers[index];
      if (!this.active(a)) continue;
      for (let next = index + 1; next < this.chasers.length; next += 1) {
        const b = this.chasers[next];
        if (!this.active(b) || distance(a, b) >= a.radius + b.radius - 3) continue;
        a.dead = b.dead = true;
        this.awardCrash((a.x + b.x) / 2, (a.y + b.y) / 2, 2);
        break;
      }
    }
    for (const chaser of this.chasers) {
      if (!this.active(chaser) || distance(chaser, this.player) >= chaser.radius + this.player.radius - 3) continue;
      if (this.dashTimer > 0 || this.grace > 0) continue;
      if (this.shield > 0) {
        this.shield = 0;
        this.grace = 0.75;
        chaser.dead = true;
        this.awardCrash(chaser.x, chaser.y, 1, 'block');
        continue;
      }
      this.mode = 'gameover';
      this.emit('loss');
      break;
    }
    this.chasers = this.chasers.filter((chaser) => !chaser.dead);
  }

  step(dt) {
    if (this.mode !== 'playing') return;
    this.tick += 1;
    this.elapsed = Math.min(this.stage.seconds, this.elapsed + dt);
    this.dashTimer = Math.max(0, this.dashTimer - dt);
    this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    this.shield = Math.max(0, this.shield - dt);
    this.frost = Math.max(0, this.frost - dt);
    this.grace = Math.max(0, this.grace - dt);
    this.comboTimer = Math.max(0, this.comboTimer - dt);
    this.spawnIn -= dt;
    this.pickupIn -= dt;

    if (this.spawnIn <= 0 && this.chasers.length < this.stage.cap) {
      this.spawnChaser();
      this.spawnIn = this.stage.gap;
    }
    if (this.pickupIn <= 0) {
      this.dropPickup();
      this.pickupIn = RUN.pickupPeriod;
    }
    this.movePlayer(dt);
    this.moveChasers(dt);
    this.collectPickups(dt);
    this.updateTraps(dt);
    this.resolveContacts();
    if (this.mode === 'playing' && this.remaining <= 0.000001) {
      this.elapsed = this.stage.seconds;
      this.points += RUN.clearBonus;
      this.mode = 'victory';
      this.emit('win');
    }
  }
}
