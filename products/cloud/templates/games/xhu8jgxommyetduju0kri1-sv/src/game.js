import { COLORS, LEVELS, RULES } from './config.js';

const TAU = Math.PI * 2;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const angleDelta = (target, current) => Math.atan2(Math.sin(target - current), Math.cos(target - current));
const distance = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

function makeSnake(x, y, angle, length, color) {
  return {
    x, y, angle, length, color, alive: true, boosting: false, shed: 0,
    brain: 0, heading: angle, respawn: 0,
    body: Array.from({ length: Math.ceil(length) }, (_, i) => ({
      x: x - Math.cos(angle) * i * RULES.bodySpacing,
      y: y - Math.sin(angle) * i * RULES.bodySpacing,
    })),
  };
}

export class Arena {
  constructor(random = Math.random) {
    this.random = random;
    this.levelIndex = 0;
    this.phase = 'ready';
    this.player = null;
    this.tick = 0;
    this.score = 0;
    this.combo = 0;
    this.time = 0;
  }

  get level() { return LEVELS[this.levelIndex]; }
  get size() { return this.level.size; }

  select(index) {
    if (!Number.isInteger(index) || !LEVELS[index]) return false;
    this.levelIndex = index;
    return true;
  }

  start() {
    const center = this.size / 2;
    this.player = makeSnake(center, center, 0, RULES.startingLength, 'mint');
    this.food = [];
    this.bots = Array.from({ length: this.level.rivals }, (_, index) => this.newBot(index));
    this.events = [];
    this.tick = 0;
    this.score = 0;
    this.combo = 0;
    this.time = 0;
    this.lastEat = -Infinity;
    this.reason = '';
    this.phase = 'playing';
    for (let i = 0; i < this.level.food; i++) this.addFood();
    for (let i = 1; i <= 9; i++) {
      this.food.push({ x: center + i * 24, y: center - Math.sin(i * .4) * 12, value: 2, color: COLORS[i % COLORS.length] });
    }
  }

  newBot(index) {
    const center = this.size / 2;
    const angle = (index / this.level.rivals) * TAU + .22 + this.random() * .18;
    const ring = this.size * (.23 + this.random() * .12);
    const x = center + Math.cos(angle) * ring;
    const y = center + Math.sin(angle) * ring;
    const length = 17 + this.levelIndex + Math.floor(this.random() * 12);
    return makeSnake(x, y, angle + Math.PI / 2, length, COLORS[1 + index % (COLORS.length - 1)]);
  }

  addFood() {
    const clustered = this.random() < .62;
    const patch = this.level.patches[Math.floor(this.random() * this.level.patches.length)];
    const x = clustered ? patch[0] * this.size + (this.random() - .5) * 315 : this.random() * this.size;
    const y = clustered ? patch[1] * this.size + (this.random() - .5) * 315 : this.random() * this.size;
    const color = this.random() < .62 ? this.level.colors[Math.floor(this.random() * 2)] : COLORS[Math.floor(this.random() * COLORS.length)];
    this.food.push({ x: clamp(x, 32, this.size - 32), y: clamp(y, 32, this.size - 32), value: this.random() < .14 ? 3 : 2, color });
  }

  guide(bot, index, snakes, dt) {
    bot.brain -= dt;
    if (bot.brain > 0) return;
    bot.brain = .12 + this.random() * .10;
    let nearest = null;
    let best = 370 ** 2;
    for (const pellet of this.food) {
      const range = distance(bot, pellet);
      if (range < best) {
        best = range;
        nearest = pellet;
      }
    }
    const target = nearest ?? this.player;
    let heading = Math.atan2(target.y - bot.y, target.x - bot.x);
    if (index % 3 === 0 && this.levelIndex > 2 && distance(bot, this.player) < 230 ** 2) {
      const lead = 36 + this.levelIndex * 8;
      heading = Math.atan2(this.player.y + Math.sin(this.player.angle) * lead - bot.y,
        this.player.x + Math.cos(this.player.angle) * lead - bot.x);
    }
    const options = [heading, heading + .7, heading - .7, bot.angle + 1.18, bot.angle - 1.18, bot.angle];
    bot.heading = options.reduce((bestOption, option) => {
      const cost = this.routeCost(bot, option, heading, snakes);
      return cost < bestOption.cost ? { angle: option, cost } : bestOption;
    }, { angle: heading, cost: Infinity }).angle;
  }

  routeCost(bot, angle, target, snakes) {
    const cost = Math.abs(angleDelta(angle, target)) + Math.abs(angleDelta(angle, bot.angle)) * .28;
    for (const lead of [36, 74]) {
      const probe = { x: bot.x + Math.cos(angle) * lead, y: bot.y + Math.sin(angle) * lead };
      if (this.outside(probe, 40)) return cost + 10;
      for (const rival of snakes) {
        if (rival !== bot && rival.alive && rival.body.some(point => distance(probe, point) < 28 ** 2)) return cost + 8;
      }
    }
    return cost;
  }

