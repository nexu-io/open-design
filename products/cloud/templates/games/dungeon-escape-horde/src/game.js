import { WIDTH, HEIGHT, FIELD, EXIT, HERO, ENEMIES, STAGES, UPGRADES } from './config.js';

const TAU = Math.PI * 2;
export const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const direction = (a, b) => Math.atan2(b.z - a.z, b.x - a.x);
const stageIndex = (index) => clamp(Number.isFinite(index) ? Math.trunc(index) : 0, 0, STAGES.length - 1);
const fitness = (id) => UPGRADES[id].evolution ? 3 : 4;
const levelCost = (level) => 5 + Math.floor((level - 1) * 2.5);

export class Dungeon {
  constructor(random = Math.random) {
    this.random = random;
    this.tick = 0;
    this.reset(0);
    this.phase = 'title';
  }

  reset(index = this.index) {
    this.index = stageIndex(index);
    this.stage = STAGES[this.index];
    this.phase = 'playing';
    this.reason = null;
    this.player = {
      x: WIDTH / 2, z: HEIGHT * 0.55, hp: HERO.health + this.index * 4,
      maxHp: HERO.health + this.index * 4, facing: 1, aim: -Math.PI / 2, invulnerable: 0,
      dash: 0, dashCooldown: 0, dashX: 0, dashZ: -1,
    };
    this.target = null;
    this.input = { x: 0, z: 0 };
    this.elapsed = 0;
    this.spawnTimer = 0.3;
    this.castTimer = 0;
    this.frostTimer = 0;
    this.level = 1;
    this.xp = 0;
    this.kills = 0;
    this.score = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.bestCombo = 0;
    this.exitOpen = false;
    this.guardian = null;
    this.guardianSpawned = false;
    this.upgrades = { arc: 1, frost: 0, halo: 0, haste: 0, mend: 0, stride: 0, magnet: 0 };
    this.offer = [];
    this.events = [];
    this.enemies = [];
    this.bolts = [];
    this.hazards = [];
    this.souls = [];
  }

