import { FIELD, LEVELS, PHYSICS, PIECES } from './config.js';

const { width, spawn, rim, floor } = FIELD;
const center = width / 2;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function bodyFor(id, x, y, angle = 0) {
  const piece = PIECES[id];
  const mass = piece.circles.reduce((sum, [, , radius]) => sum + radius * radius, 0) / 480;
  const inertia = piece.circles.reduce((sum, [cx, cy, radius]) =>
    sum + radius * radius * (cx * cx + cy * cy + radius * radius / 2), 0) / 480;
  return {
    id, piece, x, y, angle, vx: 0, vy: 24, spin: 0, inverseMass: 1 / mass,
    inverseInertia: piece.circles.length > 1 ? 1 / inertia : 0,
    circles: piece.circles.map(() => ({ x: 0, y: 0, radius: 0 })),
    reach: Math.max(...piece.circles.map(([cx, cy, radius]) => Math.hypot(cx, cy) + radius)),
  };
}

function updateCircles(body) {
  const sin = Math.sin(body.angle);
  const cos = Math.cos(body.angle);
  body.piece.circles.forEach(([x, y, radius], index) => {
    Object.assign(body.circles[index], {
      x: cos * x - sin * y,
      y: sin * x + cos * y,
      radius,
    });
  });
}

export function jarWidth(level, y) {
  const profile = level.widths;
  for (let i = 1; i < profile.length; i++) {
    const [end, narrow] = profile[i];
    if (y > end) continue;
    const [start, wide] = profile[i - 1];
    return wide + (narrow - wide) * clamp((y - start) / (end - start), 0, 1);
  }
  return profile.at(-1)[1];
}

function wallSegments(level) {
  return level.widths.slice(1).map(([to, endWidth], index) => {
    const [from, startWidth] = level.widths[index];
    const slope = (endWidth - startWidth) / (2 * (to - from));
    const normal = 1 / Math.hypot(1, slope);
    return { from, to, half: startWidth / 2, slope, normal };
  });
}

function collide(body, other, nx, ny, depth, ax, ay, bx = 0, by = 0) {
  const aMass = body.inverseMass;
  const bMass = other?.inverseMass ?? 0;
  const correction = Math.max(0, depth - 0.10) * 0.67 / (aMass + bMass);
  body.x += nx * correction * aMass;
  body.y += ny * correction * aMass;
  if (other) {
    other.x -= nx * correction * bMass;
    other.y -= ny * correction * bMass;
  }

  const vx = body.vx - body.spin * ay - (other ? other.vx - other.spin * by : 0);
  const vy = body.vy + body.spin * ax - (other ? other.vy + other.spin * bx : 0);
  const approach = vx * nx + vy * ny;
  if (approach >= 0) return 0;

  const aCross = ax * ny - ay * nx;
  const bCross = bx * ny - by * nx;
  const aInertia = body.inverseInertia;
  const bInertia = other?.inverseInertia ?? 0;
  const bounce = approach < -42 ? Math.min(body.piece.bounce, other?.piece.bounce ?? 0.36) : 0;
  const push = -approach * (1 + bounce) / (aMass + bMass + aCross ** 2 * aInertia + bCross ** 2 * bInertia);
  const tx = -ny;
  const ty = nx;
  const aTangent = ax * ty - ay * tx;
  const bTangent = bx * ty - by * tx;
  const slide = clamp(-(vx * tx + vy * ty) /
    (aMass + bMass + aTangent ** 2 * aInertia + bTangent ** 2 * bInertia), -push * 0.48, push * 0.48);
  body.vx += (nx * push + tx * slide) * aMass;
  body.vy += (ny * push + ty * slide) * aMass;
  body.spin += (aCross * push + aTangent * slide) * aInertia;
  if (other) {
    other.vx -= (nx * push + tx * slide) * bMass;
    other.vy -= (ny * push + ty * slide) * bMass;
    other.spin -= (bCross * push + bTangent * slide) * bInertia;
  }
  return -approach;
}

export class Game {
  constructor() {
    this.tick = 0;
    this.select(0);
  }

  select(index) {
    if (!Number.isInteger(index) || !LEVELS[index]) return false;
    this.reset(index, 'title');
    return true;
  }

  reset(index, phase) {
    this.index = index;
    this.level = LEVELS[index];
    this.walls = wallSegments(this.level);
    this.phase = phase;
    this.bodies = [];
    this.events = [];
    this.score = 0;
    this.combo = 0;
    this.dropped = 0;
    this.packed = 0;
    this.aim = center;
    this.active = null;
    this.elapsed = 0;
    this.quiet = 0;
    this.impact = 0;
    this.soundDelay = 0;
  }

  start() { this.reset(this.index, 'playing'); return true; }

