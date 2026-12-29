import { FIELD, HEIGHT, HERO, PERKS, RAIDERS, STAGES, WIDTH, XP_TARGET } from './config.js';

const TAU = Math.PI * 2;
const cap = (n, min, max) => Math.max(min, Math.min(max, n));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const aim = (a, b) => Math.atan2(b.z - a.z, b.x - a.x);

export class IslandGame {
  constructor(random = Math.random, emit = () => {}) {
    this.random = random;
    this.emit = emit;
    this.stage = 0;
    this.tick = 0;
    this.title();
  }

  title() {
    this.phase = 'title';
    this.player = null;
    this.score = this.kills = this.elapsed = 0;
    this.enemies = [];
    this.shots = [];
    this.flares = [];
    this.gems = [];
  }

  start(stage = this.stage, carry = false) {
    if (!Number.isInteger(stage) || !STAGES[stage]) return false;
    const previous = carry ? this.player : null;
    this.stage = stage;
    this.player = {
      x: WIDTH / 2, z: HEIGHT * .59, angle: -Math.PI / 2, moving: false,
      level: previous?.level ?? 1, xp: previous?.xp ?? 0, perks: { ...previous?.perks },
      maxHp: previous?.maxHp ?? HERO.hp, hp: previous ? Math.min(previous.maxHp, previous.hp + 45) : HERO.hp,
      charge: 100, cooldown: 0, shield: 0
    };
    this.score = 0;
    this.kills = 0;
    this.elapsed = 0;
    this.combo = 0;
    this.chainTime = 0;
    this.wave = -1;
    this.interlude = 0;
    this.enemies = [];
    this.shots = [];
    this.flares = [];
    this.gems = [];
    this.choices = [];
    this.phase = 'playing';
    this.advanceWave();
    return true;
  }

