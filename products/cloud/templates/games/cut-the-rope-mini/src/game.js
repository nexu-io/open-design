import { BOARD, LEVELS, PHYSICS } from './config.js';

const { radius, gravity, step, wall, cutReach } = PHYSICS;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function pointSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

export function crossesRope(ax, ay, bx, by, px, py, qx, qy) {
  const side = (x, y, ux, uy, vx, vy) => (vx - ux) * (y - uy) - (vy - uy) * (x - ux);
  if (side(px, py, ax, ay, bx, by) * side(qx, qy, ax, ay, bx, by) < 0
    && side(ax, ay, px, py, qx, qy) * side(bx, by, px, py, qx, qy) < 0) return true;
  return Math.min(
    pointSegment(px, py, ax, ay, bx, by), pointSegment(qx, qy, ax, ay, bx, by),
    pointSegment(ax, ay, px, py, qx, qy), pointSegment(bx, by, px, py, qx, qy),
  ) <= cutReach;
}

export class Game {
  constructor() {
    this.tick = 0;
    this.load(0, 'title');
  }

  load(index, phase = 'playing') {
    if (!Number.isInteger(index) || !LEVELS[index]) return false;
    this.levelIndex = index;
    this.level = LEVELS[index];
    this.phase = phase;
    const [x, y] = this.level.candy;
    this.candy = { x, y, vx: 0, vy: 0, angle: -0.24 };
    this.ropes = this.level.pins.map(([px, py]) => ({ x: px, y: py, length: Math.hypot(x - px, y - py), cut: false }));
    this.stars = this.level.stars.map(([sx, sy]) => ({ x: sx, y: sy, caught: false }));
    this.events = [];
    this.time = 0;
    this.elapsed = 0;
    this.accumulator = 0;
    this.cuts = 0;
    this.collected = 0;
    this.score = 0;
    return true;
  }

  get mouth() {
    const [x, y, width] = this.level.mouth;
    const [amplitude, speed] = this.level.motion ?? [0, 0];
    return { x: x + amplitude * Math.sin(this.time * Math.PI * 2 * speed), y, width };
  }

  cut(index) {
    const rope = this.ropes[index];
    if (this.phase !== 'playing' || !rope || rope.cut) return false;
    rope.cut = true;
    this.cuts++;
    this.events.push({ type: 'cut', x: (rope.x + this.candy.x) / 2, y: (rope.y + this.candy.y) / 2 });
    return true;
  }

  swipe(x1, y1, x2, y2) {
    if (this.phase !== 'playing' || ![x1, y1, x2, y2].every(Number.isFinite)
      || Math.hypot(x2 - x1, y2 - y1) < 3) return false;
    const { x, y } = this.candy;
    let hit = false;
    this.ropes.forEach((rope, i) => {
      const dx = x - rope.x, dy = y - rope.y;
      const length = Math.hypot(dx, dy);
      if (!rope.cut && length > radius && crossesRope(
        x1, y1, x2, y2, rope.x, rope.y, x - dx * radius / length, y - dy * radius / length,
      )) hit = this.cut(i) || hit;
    });
    return hit;
  }

  advance(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.accumulator += Math.min(dt, 0.05);
    while (this.accumulator + 1e-9 >= step && this.phase === 'playing') {
      this.accumulator -= step;
      this.update(step);
    }
  }

  update(dt) {
    this.tick++;
    this.elapsed += dt;
    // The moving targets start on the first cut so the opening remains readable.
    if (!this.cuts) return;
    const previousMouth = this.mouth;
    this.time += dt;
    const ball = this.candy;
    const oldX = ball.x, oldY = ball.y;
    const damping = Math.exp(-PHYSICS.drag * dt);
    ball.x += ball.vx * damping * dt;
    ball.y += (ball.vy * damping + gravity * dt) * dt;

    for (let pass = 0; pass < 10; pass++) {
      for (const rope of this.ropes) {
        if (rope.cut) continue;
        const dx = ball.x - rope.x, dy = ball.y - rope.y;
        const distance = Math.hypot(dx, dy);
        if (distance <= rope.length) continue;
        const pull = (distance - rope.length) / distance;
        ball.x -= dx * pull;
        ball.y -= dy * pull;
      }
    }
    ball.vx = (ball.x - oldX) / dt;
    ball.vy = (ball.y - oldY) / dt;
    this.bounce(ball);
    ball.angle += ball.vx * dt / 31;
    this.collect(oldX, oldY);

    const mouth = this.mouth;
    if (ball.y > oldY && oldY <= mouth.y && ball.y >= mouth.y) {
      const t = (mouth.y - oldY) / (ball.y - oldY);
      const crossingX = oldX + (ball.x - oldX) * t;
      const mouthX = previousMouth.x + (mouth.x - previousMouth.x) * t;
      if (Math.abs(crossingX - mouthX) <= mouth.width) {
        this.finish('victory', mouthX, mouth.y);
        return;
      }
    }
    if (ball.y >= BOARD.floor || this.time >= 24) this.finish('gameover', ball.x, Math.min(ball.y, BOARD.floor));
  }

  bounce(ball) {
    const edge = wall + radius;
    if (ball.x < edge || ball.x > BOARD.width - edge) {
      ball.x = clamp(ball.x, edge, BOARD.width - edge);
      ball.vx *= -PHYSICS.wallBounce;
      if (Math.abs(ball.vx) > 34) this.events.push({ type: 'bump', x: ball.x, y: ball.y });
    }
    for (const [x, y, size] of this.level.pegs ?? []) {
      const dx = ball.x - x, dy = ball.y - y;
      const distance = Math.hypot(dx, dy);
      if (distance >= size + radius) continue;
      const nx = distance ? dx / distance : 0, ny = distance ? dy / distance : -1;
      ball.x = x + nx * (size + radius);
      ball.y = y + ny * (size + radius);
      const toward = ball.vx * nx + ball.vy * ny;
      if (toward >= 0) continue;
      const impulse = toward * (1 + PHYSICS.bumperBounce);
      ball.vx -= nx * impulse;
      ball.vy -= ny * impulse;
      if (toward < -34) this.events.push({ type: 'bump', x: ball.x, y: ball.y });
    }
  }

  collect(oldX, oldY) {
    for (const star of this.stars) {
      if (star.caught || pointSegment(star.x, star.y, oldX, oldY, this.candy.x, this.candy.y) > PHYSICS.starReach) continue;
      star.caught = true;
      const value = ++this.collected * 100;
      this.score += value;
      this.events.push({ type: 'star', x: star.x, y: star.y, value, combo: this.collected });
    }
  }

  finish(phase, x, y) {
    this.phase = phase;
    if (phase === 'victory') this.score += 500;
    this.events.push({ type: phase, x, y });
  }
}
