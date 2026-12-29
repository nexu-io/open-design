import { LEVELS, POCKETS, SHOWCASE, TABLE } from './config.js';

const { halfX, halfZ, radius, step } = TABLE;
const wallX = halfX - radius;
const wallZ = halfZ - radius;
const diameter = radius * 2;
const halt = ball => { ball.vx = 0; ball.vz = 0; };
const ballAt = (id, x, z) => ({ id, x, z, vx: 0, vz: 0, active: true, banks: 0 });

function intercept(x, z, dx, dz, target, size) {
  const along = (target.x - x) * dx + (target.z - z) * dz;
  const across = (target.x - x) * dz - (target.z - z) * dx;
  if (along <= 0 || Math.abs(across) >= size) return Infinity;
  return Math.max(0, along - Math.sqrt(size ** 2 - across ** 2));
}

function trace(x, z, dx, dz, targets) {
  const tx = dx ? (Math.sign(dx) * wallX - x) / dx : Infinity;
  const tz = dz ? (Math.sign(dz) * wallZ - z) / dz : Infinity;
  const axis = tx < tz ? 'x' : 'z';
  let distance = Math.max(0, Math.min(tx, tz));
  let hit = null;
  let pocket = false;
  for (const ball of targets) {
    const time = intercept(x, z, dx, dz, ball, diameter);
    if (time < distance) { distance = time; hit = ball; }
  }
  for (const hole of POCKETS) {
    const time = intercept(x, z, dx, dz, hole, hole.radius);
    if (time < distance) { distance = time; hit = null; pocket = true; }
  }
  return { x: x + dx * distance, z: z + dz * distance, hit, wall: !hit && !pocket ? axis : null };
}

export class PoolGame {
  constructor() {
    this.phase = 'title';
    this.tick = 0;
    this.score = 0;
    this.level = 0;
    this.best = 0;
    this.events = [];
    this.load(SHOWCASE);
  }

  load(layout) {
    this.balls = [ballAt(0, ...layout.cue), ...layout.balls.map(ball => ballAt(...ball))];
    this.shots = layout.shots ?? LEVELS[this.level].shots;
    this.angle = Math.atan2(layout.aim[1] - layout.cue[1], layout.aim[0] - layout.cue[0]);
    this.power = 0;
    this.combo = 0;
    this.potted = 0;
    this.railPots = 0;
    this.moving = false;
    this.strike = null;
    this.accumulator = 0;
    this.events.length = 0;
    this.rejected = [];
    this.serial = (this.serial ?? 0) + 1;
  }

  select(index) {
    if (this.phase !== 'title' || !Number.isInteger(index) || !LEVELS[index]) return false;
    this.level = index;
    return true;
  }

  start(index = this.level, carry = false) {
    if (!Number.isInteger(index) || !LEVELS[index]) return false;
    this.level = index;
    if (!carry) this.score = 0;
    this.load(LEVELS[index]);
    this.phase = 'playing';
    return true;
  }

  title() {
    this.phase = 'title';
    this.score = 0;
    this.load(SHOWCASE);
  }

  get cue() { return this.balls[0]; }
  get canAim() { return this.phase === 'playing' && !this.moving && !this.strike; }

  aimAt(x, z) {
    if (!this.canAim || !Number.isFinite(x) || !Number.isFinite(z) ||
        Math.hypot(x - this.cue.x, z - this.cue.z) < 0.06) return false;
    this.angle = Math.atan2(z - this.cue.z, x - this.cue.x);
    return true;
  }

  charge(power) {
    if (!this.canAim || !Number.isFinite(power)) return false;
    this.power = Math.max(0, Math.min(1, power));
    return true;
  }

  shoot(power = this.power) {
    if (!this.charge(power) || this.power < 0.055 || this.shots === 0) return false;
    this.strike = { power: this.power, time: 0, duration: 0.095 };
    this.shots--;
    this.combo = 0;
    for (const ball of this.balls) ball.banks = 0;
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (this.strike) {
      this.strike.time += dt;
      if (this.strike.time < this.strike.duration) return;
      const speed = TABLE.shotSpeed * this.strike.power ** 1.18;
      this.cue.vx = Math.cos(this.angle) * speed;
      this.cue.vz = Math.sin(this.angle) * speed;
      this.events.push({ type: 'strike', x: this.cue.x, z: this.cue.z, strength: this.strike.power });
      this.power = 0;
      this.strike = null;
      this.moving = true;
    }
    if (!this.moving) return;
    this.accumulator += dt;
    while (this.accumulator >= step && this.moving) {
      this.accumulator -= step;
      this.integrate();
    }
  }