  move(snake, angle, boost, speed, dt) {
    snake.boosting = boost && snake.length > RULES.minimumLength;
    const turn = RULES.turnRate * (snake.boosting ? .82 : 1);
    snake.angle += clamp(angleDelta(angle, snake.angle), -turn * dt, turn * dt);
    const travel = speed * (snake.boosting ? RULES.boostMultiplier : 1) * dt;
    snake.x += Math.cos(snake.angle) * travel;
    snake.y += Math.sin(snake.angle) * travel;
    if (snake.boosting) {
      snake.length = Math.max(RULES.minimumLength, snake.length - RULES.boostDrain * dt);
      snake.shed += RULES.boostDrain * dt;
      if (snake.shed >= 1 && this.food.length < this.level.food + 100) {
        snake.shed -= 1;
        this.food.push({ ...snake.body.at(-1), value: 1, color: snake.color });
      }
    }
    snake.body[0].x = snake.x;
    snake.body[0].y = snake.y;
    for (let i = 1; i < Math.ceil(snake.length); i++) {
      const previous = snake.body[i - 1];
      const point = snake.body[i] ?? (snake.body[i] = { ...previous });
      const dx = previous.x - point.x;
      const dy = previous.y - point.y;
      const gap = Math.hypot(dx, dy);
      if (gap > RULES.bodySpacing) {
        const pull = (gap - RULES.bodySpacing) / gap;
        point.x += dx * pull;
        point.y += dy * pull;
      }
    }
    snake.body.length = Math.ceil(snake.length);
  }

  outside(point, margin) {
    return point.x < margin || point.y < margin || point.x > this.size - margin || point.y > this.size - margin;
  }

  collision(snake, snakes) {
    if (this.outside(snake, RULES.headRadius)) return 'Hit the arena wall';
    for (const rival of snakes) {
      if (rival === snake || !rival.alive) continue;
      if (distance(snake, rival) < 18 ** 2 || rival.body.some(point => distance(snake, point) < 15 ** 2)) return 'Hit a rival';
    }
    return '';
  }

  collect(snake) {
    const player = snake === this.player;
    for (let i = this.food.length - 1; i >= 0; i--) {
      const pellet = this.food[i];
      if (distance(snake, pellet) > (snake.boosting ? 18 : 16) ** 2) continue;
      this.food[i] = this.food.at(-1);
      this.food.pop();
      snake.length = Math.min(player ? this.level.goal : 55, snake.length + pellet.value);
      if (!player) continue;
      this.combo = this.time - this.lastEat <= RULES.comboWindow ? this.combo + 1 : 1;
      this.lastEat = this.time;
      const points = pellet.value * Math.min(this.combo, 5);
      this.score += points;
      this.events.push({ ...pellet, type: 'eat', combo: this.combo, points });
    }
  }

  crash(snake, reason) {
    snake.alive = false;
    snake.respawn = 2.4;
    if (snake === this.player) {
      this.reason = reason;
      this.phase = 'loss';
    } else {
      for (let i = 0; i < snake.body.length && this.food.length < this.level.food + 100; i += 3) {
        this.food.push({ ...snake.body[i], value: 3, color: snake.color });
      }
    }
    this.events.push({ x: snake.x, y: snake.y, color: snake.color, type: 'crash', player: snake === this.player });
  }

  step(dt, input) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    this.tick++;
    this.time += dt;
    if (this.time - this.lastEat > RULES.comboWindow) this.combo = 0;
    this.bots = this.bots.map((bot, index) => {
      if (bot.alive) return bot;
      bot.respawn -= dt;
      if (bot.respawn > 0) return bot;
      const candidate = this.newBot(index);
      const occupied = [this.player, ...this.bots].some(snake => snake.alive && snake.body.some(point => distance(candidate, point) < 140 ** 2));
      return occupied ? bot : candidate;
    });
    const snakes = [this.player, ...this.bots.filter(bot => bot.alive)];
    this.bots.forEach((bot, index) => {
      if (bot.alive) this.guide(bot, index, snakes, dt);
    });
    this.move(this.player, input.angle ?? this.player.angle, input.boost, RULES.speed, dt);
    this.bots.forEach((bot, index) => {
      if (!bot.alive) return;
      const burst = this.levelIndex > 4 && index % 3 === 0 && Math.sin(this.time * 1.8 + index) > .94;
      this.move(bot, bot.heading, burst, RULES.speed * this.level.pace, dt);
    });
    const crashes = snakes.map(snake => this.collision(snake, snakes));
    snakes.forEach((snake, i) => {
      if (crashes[i]) this.crash(snake, crashes[i]);
      else this.collect(snake);
    });
    while (this.food.length < this.level.food) this.addFood();
    if (this.phase === 'playing' && this.player.length >= this.level.goal) {
      this.phase = 'win';
      this.events.push({ x: this.player.x, y: this.player.y, color: 'mint', type: 'win' });
    }
  }

  stats() {
    return {
      score: this.score, level: this.levelIndex + 1, length: Math.floor(this.player?.length ?? 0),
      target: this.level.goal, combo: this.combo, tick: this.tick, time: this.time,
    };
  }
}