  advanceWave() {
    const stage = STAGES[this.stage];
    if (this.wave + 1 >= stage.waves.length) {
      this.phase = 'victory';
      this.flares = [];
      this.emit('victory', this.player);
      return;
    }
    this.wave++;
    const [name, seconds] = stage.waves[this.wave];
    this.waveTime = seconds;
    this.spawnTime = .55;
    this.squads = 0;
    this.interlude = 0;
    if (stage.captain && this.wave === stage.waves.length - 1) this.addEnemy('boss', 0, WIDTH / 2, stage.captain);
    this.emit('wave', { name, wave: this.wave + 1 });
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  next() {
    return this.phase === 'victory' && this.start(this.stage + 1, true);
  }

  stats() {
    return {
      tick: this.tick, score: this.score ?? 0, level: this.player?.level ?? 1,
      kills: this.kills ?? 0, stage: this.stage + 1, wave: (this.phase === 'title' ? -1 : this.wave) + 1,
      health: Math.ceil(this.player?.hp ?? HERO.hp), elapsed: Math.floor(this.elapsed ?? 0)
    };
  }

  addEnemy(kind, edge, along, name = RAIDERS[kind].name) {
    const spec = RAIDERS[kind];
    const { threat } = STAGES[this.stage];
    const x = [along, WIDTH + spec.radius, along, -spec.radius][edge];
    const z = [FIELD.top - spec.radius - 19, along, HEIGHT + spec.radius, along][edge];
    const maxHp = Math.round(spec.hp * threat);
    this.enemies.push({
      kind, name, x, z, hp: maxHp, maxHp, radius: spec.radius, angle: 0, hit: 0,
      speed: spec.speed * (1 + (threat - 1) * .46), seed: this.random() * TAU,
      shot: spec.shot ? 1.2 + this.random() * 1.5 : 0
    });
  }

  spawnSquad() {
    const [, , amount, , formation, roster] = STAGES[this.stage].waves[this.wave];
    const start = formation === 'shore' ? (this.squads % 3 ? 0 : 2) : Math.floor(this.random() * 4);
    for (let i = 0; i < amount && this.enemies.length < 112; i++) {
      const edge = (start + (formation === 'ring' ? i : formation === 'pincer' ? (i % 2) * 2 : 0)) % 4;
      const along = edge % 2 ? 126 + this.random() * 445 : 27 + this.random() * (WIDTH - 54);
      this.addEnemy(roster[(i + this.squads) % roster.length], edge, along);
    }
    this.squads++;
  }

  fire() {
    const p = this.player;
    const reach = HERO.reach;
    let target = null;
    let best = reach * reach;
    for (const enemy of this.enemies) {
      const d = (enemy.x - p.x) ** 2 + (enemy.z - p.z) ** 2;
      if (d < best) { target = enemy; best = d; }
    }
    if (!target) return;
    p.angle = aim(p, target);
    const count = 1 + (p.perks.scatter ?? 0);
    for (let i = 0; i < count; i++) {
      const angle = p.angle + (i - (count - 1) / 2) * .16;
      this.shots.push({
        x: p.x + Math.cos(angle) * 15, z: p.z + Math.sin(angle) * 15,
        dx: Math.cos(angle) * 500, dz: Math.sin(angle) * 500, life: .61,
        damage: HERO.damage + (p.perks.power ?? 0) * 8,
        hits: 1 + (p.perks.pierce ?? 0), touched: new Set()
      });
    }
    p.cooldown = HERO.cadence * .8 ** (p.perks.rapid ?? 0);
    this.emit('shot', p);
  }

  pulse() {
    const p = this.player;
    if (this.phase !== 'playing' || p.charge < 100) return false;
    const power = p.perks.pulse ?? 0;
    const range = 118 + power * 8;
    p.charge = 0;
    this.emit('pulse', { x: p.x, z: p.z, range });
    for (const enemy of this.enemies) {
      const d = distance(p, enemy);
      if (d < range + enemy.radius) {
        this.hit(enemy, 62 + power * 23);
        const angle = aim(p, enemy);
        enemy.x += Math.cos(angle) * 30;
        enemy.z += Math.sin(angle) * 30;
      }
    }
    this.flares = this.flares.filter(shot => distance(shot, p) > range);
    this.removeDowned();
    return true;
  }

  hit(enemy, damage) {
    if (enemy.hp <= 0) return;
    enemy.hp -= damage;
    enemy.hit = .11;
    if (enemy.hp > 0) this.emit('hit', enemy);
  }

  removeDowned() {
    const p = this.player;
    this.enemies = this.enemies.filter(enemy => {
      if (enemy.hp > 0) return true;
      const spec = RAIDERS[enemy.kind];
      this.combo++;
      this.chainTime = 2.8;
      const points = Math.round(spec.points * (1 + Math.min(8, this.combo - 1) * .12));
      this.score += points;
      this.kills++;
      p.charge = Math.min(100, p.charge + 5 + (p.perks.pulse ?? 0) * 1.5);
      this.gems.push({ x: enemy.x, z: enemy.z, value: spec.xp, seed: this.random() * TAU });
      this.emit('down', { ...enemy, points, combo: this.combo });
      return false;
    });
  }

  hurt(amount) {
    const p = this.player;
    if (p.shield > 0) return;
    p.shield = .68;
    p.hp = Math.max(0, p.hp - amount);
    this.emit('hurt', p);
    if (!p.hp) {
      this.phase = 'gameover';
      this.emit('loss', p);
    }
  }

  moveRaiders(dt) {
    const p = this.player;
    for (let index = 0; index < this.enemies.length; index++) {
      const enemy = this.enemies[index];
      const spec = RAIDERS[enemy.kind];
      const angle = aim(enemy, p);
      const d = distance(enemy, p);
      enemy.angle = angle;
      enemy.hit = Math.max(0, enemy.hit - dt);
      const pace = spec.shot && d < (enemy.kind === 'boss' ? 108 : 151) ? -.24 : 1;
      enemy.x += Math.cos(angle) * enemy.speed * dt * pace;
      enemy.z += Math.sin(angle) * enemy.speed * dt * pace;
      for (let j = Math.max(0, index - 16); j < index; j++) {
        const other = this.enemies[j];
        const dx = enemy.x - other.x;
        const dz = enemy.z - other.z;
        const gap = Math.hypot(dx, dz);
        const overlap = (enemy.radius + other.radius) * .85 - gap;
        if (overlap > 0 && gap > .001) {
          const push = Math.min(overlap * .25, dt * 94) / gap;
          enemy.x += dx * push;
          enemy.z += dz * push;
          other.x -= dx * push;
          other.z -= dz * push;
        }
      }
      if (d < enemy.radius + HERO.radius) this.hurt(spec.damage);
      if (this.phase !== 'playing') return;
      if (!spec.shot || d > 255) continue;
      enemy.shot -= dt;
      if (enemy.shot > 0) continue;
      enemy.shot = spec.shot;
      const spread = enemy.kind === 'boss' ? [-.22, 0, .22] : [0];
      for (const offset of spread) {
        this.flares.push({
          x: enemy.x + Math.cos(angle) * enemy.radius, z: enemy.z + Math.sin(angle) * enemy.radius,
          dx: Math.cos(angle + offset) * 122, dz: Math.sin(angle + offset) * 122,
          life: 3.2, damage: enemy.kind === 'boss' ? 16 : 12
        });
      }
      this.emit('flare', enemy);
    }
  }

  moveShots(dt) {
    this.shots = this.shots.filter(shot => {
      const oldX = shot.x;
      const oldZ = shot.z;
      shot.x += shot.dx * dt;
      shot.z += shot.dz * dt;
      shot.life -= dt;
      const dx = shot.x - oldX;
      const dz = shot.z - oldZ;
      const span = dx * dx + dz * dz;
      const contacts = [];
      for (const enemy of this.enemies) {
        if (enemy.hp <= 0 || shot.touched.has(enemy)) continue;
        const t = span ? cap(((enemy.x - oldX) * dx + (enemy.z - oldZ) * dz) / span, 0, 1) : 0;
        if (Math.hypot(oldX + t * dx - enemy.x, oldZ + t * dz - enemy.z) < enemy.radius + 3) contacts.push({ enemy, t });
      }
      contacts.sort((a, b) => a.t - b.t);
      for (const { enemy } of contacts) {
        shot.touched.add(enemy);
        this.hit(enemy, shot.damage);
        if (!--shot.hits) return false;
      }
      return shot.life > 0 && shot.x > -30 && shot.x < WIDTH + 30 && shot.z > -30 && shot.z < HEIGHT + 30;
    });
    this.removeDowned();
    this.flares = this.flares.filter(shot => {
      shot.x += shot.dx * dt;
      shot.z += shot.dz * dt;
      shot.life -= dt;
      if (distance(shot, this.player) < HERO.radius + 5) {
        if (this.phase === 'playing') this.hurt(shot.damage);
        return false;
      }
      return shot.life > 0 && shot.x > -20 && shot.x < WIDTH + 20 && shot.z > -20 && shot.z < HEIGHT + 20;
    });
  }

  collect(dt, pull) {
    const p = this.player;
    const magnet = HERO.magnet + (p.perks.magnet ?? 0) * 32;
    let gained = 0;
    this.gems = this.gems.filter(gem => {
      const d = distance(gem, p);
      if (d < 16) { gained += gem.value; return false; }
      if (d < magnet || pull) {
        const step = Math.min(d, dt * (pull ? 720 : 240 + (magnet - d) * 4));
        gem.x += (p.x - gem.x) / d * step;
        gem.z += (p.z - gem.z) / d * step;
      }
      return true;
    });
    p.xp += gained;
    if (gained) this.emit('pickup', p);
    this.offerPerks();
  }

  offerPerks() {
    const p = this.player;
    if (p.xp < XP_TARGET(p.level)) return;
    p.xp -= XP_TARGET(p.level++);
    const eligible = PERKS.filter(perk => (p.perks[perk.id] ?? 0) < perk.max);
    this.choices = [];
    while (this.choices.length < 3 && eligible.length) {
      this.choices.push(eligible.splice(Math.floor(this.random() * eligible.length), 1)[0]);
    }
    if (!this.choices.length) {
      p.hp = Math.min(p.maxHp, p.hp + 30);
      return;
    }
    this.phase = 'upgrade';
    this.emit('upgrade', p);
  }

  choose(index) {
    if (this.phase !== 'upgrade' || !this.choices[index]) return false;
    const p = this.player;
    const { id } = this.choices[index];
    p.perks[id] = (p.perks[id] ?? 0) + 1;
    if (id === 'armor') {
      p.maxHp += 20;
      p.hp = Math.min(p.maxHp, p.hp + 45);
    }
    this.choices = [];
    this.phase = 'playing';
    this.emit('chosen', p);
    this.offerPerks();
    return true;
  }

  step(dt, input = { x: 0, z: 0 }) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.elapsed += dt;
    const p = this.player;
    const speed = HERO.speed * (1 + (p.perks.boots ?? 0) * .14);
    const norm = Math.max(1, Math.hypot(input.x, input.z));
    p.x = cap(p.x + input.x / norm * speed * dt, FIELD.left, FIELD.right);
    p.z = cap(p.z + input.z / norm * speed * dt, FIELD.top, FIELD.bottom);
    p.moving = Math.hypot(input.x, input.z) > .08;
    p.cooldown -= dt;
    p.shield = Math.max(0, p.shield - dt);
    p.charge = Math.min(100, p.charge + dt * (2.4 + (p.perks.pulse ?? 0) * 1.3));
    this.chainTime -= dt;
    if (this.chainTime <= 0) this.combo = 0;

    if (this.waveTime > 0) {
      this.waveTime = Math.max(0, this.waveTime - dt);
      this.spawnTime -= dt;
      if (this.spawnTime <= 0 && this.waveTime > 0) {
        this.spawnSquad();
        this.spawnTime += STAGES[this.stage].waves[this.wave][3];
      }
    }
    if (p.cooldown <= 0) this.fire();
    this.moveShots(dt);
    if (this.phase !== 'playing') return;
    this.moveRaiders(dt);
    if (this.phase !== 'playing') return;

    const clear = !this.waveTime && !this.enemies.length;
    this.collect(dt, clear);
    if (clear && this.phase === 'playing') {
      this.interlude += dt;
      if (this.interlude >= 1.3 && !this.gems.length) this.advanceWave();
    }
  }
}

