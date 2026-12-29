import { ENEMIES, FIELD, PILOT, STAGES, UPGRADES } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const overlaps = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 < (a.radius + b.radius) ** 2;
const inside = (v, min, max, padding) => clamp(v, min + padding, max - padding);
const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', upgrade: 'paused', victory: 'win', gameover: 'loss' };

class Pool {
  constructor(capacity) {
    this.items = [];
    this.free = Array.from({ length: capacity }, () => ({}));
  }

  add(values) {
    const item = this.free.pop();
    if (!item) return;
    Object.assign(item, values);
    this.items.push(item);
    return item;
  }

  remove(index) {
    const item = this.items[index];
    const last = this.items.pop();
    if (index < this.items.length) this.items[index] = last;
    this.free.push(item);
  }

  clear() {
    this.free.push(...this.items);
    this.items.length = 0;
  }
}

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.stageIndex = 0;
    this.phase = 'title';
    this.tick = 0;
    this.enemies = new Pool(40);
    this.shots = new Pool(192);
    this.orbs = new Pool(120);
    this.events = [];
    this.reset();
  }

  get stage() { return STAGES[this.stageIndex]; }
  get wave() { return this.stage.waves[this.waveIndex]; }

  reset() {
    const hp = PILOT.hp + this.stageIndex * 3;
    this.player = {
      x: FIELD.width / 2, y: FIELD.height * .57, angle: -Math.PI / 2,
      hp, maxHp: hp, speed: PILOT.speed, radius: PILOT.radius,
      damage: PILOT.damage + this.stageIndex, interval: PILOT.interval,
      shots: 1, size: 4, invulnerable: 0,
    };
    this.enemies.clear();
    this.shots.clear();
    this.orbs.clear();
    this.events.length = 0;
    this.waveIndex = 0;
    this.remaining = this.wave.count;
    this.spawnClock = .75;
    this.intermission = 0;
    this.fireClock = 0;
    this.comboClock = 0;
    this.elapsed = 0;
    this.score = 0;
    this.kills = 0;
    this.combo = 0;
    this.level = 1;
    this.xp = 0;
    this.xpGoal = 5;
    this.choices = [];
    this.move = { x: 0, y: 0 };
    this.aim = null;
  }

  state() {
    const phase = phaseMap[this.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: phase === 'ready' ? 0 : this.player.x, z: phase === 'ready' ? 0 : this.player.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  stats() {
    return {
      score: this.score, level: this.level, tick: this.tick, hp: Math.ceil(this.player.hp),
      xp: this.xp, wave: this.waveIndex + 1, stage: this.stageIndex + 1,
      enemies: this.enemies.items.length, kills: this.kills, combo: this.combo, time: this.elapsed,
    };
  }

  emit(type, x = this.player.x, y = this.player.y, details = {}) {
    this.events.push({ type, x, y, ...details });
  }

  start() {
    this.reset();
    this.phase = 'playing';
    this.emit('wave', undefined, undefined, { text: 'WAVE 1' });
    return true;
  }

  action(action) {
    const { type, x, y, index } = typeof action === 'string' ? { type: action } : action ?? {};
    switch (type) {
      case 'start': return this.phase === 'title' && this.start();
      case 'restart': return this.start();
      case 'menu':
        this.phase = 'title';
        this.reset();
        return true;
      case 'select_stage':
        if (this.phase !== 'title' || !Number.isInteger(index) || !STAGES[index]) return false;
        this.stageIndex = index;
        this.reset();
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.stageIndex + 1 >= STAGES.length) return false;
        this.stageIndex += 1;
        return this.start();
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'move':
      case 'aim':
        if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
        if (type === 'move') {
          const magnitude = Math.max(1, Math.hypot(x, y));
          this.move = { x: x / magnitude, y: y / magnitude };
        } else {
          this.aim = { x: clamp(x, 0, FIELD.width), y: clamp(y, 0, FIELD.height) };
        }
        return true;
      case 'clear_aim':
        this.aim = null;
        return true;
      case 'upgrade': return this.upgrade(index);
      default: return false;
    }
  }

  upgrade(index) {
    const choice = this.choices[index];
    if (this.phase !== 'upgrade' || !choice) return false;
    choice.apply(this.player);
    this.choices = [];
    this.phase = 'playing';
    this.emit('upgrade');
    this.checkLevel();
    return true;
  }

  checkLevel() {
    if (this.xp < this.xpGoal || this.phase !== 'playing') return;
    this.xp -= this.xpGoal;
    this.level += 1;
    this.xpGoal = Math.round(5 + (this.level - 1) * 2.7);
    const available = UPGRADES.filter(upgrade => !upgrade.available || upgrade.available(this.player));
    for (let i = 0; i < 3; i++) {
      const pick = Math.floor(this.random() * available.length);
      this.choices.push(available.splice(pick, 1)[0]);
    }
    this.phase = 'upgrade';
    this.emit('level');
  }

  spawn() {
    const { roster, count, entry } = this.wave;
    const n = count - this.remaining;
    const side = { north: 0, sides: n % 2 ? 3 : 1, cross: (n * 3) % 4, ring: (n + this.waveIndex) % 4 }[entry];
    const type = roster[n % roster.length];
    const info = ENEMIES[type];
    const lane = .12 + ((n * .38197 + this.random() * .19) % .76);
    const radius = info.radius;
    const x = [FIELD.left + (FIELD.right - FIELD.left) * lane, FIELD.right - radius, FIELD.left + (FIELD.right - FIELD.left) * lane, FIELD.left + radius][side];
    const y = [FIELD.top + radius, FIELD.top + (FIELD.bottom - FIELD.top) * lane, FIELD.bottom - radius, FIELD.top + (FIELD.bottom - FIELD.top) * lane][side];
    const hp = Math.round(info.hp * (1 + this.stageIndex * .035));
    this.enemies.add({
      type, info, radius, x, y, hp, maxHp: hp, angle: 0, entry: .48, flash: 0,
      dashClock: 1.7 + this.random() * 2, dashTime: 0, dashAngle: 0,
    });
    this.remaining -= 1;
  }

  steer(dt) {
    const p = this.player;
    p.x = inside(p.x + this.move.x * p.speed * dt, FIELD.left, FIELD.right, p.radius);
    p.y = inside(p.y + this.move.y * p.speed * dt, FIELD.top, FIELD.bottom, p.radius);
    p.invulnerable = Math.max(0, p.invulnerable - dt);
    let target = this.aim;
    if (!target) {
      let nearest = Infinity;
      for (const enemy of this.enemies.items) {
        const gap = distance(enemy, p);
        if (gap < nearest) {
          nearest = gap;
          target = enemy;
        }
      }
    }
    if (target && distance(target, p) > 1) p.angle = Math.atan2(target.y - p.y, target.x - p.x);
    this.fireClock -= dt;
    if (!target || this.fireClock > 0) return;
    for (let i = 0; i < p.shots; i++) {
      const angle = p.angle + (i - (p.shots - 1) / 2) * .16;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      this.shots.add({
        x: p.x + dx * 19, y: p.y + dy * 19, dx, dy,
        angle, radius: p.size, damage: p.damage, ttl: 1.35,
      });
    }
    this.fireClock = p.interval;
    this.emit('fire', p.x + Math.cos(p.angle) * 22, p.y + Math.sin(p.angle) * 22, { angle: p.angle });
  }

  moveEnemies(dt) {
    const p = this.player;
    const enemies = this.enemies.items;
    for (const enemy of enemies) {
      enemy.flash = Math.max(0, enemy.flash - dt);
      if (enemy.entry > 0) {
        enemy.angle = Math.atan2(p.y - enemy.y, p.x - enemy.x);
        enemy.entry -= dt;
        continue;
      }
      let angle = Math.atan2(p.y - enemy.y, p.x - enemy.x);
      let speed = enemy.info.speed * (1 + this.stageIndex * .024);
      if (enemy.info.dash) {
        enemy.dashClock -= dt;
        enemy.dashTime -= dt;
        if (enemy.dashClock <= 0) {
          enemy.dashTime = .32;
          enemy.dashAngle = angle;
          enemy.dashClock = 3.2 + this.random();
        }
        if (enemy.dashTime > 0) {
          angle = enemy.dashAngle;
          speed *= 3.3;
        } else if (enemy.dashClock < .5) {
          speed *= .28;
        }
      }
      enemy.angle = angle;
      enemy.x += Math.cos(angle) * speed * dt;
      enemy.y += Math.sin(angle) * speed * dt;
    }
    for (let i = 0; i < enemies.length; i++) {
      const a = enemies[i];
      if (a.entry > 0) continue;
      for (let j = i + 1; j < enemies.length; j++) {
        const b = enemies[j];
        if (b.entry > 0 || !overlaps(a, b)) continue;
        const gap = distance(a, b) || .01;
        const push = Math.min(3, (a.radius + b.radius - gap) * .32);
        const dx = (b.x - a.x) / gap || (gap === .01 ? 1 : 0);
        const dy = (b.y - a.y) / gap;
        a.x -= dx * push;
        a.y -= dy * push;
        b.x += dx * push;
        b.y += dy * push;
      }
      a.x = inside(a.x, FIELD.left, FIELD.right, a.radius);
      a.y = inside(a.y, FIELD.top, FIELD.bottom, a.radius);
      if (p.invulnerable > 0 || !overlaps(a, p)) continue;
      p.hp = Math.max(0, p.hp - a.info.damage);
      p.invulnerable = .85;
      this.combo = 0;
      if (p.hp === 0) {
        this.phase = 'gameover';
        this.emit('loss');
        return;
      }
      this.emit('hurt');
    }
  }

  defeat(index) {
    const enemy = this.enemies.items[index];
    this.combo += 1;
    this.comboClock = 2.75;
    this.kills += 1;
    const points = enemy.info.score + Math.min(10, this.combo - 1) * 20;
    this.score += points;
    this.emit('defeat', enemy.x, enemy.y, { color: enemy.info.light, text: '+' + points, combo: this.combo });
    this.orbs.add({ x: enemy.x, y: enemy.y, radius: 5 + Math.min(3, enemy.info.xp / 3), value: enemy.info.xp });
    this.enemies.remove(index);
  }

  moveShots(dt) {
    const shots = this.shots.items;
    const enemies = this.enemies.items;
    for (let i = shots.length - 1; i >= 0; i--) {
      const shot = shots[i];
      shot.x += shot.dx * PILOT.shotSpeed * dt;
      shot.y += shot.dy * PILOT.shotSpeed * dt;
      shot.ttl -= dt;
      if (shot.ttl <= 0 || shot.x < 0 || shot.x > FIELD.width || shot.y < 70 || shot.y > FIELD.height) {
        this.shots.remove(i);
        continue;
      }
      for (let j = enemies.length - 1; j >= 0; j--) {
        const enemy = enemies[j];
        if (enemy.entry > 0 || !overlaps(shot, enemy)) continue;
        enemy.hp -= shot.damage;
        enemy.flash = .1;
        if (enemy.hp <= 0) this.defeat(j);
        else this.emit('hit', shot.x, shot.y, { color: enemy.info.light });
        this.shots.remove(i);
        break;
      }
    }
  }

  collect(dt, clear) {
    const p = this.player;
    const orbs = this.orbs.items;
    for (let i = orbs.length - 1; i >= 0; i--) {
      const orb = orbs[i];
      const gap = distance(orb, p);
      if (gap < p.radius + orb.radius) {
        this.xp += orb.value;
        this.orbs.remove(i);
        this.emit('collect', orb.x, orb.y);
      } else if (gap < PILOT.magnet || clear) {
        const travel = Math.min(gap, (clear ? 490 : 250) * dt) / gap;
        orb.x += (p.x - orb.x) * travel;
        orb.y += (p.y - orb.y) * travel;
      }
    }
    this.checkLevel();
  }

  advanceWave(dt) {
    if (this.orbs.items.length) return;
    this.intermission += dt;
    if (this.intermission < 1.05) return;
    if (this.waveIndex + 1 === this.stage.waves.length) {
      this.phase = 'victory';
      this.emit('win');
      return;
    }
    this.waveIndex += 1;
    this.remaining = this.wave.count;
    this.spawnClock = 1.1;
    this.intermission = 0;
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + 10);
    this.emit('wave', undefined, undefined, { text: 'WAVE ' + (this.waveIndex + 1) });
  }

  step(dt) {
    if (this.phase !== 'playing' || !(dt > 0) || !Number.isFinite(dt)) return;
    dt = Math.min(dt, 1 / 30);
    this.tick += 1;
    this.elapsed += dt;
    this.comboClock -= dt;
    if (this.comboClock <= 0) this.combo = 0;
    this.spawnClock -= dt;
    if (this.remaining && this.spawnClock <= 0) {
      this.spawn();
      this.spawnClock = this.wave.interval;
    }
    this.steer(dt);
    this.moveEnemies(dt);
    if (this.phase !== 'playing') return;
    this.moveShots(dt);
    const clear = this.remaining === 0 && this.enemies.items.length === 0;
    this.collect(dt, clear);
    if (clear && this.phase === 'playing') this.advanceWave(dt);
  }
}

