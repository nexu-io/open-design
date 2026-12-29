import { clamp, MATCH, POCKETS, STAGES, TABLE } from './config.js';

const { x: halfX, z: halfZ, radius, step } = TABLE;
const railX = halfX - radius;
const railZ = halfZ - radius;
const diameter = 2 * radius;
const EPSILON = 0.00001;
const groupOf = (number) => number < 8 ? 'solids' : 'stripes';

function makeBall([number, x, z]) {
  return { number, x, z, vx: 0, vz: 0, rollX: 0, rollZ: 0, drop: 0, status: 'live' };
}

function rayCircle(x, z, dx, dz, cx, cz, size) {
  const ox = cx - x;
  const oz = cz - z;
  const projection = ox * dx + oz * dz;
  const discriminant = projection ** 2 - ox ** 2 - oz ** 2 + size ** 2;
  if (projection <= 0 || discriminant < 0) return Infinity;
  return Math.max(EPSILON, projection - Math.sqrt(discriminant));
}

function nextContact(x, z, dx, dz, balls, ignoredNumber) {
  const tx = Math.abs(dx) < EPSILON ? Infinity : (Math.sign(dx) * railX - x) / dx;
  const tz = Math.abs(dz) < EPSILON ? Infinity : (Math.sign(dz) * railZ - z) / dz;
  const endX = x + dx * tx;
  const endZ = z + dz * tz;
  let hit = tx < tz
    ? { distance: Math.max(EPSILON, tx), axis: 'x', gap: Math.abs(endZ) > halfZ - 0.31 }
    : { distance: Math.max(EPSILON, tz), axis: 'z', gap: railGap(endX) };
  if (hit.gap) hit = { distance: hit.distance + 0.35, gap: true };
  for (const pocket of POCKETS) {
    const distance = rayCircle(x, z, dx, dz, pocket.x, pocket.z, pocket.radius);
    if (distance < hit.distance) hit = { distance, pocket };
  }
  for (const ball of balls) {
    if (ball.status !== 'live' || ball.number === ignoredNumber) continue;
    const distance = rayCircle(x, z, dx, dz, ball.x, ball.z, diameter);
    if (distance < hit.distance) hit = { distance, ball };
  }
  return { ...hit, x: x + dx * hit.distance, z: z + dz * hit.distance };
}

function railGap(x) {
  return Math.abs(x) < 0.27 || Math.abs(x) > halfX - 0.31;
}

function resolvePair(a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const distance = Math.hypot(dx, dz);
  if (distance >= diameter) return 0;
  const nx = distance > EPSILON ? dx / distance : 1;
  const nz = distance > EPSILON ? dz / distance : 0;
  const separation = (diameter - distance + EPSILON) / 2;
  a.x -= separation * nx;
  a.z -= separation * nz;
  b.x += separation * nx;
  b.z += separation * nz;
  const closing = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
  if (closing <= 0) return 0;
  const impulse = closing * (1 + TABLE.ballRestitution) / 2;
  a.vx -= impulse * nx;
  a.vz -= impulse * nz;
  b.vx += impulse * nx;
  b.vz += impulse * nz;
  return closing;
}

export class PoolGame {
  constructor() {
    this.state = 'title';
    this.mode = 'tour';
    this.level = 1;
    this.score = 0;
    this.events = [];
    this.setup();
  }

  setup() {
    this.stage = this.mode === 'classic' ? MATCH : STAGES[this.level - 1];
    this.balls = [makeBall([0, ...this.stage.cue]), ...this.stage.balls.map(makeBall)];
    this.cue = this.balls[0];
    this.angle = Math.atan2(this.stage.aim[1] - this.cue.z, this.stage.aim[0] - this.cue.x);
    this.power = 0;
    this.shots = 0;
    this.pocketed = 0;
    this.fouls = 0;
    this.group = null;
    this.pending = null;
    this.shot = null;
    this.elapsed = 0;
    this.accumulator = 0;
    this.reason = '';
    this.events.length = 0;
  }

  choose(level, mode = this.mode) {
    this.mode = mode === 'classic' ? 'classic' : 'tour';
    this.level = this.mode === 'classic' ? 1 : clamp(Math.floor(level), 1, STAGES.length);
    this.setup();
  }

  start(level = this.level, mode = this.mode) {
    this.choose(level, mode);
    this.score = 0;
    this.levelStartScore = 0;
    this.state = 'playing';
  }

  restart() {
    this.score = this.levelStartScore ?? 0;
    this.setup();
    this.state = 'playing';
  }

  next() {
    if (this.state !== 'victory' || this.mode !== 'tour' || this.level === STAGES.length) return false;
    this.level += 1;
    this.levelStartScore = this.score;
    this.setup();
    this.state = 'playing';
    return true;
  }

