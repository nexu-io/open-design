import { clamp, CORE, PALETTES, STAGES, TAU } from './config.js';

export class Game {
  constructor() {
    this.events = [];
    this.phase = 'title';
    this.level = 0;
    this.tick = 0;
    this.age = 0;
    this.angle = 0;
    this.palette = 0;
    this.resetRun();
  }

  get stage() { return STAGES[this.level]; }
  get band() { return this.stage.bands[this.pulses % this.stage.bands.length]; }
  get speed() { return .65 + this.energy ** 1.45 * 12; }
  get inBand() { return this.energy >= this.band[0] && this.energy <= this.band[1]; }

  resetRun() {
    this.remaining = this.stage.seconds;
    this.energy = CORE.restEnergy;
    this.particles = CORE.initialParticles;
    this.score = 0;
    this.pulses = 0;
    this.combo = 0;
    this.holding = false;
    this.tripped = false;
    this.steer = 0;
    this.turn = 0;
    this.events.length = 0;
  }

  select(level) {
    if (!Number.isInteger(level) || !STAGES[level]) return false;
    this.level = level;
    return true;
  }

  start(level = this.level) {
    if (!this.select(level)) return false;
    this.resetRun();
    this.phase = 'playing';
    return true;
  }

  update(dt) {
    const playing = this.phase === 'playing';
    const idle = this.phase === 'title';
    if (!playing && !idle) return;
    this.age += dt;
    this.angle = (this.angle + (idle ? 1.12 : this.speed) * dt) % TAU;
    if (!playing) return;
    this.tick += 1;
    this.remaining = Math.max(0, this.remaining - dt);
    this.turn += (this.steer - this.turn) * Math.min(1, dt * 8);
    if (!this.remaining) {
      this.phase = 'gameover';
      this.cancelCharge();
      this.events.push({ type: 'timeout' });
      return;
    }
    if (this.holding && !this.tripped) {
      this.energy = Math.min(1, this.energy + dt * this.stage.rate);
      if (this.energy >= 1) {
        this.tripped = true;
        this.combo = 0;
        this.events.push({ type: 'overheat' });
      }
    } else {
      this.energy = Math.max(CORE.restEnergy, this.energy - dt * CORE.dischargeRate);
    }
  }

  charge() {
    if (this.phase !== 'playing' || this.holding) return false;
    this.holding = true;
    return true;
  }

  cancelCharge() {
    this.holding = false;
    this.tripped = false;
    this.steer = 0;
    this.energy = CORE.restEnergy;
  }

  release() {
    if (this.phase !== 'playing' || !this.holding) return false;
    if (!this.tripped) {
      if (this.inBand) {
        const [low, high] = this.band;
        const accuracy = clamp(1 - Math.abs((this.energy - low) / (high - low) * 2 - 1), 0, 1);
        const points = 100 + Math.round(accuracy * 60) + this.combo * 25 + (this.particles - CORE.initialParticles) * 5;
        this.score += points;
        this.combo += 1;
        this.pulses += 1;
        this.events.push({ type: 'pulse', points, combo: this.combo, perfect: accuracy >= .82 });
        if (this.pulses >= this.stage.goal) this.phase = 'victory';
      } else if (this.energy >= .23) {
        this.combo = 0;
        this.events.push({ type: 'miss', high: this.energy > this.band[1] });
      }
    }
    this.cancelCharge();
    return true;
  }

  style() {
    if (this.phase !== 'playing' && this.phase !== 'title') return false;
    this.palette = (this.palette + 1) % PALETTES.length;
    this.events.push({ type: 'style' });
    return true;
  }

  addParticle() {
    if (this.phase !== 'playing' && this.phase !== 'title') return false;
    if (this.particles === CORE.maxParticles) {
      this.events.push({ type: 'limit' });
      return false;
    }
    this.particles += 1;
    this.events.push({ type: 'particle' });
    return true;
  }

  action(type, data = {}) {
    switch (type) {
      case 'start': return this.start(data.level === undefined ? this.level : Number(data.level) - 1);
      case 'restart': return this.start();
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.cancelCharge();
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        return this.phase === 'victory' && this.start(this.level + 1);
      case 'menu':
        this.resetRun();
        this.phase = 'title';
        return true;
      case 'charge':
      case 'hold': return this.charge();
      case 'release': return this.release();
      case 'cancel': this.cancelCharge(); return true;
      case 'tap':
      case 'cycle_style': return this.style();
      case 'double_tap':
      case 'add_particle': return this.addParticle();
      case 'swipe':
        if (this.phase !== 'playing') return false;
        this.steer = clamp(Number(data.direction) || 0, -1, 1);
        return true;
      default: return false;
    }
  }

  getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null
    };
  }

  getStats() {
    return {
      tick: this.tick, score: this.score, level: this.level + 1, velocity: this.speed,
      energy: this.energy, particles: this.particles, remaining: this.remaining,
      pulses: this.pulses, combo: this.combo
    };
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, verify) => {
    try { checks[name] = { pass: Boolean(verify(new Game())), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  };
  check('ready bridge', 'A fresh game exposes one connected player and a ready phase.', game => {
    const state = game.getState();
    return state.phase === 'ready' && state.result === null && state.players[state.selfId].connected;
  });
  check('live tick', 'Only a playing simulation step advances tick, including around pause and restart.', game => {
    game.update(.02);
    if (game.getStats().tick !== 0) return false;
    game.action('start');
    game.update(.02);
    game.action('pause');
    game.update(.02);
    const paused = game.getStats().tick === 1 && game.getStats().tick === 1;
    game.action('resume');
    game.update(.02);
    game.action('restart');
    return paused && game.getStats().tick === 2 && game.getState().phase === 'playing';
  });
  check('charge and release', 'A timed release in the energy band creates a scored pulse.', game => {
    game.start();
    game.charge();
    while (!game.inBand && !game.tripped) game.update(.02);
    game.release();
    return game.pulses === 1 && game.score >= 100 && game.energy === CORE.restEnergy;
  });
  check('overheat recovery', 'Overheating blocks the pulse and unlocks on release.', game => {
    game.start();
    game.charge();
    game.update(2);
    game.update(.4);
    if (!game.tripped || !game.inBand) return false;
    game.release();
    return game.pulses === 0 && !game.tripped && game.charge();
  });
  check('palette and particle cap', 'Double taps add particles up to eight and single taps cycle the palette.', game => {
    game.action('tap');
    for (let i = 0; i < 12; i++) game.action('double_tap');
    return game.palette === 1 && game.particles === CORE.maxParticles;
  });
  check('stage win and advance', 'Completing the pulse target wins and the next stage starts a clean run.', game => {
    game.start();
    for (let i = 0; i < game.stage.goal; i++) {
      game.charge();
      game.update((game.band[0] + .03 - CORE.restEnergy) / game.stage.rate);
      game.release();
    }
    const won = game.getState().result === 'win';
    return won && game.action('next_level') && game.level === 1 && game.score === 0 && game.pulses === 0;
  });
  check('timeout and restart', 'An expired stage reports a loss and restart resets the clock.', game => {
    game.action('start', { level: STAGES.length });
    game.update(game.stage.seconds);
    const lost = game.getState().result === 'loss';
    return lost && game.action('restart') && game.remaining === game.stage.seconds && game.getState().result === null;
  });
  return checks;
}
