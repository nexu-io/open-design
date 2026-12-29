import { BOARD, COLORS, LEVELS } from './config.js';

const { columns, spacing, rowStep, radius, top, launchY, dangerY, shotSpeed } = BOARD;
const wall = (columns - 1) * spacing / 2 + 0.025;
const idAt = (row, col) => row * columns + col;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const columnCount = (row) => columns - row % 2;

export function position(row, col, descent = 0) {
  return { x: (col + (row % 2) * 0.5 - (columns - 1) / 2) * spacing, y: top - row * rowStep - descent };
}

function neighbors(row, col) {
  const diagonal = col + (row % 2 ? 1 : -1);
  return [[row, col - 1], [row, col + 1], [row - 1, col], [row - 1, diagonal],
    [row + 1, col], [row + 1, diagonal]].filter(([r, c]) => r >= 0 && c >= 0 && c < columnCount(r));
}

function flood(board, seeds, color) {
  const seen = new Set(seeds);
  const frontier = [...seen];
  for (let index = 0; index < frontier.length; index++) {
    const orb = board.get(frontier[index]);
    for (const [row, col] of neighbors(orb.row, orb.col)) {
      const id = idAt(row, col);
      const next = board.get(id);
      if (next && !seen.has(id) && (!color || next.color === color)) {
        seen.add(id);
        frontier.push(id);
      }
    }
  }
  return seen;
}

export class Game {
  constructor(level = 0) {
    this.tick = 0;
    this.load(level, 'ready');
  }

  load(level, phase = 'playing') {
    this.level = clamp(Math.trunc(level), 0, LEVELS.length - 1);
    this.stage = LEVELS[this.level];
    this.phase = phase;
    this.orbs = new Map();
    this.events = [];
    this.shot = null;
    this.angle = 0;
    this.descent = 0;
    this.score = 0;
    this.combo = 0;
    this.shotsLeft = this.stage.shots;
    this.misses = 0;
    this.popped = 0;
    this.placed = 0;
    this.sequence = 0;
    this.stage.rows.forEach((line, row) => [...line].forEach((color, col) => {
      if (COLORS[color]) this.orbs.set(idAt(row, col), { row, col, color });
    }));
    this.current = this.drawColor();
    this.next = this.drawColor();
  }

  drawColor(available = new Set([...this.orbs.values()].map(({ color }) => color))) {
    if (!available.size) return null;
    const open = this.stage.opening;
    while (this.sequence < open.length) {
      const color = open[this.sequence++];
      if (available.has(color)) return color;
    }
    const choices = [...available].sort();
    const index = this.sequence++ - open.length;
    return choices[index % choices.length];
  }

  aim(angle) {
    if (this.phase !== 'playing' || this.shot || !Number.isFinite(angle)) return false;
    this.angle = clamp(angle, -BOARD.maxAngle, BOARD.maxAngle);
    return true;
  }

  fire(angle = this.angle) {
    if (!this.current || !this.shotsLeft || !this.aim(angle)) return false;
    this.shot = {
      x: 0, y: launchY, vx: Math.sin(this.angle) * shotSpeed,
      vy: Math.cos(this.angle) * shotSpeed, color: this.current,
    };
    this.shotsLeft--;
    this.events.push({ type: 'launch', color: this.current });
    return true;
  }

  advance(projectile, dt) {
    projectile.x += projectile.vx * dt;
    projectile.y += projectile.vy * dt;
    if (Math.abs(projectile.x) > wall) {
      const side = Math.sign(projectile.x);
      projectile.x = 2 * wall * side - projectile.x;
      projectile.vx *= -1;
      return { bank: true };
    }
    return { bank: false };
  }

  contact(projectile) {
    const ceiling = projectile.y >= top - this.descent;
    let hit = null;
    let distance = (2 * radius) ** 2;
    for (const orb of this.orbs.values()) {
      const { x, y } = position(orb.row, orb.col, this.descent);
      const delta = (x - projectile.x) ** 2 + (y - projectile.y) ** 2;
      if (delta <= distance) {
        hit = orb;
        distance = delta;
      }
    }
    return { hit, ceiling };
  }

  socket(projectile, hit, ceiling) {
    const options = ceiling ? Array.from({ length: columns }, (_, col) => [0, col]) : [];
    if (hit) options.push(...neighbors(hit.row, hit.col));
    let best = null;
    let distance = Infinity;
    for (const [row, col] of options) {
      if (this.orbs.has(idAt(row, col))) continue;
      const { x, y } = position(row, col, this.descent);
      const delta = (x - projectile.x) ** 2 + (y - projectile.y) ** 2;
      if (delta < distance) {
        best = { row, col };
        distance = delta;
      }
    }
    return best;
  }

  trace() {
    if (this.shot || this.phase !== 'playing') return [];
    const dot = { x: 0, y: launchY, vx: Math.sin(this.angle) * shotSpeed, vy: Math.cos(this.angle) * shotSpeed };
    const points = [];
    for (let step = 1; step <= 340; step++) {
      this.advance(dot, 1 / 180);
      const { hit, ceiling } = this.contact(dot);
      if (hit || ceiling) {
        points.push({ ...dot, target: true });
        break;
      }
      if (step % 4 === 0) points.push({ ...dot, target: false });
    }
    return points;
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    if (!this.shot) return;
    const substeps = Math.ceil(dt * 180);
    for (let step = 0; step < substeps; step++) {
      if (this.advance(this.shot, dt / substeps).bank) this.events.push({ type: 'bank' });
      const { hit, ceiling } = this.contact(this.shot);
      if (hit || ceiling) {
        this.land(this.socket(this.shot, hit, ceiling));
        break;
      }
    }
  }

