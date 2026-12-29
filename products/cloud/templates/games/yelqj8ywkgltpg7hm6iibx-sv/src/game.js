import { WORLD, PHYSICS, LEVELS, FREE_PLAY } from './config.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const point = (x, y, fixed = false) => ({ x, y, px: x, py: y, fixed });
const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

function intersects(a, b, c, d) {
  return Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) <= Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x))
    && Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) <= Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y))
    && cross(a, b, c) * cross(a, b, d) <= 0
    && cross(c, d, a) * cross(c, d, b) <= 0;
}

function cutPoint(from, to, { a, b }) {
  const edgeX = b.x - a.x;
  const edgeY = b.y - a.y;
  const swipeX = to.x - from.x;
  const swipeY = to.y - from.y;
  const determinant = swipeX * edgeY - swipeY * edgeX;
  const along = Math.abs(determinant) > 0.0001
    ? ((a.x - from.x) * edgeY - (a.y - from.y) * edgeX) / determinant
    : null;
  return along === null
    ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    : { x: from.x + swipeX * along, y: from.y + swipeY * along };
}

export class Game {
  constructor() {
    this.tick = 0;
    this.load(0, 'title');
  }

  load(index, phase = 'playing') {
    this.index = index;
    this.level = LEVELS[index] ?? FREE_PLAY;
    this.phase = phase;
    this.mode = 'move';
    this.events = [];
    this.score = 0;
    this.cuts = 0;
    this.combo = 0;
    this.comboTime = 0;
    this.grab = null;
    this.released = false;
    this.points = [];
    this.ropes = [];
    this.joints = [];

    const { cols, rows, span, pins, lift = 0, slope = 0 } = this.level;
    const xAt = col => (WORLD.width - span) / 2 + col * span / (cols - 1);
    const yAt = col => 173 - lift + slope * (col / (cols - 1) - 0.5);
    const grid = Array.from({ length: rows }, (_, row) => Array.from({ length: cols }, (_, col) => {
      const sag = Math.sin(col / (cols - 1) * Math.PI) * 17;
      return this.addPoint(xAt(col), yAt(col) + 42 + row * 37 + sag);
    }));
    this.nodes = grid.flat();
    this.anchors = pins.map(col => this.addPoint(xAt(col), yAt(col), true));
    for (const [slot, col] of pins.entries()) {
      this.link(this.ropes, this.anchors[slot], grid[0][col], 'hanger');
    }
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const node = grid[row][col];
        if (col > 0) this.link(this.ropes, grid[row][col - 1], node, 'mesh');
        if (row > 0) this.link(this.ropes, grid[row - 1][col], node, 'mesh');
      }
    }

    const middle = (cols - 1) / 2;
    const gripL = grid[2][Math.floor(middle - 0.5)];
    const gripR = grid[2][Math.ceil(middle + 0.5)];
    const x = (gripL.x + gripR.x) / 2;
    const y = Math.max(gripL.y, gripR.y);
    this.rider = {
      head: this.addPoint(x, y + 3),
      chest: this.addPoint(x, y + 24),
      hip: this.addPoint(x + 2, y + 55),
      elbowL: this.addPoint(x - 20, y + 21),
      elbowR: this.addPoint(x + 19, y + 16),
      footL: this.addPoint(x - 15, y + 81),
      footR: this.addPoint(x + 24, y + 75),
      gripL, gripR,
    };
    const { head, chest, hip, elbowL, elbowR, footL, footR } = this.rider;
    this.bones = [
      [head, chest], [chest, hip], [chest, elbowL], [chest, elbowR],
      [elbowL, gripL], [elbowR, gripR], [hip, footL], [hip, footR],
    ];
    for (const [a, b] of this.bones) this.link(this.joints, a, b);
    for (const [a, b] of [[head, hip], [elbowL, elbowR], [gripL, hip], [gripR, hip], [chest, footL], [chest, footR], [footL, footR]]) {
      this.link(this.joints, a, b);
    }

    for (let index = 0; index < 58; index += 1) this.integrate(PHYSICS.step);
    this.rider.hip.px -= 0.65;
  }

  addPoint(x, y, fixed = false) {
    const node = point(x, y, fixed);
    this.points.push(node);
    return node;
  }

  link(list, a, b, kind) {
    list.push({ a, b, kind, length: Math.hypot(b.x - a.x, b.y - a.y), cut: false });
  }

  integrate(dt, breeze = 0) {
    const wind = (this.released ? this.level.drift : 0) + breeze;
    for (const p of this.points) {
      if (p.fixed) continue;
      const { x, y } = p;
      p.x += (x - p.px) * PHYSICS.damping + wind * dt * dt;
      p.y += (y - p.py) * PHYSICS.damping + PHYSICS.gravity * dt * dt;
      p.px = x;
      p.py = y;
      p.x = clamp(p.x, 16, WORLD.width - 16);
      if (p.y > WORLD.landingY + 95) {
        p.y = WORLD.landingY + 95;
        p.py = p.y;
      }
    }
    for (let iteration = 0; iteration < PHYSICS.iterations; iteration += 1) {
      if (this.grab) {
        const { node, x, y } = this.grab;
        node.x += (x - node.x) * 0.28;
        node.y += (y - node.y) * 0.28;
      }
      this.solve(this.ropes);
      this.solve(this.joints);
    }
  }

  solve(links) {
    for (const edge of links) {
      if (edge.cut) continue;
      const { a, b, length } = edge;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = Math.hypot(dx, dy);
      if (distance < 0.001) continue;
      const force = (distance - length) / distance;
      if (!a.fixed) {
        const weight = b.fixed ? force : force * 0.5;
        a.x += dx * weight;
        a.y += dy * weight;
      }
      if (!b.fixed) {
        const weight = a.fixed ? force : force * 0.5;
        b.x -= dx * weight;
        b.y -= dy * weight;
      }
    }
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick += 1;
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;
    this.integrate(dt);
    const { hip } = this.rider;
    if (this.level.sandbox || hip.y < WORLD.landingY) return;

    const [center, width] = this.level.bay;
    const success = this.released && Math.abs(hip.x - center) <= width / 2;
    this.phase = success ? 'victory' : 'gameover';
    this.grab = null;
    const value = success ? 500 + Math.round(150 * (1 - Math.abs(hip.x - center) / (width / 2))) : 0;
    this.score += value;
    this.events.push({ type: success ? 'land' : 'miss', x: hip.x, y: WORLD.landingY, value });
  }

  setMode(mode) {
    if (this.phase !== 'playing' || !['move', 'cut'].includes(mode)) return false;
    this.grab = null;
    this.mode = mode;
    return true;
  }

  grabAt(x, y) {
    if (this.phase !== 'playing' || this.mode !== 'move') return false;
    let distance = PHYSICS.grabRadius;
    let nearest = null;
    for (const node of this.nodes) {
      const gap = Math.hypot(node.x - x, node.y - y);
      if (gap < distance) {
        nearest = node;
        distance = gap;
      }
    }
    if (!nearest) return false;
    this.grab = { node: nearest, offsetX: nearest.x - x, offsetY: nearest.y - y, x: nearest.x, y: nearest.y };
    this.events.push({ type: 'grab', x: nearest.x, y: nearest.y });
    return true;
  }

  dragTo(x, y) {
    if (!this.grab || this.phase !== 'playing') return false;
    this.grab.x = clamp(x + this.grab.offsetX, 18, WORLD.width - 18);
    this.grab.y = clamp(y + this.grab.offsetY, 110, this.released ? WORLD.landingY + 35 : WORLD.landingY - 135);
    return true;
  }

  release() {
    if (!this.grab) return false;
    const { node } = this.grab;
    const stretch = Math.min(1, Math.hypot(node.x - node.px, node.y - node.py) / 10);
    this.events.push({ type: 'pluck', x: node.x, y: node.y, stretch });
    this.grab = null;
    return true;
  }

  slice(from, to) {
    if (this.phase !== 'playing' || this.mode !== 'cut' || Math.hypot(to.x - from.x, to.y - from.y) < 0.1) return 0;
    const hits = this.ropes.filter(edge => !edge.cut && intersects(from, to, edge.a, edge.b));
    for (const edge of hits) {
      edge.cut = true;
      this.combo += 1;
      this.comboTime = 0.65;
      this.cuts += 1;
      const value = 25 + 10 * Math.min(this.combo - 1, PHYSICS.comboBonusCap - 1);
      this.score += value;
      this.events.push({ type: 'cut', ...cutPoint(from, to, edge), value, combo: this.combo });
    }
    if (hits.length && !this.released && !this.isSuspended()) {
      this.released = true;
      this.events.push({ type: 'free', x: this.rider.hip.x, y: this.rider.hip.y });
    }
    return hits.length;
  }

  isSuspended() {
    const reached = new Set(this.anchors);
    let changed = true;
    while (changed) {
      changed = false;
      for (const { a, b, cut } of [...this.ropes, ...this.joints]) {
        if (cut || reached.has(a) === reached.has(b)) continue;
        reached.add(a);
        reached.add(b);
        changed = true;
      }
    }
    return reached.has(this.rider.hip);
  }
}

