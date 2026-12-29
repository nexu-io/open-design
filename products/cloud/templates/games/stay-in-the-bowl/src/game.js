import { BOARD, LEVELS, PHYSICS, PIECES, clamp } from './config.js';

function buildWall({ radius, depth }) {
  const points = Array.from({ length: PHYSICS.rimSegments + 1 }, (_, i) => {
    const angle = Math.PI * (i / PHYSICS.rimSegments - 0.5);
    return { x: radius * Math.sin(angle), y: depth * Math.cos(angle) };
  });
  return points.slice(1).map((end, i) => {
    const { x, y } = points[i];
    const dx = end.x - x;
    const dy = end.y - y;
    const length = Math.hypot(dx, dy);
    return { x, y, dx, dy, nx: dy / length, ny: -dx / length, lengthSquared: length * length };
  });
}

export class BowlGame {
  constructor() {
    this.tick = 0;
    this.reset(0, 'ready');
  }

  reset(index, phase = 'playing') {
    this.level = index;
    this.stage = LEVELS[index];
    this.phase = phase;
    this.wall = buildWall(this.stage);
    this.pieces = [];
    this.events = [];
    this.score = 0;
    this.combo = 0;
    this.caught = 0;
    this.dropped = 0;
    this.aimX = BOARD.center;
    this.elapsed = 0;
    this.angle = 0;
    this.cooldown = 0;
    this.lastDrop = 0;
    this.holding = false;
    this.time = this.stage.fill;
    this.reason = '';
  }

  get nextPiece() {
    return this.stage.order[this.dropped];
  }

