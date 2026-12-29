import { FIELD, HEIGHT, LEVELS, WATER } from './config.js';

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

export class Game {
  constructor() {
    this.load(0, 'ready');
  }

  load(index, phase = 'playing') {
    this.index = clamp(Math.trunc(index) || 0, 0, LEVELS.length - 1);
    this.level = LEVELS[this.index];
    this.phase = phase;
    this.tick = 0;
    this.mode = 'draw';
    this.pointer = null;
    this.strokes = [];
    this.active = null;
    this.ink = 0;
    this.filled = 0;
    this.spawned = 0;
    this.lost = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.score = 0;
    this.stars = 0;
    this.clock = 0;
    this.spawnClock = 0;
    this.hint = this.index === 0;
    this.drops = [];
    this.events = [];
    this.paths = [];
  }

  get canDraw() { return this.phase === 'playing' && this.mode === 'draw'; }

  setPointer(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    this.pointer = [clamp(x, FIELD.left, FIELD.right), clamp(y, FIELD.top, FIELD.bottom)];
    return this.pointer;
  }

  begin(x, y) {
    if (!this.canDraw || this.active || this.ink >= this.level.ink) return false;
    const start = this.setPointer(x, y);
    if (!start) return false;
    this.active = { points: [start], length: 0 };
    return true;
  }

  extend(x, y, final = false) {
    if (!this.canDraw || !this.active) return false;
    const target = this.setPointer(x, y);
    if (!target) return false;
    const points = this.active.points;
    const from = points.at(-1);
    const length = distance(from, target);
    const remaining = this.level.ink - this.ink;
    const used = Math.min(length, remaining);
    if (used < 0.01 || (!final && length < WATER.drawSpacing && used !== remaining)) return false;
    const ratio = used / length;
    points.push(ratio === 1 ? target : [from[0] + (target[0] - from[0]) * ratio, from[1] + (target[1] - from[1]) * ratio]);
    this.active.length += used;
    this.ink = Math.min(this.level.ink, this.ink + used);
    return true;
  }

  end(x, y) {
    if (!this.active) return false;
    if (Number.isFinite(x) && Number.isFinite(y)) this.extend(x, y, true);
    const stroke = this.active;
    this.active = null;
    if (stroke.length >= WATER.drawSpacing) {
      this.strokes.push(stroke);
      this.events.push({ type: 'ink' });
      return true;
    }
    this.ink = Math.max(0, this.ink - stroke.length);
    return false;
  }

  undo() {
    if (!this.canDraw || this.active || !this.strokes.length) return false;
    this.ink = Math.max(0, this.ink - this.strokes.pop().length);
    return true;
  }

  pour() {
    if (!this.canDraw) return false;
    this.end();
    this.mode = 'pour';
    this.paths = [...(this.level.rails ?? []), ...this.strokes.map(stroke => stroke.points)];
    this.spawnClock = WATER.interval;
    this.events.push({ type: 'pour' });
    return true;
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.end();
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (this.mode !== 'pour') return;
    this.clock += dt;
    this.spawnClock += dt;
    while (this.spawnClock >= WATER.interval && this.spawned < this.level.supply) {
      this.spawnClock -= WATER.interval;
      this.spawn();
    }
    let alive = 0;
    for (const drop of this.drops) {
      if (this.advance(drop, dt)) this.drops[alive++] = drop;
    }
    this.drops.length = alive;
    if (this.filled >= this.level.goal) this.finish('win');
    else if ((!alive && this.spawned >= this.level.supply) || this.clock > 9) this.finish('loss');
  }

  spawn() {
    const i = this.spawned++;
    const sources = this.level.sources;
    const [x, y] = sources[i % sources.length];
    const spread = ((i * 73 % 29) - 14) / 14;
    this.drops.push({
      x: x + spread * 7, y: y + 5, vx: spread * 10, vy: 34 + (i % 5) * 4,
      radius: 3.2 + (i % 5) * 0.38, serial: i, slide: null,
    });
  }

