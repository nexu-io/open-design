import { PHYSICS as P, WIDTH, FLIPPERS, LAUNCH, RAMPS, RAILS, SLINGS, STAGES, flipperTip } from './config.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const segments = (paths) => paths.flatMap(({ points, radius }, index) =>
  points.slice(1).map((end, i) => ({ start: points[i], end, radius, index })),
);
const rails = segments(RAILS);
const slings = segments(SLINGS);

export function rampPosition(ramp, t) {
  const last = ramp.path.length - 1;
  const progress = clamp(t, 0, 1) * last;
  const i = Math.min(last - 1, Math.floor(progress));
  const blend = progress - i;
  return {
    x: ramp.path[i][0] + (ramp.path[i + 1][0] - ramp.path[i][0]) * blend,
    y: ramp.path[i][1] + (ramp.path[i + 1][1] - ramp.path[i][1]) * blend,
  };
}

export class Pinball {
  constructor() {
    this.level = 0;
    this.phase = 'title';
    this.events = [];
    this.resetTable();
  }

  get stage() { return STAGES[this.level]; }

  resetTable() {
    this.score = 0;
    this.balls = this.stage.balls;
    this.combo = 0;
    this.comboTime = 0;
    this.rampShots = 0;
    this.banks = 0;
    this.strikes = 0;
    this.serves = 0;
    this.clock = 0;
    this.events.length = 0;
    this.flippers = FLIPPERS.map(flipper => ({ ...flipper, angle: P.flipperRest, held: false, pulse: 0, credited: false }));
    this.bumpers = this.stage.bumpers.map(([x, y, r], i) => ({ x, y, r, color: ['coral', 'ice', 'violet', 'coral', 'ice'][i], flash: 0 }));
    this.targets = this.stage.targets.map(([x, y]) => ({ x, y, lit: false, flash: 0 }));
    this.slings = SLINGS.map(() => 0);
    this.rampLights = RAMPS.map(() => 0);
    this.ramp = null;
    this.serve();
  }

  select(level) {
    this.level = clamp(Math.trunc(level), 0, STAGES.length - 1);
    this.resetTable();
  }

  start() {
    this.resetTable();
    this.phase = 'playing';
  }

  serve(saved = false) {
    this.ball = { ...LAUNCH, vx: 0, vy: 0 };
    this.stallTime = 0;
    this.serveTime = P.serveDelay;
    this.saveAvailable = !saved;
    this.saveTime = 0;
    this.combo = 0;
    this.comboTime = 0;
  }

  launch() {
    if (this.phase !== 'playing' || this.serveTime <= 0) return false;
    this.serveTime = 0;
    this.saveTime = this.saveAvailable ? P.ballSave : 0;
    this.kickChute();
    return true;
  }

  kickChute() {
    this.ball.x = LAUNCH.x;
    this.ball.vx = 0;
    const offsets = [0, -48, 28, -23, 51];
    this.ball.vy = -P.launchSpeed + offsets[this.serves % offsets.length];
    this.serves += 1;
    this.events.push({ type: 'launch', x: this.ball.x, y: this.ball.y });
  }

  release() {
    for (const flipper of this.flippers) {
      flipper.held = false;
      flipper.pulse = 0;
    }
  }

  flip(side, pressed) {
    if (this.phase !== 'playing') return false;
    const flipper = this.flippers[side];
    const wasActive = flipper.held || flipper.pulse > 0;
    if (pressed === undefined) flipper.pulse = .115;
    else flipper.held = pressed;
    if (pressed !== false && !wasActive) {
      this.launch();
      this.events.push({ type: 'flip', side });
    }
    return true;
  }

  award(base, type, x, y, color) {
    this.combo = this.comboTime > 0 ? Math.min(P.maxCombo, this.combo + 1) : 1;
    this.comboTime = P.comboWindow;
    const value = base * this.combo;
    this.score += value;
    this.events.push({ type, x, y, color, value, combo: this.combo });
  }