  aim(x) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !this.nextPiece) return false;
    this.aimX = clamp(x, BOARD.center - BOARD.aimRange, BOARD.center + BOARD.aimRange);
    return true;
  }

  drop(x = this.aimX) {
    if (this.phase !== 'playing' || this.cooldown > 0 || !this.aim(x)) return false;
    const kind = this.nextPiece;
    const spec = PIECES[kind];
    this.pieces.push({
      kind, spec, x: this.aimX, y: BOARD.chute, vx: 0, vy: PHYSICS.dropSpeed,
      rotation: 0.23 * this.dropped, spin: 0, age: 0, caught: false, impact: 0,
    });
    this.dropped++;
    this.cooldown = PHYSICS.dropGap;
    this.lastDrop = this.elapsed;
    this.events.push({ type: 'drop', x: this.aimX, y: BOARD.chute, kind });
    return true;
  }

  act(type, value) {
    switch (type) {
      case 'select':
        if (this.phase !== 'ready' || !Number.isInteger(value) || !LEVELS[value]) return false;
        this.reset(value, 'ready');
        return true;
      case 'title':
        this.reset(this.level, 'ready');
        return true;
      case 'start':
        if (this.phase !== 'ready') return false;
        this.reset(this.level);
        return true;
      case 'restart':
        this.reset(this.level);
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'win' || this.level === LEVELS.length - 1) return false;
        this.reset(this.level + 1);
        return true;
      case 'aim': return this.aim(value);
      case 'drop': return this.drop(value);
      case 'left': return this.aim(this.aimX - 18);
      case 'right': return this.aim(this.aimX + 18);
      default: return false;
    }
  }

  finish(phase, reason = '') {
    this.phase = phase;
    this.reason = reason;
    if (phase === 'win') this.score += this.stage.order.length * 50;
    this.events.push({ type: phase, x: BOARD.center, y: BOARD.rim });
  }

  local(x, y) {
    const dx = x - BOARD.center;
    const dy = y - BOARD.rim;
    return { x: dx * this.cos + dy * this.sin, y: -dx * this.sin + dy * this.cos };
  }

  collideWall(piece, omega) {
    const p = this.local(piece.x, piece.y);
    const r = piece.spec.radius;
    if (Math.abs(p.x) > this.stage.radius + r || p.y < -r || p.y > this.stage.depth + r) return;

    let contact;
    let nearest = r * r;
    for (const segment of this.wall) {
      const offsetX = p.x - segment.x;
      const offsetY = p.y - segment.y;
      const t = clamp((offsetX * segment.dx + offsetY * segment.dy) / segment.lengthSquared, 0, 1);
      const dx = offsetX - t * segment.dx;
      const dy = offsetY - t * segment.dy;
      const distanceSquared = dx * dx + dy * dy;
      if (distanceSquared < nearest) {
        nearest = distanceSquared;
        contact = { segment, gap: dx * segment.nx + dy * segment.ny };
      }
    }
    if (!contact) return;
    const { segment, gap } = contact;
    // The bowl has an open rim. Do not pull an outside drop through its edge.
    if (gap < -r * 0.4 || (Math.abs(p.x) > this.stage.radius && p.y < r)) return;

    const nx = segment.nx * this.cos - segment.ny * this.sin;
    const ny = segment.nx * this.sin + segment.ny * this.cos;
    piece.x += nx * (r - gap);
    piece.y += ny * (r - gap);

    const relativeX = piece.vx + omega * (piece.y - BOARD.rim);
    const relativeY = piece.vy - omega * (piece.x - BOARD.center);
    const normalSpeed = relativeX * nx + relativeY * ny;
    if (normalSpeed >= 0) return;
    const bounce = normalSpeed < -45 ? piece.spec.bounce : 0;
    const impulse = -normalSpeed * (1 + bounce);
    const slip = relativeX * -ny + relativeY * nx - piece.spin * r;
    const friction = clamp(slip * 0.15, -impulse * 0.32, impulse * 0.32);
    piece.vx += impulse * nx + friction * ny;
    piece.vy += impulse * ny - friction * nx;
    piece.spin += friction * 0.65 / r;

    if (normalSpeed < -100 && piece.impact <= 0) {
      piece.impact = 0.13;
      this.events.push({ type: 'clink', x: piece.x, y: piece.y, kind: piece.kind, strength: -normalSpeed });
    }
  }

  collidePieces(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const radius = a.spec.radius + b.spec.radius;
    if (dx * dx + dy * dy >= radius * radius) return;
    const distance = Math.hypot(dx, dy);
    const nx = distance ? dx / distance : 1;
    const ny = distance ? dy / distance : 0;
    const inverseA = 1 / a.spec.mass;
    const inverseB = 1 / b.spec.mass;
    const inverseSum = inverseA + inverseB;
    const overlap = (radius - distance) * 0.82 / inverseSum;
    a.x -= nx * overlap * inverseA;
    a.y -= ny * overlap * inverseA;
    b.x += nx * overlap * inverseB;
    b.y += ny * overlap * inverseB;
    const speed = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (speed >= 0) return;
    const bounce = speed < -70 ? Math.min(a.spec.bounce, b.spec.bounce) : 0;
    const impulse = -speed * (1 + bounce) / inverseSum;
    a.vx -= nx * impulse * inverseA;
    a.vy -= ny * impulse * inverseA;
    b.vx += nx * impulse * inverseB;
    b.vy += ny * impulse * inverseB;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.time = Math.max(0, this.time - dt);
    const oldAngle = this.angle;
    const { swing, tempo, radius, depth, hold } = this.stage;
    this.angle = swing * (0.83 * Math.sin(this.elapsed * tempo) + 0.17 * Math.sin(this.elapsed * tempo * 1.67));
    this.cos = Math.cos(this.angle);
    this.sin = Math.sin(this.angle);
    const omega = (this.angle - oldAngle) / dt;

    for (const p of this.pieces) {
      p.age += dt;
      p.impact -= dt;
      p.vy += PHYSICS.gravity * dt;
      p.vx *= 1 - 0.42 * dt;
      p.spin *= 1 - 1.15 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rotation += p.spin * dt;
    }
    for (let pass = 0; pass < PHYSICS.iterations; pass++) {
      for (let i = 0; i < this.pieces.length; i++) {
        const p = this.pieces[i];
        for (let j = 0; j < i; j++) this.collidePieces(this.pieces[j], p);
        this.collideWall(p, omega);
      }
    }
    for (const piece of this.pieces) {
      const p = this.local(piece.x, piece.y);
      if (p.y > depth + 34 || (Math.abs(p.x) > radius + 29 && p.y > 36)) {
        this.events.push({ type: 'spill', x: piece.x, y: piece.y, kind: piece.kind });
        this.finish('loss', 'One piece went over the rim.');
        return;
      }
      if (piece.caught || piece.age < PHYSICS.catchAge || p.y < -12 || Math.abs(p.x) > radius - 14) continue;
      piece.caught = true;
      this.caught++;
      const centered = Math.abs(p.x) < radius * 0.42;
      this.combo = centered ? Math.min(PHYSICS.maxCombo, this.combo + 1) : 0;
      const points = PHYSICS.catchScore + PHYSICS.centerBonus * this.combo;
      this.score += points;
      this.events.push({ type: 'catch', x: piece.x, y: piece.y, kind: piece.kind, points, combo: this.combo });
    }
    if (!this.holding && !this.nextPiece && this.caught === this.dropped && this.elapsed - this.lastDrop >= PHYSICS.settleTime) {
      this.holding = true;
      this.time = hold;
      this.events.push({ type: 'hold', x: BOARD.center, y: BOARD.rim });
      return;
    }
    if (this.time === 0) this.finish(this.holding ? 'win' : 'loss', this.holding ? '' : 'The drop timer ran out.');
  }

  takeEvents() {
    return this.events.splice(0);
  }
}

