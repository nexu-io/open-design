import { ARMOR, FIELD, LEVELS, PLAYER } from './config.js';

const TAU = Math.PI * 2;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const bearing = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const approachAngle = (from, to, max) => from + clamp(
  ((to - from + Math.PI) % TAU + TAU) % TAU - Math.PI, -max, max,
);

function slabs(from, to, left, top, right, bottom) {
  let entry = 0;
  let exit = 1;
  for (const [origin, delta, min, max] of [
    [from.x, to.x - from.x, left, right], [from.y, to.y - from.y, top, bottom],
  ]) {
    if (Math.abs(delta) < .0001) {
      if (origin < min || origin > max) return Infinity;
      continue;
    }
    const a = (min - origin) / delta;
    const b = (max - origin) / delta;
    entry = Math.max(entry, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
    if (entry > exit) return Infinity;
  }
  return entry;
}

function wallHit(from, to, wall, margin = 0) {
  return slabs(from, to, wall.x - wall.w / 2 - margin, wall.y - wall.h / 2 - margin,
    wall.x + wall.w / 2 + margin, wall.y + wall.h / 2 + margin);
}

function circleHit(from, to, actor, margin) {
  const x = from.x - actor.x;
  const y = from.y - actor.y;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const c = x * x + y * y - (actor.radius + margin) ** 2;
  if (c <= 0) return 0;
  const a = dx * dx + dy * dy;
  const b = x * dx + y * dy;
  const discriminant = b * b - a * c;
  if (a === 0 || discriminant < 0) return Infinity;
  const entry = (-b - Math.sqrt(discriminant)) / a;
  return entry >= 0 && entry <= 1 ? entry : Infinity;
}

export class Game {
  constructor(level = 0) {
    this.tick = 0;
    this.load(level);
  }

  load(level, playing = false, score = 0) {
    this.level = level;
    this.sector = LEVELS[level];
    this.phase = playing ? 'playing' : 'ready';
    this.time = 0;
    this.wave = 0;
    this.waveDelay = 0;
    this.score = score;
    this.kills = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.input = { x: 0, y: 0 };
    this.player = {
      ...PLAYER, maxHp: PLAYER.hp, vx: 0, vy: 0, hull: -Math.PI / 2, aim: -Math.PI / 2,
      cooldown: .22, shield: 0, recoil: 0, twin: false,
    };
    this.cover = this.sector.cover.map(([x, y, w, h, hp]) => ({ x, y, w, h, hp, maxHp: hp }));
    this.shots = [];
    this.mortars = [];
    this.pickups = [];
    this.events = [];
    this.spawn();
  }

  spawn() {
    this.enemies = this.sector.waves[this.wave].map(([type, x, y], i) => ({
      ...ARMOR[type], type, x, y, maxHp: ARMOR[type].hp, hull: Math.PI / 2, aim: Math.PI / 2,
      cooldown: .95 + i * .24, recoil: 0, flash: 0, side: i % 2 ? -1 : 1,
    }));
    if (this.phase === 'playing') {
      this.emit('wave', { x: 195, y: 120, text: `WAVE ${this.wave + 1} / ${this.sector.waves.length}` });
    }
  }

  emit(type, data) {
    this.events.push({ type, ...data });
  }

  drainEvents() {
    return this.events.splice(0);
  }

  command(type, data = {}) {
    switch (type) {
      case 'select_level':
        if (this.phase !== 'playing' && this.phase !== 'paused' &&
            Number.isInteger(data.level) && LEVELS[data.level]) {
          this.load(data.level);
          return true;
        }
        break;
      case 'start':
        if (this.phase === 'ready') {
          this.load(this.level, true);
          return true;
        }
        break;
      case 'restart':
        this.load(this.level, true);
        return true;
      case 'menu':
        this.load(this.level);
        return true;
      case 'pause':
        if (this.phase === 'playing') {
          this.phase = 'paused';
          this.input = { x: 0, y: 0 };
          return true;
        }
        break;
      case 'resume':
        if (this.phase === 'paused') {
          this.phase = 'playing';
          return true;
        }
        break;
      case 'next_level':
        if (this.phase === 'win' && this.level + 1 < LEVELS.length) {
          this.load(this.level + 1, true, this.score);
          return true;
        }
        break;
      case 'stop':
      case 'move':
        if (this.phase === 'playing') {
          const x = type === 'move' && Number.isFinite(data.x) ? clamp(data.x, -1, 1) : 0;
          const y = type === 'move' && Number.isFinite(data.y ?? data.z) ? clamp(data.y ?? data.z, -1, 1) : 0;
          const scale = Math.max(1, Math.hypot(x, y));
          this.input = { x: x / scale, y: y / scale };
          return true;
        }
        break;
    }
    return false;
  }

  move(actor, dx, dy) {
    const { radius } = actor;
    const blocked = (point) => this.cover.some((wall) => wallHit(point, point, wall, radius) === 0);
    const x = clamp(actor.x + dx, FIELD.left + radius, FIELD.right - radius);
    const y = clamp(actor.y + dy, FIELD.top + radius, FIELD.bottom - radius);
    if (!blocked({ x, y: actor.y })) actor.x = x;
    if (!blocked({ x: actor.x, y })) actor.y = y;
  }

  fire(actor, friendly, offsets = [0]) {
    const { x, y, aim: angle, radius } = actor;
    const speed = friendly ? 455 : 172 + this.level * 6;
    const forwardX = Math.cos(angle);
    const forwardY = Math.sin(angle);
    for (const offset of offsets) {
      this.shots.push({
        x: x - forwardY * offset, y: y + forwardX * offset,
        vx: forwardX * speed, vy: forwardY * speed, friendly, ttl: 1.9 + (friendly ? 0 : .85),
      });
    }
    actor.recoil = 1;
    this.emit(friendly ? 'cannon' : 'enemyShot', {
      x: x + forwardX * (radius + 9), y: y + forwardY * (radius + 9), angle, twin: offsets.length === 2,
    });
  }

  updatePlayer(dt) {
    const p = this.player;
    const blend = 1 - Math.exp(-PLAYER.grip * dt);
    p.vx += (this.input.x * PLAYER.speed - p.vx) * blend;
    p.vy += (this.input.y * PLAYER.speed - p.vy) * blend;
    p.recoil = Math.max(0, p.recoil - dt * 7);
    p.shield = Math.max(0, p.shield - dt);
    this.move(p, p.vx * dt, p.vy * dt);
    if (Math.hypot(p.vx, p.vy) > 12) p.hull = approachAngle(p.hull, Math.atan2(p.vy, p.vx), dt * 8);

    let target;
    let priority = Infinity;
    for (const enemy of this.enemies) {
      const d = distance(p, enemy);
      if (d > 510) continue;
      const blocked = this.cover.some((wall) => wallHit(p, enemy, wall) < Infinity);
      const cost = d + (blocked ? 550 : 0);
      if (cost < priority) {
        priority = cost;
        target = enemy;
      }
    }
    p.cooldown -= dt;
    if (!target) return;
    const angle = bearing(p, target);
    p.aim = approachAngle(p.aim, angle, dt * 10);
    if (p.cooldown <= 0 && Math.abs(approachAngle(p.aim, angle, Math.PI) - p.aim) < .055) {
      this.fire(p, true, p.twin ? [-5, 5] : [0]);
      p.cooldown = p.twin ? .36 : PLAYER.reload;
    }
  }

  updateEnemies(dt) {
    const p = this.player;
    for (const enemy of this.enemies) {
      const d = distance(enemy, p);
      const angle = bearing(enemy, p);
      enemy.aim = approachAngle(enemy.aim, angle, dt * 4);
      enemy.recoil = Math.max(0, enemy.recoil - dt * 6);
      enemy.flash = Math.max(0, enemy.flash - dt);
      if (enemy.speed) {
        const steer = angle + enemy.side * (d > enemy.range * .78 ? .19 : Math.PI / 2);
        const x = enemy.x;
        const y = enemy.y;
        this.move(enemy, Math.cos(steer) * enemy.speed * dt, Math.sin(steer) * enemy.speed * dt);
        if (Math.hypot(enemy.x - x, enemy.y - y) > .01) {
          enemy.hull = approachAngle(enemy.hull, Math.atan2(enemy.y - y, enemy.x - x), dt * 4);
        }
      }
      for (const other of this.enemies) {
        if (other === enemy) break;
        if (distance(enemy, other) < enemy.radius + other.radius + 4) {
          const away = bearing(other, enemy);
          this.move(enemy, Math.cos(away) * dt * 48, Math.sin(away) * dt * 48);
          this.move(other, -Math.cos(away) * dt * 48, -Math.sin(away) * dt * 48);
        }
      }
      if (d < enemy.radius + p.radius) {
        this.hurtPlayer();
        this.move(p, Math.cos(angle) * dt * 130, Math.sin(angle) * dt * 130);
      }
      enemy.cooldown -= dt;
      if (enemy.cooldown > 0 || d > enemy.range ||
          Math.abs(approachAngle(enemy.aim, angle, Math.PI) - enemy.aim) > .12) continue;
      if (enemy.type === 'mortar') {
        const x = clamp(p.x + p.vx * .17, FIELD.left + 15, FIELD.right - 15);
        const y = clamp(p.y + p.vy * .17, FIELD.top + 15, FIELD.bottom - 15);
        this.mortars.push({ x, y, fromX: enemy.x, fromY: enemy.y, radius: 43, duration: 1.17, time: 0 });
        this.emit('warning', { x, y });
        enemy.recoil = 1;
      } else {
        this.fire(enemy, false, enemy.type === 'heavy' ? [-6, 6] : [0]);
      }
      enemy.cooldown = enemy.reload * (1 - this.level * .027);
    }
  }

  hurtPlayer() {
    const p = this.player;
    if (p.shield > 0 || p.hp <= 0) return;
    p.hp -= 1;
    p.shield = .88;
    this.combo = 0;
    this.comboTime = 0;
    this.emit('hurt', { x: p.x, y: p.y });
  }

  hitWall(wall, damage, x, y) {
    if (wall.hp <= 0) return;
    wall.hp -= damage;
    this.emit(wall.hp > 0 ? 'chip' : 'debris', { x, y });
    if (wall.hp <= 0) this.score += 25;
  }

  hitEnemy(enemy) {
    enemy.hp -= 1;
    enemy.flash = .12;
    this.emit('chip', { x: enemy.x, y: enemy.y, metal: true });
    if (enemy.hp > 0) return;
    this.kills += 1;
    this.combo = Math.min(this.combo + 1, 5);
    this.comboTime = 3.2;
    const value = enemy.value * this.combo;
    this.score += value;
    this.emit('destroy', { x: enemy.x, y: enemy.y, text: `+${value}${this.combo > 1 ? `  ×${this.combo}` : ''}` });
    if (this.kills === 2 && !this.player.twin) {
      this.pickups.push({ kind: 'twin', x: enemy.x, y: enemy.y });
    } else if (this.kills % 4 === 0) {
      this.pickups.push({ kind: 'repair', x: enemy.x, y: enemy.y });
    }
  }

  updateShots(dt) {
    this.shots = this.shots.filter((shot) => {
      const next = { x: shot.x + shot.vx * dt, y: shot.y + shot.vy * dt };
      let first = Infinity;
      let wallHitFirst;
      let actorHitFirst;
      for (const wall of this.cover) {
        if (wall.hp <= 0) continue;
        const entry = wallHit(shot, next, wall, 2);
        if (entry >= first) continue;
        first = entry;
        wallHitFirst = wall;
      }
      for (const actor of shot.friendly ? this.enemies : [this.player]) {
        if (actor.hp <= 0) continue;
        const entry = circleHit(shot, next, actor, 2);
        if (entry >= first) continue;
        first = entry;
        actorHitFirst = actor;
      }
      if (actorHitFirst) {
        if (shot.friendly) this.hitEnemy(actorHitFirst);
        else this.hurtPlayer();
        return false;
      }
      if (wallHitFirst) {
        this.hitWall(wallHitFirst, 1, shot.x + (next.x - shot.x) * first, shot.y + (next.y - shot.y) * first);
        return false;
      }
      Object.assign(shot, next);
      shot.ttl -= dt;
      return shot.ttl > 0 && shot.x > 0 && shot.x < FIELD.width && shot.y > 70 && shot.y < 646;
    });
  }

  updateMortars(dt) {
    this.mortars = this.mortars.filter((mortar) => {
      mortar.time += dt;
      if (mortar.time < mortar.duration) return true;
      const { x, y, radius } = mortar;
      this.emit('blast', { x, y });
      if (distance(mortar, this.player) < radius + this.player.radius * .6) this.hurtPlayer();
      for (const wall of this.cover) {
        const closest = { x: clamp(x, wall.x - wall.w / 2, wall.x + wall.w / 2),
          y: clamp(y, wall.y - wall.h / 2, wall.y + wall.h / 2) };
        if (distance(mortar, closest) < radius) this.hitWall(wall, 2, closest.x, closest.y);
      }
      return false;
    });
  }

  step(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    this.tick += 1;
    this.time += dt;
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (this.comboTime === 0) this.combo = 0;
    this.updatePlayer(dt);
    this.updateEnemies(dt);
    this.updateShots(dt);
    this.updateMortars(dt);
    this.enemies = this.enemies.filter((enemy) => enemy.hp > 0);
    this.cover = this.cover.filter((wall) => wall.hp > 0);
    this.pickups = this.pickups.filter((pickup) => {
      const p = this.player;
      if (p.hp <= 0 || distance(pickup, p) > 31 || (pickup.kind === 'repair' && p.hp === p.maxHp)) return true;
      const twin = pickup.kind === 'twin';
      const restored = Math.min(2, p.maxHp - p.hp);
      if (twin) {
        p.twin = true;
        this.score += 100;
      } else p.hp += restored;
      this.emit('upgrade', { x: p.x, y: p.y, text: twin ? 'TWIN CANNONS' : `ARMOR +${restored}` });
      return false;
    });
    if (this.player.hp <= 0) {
      this.phase = 'loss';
      this.emit('loss', this.player);
    } else if (this.enemies.length === 0 && this.mortars.length === 0) {
      this.waveDelay += dt;
      if (this.waveDelay < 1.35) return;
      if (this.wave + 1 === this.sector.waves.length) {
        this.score += this.player.hp * 100;
        this.phase = 'win';
        this.emit('win', this.player);
      } else {
        this.wave += 1;
        this.waveDelay = 0;
        this.spawn();
      }
    }
  }

  state() {
    const { x, y } = this.player;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x, z: y } },
      phase: this.phase,
      result: this.phase === 'win' || this.phase === 'loss' ? this.phase : null,
    };
  }

  stats() {
    return {
      tick: this.tick, score: this.score, level: this.level + 1, wave: this.wave + 1,
      waves: this.sector.waves.length, health: this.player.hp, maxHealth: this.player.maxHp,
      kills: this.kills, enemies: this.enemies.length, combo: this.combo, cannons: this.player.twin ? 2 : 1,
      elapsed: this.time,
    };
  }
}

