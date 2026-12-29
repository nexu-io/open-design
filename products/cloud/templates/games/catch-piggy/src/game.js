import { LEVELS, RULES, TOYS, WIDTH } from './config.js';

const spawnColumns = {
  spread: [0, 3, 1, 4, 2, 5],
  steps: [1, 2, 3, 4, 5, 0],
  valley: [0, 5, 1, 4, 2, 3],
  split: [0, 1, 4, 5, 2, 3],
};

function randomSource(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export class Game {
  constructor(height = 780) {
    this.height = height;
    this.level = 0;
    this.tick = 0;
    this.reset('title');
  }

  get floor() { return this.height - (this.phase === 'title' ? 194 : 162); }
  get ceiling() { return this.phase === 'title' ? 260 : 133; }
  get full() { return this.tray.length >= RULES.traySize; }

  resize(height) {
    if (height === this.height) return;
    const change = height - this.height;
    this.height = height;
    for (const toy of this.toys) {
      toy.y = Math.max(this.ceiling + toy.r, Math.min(this.floor - toy.r, toy.y + change));
    }
  }

  select(level) {
    if (!Number.isInteger(level) || level < 0 || level >= LEVELS.length) return false;
    this.level = level;
    this.reset('title');
    return true;
  }

  reset(phase = 'playing') {
    const design = LEVELS[this.level];
    const random = randomSource(design.seed);
    this.phase = phase;
    this.time = design.seconds;
    this.score = 0;
    this.combo = 0;
    this.comboLeft = 0;
    this.freezeLeft = 0;
    this.fullLeft = RULES.fullTime;
    this.elapsed = 0;
    this.matched = 0;
    this.stock = { ...RULES.boostStock };
    this.tray = [];
    this.events = [];
    const order = Object.entries(design.sets).flatMap(([type, count]) => Array(count * RULES.matchSize).fill(type));
    this.total = order.length;
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const columns = spawnColumns[design.pattern];
    // The title uses a curated handful of oversized toys. Play uses the full seeded pile.
    const types = phase === 'title' ? ['bear', 'duck', 'rocket', 'pig', 'ball', 'star', 'duck', 'bear', 'pig', 'ball', 'pig', 'star', 'bear', 'duck', 'rocket', 'pig', 'ball', 'pig'] : order;
    this.toys = types.map((type, index) => {
      const col = columns[index % columns.length];
      const row = Math.floor(index / columns.length);
      const r = phase === 'title' ? 34 + random() * 6 : RULES.radius + random() * 3 - (order.length > 39 ? 4 : 0);
      return {
        id: index + 1, type, r,
        x: 58 + col * 54 + (random() - .5) * 28,
        y: Math.max(this.ceiling + r, this.floor - 28 - row * 43 - random() * 23),
        vx: (random() - .5) * 180, vy: -80 - random() * 100,
        angle: (random() - .5) * 1.15, spin: (random() - .5) * 4,
      };
    });
    this.events.push({ type: 'reset' });
  }

  visibleToy(x, y) {
    for (let i = this.toys.length - 1; i >= 0; i--) {
      const toy = this.toys[i];
      const dx = x - toy.x;
      const dy = y - toy.y;
      const cos = Math.cos(toy.angle);
      const sin = Math.sin(toy.angle);
      const localX = (dx * cos + dy * sin) / toy.r;
      const localY = (dy * cos - dx * sin) / toy.r;
      if (Math.hypot(localX, localY) <= 1.03) return toy;
    }
    return null;
  }

  pick(toy) {
    if (this.phase !== 'playing' || this.full) return false;
    const index = this.toys.indexOf(toy);
    if (index < 0) return false;
    this.toys.splice(index, 1);
    this.tray.push(toy);
    this.events.push({ type: 'pick', toy: { ...toy }, slot: this.tray.length - 1 });
    this.resolve(toy.type);
    return true;
  }

  resolve(type) {
    const group = this.tray.filter(toy => toy.type === type);
    if (group.length >= RULES.matchSize) {
      const match = group.slice(0, RULES.matchSize);
      const slots = match.map(toy => this.tray.indexOf(toy));
      this.tray = this.tray.filter(toy => !match.includes(toy));
      this.combo = this.comboLeft > 0 ? this.combo + 1 : 1;
      this.comboLeft = RULES.comboTime;
      const points = RULES.points * Math.min(this.combo, 5);
      this.score += points;
      this.matched += match.length;
      this.events.push({ type: 'match', toyType: type, slots, points, combo: this.combo });
    }
    if (this.full) this.events.push({ type: 'full' });
    else this.fullLeft = RULES.fullTime;
    if (this.matched === this.total) this.finish('victory', 'clear');
  }

  autoTarget() {
    const choices = Object.keys(TOYS).map(type => {
      const count = this.tray.filter(toy => toy.type === type).length;
      return { type, count, needed: RULES.matchSize - count };
    });
    return choices.sort((a, b) => b.count - a.count)
      .find(({ type, count, needed }) => (!this.full || count > 0) &&
        this.toys.filter(toy => toy.type === type).length >= needed);
  }

  canBoost(type) {
    if (this.phase !== 'playing' || !this.stock[type]) return false;
    if (type === 'freeze') return this.freezeLeft <= 0;
    if (type === 'pop_out') return this.tray.length > 0;
    return type === 'auto_match' && Boolean(this.autoTarget());
  }

  boost(type) {
    if (!this.canBoost(type)) return false;
    this.stock[type]--;
    this.events.push({ type });
    if (type === 'freeze') this.freezeLeft = RULES.freezeTime;
    if (type === 'pop_out') {
      const toy = this.tray.pop();
      Object.assign(toy, { x: WIDTH / 2, y: this.floor - 72, vx: -155, vy: -345, spin: -4 });
      this.toys.push(toy);
      this.fullLeft = RULES.fullTime;
    }
    if (type === 'auto_match') {
      const target = this.autoTarget();
      const group = this.toys.filter(toy => toy.type === target.type).slice(-target.needed);
      this.toys = this.toys.filter(toy => !group.includes(toy));
      this.tray.push(...group);
      this.resolve(target.type);
    }
    return true;
  }

  finish(phase, reason) {
    this.phase = phase;
    this.reason = reason;
    this.events.push({ type: phase });
  }

  step(dt) {
    if (this.phase === 'title') {
      this.elapsed += dt;
      this.physics(dt);
      return;
    }
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    this.comboLeft = Math.max(0, this.comboLeft - dt);
    const active = Math.max(0, dt - this.freezeLeft);
    this.freezeLeft = Math.max(0, this.freezeLeft - dt);
    this.time = Math.max(0, this.time - active);
    if (this.full) this.fullLeft = Math.max(0, this.fullLeft - active);
    if (this.time === 0) this.finish('gameover', 'time');
    else if (this.fullLeft === 0) this.finish('gameover', 'tray');
    else this.physics(dt);
  }

  physics(dt) {
    const steps = Math.max(1, Math.ceil(dt * 120));
    const delta = dt / steps;
    const ceiling = this.ceiling;
    const floor = this.floor;
    for (let step = 0; step < steps; step++) {
      for (const toy of this.toys) {
        toy.vy += RULES.gravity * delta;
        toy.x += toy.vx * delta;
        toy.y += toy.vy * delta;
        toy.angle += toy.spin * delta;
        toy.spin *= Math.pow(.14, delta);
      }
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < this.toys.length; i++) {
          const a = this.toys[i];
          for (let j = i + 1; j < this.toys.length; j++) {
            const b = this.toys[j];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const reach = (a.r + b.r) * .81;
            const square = dx * dx + dy * dy;
            if (square >= reach * reach) continue;
            const distance = Math.sqrt(square);
            const nx = distance ? dx / distance : 1;
            const ny = distance ? dy / distance : 0;
            const overlap = (reach - distance) * .50;
            a.x -= nx * overlap;
            a.y -= ny * overlap;
            b.x += nx * overlap;
            b.y += ny * overlap;
            const speed = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
            if (speed >= 0) continue;
            const impulse = -speed * .57;
            a.vx -= impulse * nx;
            a.vy -= impulse * ny;
            b.vx += impulse * nx;
            b.vy += impulse * ny;
            a.spin -= ny * impulse * .008;
            b.spin += ny * impulse * .008;
          }
          const side = 23 + a.r * .81;
          if (a.x < side || a.x > WIDTH - side) {
            a.x = Math.max(side, Math.min(WIDTH - side, a.x));
            a.vx *= -.38;
          }
          if (a.y < ceiling + a.r * .81) {
            a.y = ceiling + a.r * .81;
            a.vy = Math.max(0, a.vy);
          }
          if (a.y > floor - a.r * .81) {
            a.y = floor - a.r * .81;
            a.vy = a.vy > 35 ? a.vy * -.27 : 0;
            a.vx *= .95;
          }
        }
      }
    }
  }
}
