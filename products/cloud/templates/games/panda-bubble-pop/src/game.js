import { FIELD as F, LEVELS, PALETTE } from './config.js';

const id = (row, col) => row * F.cols + col;
const limit = (value, min, max) => Math.max(min, Math.min(max, value));
const slots = row => F.cols - (row % 2);
const valid = (row, col) => row >= 0 && col >= 0 && col < slots(row);
const from = (row, col, color, cub = false) => ({
  row, col, color, cub,
  x: F.left + (col + (row % 2) / 2) * F.gap,
  y: F.top + row * F.rowGap,
});

function neighbors({ row, col }) {
  const offset = (row % 2) - 1;
  return [[row, col - 1], [row, col + 1], [row - 1, col + offset],
    [row - 1, col + offset + 1], [row + 1, col + offset], [row + 1, col + offset + 1]]
    .filter(([r, c]) => valid(r, c));
}

function flood(board, seeds, accepts) {
  const found = new Set(seeds);
  const stack = [...seeds];
  while (stack.length) {
    const bubble = board.get(stack.pop());
    for (const [row, col] of neighbors(bubble)) {
      const next = id(row, col);
      const cell = board.get(next);
      if (cell && accepts(cell) && !found.has(next)) {
        found.add(next);
        stack.push(next);
      }
    }
  }
  return found;
}

export const angleTo = (x, y) => limit(
  Math.atan2(x - F.shooterX, Math.max(12, F.shooterY - y)), -F.maxAngle, F.maxAngle,
);

export function trace(board, angle) {
  let x = F.shooterX;
  let y = F.shooterY;
  let vx = Math.sin(angle);
  const vy = -Math.cos(angle);
  const segments = [];
  let hit = null;
  while (y > F.top + 0.0001) {
    const roof = (F.top - y) / vy;
    const wall = vx === 0 ? Infinity : ((vx > 0 ? F.right : F.left) - x) / vx;
    let distance = Math.min(roof, wall);
    for (const bubble of board.values()) {
      const dx = bubble.x - x;
      const dy = bubble.y - y;
      const dot = dx * vx + dy * vy;
      const reach = (F.radius * 2) ** 2 - (dx * dx + dy * dy - dot * dot);
      if (dot > 0 && reach >= 0) {
        const contact = dot - Math.sqrt(reach);
        if (contact >= -0.0001 && contact < distance) {
          distance = Math.max(0, contact);
          hit = bubble;
        }
      }
    }
    const bounce = !hit && wall < roof;
    const toX = x + vx * distance;
    const toY = y + vy * distance;
    segments.push({ x, y, toX, toY, distance, bounce });
    x = toX;
    y = toY;
    if (!bounce) break;
    vx = -vx;
  }
  const choices = hit ? neighbors(hit) : Array.from({ length: F.cols }, (_, col) => [0, col]);
  let cell = null;
  let closest = Infinity;
  for (const [row, col] of choices) {
    if (board.has(id(row, col))) continue;
    const candidate = from(row, col);
    const distance = (candidate.x - x) ** 2 + (candidate.y - y) ** 2;
    if (distance < closest) {
      cell = candidate;
      closest = distance;
    }
  }
  return { segments, hit, cell };
}

export class BubbleGame {
  constructor() {
    this.phase = 'title';
    this.level = 0;
    this.tick = 0;
    this.score = 0;
    this.events = [];
    this.board = new Map();
    this.angle = 0;
    this.shots = this.rescued = this.cubs = this.combo = this.fired = 0;
  }

  start(level = this.level) {
    this.level = limit(Math.trunc(level), 0, LEVELS.length - 1);
    const stage = LEVELS[this.level];
    this.board.clear();
    this.cubs = 0;
    stage.rows.forEach((line, row) => [...line].forEach((symbol, col) => {
      const color = symbol.toLowerCase();
      if (!PALETTE[color]) return;
      const cub = symbol !== color;
      this.board.set(id(row, col), from(row, col, color, cub));
      this.cubs += Number(cub);
    }));
    this.shots = stage.shots;
    this.rescued = this.score = this.combo = this.fired = 0;
    this.angle = 0;
    this.aiming = false;
    this.projectile = null;
    this.sequence = 0;
    this.events.length = 0;
    this.swapped = false;
    this.current = this.drawColor();
    this.next = this.drawColor();
    this.phase = 'playing';
    this.events.push({ type: 'start' });
  }

