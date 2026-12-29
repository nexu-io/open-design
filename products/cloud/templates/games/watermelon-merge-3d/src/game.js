import { BOARD, FRUITS, PHYSICS, STAGES } from './config.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const settleTime = 1.35;

export class Game {
  constructor() {
    this.reset(0, 'title');
  }

  reset(level = this.level, phase = 'playing') {
    this.level = clamp(Math.trunc(level) || 0, 0, STAGES.length - 1);
    this.stage = STAGES[this.level];
    this.width = this.stage.width ?? BOARD.width;
    this.rim = this.stage.rim ?? BOARD.rim;
    this.phase = phase;
    this.fruits = [];
    this.events = [];
    this.aimX = 0;
    this.score = 0;
    this.tick = 0;
    this.drops = 0;
    this.merges = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.highest = 0;
    this.time = 0;
    this.accumulator = 0;
    this.cooldown = 0;
    this.overflow = 0;
    this.settle = 0;
    this.lastMerge = -Infinity;
    for (const [tier, x] of this.stage.seeds ?? []) {
      const fruit = this.add(tier, x, FRUITS[tier].radius);
      fruit.age = 2;
    }
  }

  get current() { return this.stage.drops[this.drops % this.stage.drops.length]; }
  get next() { return this.stage.drops[(this.drops + 1) % this.stage.drops.length]; }
  get remaining() { return this.stage.limit - this.drops; }
  get canDrop() { return this.phase === 'playing' && this.cooldown <= 0 && this.remaining > 0; }

  add(tier, x, y) {
    const r = FRUITS[tier].radius;
    const fruit = { tier, x, y, r, vx: 0, vy: 0, angle: 0, spin: 0, age: 0 };
    this.highest = Math.max(this.highest, tier);
    this.fruits.push(fruit);
    return fruit;
  }

  aim(x) {
    if (this.phase !== 'playing' || !Number.isFinite(x)) return false;
    const edge = this.width / 2 - FRUITS[this.current].radius - .035;
    this.aimX = clamp(x, -edge, edge);
    return true;
  }

  drop(x) {
    if (!this.canDrop) return false;
    this.aim(x);
    const fruit = this.add(this.current, this.aimX, BOARD.drop);
    fruit.vy = -1.8;
    fruit.spin = .38;
    this.drops++;
    this.aim(this.aimX);
    this.cooldown = PHYSICS.cooldown;
    this.events.push({ type: 'drop' });
    return true;
  }

  advance(dt) {
    if (this.phase !== 'playing') return;
    this.accumulator += dt;
    while (this.accumulator + 1e-9 >= PHYSICS.step && this.phase === 'playing') {
      this.accumulator -= PHYSICS.step;
      this.step(PHYSICS.step);
    }
  }

  contain(fruit) {
    const edge = this.width / 2 - fruit.r;
    if (Math.abs(fruit.x) > edge) {
      fruit.x = Math.sign(fruit.x) * edge;
      if (fruit.vx * fruit.x > 0) fruit.vx *= -.39;
    }
    if (fruit.y < fruit.r) {
      fruit.y = fruit.r;
      if (fruit.vy < -.9) {
        if (fruit.vy < -4) this.events.push({ type: 'land', strength: Math.min(1, -fruit.vy / 17) });
        fruit.vy *= -.24;
      } else if (fruit.vy < 0) {
        fruit.vy = 0;
      }
      fruit.vx *= .975;
      fruit.spin = -fruit.vx / fruit.r;
    }
  }

  merge(a, b, i, j) {
    this.fruits.splice(j, 1);
    this.fruits.splice(i, 1);
    const fruit = this.add(a.tier + 1, (a.x + b.x) / 2, (a.y + b.y) / 2);
    fruit.vx = (a.vx + b.vx) * .23;
    fruit.vy = Math.max(.85, (a.vy + b.vy) * .14);
    fruit.spin = (a.spin + b.spin) * .35;
    this.contain(fruit);
    this.combo = this.time - this.lastMerge < .72 ? this.combo + 1 : 1;
    this.bestCombo = Math.max(this.combo, this.bestCombo);
    this.lastMerge = this.time;
    this.merges++;
    const points = FRUITS[fruit.tier].radius > 1 ? (fruit.tier + 1) * 30 : (fruit.tier + 1) * 20;
    this.score += points * this.combo;
    this.events.push({ type: 'merge', x: fruit.x, y: fruit.y, tier: fruit.tier, points: points * this.combo, combo: this.combo });
    if (fruit.tier >= this.stage.goal) this.finish('victory');
  }

