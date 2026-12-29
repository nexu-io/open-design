import { CRYSTALS, FIELD, STAGES } from './config.js';

const { columns, pitch, rowHeight, radius, width, launcherX, launcherY } = FIELD;
const leftWall = (width - columns * pitch) / 2 + pitch / 2;
const rightWall = width - leftWall;
const slot = (row, col) => row * columns + col;
const rowWidth = row => columns - (row % 2);
const valid = (row, col) => row >= 0 && col >= 0 && col < rowWidth(row);

export function center(row, col, drops = 0) {
  return { x: leftWall + pitch * (col + (row % 2) / 2), y: FIELD.ceiling + rowHeight * (row + drops) };
}

function neighbors({ row, col }) {
  const offset = row % 2 ? 1 : -1;
  return [
    [row, col - 1], [row, col + 1],
    [row - 1, col], [row - 1, col + offset],
    [row + 1, col], [row + 1, col + offset],
  ].filter(([r, c]) => valid(r, c));
}

function flood(board, roots, accepts) {
  const visited = new Set(roots.map(cell => slot(cell.row, cell.col)));
  const cells = [...roots];
  for (const cell of cells) {
    for (const [row, col] of neighbors(cell)) {
      const id = slot(row, col);
      const next = board.get(id);
      if (next && !visited.has(id) && accepts(next)) {
        visited.add(id);
        cells.push(next);
      }
    }
  }
  return visited;
}

function landing(board, hit, x, y, drops) {
  const candidates = hit
    ? neighbors(hit)
    : Array.from({ length: columns }, (_, col) => [0, col]);
  let nearest = null;
  let distance = Infinity;
  for (const [row, col] of candidates) {
    if (board.has(slot(row, col))) continue;
    const point = center(row, col, drops);
    const gap = Math.hypot(point.x - x, point.y - y);
    if (gap < distance) {
      distance = gap;
      nearest = { row, col, ...point };
    }
  }
  return nearest;
}

export function trace(board, drops, angle) {
  const points = [{ x: launcherX, y: launcherY, distance: 0 }];
  const ceiling = FIELD.ceiling + drops * rowHeight;
  const cells = [...board.values()].map(cell => ({ ...cell, ...center(cell.row, cell.col, drops) }));
  const diameterSquared = (2 * radius) ** 2;
  let vx = Math.sin(angle);
  const vy = -Math.cos(angle);

  // Ray-circle intersections keep the preview and projectile on the same path.
  while (true) {
    const origin = points.at(-1);
    const wall = vx > 0 ? rightWall : leftWall;
    const toWall = vx ? (wall - origin.x) / vx : Infinity;
    const toCeiling = (ceiling - origin.y) / vy;
    let distance = Math.min(toWall, toCeiling);
    let hit = null;
    for (const cell of cells) {
      const dx = cell.x - origin.x;
      const dy = cell.y - origin.y;
      const along = dx * vx + dy * vy;
      if (along <= 0) continue;
      const overlap = diameterSquared - (dx * dx + dy * dy - along * along);
      if (overlap < 0) continue;
      const contact = Math.max(0, along - Math.sqrt(overlap));
      if (contact > distance) continue;
      hit = cell;
      distance = contact;
    }
    const end = { x: origin.x + distance * vx, y: origin.y + distance * vy, distance: origin.distance + distance };
    points.push(end);
    if (hit || toCeiling <= toWall) {
      return { points, target: landing(board, hit, end.x, end.y, drops), length: end.distance };
    }
    end.x = wall;
    vx = -vx;
  }
}

export function pointAlong(points, distance) {
  const end = points.at(-1);
  const index = points.findIndex(point => point.distance > distance);
  if (index < 1) return end;
  const a = points[index - 1];
  const b = points[index];
  const fraction = (distance - a.distance) / (b.distance - a.distance);
  return { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction };
}

export class Game {
  constructor(emit = () => {}) {
    this.emit = emit;
    this.tick = 0;
    this.load(0, 'title');
  }

  load(level, phase = 'playing') {
    this.level = level;
    this.phase = phase;
    const stage = STAGES[level];
    this.board = new Map();
    stage.rows.forEach((line, row) => [...line].forEach((color, col) => {
      if (color !== '.') this.board.set(slot(row, col), { row, col, color });
    }));
    this.opening = [...stage.opening];
    this.drawIndex = level * 13;
    this.score = this.shots = this.popped = this.banks = this.combo = this.drops = 0;
    this.misses = stage.misses;
    this.shot = null;
    this.angle = 0;
    this.aiming = false;
    this.current = this.draw();
    this.next = this.draw();
  }

  draw() {
    const colors = [...new Set([...this.board.values()].map(cell => cell.color))].sort();
    if (!colors.length) return null;
    while (this.opening.length) {
      const color = this.opening.shift();
      if (colors.includes(color)) return color;
    }
    const color = colors[this.drawIndex % colors.length];
    this.drawIndex++;
    return color;
  }

