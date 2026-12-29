import { FIELD, LEVELS } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const { width, left, right, ceiling, drain, launchX, launchY, radius, speed, step } = FIELD;
const maxAngle = 1.29;
const sides = { triangle: 3, diamond: 4, hex: 6 };

function makeTarget(tuple, mirror, extraHits) {
  const [shape, x, y, size, color, hits = 1, rotation = 0] = tuple;
  const target = { shape, x: mirror ? width - x : x, y, size, color, hp: hits + extraHits, flash: 0 };
  const count = sides[shape] || 0;
  target.points = Array.from({ length: count }, (_, index) => {
    const angle = (rotation - Math.PI / 2) + index * Math.PI * 2 / count;
    return {
      x: target.x + Math.cos(angle) * size * (mirror ? -1 : 1),
      y: y + Math.sin(angle) * size,
    };
  });
  if (mirror) target.points.reverse();
  return target;
}

function contact(ball, target) {
  if (Math.abs(ball.x - target.x) > target.size + radius || Math.abs(ball.y - target.y) > target.size + radius) return;
  if (target.shape === 'disc') {
    const dx = ball.x - target.x;
    const dy = ball.y - target.y;
    const distance = Math.hypot(dx, dy);
    const depth = target.size + radius - distance;
    if (depth > 0) return { x: distance ? dx / distance : 0, y: distance ? dy / distance : 1, depth };
    return;
  }

  let inside = true;
  let nearest = null;
  for (let index = 0; index < target.points.length; index += 1) {
    const a = target.points[index];
    const b = target.points[(index + 1) % target.points.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const progress = clamp(((ball.x - a.x) * dx + (ball.y - a.y) * dy) / (dx * dx + dy * dy), 0, 1);
    const offsetX = ball.x - a.x - progress * dx;
    const offsetY = ball.y - a.y - progress * dy;
    const distance = Math.hypot(offsetX, offsetY);
    if (dx * (ball.y - a.y) - dy * (ball.x - a.x) < 0) inside = false;
    if (!nearest || distance < nearest.distance) nearest = { offsetX, offsetY, distance, dx, dy };
  }
  const { offsetX, offsetY, distance, dx, dy } = nearest;
  if (!inside && distance >= radius) return;
  const normal = inside || distance < 0.0001
    ? { x: dy / Math.hypot(dx, dy), y: -dx / Math.hypot(dx, dy) }
    : { x: offsetX / distance, y: offsetY / distance };
  return { ...normal, depth: radius + (inside ? distance : -distance) };
}

function advanceBall(ball, targets, dt, onHit) {
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;
  if (ball.x < left + radius || ball.x > right - radius) {
    ball.vx = ball.x < left + radius ? Math.abs(ball.vx) : -Math.abs(ball.vx);
    ball.x = clamp(ball.x, left + radius, right - radius);
    onHit?.('rail');
  }
  if (ball.y < ceiling + radius) {
    ball.y = ceiling + radius;
    ball.vy = Math.abs(ball.vy);
    onHit?.('rail');
  }
  for (const target of targets) {
    if (!target.hp) continue;
    const hit = contact(ball, target);
    if (!hit) continue;
    ball.x += hit.x * (hit.depth + .06);
    ball.y += hit.y * (hit.depth + .06);
    const dot = ball.vx * hit.x + ball.vy * hit.y;
    if (dot >= 0) continue;
    ball.vx -= 2 * dot * hit.x;
    ball.vy -= 2 * dot * hit.y;
    if (!onHit) return true;
    onHit('target', target);
  }
  return false;
}

function newBall(angle) {
  return { x: launchX, y: launchY, vx: Math.sin(angle) * speed, vy: -Math.cos(angle) * speed };
}

export class Game {
  constructor() {
    this.tick = 0;
    this.events = [];
    this.load(0, 'title');
  }

  load(index, phase = 'playing', score = 0, bestCombo = 0) {
    this.index = index;
    this.lap = Math.floor(index / LEVELS.length);
    this.level = LEVELS[index % LEVELS.length];
    const extraHits = Math.min(this.lap, 2);
    const mirror = this.lap % 2 !== 0;
    this.targets = this.level.targets.map(tuple => makeTarget(tuple, mirror, extraHits));
    this.rings = this.level.rings.map(([x, y]) => ({ x: mirror ? width - x : x, y, collected: false }));
    this.remaining = this.targets.length;
    this.phase = phase;
    this.score = score;
    this.bestCombo = bestCombo;
    this.balls = Math.min(FIELD.maxBalls, this.level.balls + extraHits);
    this.combo = 0;
    this.angle = 0;
    this.ball = null;
    this.flight = 0;
    this.elapsed = 0;
    this.accumulator = 0;
    this.events.length = 0;
  }

  aim(angle) {
    if (this.phase !== 'playing' || this.ball || !Number.isFinite(angle)) return false;
    this.angle = clamp(angle, -maxAngle, maxAngle);
    return true;
  }

  launch(angle = this.angle) {
    if (!this.balls || !this.aim(angle)) return false;
    this.balls -= 1;
    this.ball = newBall(this.angle);
    this.flight = 0;
    this.combo = 0;
    this.events.push({ type: 'launch', x: launchX, y: launchY });
    return true;
  }

  guide() {
    const ball = newBall(this.angle);
    const points = [];
    for (let index = 1; index <= 126; index += 1) {
      const hit = advanceBall(ball, this.targets, step);
      if (index % 4 === 0 || hit) points.push({ x: ball.x, y: ball.y, hit });
      if (hit || ball.y > drain) break;
    }
    return points;
  }

  collide(type, target) {
    if (type === 'rail') {
      this.events.push({ type, x: this.ball.x, y: this.ball.y });
      return;
    }
    target.hp -= 1;
    target.flash = 1;
    this.combo += 1;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const cleared = target.hp === 0;
    const points = (cleared ? 120 : 50) * Math.min(this.combo, 8);
    this.score += points;
    if (cleared) this.remaining -= 1;
    this.events.push({ type, x: target.x, y: target.y, color: target.color, cleared, points, combo: this.combo });
  }

  collect(ring) {
    ring.collected = true;
    const extraBall = this.balls < FIELD.maxBalls;
    if (extraBall) this.balls += 1;
    this.score += 150;
    this.events.push({ type: 'ring', x: ring.x, y: ring.y, extraBall });
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick += 1;
    this.accumulator += clamp(dt, 0, .05);
    while (this.accumulator >= step && this.phase === 'playing') {
      this.accumulator -= step;
      this.elapsed += step;
      for (const target of this.targets) target.flash = Math.max(0, target.flash - step * 4);
      if (!this.ball) continue;
      this.flight += step;
      advanceBall(this.ball, this.targets, step, (type, target) => this.collide(type, target));
      for (const ring of this.rings) {
        if (!ring.collected && Math.hypot(this.ball.x - ring.x, this.ball.y - ring.y) < 20) this.collect(ring);
      }
      if (!this.remaining) {
        this.score += this.balls * 75;
        this.phase = 'victory';
        this.events.push({ type: 'victory' });
      } else if (this.ball.y > drain + radius || this.flight >= FIELD.shotLimit) {
        this.events.push({ type: 'drain', x: this.ball.x, y: Math.min(this.ball.y, drain) });
        this.ball = null;
        if (!this.balls) {
          this.phase = 'gameover';
          this.events.push({ type: 'gameover' });
        }
      }
    }
  }
}

export function runSelfTests() {
  function check(detail, test) {
    try {
      return { pass: Boolean(test()), detail };
    } catch (error) {
      return { pass: false, detail: `${detail}: ${error.message}` };
    }
  }
  const simulate = (game, seconds) => {
    for (let frame = 0; frame < seconds * 120; frame += 1) game.update(step);
  };
  return {
    stages: check('Ten distinct boards load with positive reserves and valid targets.', () =>
      LEVELS.length === 10 && new Set(LEVELS.map(level => level.name)).size === LEVELS.length &&
      LEVELS.every((_, index) => {
        const game = new Game();
        game.load(index);
        return game.balls > 0 && game.targets.every(target => target.hp > 0 && target.x - target.size > left &&
          target.x + target.size < right && target.y - target.size > ceiling);
      })),
    launch: check('A shot spends one ball, advances and cannot launch twice.', () => {
      const game = new Game();
      game.load(0);
      const before = game.balls;
      if (!game.launch() || game.launch()) return false;
      game.update(step);
      return game.balls === before - 1 && game.ball.y < launchY;
    }),
    ricochet: check('The guide finds a bumper and the live shot reflects from it and scores.', () => {
      const game = new Game();
      game.load(0);
      const guide = game.guide();
      game.launch();
      simulate(game, .5);
      return guide.at(-1).hit && game.score > 0 && game.ball.vy > 0 && game.remaining === 5;
    }),
    ring: check('A power ring awards one reserve and can only be collected once.', () => {
      const game = new Game();
      game.load(0);
      const ring = game.rings[0];
      const before = game.balls;
      game.ball = { x: ring.x, y: ring.y, vx: 0, vy: 0 };
      simulate(game, .1);
      return ring.collected && game.balls === before + 1 && game.score === 150;
    }),
    pause: check('Ready and paused boards keep their tick and position frozen.', () => {
      const game = new Game();
      game.update(step);
      if (game.tick !== 0) return false;
      game.load(0);
      game.launch();
      game.update(step);
      const y = game.ball.y;
      game.phase = 'paused';
      simulate(game, .1);
      return game.tick === 1 && game.ball.y === y;
    }),
    outcomes: check('Clearing the last bumper wins and draining the last ball loses.', () => {
      const win = new Game();
      win.load(0);
      win.targets.slice(1).forEach(target => { target.hp = 0; });
      win.remaining = 1;
      win.launch();
      simulate(win, 1);
      const loss = new Game();
      loss.load(0);
      loss.balls = 1;
      loss.launch();
      loss.ball.y = drain + radius;
      loss.ball.vy = speed;
      loss.update(step);
      return win.phase === 'victory' && loss.phase === 'gameover';
    }),
    loop: check('The next circuit mirrors the board and keeps the run score.', () => {
      const game = new Game();
      game.load(LEVELS.length, 'playing', 500, 4);
      return game.lap === 1 && game.score === 500 && game.bestCombo === 4 &&
        game.targets[1].x === width - LEVELS[0].targets[1][1] && game.targets[1].hp === 2;
    }),
  };
}
