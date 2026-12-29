import { FIELD, FOOD_PATTERNS, LEVELS, PREDATORS, RULES } from './config.js';

const { width, surface, floor } = FIELD;
const span = floor - surface;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export class Game {
  constructor() {
    this.phase = 'title';
    this.levelIndex = 0;
    this.tick = 0;
    this.resetStage(0);
  }

  get level() { return LEVELS[this.levelIndex]; }

  resetStage(carry) {
    this.stageScore = carry;
    this.score = carry;
    this.collected = 0;
    this.lives = RULES.lives;
    this.combo = 0;
    this.comboTime = 0;
    this.elapsed = 0;
    this.waveIndex = 0;
    this.waveCycle = 0;
    this.foodRefills = [];
    this.predators = [];
    this.events = [];
    this.player = {
      x: width / 2, y: surface + span * .8, vx: 0, vy: 0,
      facing: 1, evolution: 0, invincible: 0, target: null,
    };
    this.food = FOOD_PATTERNS[this.level.pattern].map((_, index) => this.makeFood(index));
  }

  select(index) {
    if (this.phase !== 'title' || !Number.isInteger(index) || !LEVELS[index]) return false;
    this.levelIndex = index;
    this.resetStage(0);
    return true;
  }

  action(type, options = {}) {
    switch (type) {
      case 'start':
        if (this.phase !== 'title') return false;
        if (options.level !== undefined && !this.select(options.level - 1)) return false;
        this.resetStage(0);
        this.phase = 'playing';
        this.events.push({ type: 'start' });
        return true;
      case 'restart':
        if (this.phase === 'title') return this.action('start', options);
        this.resetStage(this.stageScore);
        this.phase = 'playing';
        this.events.push({ type: 'start' });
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
        if (this.phase !== 'victory' || this.levelIndex >= LEVELS.length - 1) return false;
        this.levelIndex++;
        this.resetStage(this.score);
        this.phase = 'playing';
        this.events.push({ type: 'start' });
        return true;
      case 'title':
        this.phase = 'title';
        this.resetStage(0);
        return true;
      case 'move':
        return this.aim(options.x, options.y ?? options.z);
      default:
        return false;
    }
  }

  aim(x, y) {
    if (this.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    this.player.target = { x: clamp(x, 18, width - 18), y: clamp(y, surface, floor) };
    return true;
  }

  makeFood(index, generation = 0) {
    const [column, row] = FOOD_PATTERNS[this.level.pattern][index];
    return {
      x: width * column + Math.sin((index + 2) * generation * 1.8) * 30,
      y: surface + span * row + Math.sin((index + 1) * generation * 1.3) * 36,
      index, generation,
      gold: (index + this.levelIndex + generation) % 6 === 3,
      age: 0,
    };
  }

  step(dt, direction = null) {
    if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, .05);
    this.tick++;
    this.elapsed += dt;
    this.comboTime = Math.max(0, this.comboTime - dt);
    if (!this.comboTime) this.combo = 0;
    this.swim(dt, direction);
    this.advanceWaves(dt);
    this.advanceFood(dt);
    if (this.phase === 'playing') this.checkPredators();
  }

  swim(dt, direction) {
    const fish = this.player;
    const speed = RULES.speed + fish.evolution * 9;
    fish.invincible = Math.max(0, fish.invincible - dt);
    let vx = 0;
    let vy = 0;
    if (direction && (direction.x || direction.y)) {
      fish.target = null;
      const magnitude = Math.hypot(direction.x, direction.y);
      vx = direction.x / magnitude * speed;
      vy = direction.y / magnitude * speed;
    } else if (fish.target) {
      const dx = fish.target.x - fish.x;
      const dy = fish.target.y - fish.y;
      const distance = Math.hypot(dx, dy);
      if (distance > 8) {
        const thrust = Math.min(speed / distance, 5);
        vx = dx * thrust;
        vy = dy * thrust;
      } else {
        fish.target = null;
      }
    }
    const glide = 1 - Math.exp(-RULES.steering * dt);
    fish.vx += (vx - fish.vx) * glide;
    fish.vy += (vy - fish.vy) * glide;
    if (Math.abs(fish.vx) > 18) fish.facing = Math.sign(fish.vx);
    const current = this.level.current * Math.sin(this.elapsed * .83 + fish.y / 112);
    fish.x = clamp(fish.x + (fish.vx + current) * dt, 18, width - 18);
    fish.y = clamp(fish.y + (fish.vy + current * .23) * dt, surface, floor);
  }

  advanceWaves(dt) {
    let wave = this.level.waves[this.waveIndex];
    while (this.elapsed >= this.waveCycle * this.level.cycle + wave[0] - RULES.warningTime) {
      const [, side, lane, type] = wave;
      const facing = side === 'left' ? 1 : -1;
      const laneY = surface + span * lane;
      this.predators.push({
        x: facing === 1 ? -90 : width + 90, y: laneY, laneY,
        facing, type, age: -RULES.warningTime, phase: this.waveIndex * 2.3,
      });
      this.waveIndex++;
      if (this.waveIndex === this.level.waves.length) {
        this.waveIndex = 0;
        this.waveCycle++;
      }
      wave = this.level.waves[this.waveIndex];
    }
    for (const fish of this.predators) {
      fish.age += dt;
      if (fish.age < 0) continue;
      const spec = PREDATORS[fish.type];
      fish.x += fish.facing * spec.speed * this.level.tempo * dt;
      fish.laneY = clamp(fish.laneY + clamp(this.player.y - fish.y, -1, 1) * spec.pursuit * dt, surface + 22, floor - 22);
      fish.y = fish.laneY + Math.sin(fish.age * spec.frequency + fish.phase) * spec.sway;
    }
    this.predators = this.predators.filter(fish => fish.facing === 1 ? fish.x < width + 100 : fish.x > -100);
  }

  advanceFood(dt) {
    const player = this.player;
    for (const refill of this.foodRefills) {
      refill.delay -= dt;
      if (refill.delay <= 0) this.food.push(this.makeFood(refill.index, refill.generation));
    }
    this.foodRefills = this.foodRefills.filter(refill => refill.delay > 0);
    for (let index = this.food.length - 1; index >= 0; index--) {
      const food = this.food[index];
      food.age += dt;
      if (Math.hypot(player.x - food.x, player.y - food.y) > 19 + player.evolution * 3) continue;
      this.food.splice(index, 1);
      this.foodRefills.push({ index: food.index, generation: food.generation + 1, delay: 2.3 });
      this.collect(food);
      if (this.phase !== 'playing') break;
    }
  }

  collect(food) {
    const amount = food.gold ? 2 : 1;
    this.collected = Math.min(this.level.goal, this.collected + amount);
    this.combo = Math.min(5, this.combo + 1);
    this.comboTime = RULES.comboWindow;
    const points = amount * RULES.foodPoints * this.combo;
    this.score += points;
    this.events.push({ type: 'collect', x: food.x, y: food.y, points, combo: this.combo, gold: food.gold });
    const evolution = RULES.evolution.filter(count => this.collected >= count).length;
    if (evolution > this.player.evolution) {
      this.player.evolution = evolution;
      this.events.push({ type: 'evolve', x: this.player.x, y: this.player.y });
    }
    if (this.collected === this.level.goal) {
      this.phase = 'victory';
      this.events.push({ type: 'win', x: this.player.x, y: this.player.y });
    }
  }

  checkPredators() {
    const player = this.player;
    if (player.invincible) return;
    for (const fish of this.predators) {
      if (fish.age < 0) continue;
      const size = PREDATORS[fish.type].size;
      const dx = (fish.x + fish.facing * size * 2 - player.x) / (size * 9 + 11 + player.evolution * 2);
      const dy = (fish.y - player.y) / (size * 6 + 8 + player.evolution * 2);
      if (dx * dx + dy * dy > 1) continue;
      player.invincible = RULES.invulnerability;
      this.combo = 0;
      this.comboTime = 0;
      this.lives--;
      this.events.push({ type: 'hit', x: player.x, y: player.y });
      if (!this.lives) {
        this.phase = 'gameover';
        this.events.push({ type: 'loss' });
      }
      break;
    }
  }

  drainEvents() {
    return this.events.splice(0);
  }
}
