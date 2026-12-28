import { LEVELS, LIMITS } from './config.js';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.width = 1;
    this.height = 1;
    this.reset(0, 'ready');
  }

  get level() { return LEVELS[this.stage]; }

  reset(stage, phase = 'playing') {
    this.stage = ((stage % LEVELS.length) + LEVELS.length) % LEVELS.length;
    this.phase = phase;
    this.time = 0;
    this.tick = 0;
    this.score = 0;
    this.combo = 0;
    this.lastRelease = -Infinity;
    this.lastInput = 0;
    this.player = { x: 0, y: 0 };
    this.strokes = [];
    this.particles = [];
    this.ripples = [];
    this.popups = [];
    this.active = null;
    this.shake = 0;
  }

  resize(width, height) {
    const scale = (point) => {
      point.x *= width / this.width;
      point.y *= height / this.height;
    };
    this.strokes.forEach((stroke) => stroke.points.forEach(scale));
    [this.player, ...this.particles, ...this.ripples, ...this.popups].forEach(scale);
    this.width = width;
    this.height = height;
  }

  action(type, data = {}) {
    switch (type) {
      case 'start':
        if (this.phase !== 'ready') return false;
        this.reset(this.stage);
        return true;
      case 'restart':
        this.reset(this.stage);
        return true;
      case 'menu':
        this.reset(this.stage, 'ready');
        return true;
      case 'select':
        if (!Number.isInteger(data.index)) return false;
        this.reset(data.index, this.phase);
        return true;
      case 'next_level':
        this.reset(this.stage + 1);
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.finish(true);
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'draw_start':
      case 'draw_move':
      case 'draw_end':
      case 'draw_cancel':
        return this.draw(type, data);
      default:
        return false;
    }
  }

  draw(type, data) {
    if (this.phase !== 'playing') return false;
    if (type === 'draw_cancel') return this.finish(true);
    if (type !== 'draw_start' && !this.active) return false;
    if (type === 'draw_end' && (data.x === undefined || data.y === undefined)) return this.finish();
    if (!Number.isFinite(data.x) || !Number.isFinite(data.y)) return false;
    if (type === 'draw_start' && this.active) return false;

    const x = clamp(data.x, 0, this.width);
    const y = clamp(data.y, 0, this.height);
    this.player = { x, y };
    this.lastInput = this.time;
    if (type === 'draw_start') {
      this.active = { points: [{ x, y, s: 0 }], length: 0, released: null, seed: this.random() * Math.PI * 2 };
      this.strokes.push(this.active);
      if (this.strokes.length > LIMITS.strokes) this.strokes.shift();
      return true;
    }

    const stroke = this.active;
    const last = stroke.points.at(-1);
    const distance = Math.hypot(x - last.x, y - last.y);
    if (distance >= LIMITS.step || (distance > 0 && type === 'draw_end')) {
      const count = clamp(Math.ceil(distance / LIMITS.step), 1, 42);
      for (let i = 1; i <= count; i++) {
        const mix = i / count;
        stroke.points.push({ x: last.x + (x - last.x) * mix, y: last.y + (y - last.y) * mix, s: stroke.length + distance * mix });
      }
      stroke.length += distance;
      if (stroke.points.length > LIMITS.points) stroke.points.splice(0, stroke.points.length - LIMITS.points);
      if (distance > 13) this.spark(x, y, Math.min(3, this.level.arms), 39);
    }
    return type === 'draw_end' ? this.finish() : true;
  }

  finish(cancelled = false) {
    if (!this.active) return false;
    const stroke = this.active;
    this.active = null;
    stroke.released = this.time;
    if (cancelled) return true;

    const { x, y } = stroke.points.at(-1);
    const radius = 42 + this.stage * 5 + Math.min(55, stroke.length / 7);
    this.ripples.push({ x, y, age: 0, radius });
    if (this.ripples.length > LIMITS.strokes) this.ripples.shift();
    this.spark(x, y, 12 + this.level.arms * 2, 116);
    if (stroke.length < 16) return true;

    this.combo = this.time - this.lastRelease <= LIMITS.comboWindow ? Math.min(this.combo + 1, 9) : 1;
    this.lastRelease = this.time;
    const gain = Math.min(120, Math.round(stroke.length / 8)) * this.combo;
    this.score += gain;
    this.popups.push({ x, y, gain, combo: this.combo, age: 0 });
    if (this.popups.length > LIMITS.strokes) this.popups.shift();
    this.shake = Math.min(3.4, 0.55 + gain * 0.022);
    return true;
  }

  spark(x, y, count, force) {
    for (let i = 0; i < count; i++) {
      const angle = this.random() * Math.PI * 2;
      const speed = force * (0.3 + this.random());
      this.particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        age: 0, life: 0.28 + this.random() * 0.7, size: 0.7 + this.random() * 2,
        hue: this.level.hues[i % this.level.hues.length],
      });
    }
    if (this.particles.length > LIMITS.particles) this.particles.splice(0, this.particles.length - LIMITS.particles);
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, LIMITS.frame);
    this.tick++;
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 12);
    if (this.time - this.lastRelease > LIMITS.comboWindow) this.combo = 0;
    this.strokes = this.strokes.filter(({ released }) => released === null || this.time - released < this.level.life);
    this.particles = this.particles.filter((particle) => {
      particle.age += dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 65 * dt;
      return particle.age < particle.life;
    });
    this.ripples = this.ripples.filter((ripple) => (ripple.age += dt) < 0.9);
    this.popups = this.popups.filter((popup) => (popup.age += dt) < 1.15);
  }
}