export function runSelfTests() {
  const trial = new Game();
  const checks = {};
  const check = (name, pass, detail) => { checks[name] = { pass, detail }; };

  trial.step(PHYSICS.step);
  const readyFrozen = trial.tick === 0;
  trial.load(0);
  trial.step(PHYSICS.step);
  trial.phase = 'paused';
  trial.step(PHYSICS.step);
  check('phase clock', readyFrozen && trial.tick === 1, 'Only a playing update advances the simulation clock.');
  trial.load(0);
  const node = trial.nodes[17];
  const x = node.x;
  trial.grabAt(x, node.y);
  trial.dragTo(x + 64, node.y + 10);
  for (let i = 0; i < 28; i += 1) trial.step(PHYSICS.step);
  check('drag response', node.x > x + 13 && trial.release(), 'Dragging pulls a knot and releasing returns control to the net.');
  trial.load(0);
  trial.setMode('cut');
  const y = trial.anchors[0].y + 13;
  trial.slice({ x: 0, y }, { x: 200, y });
  check('rope connectivity', trial.cuts === 1 && trial.isSuspended(), 'One surviving hanger can still carry the rider.');
  trial.slice({ x: 200, y }, { x: 400, y });
  check('cut combo', trial.released && trial.score === 60 && trial.cuts === 2, 'A second cut frees the rider and earns the combo bonus.');
  for (let i = 0; i < 300; i += 1) trial.step(PHYSICS.step);
  check('safe landing', trial.phase === 'victory' && trial.score >= 560, 'The released rider reaches the bay and receives a landing bonus.');
  trial.load(1);
  trial.setMode('cut');
  trial.slice({ x: 0, y }, { x: 400, y });
  for (let i = 0; i < 300; i += 1) trial.step(PHYSICS.step);
  const missed = trial.phase === 'gameover';
  trial.load(LEVELS.length);
  trial.setMode('cut');
  trial.slice({ x: 0, y }, { x: 400, y });
  for (let i = 0; i < 300; i += 1) trial.step(PHYSICS.step);
  check('miss and free play', missed && trial.phase === 'playing', 'A missed bay ends a stage. Free Play remains open after the drop.');
  trial.load(0);
  check('clean rebuild', trial.score === 0 && !trial.grab && !trial.released && trial.ropes.every(edge => !edge.cut),
    'Rebuilding restores the full net and clears transient scoring and input.');
  return checks;
}
