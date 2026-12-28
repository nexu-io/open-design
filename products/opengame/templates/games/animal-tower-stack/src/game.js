import { ANIMALS, MILESTONES, MODES, WORLD, clamp } from './config.js';

const cross = (a, b) => a.x * b.y - a.y * b.x;
const dot = (a, b) => a.x * b.x + a.y * b.y;
const difference = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });

function outline(width, height, bevel) {
  const x = width / 2;
  const y = height / 2;
  return [
    { x: -x + bevel, y: -y }, { x: x - bevel, y: -y },
    { x, y: -y + bevel }, { x, y: y - bevel },
    { x: x - bevel, y }, { x: -x + bevel, y },
    { x: -x, y: y - bevel }, { x: -x, y: -y + bevel },
  ];
}

function makeBody(x, y, width, height, bevel, mass, kind = -1, angle = 0) {
  const invMass = mass ? 1 / mass : 0;
  return {
    x, y, angle, kind, vx: 0, vy: 0, spin: 0, invMass,
    invInertia: 12 * invMass / (width ** 2 + height ** 2),
    outline: outline(width, height, bevel), width, height, squash: 0, springSpeed: 0, rooted: false,
  };
}

function updateHull(body) {
  const c = Math.cos(body.angle);
  const s = Math.sin(body.angle);
  let left = Infinity;
  let right = -Infinity;
  let bottom = Infinity;
  let top = -Infinity;
  body.hull = body.outline.map(point => {
    const x = body.x + point.x * c - point.y * s;
    const y = body.y + point.x * s + point.y * c;
    left = Math.min(left, x);
    right = Math.max(right, x);
    bottom = Math.min(bottom, y);
    top = Math.max(top, y);
    return { x, y };
  });
  body.bounds = { left, right, bottom, top };
}

function facingEdge(reference, other) {
  let best = { gap: -Infinity };
  for (let i = 0; i < reference.hull.length; i += 1) {
    const start = reference.hull[i];
    const end = reference.hull[(i + 1) % reference.hull.length];
    const edge = difference(end, start);
    const length = Math.hypot(edge.x, edge.y);
    const normal = { x: edge.y / length, y: -edge.x / length };
    const gap = Math.min(...other.hull.map(point => dot(normal, difference(point, start))));
    if (gap > best.gap) best = { gap, start, end, normal };
  }
  return best;
}

function clipLine(points, axis, limit) {
  if (points.length < 2) return points.filter(point => dot(point, axis) <= limit);
  const [a, b] = points;
  const da = dot(a, axis) - limit;
  const db = dot(b, axis) - limit;
  const result = points.filter(point => dot(point, axis) <= limit);
  if (da * db < 0) {
    const mix = da / (da - db);
    result.push({ x: a.x + (b.x - a.x) * mix, y: a.y + (b.y - a.y) * mix });
  }
  return result;
}

function makeContact(a, b) {
  const ab = a.bounds;
  const bb = b.bounds;
  if (ab.right < bb.left || bb.right < ab.left || ab.top < bb.bottom || bb.top < ab.bottom) return null;

  const faceA = facingEdge(a, b);
  const faceB = facingEdge(b, a);
  if (faceA.gap > 0 || faceB.gap > 0) return null;
  // A small preference for the first face keeps the contact normal stable at parallel edges.
  const flipped = faceB.gap > faceA.gap + 0.15;
  const face = flipped ? faceB : faceA;
  const incident = flipped ? a : b;
  const n = face.normal;
  const tangent = { x: -n.y, y: n.x };
  let incidentStart = 0;
  let alignment = Infinity;
  for (let i = 0; i < incident.hull.length; i += 1) {
    const edge = difference(incident.hull[(i + 1) % incident.hull.length], incident.hull[i]);
    const projection = (edge.y * n.x - edge.x * n.y) / Math.hypot(edge.x, edge.y);
    if (projection < alignment) {
      alignment = projection;
      incidentStart = i;
    }
  }
  let points = [incident.hull[incidentStart], incident.hull[(incidentStart + 1) % incident.hull.length]];
  points = clipLine(points, { x: -tangent.x, y: -tangent.y }, -dot(tangent, face.start));
  points = clipLine(points, tangent, dot(tangent, face.end));
  const normal = flipped ? { x: -n.x, y: -n.y } : n;
  const contacts = [];
  for (const point of points) {
    const depth = -dot(n, difference(point, face.start));
    if (depth < 0) continue;
    const middle = { x: point.x + n.x * depth / 2, y: point.y + n.y * depth / 2 };
    contacts.push({
      ra: difference(middle, a), rb: difference(middle, b),
      bias: Math.min(48, Math.max(0, depth - 0.25) * 19),
      push: 0, slide: 0,
    });
  }
  return contacts.length ? { a, b, normal, tangent: { x: -normal.y, y: normal.x }, contacts } : null;
}

