import { ARENA, FOES, MODES, PILLAR_RADIUS, SKILLS, STAGES } from './config.js';

const TAU = Math.PI * 2;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const angleTo = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);
const approach = (from, to, blend) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * blend;
const pointInPillar = (room, x, z, radius = 0) =>
  room.pillars.some(([px, pz]) => Math.hypot(x - px, z - pz) < PILLAR_RADIUS + radius);

function move(body, room, dx, dz) {
  const radius = body.radius;
  const x = clamp(body.x + dx, -ARENA.halfWidth + radius, ARENA.halfWidth - radius);
  const z = clamp(body.z + dz, -ARENA.halfDepth + radius, ARENA.halfDepth - radius);
  if (!pointInPillar(room, x, body.z, radius)) body.x = x;
  if (!pointInPillar(room, body.x, z, radius)) body.z = z;
}

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.state = 'title';
    this.mode = 'delve';
    this.startStage = 0;
    this.score = 0;
    this.kills = 0;
    this.skills = {};
    this.time = 0;
    this.load(0);
  }

  load(index) {
    this.stage = index;
    this.room = STAGES[index];
    const mode = MODES[this.mode];
    const maxHp = Math.round(ARENA.maxHealth * mode.health);
    const hp = this.state === 'victory' ? Math.min(maxHp, this.player.hp + mode.recovery) : maxHp;
    this.player = {
      x: 0, z: 5.9, radius: ARENA.playerRadius, angle: Math.PI,
      hp, maxHp, moving: false, cooldown: 0.14, invulnerable: 0, recoil: 0,
    };
    const healthScale = (1 + index * 0.047) * mode.enemyHealth;
    this.enemies = this.room.enemies.map(([type, x, z], id) => {
      const { hp, radius } = FOES[type];
      const maxHp = Math.round(hp * healthScale);
      return { id, type, x, z, radius, hp: maxHp, maxHp, angle: 0, cooldown: 0.85 + id * 0.37, windup: 0, beat: 0, hit: 0 };
    });
    this.projectiles = [];
    this.events = [];
    this.offers = [];
    this.chosen = null;
    this.clock = 0;
    this.intro = 0.32;
  }

  preview(index) {
    if (this.state !== 'title') return false;
    this.startStage = index;
    this.load(index);
    return true;
  }

  start(index = this.startStage, mode = this.mode) {
    this.startStage = index;
    this.mode = mode;
    this.score = 0;
    this.kills = 0;
    this.time = 0;
    this.skills = {};
    this.state = 'playing';
    this.load(index);
    return true;
  }

  action(action) {
    switch (action) {
      case 'start': return this.state === 'title' && this.start();
      case 'restart': return this.start();
      case 'title':
        this.state = 'title';
        this.score = this.kills = this.time = 0;
        this.skills = {};
        this.load(this.startStage);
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
        if (this.state !== 'victory' || this.stage >= STAGES.length - 1) return false;
        if (!this.chosen && this.offers.length) this.upgrade(this.offers[0].id);
        this.load(this.stage + 1);
        this.state = 'playing';
        return true;
      default: return false;
    }
  }

  upgrade(id) {
    if (this.state !== 'victory' || this.chosen || !this.offers.some((skill) => skill.id === id)) return false;
    this.skills[id] = (this.skills[id] || 0) + 1;
    this.chosen = id;
    this.emit('upgrade', this.player);
    return true;
  }

  emit(type, body, detail = {}) {
    this.events.push({ type, x: body.x, z: body.z, ...detail });
  }

  nearest(origin, accepts = () => true, limit = Infinity) {
    let target;
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0 || !accepts(enemy)) continue;
      const range = distance(origin, enemy);
      if (range < limit) {
        target = enemy;
        limit = range;
      }
    }
    return target;
  }

  spawnShot(owner, angle, hostile, speed, options = {}) {
    const dx = Math.sin(angle);
    const dz = Math.cos(angle);
    const offset = hostile ? owner.radius + 0.12 : 0.42;
    this.projectiles.push({
      x: owner.x + dx * offset, z: owner.z + dz * offset, vx: dx * speed, vz: dz * speed,
      hostile, speed, life: hostile ? 4.6 : 2.5, radius: hostile ? 0.19 : 0.13,
      ...options,
    });
  }

  volley(angle) {
    const { player, skills } = this;
    const forward = 1 + (skills.multishot || 0);
    const angles = Array.from({ length: forward }, (_, i) => (i - (forward - 1) / 2) * 0.105);
    for (let i = 1; i <= (skills.diagonal || 0); i++) angles.push(i * 0.48, -i * 0.48);
    const damage = Math.round((15 + this.stage * 1.55) * (forward > 1 ? 0.85 : 1));
    for (const spread of angles) {
      this.spawnShot(player, angle + spread, false, ARENA.arrowSpeed, {
        damage, bounces: skills.bounce || 0, pierces: skills.piercing || 0,
        ricochets: skills.ricochet || 0, hits: new Set(),
      });
    }
    player.cooldown = ARENA.volleyInterval / (1 + (skills.speed || 0) * 0.24);
    player.recoil = 0.15;
    this.emit('shoot', player, { angle });
  }

  updateEnemy(enemy, dt) {
    if (enemy.hp <= 0) return;
    const { player } = this;
    const profile = FOES[enemy.type];
    const heading = angleTo(enemy, player);
    const range = distance(enemy, player);
    enemy.angle = approach(enemy.angle, heading, Math.min(1, dt * 10));
    enemy.hit = Math.max(0, enemy.hit - dt);
    if (enemy.windup > 0) {
      enemy.windup -= dt;
      if (enemy.windup <= 0) this.fireEnemy(enemy, heading);
    } else {
      enemy.cooldown -= dt;
      if (enemy.cooldown <= 0) {
        enemy.windup = enemy.type === 'slime' ? 0.33 : 0.46;
        this.emit('charge', enemy);
      } else {
        const preferred = enemy.type === 'skeleton' ? 5.2 : 1.1;
        const direction = range > preferred ? 1 : enemy.type === 'skeleton' && range < 3.0 ? -1 : 0;
        const strafe = enemy.type === 'skeleton' ? Math.sin(this.clock * 0.9 + enemy.id * 2.6) * 0.8 : 0;
        const dx = Math.sin(heading) * direction + Math.cos(heading) * strafe;
        const dz = Math.cos(heading) * direction - Math.sin(heading) * strafe;
        const prevX = enemy.x;
        const prevZ = enemy.z;
        move(enemy, this.room, dx * profile.speed * dt, dz * profile.speed * dt);
        if (direction && Math.hypot(enemy.x - prevX, enemy.z - prevZ) < profile.speed * dt * 0.4) {
          const side = enemy.id % 2 ? 1 : -1;
          move(enemy, this.room, Math.cos(heading) * side * profile.speed * dt, -Math.sin(heading) * side * profile.speed * dt);
        }
      }
    }
    for (const other of this.enemies) {
      if (other.id >= enemy.id || other.hp <= 0) continue;
      const separation = enemy.radius + other.radius + 0.06;
      const gap = distance(enemy, other);
      if (gap >= separation) continue;
      const angle = gap > 0.001 ? angleTo(other, enemy) : enemy.id * 2.4;
      const push = Math.min((separation - gap) * 0.5, dt * 2);
      move(enemy, this.room, Math.sin(angle) * push, Math.cos(angle) * push);
      move(other, this.room, -Math.sin(angle) * push, -Math.cos(angle) * push);
    }
    if (distance(enemy, player) < enemy.radius + player.radius) this.hurt(enemy.radius > 0.8 ? 22 : 13);
  }

  fireEnemy(enemy, heading) {
    enemy.beat++;
    const mode = MODES[this.mode];
    const speed = (4.4 + this.stage * 0.17) * (enemy.type === 'skeleton' ? 1.24 : 1);
    const fire = (angle, scale = 1) => this.spawnShot(enemy, angle, true, speed * scale, {
      damage: enemy.radius > 0.8 ? 19 : 13,
    });
    if (enemy.type === 'slime') fire(heading);
    else if (enemy.type === 'skeleton') {
      fire(heading);
      if (this.stage >= 4) fire(heading + (enemy.beat % 2 ? 0.18 : -0.18), 0.92);
    } else if (enemy.type === 'golem' || enemy.beat % 2 === 0) {
      const count = enemy.type === 'golem' ? 6 : enemy.type === 'sovereign' ? 14 : 10;
      for (let i = 0; i < count; i++) fire(heading + enemy.beat * 0.25 + i * TAU / count, 0.83);
    } else {
      const wings = enemy.type === 'sovereign' ? 4 : 2;
      for (let i = -wings; i <= wings; i++) fire(heading + i * 0.19);
    }
    enemy.cooldown = FOES[enemy.type].cadence / (mode.enemyTempo * (1 + this.stage * 0.038));
    this.emit('enemyShot', enemy);
  }

  hurt(damage) {
    if (this.player.invulnerable > 0 || this.player.hp <= 0) return;
    this.player.hp = Math.max(0, this.player.hp - damage);
    this.player.invulnerable = 0.86;
    this.emit('hurt', this.player, { damage });
    if (this.player.hp === 0) {
      this.state = 'gameover';
      this.emit('gameover', this.player);
    }
  }

  hitEnemy(shot, enemy) {
    enemy.hp = Math.max(0, enemy.hp - shot.damage);
    enemy.hit = 0.12;
    shot.hits.add(enemy.id);
    this.score += 10;
    this.emit('hit', enemy, { damage: shot.damage, enemy: enemy.type });
    if (!enemy.hp) {
      this.score += FOES[enemy.type].points;
      this.kills++;
      this.emit('kill', enemy, { enemy: enemy.type });
    }
    const next = shot.ricochets && this.nearest(enemy, (target) => !shot.hits.has(target.id), 6);
    if (next) {
      const heading = angleTo(enemy, next);
      shot.vx = Math.sin(heading) * shot.speed;
      shot.vz = Math.cos(heading) * shot.speed;
      shot.ricochets--;
    } else if (shot.pierces) shot.pierces--;
    else shot.life = 0;
  }

  updateShots(dt) {
    for (const shot of this.projectiles) {
      shot.life -= dt;
      shot.x += shot.vx * dt;
      shot.z += shot.vz * dt;
      const wallX = Math.abs(shot.x) >= ARENA.halfWidth;
      const wallZ = Math.abs(shot.z) >= ARENA.halfDepth;
      if (wallX || wallZ) {
        if (!shot.bounces) shot.life = 0;
        else {
          shot.bounces--;
          if (wallX) shot.vx *= -1;
          if (wallZ) shot.vz *= -1;
          shot.x = clamp(shot.x, -ARENA.halfWidth + 0.01, ARENA.halfWidth - 0.01);
          shot.z = clamp(shot.z, -ARENA.halfDepth + 0.01, ARENA.halfDepth - 0.01);
          this.emit('bounce', shot);
        }
      }
      if (shot.life <= 0) continue;
      if (pointInPillar(this.room, shot.x, shot.z, shot.radius * 0.45)) {
        shot.life = 0;
        this.emit('bounce', shot, { hostile: shot.hostile });
      } else if (shot.hostile) {
        if (distance(shot, this.player) < shot.radius + this.player.radius) {
          shot.life = 0;
          this.hurt(shot.damage);
        }
      } else {
        const target = this.nearest(shot, (enemy) => !shot.hits.has(enemy.id) && distance(shot, enemy) < enemy.radius + shot.radius);
        if (target) this.hitEnemy(shot, target);
      }
      if (this.state === 'gameover') break;
    }
    this.projectiles = this.projectiles.filter((shot) => shot.life > 0);
  }

  clearRoom() {
    this.projectiles = [];
    this.player.moving = false;
    this.state = 'victory';
    this.score += 300 + this.stage * 100;
    if (this.stage < STAGES.length - 1) {
      const pool = SKILLS.filter(({ id, max }) => (this.skills[id] || 0) < max);
      while (this.offers.length < 3 && pool.length) {
        this.offers.push(pool.splice(Math.floor(this.random() * pool.length), 1)[0]);
      }
    }
    this.emit('clear', this.player);
  }

  step(dt, x = 0, z = 0) {
    if (this.state !== 'playing') return;
    this.clock += dt;
    this.time += dt;
    this.intro = Math.max(0, this.intro - dt);
    const player = this.player;
    player.invulnerable = Math.max(0, player.invulnerable - dt);
    player.recoil = Math.max(0, player.recoil - dt);
    player.cooldown = Math.max(0, player.cooldown - dt);
    const strength = Math.hypot(x, z);
    player.moving = strength > ARENA.dodgeDeadzone;
    if (player.moving) {
      const speed = ARENA.playerSpeed * dt / Math.max(1, strength);
      move(player, this.room, x * speed, z * speed);
      player.angle = approach(player.angle, Math.atan2(x, z), Math.min(1, dt * 22));
    } else {
      const target = this.nearest(player, (enemy) => {
        const range = distance(enemy, player);
        for (let d = 0.65; d < range; d += 0.32) {
          if (pointInPillar(this.room, player.x + (enemy.x - player.x) * d / range, player.z + (enemy.z - player.z) * d / range, 0.08)) return false;
        }
        return true;
      }) ?? this.nearest(player);
      if (target) {
        const heading = angleTo(player, target);
        player.angle = approach(player.angle, heading, Math.min(1, dt * 22));
        if (!this.intro && !player.cooldown) this.volley(heading);
      }
    }
    if (this.intro) return;
    for (const enemy of this.enemies) {
      this.updateEnemy(enemy, dt);
      if (this.state === 'gameover') return;
    }
    this.updateShots(dt);
    if (this.state === 'playing' && !this.enemies.some((enemy) => enemy.hp > 0)) this.clearRoom();
  }

  stats() {
    return {
      score: this.score, level: this.stage + 1, stage: this.stage + 1,
      health: this.player.hp, maxHealth: this.player.maxHp,
      kills: this.kills, enemies: this.enemies.filter((enemy) => enemy.hp > 0).length,
      upgrades: Object.values(this.skills).reduce((total, rank) => total + rank, 0),
      elapsed: Math.floor(this.time), stages: STAGES.length,
    };
  }
}

