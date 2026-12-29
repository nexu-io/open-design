import { FIELD, RULES, ENEMIES, STAGES, UPGRADES, xpGoal, clamp } from './config.js';

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angleTo = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const phases = { title: 'ready', draft: 'paused', victory: 'win', gameover: 'loss' };

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.index = 0;
    this.phase = 'title';
    this.tick = 0;
  }

  get stage() { return STAGES[this.index]; }

  start(index = this.index) {
    this.index = index;
    this.phase = 'playing';
    this.tick = this.time = this.score = this.kills = this.xp = this.combo = this.bestCombo = this.wave = 0;
    this.level = 1;
    this.spawnIn = 0.25;
    this.fireIn = this.novaIn = this.arcIn = this.comboTime = 0;
    this.player = { x: FIELD.width / 2, y: FIELD.height * 0.59, hp: RULES.health, maxHp: RULES.health,
      radius: 13, facing: -Math.PI / 2, safe: 0, dash: 0, cooldown: 0 };
    this.enemies = [];
    this.shots = [];
    this.gems = [];
    this.events = [{ type: 'wave', name: 'Wave 1' }];
    this.ranks = Object.fromEntries(UPGRADES.map(({ id }) => [id, 0]));
    this.draft = [];
    this.boss = null;
    this.move = { x: 0, y: 0 };
    this.target = null;
    this.route = 0;
  }

  state() {
    const phase = phases[this.phase] ?? this.phase;
    const player = phase === 'ready' ? null : this.player;
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x: player?.x ?? 0, z: player?.y ?? 0 } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null };
  }

  stats() {
    return { score: this.score ?? 0, level: this.level ?? 1, stage: this.index + 1, tick: this.tick,
      kills: this.kills ?? 0, bestCombo: this.bestCombo ?? 0, xp: this.xp ?? 0, time: this.time ?? 0,
      hp: this.player?.hp ?? RULES.health, wave: (this.wave ?? 0) + 1 };
  }

  stopMove() {
    this.move = { x: 0, y: 0 };
    this.target = null;
  }

  action(input, payload = {}) {
    const action = typeof input === 'string' ? { ...payload, type: input } : input;
    if (!action || typeof action !== 'object') return false;
    switch (action.type ?? action.action) {
      case 'select_level': {
        const index = Number(action.level) - 1;
        if (this.phase !== 'title' || !Number.isInteger(index) || !STAGES[index]) return false;
        this.index = index;
        return true;
      }
      case 'start':
        if (this.phase !== 'title') return false;
        this.start();
        return true;
      case 'restart':
        this.start();
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || !STAGES[this.index + 1]) return false;
        this.start(this.index + 1);
        return true;
      case 'title':
        this.phase = 'title';
        this.tick = this.time = this.score = this.kills = this.xp = this.bestCombo = this.wave = 0;
        this.level = 1;
        this.player = null;
        this.events = [];
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        this.stopMove();
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'choose_upgrade':
        return this.choose(action.id);
      case 'stop':
        if (this.phase !== 'playing') return false;
        this.stopMove();
        return true;
      case 'move': {
        const x = action.dx ?? action.x;
        const y = action.dy ?? action.z ?? action.y;
        if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
        const length = Math.max(1, Math.hypot(x, y));
        this.target = null;
        this.move = { x: x / length, y: y / length };
        return true;
      }
      case 'move_to':
        if (this.phase !== 'playing' || !Number.isFinite(action.x) || !Number.isFinite(action.z ?? action.y)) return false;
        this.target = { x: clamp(action.x, 16, FIELD.width - 16), y: clamp(action.z ?? action.y, 58, FIELD.height - 54) };
        return true;
      case 'dash':
        if (this.phase !== 'playing' || this.player.cooldown > 0) return false;
        this.player.dash = 0.22;
        this.player.cooldown = RULES.dashCooldown;
        this.player.safe = Math.max(this.player.safe, 0.28);
        this.emit('dash', this.player);
        return true;
      default:
        return false;
    }
  }

  emit(type, entity, extras = {}) {
    this.events.push({ type, x: entity.x, y: entity.y, ...extras });
  }

  choose(id) {
    if (this.phase !== 'draft' || !this.draft.some(upgrade => upgrade.id === id)) return false;
    this.ranks[id]++;
    if (id === 'mend') {
      this.player.maxHp += 18;
      this.player.hp = Math.min(this.player.hp + 32, this.player.maxHp);
    }
    this.phase = 'playing';
    this.player.safe = Math.max(this.player.safe, 0.64);
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + 6);
    this.emit('upgrade', this.player);
    this.checkLevel();
    return true;
  }

  checkLevel() {
    if (this.xp < xpGoal(this.level)) return;
    const options = UPGRADES.filter(item => this.ranks[item.id] < item.cap);
    if (!options.length) return;
    this.xp -= xpGoal(this.level);
    this.level++;
    this.draft = [];
    while (options.length && this.draft.length < 3) {
      this.draft.push(...options.splice(Math.floor(this.random() * options.length), 1));
    }
    this.stopMove();
    this.phase = 'draft';
    this.emit('level', this.player);
  }

  spawn(kind, edge = 'north') {
    if (edge === 'ring') edge = ['north', 'east', 'south', 'west'][this.route++ % 4];
    if (edge === 'sides') edge = this.route++ % 2 ? 'east' : 'west';
    const horizontal = edge === 'north' || edge === 'south';
    const along = 48 + this.random() * ((horizontal ? FIELD.width : FIELD.height) - 96);
    const spec = ENEMIES[kind];
    const pressure = this.stage.pressure;
    const enemy = { ...spec, kind, x: horizontal ? along : edge === 'west' ? -spec.radius : FIELD.width + spec.radius,
      y: horizontal ? edge === 'north' ? -spec.radius : FIELD.height + spec.radius : along,
      hp: Math.round(spec.hp * (kind === 'mite' ? 1 : pressure)), face: 0, flash: 0, orbitHit: 0, cast: 1.2 + this.random() };
    enemy.maxHp = enemy.hp;
    this.enemies.push(enemy);
    return enemy;
  }

  step(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    dt = Math.min(dt, RULES.maxFrame);
    this.tick++;
    this.time += dt;
    this.comboTime -= dt;
    if (this.comboTime <= 0) this.combo = 0;
    this.stepPlayer(dt);
    this.stepWaves(dt);
    this.stepWeapons(dt);
    this.stepEnemies(dt);
    this.stepShots(dt);
    this.enemies = this.enemies.filter(enemy => enemy.hp > 0);
    this.stepGems(dt);
    if (this.player.hp <= 0) this.finish('gameover');
    else if (this.boss && this.boss.hp <= 0) this.finish('victory');
    else this.checkLevel();
  }

  finish(phase) {
    this.phase = phase;
    this.stopMove();
    this.emit(phase, this.player);
  }

  stepPlayer(dt) {
    const p = this.player;
    p.safe -= dt;
    p.cooldown = Math.max(0, p.cooldown - dt);
    const target = this.target;
    const remaining = target ? distance(p, target) : 0;
    const movingTo = target && remaining > 0.5;
    let { x, y } = this.move;
    if (movingTo) {
      x = (target.x - p.x) / remaining;
      y = (target.y - p.y) / remaining;
    }
    if (x || y) p.facing = Math.atan2(y, x);
    if (p.dash > 0 && !x && !y) {
      x = Math.cos(p.facing);
      y = Math.sin(p.facing);
    }
    const stride = RULES.speed * dt * (p.dash > 0 ? 3.05 : 1);
    const move = movingTo && p.dash <= 0 ? Math.min(stride, remaining) : stride;
    p.x = clamp(p.x + x * move, 16, FIELD.width - 16);
    p.y = clamp(p.y + y * move, 58, FIELD.height - 54);
    p.dash -= dt;
  }

  stepWaves(dt) {
    if (this.time >= this.stage.time && !this.boss) {
      this.boss = this.spawn('crown');
      this.emit('wave', this.boss, { name: this.stage.boss });
    }
    const next = this.stage.waves[this.wave + 1];
    if (next && this.time >= next.at) {
      this.wave++;
      this.events.push({ type: 'wave', name: 'Wave ' + (this.wave + 1) });
    }
    this.spawnIn -= dt;
    if (this.spawnIn > 0 || this.enemies.length >= RULES.spawnCap) return;
    const wave = this.stage.waves[this.wave];
    const opening = this.time < 5.2;
    const kind = opening ? 'mite' : wave.roster[Math.floor(this.random() * wave.roster.length)];
    this.spawn(kind, opening ? 'north' : wave.edge);
    this.spawnIn = wave.rate * (this.boss ? 1.65 : 1);
  }

  blades() {
    const p = this.player;
    const count = this.ranks.orbit;
    return Array.from({ length: count }, (_, index) => {
      const angle = this.time * 3 + index * 2 * Math.PI / count;
      return { x: p.x + Math.cos(angle) * 58, y: p.y + Math.sin(angle) * 58, angle };
    });
  }

  nearest(origin, range, excluded = []) {
    let closest = null;
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0 || excluded.includes(enemy)) continue;
      const gap = distance(origin, enemy);
      if (gap >= range) continue;
      closest = enemy;
      range = gap;
    }
    return closest;
  }

  fire(origin, angle, damage, hostile = false, speed = 580, pierce = 0) {
    this.shots.push({ x: origin.x, y: origin.y, angle, damage, hostile, speed, pierce, hit: [], life: hostile ? 3.8 : 0.85 });
  }

  stepWeapons(dt) {
    const p = this.player;
    const ranks = this.ranks;
    this.fireIn -= dt;
    this.arcIn -= dt;
    this.novaIn -= dt;
    const target = this.nearest(p, 365);
    if (target && this.fireIn <= 0) {
      const angle = angleTo(p, target);
      const count = 1 + ranks.volley;
      for (let i = 0; i < count; i++) {
        this.fire(p, angle + (i - (count - 1) / 2) * 0.125, RULES.damage + ranks.force * 8, false, 580, ranks.volley >= 3 ? 1 : 0);
      }
      this.fireIn = RULES.shotInterval / (1 + ranks.tempo * 0.14);
      this.emit('shot', p, { angle });
    }
    if (ranks.nova && this.novaIn <= 0 && this.nearest(p, 90 + 15 * ranks.nova)) {
      const radius = 90 + 15 * ranks.nova;
      const bloom = ranks.orbit >= 2;
      this.emit('nova', p, { radius, bloom });
      for (const enemy of this.enemies) {
        if (distance(p, enemy) < radius) this.damage(enemy, 25 + ranks.nova * 14 + (bloom ? 24 : 0));
      }
      this.novaIn = 3.6;
    }
    if (ranks.arc && this.arcIn <= 0 && target) {
      const nodes = [{ x: p.x, y: p.y }];
      const struck = [];
      let origin = p;
      for (let i = 0; i <= ranks.arc + Number(ranks.tempo >= 2); i++) {
        const enemy = this.nearest(origin, i ? 118 : 208, struck);
        if (!enemy) break;
        struck.push(enemy);
        nodes.push({ x: enemy.x, y: enemy.y });
        this.damage(enemy, 19 + ranks.arc * 10);
        origin = enemy;
      }
      if (struck.length) {
        this.emit('arc', p, { nodes });
        this.arcIn = 2.1;
      }
    }
    if (!ranks.orbit) return;
    const blades = this.blades();
    for (const enemy of this.enemies) {
      if (enemy.orbitHit > this.time) continue;
      if (blades.some(blade => distance(blade, enemy) < enemy.radius + 12)) {
        enemy.orbitHit = this.time + 0.28;
        this.damage(enemy, 14 + ranks.orbit * 8);
      }
    }
  }

  stepEnemies(dt) {
    const p = this.player;
    for (let i = 0; i < this.enemies.length; i++) {
      const enemy = this.enemies[i];
      if (enemy.hp <= 0) continue;
      enemy.flash -= dt;
      const gap = distance(enemy, p);
      enemy.face = angleTo(enemy, p);
      const ranged = enemy.kind === 'wisp' || enemy.kind === 'crown';
      const boss = enemy.kind === 'crown';
      enemy.cast -= dt;
      const inRange = ranged && gap < (boss ? 400 : 275);
      enemy.warning = inRange && enemy.cast < 0.42;
      const stride = enemy.speed * dt * (enemy.warning ? 0.25 : 1);
      if (!ranged || gap > (boss ? 102 : 150)) {
        enemy.x += Math.cos(enemy.face) * stride;
        enemy.y += Math.sin(enemy.face) * stride;
      }
      if (inRange && enemy.cast <= 0) {
        const radius = boss ? (enemy.hp < enemy.maxHp / 2 ? 3 : 2) : 0;
        for (let spread = -radius; spread <= radius; spread++) {
          this.fire(enemy, enemy.face + spread * 0.26, enemy.damage, true, boss ? 181 : 207);
        }
        enemy.cast = boss ? 1.85 : 2.7;
        enemy.warning = false;
        this.emit('cast', enemy);
      }
      for (let j = 0; j < i; j++) {
        const other = this.enemies[j];
        if (other.hp <= 0) continue;
        const separation = enemy.radius + other.radius;
        const dx = enemy.x - other.x;
        const dy = enemy.y - other.y;
        if (Math.abs(dx) >= separation || Math.abs(dy) >= separation) continue;
        const overlap = separation - Math.hypot(dx, dy);
        if (overlap <= 0) continue;
        const angle = dx || dy ? Math.atan2(dy, dx) : enemy.face;
        const shift = Math.min(overlap * 0.5, 90 * dt);
        enemy.x += Math.cos(angle) * shift;
        enemy.y += Math.sin(angle) * shift;
        other.x -= Math.cos(angle) * shift;
        other.y -= Math.sin(angle) * shift;
      }
      if (gap < enemy.radius + p.radius) this.hurt(enemy.damage);
    }
  }

  stepShots(dt) {
    for (const shot of this.shots) {
      const travel = shot.speed * dt;
      const dx = Math.cos(shot.angle);
      const dy = Math.sin(shot.angle);
      const targets = shot.hostile ? [this.player] : this.enemies;
      for (const target of targets) {
        if (target.hp <= 0 || shot.hit.includes(target)) continue;
        const along = clamp((target.x - shot.x) * dx + (target.y - shot.y) * dy, 0, travel);
        if (Math.hypot(target.x - shot.x - dx * along, target.y - shot.y - dy * along) > target.radius + 3) continue;
        if (shot.hostile) this.hurt(shot.damage);
        else this.damage(target, shot.damage);
        shot.hit.push(target);
        shot.pierce--;
        if (shot.pierce < 0) {
          shot.life = 0;
          break;
        }
      }
      shot.x += dx * travel;
      shot.y += dy * travel;
      shot.life -= dt;
    }
    this.shots = this.shots.filter(shot => shot.life > 0);
  }

  hurt(damage) {
    const p = this.player;
    if (p.safe > 0 || p.hp <= 0) return;
    p.hp = Math.max(0, p.hp - damage);
    p.safe = 0.7;
    this.emit('hurt', p);
  }

  damage(enemy, amount) {
    if (enemy.hp <= 0) return;
    enemy.hp -= amount;
    enemy.flash = 0.095;
    this.emit('hit', enemy, { color: enemy.color });
    if (enemy.hp > 0) return;
    this.kills++;
    this.combo++;
    this.comboTime = 3;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const points = Math.round(enemy.score * (1 + Math.min(this.combo - 1, 12) * 0.08));
    this.score += points;
    this.gems.push({ x: clamp(enemy.x, 20, FIELD.width - 20), y: clamp(enemy.y, 62, FIELD.height - 62), xp: enemy.xp, pull: false });
    this.emit('kill', enemy, { color: enemy.color, points, combo: this.combo });
  }

  stepGems(dt) {
    const p = this.player;
    const radius = RULES.pickup + 24 * this.ranks.magnet;
    let collected = 0;
    this.gems = this.gems.filter(gem => {
      const gap = distance(gem, p);
      if (gap < 16) {
        collected += gem.xp;
        return false;
      }
      if (gap < radius) gem.pull = true;
      if (gem.pull) {
        const stride = Math.min(gap, (330 + gap * 0.5) * dt);
        gem.x += (p.x - gem.x) / gap * stride;
        gem.y += (p.y - gem.y) / gap * stride;
      }
      return true;
    });
    if (!collected) return;
    this.xp += collected;
    this.emit('gem', p, { xp: collected });
  }
}