function relativeSpeed(a, b, ra, rb, axis) {
  return (b.vx - b.spin * rb.y - a.vx + a.spin * ra.y) * axis.x
    + (b.vy + b.spin * rb.x - a.vy - a.spin * ra.x) * axis.y;
}

function solveAxis(a, b, point, axis, target, previous, min, max) {
  const armA = cross(point.ra, axis);
  const armB = cross(point.rb, axis);
  const resistance = a.invMass + b.invMass
    + armA ** 2 * a.invInertia + armB ** 2 * b.invInertia;
  const next = clamp(previous + (target - relativeSpeed(a, b, point.ra, point.rb, axis)) / resistance, min, max);
  const impulse = next - previous;
  a.vx -= axis.x * impulse * a.invMass;
  a.vy -= axis.y * impulse * a.invMass;
  a.spin -= armA * impulse * a.invInertia;
  b.vx += axis.x * impulse * b.invMass;
  b.vy += axis.y * impulse * b.invMass;
  b.spin += armB * impulse * b.invInertia;
  return next;
}

export class StackGame {
  constructor(best = 0) {
    this.best = best;
    this.mode = 'classic';
    this.reset('title');
  }

  reset(state = 'playing') {
    this.platform = makeBody(WORLD.platformCenter, -24, this.rules.width, 48, 4, 0);
    updateHull(this.platform);
    this.platform.rooted = true;
    this.bodies = [];
    this.events = [];
    this.aim = { x: WORLD.platformCenter, kind: 0, angle: 0 };
    this.active = null;
    this.state = state;
    this.level = 1;
    this.score = 0;
    this.lives = WORLD.maxLives;
    this.combo = 0;
    this.height = 0;
    this.peak = 0;
    this.drops = 0;
    this.accumulator = 0;
    this.clearPending = false;
    this.elapsed = 0;
    this.tilt = 0;
    this.milestone = 0;
  }

  get rules() { return MODES[this.mode]; }

  get goal() { return this.level * this.rules.goalStep; }

  windAt(time) {
    const strength = this.rules.wind * Math.min(1.55, 1 + (this.level - 1) * 0.12);
    return strength * (0.76 * Math.sin(time * 1.65 + 0.7) + 0.24 * Math.sin(time * 4.1));
  }

  dropGuide(bottom) {
    const points = [{ x: this.aim.x, y: this.launchY }];
    let vx = 0;
    let vy = -38;
    const dt = 1 / 60;
    for (let step = 0; step < 60 && points.at(-1).y > bottom; step += 1) {
      const last = points.at(-1);
      vx += this.windAt(this.elapsed + step * dt) * dt;
      vy -= WORLD.gravity * dt;
      const dy = Math.max(bottom - last.y, vy * dt);
      points.push({ x: last.x + vx * dy / vy, y: last.y + dy });
    }
    return points;
  }

  get towerTop() {
    return Math.max(0, ...this.bodies.filter(body => body !== this.active && body.rooted)
      .map(body => body.bounds.top));
  }

  get launchY() { return Math.max(WORLD.minimumLaunch, this.towerTop + WORLD.launchGap); }

  stats() {
    return {
      score: this.score, level: this.level, lives: this.lives, height: Math.round(this.height / WORLD.heightUnit),
      best: Math.round(this.best / WORLD.heightUnit), combo: this.combo, drops: this.drops,
      stacked: this.bodies.length - Number(Boolean(this.active)), goal: Math.ceil(this.goal / WORLD.heightUnit),
      position: Math.round(this.aim.x), rotation: Math.round(this.aim.angle * 180 / Math.PI),
      nextAnimal: this.aim.kind, airborne: Number(Boolean(this.active)),
      mode: this.mode, tilt: this.tilt, wind: Math.round(this.windAt(this.elapsed)), milestone: MILESTONES[this.milestone - 1] ?? 0,
    };
  }

