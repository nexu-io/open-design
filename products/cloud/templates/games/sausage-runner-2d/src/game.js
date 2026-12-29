import { LEVELS, RULES } from './config.js';

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const approach = (value, target, amount) =>
  value + clamp(target - value, -amount, amount);

export class Game {
  constructor() {
    this.tick = 0;
    this.phase = 'title';
    this.reset(0);
  }

  reset(index) {
    this.index = index;
    this.x = 0;
    this.z = 0;
    this.verticalSpeed = 0;
    this.speed = this.level.speed;
    this.held = false;
    this.lean = 0;
    this.elapsed = 0;
    this.score = 0;
    this.combo = 0;
    this.cleared = 0;
    this.next = 0;
    this.engaged = false;
    this.releaseQueued = false;
    this.failure = null;
    this.events = [];
  }

  get level() { return LEVELS[this.index]; }
  get hazard() { return this.level.hazards[this.next]; }

  start(index = this.index) {
    this.reset(index);
    this.phase = 'playing';
    return true;
  }

  select(index) {
    if (this.phase !== 'title' || !Number.isInteger(index) || !LEVELS[index]) return false;
    this.reset(index);
    return true;
  }

  action(type) {
    switch (type) {
      case 'start':
        return this.phase === 'title' && this.start();
      case 'restart':
        return this.start();
      case 'next_level':
        return this.phase === 'victory' && this.index < LEVELS.length - 1 && this.start(this.index + 1);
      case 'title':
        this.reset(this.index);
        this.phase = 'title';
        return true;
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.held = false;
        this.releaseQueued = false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'hold':
        if (this.phase !== 'playing') return false;
        this.held = true;
        return true;
      case 'release':
        if (this.phase !== 'playing') return false;
        this.releaseQueued ||= this.held;
        this.held = false;
        return true;
      default:
        return false;
    }
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    this.elapsed += dt;
    const hazard = this.hazard;
    const distance = hazard ? hazard.x - this.x : Infinity;
    if (this.releaseQueued && hazard?.type === 'pan' && this.z === 0 &&
        distance >= RULES.jumpNear && distance <= RULES.jumpFar) {
      this.verticalSpeed = RULES.jumpSpeed;
      this.events.push({ type: 'jump' });
    }
    this.releaseQueued = false;

    const sliding = this.held && this.z === 0 && this.verticalSpeed <= 0;
    this.lean = approach(this.lean, Number(sliding), dt * (sliding ? 13 : 10));
    this.speed = approach(this.speed, this.level.speed * (sliding ? RULES.slideSpeed : 1), dt * RULES.acceleration);
    if (this.z > 0 || this.verticalSpeed > 0) {
      this.z = Math.max(0, this.z + this.verticalSpeed * dt);
      this.verticalSpeed -= RULES.gravity * dt;
      if (this.z === 0) {
        this.verticalSpeed = 0;
        this.events.push({ type: 'land' });
      }
    }

    this.x = Math.min(this.level.length, this.x + this.speed * dt);
    if (hazard && !this.checkHazard(hazard)) return;
    if (this.x >= this.level.length) {
      this.score += 500 + (this.cleared === this.level.hazards.length ? 250 : 0);
      this.phase = 'victory';
      this.events.push({ type: 'win' });
    }
  }

  checkHazard(hazard) {
    const gap = Math.abs(hazard.x - this.x);
    const edge = hazard.halfWidth + RULES.halfWidth;
    if (gap <= edge) {
      const height = RULES.runHeight + (RULES.slideHeight - RULES.runHeight) * this.lean;
      const hit = hazard.type === 'knife' ? height + this.z > RULES.bladeClearance
        : hazard.type === 'pan' ? this.z < RULES.panClearance
          : this.held || this.speed < this.level.speed * RULES.burnerSpeed;
      if (hit) {
        this.failure = hazard.type;
        this.phase = 'gameover';
        this.events.push({ type: 'hit', hazard: hazard.type });
        return false;
      }
      if (!this.engaged) {
        this.engaged = true;
        this.events.push({ type: 'dodge', hazard: hazard.type });
      }
    }
    if (this.x > hazard.x + edge) {
      this.next++;
      this.engaged = false;
      this.cleared++;
      this.combo++;
      const points = hazard.points + 25 * (Math.min(this.combo, RULES.comboCap) - 1);
      this.score += points;
      this.events.push({ type: 'clear', hazard: hazard.type, points, combo: this.combo });
    }
    return true;
  }

  drainEvents() {
    return this.events.splice(0);
  }
}

function drive(game, stop = () => false) {
  for (let i = 0; i < 3000 && game.phase === 'playing' && !stop(game); i++) {
    const hazard = game.hazard;
    const gap = hazard ? hazard.x - game.x : Infinity;
    if (hazard?.type === 'knife' && gap < RULES.bladeTiming) game.action('hold');
    else if (hazard?.type === 'pan' && gap > 69 && gap < 138) game.action('hold');
    else if (game.held) game.action('release');
    game.step(RULES.step);
    game.drainEvents();
  }
}

export function runSelfTests() {
  function check(test, detail) {
    try {
      return { pass: Boolean(test()), detail };
    } catch (error) {
      return { pass: false, detail: error.message };
    }
  }
  return {
    lifecycle: check(() => {
      const game = new Game();
      if (!game.action('start')) return false;
      game.step(RULES.step);
      const { x, tick } = game;
      game.action('pause');
      game.step(RULES.step);
      const frozen = game.x === x && game.tick === tick;
      game.action('resume');
      game.step(RULES.step);
      return frozen && game.x > x && game.tick === tick + 1;
    }, 'Pause freezes distance and ticks. Resume advances both.'),
    knife: check(() => {
      const standing = new Game();
      standing.start();
      while (standing.phase === 'playing') standing.step(RULES.step);
      const sliding = new Game();
      sliding.start();
      drive(sliding, state => state.cleared === 1);
      return standing.failure === 'knife' && sliding.cleared === 1;
    }, 'An upright runner hits the blade. A slider clears it.'),
    pan: check(() => {
      const missed = new Game();
      missed.start(1);
      missed.action('hold');
      missed.action('release');
      while (missed.phase === 'playing') missed.step(RULES.step);
      const timed = new Game();
      timed.start(1);
      drive(timed, state => state.cleared === 1);
      return missed.failure === 'pan' && timed.cleared === 1;
    }, 'Early release misses the pan. A release in the gold zone clears it.'),
    burner: check(() => {
      const slow = new Game();
      slow.start(5);
      slow.action('hold');
      while (slow.phase === 'playing') slow.step(RULES.step);
      const sprint = new Game();
      sprint.start(5);
      drive(sprint, state => state.cleared === 1);
      return slow.failure === 'burner' && sprint.cleared === 1;
    }, 'Holding overheats the runner. Sprinting clears the burner.'),
    playlist: check(() => LEVELS.every((level, index) => {
      const game = new Game();
      game.start(index);
      drive(game);
      return game.phase === 'victory' && game.cleared === level.hazards.length &&
        game.score > 750 && game.x === level.length;
    }), 'All ten handcrafted courses can be cleared with the documented controls.'),
    reset: check(() => {
      const game = new Game();
      game.start();
      drive(game);
      if (!game.action('next_level') || game.index !== 1 || game.score !== 0) return false;
      game.action('hold');
      game.step(RULES.step);
      game.action('restart');
      return game.index === 1 && game.x === 0 && !game.held && game.events.length === 0;
    }, 'Next stage and retry reset the run while preserving the selected stage.'),
  };
}