  aim(x, y) {
    if (this.phase !== 'playing' || this.shot || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    this.angle = Math.max(-FIELD.maxAngle, Math.min(FIELD.maxAngle, Math.atan2(x - launcherX, Math.max(10, launcherY - y))));
    this.aiming = true;
    return true;
  }

  fire() {
    if (this.phase !== 'playing' || this.shot || !this.current) return false;
    const route = trace(this.board, this.drops, this.angle);
    this.shot = { ...route, distance: 0, segment: 1, color: this.current };
    this.aiming = false;
    this.shots++;
    this.emit('launch', { color: this.current });
    return true;
  }

  swap() {
    if (this.phase !== 'playing' || this.shot || !this.next) return false;
    [this.current, this.next] = [this.next, this.current];
    this.emit('swap', { color: this.current });
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (!this.shot) return;
    const shot = this.shot;
    shot.distance += FIELD.speed * dt;
    while (shot.segment < shot.points.length - 1 && shot.distance >= shot.points[shot.segment].distance) {
      this.emit('bounce', shot.points[shot.segment++]);
      this.banks++;
    }
    if (shot.distance >= shot.length) this.settle(shot);
  }

  settle({ target, color, points }) {
    this.shot = null;
    if (!target) {
      this.finish('gameover');
      return;
    }
    const { row, col, x, y } = target;
    const cell = { row, col, color };
    this.board.set(slot(row, col), cell);
    const match = flood(this.board, [cell], next => next.color === color);

    if (match.size >= FIELD.matchSize) {
      const popped = [...match].map(id => this.board.get(id));
      for (const id of match) this.board.delete(id);
      const supported = flood(this.board, [...this.board.values()].filter(item => item.row === 0), () => true);
      const fallen = [];
      for (const [id, item] of this.board) {
        if (!supported.has(id)) {
          fallen.push(item);
          this.board.delete(id);
        }
      }
      this.combo++;
      this.popped += popped.length + fallen.length;
      const banked = points.length > 2;
      const score = (popped.length * 100 + fallen.length * 160) * this.combo + (banked ? 150 : 0);
      this.score += score;
      this.emit('pop', { popped, fallen, x, y, color, score, banked, combo: this.combo, drops: this.drops });
    } else {
      this.combo = 0;
      this.misses--;
      this.emit('stick', { x, y, color });
      if (this.misses === 0) {
        this.drops++;
        this.misses = STAGES[this.level].misses;
        this.emit('drop', {});
      }
    }

    if (!this.board.size) {
      this.finish('victory');
    } else if ([...this.board.values()].some(item => center(item.row, item.col, this.drops).y + radius >= FIELD.danger)) {
      this.finish('gameover');
    } else {
      this.current = [...this.board.values()].some(item => item.color === this.next) ? this.next : this.draw();
      this.next = this.draw();
    }
  }

  finish(phase) {
    this.phase = phase;
    this.emit(phase, {});
  }
}

export function runSelfTests() {
  const checks = {
    'Ten anchored stage layouts': () => STAGES.length === 10 && STAGES.every((stage, level) => {
      const test = new Game();
      test.load(level);
      const roots = [...test.board.values()].filter(cell => cell.row === 0);
      return test.board.size > 0 && flood(test.board, roots, () => true).size === test.board.size &&
        stage.rows.every((line, row) => line.length === rowWidth(row) && [...line].every(color => color === '.' || CRYSTALS[color]));
    }),
    'Bank route reflects inward': () => {
      const { points, target } = trace(new Map(), 0, FIELD.maxAngle);
      return points.length >= 3 && points[1].x === rightWall && points[2].x < rightWall && target.row === 0;
    },
    'Collisions land in an open adjacent cell': () => {
      const board = new Map([[4, { row: 0, col: 4, color: 'A' }]]);
      const { target } = trace(board, 0, 0);
      return target.row === 1 && neighbors(board.get(4)).some(([r, c]) => r === target.row && c === target.col);
    },
    'A match drops unsupported crystals and awards a win': () => {
      const test = new Game();
      test.load(0);
      const board = [{ row: 0, col: 4, color: 'A' }, { row: 1, col: 4, color: 'A' }, { row: 2, col: 5, color: 'B' }];
      test.board = new Map(board.map(cell => [slot(cell.row, cell.col), cell]));
      test.settle({ target: centerTarget(1, 3), color: 'A', points: [{}, {}] });
      return test.phase === 'victory' && test.popped === 4 && test.score === 460;
    },
    'A missed shot can lower the ceiling and end the round': () => {
      const test = new Game();
      test.load(0);
      test.misses = 1;
      test.drops = 9;
      test.settle({ target: centerTarget(1, 0), color: 'D', points: [{}, {}] });
      return test.drops === 10 && test.phase === 'gameover';
    },
    'Simulation tick freezes outside play': () => {
      const test = new Game();
      test.update(1 / 60);
      test.load(0);
      test.update(1 / 60);
      test.phase = 'paused';
      test.update(1 / 60);
      return test.tick === 1;
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? name : 'Unexpected simulation result' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}

function centerTarget(row, col) {
  return { row, col, ...center(row, col) };
}