  getState() {
    const phase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' }[this.phase];
    const { x, z } = this.player;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: phase === 'ready' ? 0 : x, z: phase === 'ready' ? 0 : z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.level, tick: this.tick, kills: this.kills,
      stage: this.index + 1, health: Math.ceil(this.player.hp), combo: this.combo,
      bestCombo: this.bestCombo, elapsed: this.elapsed,
    };
  }

  action(action) {
    const data = typeof action === 'string' ? { type: action } : action;
    if (!data) return false;
    switch (data.type) {
      case 'start':
        if (this.phase === 'playing' || this.phase === 'paused') return false;
        this.reset(data.stage);
        return true;
      case 'restart':
        this.reset();
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.index >= STAGES.length - 1) return false;
        this.reset(this.index + 1);
        return true;
      case 'title':
        this.phase = 'title';
        return true;
      case 'select_stage':
        if (this.phase !== 'title' || !Number.isFinite(data.stage)) return false;
        this.index = stageIndex(data.stage);
        this.stage = STAGES[this.index];
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        this.reason = 'manual';
        this.stop();
        return true;
      case 'resume':
        if (this.phase !== 'paused' || this.reason !== 'manual') return false;
        this.phase = 'playing';
        this.reason = null;
        return true;
      case 'upgrade':
        return this.choose(Number.isInteger(data.index) ? this.offer[data.index] : data.id);
      case 'move':
        if (this.phase !== 'playing' || !Number.isFinite(data.x) || !Number.isFinite(data.z)) return false;
        this.target = { x: clamp(data.x, FIELD.left, FIELD.right), z: clamp(data.z, FIELD.top, FIELD.bottom) };
        return true;
      case 'direction':
        if (this.phase !== 'playing' || !Number.isFinite(data.x) || !Number.isFinite(data.z)) return false;
        this.input = { x: clamp(data.x, -1, 1), z: clamp(data.z, -1, 1) };
        if (this.input.x || this.input.z) this.target = null;
        return true;
      case 'stop':
        this.stop();
        return true;
      case 'dash':
        return this.dash();
      default:
        return false;
    }
  }

  stop() {
    this.target = null;
    this.input = { x: 0, z: 0 };
  }

  dash() {
    const p = this.player;
    if (this.phase !== 'playing' || p.dashCooldown > 0) return false;
    const x = this.target ? this.target.x - p.x : this.input.x;
    const z = this.target ? this.target.z - p.z : this.input.z;
    const angle = x || z ? Math.atan2(z, x) : p.aim;
    p.dashX = Math.cos(angle);
    p.dashZ = Math.sin(angle);
    p.dash = 0.19;
    p.dashCooldown = 2.3;
    this.emit('dash', p);
    return true;
  }

  emit(type, source, extra = {}) {
    this.events.push({ type, x: source.x, z: source.z, ...extra });
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, 0.04);
    this.tick += 1;
    this.elapsed += dt;
    this.comboTimer -= dt;
    if (this.comboTimer <= 0) this.combo = 0;
    this.moveHero(dt);
    if (this.exitOpen && distance(this.player, { x: EXIT.x, z: EXIT.y }) < 28) {
      this.phase = 'victory';
      this.score += 500 + Math.ceil(this.player.hp) * 3;
      this.emit('win', this.player);
      return;
    }
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0 && !this.exitOpen) this.spawnWave();
    if (!this.guardianSpawned && this.elapsed >= this.stage.time) this.spawnGuardian();
    this.cast(dt);
    this.stepBolts(dt);
    this.stepEnemies(dt);
    this.stepHazards(dt);
    this.enemies = this.enemies.filter((enemy) => enemy.hp > 0);
    if (this.phase === 'playing') this.collect(dt);
  }

  moveHero(dt) {
    const p = this.player;
    p.invulnerable = Math.max(0, p.invulnerable - dt);
    p.dashCooldown = Math.max(0, p.dashCooldown - dt);
    const x = this.target ? this.target.x - p.x : this.input.x;
    const z = this.target ? this.target.z - p.z : this.input.z;
    const amount = Math.hypot(x, z);
    const speed = HERO.speed * (1 + this.upgrades.stride * 0.12);
    const travel = this.target ? Math.min(amount, speed * dt) : speed * dt;
    if (p.dash > 0) {
      const dashTravel = 510 * Math.min(p.dash, dt);
      p.x += p.dashX * dashTravel;
      p.z += p.dashZ * dashTravel;
      p.dash = Math.max(0, p.dash - dt);
    } else if (amount > 0.05) {
      p.x += x / amount * travel;
      p.z += z / amount * travel;
      p.aim = Math.atan2(z, x);
      if (Math.abs(x) > 0.05) p.facing = Math.sign(x);
    }
    p.x = clamp(p.x, FIELD.left, FIELD.right);
    p.z = clamp(p.z, FIELD.top, FIELD.bottom);
  }

  spawn(kind, x, z, boss = false) {
    const base = ENEMIES[kind];
    const hp = boss ? this.stage.hp : Math.round(base.health * (1 + this.index * 0.038));
    const enemy = {
      ...base, kind, x, z, boss, hp, maxHp: hp, slow: 0, flash: 0, scorch: 0,
      radius: boss ? 27 : base.radius, offset: this.random() * TAU,
      speed: boss ? 51 + this.index : base.speed + this.index * 0.8,
      attack: 3, windup: 0, heading: 0,
    };
    this.enemies.push(enemy);
    return enemy;
  }

  spawnWave() {
    const progress = this.elapsed / this.stage.time;
    const band = this.stage.bands[Math.min(2, Math.floor(progress * 3))].split(' ');
    const count = progress < 0.24 ? 2 : Math.min(6, 3 + Math.floor(progress * 2) + Math.floor(this.index / 5));
    const side = Math.floor(this.random() * 4);
    this.spawnTimer = this.stage.pace * (this.guardianSpawned ? 1.7 : 1 - Math.min(progress, 1) * 0.28);
    for (let i = 0; i < count && this.enemies.length < 70; i += 1) {
      const edge = this.stage.pattern === 'flanks' ? (side + 2 * (i % 2)) % 4 : side;
      const along = this.stage.pattern === 'corners' ? (side % 2 ? 0.83 : 0.17) + this.random() * 0.13 : this.random();
      const x = edge % 2 === 0 ? 12 + along * (WIDTH - 24) : edge === 1 ? WIDTH + 16 : -16;
      const z = edge % 2 === 1 ? FIELD.top + along * (HEIGHT - FIELD.top - 15) : edge === 0 ? FIELD.top - 24 : HEIGHT + 16;
      this.spawn(band[Math.floor(this.random() * band.length)], x, z);
    }
  }

  spawnGuardian() {
    const p = this.player;
    this.guardianSpawned = true;
    this.guardian = this.spawn(this.stage.guardian, WIDTH / 2, p.z > HEIGHT / 2 ? FIELD.top - 21 : HEIGHT + 16, true);
    this.emit('guardian', this.guardian);
  }

  nearest(origin, range, ignore) {
    let closest = null;
    let best = range;
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0 || enemy === ignore) continue;
      const gap = distance(origin, enemy);
      if (gap < best) {
        best = gap;
        closest = enemy;
      }
    }
    return closest;
  }

  orbit() {
    const rank = this.upgrades.halo;
    if (!rank) return [];
    const radius = rank === 3 ? 69 : 47 + rank * 5;
    return Array.from({ length: rank === 3 ? 3 : 2 }, (_, index) => {
      const angle = this.elapsed * (2.3 + rank * 0.24) + index * TAU / (rank === 3 ? 3 : 2);
      return { x: this.player.x + Math.cos(angle) * radius, z: this.player.z + Math.sin(angle) * radius, angle };
    });
  }

  cast(dt) {
    this.castTimer -= dt;
    this.frostTimer -= dt;
    const p = this.player;
    const arc = this.upgrades.arc;
    const target = this.castTimer <= 0 && this.nearest(p, 275);
    if (target) {
      this.castTimer = HERO.castDelay / (1 + this.upgrades.haste * 0.19);
      const angle = direction(p, target);
      const offsets = arc === 3 ? [0, -0.2, 0.2] : arc === 2 ? [0, 0.24] : [0];
      for (const offset of offsets) {
        this.bolts.push({
          x: p.x, z: p.z - 2, angle: angle + offset, ttl: 0.8, hits: [],
          damage: HERO.damage + this.index * 2 + (arc - 1) * 10,
          pierce: arc === 3 ? 2 : 1,
        });
      }
      this.emit('cast', p);
    }
    const frost = this.upgrades.frost;
    const range = 76 + frost * 18;
    if (frost && this.frostTimer <= 0 && this.nearest(p, range)) {
      this.frostTimer = frost === 3 ? 1.53 : 2.65 - frost * 0.24;
      this.emit('frost', p, { radius: range });
      for (const enemy of this.enemies) {
        if (distance(enemy, p) > range) continue;
        enemy.slow = 1.6;
        this.damage(enemy, 13 + frost * 9, 'frost');
      }
    }
    const orbit = this.orbit();
    for (const enemy of this.enemies) {
      enemy.scorch -= dt;
      if (enemy.hp > 0 && enemy.scorch <= 0 && orbit.some((blade) => distance(blade, enemy) < enemy.radius + 8)) {
        enemy.scorch = 0.33;
        this.damage(enemy, 13 + this.upgrades.halo * 8, 'halo');
      }
    }
  }

  stepBolts(dt) {
    for (const bolt of this.bolts) {
      bolt.ttl -= dt;
      bolt.x += Math.cos(bolt.angle) * 350 * dt;
      bolt.z += Math.sin(bolt.angle) * 350 * dt;
      for (const enemy of this.enemies) {
        if (bolt.pierce <= 0 || enemy.hp <= 0 || bolt.hits.includes(enemy) || distance(bolt, enemy) > enemy.radius + 4) continue;
        bolt.hits.push(enemy);
        bolt.pierce -= 1;
        this.damage(enemy, bolt.damage, 'arc');
        if (this.upgrades.arc === 3 && bolt.hits.length === 1) {
          const chained = this.nearest(enemy, 72, enemy);
          if (chained) {
            this.emit('chain', enemy, { endX: chained.x, endZ: chained.z });
            this.damage(chained, bolt.damage * 0.44, 'arc');
          }
        }
      }
    }
    this.bolts = this.bolts.filter((bolt) => bolt.ttl > 0 && bolt.pierce > 0);
  }

  stepEnemies(dt) {
    const p = this.player;
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0 || this.phase !== 'playing') continue;
      enemy.flash = Math.max(0, enemy.flash - dt);
      enemy.slow -= dt;
      enemy.heading = direction(enemy, p);
      if (enemy.boss) this.guardianAttack(enemy, dt);
      const stride = enemy.speed * dt * (enemy.slow > 0 ? 0.55 : 1);
      const sway = enemy.kind === 'wraith' ? 0.32 * Math.sin(this.elapsed * 5 + enemy.offset) : 0;
      if (enemy.windup <= 0) {
        enemy.x += Math.cos(enemy.heading + sway) * stride;
        enemy.z += Math.sin(enemy.heading + sway) * stride;
      }
      if (distance(enemy, p) < enemy.radius + HERO.radius - 3) this.hurt(enemy.boss ? 26 : enemy.damage);
    }
    // Keep silhouettes readable when a group approaches from one edge.
    for (let i = 0; i < this.enemies.length; i += 1) {
      const a = this.enemies[i];
      if (a.hp <= 0) continue;
      for (let j = i + 1; j < this.enemies.length; j += 1) {
        const b = this.enemies[j];
        if (b.hp <= 0) continue;
        const gap = distance(a, b);
        const spacing = (a.radius + b.radius) * 0.78;
        if (gap >= spacing) continue;
        const angle = gap > 0 ? direction(a, b) : b.offset;
        const push = (spacing - gap) * dt * 5;
        const x = Math.cos(angle) * push;
        const z = Math.sin(angle) * push;
        if (!a.boss) { a.x -= x; a.z -= z; }
        if (!b.boss) { b.x += x; b.z += z; }
      }
    }
  }

  guardianAttack(enemy, dt) {
    enemy.attack -= dt;
    if (enemy.windup > 0) {
      enemy.windup -= dt;
      if (enemy.windup > 0) return;
      const count = 8 + Math.floor(this.index / 2);
      for (let i = 0; i < count; i += 1) {
        const angle = i * TAU / count + enemy.offset;
        this.hazards.push({ x: enemy.x, z: enemy.z, angle, speed: 105 + this.index * 6, ttl: 5 });
      }
      this.emit('pulse', enemy, { radius: 108 });
      enemy.attack = enemy.hp < enemy.maxHp / 2 ? 2.35 : 3.5;
    } else if (enemy.attack <= 0) {
      enemy.windup = 0.85;
      this.emit('warn', enemy);
    }
  }

  stepHazards(dt) {
    for (const hazard of this.hazards) {
      hazard.ttl -= dt;
      hazard.x += Math.cos(hazard.angle) * hazard.speed * dt;
      hazard.z += Math.sin(hazard.angle) * hazard.speed * dt;
      if (this.phase === 'playing' && distance(hazard, this.player) < HERO.radius + 5) {
        this.hurt(17);
        hazard.ttl = 0;
      }
    }
    this.hazards = this.hazards.filter((hazard) => hazard.ttl > 0 && hazard.x > -20 && hazard.x < WIDTH + 20 && hazard.z > 60 && hazard.z < HEIGHT + 20);
  }

  hurt(amount) {
    const p = this.player;
    if (p.invulnerable > 0 || p.dash > 0) return;
    p.hp = Math.max(0, p.hp - amount);
    p.invulnerable = 0.82;
    this.emit('hurt', p);
    if (p.hp === 0) {
      this.phase = 'gameover';
      this.emit('loss', p);
    }
  }

  damage(enemy, amount, element) {
    if (enemy.hp <= 0) return;
    enemy.hp = Math.max(0, enemy.hp - amount);
    enemy.flash = 0.1;
    if (enemy.hp > 0) {
      this.emit('hit', enemy, { element });
      return;
    }
    this.kills += 1;
    this.combo += 1;
    this.comboTimer = 2.4;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const points = (enemy.boss ? 650 : enemy.score) * Math.min(4, 1 + Math.floor(this.combo / 6));
    this.score += points;
    this.emit('kill', enemy, { kind: enemy.kind, points, combo: this.combo, boss: enemy.boss });
    if (enemy.boss) {
      this.exitOpen = true;
      this.hazards.length = 0;
      this.emit('gate', { x: EXIT.x, z: EXIT.y });
    } else if (this.souls.length < 95) {
      this.souls.push({
        x: clamp(enemy.x, FIELD.left, FIELD.right), z: clamp(enemy.z, FIELD.top, FIELD.bottom),
        xp: enemy.xp, age: 0, pulled: false, heal: this.kills % 13 === 0,
      });
    }
  }

  collect(dt) {
    const p = this.player;
    const radius = 64 + this.upgrades.magnet * 24;
    let gathered = 0;
    for (const soul of this.souls) {
      soul.age += dt;
      const gap = distance(soul, p);
      soul.pulled ||= gap < radius;
      if (soul.pulled && gap > 13) {
        const speed = Math.min(gap, 260 * dt);
        soul.x += (p.x - soul.x) / gap * speed;
        soul.z += (p.z - soul.z) / gap * speed;
      } else if (gap <= 13) {
        gathered += soul.xp;
        soul.taken = true;
        if (soul.heal) p.hp = Math.min(p.maxHp, p.hp + 22);
      }
    }
    this.souls = this.souls.filter((soul) => !soul.taken && soul.age < 36);
    if (gathered) {
      this.xp += gathered;
      this.emit('soul', p);
    }
    this.checkLevel();
  }

  checkLevel() {
    if (this.exitOpen || this.xp < levelCost(this.level)) return;
    const pool = Object.keys(UPGRADES).filter((id) => this.upgrades[id] < fitness(id));
    if (!pool.length) return;
    this.xp -= levelCost(this.level);
    this.level += 1;
    this.offer = [];
    const active = pool.filter((id) => UPGRADES[id].evolution && this.upgrades[id] > 0);
    const opening = active[Math.floor(this.random() * active.length)];
    if (opening) {
      this.offer.push(opening);
      pool.splice(pool.indexOf(opening), 1);
    }
    while (pool.length && this.offer.length < 3) {
      this.offer.push(pool.splice(Math.floor(this.random() * pool.length), 1)[0]);
    }
    this.phase = 'paused';
    this.reason = 'upgrade';
    this.stop();
    this.emit('level', this.player);
  }

  choose(id) {
    if (this.reason !== 'upgrade' || this.phase !== 'paused' || !this.offer.includes(id)) return false;
    this.upgrades[id] += 1;
    if (id === 'mend') {
      this.player.maxHp += 15;
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 35);
    }
    if (this.upgrades[id] === 3 && UPGRADES[id].evolution) this.emit('evolve', this.player, { name: UPGRADES[id].evolution });
    this.offer = [];
    this.phase = 'playing';
    this.reason = null;
    return true;
  }

  get xpGoal() { return levelCost(this.level); }
}

