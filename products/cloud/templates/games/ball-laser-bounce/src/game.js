import { COLORS, FIELD, STAGES, TILES, endlessRow } from './config.js';

const TAU = Math.PI * 2;
const EPSILON = 0.00001;
const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));

export function tilePosition(tile) {
  return {
    x: FIELD.left + (tile.col + 0.5) * FIELD.columnWidth,
    y: FIELD.top + (tile.row + 0.5) * FIELD.rowHeight,
  };
}

function regularPolygon(sides, radius, rotation) {
  return Array.from({ length: sides }, (_, i) => {
    const a = rotation + i * TAU / sides;
    return [Math.cos(a) * radius, Math.sin(a) * radius];
  });
}

export const POLYGONS = {
  square: [[-16, -16], [16, -16], [16, 16], [-16, 16]],
  triangle: [[0, -19], [19, 15], [-19, 15]],
  inverted: [[-19, -15], [19, -15], [0, 19]],
  hexagon: regularPolygon(6, 19, 0),
  node: [[0, -16], [16, 0], [0, 16], [-16, 0]],
};

const EDGES = Object.fromEntries(Object.entries(POLYGONS).map(([shape, points]) => [
  shape, points.map(([x, y], i) => {
    const [endX, endY] = points[(i + 1) % points.length];
    const length = Math.hypot(endX - x, endY - y);
    const tx = (endX - x) / length;
    const ty = (endY - y) / length;
    return { x, y, tx, ty, nx: ty, ny: -tx, length };
  }),
]));

function sweepCircle(x, y, dx, dy, radius) {
  const a = dx * dx + dy * dy;
  const b = x * dx + y * dy;
  const c = x * x + y * y - radius * radius;
  const discriminant = b * b - a * c;
  if (b >= 0 || discriminant < 0 || a === 0) return null;
  const t = Math.max(0, (-b - Math.sqrt(discriminant)) / a);
  if (t > 1) return null;
  const hitX = x + dx * t;
  const hitY = y + dy * t;
  const length = Math.hypot(hitX, hitY) || 1;
  return { t, nx: hitX / length, ny: hitY / length };
}

function sweepTile(x, y, dx, dy, tile) {
  const center = tilePosition(tile);
  x -= center.x;
  y -= center.y;
  if (Math.abs(x) > 25 + Math.abs(dx) || Math.abs(y) > 25 + Math.abs(dy)) return null;
  if (tile.effect === 'orb') return sweepCircle(x, y, dx, dy, 11 + FIELD.radius);

  let best = null;
  for (const edge of EDGES[tile.shape || 'node']) {
    const relX = x - edge.x;
    const relY = y - edge.y;
    const approach = dx * edge.nx + dy * edge.ny;
    if (approach < -EPSILON) {
      const distance = relX * edge.nx + relY * edge.ny;
      const t = (FIELD.radius - distance) / approach;
      const along = (relX + dx * t) * edge.tx + (relY + dy * t) * edge.ty;
      if (t >= -EPSILON && t <= 1 && along >= 0 && along <= edge.length
        && (!best || t < best.t)) {
        best = { t: Math.max(0, t), nx: edge.nx, ny: edge.ny };
      }
    }
    const corner = sweepCircle(relX, relY, dx, dy, FIELD.radius);
    if (corner && (!best || corner.t < best.t)) best = corner;
  }
  return best;
}

function firstImpact(x, y, dx, dy, tiles, ignoredOrbs) {
  let best = null;
  const consider = (t, nx, ny, kind, tile) => {
    if (t >= -EPSILON && t <= 1 && (!best || t < best.t - EPSILON)) {
      best = { t: Math.max(0, t), nx, ny, kind, tile };
    }
  };
  if (dx < 0) consider((FIELD.left + FIELD.radius - x) / dx, 1, 0, 'wall');
  if (dx > 0) consider((FIELD.right - FIELD.radius - x) / dx, -1, 0, 'wall');
  if (dy < 0) consider((FIELD.top + FIELD.radius - y) / dy, 0, 1, 'wall');
  if (dy > 0) consider((FIELD.floor - y) / dy, 0, -1, 'floor');
  for (const tile of tiles) {
    if (tile.hp <= 0 || ignoredOrbs?.has(tile)) continue;
    const hit = sweepTile(x, y, dx, dy, tile);
    if (hit) consider(hit.t, hit.nx, hit.ny, tile.effect === 'orb' ? 'orb' : 'tile', tile);
  }
  return best;
}

function reflect(dx, dy, impact) {
  const dot = dx * impact.nx + dy * impact.ny;
  return [dx - 2 * dot * impact.nx, dy - 2 * dot * impact.ny];
}

