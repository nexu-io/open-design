import { FIELD as F, FRUIT, LEVELS, SCORING } from './config.js';

const cellId = (row, col) => row * F.columns + col;
export const columnsAt = row => F.columns - (row % 2);
export const position = (row, col, pressure = 0) => ({
  x: F.width / 2 + (col + (row % 2) * 0.5 - (F.columns - 1) / 2) * F.diameter,
  y: F.roof + F.radius + row * F.rowStep + pressure,
});
export const clampAngle = angle => Math.max(-F.maxAngle, Math.min(F.maxAngle, angle));

function neighbors(row, col) {
  const left = col - (row % 2 === 0 ? 1 : 0);
  return [
    [row, col - 1], [row, col + 1],
    [row - 1, left], [row - 1, left + 1],
    [row + 1, left], [row + 1, left + 1],
  ].filter(([r, c]) => r >= 0 && c >= 0 && c < columnsAt(r));
}

function flood(board, starts, color) {
  const found = new Set(starts);
  const queue = [...starts];
  for (const id of queue) {
    const { row, col } = board.get(id);
    for (const [r, c] of neighbors(row, col)) {
      const nextId = cellId(r, c);
      const next = board.get(nextId);
      if (!next || found.has(nextId) || (color && next.color !== color)) continue;
      found.add(nextId);
      queue.push(nextId);
    }
  }
  return found;
}

function makeBoard(rows) {
  const board = new Map();
  rows.forEach((line, row) => {
    [...line].forEach((color, col) => {
      if (FRUIT[color]) board.set(cellId(row, col), { row, col, color });
    });
  });
  return board;
}

function nearestSlot(board, hit, x, y, pressure) {
  const slots = hit ? neighbors(hit.row, hit.col)
    : Array.from({ length: F.columns }, (_, col) => [0, col]);
  let target = null;
  let distance = Infinity;
  for (const [row, col] of slots) {
    if (board.has(cellId(row, col))) continue;
    const center = position(row, col, pressure);
    const gap = (center.x - x) ** 2 + (center.y - y) ** 2;
    if (gap < distance) {
      distance = gap;
      target = { row, col };
    }
  }
  return target;
}

function traceShot(board, angle, pressure) {
  let x = F.launchX;
  let y = F.launchY;
  let dx = Math.sin(angle);
  const dy = -Math.cos(angle);
  const top = F.roof + F.radius + pressure;
  const left = F.left + F.radius;
  const right = F.right - F.radius;
  const contact = (F.radius * 2) ** 2;
  const segments = [];
  const bubbles = Array.from(board.values(), cell => ({
    cell, ...position(cell.row, cell.col, pressure),
  }));

  while (y > top) {
    const roofDistance = (top - y) / dy;
    const wallDistance = dx === 0 ? Infinity : ((dx > 0 ? right : left) - x) / dx;
    let length = Math.min(roofDistance, wallDistance);
    let hit = null;
    for (const bubble of bubbles) {
      const vx = bubble.x - x;
      const vy = bubble.y - y;
      const along = vx * dx + vy * dy;
      const normal = vx * dy - vy * dx;
      if (along < 0 || normal ** 2 > contact) continue;
      const entry = Math.max(0, along - Math.sqrt(contact - normal ** 2));
      if (entry > length) continue;
      length = entry;
      hit = bubble.cell;
    }

    const endX = x + dx * length;
    const endY = y + dy * length;
    const bank = !hit && wallDistance < roofDistance;
    segments.push({ x, y, endX, endY, length, bank });
    if (!bank) return { segments, target: nearestSlot(board, hit, endX, endY, pressure) };
    x = endX;
    y = endY;
    dx = -dx;
  }
  return { segments, target: null };
}

export class Game {
  constructor() {
    this.phase = 'title';
    this.level = 0;
    this.tick = 0;
    this.events = [];
    this.resetBoard();
  }

  resetBoard() {
    this.rules = LEVELS[this.level];
    this.board = makeBoard(this.rules.rows);
    this.score = 0;
    this.shots = 0;
    this.popped = 0;
    this.dropped = 0;
    this.banks = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.misses = 0;
    this.pressure = 0;
    this.queueCursor = 0;
    this.bag = [];
    this.flight = null;
    this.aim = 0;
    this.aiming = false;
    this.swapped = false;
    this.events.length = 0;
    this.current = this.drawColor();
    this.next = this.drawColor();
  }