  drawColor() {
    const available = new Set([...this.board.values()].map(bubble => bubble.color));
    const opening = LEVELS[this.level].opening;
    const turn = this.sequence++;
    if (available.has(opening[turn])) return opening[turn];
    const exposed = new Set();
    for (let index = -12; index <= 12; index++) {
      const hit = trace(this.board, index * F.maxAngle / 12).hit;
      if (hit) exposed.add(hit.color);
    }
    const choices = [...(exposed.size ? exposed : available)];
    return choices[(turn + this.level) % choices.length] ?? 'm';
  }

  aim(angle) {
    if (this.phase !== 'playing' || this.projectile || !Number.isFinite(angle)) return false;
    this.angle = limit(angle, -F.maxAngle, F.maxAngle);
    this.aiming = true;
    return true;
  }

  shoot(angle = this.angle) {
    if (!this.aim(angle)) return false;
    this.aiming = false;
    const path = trace(this.board, this.angle);
    this.projectile = { ...path, x: F.shooterX, y: F.shooterY, color: this.current, part: 0, traveled: 0 };
    this.shots--;
    this.fired++;
    this.events.push({ type: 'shoot', x: F.shooterX, y: F.shooterY, color: this.current });
    return true;
  }

  swap() {
    if (this.phase !== 'playing' || this.projectile || this.swapped || this.current === this.next) return false;
    [this.current, this.next] = [this.next, this.current];
    this.swapped = true;
    this.events.push({ type: 'swap' });
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0 || !Number.isFinite(dt)) return;
    this.tick++;
    const shot = this.projectile;
    if (!shot) return;
    let movement = dt * F.speed;
    while (shot.part < shot.segments.length) {
      const segment = shot.segments[shot.part];
      const remaining = segment.distance - shot.traveled;
      if (movement < remaining) {
        shot.traveled += movement;
        const fraction = shot.traveled / segment.distance;
        shot.x = segment.x + (segment.toX - segment.x) * fraction;
        shot.y = segment.y + (segment.toY - segment.y) * fraction;
        return;
      }
      movement -= remaining;
      shot.traveled = 0;
      shot.part++;
      if (segment.bounce) this.events.push({ type: 'bounce', x: segment.toX, y: segment.toY, color: shot.color });
    }
    this.projectile = null;
    this.settle(shot.cell, shot.color);
  }

  settle(cell, color) {
    if (!cell) {
      this.finish('gameover', 'The grove is full.');
      return;
    }
    const placed = { ...cell, color };
    const root = id(cell.row, cell.col);
    this.board.set(root, placed);
    const match = flood(this.board, [root], bubble => bubble.color === color);
    if (match.size >= 3) {
      this.combo++;
      const popped = [...match].map(index => this.board.get(index));
      for (const index of match) this.board.delete(index);
      const anchors = [...this.board].filter(([, bubble]) => bubble.row === 0).map(([index]) => index);
      const attached = flood(this.board, anchors, () => true);
      const dropped = [];
      for (const [index, bubble] of this.board) {
        if (!attached.has(index)) {
          dropped.push(bubble);
          this.board.delete(index);
        }
      }
      const rescued = [...popped, ...dropped].filter(bubble => bubble.cub);
      const points = (popped.length * 50 + dropped.length * 100) * this.combo + rescued.length * 500;
      this.rescued += rescued.length;
      this.score += points;
      this.events.push({ type: 'pop', ...placed, popped, dropped, rescued, combo: this.combo, points });
    } else {
      this.combo = 0;
      this.events.push({ type: 'land', ...placed });
    }
    if (this.rescued === this.cubs) {
      this.finish('victory');
      return;
    }
    if ([...this.board.values()].some(bubble => bubble.y + F.radius >= F.danger)) {
      this.finish('gameover', 'The bubbles crossed the rope.');
      return;
    }
    if (this.shots === 0) {
      this.finish('gameover', 'You ran out of shots.');
      return;
    }
    this.current = [...this.board.values()].some(bubble => bubble.color === this.next) ? this.next : this.drawColor();
    this.next = this.drawColor();
    this.swapped = false;
  }

  finish(phase, reason = '') {
    this.phase = phase;
    this.reason = reason;
    this.aiming = false;
    this.events.push({ type: phase });
  }
}