function arenaX(x) {
  return clamp(x, FIELD.left + FIELD.radius, FIELD.right - FIELD.radius);
}

export class Game {
  constructor(emit = () => {}, random = Math.random) {
    this.emit = emit;
    this.random = random;
    this.load('campaign', 0, 'title');
  }

  load(mode = this.mode, stageIndex = this.stageIndex, state = 'playing', carry = 0) {
    this.mode = mode === 'endless' ? 'endless' : 'campaign';
    this.stageIndex = clamp(Number.isInteger(stageIndex) ? stageIndex : 0, 0, STAGES.length - 1);
    this.stage = STAGES[this.stageIndex];
    this.state = state;
    this.phase = 'aim';
    this.score = carry;
    this.entryScore = carry;
    this.turn = 1;
    this.ballCount = FIELD.initialBalls;
    this.collected = 0;
    this.broken = 0;
    this.chain = 0;
    this.bestChain = 0;
    this.deployed = 0;
    this.launchX = FIELD.width / 2;
    this.returnX = null;
    this.angle = -Math.PI / 2;
    this.tiles = [];
    this.balls = [];
    this.shift = 0;
    this.recallTime = 0;
    for (let i = 0; i < 3; i++) {
      for (const tile of this.tiles) tile.row++;
      this.deployRow();
    }
  }

  get level() {
    return this.mode === 'endless' ? 1 + Math.floor((this.turn - 1) / 5) : this.stageIndex + 1;
  }

  deployRow() {
    const row = this.mode === 'campaign' ? this.stage.rows[this.deployed] : endlessRow(this.deployed, this.random);
    if (!row) return;
    for (const [col, token] of row.entries()) {
      if (token === '.') continue;
      const hp = Number(token.slice(1)) || 1;
      this.tiles.push({ ...TILES[token[0]], col, row: 0, hp, maxHp: hp, flash: 0 });
    }
    this.deployed++;
  }