export function runSelfTests() {
  const make = () => {
    const game = new BowlGame();
    game.act('start');
    return game;
  };
  const advance = (game, seconds) => {
    for (let n = 0; n < Math.ceil(seconds / PHYSICS.step) && game.phase === 'playing'; n++) game.step(PHYSICS.step);
  };
  const check = (detail, test) => {
    try {
      return { pass: Boolean(test()), detail };
    } catch (error) {
      return { pass: false, detail: `${detail} ${error.message}` };
    }
  };
  return {
    aimedDrop: check('Aiming clamps to the rail and rapid releases cannot duplicate a piece.', () => {
      const game = make();
      return !game.aim(NaN) && game.aim(-100) && game.aimX === BOARD.center - BOARD.aimRange
        && game.drop(BOARD.center + 12) && !game.drop() && game.pieces[0].x === BOARD.center + 12 && game.dropped === 1;
    }),
    ceramicCatch: check('A central drop stays in the bowl and scores exactly once.', () => {
      const game = make();
      game.drop();
      advance(game, 3);
      return game.phase === 'playing' && game.caught === 1 && game.score === PHYSICS.catchScore + PHYSICS.centerBonus
        && game.pieces[0].y > BOARD.rim && game.pieces[0].y < BOARD.rim + game.stage.depth;
    }),
    rimSpill: check('A drop outside the rim ends in a spill, without awarding points.', () => {
      const game = make();
      game.drop(BOARD.center + BOARD.aimRange);
      advance(game, 3);
      return game.phase === 'loss' && game.reason.includes('rim') && game.score === 0;
    }),
    idleTimeout: check('An unfinished drop queue loses when the fill timer expires.', () => {
      const game = make();
      advance(game, game.stage.fill + 1);
      return game.phase === 'loss' && game.reason.includes('timer');
    }),
    pauseAndRestart: check('Pause freezes the timer and tick, and restart clears the bowl.', () => {
      const game = make();
      game.drop();
      advance(game, 0.15);
      game.act('pause');
      const { tick, time } = game;
      game.step(PHYSICS.step);
      return game.tick === tick && game.time === time && !game.drop() && game.act('resume')
        && game.act('restart') && game.pieces.length === 0 && game.time === game.stage.fill && game.tick === tick;
    }),
    holdAndAdvance: check('All five drops trigger the hold timer, a win, and the next handcrafted stage.', () => {
      const game = make();
      if (game.act('next_level')) return false;
      for (const offset of [0, -48, 46, -64, 60]) {
        if (!game.drop(BOARD.center + offset)) return false;
        advance(game, 0.92);
      }
      if (!game.holding || game.phase !== 'playing') return false;
      advance(game, game.stage.hold + 1);
      return game.phase === 'win' && game.score >= 750 && game.act('next_level') && game.level === 1 && game.pieces.length === 0;
    }),
  };
}
