import { FIELD as F, PALETTE, STAGES } from './config.js';

const hitRadius = 2 * F.radius - 0.25;
const wallLeft = F.firstX;
const wallRight = F.firstX + (F.columns - 1) * 2 * F.radius;
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const slot = (row, col) => row * F.columns + col;

export function center(row, col, offset = 0) {
  return {
    x: F.firstX + (2 * col + row % 2) * F.radius,
    y: F.firstY + row * F.rowPitch + offset,
  };
}

function neighbors(row, col) {
  const diagonal = col + (row % 2 ? 1 : -1);
  return [[row, col - 1], [row, col + 1], [row - 1, col], [row - 1, diagonal],
    [row + 1, col], [row + 1, diagonal]]
    .filter(([r, c]) => r >= 0 && c >= 0 && c < F.columns - r % 2);
}

function connected(seeds, board, color) {
  const seen = new Set(seeds);
  const queue = [...seen];
  for (const id of queue) {
    const { row, col } = board.get(id);
    for (const [r, c] of neighbors(row, col)) {
      const next = slot(r, c);
      const bubble = board.get(next);
      if (bubble && !seen.has(next) && (color === undefined || bubble.color === color)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

export class Game {
  constructor() {
    this.tick = 0;
    this.load(0, 'ready');
  }

  load(index, phase = 'playing', score = 0) {
    const stage = STAGES[index];
    this.index = index;
    this.phase = phase;
    this.score = score;
    this.shots = 0;
    this.popped = 0;
    this.dropped = 0;
    this.combo = 0;
    this.lowerings = 0;
    this.offset = 0;
    this.misses = stage.misses;
    this.angle = 0;
    this.projectile = null;
    this.colorCursor = 0;
    this.events = [];
    this.board = new Map();
    stage.rows.forEach((line, row) => [...line].forEach((color, col) => {
      if (color !== '.') this.board.set(slot(row, col), { row, col, color });
    }));
    this.current = this.chooseColor();
    this.next = this.chooseColor(this.current);
  }

  chooseColor(avoid) {
    const candidates = new Map();
    for (const { row, col, color } of this.board.values()) {
      const exposed = neighbors(row, col).some(([r, c]) => r > row && !this.board.has(slot(r, c)));
      if (exposed) candidates.set(color, Math.max(candidates.get(color) ?? 0, row));
    }
    const colors = [...candidates].sort((a, b) => b[1] - a[1]).map(([color]) => color);
    const alternatives = colors.filter(color => color !== avoid);
    const pool = alternatives.length ? alternatives : colors;
    if (!pool.length) return null;
    return pool[(this.colorCursor++ % (pool.length * 2)) >> 1];
  }

  setAngle(angle) {
    if (this.phase === 'playing' && Number.isFinite(angle)) {
      this.angle = clamp(angle, -F.aimLimit, F.aimLimit);
    }
  }

  aimAt(x, y) {
    if (Number.isFinite(x) && Number.isFinite(y)) {
      this.setAngle(Math.atan2(x - F.cannonX, Math.max(1, F.cannonY - y)));
    }
  }

  launchVector() {
    const dx = Math.sin(this.angle);
    const dy = -Math.cos(this.angle);
    return { x: F.cannonX + dx * F.muzzle, y: F.cannonY + dy * F.muzzle, dx, dy };
  }

  fire() {
    if (this.phase !== 'playing' || this.projectile || !this.current) return false;
    this.projectile = { ...this.launchVector(), color: this.current };
    this.shots++;
    this.events.push({ type: 'fire' });
    return true;
  }

  swap() {
    if (this.phase !== 'playing' || this.projectile || !this.next || this.current === this.next) return false;
    [this.current, this.next] = [this.next, this.current];
    this.events.push({ type: 'swap' });
    return true;
  }

  // Find the first surface along this leg, including at speeds that cross a whole bubble in one frame.
  cast({ x, y, dx, dy }, maxDistance) {
    let distance = maxDistance;
    let surface = null;
    const wall = dx > 0 ? wallRight : wallLeft;
    const wallDistance = dx ? (wall - x) / dx : Infinity;
    if (wallDistance <= distance) {
      distance = Math.max(0, wallDistance);
      surface = 'wall';
    }
    const roofDistance = (F.firstY + this.offset - y) / dy;
    if (roofDistance <= distance) {
      distance = Math.max(0, roofDistance);
      surface = 'roof';
    }
    for (const bubble of this.board.values()) {
      const p = center(bubble.row, bubble.col, this.offset);
      const ox = p.x - x;
      const oy = p.y - y;
      const along = ox * dx + oy * dy;
      if (along <= 0 || along - hitRadius > distance) continue;
      const chord = hitRadius ** 2 - (ox ** 2 + oy ** 2 - along ** 2);
      if (chord <= 0) continue;
      const hit = Math.max(0, along - Math.sqrt(chord));
      if (hit < distance) {
        distance = hit;
        surface = bubble;
      }
    }
    return { distance, surface, x: x + dx * distance, y: y + dy * distance };
  }

  landing(x, y, surface) {
    const choices = surface === 'roof'
      ? Array.from({ length: F.columns }, (_, col) => [0, col])
      : neighbors(surface.row, surface.col);
    let best = null;
    let distance = Infinity;
    for (const [row, col] of choices) {
      if (this.board.has(slot(row, col))) continue;
      const p = center(row, col, this.offset);
      const squared = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (squared >= distance) continue;
      distance = squared;
      best = { row, col, ...p };
    }
    return best;
  }

  trace() {
    const ray = this.launchVector();
    const points = [{ x: ray.x, y: ray.y }];
    for (let leg = 0; leg < 8; leg++) {
      const hit = this.cast(ray, 3000);
      points.push(hit);
      if (hit.surface !== 'wall') {
        return { points, landing: hit.surface ? this.landing(hit.x, hit.y, hit.surface) : null };
      }
      ray.x = hit.x;
      ray.y = hit.y;
      ray.dx *= -1;
    }
    return { points, landing: null };
  }

  advance(dt, turn = 0) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (turn) this.setAngle(this.angle + turn * F.turnSpeed * dt);
    const shot = this.projectile;
    if (!shot) return;
    let remaining = F.shotSpeed * dt;
    while (remaining > 0) {
      const hit = this.cast(shot, remaining);
      shot.x = hit.x;
      shot.y = hit.y;
      remaining -= hit.distance;
      if (!hit.surface) return;
      if (hit.surface === 'wall') {
        shot.dx *= -1;
        this.events.push({ type: 'bank', x: shot.x, y: shot.y, color: shot.color });
      } else {
        this.projectile = null;
        this.settle(this.landing(hit.x, hit.y, hit.surface), shot.color);
        return;
      }
    }
  }

  settle(cell, color) {
    if (!cell) {
      this.finish('loss');
      return;
    }

    const { row, col, x, y } = cell;
    const id = slot(row, col);
    this.board.set(id, { row, col, color });
    const matched = connected([id], this.board, color);
    if (matched.size >= F.match) {
      this.combo++;
      this.popped += matched.size;
      const burst = this.remove(matched);
      const anchors = [...this.board.keys()].filter(key => this.board.get(key).row === 0);
      const supported = connected(anchors, this.board);
      const floating = [...this.board.keys()].filter(key => !supported.has(key));
      const falling = this.remove(floating);
      this.dropped += falling.length;
      const points = (burst.length * F.popPoints + falling.length * F.dropPoints) * this.combo;
      this.score += points;
      this.events.push({ type: 'pop', x, y, combo: this.combo, points, burst, falling });
    } else {
      this.combo = 0;
      this.events.push({ type: 'stick', x, y, color });
      this.misses--;
      if (this.misses === 0) {
        this.misses = STAGES[this.index].misses;
        this.offset += F.rowPitch;
        this.lowerings++;
        this.events.push({ type: 'lower' });
      }
    }
    if (!this.board.size) this.finish('win');
    else if ([...this.board.values()].some(bubble => center(bubble.row, bubble.col, this.offset).y + F.radius >= F.floor)) {
      this.finish('loss');
    } else {
      const active = [...this.board.values()].some(bubble => bubble.color === this.next);
      this.current = active ? this.next : this.chooseColor();
      this.next = this.chooseColor(this.current);
    }
  }

  remove(ids) {
    return [...ids].map(id => {
      const { row, col, color } = this.board.get(id);
      this.board.delete(id);
      return { ...center(row, col, this.offset), color };
    });
  }

  finish(phase) {
    this.phase = phase;
    if (phase === 'win') this.current = this.next = null;
    this.events.push({ type: phase });
  }

  takeEvents() {
    return this.events.splice(0);
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, verify) => {
    try {
      checks[name] = { pass: Boolean(verify()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  };
  const fixture = bubbles => {
    const game = new Game();
    game.load(0);
    game.board = new Map(bubbles.map(([row, col, color]) => [slot(row, col), { row, col, color }]));
    return game;
  };
  check('stageLayouts', 'Ten valid layouts with connected starting formations.', () => STAGES.length === 10 &&
    STAGES.every((stage, index) => {
      const game = new Game();
      game.load(index);
      const anchors = [...game.board.keys()].filter(id => game.board.get(id).row === 0);
      return game.board.size > 0 && connected(anchors, game.board).size === game.board.size &&
        stage.rows.every((row, i) => row.length === F.columns - i % 2 &&
          [...row].every(color => color === '.' || Object.hasOwn(PALETTE, color)));
    }));
  check('aimAndBank', 'A banked shot attaches to its previewed slot.', () => {
    const game = fixture([[0, 4, 'R']]);
    game.setAngle(0.89);
    const { points, landing } = game.trace();
    game.fire();
    for (let i = 0; i < 180 && game.projectile; i++) game.advance(1 / 120);
    return points.some(point => point.surface === 'wall') && !!landing &&
      game.board.has(slot(landing.row, landing.col)) && game.shots === 1;
  });
  check('matchAndDrop', 'Three matches pop, unsupported bubbles fall and the score updates.', () => {
    const game = fixture([[0, 4, 'R'], [1, 4, 'R'], [2, 5, 'B'], [0, 0, 'Y']]);
    game.settle({ row: 1, col: 3, ...center(1, 3) }, 'R');
    return game.board.size === 1 && game.popped === 3 && game.dropped === 1 &&
      game.score === 3 * F.popPoints + F.dropPoints;
  });
  check('pressureAndLoss', 'A final miss lowers the rack across the floor and ends the stage.', () => {
    const game = fixture([[0, 4, 'R']]);
    game.misses = 1;
    game.offset = F.floor - F.firstY - F.radius - F.rowPitch / 2;
    game.settle({ row: 0, col: 5, ...center(0, 5, game.offset) }, 'G');
    return game.lowerings === 1 && game.phase === 'loss';
  });
  check('clearAndNext', 'Clearing the board wins and the next stage can carry forward the score.', () => {
    const game = fixture([[0, 4, 'G'], [0, 5, 'G']]);
    game.settle({ row: 1, col: 4, ...center(1, 4) }, 'G');
    const won = game.phase === 'win' && game.board.size === 0;
    game.load(1, 'playing', game.score);
    return won && game.index === 1 && game.score === 3 * F.popPoints && game.shots === 0;
  });
  check('liveTick', 'Only playing advances tick, and level loads preserve the clock.', () => {
    const game = new Game();
    game.advance(1 / 60);
    if (game.tick !== 0) return false;
    game.load(0);
    game.advance(1 / 60);
    game.phase = 'paused';
    game.advance(1 / 60);
    game.load(1);
    return game.tick === 1;
  });
  check('swapAndQueue', 'Loaded colors can be swapped, and a shot locks the queue in flight.', () => {
    const game = new Game();
    game.load(0);
    const next = game.next;
    return game.current !== next && game.swap() && game.current === next &&
      game.fire() && !game.swap() && !game.fire() && game.projectile.color === next;
  });
  return checks;
}