  get ready() {
    return this.state === 'playing' && !this.shot && !this.pending && this.cue.status === 'live';
  }

  get shotsLeft() {
    return Math.max(0, this.stage.shots - this.shots - this.fouls);
  }

  get targets() {
    return this.balls.filter((ball) => {
      if (ball.number === 0 || ball.status !== 'live') return false;
      if (this.stage.match) return ball.number !== 8 && (!this.group || groupOf(ball.number) === this.group);
      return ball.number !== 8 && (!this.stage.targets || this.stage.targets.includes(ball.number));
    });
  }

  aim(angle) {
    if (!this.ready || !Number.isFinite(angle)) return false;
    this.angle = angle % (2 * Math.PI);
    return true;
  }

  charge(power) {
    if (!this.ready || !Number.isFinite(power)) return false;
    this.power = clamp(power, 0, 1);
    return true;
  }

  shoot(power = this.power) {
    if (!this.ready || !Number.isFinite(power) || power < 0.04) return false;
    this.power = clamp(power, 0, 1);
    this.pending = { time: 0.095, angle: this.angle, power: this.power };
    return true;
  }

  strike() {
    const { angle, power } = this.pending;
    const speed = TABLE.minSpeed + power ** 1.24 * (TABLE.maxSpeed - TABLE.minSpeed);
    this.cue.vx = Math.cos(angle) * speed;
    this.cue.vz = Math.sin(angle) * speed;
    this.shot = { first: null, cueRails: 0, banked: new Set(), scratch: false, black: false, sunk: 0 };
    this.shots += 1;
    this.pending = null;
    this.power = 0;
    this.events.push({ type: 'strike', strength: power });
  }

  update(dt) {
    if (this.state !== 'playing' || !Number.isFinite(dt)) return;
    this.elapsed += clamp(dt, 0, 0.05);
    if (!this.shot && !this.pending) return;
    this.accumulator += clamp(dt, 0, 0.05);
    while (this.accumulator >= step && this.state === 'playing') {
      this.accumulator -= step;
      if (this.pending) {
        this.pending.time -= step;
        if (this.pending.time <= 0) this.strike();
      }
      if (this.shot) this.simulate();
    }
  }

  simulate() {
    const live = this.balls.filter((ball) => ball.status === 'live');
    for (const ball of live) this.moveBall(ball);
    for (let i = 0; i < live.length; i += 1) {
      const a = live[i];
      if (a.status !== 'live') continue;
      for (let j = i + 1; j < live.length; j += 1) {
        const b = live[j];
        if (b.status !== 'live') continue;
        const impact = resolvePair(a, b);
        if (impact > 0 && !a.number && this.shot.first === null) this.shot.first = b.number;
        if (impact > 0.19) this.events.push({ type: 'clack', strength: impact });
      }
    }
    let active = false;
    for (const ball of this.balls) {
      if (ball.status === 'dropping') {
        ball.drop += step / TABLE.pocketTime;
        if (ball.drop >= 1) ball.status = 'pocketed';
      }
      if (ball.status === 'dropping' || ball.vx || ball.vz) active = true;
    }
    if (!active) this.finishShot();
  }

  moveBall(ball) {
    const dx = ball.vx * step;
    const dz = ball.vz * step;
    ball.x += dx;
    ball.z += dz;
    ball.rollX += dz / radius;
    ball.rollZ -= dx / radius;
    for (const pocket of POCKETS) {
      if (Math.hypot(ball.x - pocket.x, ball.z - pocket.z) < pocket.radius) {
        this.sink(ball, pocket);
        return;
      }
    }
    if (Math.abs(ball.x) > halfX + 0.12 || Math.abs(ball.z) > halfZ + 0.12) {
      const nearest = POCKETS.reduce((a, b) =>
        Math.hypot(a.x - ball.x, a.z - ball.z) < Math.hypot(b.x - ball.x, b.z - ball.z) ? a : b);
      this.sink(ball, nearest);
      return;
    }
    if (Math.abs(ball.x) > railX && Math.abs(ball.z) <= halfZ - 0.31) this.bounce(ball, 'x', railX);
    if (Math.abs(ball.z) > railZ && !railGap(ball.x)) this.bounce(ball, 'z', railZ);
    const speed = Math.hypot(ball.vx, ball.vz);
    const nextSpeed = speed - (TABLE.rollingDrag * speed + TABLE.rollingFriction) * step;
    const scale = nextSpeed > TABLE.stopSpeed ? nextSpeed / speed : 0;
    ball.vx *= scale;
    ball.vz *= scale;
    // A slow ball left in an open jaw rolls into the liner.
    if (!scale && (Math.abs(ball.x) > railX || Math.abs(ball.z) > railZ)) {
      const pocket = POCKETS.find((hole) => Math.hypot(ball.x - hole.x, ball.z - hole.z) < 0.46);
      if (pocket) this.sink(ball, pocket);
    }
  }