  integrate() {
    for (const ball of this.balls) {
      if (!ball.active) continue;
      ball.x += ball.vx * step;
      ball.z += ball.vz * step;
      const hole = POCKETS.find(p => (p.x - ball.x) ** 2 + (p.z - ball.z) ** 2 < p.radius ** 2);
      if (hole) {
        this.pocket(ball, hole);
        continue;
      }
      for (const [axis, velocity, limit] of [['x', 'vx', wallX], ['z', 'vz', wallZ]]) {
        if (Math.abs(ball[axis]) <= limit) continue;
        const side = Math.sign(ball[axis]);
        ball[axis] = side * limit;
        if (ball[velocity] * side <= 0) continue;
        const strength = Math.abs(ball[velocity]);
        ball[velocity] *= -TABLE.cushion;
        ball.banks++;
        if (strength > 0.55) this.events.push({ type: 'rail', x: ball.x, z: ball.z, strength });
      }
      const speed = Math.hypot(ball.vx, ball.vz);
      const next = speed * (1 - TABLE.rollingDrag * step) - TABLE.brake * step;
      if (next < TABLE.stopSpeed) halt(ball);
      else { ball.vx *= next / speed; ball.vz *= next / speed; }
    }
    for (let i = 0; i < this.balls.length; i++) {
      const a = this.balls[i];
      if (!a.active) continue;
      for (let j = i + 1; j < this.balls.length; j++) {
        const b = this.balls[j];
        if (b.active) this.collide(a, b);
      }
    }
    if (this.balls.every(b => !b.active || (!b.vx && !b.vz))) this.settle();
  }

  collide(a, b) {
    const x = b.x - a.x, z = b.z - a.z;
    const square = x * x + z * z;
    if (square >= diameter ** 2) return;
    const distance = Math.sqrt(square);
    const nx = distance ? x / distance : 1, nz = distance ? z / distance : 0;
    const separation = (diameter - distance) * 0.5;
    a.x -= nx * separation; a.z -= nz * separation;
    b.x += nx * separation; b.z += nz * separation;
    const speed = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
    if (speed <= 0) return;
    const impulse = speed * (1 + TABLE.restitution) * 0.5;
    a.vx -= impulse * nx; a.vz -= impulse * nz;
    b.vx += impulse * nx; b.vz += impulse * nz;
    if (speed > 0.65) this.events.push({ type: 'clack', x: b.x, z: b.z, strength: speed });
  }

  pocket(ball, hole) {
    ball.active = false;
    halt(ball);
    const { x, z } = hole;
    if (!ball.id) {
      this.score = Math.max(0, this.score - 75);
      this.events.push({ type: 'scratch', id: 0, x, z, label: 'Scratch' });
      return;
    }
    if (LEVELS[this.level].bank && !ball.banks) {
      this.rejected.push(ball);
      this.events.push({ type: 'scratch', id: ball.id, x, z, label: 'Cushion first' });
      return;
    }
    this.potted++;
    this.combo++;
    if (ball.banks) this.railPots++;
    const points = 100 + (ball.banks ? 75 : 0) + 50 * (this.combo - 1);
    this.score += points;
    this.best = Math.max(this.best, this.score);
    const label = this.combo > 1 ? `${this.combo}× combo` : ball.banks ? 'Bank shot' : 'Pocketed';
    this.events.push({ type: 'pocket', id: ball.id, x, z, label, points });
  }

  respot(ball, x, z) {
    const clear = (px, pz) => this.balls.every(b =>
      !b.active || Math.hypot(b.x - px, b.z - pz) > diameter + 0.015);
    if (!clear(x, z)) {
      outer: for (let px = -3.5; px <= 3.5; px += 0.5) {
        for (let pz = -1.5; pz <= 1.5; pz += 0.5) {
          if (clear(px, pz)) { x = px; z = pz; break outer; }
        }
      }
    }
    Object.assign(ball, { x, z, active: true, banks: 0 });
  }