  nextLevel() {
    if (this.phase !== 'victory' || this.index >= LEVELS.length - 1) return false;
    this.reset(this.index + 1, 'playing');
    return true;
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  get next() { return this.level.queue[this.dropped]; }
  get canDrop() { return this.phase === 'playing' && !this.active && !!this.next; }

  setAim(x) {
    if (!this.canDrop || !Number.isFinite(x)) return false;
    const projected = Math.max(...PIECES[this.next].circles.map(([cx, , r]) => Math.abs(cx) + r));
    const room = jarWidth(this.level, rim) / 2 - projected - 3;
    this.aim = clamp(x, center - room, center + room);
    return true;
  }

  drop(x = this.aim) {
    if (!this.setAim(x)) return false;
    const body = bodyFor(this.next, this.aim, spawn);
    body.spin = body.inverseInertia ? 0.85 * (this.dropped % 2 ? -1 : 1) : 0;
    this.active = body;
    this.bodies.push(body);
    this.dropped++;
    this.elapsed = 0;
    this.quiet = 0;
    this.events.push({ type: 'drop', x: body.x, y: body.y, id: body.id });
    return true;
  }

  hit(body, strength, x, y) {
    if (strength < 75 || this.soundDelay > 0 || strength <= this.impact) return;
    this.impact = strength;
    this.contact = { type: 'impact', strength, x, y, id: body.id };
  }

  collideJar(body) {
    for (const circle of body.circles) {
      let y = body.y + circle.y;
      const { radius } = circle;
      const depth = y + radius - floor;
      if (depth > 0) {
        const x = body.x + circle.x;
        this.hit(body, collide(body, null, 0, -1, depth, circle.x, circle.y + radius), x, floor);
      }

      y = body.y + circle.y;
      if (y + radius <= rim) continue;
      for (const wall of this.walls) {
        const x = body.x + circle.x;
        const half = wall.half + wall.slope * (y - wall.from);
        for (const side of [-1, 1]) {
          const nx = -side * wall.normal;
          const ny = wall.slope * wall.normal;
          const contactY = y - ny * radius;
          if (contactY < wall.from || contactY > wall.to) continue;
          const overlap = radius - (half - (x - center) * side) * wall.normal;
          if (overlap <= 0) continue;
          this.hit(body, collide(body, null, nx, ny, overlap, circle.x - nx * radius, circle.y - ny * radius),
            x - nx * radius, contactY);
        }
      }
    }
  }

  collidePieces(body, other) {
    const range = body.reach + other.reach;
    if ((body.x - other.x) ** 2 + (body.y - other.y) ** 2 >= range ** 2) return;
    for (const a of body.circles) {
      for (const b of other.circles) {
        const dx = body.x + a.x - other.x - b.x;
        const dy = body.y + a.y - other.y - b.y;
        const distance = Math.hypot(dx, dy);
        const depth = a.radius + b.radius - distance;
        if (depth <= 0) continue;
        const nx = distance > 1e-6 ? dx / distance : 0;
        const ny = distance > 1e-6 ? dy / distance : -1;
        const ax = a.x - nx * a.radius;
        const ay = a.y - ny * a.radius;
        const strength = collide(body, other, nx, ny, depth, ax, ay, b.x + nx * b.radius, b.y + ny * b.radius);
        this.hit(body, strength, body.x + ax, body.y + ay);
      }
    }
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (!this.active) return;
    this.elapsed += dt;
    this.soundDelay -= dt;
    this.impact = 0;
    for (const body of this.bodies) {
      body.vy += PHYSICS.gravity * dt;
      body.vx *= 0.994;
      body.spin *= 0.988;
      body.x += body.vx * dt;
      body.y += body.vy * dt;
      body.angle += body.spin * dt;
      updateCircles(body);
    }
    for (let pass = 0; pass < PHYSICS.passes; pass++) {
      this.bodies.forEach((body, index) => {
        for (let previous = 0; previous < index; previous++) this.collidePieces(body, this.bodies[previous]);
        this.collideJar(body);
      });
    }
    if (this.impact) {
      this.events.push(this.contact);
      this.soundDelay = 0.085;
    }

    const moving = this.bodies.some(body =>
      Math.hypot(body.vx, body.vy) + Math.abs(body.spin) * body.reach > 28);
    this.quiet = moving ? 0 : this.quiet + dt;
    if (this.quiet >= PHYSICS.quiet || this.elapsed >= PHYSICS.settleLimit) this.settle();
  }

  settle() {
    const body = this.active;
    this.active = null;
    const overflow = this.bodies.find(piece => piece.circles.some(circle =>
      piece.y + circle.y - circle.radius < rim - 1));
    if (overflow) {
      this.phase = 'gameover';
      this.events.push({ type: 'loss', x: overflow.x, y: rim, id: overflow.id });
      return;
    }

    this.packed++;
    this.combo++;
    const points = 100 + Math.min(this.combo - 1, 7) * 25;
    this.score += points;
    this.events.push({ type: 'packed', x: body.x, y: Math.max(rim + 25, body.y - body.reach), points, combo: this.combo, id: body.id });
    if (this.next) this.setAim(this.aim);
    else {
      this.phase = 'victory';
      this.events.push({ type: 'win', x: center, y: rim - 18 });
    }
  }

  drainEvents() { return this.events.splice(0); }
}
