import { FIELD, FLIGHT, STAGES, clamp } from './config.js';

const makeRing = ([z, x, width, drift = 0]) => ({ z, x, width, drift, used: false });
const makeNode = ([z, x, radius, drift = 0]) => ({ z, x, radius, drift, cooldown: 0 });

export function objectX(object, time) {
  return object.x + object.drift * Math.sin(time * 2.15 + object.z * 0.013);
}

export class Game {
  constructor() {
    this.reset(0, 'ready');
  }

  reset(index = this.index, phase = 'playing') {
    this.index = index;
    this.stage = STAGES[index];
    this.phase = phase;
    this.ball = { x: FIELD.width / 2, z: 0, vx: 0, vz: 0 };
    this.aim = this.ball.x;
    this.camera = 0;
    this.tick = 0;
    this.time = 0;
    this.score = 0;
    this.peak = 0;
    this.collected = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.charges = FLIGHT.reserveCount;
    this.launched = false;
    this.reason = '';
    this.events = [];
    this.rings = this.stage.rings.map(makeRing);
    this.bumpers = this.stage.bumpers.map(makeNode);
    this.storms = this.stage.storms.map(makeNode);
  }

  action(type, payload = {}) {
    if (type === 'select' || type === 'title') {
      const index = payload.level == null ? this.index : Math.round(Number(payload.level)) - 1;
      if (!STAGES[index]) return false;
      this.reset(index, 'ready');
    } else if (type === 'start' || type === 'restart') {
      const index = payload.level == null ? this.index : Math.round(Number(payload.level)) - 1;
      if (!STAGES[index]) return false;
      this.reset(index);
    } else if (type === 'pause' && this.phase === 'playing') {
      this.phase = 'paused';
    } else if (type === 'resume' && this.phase === 'paused') {
      this.phase = 'playing';
    } else if (type === 'next_level' && this.phase === 'win' && STAGES[this.index + 1]) {
      this.reset(this.index + 1);
    } else if (this.phase === 'playing' && ['aim', 'steer', 'launch', 'tap', 'boost'].includes(type)) {
      if (type === 'boost') return this.boost();
      if (Number.isFinite(payload.x)) this.aim = clamp(payload.x, FIELD.wall, FIELD.width - FIELD.wall);
      if (type === 'launch' || type === 'tap') this.launch();
    } else {
      return false;
    }
    return true;
  }

  launch() {
    if (this.launched) return;
    const angle = this.launchAngle;
    this.launched = true;
    this.ball.vx = Math.sin(angle) * FLIGHT.launch;
    this.ball.vz = Math.cos(angle) * FLIGHT.launch;
    this.emit('launch', 0);
  }

  get launchAngle() {
    return (this.aim - FIELD.width / 2) * 0.0031;
  }

  boost() {
    if (!this.launched || this.charges === 0) return false;
    this.charges--;
    this.ball.vz = Math.max(this.ball.vz, FLIGHT.reserveBoost);
    this.emit('boost', 0, 'RESERVE BOOST');
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    if (!this.launched) return;
    const elapsed = Math.min(dt, 0.05);
    const slices = Math.ceil(elapsed * 120);
    for (let i = 0; i < slices && this.phase === 'playing'; i++) {
      this.integrate(elapsed / slices);
    }
  }

  integrate(dt) {
    const b = this.ball;
    const previousX = b.x;
    const previousZ = b.z;
    this.time += dt;
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (this.comboTime === 0) this.combo = 0;

    const target = clamp((this.aim - b.x) * FLIGHT.steering, -FLIGHT.maxSideSpeed, FLIGHT.maxSideSpeed);
    b.vx += (target - b.vx) * Math.min(1, 10 * dt);
    b.vz -= FLIGHT.gravity * dt;
    b.x += b.vx * dt;
    b.z += b.vz * dt;
    const wall = FIELD.wall + FLIGHT.radius;
    if (b.x < wall || b.x > FIELD.width - wall) {
      b.x = clamp(b.x, wall, FIELD.width - wall);
      b.vx *= -0.55;
    }

    for (const ring of this.rings) {
      if (ring.used || b.z < ring.z || previousZ >= ring.z) continue;
      const fraction = (ring.z - previousZ) / (b.z - previousZ);
      const crossingX = previousX + (b.x - previousX) * fraction;
      if (Math.abs(crossingX - objectX(ring, this.time)) <= ring.width / 2 - FLIGHT.radius + 2) {
        ring.used = true;
        this.collected++;
        b.vz = Math.max(b.vz, FLIGHT.ringBoost);
        this.chain('ring', 120);
      }
    }

    for (const bumper of this.bumpers) this.contact(bumper, dt, false);
    for (const storm of this.storms) this.contact(storm, dt, true);
    if (b.z > this.peak) this.peak = b.z;
    const cameraTarget = Math.max(0, b.z);
    this.camera += (cameraTarget - this.camera) * Math.min(1, 9 * dt);
    if (b.z >= this.stage.goal) {
      if (this.collected >= this.stage.target) {
        this.phase = 'win';
        this.score += 500;
        this.emit('win', 500, 'ORBIT REACHED');
      } else {
        this.finishLoss('rings');
      }
    } else if (b.z < -27 || (b.vz < 0 && this.peak - b.z > 165)) {
      this.finishLoss('altitude');
    }
  }

