import { BUILD, ENEMIES, FIELD, PADS, STAGES, SURVIVOR } from './config.js';

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const lanes = [-4.45, -.8, 3.6, 1.5, -2.9, 4.55, -.1];

export class Game {
  constructor() {
    this.reset(0, 'ready');
  }

  reset(level = this.level, phase = 'playing') {
    this.level = clamp(Number.isInteger(level) ? level : 0, 0, STAGES.length - 1);
    this.stage = STAGES[this.level];
    this.phase = phase;
    this.player = { x: 0, z: 4.6, yaw: Math.PI, health: SURVIVOR.health, cooldown: .1, hit: 0, moving: 0 };
    this.barricade = SURVIVOR.barricade;
    this.cash = this.stage.cash;
    this.score = 0;
    this.kills = 0;
    this.tick = 0;
    this.wave = 0;
    this.cursor = 0;
    this.spawnClock = 1.15;
    this.combo = 0;
    this.comboClock = 0;
    this.enemies = [];
    this.loot = [];
    this.events = [];
    this.pads = PADS.map(pad => ({ ...pad, built: false, progress: 0, cooldown: 0, yaw: Math.PI }));
    this.serial = 0;
    this.upgraded = false;
    this.expanded = false;
    this.dashClock = 0;
  }

  emit(type, data = {}) {
    this.events.push({ type, ...data });
  }

  spawn(kind) {
    const id = this.serial++;
    const spec = ENEMIES[kind];
    const health = spec.health * (1 + this.level * .025);
    const enemy = {
      id, kind, x: lanes[(id + this.level * 2) % lanes.length], z: FIELD.spawnZ - (id % 3) * .35,
      yaw: 0, health, maxHealth: health, speed: spec.speed * (1 + this.level * .021), stun: 0, attack: .5,
    };
    this.enemies.push(enemy);
    return enemy;
  }

  dash() {
    if (this.phase === 'playing' && this.dashClock <= 0) {
      this.dashClock = 2.85;
      this.emit('dash', this.player);
    }
  }

  step(dt, input = { x: 0, z: 0 }) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    this.move(dt, input);
    this.dispatch(dt);
    if (this.phase === 'win') return;
    this.updateEnemies(dt);
    if (this.phase === 'loss') return;
    this.comboClock -= dt;
    if (this.comboClock <= 0) this.combo = 0;
    this.fire(this.player, dt, SURVIVOR.range + (this.upgraded ? 1.6 : 0), this.upgraded ? .17 : SURVIVOR.cadence,
      SURVIVOR.damage + (this.upgraded ? 19 : 0), false);
    this.collect(dt);
    this.updatePads(dt);
  }

  move(dt, input) {
    const p = this.player;
    const length = Math.hypot(input.x, input.z);
    const speed = SURVIVOR.speed * (this.dashClock > 2.62 ? 2.25 : 1);
    this.dashClock -= dt;
    p.moving = Math.min(length, 1);
    if (length > .015) {
      p.x = clamp(p.x + input.x / Math.max(1, length) * speed * dt, -FIELD.halfWidth, FIELD.halfWidth);
      p.z = clamp(p.z + input.z / Math.max(1, length) * speed * dt, this.expanded ? FIELD.expandedFront : FIELD.front, FIELD.barricadeZ - .5);
      p.yaw = Math.atan2(input.x, input.z);
    }
    p.hit -= dt;
  }

  dispatch(dt) {
    const wave = this.stage.waves[this.wave];
    this.spawnClock -= dt;
    if (this.cursor < wave.length) {
      if (this.spawnClock <= 0) {
        this.spawn(wave[this.cursor++]);
        this.spawnClock = this.stage.cadence;
      }
      return;
    }
    if (this.enemies.length) return;
    if (this.wave === this.stage.waves.length - 1) {
      if (this.spawnClock > -1.25) return;
      this.phase = 'win';
      this.score += Math.round(this.barricade) * 5;
      this.emit('win');
    } else if (this.spawnClock <= -2.5) {
      this.wave++;
      this.cursor = 0;
      this.spawnClock = .45;
      this.emit('wave');
    }
  }

  updateEnemies(dt) {
    const p = this.player;
    for (const enemy of this.enemies) {
      const engagesPlayer = distance(enemy, p) < 2.5;
      const target = engagesPlayer ? p : { x: enemy.x * .985, z: FIELD.barricadeZ };
      const length = distance(enemy, target);
      enemy.stun -= dt;
      enemy.attack -= dt;
      enemy.yaw = Math.atan2(target.x - enemy.x, target.z - enemy.z);
      const reach = engagesPlayer ? .76 : .84;
      if (length > reach) {
        const stride = Math.min(length - reach, enemy.speed * dt * (enemy.stun > 0 ? .22 : 1));
        enemy.x += (target.x - enemy.x) / length * stride;
        enemy.z += (target.z - enemy.z) / length * stride;
      } else if (enemy.attack <= 0) {
        const damage = ENEMIES[enemy.kind].damage;
        enemy.attack = .88;
        if (engagesPlayer && p.hit <= 0 && this.dashClock <= 2.62) {
          p.health = Math.max(0, p.health - damage);
          p.hit = SURVIVOR.hitCooldown;
          this.emit('hurt', p);
        } else if (!engagesPlayer) {
          this.barricade = Math.max(0, this.barricade - damage);
          this.emit('breach', enemy);
        }
      }
    }
    if (p.health <= 0 || this.barricade <= 0) {
      this.phase = 'loss';
      this.emit('loss');
    }
  }

  fire(source, dt, range, cadence, damage, turret) {
    source.cooldown -= dt;
    let nearest = range;
    let target;
    for (const enemy of this.enemies) {
      const gap = distance(enemy, source);
      if (gap < nearest) {
        nearest = gap;
        target = enemy;
      }
    }
    if (!target) return;
    source.yaw = Math.atan2(target.x - source.x, target.z - source.z);
    if (source.cooldown > 0) return;
    source.cooldown = cadence;
    target.health -= damage;
    target.stun = .105;
    this.emit('shot', { x: source.x, z: source.z, yaw: source.yaw, tx: target.x, tz: target.z, scale: ENEMIES[target.kind].scale, turret });
    if (target.health > 0) return;

    const spec = ENEMIES[target.kind];
    this.enemies.splice(this.enemies.indexOf(target), 1);
    this.kills++;
    this.combo++;
    this.comboClock = SURVIVOR.comboWindow;
    const points = spec.points + 20 * Math.min(this.combo - 1, 9);
    this.score += points;
    this.loot.push({ id: target.id, x: target.x, z: target.z, value: spec.cash, life: 17, attracted: false });
    this.emit('kill', { ...target, points, combo: this.combo });
  }

  collect(dt) {
    const p = this.player;
    this.loot = this.loot.filter(drop => {
      const length = distance(drop, p);
      drop.life -= dt;
      if (length < SURVIVOR.pickup) drop.attracted = true;
      if (length < .35) {
        this.cash += drop.value;
        this.emit('cash', { x: p.x, z: p.z, value: drop.value });
        return false;
      }
      if (drop.attracted) {
        const stride = Math.min(length, dt * 11);
        drop.x += (p.x - drop.x) / length * stride;
        drop.z += (p.z - drop.z) / length * stride;
      }
      return drop.life > 0;
    });
  }

  updatePads(dt) {
    for (const pad of this.pads) {
      if (pad.built) {
        if (pad.kind === 'turret') this.fire(pad, dt, BUILD.turretRange, BUILD.turretCadence, BUILD.turretDamage, true);
        continue;
      }
      if (distance(pad, this.player) > BUILD.radius || this.cash < pad.cost) {
        pad.progress = 0;
        continue;
      }
      pad.progress += dt / BUILD.duration;
      if (pad.progress < 1) continue;
      pad.built = true;
      this.cash -= pad.cost;
      if (pad.kind === 'weapon') this.upgraded = true;
      if (pad.kind === 'zone') {
        this.expanded = true;
        this.barricade = Math.min(SURVIVOR.barricade, this.barricade + 30);
      }
      this.emit('build', pad);
    }
  }
}