  drain() {
    if (this.saveTime > 0 && this.saveAvailable) {
      this.serve(true);
      this.events.push({ type: 'save', x: 179, y: 539 });
      return;
    }
    this.balls -= 1;
    this.events.push({ type: this.balls ? 'drain' : 'loss', x: 179, y: 590 });
    if (this.balls) this.serve();
    else {
      this.phase = 'gameover';
      this.release();
    }
  }

  contact(x, y, radius, bounce, surfaceX = 0, surfaceY = 0) {
    const ball = this.ball;
    const dx = ball.x - x;
    const dy = ball.y - y;
    const gap = P.radius + radius;
    const distance = Math.hypot(dx, dy);
    if (distance >= gap) return null;
    const nx = distance > 1e-6 ? dx / distance : 0;
    const ny = distance > 1e-6 ? dy / distance : -1;
    ball.x = x + nx * (gap + .04);
    ball.y = y + ny * (gap + .04);
    const speed = (ball.vx - surfaceX) * nx + (ball.vy - surfaceY) * ny;
    if (speed >= 0) return null;
    ball.vx -= (1 + bounce) * speed * nx;
    ball.vy -= (1 + bounce) * speed * ny;
    return { nx, ny, speed };
  }

  hitSegment({ start, end, radius }, bounce) {
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const t = clamp(((this.ball.x - start[0]) * dx + (this.ball.y - start[1]) * dy) / (dx * dx + dy * dy), 0, 1);
    return this.contact(start[0] + dx * t, start[1] + dy * t, radius, bounce);
  }

  moveFlippers(dt) {
    for (const flipper of this.flippers) {
      const raised = flipper.held || flipper.pulse > 0;
      flipper.pulse = Math.max(0, flipper.pulse - dt);
      const previous = flipper.angle;
      const motion = (raised ? P.flipperSpeed : P.flipperReturn) * dt;
      flipper.angle += clamp((raised ? P.flipperRaised : P.flipperRest) - previous, -motion, motion);
      flipper.velocity = (flipper.angle - previous) / dt;
      if (!raised) flipper.credited = false;
    }
  }

  hitFlippers() {
    for (const flipper of this.flippers) {
      const tip = flipperTip(flipper);
      const dx = tip.x - flipper.x;
      const dy = tip.y - flipper.y;
      const t = clamp(((this.ball.x - flipper.x) * dx + (this.ball.y - flipper.y) * dy) / (P.flipperLength ** 2), 0, 1);
      const vx = -dy * t * flipper.velocity * flipper.side;
      const vy = dx * t * flipper.velocity * flipper.side;
      const hit = this.contact(flipper.x + dx * t, flipper.y + dy * t, P.flipperRadius - 2 * t, .64, vx, vy);
      if (hit && vy < -20 && hit.ny < -.2) {
        this.ball.vy = Math.min(this.ball.vy, -540 - t * 270);
        if (flipper.credited) continue;
        flipper.credited = true;
        this.strikes += 1;
        this.events.push({ type: 'strike', x: this.ball.x, y: this.ball.y, color: 'brass' });
      }
    }
  }