  aimAt(x, y) {
    if (this.state !== 'playing' || this.phase !== 'aim' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    return this.aimAngle(Math.atan2(Math.min(y - FIELD.floor, -12), x - this.launchX));
  }

  aimAngle(angle) {
    if (this.state !== 'playing' || this.phase !== 'aim' || !Number.isFinite(angle)) return false;
    this.angle = clamp(angle, -Math.PI + 0.22, -0.22);
    return true;
  }

  preview(angle = this.angle, distance = 1200) {
    let x = this.launchX;
    let y = FIELD.floor;
    let dx = Math.cos(angle);
    let dy = Math.sin(angle);
    const points = [{ x, y }];
    const orbs = new Set();
    let rebound = false;
    for (let i = 0; i < 9 && distance > 0; i++) {
      const hit = firstImpact(x, y, dx * distance, dy * distance, this.tiles, orbs);
      const traveled = distance * (hit?.t ?? 1);
      x += dx * traveled;
      y += dy * traveled;
      if (hit?.kind === 'orb') {
        orbs.add(hit.tile);
      } else {
        points.push({ x, y, impact: hit?.kind, color: hit?.tile?.color, rebound });
      }
      if (!hit || hit.kind === 'floor' || (hit.kind === 'tile' && rebound)) break;
      distance -= traveled;
      if (hit.kind === 'tile') {
        rebound = true;
        distance = Math.min(distance, 120);
      }
      if (hit.kind !== 'orb') [dx, dy] = reflect(dx, dy, hit);
    }
    return points;
  }

  fire() {
    if (this.state !== 'playing' || this.phase !== 'aim') return false;
    this.phase = 'volley';
    this.pending = this.ballCount;
    this.launchClock = 0;
    this.elapsed = 0;
    this.returnX = null;
    this.chain = 0;
    this.emit({ type: 'fire', x: this.launchX, y: FIELD.floor });
    return true;
  }

  recall() {
    if (this.state !== 'playing' || this.phase !== 'volley') return false;
    this.pending = 0;
    this.phase = 'recall';
    this.recallTime = 0;
    this.returnX ??= this.launchX;
    for (const ball of this.balls) {
      ball.recallX = ball.x;
      ball.recallY = ball.y;
    }
    this.emit({ type: 'recall', x: this.returnX, y: FIELD.floor });
    return true;
  }

  damage(tile, amount) {
    const queue = [{ tile, amount }];
    for (let i = 0; i < queue.length; i++) {
      const hit = queue[i];
      const target = hit.tile;
      if (target.hp <= 0) continue;
      const dealt = Math.min(target.hp, hit.amount);
      target.hp -= dealt;
      target.flash = 0.14;
      this.score += dealt * 10;
      const position = tilePosition(target);
      const event = { ...position, color: target.color, effect: target.effect };
      if (target.hp > 0) {
        this.emit({ ...event, type: 'hit', hp: target.hp, amount: dealt });
        continue;
      }
      if (target.effect === 'orb') {
        this.collected++;
        this.emit({ ...event, type: 'orb', atCap: this.ballCount + this.collected > FIELD.maxBalls });
        continue;
      }
      this.broken++;
      this.chain++;
      this.bestChain = Math.max(this.bestChain, this.chain);
      const reward = 40 + Math.min(20, this.chain) * 5;
      this.score += reward;
      this.emit({ ...event, type: target.effect ? 'blast' : 'break', chain: this.chain, reward });
      if (target.effect) {
        for (const other of this.tiles) {
          if (other.hp <= 0 || other.effect === 'orb') continue;
          const rowDistance = Math.abs(other.row - target.row);
          const colDistance = Math.abs(other.col - target.col);
          const sameRow = rowDistance === 0 && (target.effect === 'row' || target.effect === 'cross');
          const sameCol = colDistance === 0 && (target.effect === 'column' || target.effect === 'cross');
          const inNova = target.effect === 'nova' && Math.hypot(rowDistance, colDistance) <= 2.25;
          if (sameRow || sameCol || inNova) queue.push({ tile: other, amount: target.damage });
        }
      }
    }
  }

  moveBall(ball, dt) {
    let remaining = dt;
    for (let i = 0; i < 8 && remaining > EPSILON; i++) {
      const dx = ball.vx * remaining;
      const dy = ball.vy * remaining;
      const hit = firstImpact(ball.x, ball.y, dx, dy, this.tiles);
      const t = hit?.t ?? 1;
      ball.x += dx * t;
      ball.y += dy * t;
      if (!hit) return true;
      if (hit.kind === 'floor') {
        this.returnX ??= arenaX(ball.x);
        this.emit({ type: 'return', x: ball.x, y: FIELD.floor, color: COLORS.cyan });
        return false;
      }
      remaining *= 1 - t;
      if (hit.tile) this.damage(hit.tile, 1);
      if (hit.kind === 'orb') continue;
      [ball.vx, ball.vy] = reflect(ball.vx, ball.vy, hit);
      ball.x = arenaX(ball.x + hit.nx * 0.025);
      ball.y = Math.max(FIELD.top + FIELD.radius, ball.y + hit.ny * 0.025);
    }
    return true;
  }

  finishVolley() {
    this.ballCount = Math.min(FIELD.maxBalls, this.ballCount + this.collected);
    this.collected = 0;
    this.launchX = this.returnX ?? this.launchX;
    this.returnX = null;
    this.balls = [];
    this.pending = 0;
    this.tiles = this.tiles.filter(tile => tile.hp > 0);
    if (this.mode === 'campaign' && this.deployed >= this.stage.rows.length
      && this.tiles.every(tile => tile.effect === 'orb')) {
      this.state = 'victory';
      this.score += 500;
      this.emit({ type: 'victory' });
      return;
    }
    this.turn++;
    for (const tile of this.tiles) tile.row++;
    this.tiles = this.tiles.filter(tile => tile.effect !== 'orb' || tile.row < FIELD.dangerRow);
    this.deployRow();
    this.shift = 0.24;
    this.phase = 'shift';
    this.emit({ type: 'shift' });
  }

  update(dt) {
    if (this.state !== 'playing') return;
    for (const tile of this.tiles) tile.flash = Math.max(0, tile.flash - dt);
    if (this.phase === 'shift') {
      this.shift = Math.max(0, this.shift - dt);
      if (this.shift === 0) {
        if (this.tiles.some(tile => tile.row >= FIELD.dangerRow)) {
          this.state = 'gameover';
          this.emit({ type: 'gameover' });
        } else {
          this.phase = 'aim';
        }
      }
      return;
    }
    if (this.phase === 'recall') {
      this.recallTime = Math.min(FIELD.recallDuration, this.recallTime + dt);
      const t = this.recallTime / FIELD.recallDuration;
      const ease = t * t * (3 - 2 * t);
      for (const ball of this.balls) {
        ball.x = ball.recallX + (this.returnX - ball.recallX) * ease;
        ball.y = ball.recallY + (FIELD.floor - ball.recallY) * ease;
      }
      if (t >= 1) this.finishVolley();
      return;
    }
    if (this.phase !== 'volley') return;
    this.elapsed += dt;
    this.launchClock -= dt;
    while (this.pending > 0 && this.launchClock <= 0) {
      this.balls.push({
        x: this.launchX,
        y: FIELD.floor,
        vx: Math.cos(this.angle) * FIELD.speed,
        vy: Math.sin(this.angle) * FIELD.speed,
      });
      this.pending--;
      this.launchClock += FIELD.launchInterval;
    }
    this.balls = this.balls.filter(ball => this.moveBall(ball, dt));
    if (this.pending === 0 && this.balls.length === 0) this.finishVolley();
    else if (this.elapsed >= FIELD.volleyLimit || !this.tiles.some(tile => tile.hp > 0)) this.recall();
  }

  stats() {
    return {
      score: this.score, level: this.level, turn: this.turn, balls: this.ballCount,
      collected: this.collected, broken: this.broken, chain: this.chain, bestChain: this.bestChain,
      remaining: this.tiles.filter(tile => tile.hp > 0 && tile.effect !== 'orb').length,
      deployed: this.deployed,
    };
  }
}

export function runSelfTests() {
  const tests = {};
  const check = (name, detail, test) => {
    try {
      tests[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      tests[name] = { pass: false, detail: error.message };
    }
  };
  const fresh = () => {
    const game = new Game(() => {}, () => 0.5);
    game.load('campaign', 0);
    return game;
  };
  const place = (type, col, row, hp = 1) => ({ ...TILES[type], col, row, hp, maxHp: hp, flash: 0 });
  check('stageLayouts', 'Ten valid seven-column courses and reproducible endless rows.', () =>
    STAGES.length === 10 && STAGES.every(stage => stage.rows.length >= 6 && stage.rows.every(row =>
      row.length === FIELD.columns && row.every(token => token === '.' || Boolean(TILES[token[0]]))))
    && endlessRow(40, () => 0.5).join() === endlessRow(40, () => 0.5).join());
  check('ricochet', 'Wall prediction and live bounce share the same collision plane.', () => {
    const game = fresh();
    game.tiles = [place('s', 6, 1, 9)];
    game.launchX = 40;
    game.aimAngle(-2.7);
    const points = game.preview();
    game.fire();
    let bounced = false;
    for (let i = 0; i < 60; i++) {
      game.update(1 / 120);
      if (game.balls[0]?.vx > 0) { bounced = true; break; }
    }
    return Math.abs(points[1].x - FIELD.left - FIELD.radius) < EPSILON && bounced;
  });
  check('polygonImpact', 'A triangle slope reflects the plasma and loses exactly one HP.', () => {
    const game = fresh();
    const triangle = place('t', 3, 4, 3);
    game.tiles = [triangle];
    const { x, y } = tilePosition(triangle);
    const ball = { x: x + 10, y: y - 28, vx: 0, vy: 500 };
    game.moveBall(ball, 0.06);
    return triangle.hp === 2 && ball.vx > 0;
  });
  check('laserCascade', 'A row beam activates a column beam, a cross beam, and a nova off the original row.', () => {
    const game = fresh();
    game.tiles = [
      place('R', 0, 2), place('C', 3, 2), place('N', 3, 4),
      place('X', 4, 5), place('u', 4, 8, 14), place('h', 6, 5, 14),
    ];
    game.damage(game.tiles[0], 1);
    return game.tiles.every(tile => tile.hp === 0) && game.bestChain === 6 && game.score > 0;
  });
  check('volleyReturn', 'Orb pickup grows the next volley, and recall advances exactly one turn.', () => {
    const game = fresh();
    game.tiles = [place('O', 3, 6), place('s', 0, 2, 100)];
    game.fire();
    for (let i = 0; i < 90; i++) game.update(1 / 120);
    if (game.collected !== 1 || !game.recall()) return false;
    for (let i = 0; i < 100; i++) game.update(1 / 120);
    return game.turn === 2 && game.phase === 'aim' && game.ballCount === FIELD.initialBalls + 1;
  });
  check('dangerLine', 'A surviving block that reaches the danger line ends the game.', () => {
    const game = fresh();
    game.tiles = [place('s', 0, FIELD.dangerRow - 1)];
    game.finishVolley();
    game.update(0.25);
    return game.state === 'gameover';
  });
  check('stageClear', 'The final block clears a fully deployed stage and grants the stage bonus.', () => {
    const game = fresh();
    game.tiles = [place('s', 2, 3)];
    game.deployed = game.stage.rows.length;
    game.damage(game.tiles[0], 1);
    game.finishVolley();
    return game.state === 'victory' && game.score >= 500;
  });
  return tests;
}