export function runSelfTests() {
  const checks = {
    'Movement stays inside the beach'() {
      const game = new IslandGame();
      game.start();
      game.player.x = FIELD.right - 1;
      game.step(.03, { x: 1, z: 0 });
      return game.player.x === FIELD.right && game.tick === 1;
    },
    'Stat reads and pause leave the tick alone'() {
      const game = new IslandGame();
      game.start();
      game.step(.02);
      game.pause();
      game.step(.02);
      const tick = game.stats().tick;
      return tick === 1 && game.stats().tick === tick && game.resume();
    },
    'Auto fire defeats a raider and drops XP'() {
      const game = new IslandGame(() => .5);
      game.start();
      game.spawnTime = 5;
      game.addEnemy('deck', 0, game.player.x);
      game.enemies[0].z = game.player.z - 75;
      for (let i = 0; i < 38; i++) game.step(.02);
      return game.kills === 1 && game.score === 80 && (game.gems[0]?.value ?? game.player.xp) === RAIDERS.deck.xp;
    },
    'XP opens three distinct perks and applies a pick'() {
      const game = new IslandGame(() => 0);
      game.start();
      game.gems.push({ x: game.player.x, z: game.player.z, value: XP_TARGET(1) });
      game.step(.02);
      return game.phase === 'upgrade' && new Set(game.choices).size === 3 &&
        game.choose(0) && game.player.perks.rapid === 1 && game.phase === 'playing';
    },
    'Pulse damages raiders and spends its charge'() {
      const game = new IslandGame();
      game.start();
      game.addEnemy('deck', 0, game.player.x);
      game.enemies[0].z = game.player.z - 45;
      return game.pulse() && game.kills === 1 && game.player.charge === 5 && !game.pulse();
    },
    'Stage clear advances and carries upgrades'() {
      const game = new IslandGame();
      game.start();
      game.wave = 2;
      game.waveTime = 0;
      game.interlude = 1.29;
      game.player.perks.power = 2;
      game.step(.02);
      return game.phase === 'victory' && game.next() && game.stage === 1 && game.player.perks.power === 2;
    },
    'Defeat freezes play and restart resets the run'() {
      const game = new IslandGame();
      game.start(3);
      game.hurt(HERO.hp);
      game.step(.02);
      return game.phase === 'gameover' && game.tick === 0 && game.start() && game.stage === 3 && game.player.hp === HERO.hp;
    }
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = check();
      return [name, { pass, detail: pass ? name : 'Expected state was not reached.' }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}
