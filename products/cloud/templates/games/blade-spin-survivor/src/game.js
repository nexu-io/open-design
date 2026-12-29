import { ARENA, HERO, ENEMIES, MODES, STAGES, WEAPONS, PALETTE } from './config.js';

export const TAU = Math.PI * 2;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const playerId = 'player-1';
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const formations = {
  north: [0], south: [2], flanks: [1, 3], ends: [0, 2], ring: [0, 1, 2, 3],
  corners: [0, 2],
};

export function bladePose(player, angle, index, count) {
  const spin = angle + index * TAU / count;
  const orbit = HERO.orbit + (index % 2) * 8;
  return { x: player.x + Math.cos(spin) * orbit, y: player.y + Math.sin(spin) * orbit, spin };
}

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.stageIndex = 0;
    this.modeId = 'standard';
    this.reset('title');
  }

  get stage() { return STAGES[this.stageIndex]; }
  get mode() { return MODES[this.modeId]; }

  reset(phase) {
    this.phase = phase;
    this.player = { x: ARENA.width / 2, y: ARENA.height / 2, hp: this.mode.hp, hurt: 0, facing: -Math.PI / 2 };
    this.enemies = [];
    this.drops = [];
    this.events = [];
    this.input = { x: 0, y: 0 };
    this.angle = 0;
    this.gems = 0;
    this.charge = 0;
    this.kills = 0;
    this.score = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.blades = [0, 0];
    this.time = 0;
    this.wave = 0;
    this.beginWave(0.55);
  }

  selectStage(index) {
    if (this.phase !== 'title' || !Number.isInteger(index) || !STAGES[index]) return false;
    this.stageIndex = index;
    return true;
  }

  selectMode(mode) {
    if (this.phase !== 'title' || !Object.hasOwn(MODES, mode)) return false;
    this.modeId = mode;
    return true;
  }

  steer(x, y) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    x = clamp(x, -1, 1);
    y = clamp(y, -1, 1);
    const magnitude = Math.max(1, Math.hypot(x, y));
    this.input = { x: x / magnitude, y: y / magnitude };
    return true;
  }

  sendAction(action) {
    const type = typeof action === 'string' ? action : action?.type;
    switch (type) {
      case 'start':
        if (this.phase !== 'title') return false;
        this.reset('playing');
        this.emit('wave');
        return true;
      case 'restart':
        this.reset('playing');
        this.emit('wave');
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.steer(0, 0);
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.stageIndex + 1 >= STAGES.length) return false;
        this.stageIndex++;
        return this.sendAction('restart');
      case 'menu':
        this.reset('title');
        return true;
      case 'move':
      case 'steer':
        return this.steer(action.x, action.y ?? action.z);
      case 'stop':
        return this.steer(0, 0);
      case 'burst':
        return this.burst();
      case 'select_stage':
        return this.selectStage(action.index);
      case 'select_mode':
        return this.selectMode(action.mode);
      default:
        return false;
    }
  }

  getState() {
    return {
      selfId: playerId,
      players: { [playerId]: { connected: true, x: this.player.x, z: this.player.y } },
      phase: phases[this.phase],
      result: this.phase === 'victory' ? 'win' : this.phase === 'gameover' ? 'loss' : null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.stageIndex + 1, wave: this.wave + 1, time: this.time,
      kills: this.kills, health: this.player.hp, blades: this.blades.length,
      gems: this.gems, combo: this.combo, charge: this.charge,
    };
  }

  emit(type, point = this.player, color = PALETTE.mint, label = '') {
    this.events.push({ type, x: point.x, y: point.y, color, label });
  }

  beginWave(delay) {
    const [formation, cadence, ...packs] = this.stage.waves[this.wave];
    this.formation = formation;
    this.cadence = cadence;
    this.queue = packs.flatMap(([kind, count]) => Array(count).fill(kind));
    this.spawnIndex = 0;
    this.spawnTimer = delay;
  }

  spawn(kind) {
    const sides = formations[this.formation];
    const index = this.spawnIndex++;
    let side = sides[index % sides.length];
    let lane = 0.09 + this.random() * 0.82;
    if (this.formation === 'corners') lane = index % 4 < 2 ? 0.08 : 0.92;
    let x = side % 2 === 0 ? ARENA.width * lane : side === 1 ? ARENA.width - 15 : 15;
    let y = side % 2 === 1 ? ARENA.height * lane : side === 0 ? 17 : ARENA.height - 17;
    if (distance({ x, y }, this.player) < 125) {
      side = (side + 2) % 4;
      x = ARENA.width - x;
      y = ARENA.height - y;
    }
    const spec = ENEMIES[kind];
    this.enemies.push({ ...spec, kind, x, y, warmup: 0.34, hit: 0, facing: 0, seed: this.random() * TAU });
  }

  addBlade() {
    if (this.blades.length >= HERO.maxBlades) {
      this.player.hp = Math.min(this.mode.hp, this.player.hp + 1);
      this.score += 500;
      return 'REPAIR +500';
    }
    const index = (this.blades.length - 1) % WEAPONS.length;
    this.blades.push(index);
    return WEAPONS[index].name.toUpperCase();
  }

  kill(enemy) {
    this.kills++;
    this.combo++;
    this.comboTime = 2.2;
    const multiplier = Math.min(5, 1 + Math.floor(this.combo / 4));
    const points = Math.round(enemy.score * multiplier * this.mode.score);
    this.score += points;
    this.emit('kill', enemy, enemy.color, '+' + points + (multiplier > 1 ? '  ×' + multiplier : ''));
    this.drops.push({ x: enemy.x, y: enemy.y, kind: 'gem', age: 0 });
    if (this.kills % 9 === 0 || enemy.kind === 'sentinel') {
      this.drops.push({ x: enemy.x + 13, y: enemy.y, kind: 'blade', age: 0 });
    }
  }

  strike(enemy, damage, color) {
    const alive = enemy.hp > 0;
    enemy.hp -= damage;
    enemy.hit = 0.18;
    if (enemy.hp > 0) this.emit('slice', enemy, color);
    else if (alive) this.kill(enemy);
  }

  burst() {
    if (this.phase !== 'playing' || this.charge < HERO.charge) return false;
    this.charge = 0;
    this.player.hurt = Math.max(0.45, this.player.hurt);
    this.emit('burst', this.player, PALETTE.ice, 'BLADESTORM');
    for (const enemy of this.enemies) {
      if (enemy.hp > 0 && distance(enemy, this.player) < HERO.burstRadius + enemy.radius) {
        this.strike(enemy, 5, PALETTE.ice);
      }
    }
    return true;
  }

  collect(dt) {
    this.drops = this.drops.filter((drop) => {
      drop.age += dt;
      const gap = distance(drop, this.player);
      const reach = drop.kind === 'gem' ? 67 : 51;
      if (gap < 19) {
        if (drop.kind === 'gem') {
          this.gems++;
          this.score += 25;
          this.charge = Math.min(HERO.charge, this.charge + 1);
          this.emit('gem', drop);
          if (this.gems % HERO.gemStep !== 0) return false;
        }
        this.emit('upgrade', drop, PALETTE.gold, this.addBlade());
        return false;
      }
      if (gap < reach) {
        const pull = Math.min(1, dt * 9);
        drop.x += (this.player.x - drop.x) * pull;
        drop.y += (this.player.y - drop.y) * pull;
      }
      return drop.age < 23;
    });
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.time += dt;
    this.comboTime -= dt;
    if (this.comboTime <= 0) this.combo = 0;
    const p = this.player;
    p.x = clamp(p.x + this.input.x * HERO.speed * dt, ARENA.inset, ARENA.width - ARENA.inset);
    p.y = clamp(p.y + this.input.y * HERO.speed * dt, ARENA.inset, ARENA.height - ARENA.inset);
    if (this.input.x || this.input.y) p.facing = Math.atan2(this.input.y, this.input.x);
    p.hurt = Math.max(0, p.hurt - dt);
    this.angle = (this.angle + (HERO.spin + this.blades.length * 0.14) * dt) % TAU;
    const blades = this.blades.map((type, index) => ({
      ...WEAPONS[type], ...bladePose(p, this.angle, index, this.blades.length),
    }));
    this.spawnTimer -= dt;
    if (this.queue.length && this.spawnTimer <= 0) {
      this.spawn(this.queue.shift());
      this.spawnTimer += this.cadence * this.mode.cadence;
    }
    this.advanceEnemies(dt, blades);
    this.collect(dt);
    if (p.hp <= 0) {
      this.phase = 'gameover';
      this.emit('loss');
    } else if (!this.queue.length && !this.enemies.length) {
      if (this.wave + 1 === this.stage.waves.length) {
        this.phase = 'victory';
        this.emit('win');
      } else {
        this.wave++;
        p.hp = Math.min(this.mode.hp, p.hp + 1);
        this.beginWave(1.35);
        this.emit('wave', p, this.stage.hue, 'WAVE ' + (this.wave + 1));
      }
    }
  }

  advanceEnemies(dt, blades) {
    const p = this.player;
    for (let index = 0; index < this.enemies.length; index++) {
      const enemy = this.enemies[index];
      if (enemy.hp <= 0) continue;
      enemy.hit -= dt;
      enemy.warmup -= dt;
      if (enemy.warmup > 0) continue;

      const gap = Math.max(0.01, distance(enemy, p));
      const ux = (p.x - enemy.x) / gap;
      const uy = (p.y - enemy.y) / gap;
      const sway = enemy.kind === 'skitter' ? Math.sin(this.time * 8 + enemy.seed) * 0.34 : 0;
      const travel = Math.min(gap, enemy.speed * this.mode.speed * dt);
      enemy.facing = Math.atan2(uy, ux);
      enemy.x += (ux - uy * sway) * travel;
      enemy.y += (uy + ux * sway) * travel;
      // Light separation keeps packs readable as they converge on the same point.
      for (let prior = 0; prior < index; prior++) {
        const other = this.enemies[prior];
        if (other.hp <= 0 || other.warmup > 0) continue;
        const apart = distance(enemy, other);
        const spacing = (enemy.radius + other.radius) * 0.75;
        if (apart > 0.01 && apart < spacing) {
          const push = (spacing - apart) * 0.18 / apart;
          enemy.x += (enemy.x - other.x) * push;
          enemy.y += (enemy.y - other.y) * push;
        }
      }
      if (enemy.hit <= 0) {
        const blade = blades.find((edge) => distance(edge, enemy) < edge.radius + enemy.radius);
        if (blade) this.strike(enemy, blade.hit, blade.color);
      }
      if (enemy.hp > 0 && p.hurt <= 0 && p.hp > 0 && distance(enemy, p) < enemy.radius + 12) {
        p.hp--;
        p.hurt = HERO.recovery;
        this.combo = 0;
        this.emit('hurt', p, PALETTE.pink);
        enemy.x -= ux * 23;
        enemy.y -= uy * 23;
      }
    }
    this.enemies = this.enemies.filter((enemy) => enemy.hp > 0);
  }
}