export function runSelfTests() {
  const test = (detail, check) => {
    try { return { pass: Boolean(check(new Game())), detail }; }
    catch (error) { return { pass: false, detail: `${detail}: ${error.message}` }; }
  };
  return {
    movement: test('Movement respects the active perimeter.', game => {
      game.reset();
      for (let i = 0; i < 100; i++) game.move(.04, { x: -1, z: -1 });
      return game.player.x === -FIELD.halfWidth && game.player.z === FIELD.front;
    }),
    combat: test('Auto-fire kills a target and creates a cash drop.', game => {
      game.reset();
      const enemy = game.spawn('runner');
      Object.assign(enemy, { x: 0, z: 1 });
      game.fire(game.player, .5, 12, .25, 50, false);
      return game.kills === 1 && game.score > 0 && game.loot.length === 1;
    }),
    loot: test('Cash drops pull toward the survivor and credit exactly once.', game => {
      game.reset();
      game.loot.push({ x: 1, z: game.player.z, value: 20, life: 5 });
      for (let i = 0; i < 8; i++) game.collect(.04);
      return game.cash === game.stage.cash + 20 && game.loot.length === 0;
    }),
    construction: test('Turrets build once and the perimeter upgrade increases movement range.', game => {
      game.reset();
      game.cash = 250;
      const [turret, , , gate] = game.pads;
      for (const pad of [turret, gate]) {
        Object.assign(game.player, { x: pad.x, z: pad.z });
        for (let i = 0; i < 30; i++) game.updatePads(.04);
      }
      for (let i = 0; i < 100; i++) game.move(.04, { x: 0, z: -1 });
      return turret.built && gate.built && game.player.z === FIELD.expandedFront && game.cash === 250 - turret.cost - gate.cost;
    }),
    waves: test('All ten stages contain valid waves and a cleared finale wins.', game => {
      const valid = STAGES.length === 10 && STAGES.every(stage => stage.waves.every(wave => wave.length && wave.every(kind => ENEMIES[kind])));
      game.reset(9);
      game.wave = game.stage.waves.length - 1;
      game.cursor = game.stage.waves.at(-1).length;
      game.spawnClock = -2;
      game.dispatch(.04);
      return valid && game.phase === 'win';
    }),
    loss: test('An infected attack can break a damaged barricade.', game => {
      game.reset();
      const enemy = game.spawn('brute');
      Object.assign(enemy, { x: 4, z: FIELD.barricadeZ - .2, attack: 0 });
      game.barricade = 1;
      game.updateEnemies(.04);
      return game.phase === 'loss' && game.barricade === 0;
    }),
    liveTick: test('Only active simulation advances the tick.', game => {
      game.step(.04);
      game.reset();
      game.step(.04);
      game.phase = 'paused';
      game.step(.04);
      return game.tick === 1;
    }),
  };
}
