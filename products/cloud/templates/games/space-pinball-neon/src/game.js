import {
  WIDTH, HEIGHT, STEP, BALL_RADIUS, MAX_SPEED, BALLS, SPAWN, STAGES,
  RAILS, SLINGS, FLIPPERS, FLIP_LENGTH, FLIP_RADIUS, RAMPS,
} from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const slingRails = SLINGS.flatMap(([ax, ay, bx, by, cx, cy], index) => [
  [ax, ay, bx, by, index], [bx, by, cx, cy], [cx, cy, ax, ay],
]);

export class Pinball {
  constructor(emit = () => {}) {
    this.emit = emit;
    this.level = 0;
    this.reset('title');
  }

  reset(mode) {
    this.mode = mode;
    this.score = 0;
    this.balls = BALLS;
    this.tick = 0;
    this.hits = 0;
    this.ramps = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.multiplier = 1;
    this.boostTime = 0;
    this.bumpers = this.stage.bumpers.map(([x, y, radius, tone]) => ({ x, y, radius, tone, flash: 0 }));
    this.flippers = FLIPPERS.map(arm => ({ ...arm, angle: arm.rest, omega: 0, held: false, pulse: 0 }));
    this.slingTime = [0, 0];
    this.serve();
  }

  get stage() { return STAGES[this.level]; }

  select(index) {
    if (!Number.isInteger(index) || !STAGES[index]) return false;
    this.level = index;
    this.reset('title');
    return true;
  }

  serve() {
    this.ball = { ...SPAWN, vx: 0, vy: 0, mode: 'waiting' };
    this.charge = 0;
    this.flight = 0;
    this.armedRamps = RAMPS.map(() => false);
  }

  launch(power = .72) {
    if (this.mode !== 'playing' || this.ball.mode !== 'waiting') return false;
    this.launchPower = clamp(Number.isFinite(power) ? power : .72, 0, 1);
    this.ball.mode = 'launch';
    this.charge = 0;
    this.emit('launch', { ...this.ball, power: this.launchPower });
    return true;
  }

  flip(side, held) {
    if (this.mode !== 'playing') return false;
    const arm = this.flippers[side];
    if (held !== false && !arm.held && arm.pulse <= 0) this.emit('flip', { side });
    arm.held = held === true;
    if (held !== false) arm.pulse = .095;
    return true;
  }

  release() {
    for (const arm of this.flippers) {
      arm.held = false;
      arm.pulse = 0;
    }
    this.charge = 0;
  }

  action(action) {
    switch (action.type) {
      case 'start':
        if (this.mode !== 'title') return false;
        this.reset('playing');
        return true;
      case 'restart':
        this.reset('playing');
        return true;
      case 'pause':
        if (this.mode !== 'playing') return false;
        this.release();
        this.mode = 'paused';
        return true;
      case 'resume':
        if (this.mode !== 'paused') return false;
        this.mode = 'playing';
        return true;
      case 'next_level':
        if (this.mode !== 'victory' || this.level + 1 >= STAGES.length) return false;
        this.level++;
        this.reset('playing');
        return true;
      case 'select_level':
        return this.mode === 'title' && this.select(action.level - 1);
      case 'launch': return this.launch(action.power);
      case 'left': case 'flip_left': return this.flip(0, action.pressed);
      case 'right': case 'flip_right': return this.flip(1, action.pressed);
      default: return false;
    }
  }

  award(base, x, y, kind, label) {
    this.combo = this.comboTime > 0 ? this.combo + 1 : 1;
    this.comboTime = 1.85;
    const points = (base + Math.min(this.combo - 1, 6) * 15) * this.multiplier;
    this.score += points;
    this.emit(kind, { x, y, points, label, combo: this.combo, multiplier: this.multiplier });
    if (this.score >= this.stage.goal) {
      this.mode = 'victory';
      this.emit('win', { x, y });
    }
  }

  drain() {
    this.balls--;
    this.combo = 0;
    this.comboTime = 0;
    this.multiplier = 1;
    this.boostTime = 0;
    this.emit('drain', { ...this.ball, last: this.balls === 0 });
    if (this.balls) this.serve();
    else this.mode = 'gameover';
  }