export function runSelfTests() {
  const check = (name, detail, verify) => {
    try {
      return [name, { pass: Boolean(verify(new Game(() => .25))), detail }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  };
  return Object.fromEntries([
    check('readyState', 'The bridge starts ready with a connected player and finite stats.', g =>
      g.state().phase === 'ready' && g.state().players['player-1'].connected &&
      g.state().players['player-1'].x === 0 && Object.values(g.stats()).every(Number.isFinite)),
    check('simulationClock', 'Movement updates coordinates and pause freezes the clock. Reading stats is pure.', g => {
      g.action('start');
      g.action({ type: 'move', x: 1, y: 0 });
      g.step(1 / 60);
      const x = g.state().players['player-1'].x;
      const tick = g.stats().tick;
      g.action('pause');
      g.step(1 / 60);
      return x > FIELD.width / 2 && g.stats().tick === tick && tick === 1 && g.action('resume');
    }),
    check('projectileCollision', 'An actual shot can defeat a mite, score points, and create an orb.', g => {
      g.start();
      g.spawn();
      const enemy = g.enemies.items[0];
      Object.assign(enemy, { x: g.player.x, y: g.player.y - 63, hp: 1, entry: 0 });
      for (let i = 0; i < 16; i++) g.step(1 / 60);
      return g.kills === 1 && g.score === 100 && g.xp + g.orbs.items.length > 0;
    }),
    check('upgradeChoice', 'Collecting enough XP freezes play and offers three distinct upgrades.', g => {
      g.start();
      g.orbs.add({ x: g.player.x, y: g.player.y, radius: 6, value: g.xpGoal });
      g.step(1 / 60);
      if (g.state().phase !== 'paused' || new Set(g.choices).size !== 3) return false;
      const option = g.choices[0];
      const upgraded = { ...g.player };
      option.apply(upgraded);
      return g.action({ type: 'upgrade', index: 0 }) && g.phase === 'playing' &&
        Object.keys(upgraded).every(field => upgraded[field] === g.player[field]);
    }),
    check('winAndAdvance', 'Clearing the final wave produces a win and unlocks the next stage action.', g => {
      g.start();
      g.waveIndex = g.stage.waves.length - 1;
      g.remaining = 0;
      for (let i = 0; i < 36; i++) g.step(1 / 30);
      return g.state().result === 'win' && g.action('next_level') && g.stageIndex === 1 &&
        g.phase === 'playing' && g.remaining === g.wave.count;
    }),
    check('lossAndReset', 'Lethal contact reports loss and restart resets the run.', g => {
      g.start();
      g.spawn();
      g.player.hp = 1;
      Object.assign(g.enemies.items[0], { x: g.player.x, y: g.player.y, entry: 0 });
      g.step(1 / 60);
      return g.state().result === 'loss' && g.action('restart') && g.state().result === null &&
        g.player.hp === g.player.maxHp && g.enemies.items.length === 0;
    }),
  ]);
}