  action(action) {
    const type = typeof action === 'string' ? action : action?.type;
    if (type === 'title') {
      this.reset('title');
      return true;
    }
    if (this.state === 'title' && type === 'select_mode') {
      if (typeof action.mode !== 'string' || !Object.hasOwn(MODES, action.mode)) return false;
      this.mode = action.mode;
      this.reset('title');
      return true;
    }
    if (type === 'restart' || (type === 'start' && this.state === 'title')) {
      this.reset();
      return true;
    }
    if (type === 'pause' && this.state === 'playing') {
      this.state = 'paused';
      return true;
    }
    if (type === 'resume' && this.state === 'paused') {
      this.state = 'playing';
      return true;
    }
    if (type === 'next_level' && this.state === 'victory') {
      this.level += 1;
      this.state = 'playing';
      return true;
    }
    if (this.state !== 'playing' || this.active || this.clearPending) return false;

    switch (type) {
      case 'move':
        if (!Number.isFinite(action.x)) return false;
        this.aim.x = clamp(action.x, WORLD.aimPadding, WORLD.width - WORLD.aimPadding);
        return true;
      case 'left':
      case 'move_left':
        return this.action({ type: 'move', x: this.aim.x - 16 });
      case 'right':
      case 'move_right':
        return this.action({ type: 'move', x: this.aim.x + 16 });
      case 'rotate':
        this.aim.angle = (this.aim.angle + WORLD.degreesPerTurn * Math.PI / 180) % (Math.PI * 2);
        this.events.push({ type: 'rotate' });
        return true;
      case 'drop': {
        const animal = ANIMALS[this.aim.kind];
        this.active = makeBody(this.aim.x, this.launchY, animal.width, animal.height, animal.bevel,
          animal.mass, this.aim.kind, this.aim.angle);
        this.active.age = 0;
        this.active.quiet = 0;
        this.active.vy = -38;
        updateHull(this.active);
        this.bodies.push(this.active);
        this.drops += 1;
        this.events.push({ type: 'drop', kind: this.active.kind });
        return true;
      }
      default:
        return false;
    }
  }

  update(dt) {
    if (this.state !== 'playing') return;
    this.accumulator += clamp(dt, 0, 0.05);
    while (this.accumulator >= WORLD.step && this.state === 'playing') {
      this.accumulator -= WORLD.step;
      this.step(WORLD.step);
    }
  }