export function runSelfTests() {
  const fresh = () => { const game = new Game(() => 0.25); game.action('start'); return game; };
  const checks = {
    lifecycle: () => {
      const game = new Game();
      if (game.state().phase !== 'ready') return false;
      game.action('start');
      game.action('pause');
      const paused = game.state().phase === 'paused';
      game.step(0.04);
      const frozen = game.tick === 0;
      game.action('resume');
      game.step(0.04);
      return paused && frozen && game.state().phase === 'playing' && game.stats().tick === 1 && game.stats().tick === 1;
    },
    movement: () => {
      const game = fresh();
      const before = game.player.x;
      game.action({ type: 'move', dx: 1, dy: 0 });
      game.step(0.04);
      return game.state().players['player-1'].x > before && game.action('dash') && !game.action('dash');
    },
    scoring: () => {
      const game = fresh();
      const enemy = game.spawn('mite');
      enemy.x = game.player.x;
      enemy.y = game.player.y - 40;
      for (let i = 0; i < 7; i++) game.step(0.04);
      return game.kills === 1 && game.score === ENEMIES.mite.score && game.xp === ENEMIES.mite.xp;
    },
    upgrade: () => {
      const game = fresh();
      game.gems.push({ ...game.player, xp: xpGoal(1) });
      game.step(0.04);
      const choices = game.draft;
      if (game.state().phase !== 'paused' || game.level !== 2 || choices.length !== 3) return false;
      return game.action({ type: 'choose_upgrade', id: choices[0].id }) && game.ranks[choices[0].id] === 1 && game.phase === 'playing';
    },
    victory: () => {
      const game = fresh();
      game.time = game.stage.time;
      game.step(0.04);
      game.damage(game.boss, game.boss.hp);
      game.step(0.04);
      return game.state().result === 'win' && game.action('next_level') && game.index === 1 && game.tick === 0;
    },
    defeat: () => {
      const game = fresh();
      game.hurt(RULES.health);
      game.step(0.04);
      return game.state().result === 'loss' && game.action('restart') && game.player.hp === RULES.health && game.stats().score === 0;
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = check();
      return [name, { pass, detail: pass ? 'Production rule verified in an isolated run.' : 'Production rule failed.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
