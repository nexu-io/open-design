import { clamp, modes, settings, tau } from './config.js';

export class SpiralGame {
  constructor(reducedMotion = false) {
    this.reducedMotion = reducedMotion;
    this.phase = 'ready';
    this.modeIndex = 0;
    this.reset();
  }

  get mode() { return modes[this.modeIndex]; }

  reset() {
    this.time = 0;
    this.angle = -0.68;
    this.x = this.targetX = 0.5;
    this.z = this.targetZ = 0.5;
    this.pace = 0;
    this.shake = 0;
    this.travel = 0;
    this.noteIn = 0;
    this.notes = 0;
    this.particles = [];
    this.labels = [];
    this.dragging = false;
    this.layers = Array.from({ length: settings.circles }, () => ({ x: 0.5, z: 0.5 }));
  }

  select(index) {
    if (!Number.isInteger(index) || !modes[index]) return false;
    this.modeIndex = index;
    return true;
  }

  action(type, data = {}) {
    switch (type) {
      case 'start':
      case 'restart':
        this.reset();
        this.phase = 'playing';
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.release();
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'title':
        this.reset();
        this.phase = 'ready';
        return true;
      case 'next_level':
        this.select((this.modeIndex + 1) % modes.length);
        if (this.phase !== 'ready') this.action('restart');
        return true;
      case 'select_mode':
        return this.phase === 'ready' && this.select(data.index);
      case 'press':
      case 'drag':
      case 'move':
        return this.aim(data.x, data.z ?? data.y, type === 'press');
      case 'release':
        this.release();
        return true;
      default:
        return false;
    }
  }

  aim(x, z, press) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    const edge = settings.edgeInset;
    x = clamp(x, edge, 1 - edge);
    z = clamp(z, edge, 1 - edge);
    if (press) this.burst(x, z, 6);
    const distance = Math.hypot(x - this.targetX, z - this.targetZ);
    this.travel += press ? 0.013 : distance;
    this.targetX = x;
    this.targetZ = z;
    this.dragging = true;
    return true;
  }

  release() {
    this.dragging = false;
    this.travel = 0;
  }

  burst(x, z, count) {
    if (this.reducedMotion) return;
    for (let i = 0; i < count && this.particles.length < settings.particles; i++) {
      const angle = Math.random() * tau;
      const speed = 13 + Math.random() * 65;
      this.particles.push({ x, z, dx: Math.cos(angle) * speed, dz: Math.sin(angle) * speed, age: 0, life: 0.29 + Math.random() * 0.52, size: 0.7 + Math.random() * 2 });
    }
  }

  step(dt) {
    if (this.phase === 'paused') return;
    this.time += dt;
    const motion = this.reducedMotion ? 0.25 : 1;
    this.angle += dt * this.mode.spin * motion * (1 + this.pace * 0.45);
    if (this.phase !== 'playing' || dt <= 0) return;

    this.noteIn -= dt;
    const velocity = clamp(this.travel / dt * 0.38, 0, 1);
    this.pace += (velocity - this.pace) * (1 - Math.exp(-dt * (velocity > this.pace ? 10 : 3.5)));
    this.x += (this.targetX - this.x) * (1 - Math.exp(-dt * 6));
    this.z += (this.targetZ - this.z) * (1 - Math.exp(-dt * 6));
    for (let i = 0; i < this.layers.length; i++) {
      const follow = 1 - Math.exp(-dt * (13 - 10 * i / this.layers.length));
      const layer = this.layers[i];
      layer.x += (this.x - layer.x) * follow;
      layer.z += (this.z - layer.z) * follow;
    }
    this.shake *= Math.exp(-dt * 15);
    for (const particle of this.particles) particle.age += dt;
    for (const label of this.labels) label.age += dt;
    this.particles = this.particles.filter(particle => particle.age < particle.life);
    this.labels = this.labels.filter(label => label.age < 0.85);

    const shouldPlay = this.dragging && this.travel > 0.0012 && this.noteIn <= 0;
    this.travel = 0;
    if (!shouldPlay) return;

    const { root, scale, ratio } = this.mode;
    const degree = Math.min(scale.length - 1, Math.floor(this.targetX * scale.length));
    const octave = this.targetZ < 0.38 ? 12 : 0;
    const midi = root + scale[degree] + octave;
    this.notes++;
    this.noteIn = 0.27 - this.pace * 0.16;
    this.burst(this.targetX, this.targetZ, 3 + Math.floor(this.pace * 8));
    if (!this.reducedMotion && this.pace > 0.45) this.shake = this.pace * 3.5;
    this.labels.push({ x: this.targetX, z: this.targetZ, midi, age: 0 });
    return { midi, ratio, pace: this.pace, pan: this.targetX * 2 - 1 };
  }
}

export function runSelfTests() {
  const game = new SpiralGame(true);
  const check = (pass, detail) => ({ pass: Boolean(pass), detail });
  const tests = {
    ready: check(game.phase === 'ready' && game.modeIndex === 0, 'Initial state is ready in the first mode.'),
    circles: check(game.layers.length === 150, 'The spiral has exactly 150 layers.'),
    modes: check(modes.length >= 8 && modes.length <= 12 && game.select(modes.length - 1) && !game.select(modes.length) && game.action('next_level') && game.modeIndex === 0, 'The mode list validates and wraps.'),
  };
  game.action('start');
  const accepted = game.action('press', { x: 1.5, z: -1 });
  game.step(0.016);
  tests.drag = check(accepted && game.x > 0.5 && game.z < 0.5 && game.targetX < 1, 'Dragging is clamped and moves the live spiral smoothly.');
  game.action('pause');
  const frozen = game.x;
  game.step(0.04);
  tests.pause = check(game.phase === 'paused' && game.x === frozen && !game.dragging && game.action('resume') && game.phase === 'playing', 'Pause freezes motion and resume restores play.');
  game.action('release');
  tests.release = check(!game.dragging && game.step(0.04) === undefined, 'Releasing stops note generation.');
  game.action('restart');
  tests.restart = check(game.phase === 'playing' && game.x === 0.5 && game.notes === 0 && game.labels.length === 0, 'Restart returns to a clean playing state.');
  return tests;
}
