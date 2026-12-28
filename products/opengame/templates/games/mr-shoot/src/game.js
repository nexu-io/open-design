import { FIELD, LEVELS, MODES, PULSE } from './config.js';

const EPSILON = 0.0001;
const TAU = Math.PI * 2;
const MAX_SCORE_COMBO = 5;

export function makeBoard(level) {
  const { start: [x, y], walls, targets } = LEVELS[level];
  return {
    x, y, walls,
    targets: targets.map(([tx, ty, bank = 0], id) => ({
      id, x: tx, y: ty, bank, radius: 19 + bank, active: true,
    })),
  };
}

function wallContact(x, y, dx, dy, [wx, wy, width, height]) {
  const r = PULSE.radius;
  const minX = wx - r;
  const maxX = wx + width + r;
  const minY = wy - r;
  const maxY = wy + height + r;
  if ((!dx && (x < minX || x > maxX)) || (!dy && (y < minY || y > maxY))) return null;
  const xEntry = dx ? ((dx > 0 ? minX : maxX) - x) / dx : -Infinity;
  const yEntry = dy ? ((dy > 0 ? minY : maxY) - y) / dy : -Infinity;
  const xExit = dx ? ((dx > 0 ? maxX : minX) - x) / dx : Infinity;
  const yExit = dy ? ((dy > 0 ? maxY : minY) - y) / dy : Infinity;
  const length = Math.max(xEntry, yEntry);
  if (length < -EPSILON || length > Math.min(xExit, yExit)) return null;
  return { length: Math.max(0, length), flipX: xEntry >= yEntry - EPSILON, flipY: yEntry >= xEntry - EPSILON };
}

function surface(board, x, y, dx, dy) {
  const r = PULSE.radius;
  const railX = dx ? ((dx > 0 ? FIELD.right - r : FIELD.left + r) - x) / dx : Infinity;
  const railY = dy ? ((dy > 0 ? FIELD.bottom - r : FIELD.top + r) - y) / dy : Infinity;
  let first = {
    length: Math.min(railX, railY), flipX: railX <= railY + EPSILON, flipY: railY <= railX + EPSILON,
  };
  for (const wall of board.walls) {
    const contact = wallContact(x, y, dx, dy, wall);
    if (contact && contact.length < first.length) first = contact;
  }
  return first;
}

function targetContact(x, y, dx, dy, target) {
  const ox = target.x - x;
  const oy = target.y - y;
  const projection = ox * dx + oy * dy;
  const radius = target.radius + PULSE.radius;
  const discriminant = radius * radius - (ox * ox + oy * oy - projection * projection);
  if (discriminant < 0) return Infinity;
  const half = Math.sqrt(discriminant);
  return projection + half < 0 ? Infinity : Math.max(0, projection - half);
}

// The live pulse and the sight use the same traced path, so the preview matches play.
export function traceShot(board, angle) {
  let dx = Math.cos(angle);
  let dy = Math.sin(angle);
  let x = board.x + dx * PULSE.muzzle;
  let y = board.y + dy * PULSE.muzzle;
  let distance = 0;
  const segments = [];
  const events = [];
  const hitIds = new Set();

  for (let banks = 0; banks <= PULSE.maxBounces && distance < PULSE.reach; banks++) {
    const contact = surface(board, x, y, dx, dy);
    const length = Math.min(contact.length, PULSE.reach - distance);
    const contacts = [];
    for (const target of board.targets) {
      if (!target.active || hitIds.has(target.id)) continue;
      const local = targetContact(x, y, dx, dy, target);
      if (local <= length) contacts.push({ target, local });
    }
    contacts.sort((a, b) => a.local - b.local);
    for (const { target, local } of contacts) {
      const kind = banks >= target.bank ? 'hit' : 'blocked';
      events.push({ kind, target, x: x + dx * local, y: y + dy * local, distance: distance + local, banks });
      if (kind === 'hit') hitIds.add(target.id);
    }
    segments.push({ x, y, dx, dy, from: distance, to: distance + length, banks });
    x += dx * length;
    y += dy * length;
    distance += length;

    if (length === contact.length && banks < PULSE.maxBounces) {
      events.push({ kind: 'bounce', x, y, distance, banks: banks + 1 });
      if (contact.flipX) dx *= -1;
      if (contact.flipY) dy *= -1;
    }
  }
  return { segments, events, distance, hitIds };
}

