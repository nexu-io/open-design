import {
  BALL_RADIUS, BALLS_PER_TABLE, STEP, apronRail, flipper, innerRail, levels,
  outerRail, physics, shooter, slings,
} from './config.js';

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const segments = (points, bounce, kick = 0) => points.slice(1).map(([bx, by], index) => {
  const [ax, ay] = points[index];
  return { ax, ay, bx, by, bounce, kick };
});
const rails = [
  ...segments(outerRail, physics.wallBounce),
  ...segments(innerRail, physics.wallBounce),
  ...segments(apronRail, physics.wallBounce),
  ...slings.flatMap(points => segments(points, 0.96, 94)),
];

export function flipperTip(paddle) {
  return {
    x: paddle.x + paddle.side * Math.cos(paddle.angle) * flipper.length,
    y: paddle.y + Math.sin(paddle.angle) * flipper.length,
  };
}

export class PinballGame {
  constructor(onEvent = () => {}) {
    this.onEvent = onEvent;
    this.tick = 0;
    this.select(0);
  }

  select(index) {
    this.index = clamp(Math.trunc(Number(index) || 0), 0, levels.length - 1);
    this.reset('title');
  }

  start(index = this.index) {
    this.select(index);
    this.phase = 'playing';
    this.onEvent({ type: 'start' });
  }

  reset(phase) {
    this.phase = phase;
    this.level = levels[this.index];
    this.score = 0;
    this.hits = 0;
    this.shots = 0;
    this.lastStrike = -Infinity;
    this.balls = BALLS_PER_TABLE;
    this.time = 0;
    this.combo = 0;
    this.lastHit = -Infinity;
    this.reserve = 0;
    this.slingReadyAt = 0;
    this.bumpers = this.level.bumpers.map(([x, y, radius, color = 'main']) => ({
      x, y, radius, color: this.level.palette[color], readyAt: 0, flashUntil: 0,
    }));
    this.targets = this.level.targets.map(([x, y]) => ({
      x, y, radius: 12, lit: false, readyAt: 0, flashUntil: 0,
    }));
    this.flippers = [1, -1].map(side => ({
      side, x: side === 1 ? flipper.x : 374 - flipper.x,
      y: flipper.y, angle: physics.restAngle, held: false, pulseUntil: 0,
    }));
    this.loadBall();
  }

  loadBall() {
    this.ball = { ...shooter, vx: 0, vy: 0, mode: 'loaded', launchTime: 0 };
    this.combo = 0;
    this.lastHit = -Infinity;
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.phase = 'paused';
    this.reserve = 0;
    this.releaseInputs();
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  releaseInputs() {
    for (const paddle of this.flippers) {
      paddle.held = false;
      paddle.pulseUntil = 0;
    }
  }

  flip(side, pressed = true, pulse = true) {
    if (this.phase !== 'playing') return false;
    const paddle = this.flippers[side];
    if (!paddle) return false;
    if (pressed && !paddle.held && paddle.pulseUntil <= this.time) {
      this.onEvent({ type: 'flip', side });
    }
    if (pulse) paddle.pulseUntil = pressed ? this.time + 0.115 : 0;
    else paddle.held = pressed;
    return true;
  }

  launch() {
    if (this.phase !== 'playing' || this.ball.mode !== 'loaded') return false;
    this.ball.mode = 'launching';
    this.ball.launchTime = 0;
    this.onEvent({ type: 'launch', x: shooter.x, y: shooter.y });
    return true;
  }

  advance(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    this.reserve += Math.min(dt, 0.05);
    while (this.reserve >= STEP && this.phase === 'playing') {
      this.reserve -= STEP;
      this.tick++;
      this.time += STEP;
      this.step();
    }
  }

  step() {
    for (const paddle of this.flippers) {
      const target = paddle.held || paddle.pulseUntil > this.time ? physics.raisedAngle : physics.restAngle;
      const change = clamp(target - paddle.angle, -physics.flipSpeed * STEP, physics.flipSpeed * 0.64 * STEP);
      paddle.angle += change;
      paddle.speed = change / STEP;
    }

    const ball = this.ball;
    if (ball.mode === 'loaded') return;
    if (ball.mode === 'launching') {
      ball.launchTime += STEP;
      const t = clamp(ball.launchTime / 0.72, 0, 1);
      if (t < 0.77) {
        ball.x = shooter.x;
        ball.y = shooter.y - 475 * (1 - (1 - t / 0.77) ** 1.6);
      } else {
        const turn = (t - 0.77) / 0.23;
        ball.x = shooter.x - 45 * turn ** 1.5;
        ball.y = 145 - 25 * Math.sin(turn * Math.PI / 2);
      }
      if (t === 1) Object.assign(ball, { mode: 'live', vx: -480 + (BALLS_PER_TABLE - this.balls) * 43, vy: 83 + (this.index % 4) * 12 });
      return;
    }

    ball.vx *= 1 - physics.drag * STEP;
    ball.vy += (physics.gravity - ball.vy * physics.drag) * STEP;
    ball.x += ball.vx * STEP;
    ball.y += ball.vy * STEP;

    for (const rail of rails) {
      const impulse = this.contactSegment(rail, 0);
      if (impulse > 220 && rail.kick && this.time >= this.slingReadyAt) {
        this.slingReadyAt = this.time + 0.12;
        this.onEvent({ type: 'sling', x: ball.x, y: ball.y });
      }
    }
    for (const paddle of this.flippers) this.contactFlipper(paddle);
    for (const bumper of this.bumpers) this.contactCircle(bumper, 'bumper');
    for (const target of this.targets) this.contactCircle(target, 'target');
    for (const [x, y] of this.level.posts) this.contactCircle({ x, y, radius: 7 });

    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed > physics.speedCap) {
      ball.vx *= physics.speedCap / speed;
      ball.vy *= physics.speedCap / speed;
    }
    if (this.score >= this.level.goal && this.shots >= this.level.shots) this.finish('victory');
    else if (ball.y > 682 || ball.x < -25 || ball.x > 425 || ball.y < 32) this.drain();
  }