export function runSelfTests() {
  const check = (detail, test) => {
    try { return { pass: Boolean(test(new Game(() => 0.5))), detail }; }
    catch (error) { return { pass: false, detail: detail + ' — ' + error.message }; }
  };
  return {
    lifecycle: check('Ready, playing, paused and resumed phases map to the host.', (game) =>
      game.getState().phase === 'ready' && game.sendAction('start') && game.getState().phase === 'playing' &&
      game.sendAction('pause') && game.getState().phase === 'paused' && game.sendAction('resume') &&
      game.getState().phase === 'playing'),
    movement: check('Steering moves the host player and clamps to the arena.', (game) => {
      game.sendAction('start');
      game.sendAction({ type: 'move', x: 1, z: 0 });
      game.player.x = ARENA.width - 20;
      game.update(0.03);
      return game.getState().players[playerId].x === ARENA.width - ARENA.inset;
    }),
    pause: check('A paused simulation leaves time and player position unchanged.', (game) => {
      game.sendAction('start');
      game.sendAction('pause');
      game.update(0.03);
      return game.time === 0 && game.player.x === ARENA.width / 2;
    }),
    combat: check('An orbiting blade kills a mite and drops a gem.', (game) => {
      game.sendAction('start');
      game.spawn('mite');
      const enemy = game.enemies[0];
      Object.assign(enemy, bladePose(game.player, 0, 0, 2), { warmup: 0 });
      game.update(0.01);
      return game.kills === 1 && game.score === 100 && game.drops[0]?.kind === 'gem';
    }),
    upgrades: check('Collected gems equip an axe and power one burst.', (game) => {
      game.sendAction('start');
      for (let index = 0; index < HERO.gemStep; index++) {
        game.drops.push({ ...game.player, kind: 'gem', age: 0 });
      }
      game.update(0.01);
      return game.blades[2] === 1 && game.sendAction('burst') && !game.sendAction('burst');
    }),
    progression: check('Clearing the final wave wins and advances to the next stage.', (game) => {
      game.sendAction('start');
      game.wave = game.stage.waves.length - 1;
      game.queue = [];
      game.update(0.01);
      return game.getState().result === 'win' && game.sendAction('next_level') && game.getStats().level === 2;
    }),
    defeat: check('Taking the last hit records a loss and restart restores health.', (game) => {
      game.sendAction('start');
      game.spawn('mite');
      Object.assign(game.enemies[0], { x: game.player.x + 15, y: game.player.y, warmup: 0 });
      game.player.hp = 1;
      game.update(0.01);
      return game.getState().result === 'loss' && game.sendAction('restart') && game.player.hp === HERO.hp;
    }),
  };
}