  contact(node, dt, storm) {
    node.cooldown = Math.max(0, node.cooldown - dt);
    if (node.cooldown > 0) return;
    const b = this.ball;
    const dx = b.x - objectX(node, this.time);
    const dz = b.z - node.z;
    const radius = node.radius + FLIGHT.radius;
    if (dx * dx + dz * dz >= radius * radius) return;
    node.cooldown = 0.52;
    b.vx = (dx < 0 ? -1 : 1) * (storm ? 260 : 167);
    if (storm) {
      b.vz = Math.min(b.vz - 145, 185);
      this.combo = 0;
      this.comboTime = 0;
      this.emit('hit', 0, 'STORM HIT');
    } else {
      b.vz = Math.max(b.vz, FLIGHT.bumperBoost);
      this.chain('bumper', 45);
    }
  }

  chain(type, points) {
    this.combo++;
    this.comboTime = FLIGHT.comboWindow;
    const earned = points * Math.min(this.combo, 6);
    this.score += earned;
    this.emit(type, earned, this.combo > 1 ? `×${this.combo} CHAIN` : '');
  }

  finishLoss(reason) {
    this.phase = 'loss';
    this.reason = reason;
    this.emit('loss', 0);
  }

  emit(type, points, label = '') {
    this.events.push({ type, points, label, x: this.ball.x, z: this.ball.z });
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test(new Game())), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }
  check('routes', 'Ten complete routes with ordered gates, valid targets, and a finish above the last gate.', () =>
    STAGES.length === 10 && STAGES.every(stage => stage.target > 0 && stage.target <= stage.rings.length
      && stage.rings.every(([z, x, width, drift = 0], i) => z > (stage.rings[i - 1]?.[0] ?? 0)
        && z < stage.goal && x - width / 2 - drift > 0 && x + width / 2 + drift < FIELD.width)));
  check('launch', 'An angled launch moves the ball up and sideways.', game => {
    game.action('start');
    game.action('launch', { x: 270 });
    for (let i = 0; i < 12; i++) game.step(1 / 60);
    return game.ball.z > 50 && game.ball.x > 190;
  });
  check('ringChain', 'A centered ring boosts the ball and the next ring increases the combo score.', game => {
    game.action('start');
    game.action('launch');
    for (const ring of game.rings.slice(0, 2)) {
      Object.assign(game.ball, { x: ring.x, z: ring.z - 1, vx: 0, vz: 170 });
      game.aim = ring.x;
      game.step(1 / 60);
    }
    return game.collected === 2 && game.combo === 2 && game.score === 360 && game.ball.vz > 400;
  });
  check('bumper', 'Contact with a bumper restores lift and earns points only once during the collision.', game => {
    game.action('start');
    game.action('launch');
    const bumper = game.bumpers[0];
    Object.assign(game.ball, { x: bumper.x, z: bumper.z - bumper.radius, vx: 0, vz: 60 });
    game.aim = bumper.x;
    game.step(1 / 30);
    return game.ball.vz > 350 && game.score === 45;
  });
  check('reserve', 'Reserve thrust runs out after two uses, and pausing freezes the flight clock.', game => {
    game.action('start');
    game.action('launch');
    const spent = game.action('boost') && game.action('boost') && !game.action('boost');
    game.action('pause');
    game.step(1 / 60);
    if (game.tick !== 0 || game.time !== 0) return false;
    game.action('resume');
    game.step(1 / 60);
    return spent && game.tick === 1 && game.time > 0;
  });
  check('finish', 'Reaching the goal with enough rings wins and opens the next route.', game => {
    game.action('start');
    game.action('launch');
    game.collected = game.stage.target;
    Object.assign(game.ball, { z: game.stage.goal - 1, vz: 250 });
    game.step(1 / 60);
    return game.phase === 'win' && game.action('next_level') && game.index === 1 && game.score === 0;
  });
  check('lossAndRetry', 'A finish without enough rings records a loss and restart restores the route.', game => {
    game.action('start');
    game.action('launch');
    Object.assign(game.ball, { z: game.stage.goal - 1, vz: 250 });
    game.step(1 / 60);
    return game.phase === 'loss' && game.reason === 'rings' && game.action('restart')
      && game.phase === 'playing' && !game.launched && game.tick === 0 && game.charges === FLIGHT.reserveCount;
  });
  return checks;
}
