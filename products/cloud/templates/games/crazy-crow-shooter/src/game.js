import { CROWS, FIELD, LEVELS, ROUTES, RULES } from './config.js';

export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export function createCrow(type, route, speed = 1, phase = 0) {
  return {
    type, route, phase, age: 0, progress: 0,
    duration: 3.45 / (speed * CROWS[type].speed),
    health: CROWS[type].health, hitFlash: 0,
    x: ROUTES[route].from[0], y: ROUTES[route].from[1],
    facing: Math.sign(ROUTES[route].to[0] - ROUTES[route].from[0]), angle: 0
  };
}

export function moveCrow(crow, dt) {
  crow.age += dt;
  crow.hitFlash = Math.max(0, crow.hitFlash - dt);
  const route = ROUTES[crow.route];
  const t = crow.progress = crow.age / crow.duration;
  const swing = t * Math.PI * 2 + crow.phase;
  const dx = route.to[0] - route.from[0];
  const dy = route.to[1] - route.from[1];
  crow.x = route.from[0] + dx * t;
  crow.y = route.from[1] + dy * t + Math.sin(Math.PI * t) * route.arc + Math.sin(swing) * route.sway;
  crow.angle = clamp(Math.atan2(dy + Math.PI * route.arc * Math.cos(Math.PI * t) +
    Math.PI * 2 * route.sway * Math.cos(swing), Math.abs(dx)), -0.62, 0.62);
}

function containsShot(crow, aim) {
  const dx = aim.x - crow.x;
  const dy = aim.y - crow.y;
  const cosine = Math.cos(crow.angle);
  const sine = Math.sin(crow.angle);
  const scale = CROWS[crow.type].radius / 38;
  const x = (dx * cosine + dy * sine) * crow.facing / scale;
  const y = (dy * cosine - dx * sine) / scale;
  return Math.hypot((x + 6) / 42, (y - 5) / 31) <= 1 ||
    Math.hypot((x - 38) / 29, (y + 10) / 23) <= 1;
}

export class Game {
  constructor(onEvent = () => {}) {
    this.onEvent = onEvent;
    this.tick = 0;
    this.reset(0, 'title');
  }

  reset(level, phase = 'playing') {
    this.level = clamp(Number.isInteger(level) ? level : this.level, 0, LEVELS.length - 1);
    this.stage = LEVELS[this.level];
    this.phase = phase;
    this.score = 0;
    this.wave = 0;
    this.ammo = RULES.magazine;
    this.reloadTime = 0;
    this.cooldown = 0;
    this.escapes = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.bestCombo = 0;
    this.shots = 0;
    this.hits = 0;
    this.kills = 0;
    this.cleanReloads = 0;
    this.time = 0;
    this.aim = { x: FIELD.width / 2, y: FIELD.height * 0.46 };
    this.crows = [];
    this.spawnIndex = 0;
    this.spawnTime = RULES.openingTime + this.stage.waves[0][0][2];
    this.banner = RULES.openingTime;
  }

  get multiplier() {
    return Math.min(RULES.maxMultiplier, Math.max(1, this.combo));
  }

  get reloadProgress() {
    return this.reloadTime ? 1 - this.reloadTime / RULES.reloadTime : 0;
  }

  get canCleanReload() {
    return this.reloadTime > 0 && this.reloadProgress >= RULES.sweetStart && this.reloadProgress <= RULES.sweetEnd;
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, RULES.maxStep);
    this.tick++;
    this.time += dt;
    this.banner = Math.max(0, this.banner - dt);
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;
    if (this.reloadTime) {
      this.reloadTime = Math.max(0, this.reloadTime - dt);
      if (!this.reloadTime) this.finishReload(false);
    }

    const wave = this.stage.waves[this.wave];
    this.spawnTime -= dt;
    while (this.spawnIndex < wave.length && this.spawnTime <= 0) {
      const [type, route] = wave[this.spawnIndex];
      this.crows.push(createCrow(type, route, this.stage.speed, (this.wave * 3 + this.spawnIndex) * 1.37));
      this.spawnIndex++;
      this.spawnTime += wave[this.spawnIndex]?.[2] ?? 0;
    }

