import { AUTO_INTERVALS, FIELD, LEVELS, UPGRADES, clamp, makePegs, payoutMultiplier } from './config.js';

const { width, left, right, gate, floor, ballRadius, pegRadius, gravity, step } = FIELD;
const contactRadius = ballRadius + pegRadius;

export class PlinkoGame {
  constructor(random = Math.random) {
    this.random = random;
    this.choose(0, 'relaxed');
  }

  choose(index, mode = this.mode) {
    this.index = clamp(Number.isInteger(index) ? index : 0, 0, LEVELS.length - 1);
    this.level = LEVELS[this.index];
    this.mode = mode === 'rush' ? 'rush' : 'relaxed';
    this.phase = 'title';
    this.wallet = 0;
    this.upgrades = { value: 0, split: 0, auto: 0 };
    this.resetBoard();
  }

  resetBoard() {
    this.score = 0;
    this.tick = 0;
    this.landed = 0;
    this.remaining = this.level.seconds;
    this.nextDrop = 0;
    this.autoLeft = AUTO_INTERVALS[this.upgrades.auto];
    this.elapsed = 0;
    this.accumulator = 0;
    this.aim = width / 2;
    this.balls = [];
    this.pegs = makePegs(this.level);
    this.slotFlashes = this.level.slots.map(() => 0);
    this.events = [];
  }

  start() {
    if (this.phase !== 'title') return false;
    this.phase = 'playing';
    return true;
  }

  restart() {
    this.choose(this.index, this.mode);
    return this.start();
  }

  nextLevel() {
    if (this.phase !== 'victory' || this.index >= LEVELS.length - 1) return false;
    this.level = LEVELS[++this.index];
    this.resetBoard();
    this.phase = 'playing';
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

  setAim(position) {
    if (Number.isFinite(position)) this.aim = clamp(position, left + 23, right - 23);
  }

  drop(position, automatic = false) {
    if (this.phase !== 'playing' || (!automatic && this.nextDrop > 0) || this.balls.length >= FIELD.maxBalls) return false;
    if (!automatic) this.setAim(position);
    const launchX = automatic && Number.isFinite(position) ? clamp(position, left + 23, right - 23) : this.aim;
    const count = Math.min(1 + this.upgrades.split, FIELD.maxBalls - this.balls.length);
    for (let i = 0; i < count; i++) {
      const spread = i - (count - 1) / 2;
      this.balls.push({
        x: launchX + spread * 13 + (this.random() - 0.5) * 3,
        y: 53 - Math.abs(spread) * 4,
        vx: spread * 43 + (this.random() - 0.5) * 75,
        vy: 55, age: 0, trail: [], hue: (this.tick + i) % 3,
      });
    }
    if (!automatic) this.nextDrop = FIELD.dropInterval;
    this.events.push({ type: 'drop', x: launchX, y: 53 });
    return true;
  }

  price(kind) {
    return Object.hasOwn(UPGRADES, kind) ? UPGRADES[kind][this.upgrades[kind]] : undefined;
  }

  buy(kind) {
    const price = this.price(kind);
    if (this.phase !== 'playing' || price === undefined || this.wallet < price) return false;
    this.wallet -= price;
    this.upgrades[kind]++;
    if (kind === 'auto') this.autoLeft = AUTO_INTERVALS[this.upgrades.auto];
    this.events.push({ type: 'buy' });
    return true;
  }

  advance(dt) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    this.accumulator += Math.min(dt, 0.05);
    while (this.accumulator >= step && this.phase === 'playing') {
      this.accumulator -= step;
      this.simulate();
    }
  }

