import { FIELD as F, GRID as G, STAGES } from './config.js';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const EPSILON = 0.0001;
const START_X = F.width / 2;

function axisTimes(position, velocity, min, max) {
  if (velocity === 0) return position >= min && position <= max ? [-Infinity, Infinity] : null;
  const a = (min - position) / velocity;
  const b = (max - position) / velocity;
  return [Math.min(a, b), Math.max(a, b)];
}

// The guide and the moving balls share the same time-of-impact calculation.
function cast(ball, limit, bricks) {
  const { x, y, vx, vy } = ball;
  let time = limit, nx = 0, ny = 0, brick = null, floor = false;

  if (vx !== 0) {
    const wall = vx < 0 ? F.left + F.radius : F.right - F.radius;
    const hit = Math.max(0, (wall - x) / vx);
    if (hit <= time) { time = hit; nx = -Math.sign(vx); }
  }
  if (vy !== 0) {
    const edge = vy < 0 ? F.ceiling + F.radius : F.floor;
    const hit = Math.max(0, (edge - y) / vy);
    if (hit <= time) {
      if (hit < time) nx = 0;
      time = hit;
      ny = -Math.sign(vy);
      floor = vy > 0;
    }
  }
  for (const tile of bricks) {
    if (tile.hp <= 0) continue;
    const tx = axisTimes(x, vx, tile.x - F.radius, tile.x + G.width + F.radius);
    if (!tx || tx[0] > time) continue;
    const ty = axisTimes(y, vy, tile.y - F.radius, tile.y + G.height + F.radius);
    if (!ty) continue;
    const enter = Math.max(tx[0], ty[0]);
    if (enter < 0 || enter > time || enter > Math.min(tx[1], ty[1])) continue;
    time = enter;
    brick = tile;
    floor = false;
    nx = tx[0] >= ty[0] ? -Math.sign(vx) : 0;
    ny = ty[0] >= tx[0] ? -Math.sign(vy) : 0;
  }
  return { time, nx, ny, brick, floor };
}

function projectile(x, angle) {
  return { x, y: F.floor, vx: Math.sin(angle) * F.speed, vy: -Math.cos(angle) * F.speed };
}

export class Game {
  constructor() {
    this.load(0);
    this.phase = 'ready';
  }

  load(stage) {
    this.stage = stage;
    this.stageData = STAGES[stage];
    this.phase = 'playing';
    this.score = 0;
    this.shots = 0;
    this.hits = 0;
    this.broken = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.lastBreak = -Infinity;
    this.elapsed = 0;
    this.angle = null;
    this.launchX = START_X;
    this.balls = [];
    this.volley = null;
    this.events = [];
    const { rows, armor, offset = 0 } = this.stageData;
    this.bricks = rows.flatMap((row, r) => [...row].flatMap((symbol, col) => {
      const type = Number(symbol);
      if (!type) return [];
      const hp = type * armor;
      const y = G.y + offset + r * G.row;
      return [{ x: G.x + col * G.column, y, fromY: y, hp, tint: (type - 1) % 5, flash: 0 }];
    }));
    this.remaining = this.bricks.length;
  }

  action(input) {
    const { type, level, x, y, angle } = typeof input === 'string' ? { type: input } : input ?? {};
    switch (type) {
      case 'select_stage':
        if (this.phase !== 'ready' || !Number.isInteger(level) || !STAGES[level - 1]) return false;
        this.load(level - 1);
        this.phase = 'ready';
        return true;
      case 'start':
        if (this.phase !== 'ready') return false;
        this.load(Number.isInteger(level) && STAGES[level - 1] ? level - 1 : this.stage);
        return true;
      case 'restart':
        this.load(this.stage);
        return true;
      case 'next_level':
        if (this.phase !== 'win' || this.stage + 1 >= STAGES.length) return false;
        this.load(this.stage + 1);
        return true;
      case 'title':
        this.load(this.stage);
        this.phase = 'ready';
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        this.angle = null;
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'aim':
      case 'fire':
        if (this.phase !== 'playing' || this.volley) return false;
        if (Number.isFinite(angle)) this.angle = clamp(angle, -F.maxAngle, F.maxAngle);
        else if (Number.isFinite(x) && Number.isFinite(y)) {
          this.angle = clamp(Math.atan2(x - this.launchX, Math.max(18, F.floor - y)), -F.maxAngle, F.maxAngle);
        }
        if (type === 'aim') return this.angle !== null;
        this.volley = { angle: this.angle ?? 0, pending: this.stageData.balls, age: 0, untilLaunch: 0, landing: null };
        this.angle = null;
        this.shots++;
        return true;
      case 'cancel_aim':
        this.angle = null;
        return true;
      case 'recall':
        if (this.phase !== 'playing' || !this.volley || this.volley.pending) return false;
        this.finishVolley();
        return true;
      default:
        return false;
    }
  }

