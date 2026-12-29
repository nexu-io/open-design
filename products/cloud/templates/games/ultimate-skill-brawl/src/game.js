import { CAST, FIELD, INK, RIVALS, RULES, SCROLLS, STAGES } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const bearing = (a, b) => Math.atan2(b.z - a.z, b.x - a.x);

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.stage = 0;
    this.reset();
    this.phase = 'title';
  }

  reset() {
    this.player = { x: 195, z: 422, hp: RULES.health, maxHp: RULES.health, aim: -Math.PI / 2, guard: 0, strike: 0, moving: false };
    this.build = { speed: RULES.speed, damage: RULES.damage, cadence: RULES.cadence, echo: 0, gain: 1, radius: RULES.ultimateRadius, power: RULES.ultimateDamage };
    Object.assign(this, { score: 0, kills: 0, tick: 0, level: 1, bestCombo: 0, charge: 0 });
    this.events = [];
    this.clearField();
  }

  clearField() {
    Object.assign(this, {
      enemies: [], shots: [], queue: [], offers: [], wave: 0, combo: 0,
      comboClock: 0, spawnClock: 0, settle: 0, cooldown: 0, lane: 0,
      notice: '', noticeTime: 0, movedRecently: 0,
    });
  }

  start(stage = this.stage) {
    if (!Number.isInteger(stage) || !STAGES[stage]) return false;
    this.stage = stage;
    this.reset();
    this.beginWave();
    return true;
  }

  nextLevel() {
    if (this.phase !== 'victory' || !STAGES[this.stage + 1]) return false;
    this.stage++;
    this.clearField();
    Object.assign(this.player, { x: 195, z: 422, guard: 0, strike: 0, moving: false });
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + 30);
    this.beginWave();
    return true;
  }

  beginWave() {
    this.phase = 'playing';
    this.wave++;
    this.queue = [...STAGES[this.stage].waves[this.wave - 1]];
    this.shots = [];
    this.spawnClock = RULES.waveDelay;
    this.notice = this.wave === 3 ? 'Final wave' : 'Wave ' + this.wave;
    this.noticeTime = 1.2;
    this.emit('wave', { x: this.player.x, z: this.player.z });
  }

  emit(type, details = {}) {
    this.events.push({ type, ...details });
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.player.moving = false;
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  spawn(code) {
    const kind = CAST[code];
    const spec = RIVALS[kind];
    const stage = STAGES[this.stage];
    const lanes = [64, 305, 195, 99, 324, 153, 259];
    const lane = (this.lane++ + this.stage + this.wave - 1) % lanes.length;
    const side = this.stage > 1 && (lane === 3 || lane === 4);
    const x = side ? (lane === 3 ? FIELD.left : FIELD.right) : lanes[lane];
    const z = side ? 400 + this.random() * 120 : FIELD.top + 12 + this.random() * 25;
    const maxHp = Math.round(spec.hp * stage.scale);
    const rival = { kind, x, z, hp: maxHp, maxHp, aim: 1.57, windup: 0, recover: 0, flash: 0, stride: 0 };
    this.enemies.push(rival);
    this.emit('spawn', { x, z, color: spec.light });
    return rival;
  }

  move(dt, x, z) {
    const magnitude = Math.hypot(x, z);
    this.player.moving = magnitude > .04;
    if (!this.player.moving) return;
    const speed = this.build.speed * dt / Math.max(1, magnitude);
    this.player.x = clamp(this.player.x + x * speed, FIELD.left, FIELD.right);
    this.player.z = clamp(this.player.z + z * speed, FIELD.top, FIELD.bottom);
    this.player.aim = Math.atan2(z, x);
    this.movedRecently = RULES.focusDelay;
  }

  fire(activateUltimate = false) {
    if (this.phase !== 'playing') return false;
    if (activateUltimate && this.charge >= RULES.ultimateCharge) return this.ultimate();
    if (this.cooldown > 0) return false;
    const p = this.player;
    let target;
    let closest = Infinity;
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;
      const range = distance(p, enemy);
      if (range < closest) {
        target = enemy;
        closest = range;
      }
    }
    if (!target) return false;
    p.aim = bearing(p, target);
    p.strike = .21;
    this.cooldown = this.build.cadence;
    this.addShot(p, p.aim, RULES.projectileSpeed, this.build.damage, INK.gold, false);
    for (let i = 0; i < this.build.echo; i++) {
      const offset = (i % 2 ? -1 : 1) * (.13 + .075 * Math.floor(i / 2));
      this.addShot(p, p.aim + offset, RULES.projectileSpeed * .93, this.build.damage * .62, INK.violet, false, 2);
    }
    this.emit('strike', { x: p.x, z: p.z, angle: p.aim, color: INK.gold });
    return true;
  }

  ultimate() {
    if (this.charge < RULES.ultimateCharge || this.phase !== 'playing') return false;
    this.charge = 0;
    this.player.guard = .72;
    this.player.strike = .42;
    this.cooldown = this.build.cadence;
    this.emit('ultimate', { x: this.player.x, z: this.player.z, radius: this.build.radius, color: INK.gold });
    for (const rival of this.enemies) {
      if (distance(this.player, rival) <= this.build.radius) this.hit(rival, this.build.power, false);
    }
    this.shots = this.shots.filter(shot => !shot.hostile || distance(this.player, shot) > this.build.radius);
    return true;
  }

  addShot(from, aim, speed, damage, color, hostile, pierce = 1, radius = 8) {
    this.shots.push({
      x: from.x, z: from.z, aim, vx: Math.cos(aim) * speed, vz: Math.sin(aim) * speed,
      damage, color, hostile, pierce, radius, touched: new Set(), life: hostile ? 2.2 : .82,
    });
  }

  hit(enemy, damage, grantCharge = true) {
    if (enemy.hp <= 0) return;
    enemy.hp -= damage;
    enemy.flash = .13;
    if (grantCharge) this.charge = Math.min(RULES.ultimateCharge, this.charge + (enemy.hp <= 0 ? 23 : 10) * this.build.gain);
    this.emit('hit', { x: enemy.x, z: enemy.z, color: RIVALS[enemy.kind].light, damage: Math.round(damage) });
    if (enemy.hp > 0) return;
    this.combo++;
    this.comboClock = RULES.comboTime;
    this.kills++;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const points = (enemy.kind === 'master' ? 450 : 100) + 25 * Math.min(12, this.combo - 1);
    this.score += points;
    this.emit('down', { x: enemy.x, z: enemy.z, color: RIVALS[enemy.kind].light, points, combo: this.combo });
  }

  hurt(damage) {
    const p = this.player;
    if (p.guard > 0 || this.phase !== 'playing') return;
    p.hp = Math.max(0, p.hp - damage);
    p.guard = .55;
    this.emit('hurt', { x: p.x, z: p.z, color: INK.coral });
    if (!p.hp) {
      p.moving = false;
      this.phase = 'gameover';
      this.emit('loss');
    }
  }

  attack(enemy, spec) {
    const aim = enemy.aim;
    enemy.recover = enemy.kind === 'master' ? .68 : .88;
    if (enemy.kind === 'sage' || enemy.kind === 'master') {
      const fan = enemy.kind === 'master' ? [-.29, 0, .29] : [0];
      for (const offset of fan) this.addShot(enemy, aim + offset, 225, spec.damage, spec.light, true);
      this.emit('volley', { x: enemy.x, z: enemy.z, angle: aim, color: spec.light });
      return;
    }
    const reach = enemy.kind === 'rush' ? 79 : spec.reach + 13;
    const projection = clamp(
      (this.player.x - enemy.x) * Math.cos(aim) + (this.player.z - enemy.z) * Math.sin(aim), 0, reach,
    );
    const near = { x: enemy.x + Math.cos(aim) * projection, z: enemy.z + Math.sin(aim) * projection };
    if (distance(near, this.player) < spec.radius + 9) this.hurt(spec.damage);
    if (enemy.kind === 'rush') {
      enemy.x = clamp(enemy.x + Math.cos(aim) * reach * .77, FIELD.left, FIELD.right);
      enemy.z = clamp(enemy.z + Math.sin(aim) * reach * .77, FIELD.top, FIELD.bottom);
    }
    this.emit('slash', { x: enemy.x, z: enemy.z, angle: aim, color: spec.light });
  }

  rivals(dt) {
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0 || this.phase !== 'playing') continue;
      const spec = RIVALS[enemy.kind];
      enemy.flash -= dt;
      enemy.stride = 0;
      if (enemy.windup > 0) {
        enemy.windup = Math.max(0, enemy.windup - dt);
        if (!enemy.windup) this.attack(enemy, spec);
        continue;
      }
      enemy.recover -= dt;
      enemy.aim = bearing(enemy, this.player);
      const range = distance(enemy, this.player);
      if (range <= spec.reach && enemy.recover <= 0) {
        enemy.windup = spec.windup;
        continue;
      }
      let dx = Math.cos(enemy.aim) * (range > spec.reach * .85 ? 1 : 0);
      let dz = Math.sin(enemy.aim) * (range > spec.reach * .85 ? 1 : 0);
      for (const other of this.enemies) {
        if (other === enemy || other.hp <= 0) continue;
        const gap = distance(enemy, other);
        if (gap > 0 && gap < spec.radius * 1.75) {
          const push = (1 - gap / (spec.radius * 1.75)) / gap;
          dx += (enemy.x - other.x) * push;
          dz += (enemy.z - other.z) * push;
        }
      }
      const speed = spec.speed * (enemy.recover > 0 ? .53 : 1);
      enemy.x = clamp(enemy.x + dx * speed * dt, FIELD.left, FIELD.right);
      enemy.z = clamp(enemy.z + dz * speed * dt, FIELD.top, FIELD.bottom);
      enemy.stride = Math.min(1, Math.hypot(dx, dz));
    }
  }

  projectiles(dt) {
    for (const shot of this.shots) {
      shot.x += shot.vx * dt;
      shot.z += shot.vz * dt;
      shot.life -= dt;
      if (shot.hostile) {
        if (distance(shot, this.player) < shot.radius + 10) {
          this.hurt(shot.damage);
          shot.life = 0;
          if (this.phase === 'gameover') break;
        }
        continue;
      }
      for (const rival of this.enemies) {
        if (rival.hp <= 0 || shot.touched.has(rival)) continue;
        if (distance(shot, rival) >= shot.radius + RIVALS[rival.kind].radius) continue;
        this.hit(rival, shot.damage);
        shot.touched.add(rival);
        if (--shot.pierce <= 0) {
          shot.life = 0;
          break;
        }
      }
    }
    this.shots = this.shots.filter(shot => shot.life > 0 && shot.x > -30 && shot.x < 420 && shot.z > 70 && shot.z < 650);
  }

  completeWave() {
    this.shots = [];
    this.player.moving = false;
    if (this.wave === STAGES[this.stage].waves.length) {
      this.score += 500 + this.stage * 100;
      this.phase = 'victory';
      this.emit('win');
      return;
    }
    this.level++;
    const pool = [...SCROLLS];
    this.offers = Array.from({ length: 3 }, () => pool.splice(Math.floor(this.random() * pool.length), 1)[0]);
    this.phase = 'scroll';
    this.emit('scroll');
  }

  choose(id) {
    if (this.phase !== 'scroll' || !this.offers.some(scroll => scroll.id === id)) return false;
    const b = this.build;
    const p = this.player;
    switch (id) {
      case 'tiger': b.damage *= 1.35; break;
      case 'crane': b.speed *= 1.18; b.cadence = Math.max(.18, b.cadence / 1.15); break;
      case 'echo': b.echo++; break;
      case 'iron': p.maxHp += 22; p.hp = Math.min(p.maxHp, p.hp + 36); break;
      case 'storm': b.gain *= 1.35; break;
      case 'sun': b.radius += 28; b.power += 30; break;
    }
    p.hp = Math.min(p.maxHp, p.hp + 12);
    this.offers = [];
    this.emit('learn');
    this.beginWave();
    return true;
  }

  update(dt, input = { x: 0, z: 0 }) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.noticeTime -= dt;
    this.player.guard -= dt;
    this.player.strike -= dt;
    this.movedRecently -= dt;
    this.cooldown -= dt;
    this.comboClock -= dt;
    if (this.comboClock <= 0) this.combo = 0;
    this.move(dt, input.x, input.z);
    if (this.queue.length) {
      this.spawnClock -= dt;
      if (this.spawnClock <= 0) {
        this.spawn(this.queue.shift());
        this.spawnClock = RULES.spawnCadence;
      }
    }
    if (this.movedRecently <= 0) this.fire();
    this.projectiles(dt);
    this.rivals(dt);
    this.enemies = this.enemies.filter(enemy => enemy.hp > 0);
    if (this.phase !== 'playing' || this.queue.length || this.enemies.length) return;
    this.settle += dt;
    if (this.settle >= .5) {
      this.settle = 0;
      this.completeWave();
    }
  }
}