  hitFixtures(dt) {
    for (const bumper of this.bumpers) {
      bumper.flash = Math.max(0, bumper.flash - dt);
      const hit = this.contact(bumper.x, bumper.y, bumper.r, .98);
      if (!hit || bumper.flash > 0) continue;
      bumper.flash = .16;
      this.ball.vx += hit.nx * 170;
      this.ball.vy += hit.ny * 170;
      this.award(325, 'bumper', bumper.x, bumper.y, bumper.color);
    }
    for (const [x, y] of this.stage.posts) this.contact(x, y, 8, .84);
    for (const target of this.targets) {
      target.flash = Math.max(0, target.flash - dt);
      if (!this.contact(target.x, target.y, 10, .88) || target.lit) continue;
      target.lit = true;
      target.flash = .22;
      this.award(P.targetPoints, 'target', target.x, target.y, 'brass');
      if (this.targets.every(item => item.lit)) {
        for (const item of this.targets) item.lit = false;
        this.banks += 1;
        this.award(P.bankBonus, 'bank', 179, 449, 'brass');
      }
    }
    this.slings = this.slings.map(flash => Math.max(0, flash - dt));
    for (const sling of slings) {
      const hit = this.hitSegment(sling, .9);
      if (!hit || this.slings[sling.index] > 0 || this.ball.y > 535) continue;
      this.slings[sling.index] = .23;
      this.ball.vx += (sling.index === 0 ? 1 : -1) * 135;
      this.ball.vy = Math.min(-270, this.ball.vy - 185);
      this.award(P.slingPoints, 'sling', this.ball.x, this.ball.y, 'coral');
    }
  }

  checkRamp(previousY) {
    const { x, y, vy } = this.ball;
    const index = RAMPS.findIndex(ramp => previousY >= ramp.y && y < ramp.y && Math.abs(x - ramp.x) <= 19 && vy < -270);
    if (index < 0) return;
    this.ramp = { index, t: 0 };
    this.rampLights[index] = .82;
  }

  rideRamp(dt) {
    const ride = this.ramp;
    const ramp = RAMPS[ride.index];
    ride.t = Math.min(1, ride.t + dt / .57);
    Object.assign(this.ball, rampPosition(ramp, ride.t));
    if (ride.t < 1) return;
    this.ramp = null;
    this.ball.vx = ride.index === 0 ? 86 : -86;
    this.ball.vy = 215;
    this.rampShots += 1;
    this.award(P.rampPoints, 'ramp', this.ball.x, this.ball.y, ramp.color);
  }

  recoverBall(dt) {
    const ball = this.ball;
    if (ball.x > 341 && ball.y > 599 && ball.vy > 0) {
      this.kickChute();
      return;
    }
    this.stallTime = Math.hypot(ball.vx, ball.vy) < P.stallSpeed ? this.stallTime + dt : 0;
    if (this.stallTime < P.stallTime) return;
    this.stallTime = 0;
    ball.vx = ball.x < 179 ? 134 : -134;
    ball.vy = -255;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.clock += dt;
    this.comboTime = Math.max(0, this.comboTime - dt);
    this.saveTime = Math.max(0, this.saveTime - dt);
    this.moveFlippers(dt);
    this.rampLights = this.rampLights.map(flash => Math.max(0, flash - dt));

    if (this.serveTime > 0) {
      if (this.serveTime <= dt) this.launch();
      else this.serveTime -= dt;
      return;
    }
    if (this.ramp) this.rideRamp(dt);
    else {
      const ball = this.ball;
      const friction = 1 - P.drag * dt;
      const previousY = ball.y;
      ball.vx *= friction;
      ball.vy = ball.vy * friction + P.gravity * this.stage.pace * dt;
      const speed = Math.hypot(ball.vx, ball.vy);
      if (speed > P.maxSpeed) {
        ball.vx *= P.maxSpeed / speed;
        ball.vy *= P.maxSpeed / speed;
      }
      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;
      for (const rail of rails) this.hitSegment(rail, P.railBounce);
      this.hitFixtures(dt);
      this.hitFlippers();
      this.checkRamp(previousY);
      if (ball.y > 653 || ball.x < 0 || ball.x > WIDTH) this.drain();
      else this.recoverBall(dt);
    }
    const { goal, strikeGoal, rampGoal = 0 } = this.stage;
    if (this.phase === 'playing' && this.score >= goal && this.strikes >= strikeGoal && this.rampShots >= rampGoal) {
      this.phase = 'victory';
      this.release();
      this.events.push({ type: 'win', x: 179, y: 370, color: 'brass' });
    }
  }
}