  guide() {
    const ball = projectile(this.launchX, this.angle ?? 0);
    const points = [{ x: ball.x, y: ball.y }];
    for (let i = 0; i < 4; i++) {
      const hit = cast(ball, 2, this.bricks);
      ball.x += ball.vx * hit.time;
      ball.y += ball.vy * hit.time;
      points.push({ x: ball.x, y: ball.y, brick: !!hit.brick });
      if (hit.floor || hit.brick || (!hit.nx && !hit.ny)) break;
      this.reflect(ball, hit);
    }
    return points;
  }

  reflect(ball, hit) {
    if (hit.nx) ball.vx *= -1;
    if (hit.ny) ball.vy *= -1;
    ball.x += hit.nx * EPSILON;
    ball.y += hit.ny * EPSILON;
  }

  damage(brick) {
    brick.hp--;
    brick.flash = 0.09;
    this.hits++;
    this.score += 5;
    this.events.push({ type: 'hit', x: brick.x + G.width / 2, y: brick.y + G.height / 2, tint: brick.tint });
    if (brick.hp > 0) return;

    this.remaining--;
    this.broken++;
    this.combo = this.elapsed - this.lastBreak <= 0.85 ? this.combo + 1 : 1;
    this.lastBreak = this.elapsed;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const points = 40 + 15 * this.combo;
    this.score += points;
    this.events.push({ ...this.events.at(-1), type: 'break', combo: this.combo, points });
    if (!this.remaining) {
      this.phase = 'win';
      this.events.push({ type: 'win' });
    }
  }

  finishVolley() {
    this.launchX = clamp(this.volley.landing ?? this.launchX, F.left + 12, F.right - 12);
    this.volley = null;
    this.balls = [];
    this.events.push({ type: 'settle' });
    for (const brick of this.bricks) {
      if (!brick.hp) continue;
      brick.fromY = brick.y;
      brick.y += F.descent;
      if (brick.y + G.height >= F.danger) this.phase = 'loss';
    }
    if (this.phase === 'loss') this.events.push({ type: 'loss' });
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.elapsed += dt;
    for (const brick of this.bricks) {
      brick.flash = Math.max(0, brick.flash - dt);
      brick.fromY = Math.min(brick.y, brick.fromY + dt * 190);
    }
    const shot = this.volley;
    if (!shot) return;

    shot.age += dt;
    shot.untilLaunch -= dt;
    while (shot.pending && shot.untilLaunch <= EPSILON) {
      const ball = projectile(this.launchX, shot.angle);
      ball.initialStep = clamp(-shot.untilLaunch, 0, dt);
      this.balls.push(ball);
      shot.pending--;
      shot.untilLaunch += this.stageData.spacing ?? F.spacing;
      this.events.push({ type: 'launch', first: shot.pending === this.stageData.balls - 1 });
    }

    let earliestLanding = shot.landing === null ? Infinity : -Infinity;
    for (let i = this.balls.length - 1; i >= 0; i--) {
      const ball = this.balls[i];
      let left = ball.initialStep ?? dt;
      ball.initialStep = undefined;
      for (let impacts = 0; left > EPSILON && impacts < 8; impacts++) {
        const hit = cast(ball, left, this.bricks);
        ball.x += ball.vx * hit.time;
        ball.y += ball.vy * hit.time;
        left -= hit.time;
        if (hit.floor) {
          if (dt - left < earliestLanding) {
            earliestLanding = dt - left;
            shot.landing = ball.x;
          }
          this.balls[i] = this.balls.at(-1);
          this.balls.pop();
          this.events.push({ type: 'land', x: ball.x, y: F.floor });
          break;
        }
        if (hit.brick) this.damage(hit.brick);
        if (this.phase === 'win') {
          this.volley = null;
          this.balls = [];
          return;
        }
        this.reflect(ball, hit);
      }
    }

    if (shot.age >= F.shotLimit || (!shot.pending && !this.balls.length)) this.finishVolley();
  }
}