  collideRail([ax, ay, bx, by, sling]) {
    const ball = this.ball;
    const dx = bx - ax, dy = by - ay;
    const along = clamp(((ball.x - ax) * dx + (ball.y - ay) * dy) / (dx * dx + dy * dy), 0, 1);
    const ox = ball.x - ax - along * dx, oy = ball.y - ay - along * dy;
    const distance = Math.hypot(ox, oy);
    if (distance >= BALL_RADIUS + 2) return;
    const length = Math.hypot(dx, dy);
    const nx = distance ? ox / distance : -dy / length;
    const ny = distance ? oy / distance : dx / length;
    const speed = this.bounce(nx, ny, BALL_RADIUS + 2 - distance, .78);
    if (sling !== undefined && speed > 38 && this.slingTime[sling] <= 0) {
      ball.vx += nx * 185;
      ball.vy = Math.min(ball.vy + ny * 150, -235);
      this.slingTime[sling] = .24;
      this.award(40, ball.x, ball.y, 'sling', 'KICKBACK');
    } else if (speed > 165) {
      this.emit('rail', { x: ball.x, y: ball.y, speed });
    }
  }

  bounce(nx, ny, penetration, restitution, surfaceX = 0, surfaceY = 0) {
    const ball = this.ball;
    ball.x += nx * (penetration + .03);
    ball.y += ny * (penetration + .03);
    const speed = (ball.vx - surfaceX) * nx + (ball.vy - surfaceY) * ny;
    if (speed < 0) {
      ball.vx -= (1 + restitution) * speed * nx;
      ball.vy -= (1 + restitution) * speed * ny;
    }
    return -speed;
  }

  collideBumper(bumper) {
    const ball = this.ball;
    const dx = ball.x - bumper.x, dy = ball.y - bumper.y;
    const distance = Math.hypot(dx, dy), contact = bumper.radius + BALL_RADIUS;
    if (distance >= contact) return;
    const nx = distance ? dx / distance : 0, ny = distance ? dy / distance : -1;
    const speed = this.bounce(nx, ny, contact - distance, .85);
    if (speed <= 0 || bumper.flash > .28) return;
    const kick = Math.max(110, 305 - speed * .57);
    ball.vx += nx * kick;
    ball.vy += ny * kick;
    bumper.flash = .46;
    this.hits++;
    this.award(125 + bumper.tone * 25, bumper.x, bumper.y, 'bumper', ['ION', 'PULSE', 'NOVA'][bumper.tone]);
  }

  collideFlipper(arm) {
    const ball = this.ball;
    const dx = Math.cos(arm.angle), dy = Math.sin(arm.angle);
    const along = clamp((ball.x - arm.x) * dx + (ball.y - arm.y) * dy, 0, FLIP_LENGTH);
    const ox = ball.x - arm.x - along * dx, oy = ball.y - arm.y - along * dy;
    const distance = Math.hypot(ox, oy), contact = BALL_RADIUS + FLIP_RADIUS;
    if (distance >= contact) return;
    const nx = distance ? ox / distance : -dy, ny = distance ? oy / distance : dx;
    const speed = this.bounce(nx, ny, contact - distance, .68, -dy * along * arm.omega, dx * along * arm.omega);
    if (speed > 130 && ny < -.25 && Math.abs(arm.omega) > 12) {
      ball.vy = Math.min(ball.vy, -420 - along * 4);
      this.emit('shot', { x: ball.x, y: ball.y });
    }
  }

  checkRamps(previousY) {
    const ball = this.ball;
    RAMPS.forEach(({ x, low, high }, index) => {
      const inLane = Math.abs(ball.x - x) <= this.stage.ramp / 2;
      if (!inLane) this.armedRamps[index] = false;
      if (!inLane || ball.vy >= 0) return;
      if (previousY >= low && ball.y < low) this.armedRamps[index] = true;
      if (!this.armedRamps[index] || previousY < high || ball.y >= high) return;
      this.armedRamps[index] = false;
      this.ramps++;
      this.multiplier = Math.min(5, this.multiplier + 1);
      this.boostTime = 12;
      ball.vy = Math.min(ball.vy, -290);
      this.award(190, x, high, 'ramp', this.multiplier + '× ORBIT');
    });
  }