  select(index) {
    if (this.phase !== 'title' || !Number.isInteger(index) || !LEVELS[index]) return false;
    this.level = index;
    this.resetBoard();
    return true;
  }

  start(index = this.level) {
    if (!Number.isInteger(index) || !LEVELS[index]) return false;
    this.level = index;
    this.resetBoard();
    this.phase = 'playing';
    this.emit('start');
    return true;
  }

  showTitle() {
    this.phase = 'title';
    this.resetBoard();
    return true;
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.aiming = false;
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  nextLevel() {
    return this.phase === 'victory' && this.level + 1 < LEVELS.length && this.start(this.level + 1);
  }

  emit(type, data = {}) {
    this.events.push({ type, ...data });
  }

  liveColors() {
    return new Set(Array.from(this.board.values(), cell => cell.color));
  }

  drawColor() {
    const live = this.liveColors();
    while (this.queueCursor < this.rules.opening.length) {
      const fixed = this.rules.opening[this.queueCursor++];
      if (live.has(fixed)) return fixed;
    }
    if (!this.bag.some(color => live.has(color))) {
      this.bag = [...live].sort();
      if (this.bag.length) {
        const offset = (this.shots + this.level) % this.bag.length;
        this.bag.push(...this.bag.splice(0, offset));
      }
    }
    while (this.bag.length) {
      const color = this.bag.shift();
      if (live.has(color)) return color;
    }
    return null;
  }

  aimAt(angle) {
    if (this.phase !== 'playing' || this.flight || !Number.isFinite(angle)) return false;
    this.aim = clampAngle(angle);
    this.aiming = true;
    return true;
  }

  guide() {
    return traceShot(this.board, this.aim, this.pressure);
  }

  swap() {
    if (this.phase !== 'playing' || this.flight || this.swapped || this.current === this.next) return false;
    [this.current, this.next] = [this.next, this.current];
    this.swapped = true;
    this.emit('swap');
    return true;
  }

  shoot(angle = this.aim) {
    if (!this.aimAt(angle) || !this.current) return false;
    const path = this.guide();
    this.flight = {
      ...path, color: this.current, index: 0, distance: 0, banks: 0,
      x: F.launchX, y: F.launchY,
    };
    this.aiming = false;
    this.shots += 1;
    this.emit('shoot', { x: F.launchX, y: F.launchY });
    return true;
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0 || !Number.isFinite(dt)) return;
    this.tick += 1;
    const shot = this.flight;
    if (!shot) return;
    let travel = dt * F.shotSpeed;
    let segment = shot.segments[shot.index];
    while (segment && travel >= segment.length - shot.distance) {
      travel -= segment.length - shot.distance;
      if (segment.bank) {
        shot.banks += 1;
        this.banks += 1;
        this.emit('bank', { x: segment.endX, y: segment.endY });
      }
      shot.index += 1;
      shot.distance = 0;
      segment = shot.segments[shot.index];
    }
    if (!segment) {
      this.land(shot);
      return;
    }
    shot.distance += travel;
    const fraction = shot.distance / segment.length;
    shot.x = segment.x + (segment.endX - segment.x) * fraction;
    shot.y = segment.y + (segment.endY - segment.y) * fraction;
  }

  removeAll(ids) {
    const cells = [];
    for (const id of ids) {
      const cell = this.board.get(id);
      cells.push({ ...cell, ...position(cell.row, cell.col, this.pressure) });
      this.board.delete(id);
    }
    return cells;
  }

  land({ target, color, banks }) {
    this.flight = null;
    if (!target) {
      this.finish('gameover');
      return;
    }

    const { row, col } = target;
    const id = cellId(row, col);
    const impact = position(row, col, this.pressure);
    this.board.set(id, { row, col, color });
    const cluster = flood(this.board, [id], color);
    if (cluster.size >= F.matchSize) {
      const popped = this.removeAll(cluster);
      const anchored = flood(this.board, [...this.board.keys()].filter(cell => cell < F.columns));
      const dropped = this.removeAll([...this.board.keys()].filter(cell => !anchored.has(cell)));
      this.combo += 1;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      this.popped += popped.length;
      this.dropped += dropped.length;
      const multiplier = Math.min(this.combo, SCORING.maxMultiplier);
      const points = (popped.length * SCORING.pop + dropped.length * SCORING.drop) * multiplier
        + banks * SCORING.bank;
      this.score += points;
      this.emit('clear', { popped, dropped, points, combo: this.combo, banks, ...impact });
    } else {
      this.combo = 0;
      this.misses += 1;
      this.emit('stick', impact);
      if (this.misses === this.rules.misses) {
        this.misses = 0;
        this.pressure += F.rowStep;
        this.emit('pressure');
      }
    }

    if (!this.board.size) {
      this.finish('victory');
    } else if ([...this.board.values()].some(cell => (
      position(cell.row, cell.col, this.pressure).y + F.radius >= F.dangerY
    ))) {
      this.finish('gameover');
    } else {
      this.current = this.liveColors().has(this.next) ? this.next : this.drawColor();
      this.next = this.drawColor();
      this.swapped = false;
    }
  }