    for (const crow of this.crows) {
      moveCrow(crow, dt);
      if (crow.progress >= 1) {
        this.escapes++;
        this.onEvent('escape', crow);
      }
    }
    this.crows = this.crows.filter(crow => crow.progress < 1);
    if (this.escapes >= this.stage.escapes) {
      this.finish('gameover');
    } else if (this.spawnIndex === wave.length && this.crows.length === 0) {
      if (this.wave === this.stage.waves.length - 1) {
        this.finish('victory');
      } else {
        this.wave++;
        this.spawnIndex = 0;
        this.banner = RULES.waveGap;
        this.spawnTime = RULES.waveGap + this.stage.waves[this.wave][0][2];
        this.onEvent('wave', { wave: this.wave });
      }
    }
  }

  finish(phase) {
    this.phase = phase;
    this.onEvent(phase);
  }

  setAim(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    this.aim.x = clamp(x, 0, FIELD.width);
    this.aim.y = clamp(y, 0, FIELD.height);
    return true;
  }

  shoot(x = this.aim.x, y = this.aim.y) {
    if (this.phase !== 'playing' || !this.setAim(x, y) || this.cooldown) return false;
    this.cooldown = RULES.shotGap;
    if (this.reloadTime || this.ammo <= 0) {
      this.onEvent('dry', this.aim);
      return false;
    }

    this.ammo--;
    this.shots++;
    const crow = this.crows.findLast(target => containsShot(target, this.aim));
    this.onEvent('shot', { ...this.aim, hit: Boolean(crow) });
    if (!crow) {
      this.combo = 0;
      this.comboTime = 0;
      return true;
    }

    this.hits++;
    this.combo++;
    this.bestCombo = Math.max(this.combo, this.bestCombo);
    this.comboTime = RULES.comboTime;
    crow.health--;
    crow.hitFlash = 0.2;
    const defeated = crow.health === 0;
    const points = (defeated ? CROWS[crow.type].points : 40) * this.multiplier;
    this.score += points;
    this.onEvent(defeated ? 'hit' : 'crack', { ...crow, points, multiplier: this.multiplier });
    if (defeated) {
      this.kills++;
      this.crows.splice(this.crows.indexOf(crow), 1);
    }
    return true;
  }

  reload() {
    if (this.phase !== 'playing' || this.ammo === RULES.magazine) return false;
    if (this.reloadTime) {
      if (!this.canCleanReload) return false;
      this.finishReload(true);
      return true;
    }
    this.reloadTime = RULES.reloadTime;
    this.onEvent('reload');
    return true;
  }

  finishReload(clean) {
    this.ammo = RULES.magazine;
    this.reloadTime = 0;
    if (clean) {
      this.cleanReloads++;
      this.score += RULES.cleanBonus;
    }
    this.onEvent(clean ? 'clean' : 'loaded');
  }

  action(name, payload = {}) {
    switch (name) {
      case 'start':
        if (this.phase !== 'title' && this.phase !== 'victory' && this.phase !== 'gameover') return false;
        this.reset(payload.level);
        this.onEvent('wave', { wave: 0 });
        return true;
      case 'restart':
        this.reset(this.level);
        this.onEvent('wave', { wave: 0 });
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'victory' || this.level === LEVELS.length - 1) return false;
        this.reset(this.level + 1);
        this.onEvent('wave', { wave: 0 });
        return true;
      case 'menu':
        this.reset(this.level, 'title');
        return true;
      case 'shoot':
      case 'fire':
      case 'tap':
        return this.shoot(payload.x, payload.y);
      case 'aim':
        return this.phase === 'playing' && this.setAim(payload.x, payload.y);
      case 'reload':
        return this.reload();
      default:
        return false;
    }
  }

  getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.aim.x, z: this.aim.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null
    };
  }

  getStats() {
    return {
      tick: this.tick, score: this.score, level: this.level + 1, wave: this.wave + 1,
      ammo: this.ammo, escapes: this.escapes, shots: this.shots, hits: this.hits, kills: this.kills,
      combo: this.combo, bestCombo: this.bestCombo, multiplier: this.multiplier, cleanReloads: this.cleanReloads,
      remaining: Math.max(0, this.stage.escapes - this.escapes), activeTargets: this.crows.length,
      elapsed: this.time
    };
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: test(), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: String(error) };
    }
  }
  function advance(game, seconds) {
    for (let time = 0; time < seconds; time += RULES.maxStep) game.step(RULES.maxStep);
  }

  check('ready_and_start', 'Ready maps to the player record and start selects the stage.', () => {
    const game = new Game();
    const ready = game.getState();
    return ready.phase === 'ready' && ready.result === null && ready.players['player-1'].connected &&
      game.action('start', { level: 4 }) && game.getState().phase === 'playing' && game.getStats().level === 5;
  });
  check('live_tick_and_pause', 'Reads and paused time leave tick fixed. Simulation advances it.', () => {
    const game = new Game();
    game.action('start');
    game.step(0.016);
    const tick = game.getStats().tick;
    game.action('pause');
    game.step(0.016);
    const frozen = game.getStats().tick === tick && game.getStats().tick === tick;
    game.action('resume');
    game.step(0.016);
    return tick === 1 && frozen && game.getStats().tick === tick + 1;
  });
  check('hit_and_multiplier', 'Consecutive hits score at increasing multipliers and misses end the streak.', () => {
    const game = new Game();
    game.action('start');
    for (const x of [100, 200]) {
      const crow = createCrow('scout', 'rise');
      Object.assign(crow, { x, y: 300 });
      game.crows.push(crow);
      game.action('shoot', { x, y: 300 });
      advance(game, 0.1);
    }
    const combo = game.getStats().combo;
    game.action('shoot', { x: 10, y: 600 });
    return game.score === 300 && game.kills === 2 && combo === 2 && game.combo === 0 && game.ammo === 3;
  });
  check('reload_timing', 'Timed reload grants a bonus. A standard reload also refills the magazine.', () => {
    const game = new Game();
    game.action('start');
    game.action('shoot', { x: 10, y: 600 });
    game.action('reload');
    const early = game.action('reload');
    advance(game, RULES.reloadTime * 0.64);
    const clean = game.action('reload');
    game.action('shoot', { x: 10, y: 600 });
    game.action('reload');
    advance(game, RULES.reloadTime + 0.1);
    return !early && clean && game.score === RULES.cleanBonus && game.cleanReloads === 1 && game.ammo === RULES.magazine;
  });
  check('all_stages_clear', 'Every authored wave can clear and next stage works after victory.', () => {
    const game = new Game();
    game.action('start');
    for (let level = 0; level < LEVELS.length; level++) {
      for (let frame = 0; frame < 1200 && game.phase === 'playing'; frame++) {
        game.step(RULES.maxStep);
        if (game.ammo === 0 && !game.reloadTime) game.action('reload');
        const target = game.crows.find(crow => crow.x > 34 && crow.x < FIELD.width - 34);
        if (target && game.ammo && !game.reloadTime) game.action('shoot', target);
      }
      if (game.getState().result !== 'win' || game.getStats().level !== level + 1) return false;
      if (level < LEVELS.length - 1 && !game.action('next_level')) return false;
    }
    return !game.action('next_level');
  });
  check('escape_and_retry', 'Missed crows cost orchard health. Restart clears the run.', () => {
    const game = new Game();
    game.action('start');
    advance(game, 30);
    const lost = game.getState().result === 'loss' && game.escapes >= game.stage.escapes;
    game.action('restart');
    return lost && game.getState().phase === 'playing' && game.escapes === 0 && game.score === 0 && game.crows.length === 0;
  });
  return checks;
}