  settle() {
    this.moving = false;
    this.accumulator = 0;
    for (const ball of this.rejected) {
      const [, x, z] = LEVELS[this.level].balls.find(([id]) => id === ball.id);
      this.respot(ball, x, z);
    }
    this.rejected.length = 0;
    if (!this.cue.active) this.respot(this.cue, ...LEVELS[this.level].cue);
    if (this.potted === this.balls.length - 1) {
      this.phase = 'victory';
      this.events.push({ type: 'victory' });
    } else if (!this.shots) {
      this.phase = 'gameover';
      this.events.push({ type: 'gameover' });
    }
  }

  guide() {
    const cue = this.cue;
    const dx = Math.cos(this.angle), dz = Math.sin(this.angle);
    const targets = this.balls.filter(ball => ball.id && ball.active);
    const first = trace(cue.x, cue.z, dx, dz, targets);
    if (!first.hit && !first.wall) return { first, path: [], contact: null };
    const hit = first.hit;
    const start = hit ?? first;
    const angle = hit ? Math.atan2(hit.z - first.z, hit.x - first.x) : this.angle;
    const vx = Math.cos(angle), vz = Math.sin(angle);
    const others = targets.filter(ball => ball !== hit);
    const reflected = (point, x, z) =>
      trace(point.x, point.z, point.wall === 'x' ? -x : x, point.wall === 'z' ? -z : z, others);
    if (!hit) return { first, path: [start, reflected(first, vx, vz)], contact: null };
    const second = trace(start.x, start.z, vx, vz, others);
    return { first, path: second.wall ? [start, second, reflected(second, vx, vz)] : [start, second], contact: first };
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, fn) => {
    try { checks[name] = { pass: Boolean(fn(new PoolGame())), detail }; }
    catch (error) { checks[name] = { pass: false, detail: String(error) }; }
  };
  const finish = game => {
    for (let i = 0; i < 1300 && (game.strike || game.moving); i++) game.update(1 / 120);
  };
  check('layouts', 'Ten drills have unique, separated balls and valid shot budgets.', game =>
    LEVELS.length === 10 && LEVELS.every((level, index) => {
      game.start(index);
      return level.shots >= level.balls.length && new Set(game.balls.map(ball => ball.id)).size === game.balls.length &&
        game.balls.every((a, i) => Math.abs(a.x) < wallX && Math.abs(a.z) < wallZ &&
          game.balls.slice(i + 1).every(b => Math.hypot(a.x - b.x, a.z - b.z) >= diameter - 0.003));
    }));
  check('clock', 'The simulation clock advances only during play.', game => {
    game.update(1 / 60);
    game.start();
    game.update(1 / 60);
    game.phase = 'paused';
    game.update(1 / 60);
    return game.tick === 1;
  });
  check('power', 'A full pull transfers more speed and any valid strike spends exactly one shot.', game => {
    game.start();
    if (game.shoot(0.01) || !game.shoot(0.4) || game.shoot(1)) return false;
    game.update(0.1);
    const soft = Math.hypot(game.cue.vx, game.cue.vz);
    game.start();
    game.shoot(1);
    game.update(0.1);
    return game.shots === 2 && Math.hypot(game.cue.vx, game.cue.vz) > soft * 2;
  });
  check('openingPot', 'The opening layout can be cleared with one real collision and a side-pocket pot.', game => {
    game.start();
    game.shoot(0.51);
    finish(game);
    return game.phase === 'victory' && game.score === 100 && game.potted === 1;
  });
  check('bankPot', 'The One Rail drill supports a real cushion-to-pocket bank.', game => {
    game.start(3);
    game.shoot(0.97);
    finish(game);
    return game.phase === 'victory' && game.railPots === 1 && game.score === 175;
  });
  check('scratch', 'A scratched cue ball is respotted and the drill remains playable.', game => {
    game.start();
    game.aimAt(0, 2.8);
    game.shoot(0.6);
    finish(game);
    return game.cue.active && game.canAim && game.events.some(e => e.type === 'scratch') && game.potted === 0;
  });
  check('lastShot', 'An empty shot budget ends an uncleared drill.', game => {
    game.start();
    game.shots = 1;
    game.aimAt(-5, 0);
    game.shoot(0.18);
    finish(game);
    return game.phase === 'gameover' && game.shots === 0;
  });
  return checks;
}