  finish(phase) {
    this.phase = phase;
    this.emit(phase);
  }

  getStats() {
    return {
      tick: this.tick, level: this.level + 1, score: this.score, shots: this.shots,
      popped: this.popped, dropped: this.dropped, bounces: this.banks, combo: this.combo,
      bestCombo: this.bestCombo, bubbles: this.board.size, misses: this.misses,
      shotsUntilDrop: this.rules.misses - this.misses,
    };
  }
}

export function runSelfTests() {
  const check = (detail, test) => {
    try {
      return { pass: Boolean(test()), detail };
    } catch (error) {
      return { pass: false, detail: detail + ' (' + error.message + ')' };
    }
  };
  const fresh = () => {
    const game = new Game();
    game.start();
    return game;
  };
  return {
    stages: check('Eight to twelve distinct, ceiling-connected layouts', () => {
      return LEVELS.length >= 8 && LEVELS.length <= 12
        && new Set(LEVELS.map(level => level.rows.join())).size === LEVELS.length
        && LEVELS.every(level => {
          const board = makeBoard(level.rows);
          const top = [...board.keys()].filter(id => id < F.columns);
          return level.rows.every((row, index) => row.length === columnsAt(index)
              && [...row].every(color => color === '.' || FRUIT[color]))
            && [...level.opening].every(color => [...board.values()].some(cell => cell.color === color))
            && flood(board, top).size === board.size;
        });
    }),
    bank: check('Bank guide and simulated shot resolve to the same slot', () => {
      const game = fresh();
      game.aimAt(1.16);
      const { segments, target } = game.guide();
      game.shoot();
      while (game.flight) game.update(1 / 60);
      return segments.some(segment => segment.bank)
        && game.banks > 0 && target && (game.board.has(cellId(target.row, target.col)) || game.popped > 0);
    }),
    cascade: check('Three matching bubbles pop and a detached branch drops for points', () => {
      const game = fresh();
      game.board = makeBoard(['...SS.....', '....B....', '....BB....']);
      game.land({ target: { row: 1, col: 3 }, color: 'S', banks: 1 });
      const expected = 3 * (SCORING.pop + SCORING.drop) + SCORING.bank;
      return game.popped === 3 && game.dropped === 3 && game.score === expected && game.phase === 'victory';
    }),
    pressure: check('A miss can lower the canopy and trigger the danger line', () => {
      const game = fresh();
      game.board = makeBoard(['S.........']);
      game.misses = game.rules.misses - 1;
      const before = F.dangerY - F.roof - F.radius * 2 - F.rowStep * 1.5;
      game.pressure = before;
      game.land({ target: { row: 1, col: 0 }, color: 'G', banks: 0 });
      return game.pressure === before + F.rowStep && game.phase === 'gameover';
    }),
    queue: check('Swap is limited to once per shot and the queue skips cleared colors', () => {
      const game = fresh();
      const first = game.current;
      const second = game.next;
      const swapped = game.swap() && game.current === second && game.next === first && !game.swap();
      game.board = makeBoard(['...MM.....']);
      return swapped && game.drawColor() === 'M';
    }),
    clock: check('Stats reads, pauses and title screens leave the simulation clock alone', () => {
      const game = fresh();
      game.update(1 / 60);
      game.pause();
      game.update(1 / 60);
      const pausedTick = game.getStats().tick;
      game.getStats();
      game.resume();
      game.update(1 / 60);
      game.showTitle();
      game.update(1 / 60);
      return pausedTick === 1 && game.getStats().tick === 2;
    }),
    transitions: check('Victory advances to the next stage and restart clears the board state', () => {
      const game = fresh();
      game.finish('victory');
      const advanced = game.nextLevel() && game.level === 1 && game.phase === 'playing';
      game.score = 100;
      game.shoot();
      return advanced && game.start() && game.level === 1 && !game.flight && game.score === 0;
    }),
  };
}