  step(dt = STEP) {
    if (this.mode !== 'playing') return;
    this.tick++;
    this.comboTime = Math.max(0, this.comboTime - dt);
    this.boostTime = Math.max(0, this.boostTime - dt);
    if (!this.comboTime) this.combo = 0;
    if (!this.boostTime) this.multiplier = 1;
    for (const bumper of this.bumpers) bumper.flash = Math.max(0, bumper.flash - dt);
    for (let i = 0; i < this.slingTime.length; i++) this.slingTime[i] = Math.max(0, this.slingTime[i] - dt);
    for (const arm of this.flippers) {
      arm.pulse = Math.max(0, arm.pulse - dt);
      const target = arm.held || arm.pulse ? arm.active : arm.rest;
      const travel = clamp(target - arm.angle, -dt * 25, dt * 25);
      arm.angle += travel;
      arm.omega = travel / dt;
    }
    const ball = this.ball;
    if (ball.mode === 'waiting') return;
    if (ball.mode === 'launch') {
      this.flight = Math.min(1, this.flight + dt * (1.25 + this.launchPower * 1.6));
      ball.x = SPAWN.x - 9 * Math.pow(this.flight, 9);
      ball.y = SPAWN.y - (SPAWN.y - 162) * this.flight;
      if (this.flight === 1) {
        ball.mode = 'live';
        ball.vx = -400 - this.launchPower * 185;
        ball.vy = 70 + this.launchPower * 150;
      }
      return;
    }
    const previousY = ball.y;
    ball.vy += this.stage.gravity * dt;
    const speed = Math.hypot(ball.vx, ball.vy);
    const scale = Math.min(1, MAX_SPEED / Math.max(1, speed));
    ball.vx *= scale;
    ball.vy *= scale;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    for (const rail of RAILS) this.collideRail(rail);
    for (const rail of slingRails) {
      if (this.mode !== 'playing') return;
      this.collideRail(rail);
    }
    for (const bumper of this.bumpers) {
      if (this.mode !== 'playing') return;
      this.collideBumper(bumper);
    }
    if (this.mode !== 'playing') return;
    for (const arm of this.flippers) this.collideFlipper(arm);
    this.checkRamps(previousY);
    if (this.mode !== 'playing') return;
    if (ball.y > HEIGHT - 42 || ball.x < -BALL_RADIUS || ball.x > WIDTH + BALL_RADIUS || ball.y < 65) this.drain();
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try { checks[name] = { pass: Boolean(test(new Pinball())), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  }
  check('stages', 'Selectable sectors have rising goals and distinct bumper layouts.', game =>
    STAGES.length >= 8 && STAGES.length <= 12 && new Set(STAGES.map(stage => JSON.stringify(stage.bumpers))).size === STAGES.length &&
    STAGES.every((stage, index) => game.select(index) && game.stage === stage &&
      (!index || stage.goal > STAGES[index - 1].goal)));
  check('launch', 'Charged release travels up the shooter lane into the table.', game => {
    game.action({ type: 'start' });
    game.launch(.87);
    for (let i = 0; i < 120; i++) game.step();
    return game.ball.mode === 'live' && game.ball.x < SPAWN.x && game.tick === 120;
  });
  check('flippers', 'Both arms rise and a moving arm kicks the ball back upfield.', game => {
    game.action({ type: 'start' });
    const [left, right] = game.flippers;
    Object.assign(game.ball, { x: left.x + 35, y: left.y - 3, vx: 0, vy: 50, mode: 'live' });
    game.action({ type: 'flip_left' });
    game.action({ type: 'flip_right' });
    game.step();
    return left.angle < left.rest && right.angle > right.rest && game.ball.vy < -400;
  });
  check('bumper', 'A real bumper collision rebounds the ball and awards score.', game => {
    game.action({ type: 'start' });
    const bumper = game.bumpers[0];
    Object.assign(game.ball, { x: bumper.x, y: bumper.y + bumper.radius + BALL_RADIUS, vx: 0, vy: -140, mode: 'live' });
    game.step();
    return game.hits === 1 && game.score === 125 && game.ball.vy > 0;
  });
  check('orbitRamp', 'An upward traversal of an orbit lane raises the multiplier.', game => {
    game.action({ type: 'start' });
    const { x, low } = RAMPS[0];
    Object.assign(game.ball, { x, y: low + 1, vx: 0, vy: -550, mode: 'live' });
    for (let i = 0; i < 44; i++) game.step();
    return game.ramps === 1 && game.multiplier === 2 && game.score === 380;
  });
  check('pause', 'Paused simulation freezes its clock until resumed.', game => {
    game.action({ type: 'start' });
    game.action({ type: 'pause' });
    game.step();
    if (game.tick !== 0) return false;
    game.action({ type: 'resume' });
    game.step();
    return game.tick === 1;
  });
  check('progression', 'Score clears a sector and three drains end the following sector.', game => {
    game.action({ type: 'start' });
    game.award(game.stage.goal, 150, 260, 'bumper');
    if (game.mode !== 'victory' || !game.action({ type: 'next_level' }) || game.level !== 1) return false;
    for (let i = 0; i < BALLS; i++) {
      Object.assign(game.ball, { y: HEIGHT - 41, mode: 'live' });
      game.step();
    }
    return game.balls === 0 && game.mode === 'gameover';
  });
  return checks;
}