export function runSelfTests() {
  const checks = {
    'Stage configuration'(game) {
      return LEVELS.length === 10 && LEVELS.every((level, index) =>
        level.hues.length === 4 && level.notes.length === 5 && level.life > (LEVELS[index - 1]?.life ?? 0));
    },
    'Simulation clock'(game) {
      game.step(1);
      if (game.tick !== 0 || !game.action('start')) return false;
      game.step(1);
      return game.tick === 1 && game.time === LIMITS.frame;
    },
    'Gesture and resonance'(game) {
      game.action('start');
      for (let i = 0; i < 2; i++) {
        game.action('draw_start', { x: 30, y: 30 });
        game.action('draw_move', { x: 140, y: 100 });
        game.action('draw_end');
      }
      return game.combo === 2 && game.score > 0 && game.ripples.length === 2 && game.player.x === 140;
    },
    'Release and decay'(game) {
      game.action('start');
      game.action('draw_start', { x: 30, y: 30 });
      game.action('draw_end');
      for (let i = 0; i < 120; i++) game.step(0.04);
      return [game.strokes, game.particles, game.ripples, game.popups].every((items) => items.length === 0);
    },
    'Pause and resume'(game) {
      game.action('start');
      game.action('draw_start', { x: 30, y: 30 });
      game.action('pause');
      game.step(0.02);
      if (game.tick !== 0 || game.active || game.score) return false;
      game.action('resume');
      game.step(0.02);
      return game.phase === 'playing' && game.tick === 1;
    },
    'Stage wrap and restart'(game) {
      game.action('select', { index: LEVELS.length - 1 });
      game.action('next_level');
      if (game.stage !== 0 || game.phase !== 'playing') return false;
      game.step(0.02);
      game.action('restart');
      return game.tick === 0 && game.score === 0 && game.strokes.length === 0;
    },
    'Invalid gesture isolation'(game) {
      game.action('start');
      return !game.action('draw_move', { x: 1, y: 1 }) &&
        !game.action('draw_start', { x: NaN, y: 1 }) &&
        !game.action('select', { index: 1.5 }) && game.strokes.length === 0;
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    const game = new Game(() => 0.5);
    game.resize(390, 844);
    try {
      const pass = check(game);
      return [name, { pass, detail: pass ? 'Verified on an isolated simulation.' : 'Expected simulation state did not match.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}