  collide(a, b, i, j) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const reach = a.r + b.r;
    if (dx * dx + dy * dy >= reach * reach) return false;
    if (a.tier === b.tier && a.tier < FRUITS.length - 1 && Math.min(a.age, b.age) > .045) {
      this.merge(a, b, i, j);
      return true;
    }
    const distance = Math.hypot(dx, dy);
    const nx = distance > .0001 ? dx / distance : 1;
    const ny = distance > .0001 ? dy / distance : 0;
    const share = b.r ** 2 / (a.r ** 2 + b.r ** 2);
    const correction = Math.max(0, reach - distance - .001) * .86;
    a.x -= nx * correction * share;
    a.y -= ny * correction * share;
    b.x += nx * correction * (1 - share);
    b.y += ny * correction * (1 - share);
    const closing = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (closing < 0) {
      const restitution = closing < -2 ? 1.26 : 1;
      const impulse = -closing * restitution;
      a.vx -= nx * impulse * share;
      a.vy -= ny * impulse * share;
      b.vx += nx * impulse * (1 - share);
      b.vy += ny * impulse * (1 - share);
      a.spin += ny * impulse * .08;
      b.spin -= ny * impulse * .08;
    }
    return false;
  }

  step(dt) {
    this.tick++;
    this.time += dt;
    this.cooldown -= dt;
    for (const fruit of this.fruits) {
      fruit.age += dt;
      fruit.vy = Math.max(-25, fruit.vy - PHYSICS.gravity * dt);
      fruit.vx *= .998;
      fruit.x += fruit.vx * dt;
      fruit.y += fruit.vy * dt;
      fruit.angle += fruit.spin * dt;
      fruit.spin *= .99;
      this.contain(fruit);
    }
    for (let pass = 0; pass < 4 && this.phase === 'playing'; pass++) {
      for (let i = this.fruits.length - 2; i >= 0 && this.phase === 'playing'; i--) {
        for (let j = this.fruits.length - 1; j > i; j--) {
          if (this.collide(this.fruits[i], this.fruits[j], i, j)) break;
        }
      }
      for (const fruit of this.fruits) this.contain(fruit);
    }
    if (this.phase !== 'playing') return;
    const overRim = this.fruits.some(({ y, r, age, vy }) => age > .85 && y + r > this.rim && Math.abs(vy) < 1.7);
    this.overflow = overRim ? this.overflow + dt : Math.max(0, this.overflow - 2 * dt);
    if (this.remaining === 0) {
      const stillMoving = this.fruits.some(({ age, vx, vy }) => age < 1.15 || Math.hypot(vx, vy) > .52);
      this.settle = stillMoving ? 0 : this.settle + dt;
    }
    if (this.overflow >= PHYSICS.overflowTime) this.finish('gameover', 'The fruit crossed the fill line.');
    else if (this.settle >= settleTime) this.finish('gameover', 'You used every drop in this harvest.');
  }

  finish(phase, reason = '') {
    this.phase = phase;
    this.events.push({ type: phase, reason });
  }
}

export function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try { checks[name] = { pass: Boolean(test()), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  }
  check('stage progression', 'Ten distinct stages lead to Watermelon.', () =>
    new Set(STAGES.map(stage => stage.name)).size === 10 &&
    STAGES.every(({ drops, goal }) => drops.every(tier => tier >= 0 && tier < goal)) &&
    STAGES.at(-1).goal === FRUITS.length - 1);
  check('aim and drop', 'Aim clamps to the wall and a drop consumes one fruit.', () => {
    const game = new Game();
    game.reset(0);
    return game.drop(100) && game.fruits[0].x + game.fruits[0].r <= game.width / 2 &&
      game.drops === 1 && !game.drop(0);
  });
  check('bounce and contain', 'A falling fruit bounces and stays in the chamber.', () => {
    const game = new Game();
    game.reset(0);
    game.drop(0);
    let bounced = false;
    for (let frame = 0; frame < 145; frame++) {
      game.advance(PHYSICS.step);
      bounced ||= game.fruits[0].vy > .1;
    }
    return bounced && game.fruits[0].y >= game.fruits[0].r;
  });
  check('evolution and victory', 'A matching pair evolves, scores and reaches the recipe goal.', () => {
    const game = new Game();
    game.reset(0);
    game.add(2, -.35, .7).age = 1;
    game.add(2, .35, .7).age = 1;
    game.advance(PHYSICS.step);
    return game.phase === 'victory' && game.fruits.length === 1 && game.fruits[0].tier === 3 && game.score > 0;
  });
  check('fixed ticks and pause', 'Ticks follow fixed steps and stop while paused.', () => {
    const game = new Game();
    game.reset(0);
    game.advance(PHYSICS.step * 2);
    game.phase = 'paused';
    game.advance(1);
    return game.tick === 2;
  });
  check('overflow timer', 'A supported stack above the fill line ends the run.', () => {
    const game = new Game();
    game.reset(0);
    [9, 8, 9, 8].forEach((tier, i) => { game.add(tier, 0, 1.41 + i * 2.62).age = 2; });
    for (let frame = 0; frame < 240; frame++) game.advance(PHYSICS.step);
    return game.phase === 'gameover';
  });
  check('drop limit', 'The last drop settles before a spent run ends.', () => {
    const game = new Game();
    game.reset(0);
    game.drops = game.stage.limit - 1;
    game.drop(0);
    game.advance(.8);
    const settledLater = game.phase === 'playing';
    game.advance(3);
    return settledLater && game.phase === 'gameover';
  });
  return checks;
}