  contactSegment({ ax, ay, bx, by, bounce, kick }, radius, paddle) {
    const dx = bx - ax;
    const dy = by - ay;
    const ball = this.ball;
    const t = clamp(((ball.x - ax) * dx + (ball.y - ay) * dy) / (dx * dx + dy * dy), 0, 1);
    const ox = ball.x - ax - t * dx;
    const oy = ball.y - ay - t * dy;
    const distance = Math.hypot(ox, oy);
    const reach = BALL_RADIUS + radius;
    if (distance >= reach) return 0;
    const nx = distance > 0.001 ? ox / distance : 0;
    const ny = distance > 0.001 ? oy / distance : -1;
    ball.x += nx * (reach - distance + 0.02);
    ball.y += ny * (reach - distance + 0.02);

    const swing = paddle && ny < -0.16 ? Math.min(0, paddle.speed) : 0;
    let lift = 0;
    if (swing) {
      const normalMotion = -paddle.side * Math.sin(paddle.angle) * nx + Math.cos(paddle.angle) * ny;
      lift = Math.min(580, swing * t * normalMotion * flipper.length * 0.77);
    }
    const incoming = ball.vx * nx + ball.vy * ny;
    if (incoming >= lift) return 0;
    const force = (lift - incoming) * (1 + bounce) + kick;
    ball.vx += nx * force;
    ball.vy += ny * force;
    if (swing && force > 260 && this.time - this.lastStrike > 0.22) {
      this.lastStrike = this.time;
      this.shots++;
      this.onEvent({ type: 'strike', x: ball.x, y: ball.y });
    }
    return force;
  }

  contactFlipper(paddle) {
    const tip = flipperTip(paddle);
    this.contactSegment({
      ax: paddle.x, ay: paddle.y, bx: tip.x, by: tip.y, bounce: 0.62, kick: 0,
    }, flipper.radius, paddle);
  }

  contactCircle(item, type) {
    const ball = this.ball;
    const dx = ball.x - item.x;
    const dy = ball.y - item.y;
    const distance = Math.hypot(dx, dy);
    const reach = BALL_RADIUS + item.radius;
    if (distance >= reach) return;
    const nx = distance > 0.001 ? dx / distance : 0;
    const ny = distance > 0.001 ? dy / distance : -1;
    ball.x = item.x + nx * (reach + 0.02);
    ball.y = item.y + ny * (reach + 0.02);
    const incoming = ball.vx * nx + ball.vy * ny;
    if (incoming >= 0) return;
    const active = type && this.time >= item.readyAt;
    const kick = active ? (type === 'bumper' ? physics.bumperKick : 135) : 0;
    const force = -incoming * 1.87 + kick;
    ball.vx += nx * force;
    ball.vy += ny * force;
    if (!active) return;
    item.readyAt = this.time + 0.18;
    item.flashUntil = this.time + 0.25;
    this.award(type === 'bumper' ? 225 : item.lit ? 100 : 350, type, item);
    if (type === 'target') {
      item.lit = true;
      if (this.targets.every(target => target.lit)) {
        for (const target of this.targets) {
          target.lit = false;
          target.flashUntil = this.time + 0.65;
        }
        this.award(800, 'bank', { x: 187, y: 270, color: this.level.palette.cool });
      }
    }
  }

  award(base, type, item) {
    this.combo = this.time - this.lastHit <= physics.comboWindow ? this.combo + 1 : 1;
    this.lastHit = this.time;
    const multiplier = Math.min(4, 1 + Math.floor((this.combo - 1) / 2));
    const points = base * multiplier;
    this.score += points;
    this.hits++;
    this.onEvent({ type, x: item.x, y: item.y, color: item.color, points, multiplier, combo: this.combo });
  }

  drain() {
    this.balls--;
    this.onEvent({ type: 'drain', x: this.ball.x, y: 650 });
    if (this.balls > 0) this.loadBall();
    else this.finish('gameover');
  }

  finish(phase) {
    this.phase = phase;
    this.releaseInputs();
    this.onEvent({ type: phase, x: this.ball.x, y: this.ball.y });
  }
}