export function runSelfTests() {
  const cases = {
    'Stage roster and valid spawns'() {
      const valid = STAGES.length === 10 && STAGES.every((stage) => stage.enemies.every(([type, x, z]) =>
        FOES[type] && Math.abs(x) < ARENA.halfWidth && Math.abs(z) < ARENA.halfDepth && !pointInPillar(stage, x, z, FOES[type].radius)));
      return valid && STAGES[9].enemies.some(([type]) => type === 'sovereign');
    },
    'Drag suppresses fire and releasing starts auto-fire'() {
      const game = new Game();
      game.start();
      for (let i = 0; i < 65; i++) game.step(1 / 120, 1, 0);
      const dodged = game.player.x > 2 && !game.projectiles.some((shot) => !shot.hostile);
      game.step(1 / 120);
      return dodged && game.projectiles.some((shot) => !shot.hostile);
    },
    'Walls and pillars constrain movement'() {
      const body = { x: 4, z: 0, radius: ARENA.playerRadius };
      for (let i = 0; i < 30; i++) move(body, STAGES[0], 0, -0.08);
      const blocked = body.z > -0.3;
      move(body, STAGES[0], 20, 0);
      return blocked && body.x <= ARENA.halfWidth - body.radius;
    },
    'Stacked shot modifiers affect live projectiles'() {
      const game = new Game();
      game.start();
      game.skills = { multishot: 2, diagonal: 1, bounce: 1, piercing: 1, ricochet: 1, speed: 1 };
      game.volley(Math.PI);
      const shot = game.projectiles[0];
      shot.x = ARENA.halfWidth + 0.1;
      shot.vx = 3;
      game.updateShots(1 / 120);
      return game.projectiles.length === 5 && shot.bounces === 0 && shot.vx < 0 &&
        shot.pierces === 1 && shot.ricochets === 1 && game.player.cooldown < ARENA.volleyInterval;
    },
    'Room clear, one reward, recovery and advancement'() {
      const game = new Game(() => 0);
      game.start();
      for (const enemy of game.enemies) enemy.hp = 0;
      game.player.hp = 40;
      for (let i = 0; i < 40; i++) game.step(1 / 120);
      return game.state === 'victory' && game.offers.length === 3 && game.upgrade('multishot') &&
        !game.upgrade('diagonal') && game.action('next_level') && game.stage === 1 &&
        game.player.hp === 64 && game.skills.multishot === 1;
    },
    'Pause, damage immunity, defeat and restart'() {
      const game = new Game();
      game.start();
      game.action('pause');
      game.step(0.1, 1, 0);
      const held = game.player.x === 0 && game.time === 0;
      game.action('resume');
      game.hurt(95);
      game.hurt(5);
      const immune = game.player.hp === 5;
      game.player.invulnerable = 0;
      game.hurt(5);
      return held && immune && game.state === 'gameover' && game.action('restart') && game.player.hp === 100;
    },
    'Final boss clear ends the run'() {
      const game = new Game();
      game.start(9);
      for (const enemy of game.enemies) enemy.hp = 0;
      game.clearRoom();
      return game.state === 'victory' && game.offers.length === 0 && !game.action('next_level');
    },
  };
  return Object.fromEntries(Object.entries(cases).map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? 'Verified' : 'Unexpected simulation result' }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}