  simulate() {
    this.tick++;
    this.elapsed += step;
    this.nextDrop -= step;
    this.remaining = Math.max(0, this.remaining - step);
    const interval = AUTO_INTERVALS[this.upgrades.auto];
    if (interval) {
      this.autoLeft -= step;
      if (this.autoLeft <= 0) {
        this.drop(this.aim + (this.random() - 0.5) * 175, true);
        this.autoLeft += interval;
      }
    }
    for (const peg of this.pegs) peg.flash = Math.max(0, peg.flash - step * 4);
    for (let i = 0; i < this.slotFlashes.length; i++) this.slotFlashes[i] = Math.max(0, this.slotFlashes[i] - step * 2.6);

    let active = 0;
    for (const ball of this.balls) {
      this.moveBall(ball);
      if (ball.y >= floor) this.land(ball);
      else this.balls[active++] = ball;
    }
    this.balls.length = active;
    if (this.score >= this.level.goal) {
      this.phase = 'victory';
      this.events.push({ type: 'victory' });
    } else if (this.mode === 'rush' && this.remaining <= 0) {
      this.phase = 'gameover';
      this.events.push({ type: 'timeout' });
    }
  }

  moveBall(ball) {
    ball.age += step;
    if (this.tick % 3 === 0) {
      ball.trail.unshift({ x: ball.x, y: ball.y });
      if (ball.trail.length > 5) ball.trail.pop();
    }
    ball.vy = Math.min(495, ball.vy + gravity * step);
    ball.vx *= 0.998;
    ball.x += ball.vx * step;
    ball.y += ball.vy * step;
    if (ball.x < left + ballRadius || ball.x > right - ballRadius) {
      ball.x = clamp(ball.x, left + ballRadius, right - ballRadius);
      ball.vx *= -0.65;
    }
    for (const peg of this.pegs) {
      const dy = ball.y - peg.y;
      const dx = ball.x - peg.x;
      if (Math.abs(dy) >= contactRadius || Math.abs(dx) >= contactRadius) continue;
      const distance = Math.hypot(dx, dy);
      if (distance >= contactRadius) continue;
      const nx = distance ? dx / distance : 1;
      const ny = distance ? dy / distance : 0;
      ball.x = peg.x + nx * (contactRadius + 0.02);
      ball.y = peg.y + ny * (contactRadius + 0.02);
      const impact = ball.vx * nx + ball.vy * ny;
      if (impact >= 0) continue;
      ball.vx -= nx * impact * 1.5;
      ball.vy -= ny * impact * 1.5;
      ball.vx += (Math.abs(nx) < 0.21 ? (this.random() < 0.5 ? -1 : 1) * 62 : nx * 14);
      if (ball.age > 5) {
        ball.vx += (ball.x < width / 2 ? -1 : 1) * 85;
        ball.vy = Math.max(ball.vy, -32);
      }
      if (impact < -52 && peg.flash < 0.55) {
        peg.flash = 1;
        this.events.push({ type: 'peg', x: peg.x, y: peg.y, row: peg.row, power: -impact });
      }
    }
    if (ball.y > gate - ballRadius) {
      const slotWidth = (right - left) / this.level.slots.length;
      const divider = Math.round((ball.x - left) / slotWidth);
      if (divider > 0 && divider < this.level.slots.length) {
        const line = left + divider * slotWidth;
        if (Math.abs(ball.x - line) < ballRadius + 1) {
          const side = (ball.x - ball.vx * step < line) ? -1 : 1;
          ball.x = line + side * (ballRadius + 1);
          ball.vx = side * Math.abs(ball.vx) * 0.45;
        }
      }
    }
  }

  land(ball) {
    const slots = this.level.slots;
    const slot = clamp(Math.floor((ball.x - left) / (right - left) * slots.length), 0, slots.length - 1);
    const combo = ++this.landed % 5 === 0;
    const payout = Math.round(slots[slot] * payoutMultiplier(this.upgrades.value) * (combo ? 1.5 : 1));
    this.score += payout;
    this.wallet += payout;
    this.slotFlashes[slot] = 1;
    this.events.push({ type: 'land', x: ball.x, y: floor, slot, payout, combo, jackpot: slots[slot] === Math.max(...slots) });
  }

  drainEvents() {
    return this.events.splice(0);
  }
}