  step(dt) {
    this.elapsed += dt;
    const contacts = [];
    for (const body of this.bodies) {
      const airborne = body === this.active && !body.rooted;
      if (airborne) body.vx += this.windAt(this.elapsed) * dt;
      body.vy -= WORLD.gravity * dt;
      body.vx *= 0.999;
      body.spin *= 0.998;
      body.x += body.vx * dt;
      body.y += body.vy * dt;
      body.angle += body.spin * dt;
      // The damped spring deforms the illustration around its contact edge.
      body.springSpeed -= (body.squash * 365 + body.springSpeed * 15) * dt;
      body.squash += body.springSpeed * dt;
      body.rooted = false;
      updateHull(body);
    }
    const solids = [this.platform, ...this.bodies];
    for (let i = 0; i < solids.length; i += 1) {
      for (let j = i + 1; j < solids.length; j += 1) {
        const pair = makeContact(solids[i], solids[j]);
        if (!pair) continue;
        for (const point of pair.contacts) {
          const speed = relativeSpeed(pair.a, pair.b, point.ra, point.rb, pair.normal);
          if (speed > -135) continue;
          point.bias += Math.min(25, -speed * 0.045);
          const impact = Math.min(1, -speed / 590);
          if (pair.a.invMass) pair.a.springSpeed = Math.max(pair.a.springSpeed, impact * 1.9);
          pair.b.springSpeed = Math.max(pair.b.springSpeed, impact * 4.7);
          if (pair.b === this.active && pair.normal.y > 0.42) {
            const firstImpact = !this.active.hitSupport;
            this.active.hitSupport = pair.a;
            if (firstImpact) this.events.push({
              type: 'land', x: this.active.x + point.rb.x, y: this.active.y + point.rb.y,
              kind: this.active.kind, strength: impact,
            });
          }
        }
        contacts.push(pair);
      }
    }

    for (let iteration = 0; iteration < WORLD.solverIterations; iteration += 1) {
      for (const { a, b, normal, tangent, contacts: points } of contacts) {
        for (const point of points) {
          point.push = solveAxis(a, b, point, normal, point.bias, point.push, 0, Infinity);
          const grip = point.push * 0.77;
          point.slide = solveAxis(a, b, point, tangent, 0, point.slide, -grip, grip);
        }
      }
    }

    // Follow load-bearing contacts back to the platform, including a moved or leaning base.
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (const { a, b, contacts: points } of contacts) {
        if (a.rooted === b.rooted || !points.some(point => point.push > 0.01)) continue;
        a.rooted = true;
        b.rooted = true;
        expanded = true;
      }
    }
    this.evaluate(dt);
  }

  evaluate(dt) {
    const lost = this.bodies.filter(body => body.bounds.top < WORLD.fallDepth || body.x < -150 || body.x > WORLD.width + 150);
    if (lost.length) {
      const total = this.bodies.length;
      const lostTower = lost.filter(body => body !== this.active).length;
      if (lost.includes(this.active)) {
        this.active = null;
        this.advanceAnimal();
      }
      this.bodies = this.bodies.filter(body => !lost.includes(body));
      this.combo = 0;
      this.lives = Math.max(0, this.lives - lost.length);
      this.events.push({ type: 'miss' });
      if (this.lives === 0 || (lostTower >= 2 && this.bodies.length <= total / 2)) {
        this.lives = 0;
        this.state = 'gameover';
        return;
      }
    }

    if (this.active) {
      const body = this.active;
      body.age += dt;
      const slow = Math.hypot(body.vx, body.vy) < 22 && Math.abs(body.spin) < 0.48;
      body.quiet = body.rooted && slow ? body.quiet + dt : 0;
      if (body.quiet > 0.24 || (body.age > 5 && body.rooted && body.quiet > 0.09)) {
        const support = body.hitSupport;
        const perfect = support && support.rooted && Math.abs(body.x - support.x) < support.width * 0.15
          && Math.abs(body.angle - Math.round(body.angle / (Math.PI / 2)) * (Math.PI / 2)) < 0.19;
        this.combo = perfect ? this.combo + 1 : 0;
        this.score += perfect ? 200 : 100;
        this.events.push({ type: perfect ? 'perfect' : 'stack', x: body.x, y: body.bounds.top, combo: this.combo, kind: body.kind });
        this.active = null;
        this.advanceAnimal();
        if (this.towerTop >= this.goal) this.clearPending = true;
      }
    }

    this.height = this.towerTop;
    let mass = 0;
    let moment = 0;
    let lean = 0;
    for (const body of this.bodies) {
      if (body === this.active || !body.rooted) continue;
      const bodyMass = 1 / body.invMass;
      mass += bodyMass;
      moment += (body.x - this.platform.x) * bodyMass;
      const angle = body.angle - Math.round(body.angle / (Math.PI / 2)) * (Math.PI / 2);
      if (Math.abs(angle) > Math.abs(lean)) lean = angle;
    }
    const offset = mass ? moment / mass / (this.platform.width / 2) : 0;
    const tilt = Math.abs(offset) > Math.abs(lean * 2) ? offset : lean * 2;
    this.tilt += (clamp(tilt, -1, 1) - this.tilt) * Math.min(1, dt * 9);

    if (!this.active && this.height > this.peak) {
      this.peak = this.height;
      while (MILESTONES[this.milestone] * WORLD.heightUnit <= this.peak) {
        const meters = MILESTONES[this.milestone];
        this.milestone += 1;
        this.events.push({ type: 'milestone', meters, x: this.platform.x, y: meters * WORLD.heightUnit });
      }
      if (this.peak > this.best) {
        this.best = this.peak;
        this.events.push({ type: 'record' });
      }
    }

    if (this.clearPending && !this.active) {
      if (this.height < this.goal - 2) {
        this.clearPending = false;
      } else if (this.bodies.every(body => body.rooted && Math.hypot(body.vx, body.vy) < 27 && Math.abs(body.spin) < 0.6)) {
        this.clearPending = false;
        this.state = 'victory';
        this.events.push({ type: 'victory' });
      }
    }
  }

  advanceAnimal() {
    this.aim.kind = (this.aim.kind + 1) % ANIMALS.length;
    this.aim.angle = 0;
  }
}
