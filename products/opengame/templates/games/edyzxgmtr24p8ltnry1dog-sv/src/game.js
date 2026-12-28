import { AMBIENT, PHYSICS, STAGES, clamp } from './config.js';

const TAU = Math.PI * 2;

function formation(name, index) {
  const angle = index * 2.39996;
  const radius = Math.sqrt((index + 0.6) / PHYSICS.count) * 0.46;
  if (name === 'eddies') {
    const side = index % 2 === 0 ? -1 : 1;
    return [0.5 + side * 0.22 + Math.cos(angle) * radius * 0.49, 0.5 + side * 0.18 + Math.sin(angle) * radius * 0.56];
  }
  if (name === 'bands') {
    return [0.13 + (index % 5) * 0.18, 0.17 + Math.floor(index / 5) * 0.16 + Math.sin(angle) * 0.054];
  }
  return [0.5 + Math.cos(angle) * radius, 0.5 + Math.sin(angle) * radius];
}

export class FusionGame {
  constructor(width = 350, height = 490) {
    this.width = width;
    this.height = height;
    this.tick = 0;
    this.reset(0, 'title');
  }

  reset(level, phase = 'playing') {
    this.level = level;
    this.stage = STAGES[level] ?? AMBIENT;
    this.phase = phase;
    this.score = 0;
    this.fusions = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.elapsed = 0;
    this.remaining = this.stage.seconds ?? 0;
    this.events = [];
    this.grip = null;
    this.balls = Array.from({ length: PHYSICS.count }, (_, i) => {
      const [x, y] = formation(this.stage.formation, i);
      const angle = i * 2.156 + level * 0.71;
      const speed = 13 + (i % 6) * 2.8;
      const base = 9 + ((i * 11) % 14) * 0.58 + (i % 7 === 0 ? 2.5 : 0);
      return {
        id: i, x: x * this.width, y: y * this.height, vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed, base, radius: base, pulse: 0, cooldown: 0, tone: i % 5,
      };
    });
  }

  resize(width, height) {
    const sx = width / this.width;
    const sy = height / this.height;
    for (const ball of this.balls) {
      ball.x *= sx;
      ball.y *= sy;
    }
    if (this.grip) {
      this.grip.x *= sx;
      this.grip.y *= sy;
    }
    this.width = width;
    this.height = height;
  }

  grab(x, y) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    let nearest;
    let distance = Infinity;
    for (const ball of this.balls) {
      const gap = Math.hypot(x - ball.x, y - ball.y);
      if (gap < ball.radius + PHYSICS.pickupPadding && gap < distance) {
        distance = gap;
        nearest = ball;
      }
    }
    if (!nearest) return false;
    this.combo = 0;
    this.grip = { ball: nearest, x, y, age: 0, release: false, fused: new Set() };
    this.events.push({ type: 'grab', tone: nearest.tone });
    return true;
  }

  move(x, y) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (!this.grip || this.grip.release) return this.grab(x, y);
    this.grip.x = clamp(x, 0, this.width);
    this.grip.y = clamp(y, 0, this.height);
    return true;
  }

  release(immediate = false) {
    if (!this.grip) return;
    if (immediate || this.grip.age >= 0.23) {
      this.grip = null;
      this.combo = 0;
    } else {
      this.grip.release = true;
    }
  }

  fuse(held, ball, grip) {
    held.pulse = ball.pulse = PHYSICS.pulseTime;
    ball.cooldown = 0.72;
    grip.fused.add(ball.id);
    this.fusions++;
    this.bestCombo = Math.max(this.bestCombo, ++this.combo);
    const points = PHYSICS.scorePerFusion + Math.min(this.combo - 1, 6) * 25;
    this.score += points;
    this.events.push({
      type: 'fusion', x: (held.x + ball.x) / 2, y: (held.y + ball.y) / 2,
      tone: ball.tone, points, combo: this.combo,
    });
  }

  step(dt) {
    if (this.phase !== 'playing' && this.phase !== 'title') return;
    const playing = this.phase === 'playing';
    this.elapsed += dt;
    if (playing) {
      this.tick++;
      if (this.stage.seconds) this.remaining = Math.max(0, this.remaining - dt);
    }
    const grip = this.grip;
    if (grip) {
      grip.age += dt;
      if (grip.release && grip.age >= 0.23) this.release();
    }
    const active = this.grip;
    const held = active?.ball;
    for (const ball of this.balls) {
      ball.pulse = Math.max(0, ball.pulse - dt);
      ball.cooldown = Math.max(0, ball.cooldown - dt);
      const swelling = 0.39 * Math.sin(Math.PI * ball.pulse / PHYSICS.pulseTime);
      const size = ball.base * ((held === ball ? PHYSICS.heldGrowth : 1) + swelling);
      ball.radius += (size - ball.radius) * Math.min(1, dt * 14);
      if (held === ball) {
        ball.vx = clamp((active.x - ball.x) * 15, -720, 720);
        ball.vy = clamp((active.y - ball.y) * 15, -720, 720);
      } else {
        const angle = ball.id * 1.38 + ball.tone * TAU / 5 + this.elapsed * 0.77;
        ball.vx += Math.cos(angle) * 16 * this.stage.drift * dt;
        ball.vy += Math.sin(angle) * 16 * this.stage.drift * dt;
        if (held) {
          const dx = held.x - ball.x;
          const dy = held.y - ball.y;
          const gap = Math.hypot(dx, dy);
          if (gap < PHYSICS.pullRange && gap > 1) {
            const pull = (1 - gap / PHYSICS.pullRange) * PHYSICS.pullForce * this.stage.pull * dt / gap;
            ball.vx += dx * pull;
            ball.vy += dy * pull;
          }
          if (gap < (held.radius + ball.radius) * 0.88 && !ball.cooldown && !active.fused.has(ball.id)) {
            this.fuse(held, ball, active);
            const push = 54 / Math.max(1, gap);
            ball.vx -= dx * push;
            ball.vy -= dy * push;
          }
        }
        const speedLimit = held ? 126 : 45 * this.stage.drift;
        const speed = Math.hypot(ball.vx, ball.vy);
        const damping = Math.min(1 - dt * 0.29, speedLimit / Math.max(speed, 1));
        ball.vx *= damping;
        ball.vy *= damping;
      }
      const edge = ball.radius + 3;
      ball.x = clamp(ball.x + ball.vx * dt, edge, this.width - edge);
      ball.y = clamp(ball.y + ball.vy * dt, edge, this.height - edge);
      if (ball.x === edge || ball.x === this.width - edge) ball.vx *= -0.84;
      if (ball.y === edge || ball.y === this.height - edge) ball.vy *= -0.84;
    }
    if (playing && this.stage.goal) {
      if (this.score >= this.stage.goal) this.finish('victory');
      else if (this.remaining === 0) this.finish('gameover');
    }
  }

  finish(phase) {
    this.release(true);
    this.phase = phase;
    this.events.push({ type: phase });
  }
}