export function runSelfTests() {
  function check(detail, test) {
    try { return { pass: test(new Dungeon(() => 0.39)) === true, detail }; }
    catch (error) { return { pass: false, detail: detail + ' (' + error.message + ')' }; }
  }

  return {
    readyState: check('Ready exposes a connected local player at the origin.', (game) => {
      const state = game.getState();
      const player = state.players[state.selfId];
      return state.selfId === 'player-1' && state.phase === 'ready' && state.result === null &&
        player.connected && player.x === 0 && player.z === 0;
    }),
    liveTick: check('Only running simulation advances the tick. Pausing and polling do not.', (game) => {
      game.action('start');
      game.step(.02);
      game.getStats();
      game.action('pause');
      game.step(.02);
      if (game.getStats().tick !== 1 || game.getState().phase !== 'paused') return false;
      game.action('resume');
      game.step(.02);
      return game.getStats().tick === 2;
    }),
    boundedMovement: check('Drag targets clamp to the field and dash observes cooldown.', (game) => {
      game.action('start');
      game.action({ type: 'move', x: -300, z: game.player.z });
      const dashed = game.action('dash') && !game.action('dash');
      for (let i = 0; i < 60; i += 1) game.step(.02);
      return dashed && game.getState().players['player-1'].x === FIELD.left;
    }),
    autoCast: check('An automatic bolt defeats a skeleton and awards points and a soul.', (game) => {
      game.action('start');
      const { x, z } = game.player;
      game.spawn('bone', x + 49, z);
      for (let i = 0; i < 12; i += 1) game.step(.02);
      const souls = game.xp + game.souls.reduce((total, soul) => total + soul.xp, 0);
      return game.kills === 1 && game.score === ENEMIES.bone.score && souls === ENEMIES.bone.xp;
    }),
    evolution: check('Collected souls open a draft, and a third weapon rank evolves Crypt Spark.', (game) => {
      game.action('start');
      for (let i = 0; i < 2; i += 1) {
        game.souls.push({ x: game.player.x, z: game.player.z, xp: game.xpGoal, age: 0 });
        game.step(.02);
        if (game.reason !== 'upgrade' || game.offer.length !== 3 || game.action('resume')) return false;
        if (!game.action({ type: 'upgrade', id: 'arc' })) return false;
      }
      return game.level === 3 && game.upgrades.arc === 3 && game.events.some((event) => event.type === 'evolve');
    }),
    guardianEscape: check('The guardian opens an exit and entering it wins and enables the next crypt.', (game) => {
      game.action('start');
      game.elapsed = game.stage.time;
      game.step(.02);
      if (!game.guardian || game.exitOpen || game.action('next_level')) return false;
      game.damage(game.guardian, game.guardian.maxHp, 'arc');
      game.player.x = EXIT.x;
      game.player.z = EXIT.y;
      game.step(.02);
      return game.getState().result === 'win' && game.action('next_level') && game.index === 1;
    }),
    defeatAndRestart: check('Fatal damage loses the run and restart clears damage, score, and enemies.', (game) => {
      game.action({ type: 'start', stage: 3 });
      game.hurt(game.player.maxHp);
      if (game.getState().result !== 'loss') return false;
      game.action('restart');
      return game.getState().phase === 'playing' && game.player.hp === game.player.maxHp &&
        game.index === 3 && game.score === 0 && game.enemies.length === 0;
    }),
  };
}