  bounce(ball, axis, bound) {
    const key = axis === 'x' ? 'vx' : 'vz';
    const sign = Math.sign(ball[axis]);
    ball[axis] = sign * bound;
    if (ball[key] * sign <= 0) return;
    const impact = Math.abs(ball[key]);
    ball[key] *= -TABLE.railRestitution;
    if (ball.number) this.shot.banked.add(ball.number);
    else if (this.shot.first === null) this.shot.cueRails += 1;
    if (impact > 0.22) this.events.push({ type: 'rail', strength: impact });
  }

  sink(ball, pocket) {
    const number = ball.number;
    ball.vx = 0;
    ball.vz = 0;
    ball.status = 'dropping';
    ball.pocket = pocket;
    if (number === 0) {
      this.shot.scratch = true;
      this.events.push({ type: 'scratch', x: pocket.x, z: pocket.z });
      return;
    }
    if (number === this.stage.bank && !this.shot.cueRails && !this.shot.banked.has(number)) {
      ball.spot = true;
      this.events.push({ type: 'respot', x: pocket.x, z: pocket.z, number });
      return;
    }
    if (this.stage.match && !this.group && number !== 8) this.group = groupOf(number);
    if (this.stage.eight && number === 8) {
      this.shot.black = true;
      this.shot.earlyBlack = this.targets.length > 0;
    }
    const points = number === 8 ? 300 : 100 + this.shot.sunk * 50;
    if (!this.shot.earlyBlack) this.score += points;
    this.shot.sunk += 1;
    this.pocketed += 1;
    this.events.push({ type: 'pocket', x: pocket.x, z: pocket.z, number, points: this.shot.earlyBlack ? 0 : points });
  }

  spot(ball, x, z) {
    const offsets = [0, -0.35, 0.35, -0.7, 0.7, -1.05, 1.05, -1.4, 1.4];
    for (const dz of offsets) {
      for (const dx of offsets) {
        const nx = clamp(x + dx, -railX + 0.35, railX - 0.35);
        const nz = clamp(z + dz, -railZ + 0.35, railZ - 0.35);
        if (this.balls.some((other) => other !== ball && other.status === 'live'
          && Math.hypot(nx - other.x, nz - other.z) < diameter + 0.02)) continue;
        Object.assign(ball, makeBall([ball.number, nx, nz]), { spot: false });
        return;
      }
    }
  }

  finishShot() {
    const shot = this.shot;
    this.shot = null;
    for (const ball of this.balls.filter((item) => item.spot)) {
      const [, x, z] = this.stage.balls.find(([number]) => number === ball.number);
      this.spot(ball, x, z);
    }
    if (shot.scratch) {
      this.fouls += 1;
      this.spot(this.cue, ...this.stage.cue);
    }
    if (shot.black && (shot.earlyBlack || shot.scratch)) {
      this.complete(false, shot.earlyBlack ? 'Keep the 8 on the table until your colors are clear.' : 'The cue ball fell with the 8.');
    } else if (shot.black || (!this.stage.eight && this.targets.length === 0)) {
      this.score += this.shotsLeft * 25;
      this.complete(true, 'Table cleared.');
    } else if (this.shotsLeft === 0) {
      this.complete(false, 'You used all your shots.');
    }
  }

  complete(won, reason) {
    this.state = won ? 'victory' : 'gameover';
    this.reason = reason;
    this.events.push({ type: this.state });
  }

  guide() {
    const { x, z } = this.cue;
    let dx = Math.cos(this.angle);
    let dz = Math.sin(this.angle);
    const cuePath = [{ x, z }];
    for (let bounce = 0; bounce < 3; bounce += 1) {
      const start = cuePath.at(-1);
      const hit = nextContact(start.x, start.z, dx, dz, this.balls, 0);
      cuePath.push(hit);
      if (hit.ball) {
        const nx = (hit.ball.x - hit.x) / diameter;
        const nz = (hit.ball.z - hit.z) / diameter;
        const objectEnd = nextContact(hit.ball.x, hit.ball.z, nx, nz,
          this.balls.filter((ball) => ball.number !== 0), hit.ball.number);
        const objectPath = [hit.ball, objectEnd];
        if (objectEnd.axis) {
          const rx = objectEnd.axis === 'x' ? -nx : nx;
          const rz = objectEnd.axis === 'z' ? -nz : nz;
          objectPath.push(nextContact(objectEnd.x, objectEnd.z, rx, rz,
            this.balls.filter((ball) => ball.number !== 0), hit.ball.number));
        }
        const transfer = dx * nx + dz * nz;
        const vx = dx - transfer * nx;
        const vz = dz - transfer * nz;
        const tangent = Math.hypot(vx, vz);
        let deflection = null;
        if (tangent > 0.12) {
          const end = nextContact(hit.x, hit.z, vx / tangent, vz / tangent, this.balls, 0);
          const distance = Math.min(end.distance, tangent * 2.6);
          deflection = [hit, { x: hit.x + vx / tangent * distance, z: hit.z + vz / tangent * distance }];
        }
        return { cuePath, objectPath, ghost: hit, deflection };
      }
      if (!hit.axis) break;
      if (hit.axis === 'x') dx = -dx;
      else dz = -dz;
    }
    return { cuePath, objectPath: [], ghost: null, deflection: null };
  }