  advance(drop, dt) {
    if (drop.slide) {
      this.slide(drop, dt);
      return true;
    }
    const x0 = drop.x;
    const y0 = drop.y;
    drop.vy += WATER.gravity * dt;
    const x1 = x0 + drop.vx * dt;
    const y1 = y0 + drop.vy * dt;
    const hit = this.collision(x0, y0, x1, y1);
    if (hit) {
      drop.x = x0 + (x1 - x0) * hit.t;
      drop.y = y0 + (y1 - y0) * hit.t;
      if (hit.type === 'cup') {
        this.catch(drop);
        return false;
      }
      if (hit.type === 'drain') {
        this.spill(drop);
        return false;
      }
      const direction = hit.path[hit.segment + 1][1] >= hit.path[hit.segment][1] ? 1 : -1;
      drop.slide = { path: hit.path, target: hit.segment + (direction === 1 ? 1 : 0), direction };
      return true;
    }
    drop.x = x1;
    drop.y = y1;
    if (drop.y > HEIGHT - 60 || drop.x < FIELD.left - 50 || drop.x > FIELD.right + 50) {
      this.spill(drop);
      return false;
    }
    return true;
  }

  collision(x0, y0, x1, y1) {
    let hit = null;
    const horizontal = (left, y, right, type) => {
      if (y0 >= y || y1 < y) return;
      const t = (y - y0) / (y1 - y0);
      const x = x0 + (x1 - x0) * t;
      if (x >= left && x <= right && (!hit || t < hit.t)) hit = { t, type };
    };
    const [cx, cy, width] = this.level.cup;
    horizontal(cx - width / 2 + 8, cy, cx + width / 2 - 8, 'cup');
    for (const [left, y, right] of this.level.drains ?? []) horizontal(left, y, right, 'drain');
    const dx = x1 - x0;
    const dy = y1 - y0;
    for (const path of this.paths) {
      for (let i = 0; i < path.length - 1; i++) {
        const [ax, ay] = path[i];
        const [bx, by] = path[i + 1];
        if (Math.min(ay, by) > y1 || Math.max(ay, by) < y0 || Math.abs(bx - ax) < 0.25) continue;
        const sx = bx - ax;
        const sy = by - ay;
        const before = ((y0 - ay) * sx - (x0 - ax) * sy) / sx;
        if (before > 0.001) continue;
        const cross = dx * sy - dy * sx;
        if (Math.abs(cross) < 0.001) continue;
        const t = ((ax - x0) * sy - (ay - y0) * sx) / cross;
        const u = ((ax - x0) * dy - (ay - y0) * dx) / cross;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1 && (!hit || t < hit.t)) {
          hit = { t, type: 'rail', path, segment: i };
        }
      }
    }
    return hit;
  }

  slide(drop, dt) {
    const slide = drop.slide;
    let time = dt;
    while (time > 0 && drop.slide) {
      const point = slide.path[slide.target];
      const dx = point[0] - drop.x;
      const dy = point[1] - drop.y;
      const length = Math.hypot(dx, dy);
      const speed = WATER.speedOnRail * (0.54 + 0.46 * (length ? Math.max(0, dy / length) : 0));
      const remaining = time * speed;
      if (length > remaining) {
        drop.x += dx * remaining / length;
        drop.y += dy * remaining / length;
        return;
      }
      drop.x = point[0];
      drop.y = point[1];
      time -= length / speed;
      const next = slide.path[slide.target + slide.direction];
      if (next && next[1] >= point[1] - 1.2) {
        slide.target += slide.direction;
        continue;
      }
      const previous = slide.path[slide.target - slide.direction];
      const exitX = point[0] - previous[0];
      drop.vx = Math.sign(exitX) * 91;
      drop.vy = 48;
      drop.x += Math.sign(exitX) * 1.8;
      drop.y += 1.2;
      drop.slide = null;
    }
  }

  catch(drop) {
    this.filled++;
    this.combo++;
    this.bestCombo = Math.max(this.combo, this.bestCombo);
    this.score += 100 + Math.min(5, Math.floor(this.combo / 5)) * 20;
    this.events.push({ type: 'catch', x: drop.x, y: drop.y, combo: this.combo });
  }

  spill(drop) {
    this.lost++;
    this.combo = 0;
    if (drop.serial % 3 === 0) this.events.push({ type: 'spill', x: drop.x, y: Math.min(drop.y, FIELD.bottom) });
  }

  finish(result) {
    this.phase = result;
    if (result === 'win') {
      this.stars = 1 + Number(this.ink <= this.level.ink * 0.94) + Number(this.lost <= 5);
      this.score += this.stars * 500;
    }
    this.events.push({ type: result });
  }

  drainEvents() {
    return this.events.splice(0);
  }
}