  land(cell) {
    const color = this.shot.color;
    this.shot = null;
    if (!cell) {
      this.phase = 'loss';
      return;
    }
    const { row, col } = cell;
    const id = idAt(row, col);
    this.orbs.set(id, { row, col, color });
    this.placed++;
    const impact = position(row, col, this.descent);
    const match = flood(this.orbs, [id], color);
    if (match.size >= BOARD.matchSize) {
      this.combo++;
      const popped = this.remove(match);
      const roots = [...this.orbs].filter(([, orb]) => orb.row === 0).map(([anchor]) => anchor);
      const anchored = flood(this.orbs, roots);
      const dropped = this.remove([...this.orbs.keys()].filter((key) => !anchored.has(key)));
      const points = (popped.length * 100 + dropped.length * 150) * this.combo;
      this.score += points;
      this.popped += popped.length + dropped.length;
      this.events.push({ type: 'pop', ...impact, color, popped, dropped, points, combo: this.combo });
    } else {
      this.combo = 0;
      this.misses++;
      this.events.push({ type: 'place', ...impact, id });
      if (this.misses === this.stage.missLimit) {
        this.misses = 0;
        this.descent += BOARD.ceilingStep;
        this.events.push({ type: 'pressure' });
      }
    }
    if (!this.orbs.size) this.phase = 'win';
    else if (!this.shotsLeft || [...this.orbs.values()].some((orb) => position(orb.row, orb.col, this.descent).y - radius <= dangerY)) {
      this.phase = 'loss';
    } else {
      const available = new Set([...this.orbs.values()].map((orb) => orb.color));
      this.current = available.has(this.next) ? this.next : this.drawColor(available);
      this.next = this.drawColor(available);
    }
  }

  remove(ids) {
    return [...ids].map((id) => {
      const orb = this.orbs.get(id);
      this.orbs.delete(id);
      return { ...orb, ...position(orb.row, orb.col, this.descent) };
    });
  }

  stats() {
    return {
      tick: this.tick, score: this.score, level: this.level + 1, shots: this.shotsLeft,
      combo: this.combo, remaining: this.orbs.size, popped: this.popped, placed: this.placed,
    };
  }
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, fn) => {
    try { checks[name] = { pass: Boolean(fn()), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  };
  const fixture = (...cells) => {
    const game = new Game();
    game.load(0);
    game.orbs = new Map(cells.map(([row, col, color]) => [idAt(row, col), { row, col, color }]));
    game.current = 'R';
    return game;
  };
  check('stage_layouts', 'All ten layouts fit the staggered grid and connect to the ceiling.', () =>
    LEVELS.length === 10 && LEVELS.every((level, index) => {
      const { orbs } = new Game(index);
      const roots = [...orbs].filter(([, orb]) => orb.row === 0).map(([id]) => id);
      return level.rows.every((row, r) => row.length === columnCount(r) && [...row].every((c) => c === '.' || COLORS[c]))
        && flood(orbs, roots).size === orbs.size && roots.length > 0;
    }));
  check('clock', 'Only live play advances the tick.', () => {
    const game = new Game();
    game.update(1 / 60);
    game.load(0);
    game.stats();
    game.update(1 / 60);
    game.phase = 'paused';
    game.update(1 / 60);
    return game.stats().tick === 1;
  });
  check('wall_bank', 'A bank shot reflects at the rail.', () => {
    const game = new Game();
    const shot = { x: wall - 0.01, y: 0, vx: 10, vy: 4 };
    return game.advance(shot, 0.01).bank && shot.vx === -10 && shot.x < wall;
  });
  check('live_match', 'A fired orb makes a three-orb match and clears the stage.', () => {
    const game = fixture([0, 4, 'R'], [1, 4, 'R']);
    game.fire(0);
    for (let step = 0; step < 50; step++) game.update(1 / 60);
    return game.phase === 'win' && game.score === 300 && game.popped === 3;
  });
  check('detached_drop', 'A disconnected color falls and earns bonus points.', () => {
    const game = fixture([0, 4, 'R'], [1, 4, 'R'], [2, 5, 'G']);
    game.fire();
    game.land({ row: 1, col: 3 });
    return game.phase === 'win' && game.events.at(-1).dropped.length === 1 && game.score === 450;
  });
  check('pressure', 'A missed match lowers the ceiling after the stage threshold.', () => {
    const game = fixture([0, 4, 'B']);
    game.misses = game.stage.missLimit - 1;
    game.fire();
    game.land({ row: 1, col: 4 });
    return game.descent === BOARD.ceilingStep && game.misses === 0;
  });
  check('last_shot', 'A non-clearing last shot ends the run.', () => {
    const game = fixture([0, 4, 'B']);
    game.shotsLeft = 1;
    game.fire();
    game.land({ row: 1, col: 4 });
    return game.phase === 'loss' && game.shotsLeft === 0;
  });
  return checks;
}
