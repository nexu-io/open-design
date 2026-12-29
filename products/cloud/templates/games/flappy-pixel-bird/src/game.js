import { FIELD, FLIGHT, STAGES, ENDLESS, clamp } from './config.js';

export function pipeEdges(pipe) {
  return { top: pipe.y - pipe.gap / 2, bottom: pipe.y + pipe.gap / 2 };
}

function hitsPipe(bird, pipe) {
  const { radius, pipeWidth, lip, capHeight } = FLIGHT;
  const { top, bottom } = pipeEdges(pipe);
  const intersects = (left, right, upper, lower) =>
    Math.hypot(bird.x - clamp(bird.x, left, right), bird.y - clamp(bird.y, upper, lower)) < radius;

  return intersects(pipe.x, pipe.x + pipeWidth, top - capHeight, top)
    || intersects(pipe.x, pipe.x + pipeWidth, bottom, bottom + capHeight)
    || intersects(pipe.x + lip, pipe.x + pipeWidth - lip, 0, top - capHeight)
    || intersects(pipe.x + lip, pipe.x + pipeWidth - lip, bottom + capHeight, FIELD.floor);
}

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.tick = 0;
    this.level = 0;
    this.endless = false;
    this.reset('title');
  }

  get stage() { return STAGES[this.level]; }
  get goal() { return this.endless ? 0 : this.stage.route.length; }
  get tier() { return this.endless ? Math.min(STAGES.length - 1, Math.floor(this.score / ENDLESS.gatesPerTier)) : this.level; }

  reset(phase) {
    this.phase = phase;
    this.player = { x: FLIGHT.x, y: FLIGHT.startY, velocity: 0 };
    this.pipes = [];
    this.events = [];
    this.score = 0;
    this.combo = 0;
    this.perfects = 0;
    this.seconds = 0;
    this.distance = 0;
    this.spawned = 0;
    this.lastOffset = 0;
    if (phase === 'playing') this.fillPipes();
  }

  fillPipes() {
    const tuning = STAGES[this.tier];
    let x = this.pipes.length ? this.pipes.at(-1).x + tuning.spacing : FLIGHT.firstPipe;
    while (x <= FIELD.width + STAGES[0].spacing && (this.endless || this.spawned < this.goal)) {
      let offset = tuning.route[this.spawned];
      if (this.endless) {
        const rise = (this.random() * 2 - 1) * ENDLESS.rise;
        offset = clamp(this.lastOffset + rise, -ENDLESS.range, ENDLESS.range);
      }
      this.pipes.push({ x, y: FLIGHT.startY + offset, gap: tuning.gap, cleared: false });
      this.lastOffset = offset;
      this.spawned += 1;
      x += tuning.spacing;
    }
  }

  action(type, data = {}) {
    switch (type) {
      case 'select_level':
        if (this.phase !== 'title') return false;
        if (data.level === 'endless' || data.mode === 'endless') {
          this.endless = true;
        } else {
          if (!Number.isInteger(data.level) || !STAGES[data.level - 1]) return false;
          this.level = data.level - 1;
          this.endless = false;
        }
        return true;
      case 'start':
        if (this.phase !== 'title') return false;
        this.reset('playing');
        return this.action('flap');
      case 'restart':
        this.reset('playing');
        return this.action('flap');
      case 'title':
        this.reset('title');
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
        if (this.phase !== 'victory' || this.endless || this.level + 1 >= STAGES.length) return false;
        this.level += 1;
        return this.action('restart');
      case 'flap':
      case 'jump':
        if (this.phase !== 'playing') return false;
        this.player.velocity = FLIGHT.lift;
        this.emit('flap');
        return true;
      default:
        return false;
    }
  }

  emit(type) {
    this.events.push({ type, x: this.player.x, y: this.player.y, combo: this.combo });
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick += 1;
    this.seconds += dt;
    const bird = this.player;
    bird.velocity = Math.min(FLIGHT.maxFall, bird.velocity + FLIGHT.gravity * dt);
    bird.y += bird.velocity * dt;
    const travel = STAGES[this.tier].speed * dt;
    this.distance += travel;
    for (const pipe of this.pipes) pipe.x -= travel;

    if (bird.y - FLIGHT.radius < FIELD.ceiling || bird.y + FLIGHT.radius > FIELD.floor
        || this.pipes.some(pipe => hitsPipe(bird, pipe))) {
      bird.y = clamp(bird.y, FIELD.ceiling + FLIGHT.radius, FIELD.floor - FLIGHT.radius);
      this.phase = 'gameover';
      this.emit('hit');
      return;
    }

    for (const pipe of this.pipes) {
      if (pipe.cleared || bird.x - FLIGHT.radius <= pipe.x + FLIGHT.pipeWidth) continue;
      pipe.cleared = true;
      this.score += 1;
      const perfect = Math.abs(bird.y - pipe.y) <= FLIGHT.perfectRadius;
      this.combo = perfect ? this.combo + 1 : 0;
      if (perfect) this.perfects += 1;
      this.emit(perfect ? 'perfect' : 'score');
      if (this.score === this.goal) {
        this.phase = 'victory';
        this.emit('win');
        return;
      }
    }

    while (this.pipes.length && this.pipes[0].x + FLIGHT.pipeWidth < -12) this.pipes.shift();
    this.fillPipes();
  }
}