export function pulsePoint(path, distance) {
  const segment = path.segments.find(({ to }) => distance <= to) ?? path.segments.at(-1);
  const local = Math.max(0, Math.min(distance, segment.to) - segment.from);
  return { x: segment.x + segment.dx * local, y: segment.y + segment.dy * local };
}

export class RelayGame {
  constructor() {
    this.phase = 'title';
    this.level = 0;
    this.mode = 'guided';
    this.tick = 0;
    this.events = [];
    this.load(0, 0);
  }

  load(level, score) {
    this.level = level;
    this.baseScore = score;
    this.score = score;
    this.board = makeBoard(level);
    this.angle = LEVELS[level].angle;
    this.ammo = LEVELS[level].shots;
    this.remaining = this.board.targets.length;
    this.combo = 0;
    this.pulse = null;
    this.settle = 0;
    this.events.length = 0;
  }

  select(level) {
    if (this.phase !== 'title' || !Number.isInteger(level) || !LEVELS[level]) return false;
    this.load(level, 0);
    return true;
  }

  setMode(mode) {
    if (this.phase !== 'title' || !Object.hasOwn(MODES, mode)) return false;
    this.mode = mode;
    return true;
  }

  start() {
    this.load(this.level, 0);
    this.phase = 'playing';
    return true;
  }

  restart() {
    this.load(this.level, this.baseScore);
    this.phase = 'playing';
    return true;
  }

  title() {
    this.load(this.level, 0);
    this.phase = 'title';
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

  next() {
    if (this.phase !== 'victory' || this.level + 1 >= LEVELS.length) return false;
    this.load(this.level + 1, this.score);
    this.phase = 'playing';
    return true;
  }

  setAngle(angle) {
    if (this.phase !== 'playing' || !Number.isFinite(angle)) return false;
    this.angle = angle % TAU;
    return true;
  }

  aimAt(x, y) {
    const dx = x - this.board.x;
    const dy = y - this.board.y;
    return Number.isFinite(dx) && Number.isFinite(dy) && Math.hypot(dx, dy) > 3
      && this.setAngle(Math.atan2(dy, dx));
  }

  fire() {
    if (this.phase !== 'playing' || this.pulse || this.settle > 0 || this.ammo < 1) return false;
    const path = traceShot(this.board, this.angle);
    this.ammo--;
    this.combo = 0;
    this.pulse = { path, distance: 0, nextEvent: 0 };
    this.events.push({ kind: 'launch', ...pulsePoint(path, 0), angle: this.angle });
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.tick++;
    if (this.settle > 0) {
      this.settle -= dt;
      if (this.settle <= 0) this.finish();
    }
    if (!this.pulse) return;

    const pulse = this.pulse;
    pulse.distance = Math.min(pulse.path.distance, pulse.distance + dt * PULSE.speed);
    while (pulse.path.events[pulse.nextEvent]?.distance <= pulse.distance) {
      const event = pulse.path.events[pulse.nextEvent++];
      if (event.kind === 'hit') {
        event.target.active = false;
        this.remaining--;
        this.combo++;
        event.combo = this.combo;
        event.points = 100 + 35 * event.banks + 65 * Math.min(this.combo - 1, MAX_SCORE_COMBO);
        this.score += event.points;
      }
      this.events.push(event);
      if (!this.remaining) break;
    }
    if (!this.remaining || pulse.distance >= pulse.path.distance) {
      this.pulse = null;
      this.settle = !this.remaining || !this.ammo ? 0.39 : 0;
    }
  }

  finish() {
    this.phase = this.remaining ? 'gameover' : 'victory';
    if (!this.remaining) this.score += this.ammo * 125;
    this.events.push({ kind: this.remaining ? 'loss' : 'win' });
  }
}