  stats() {
    return {
      score: this.score, level: this.level, shots: this.shots, shotsLeft: this.shotsLeft, fouls: this.fouls,
      pocketed: this.pocketed, remaining: this.targets.length + Number(Boolean(this.stage.eight && this.balls.find((ball) => ball.number === 8)?.status === 'live')),
      power: this.power, elapsed: this.elapsed,
    };
  }
}

export function runSelfTests() {
  const tests = {};
  const check = (name, detail, test) => {
    try { tests[name] = { pass: Boolean(test()), detail }; }
    catch (error) { tests[name] = { pass: false, detail: error.message }; }
  };
  check('stageLayouts', 'Ten layouts have unique balls and legal, non-overlapping starts.', () =>
    STAGES.length === 10 && STAGES.every((stage) => {
      const layout = [[0, ...stage.cue], ...stage.balls];
      return new Set(layout.map(([number]) => number)).size === layout.length
        && layout.every(([, x, z], index) => Math.abs(x) < railX && Math.abs(z) < railZ
          && layout.slice(index + 1).every(([, bx, bz]) => Math.hypot(x - bx, z - bz) >= diameter - EPSILON));
    }));
  check('elasticContact', 'A head-on impact transfers forward velocity and conserves momentum.', () => {
    const a = makeBall([0, 0, 0]);
    const b = makeBall([1, 0.28, 0]);
    a.vx = 5;
    resolvePair(a, b);
    return b.vx > 4.8 && Math.abs(a.vx + b.vx - 5) < EPSILON;
  });
  check('railReflection', 'A cushion reverses normal velocity and preserves tangential velocity.', () => {
    const game = new PoolGame();
    game.start();
    game.pending = { angle: 0, power: 0.5 };
    game.strike();
    Object.assign(game.cue, { z: railZ + 0.01, vx: 2, vz: 4 });
    game.bounce(game.cue, 'z', railZ);
    return game.cue.z === railZ && game.cue.vx === 2 && game.cue.vz === -4 * TABLE.railRestitution;
  });
  check('aimAndPocket', 'The predicted first contact produces a real corner pot and unlocks the next stage.', () => {
    const game = new PoolGame();
    game.start();
    const target = game.balls[1];
    const length = Math.hypot(halfX - target.x, -halfZ - target.z);
    game.aim(Math.atan2(target.z - (-halfZ - target.z) / length * diameter - game.cue.z,
      target.x - (halfX - target.x) / length * diameter - game.cue.x));
    if (game.guide().ghost?.ball !== target || !game.shoot(0.82)) return false;
    for (let i = 0; i < 900 && game.state === 'playing'; i += 1) game.update(1 / 60);
    return game.state === 'victory' && game.score >= 100 && game.next() && game.level === 2;
  });
  check('bankRequirement', 'A direct pot is respotted and a bank pot counts.', () => {
    const game = new PoolGame();
    game.start(4);
    game.pending = { angle: 0, power: 0.5 };
    game.strike();
    const target = game.balls[1];
    game.sink(target, POCKETS[0]);
    if (!target.spot || game.pocketed !== 0) return false;
    game.finishShot();
    if (target.status !== 'live') return false;
    game.pending = { angle: 0, power: 0.5 };
    game.strike();
    game.shot.banked.add(target.number);
    game.sink(target, POCKETS[0]);
    return !target.spot && game.pocketed === 1;
  });
  check('scratchRecovery', 'A scratch charges a penalty and respots the cue ball.', () => {
    const game = new PoolGame();
    game.start();
    game.pending = { angle: 0, power: 0.5 };
    game.strike();
    game.sink(game.cue, POCKETS[0]);
    game.finishShot();
    return game.ready && game.fouls === 1 && game.shotsLeft === 2 && game.cue.x === game.stage.cue[0];
  });
  check('eightBallOrder', 'Pocketing the 8 before the assigned colors ends the rack.', () => {
    const game = new PoolGame();
    game.start(10);
    game.pending = { angle: 0, power: 0.5 };
    game.strike();
    game.sink(game.balls.find((ball) => ball.number === 1), POCKETS[0]);
    game.sink(game.balls.find((ball) => ball.number === 8), POCKETS[1]);
    game.finishShot();
    return game.state === 'gameover' && game.group === 'solids';
  });
  return tests;
}