export function runSelfTests() {
  const check = (name, detail, condition) => {
    try { return [name, { pass: Boolean(condition()), detail }]; }
    catch (error) { return [name, { pass: false, detail: error.message }]; }
  };
  const fresh = () => new Game(() => 0);
  return Object.fromEntries([
    check('Handcrafted trials', 'Nine escalating trials each contain three valid spawn queues.', () =>
      STAGES.length === 9 && STAGES.every((s, i) => s.waves.length === 3 && s.waves.every(w => [...w].every(c => CAST[c])) && (!i || s.scale > STAGES[i - 1].scale))),
    check('Movement bounds', 'A long drag respects the arena bounds and suppresses automatic strikes.', () => {
      const g = fresh();
      g.start();
      g.spawn('m');
      for (let i = 0; i < 120; i++) g.update(.02, { x: -1, z: 1 });
      return g.player.x === FIELD.left && g.player.z === FIELD.bottom && !g.shots.length;
    }),
    check('Focus strike', 'Standing still launches a projectile that defeats a rival and adds score.', () => {
      const g = fresh();
      g.start();
      const rival = g.spawn('m');
      for (let i = 0; i < 150 && rival.hp > 0; i++) g.update(.02);
      return rival.hp <= 0 && g.score > 0 && g.charge > 0;
    }),
    check('Ultimate', 'A full meter unleashes an area attack and erases nearby hostile shots.', () => {
      const g = fresh();
      g.start();
      const enemy = g.spawn('m');
      enemy.x = g.player.x + 60;
      enemy.z = g.player.z;
      g.addShot(enemy, 0, 100, 10, INK.coral, true);
      g.charge = RULES.ultimateCharge;
      return g.fire(true) && enemy.hp <= 0 && !g.shots.length && g.charge === 0;
    }),
    check('Scroll draft', 'Each draft offers three unique scrolls and applies the selected stat change.', () => {
      const g = fresh();
      g.start();
      g.completeWave();
      const unique = new Set(g.offers.map(s => s.id)).size;
      return unique === 3 && !g.choose('unknown') && g.choose('tiger') && g.build.damage > RULES.damage && g.wave === 2 && g.level === 2;
    }),
    check('Pause and defeat', 'Pause freezes ticks and lethal damage ends the run.', () => {
      const g = fresh();
      g.start();
      g.update(.02);
      g.pause();
      g.update(.02);
      return g.tick === 1 && g.resume() && (g.hurt(100), g.phase === 'gameover');
    }),
    check('Victory and replay', 'Next Trial carries the build and replay clears it and the score.', () => {
      const g = fresh();
      g.start();
      g.build.echo = 1;
      g.wave = 3;
      g.completeWave();
      if (!g.nextLevel() || g.stage !== 1 || g.build.echo !== 1) return false;
      return g.start() && g.stage === 1 && g.build.echo === 0 && g.score === 0 && g.tick === 0;
    }),
  ]);
}
