import { FIELD, PHYSICS as P, STAGES, center, clamp } from './config.js';

const neutral = () => ({ y: center.y, target: center.y, velocity: 0 });
const paddleXs = [FIELD.left + P.paddleInset, FIELD.right - P.paddleInset];

function reflectedY(y) {
  const top = FIELD.top + P.ballRadius;
  const span = FIELD.bottom - P.ballRadius - top;
  const wrapped = ((y - top) % (span * 2) + span * 2) % (span * 2);
  return top + Math.min(wrapped, span * 2 - wrapped);
}

export class Match {
  constructor(emit = () => {}) {
    this.emit = emit;
    this.levelIndex = 0;
    this.mode = 'solo';
    this.reset('ready');
  }

  get stage() { return STAGES[this.levelIndex]; }
  get reach() { return this.stage.reach; }
  get result() { return ['win', 'loss'].includes(this.phase) ? this.phase : null; }

  reset(phase = 'playing') {
    this.phase = phase;
    this.points = [0, 0];
    this.rally = 0;
    this.bestRally = 0;
    this.hits = 0;
    this.tick = 0;
    this.time = 0;
    this.paddles = paddleXs.map(x => ({ x, ...neutral() }));
    this.serve(1, this.stage.delay ?? P.serveDelay);
  }

  select(levelIndex, mode) {
    this.levelIndex = clamp(Math.trunc(levelIndex), 0, STAGES.length - 1);
    this.mode = mode;
  }

  serve(direction, delay) {
    this.ball = { x: center.x, y: center.y, vx: 0, vy: 0, spin: 0 };
    this.serveDirection = direction;
    this.countdown = delay;
    this.rally = 0;
  }

  launch() {
    if (this.phase !== 'playing' || this.countdown <= 0) return false;
    const point = this.points[0] + this.points[1];
    const angle = (this.stage.sweep ?? .26) * (point % 2 ? -1 : 1);
    this.ball.vx = Math.cos(angle) * this.stage.pace * this.serveDirection;
    this.ball.vy = Math.sin(angle) * this.stage.pace;
    this.countdown = 0;
    this.emit('serve', { ...this.ball });
    return true;
  }

  aim(player, y) {
    if (!Number.isFinite(y) || !this.paddles[player]) return;
    const half = this.reach / 2;
    this.paddles[player].target = clamp(y, FIELD.top + half, FIELD.bottom - half);
  }

  aimCpu() {
    const { ball, stage, time } = this;
    if (ball.vx <= 0) {
      this.aim(1, center.y + Math.sin(time * 1.7) * 42);
      return;
    }
    const ahead = Math.max(0, (paddleXs[1] - P.ballRadius - P.paddleWidth / 2 - ball.x) / ball.vx);
    const projected = reflectedY(ball.y + ball.vy * ahead + ball.spin * ahead ** 2 * .25);
    const read = ball.y + (projected - ball.y) * stage.aim;
    const offset = Math.sin(time * 2.7 + this.points[0] * 2) * (1 - stage.aim) * 84;
    // The CPU aims off-center to send the ball back at an angle.
    this.aim(1, read + offset + (this.paddles[0].y > center.y ? 25 : -25));
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.time += dt;
    this.tick++;
    if (this.mode === 'solo') this.aimCpu();
    this.paddles.forEach((paddle, index) => {
      const speed = index === 1 && this.mode === 'solo' ? this.stage.cpu : P.playerSpeed;
      const travel = clamp(paddle.target - paddle.y, -speed * dt, speed * dt);
      paddle.y += travel;
      paddle.velocity = travel / dt;
    });

    if (this.countdown > 0) {
      if (this.countdown <= dt) this.launch();
      else this.countdown -= dt;
      return;
    }

    const { ball } = this;
    const previousX = ball.x;
    const previousY = ball.y;
    ball.vy = clamp(ball.vy + ball.spin * dt, -P.speedLimit, P.speedLimit);
    ball.spin *= Math.exp(-P.spinDecay * dt);
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    this.checkPaddle(ball.vx < 0 ? 0 : 1, previousX, previousY);
    const top = FIELD.top + P.ballRadius;
    const bottom = FIELD.bottom - P.ballRadius;
    if (ball.y < top || ball.y > bottom) {
      ball.y = ball.y < top ? 2 * top - ball.y : 2 * bottom - ball.y;
      ball.vy *= -1;
      ball.spin *= -.65;
      this.emit('rail', { ...ball });
    }

    if (ball.x < FIELD.left - P.ballRadius) this.point(1);
    if (ball.x > FIELD.right + P.ballRadius) this.point(0);
  }

  checkPaddle(index, previousX, previousY) {
    const { ball, reach } = this;
    const paddle = this.paddles[index];
    const direction = index === 0 ? 1 : -1;
    const face = paddle.x + direction * (P.paddleWidth / 2 + P.ballRadius);
    if ((previousX - face) * direction < 0 || (ball.x - face) * direction >= 0) return;
    const crossing = (face - previousX) / (ball.x - previousX);
    const contactY = previousY + (ball.y - previousY) * crossing;
    const paddleY = paddle.y - paddle.velocity * P.step * (1 - crossing);
    const distance = contactY - paddleY;
    if (Math.abs(distance) > reach / 2 + P.ballRadius * .75) return;

    const offset = clamp(distance / (reach / 2), -1, 1);
    const swing = clamp(paddle.velocity / P.playerSpeed, -1, 1);
    const angle = clamp(offset * P.maxAngle + swing * .17, -1.17, 1.17);
    const speed = clamp(Math.hypot(ball.vx, ball.vy) * this.stage.gain, this.stage.pace, P.speedLimit);
    ball.x = face + direction * .05;
    ball.y = contactY;
    ball.vx = direction * speed * Math.cos(angle);
    ball.vy = speed * Math.sin(angle);
    ball.spin = swing * speed * P.spinTransfer * (this.stage.spin ?? 1);
    this.rally++;
    this.bestRally = Math.max(this.rally, this.bestRally);
    if (index === 0) this.hits++;
    this.emit('hit', { x: ball.x, y: ball.y, direction, index, rally: this.rally, offset });
  }

  point(index) {
    this.points[index]++;
    this.emit('point', { ...this.ball, index, points: this.points[index] });
    if (this.points[index] >= this.stage.points) {
      this.phase = index === 0 ? 'win' : 'loss';
      this.emit(this.phase, { index });
      return;
    }
    this.serve(index === 0 ? -1 : 1, this.stage.delay ?? P.pointDelay);
  }
}