export function runSelfTests() {
  const results = {};
  const check = (name, detail, evaluate) => {
    try {
      results[name] = { pass: Boolean(evaluate(new Game())), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  };
  check('clock', 'Only a playing simulation step advances tick.', (game) => {
    game.step(.02);
    game.command('start');
    game.stats();
    game.step(.02);
    game.command('pause');
    game.step(.02);
    game.stats();
    return game.stats().tick === 1 && game.state().phase === 'paused';
  });
  check('drift', 'Movement reaches the bridge and remains bounded by the arena.', (game) => {
    game.command('start');
    game.enemies = [];
    game.command('move', { x: 1 });
    for (let i = 0; i < 52; i++) game.step(.025);
    return game.state().players['player-1'].x === FIELD.right - PLAYER.radius && game.player.vx > 0;
  });
  check('cover', 'A fast shell hits nearer cover before armor and can destroy the cover.', (game) => {
    const wall = { x: 195, y: 360, w: 52, h: 20, hp: 1 };
    const enemy = { ...game.enemies[0], x: 195, y: 290 };
    game.cover = [wall];
    game.enemies = [enemy];
    game.shots = [{ x: 195, y: 415, vx: 0, vy: -500, friendly: true, ttl: 1 }];
    game.updateShots(.3);
    return wall.hp === 0 && enemy.hp === enemy.maxHp && game.shots.length === 0 && game.score === 25;
  });
  check('mortar', 'A mortar warns before impact, then damages armor at the marked spot.', (game) => {
    game.command('start');
    const { x, y } = game.player;
    game.mortars.push({ x, y, radius: 43, duration: 1, time: 0 });
    game.updateMortars(.99);
    const safe = game.player.hp === PLAYER.hp;
    game.updateMortars(.02);
    return safe && game.player.hp === PLAYER.hp - 1 && game.mortars.length === 0;
  });
  check('twinCannons', 'A collected upgrade yields two distinct shell tracks.', (game) => {
    game.command('start');
    const { x, y } = game.player;
    game.pickups.push({ kind: 'twin', x, y });
    game.step(.02);
    game.fire(game.player, true, [-5, 5]);
    return game.stats().cannons === 2 && game.shots.length === 2 && game.shots[0].x !== game.shots[1].x;
  });
  check('progression', 'All authored waves lead to victory, and advancing carries the score.', (game) => {
    game.command('start');
    for (let wave = 0; wave < game.sector.waves.length; wave++) {
      if (game.wave !== wave || game.enemies.length !== game.sector.waves[wave].length) return false;
      game.enemies = [];
      for (let i = 0; i < 14; i++) game.step(.1);
    }
    const won = game.state().result === 'win' && game.score > 0;
    const score = game.score;
    return won && game.command('next_level') && game.level === 1 && game.score === score;
  });
  check('retry', 'Loss is reported once and restarting restores the selected sector and armor.', (game) => {
    game.command('select_level', { level: 9 });
    game.command('start');
    game.player.hp = 0;
    game.step(.02);
    const lost = game.state().result === 'loss';
    return lost && game.command('restart') && game.state().result === null &&
      game.stats().health === PLAYER.hp && game.stats().level === 10;
  });
  return results;
}
