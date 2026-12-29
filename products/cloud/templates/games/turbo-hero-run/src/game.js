import { LEVELS, RULES, VIEW } from './config.js';

const terminal = { win: 'win', loss: 'loss' };
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export class Sprint {
  constructor(notify = () => {}) {
    this.notify = notify;
    this.tick = 0;
    this.reset(0, 'ready');
  }

  reset(level = this.level, phase = 'playing') {
    this.level = clamp(level, 0, LEVELS.length - 1);
    this.track = LEVELS[this.level];
    this.phase = phase;
    this.z = 0;
    this.speed = this.track.speed;
    this.lane = 1;
    this.y = VIEW.lanes[1];
    this.height = 0;
    this.verticalSpeed = 0;
    this.health = RULES.maxHealth;
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.comboLeft = 0;
    this.boost = 0;
    this.charges = 1;
    this.slide = 0;
    this.invulnerable = 0;
    this.stumble = 0;
    this.fall = 0;
    this.gapExit = 0;
    this.elapsed = 0;
    this.front = 0;
    this.resolved = new Set();
    this.collected = new Set();
  }

  action(input) {
    const name = typeof input === 'string' ? input : input?.type ?? input?.action;
    if (name === 'select_level' || (name === 'start' && this.phase === 'ready')) {
      const level = Number(input?.level ?? this.level + 1);
      if (!Number.isInteger(level) || level < 1 || level > LEVELS.length) return false;
      if (name === 'select_level' && this.phase !== 'ready') return false;
      this.reset(level - 1, name === 'start' ? 'playing' : 'ready');
      if (name === 'start') this.emit('start');
      return true;
    }
    if (name === 'menu') {
      this.reset(this.level, 'ready');
      return true;
    }
    if (name === 'restart' || (name === 'next_level' && this.phase === 'win' && this.level < LEVELS.length - 1)) {
      this.reset(this.level + Number(name === 'next_level'));
      this.emit('start');
      return true;
    }
    if (name === 'pause' && this.phase === 'playing') {
      this.phase = 'paused';
      return true;
    }
    if (name === 'resume' && this.phase === 'paused') {
      this.phase = 'playing';
      return true;
    }
    if (this.phase !== 'playing' || this.fall > 0) return false;

    if (name === 'up' || name === 'down' || name === 'left' || name === 'right') {
      const direction = name === 'up' || name === 'left' ? -1 : 1;
      const lane = clamp(this.lane + direction, 0, VIEW.lanes.length - 1);
      if (lane === this.lane) return false;
      this.lane = lane;
      this.emit('dodge');
      return true;
    }
    if (name === 'jump' && this.height === 0) {
      this.slide = 0;
      this.verticalSpeed = RULES.jumpSpeed;
      this.height = 0.01;
      this.emit('jump');
      return true;
    }
    if (name === 'slide' && this.height === 0 && this.slide === 0) {
      this.slide = RULES.slideTime;
      this.emit('slide');
      return true;
    }
    if ((name === 'boost' || name === 'dash') && this.charges > 0 && this.boost <= 0.12) {
      this.charges--;
      this.boost = RULES.boostTime;
      this.emit('boost');
      return true;
    }
    return false;
  }

  emit(type, detail = {}) {
    this.notify({ type, y: this.y - this.height, ...detail });
  }

  addCombo(points, type) {
    this.combo++;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.comboLeft = RULES.comboTime;
    const award = points * Math.min(this.combo, 8);
    this.score += award;
    this.emit(type, { award, combo: this.combo });
  }

  hurt() {
    if (this.invulnerable > 0) return false;
    this.health--;
    this.combo = 0;
    this.boost = 0;
    this.stumble = 0.58;
    this.invulnerable = RULES.invulnerability;
    this.emit('hit');
    if (this.health === 0) this.end('loss');
    return true;
  }

  end(phase) {
    this.phase = phase;
    if (phase === 'win') this.score += this.health * 100;
    this.emit(phase);
  }

  collide(previous) {
    const obstacles = this.track.obstacles;
    while (this.front < obstacles.length) {
      const item = obstacles[this.front];
      if (item.z + item.width >= previous) break;
      this.front++;
    }
    for (let index = this.front; index < obstacles.length; index++) {
      const item = obstacles[index];
      if (item.z > this.z) break;
      if (this.resolved.has(index)) continue;
      if (item.type === 'gap') {
        if (this.z >= item.z + item.width && this.height >= RULES.gapClearance) {
          this.resolved.add(index);
          this.addCombo(75, 'clear');
        } else if (this.height < RULES.gapClearance) {
          this.resolved.add(index);
          this.hurt();
          if (this.phase === 'playing') {
            this.fall = RULES.gapRespawn;
            this.gapExit = item.z + item.width + 0.3;
            this.emit('fall');
          }
          return;
        }
        continue;
      }
      this.resolved.add(index);
      if (Math.abs(this.y - VIEW.lanes[item.lane]) > 39) continue;

      if (item.type === 'crate' && this.height < 47) {
        this.collected.add(index);
        this.addCombo(100, 'smash');
      } else if (item.type === 'boost' && this.height < 63) {
        this.collected.add(index);
        this.boost = RULES.boostTime;
        this.charges = 1;
        this.addCombo(150, 'pickup');
      } else if (item.type === 'barrier' && this.height < 53) {
        this.hurt();
      } else if (item.type === 'beam' && this.slide === 0 && this.height < 78) {
        this.hurt();
      }
      if (this.phase !== 'playing') return;
    }
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.elapsed += dt;
    this.y += (VIEW.lanes[this.lane] - this.y) * (1 - Math.exp(-RULES.laneEase * dt));
    for (const timer of ['slide', 'boost', 'stumble', 'invulnerable', 'comboLeft']) {
      this[timer] = Math.max(0, this[timer] - dt);
    }
    if (this.comboLeft === 0) this.combo = 0;

    if (this.fall > 0) {
      this.fall = Math.max(0, this.fall - dt);
      if (this.fall === 0) {
        this.z = this.gapExit;
        this.height = 0;
        this.verticalSpeed = 0;
      }
      return;
    }
    if (this.height > 0) {
      this.verticalSpeed -= RULES.gravity * dt;
      this.height = Math.max(0, this.height + this.verticalSpeed * dt);
    }
    const previous = this.z;
    this.speed = this.track.speed * (this.stumble > 0 ? 0.69 : this.boost > 0 ? RULES.boostFactor : 1);
    this.z = Math.min(this.track.length, this.z + this.speed * dt);
    this.score += Math.floor(this.z) - Math.floor(previous);
    this.collide(previous);
    if (this.z >= this.track.length && this.phase === 'playing') this.end('win');
  }

  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.phase === 'ready' ? 0 : (this.y - VIEW.lanes[1]) / 25, z: this.z } },
      phase: this.phase,
      result: terminal[this.phase] ?? null,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, distance: this.z,
      health: this.health, combo: this.combo, bestCombo: this.bestCombo,
      speed: this.speed, elapsed: this.elapsed, boost: this.boost, charges: this.charges,
      lane: this.lane + 1, jumpHeight: this.height, slideTime: this.slide,
    };
  }
}

const stepFor = (game, seconds) => {
  for (let step = 0; step < seconds / RULES.fixedStep; step++) game.step(RULES.fixedStep);
};

export function runSelfTests() {
  const game = new Sprint();
  const checks = {};
  const check = (name, detail, test) => {
    try {
      game.reset(0);
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  };
  check('lifecycle', 'Only live simulation advances the tick, and pause preserves position.', () => {
    stepFor(game, 0.2);
    const { tick, distance } = game.getStats();
    game.action('pause');
    stepFor(game, 0.3);
    return game.getState().phase === 'paused' && game.getStats().tick === tick &&
      game.z === distance && game.action('resume') && game.phase === 'playing';
  });
  check('laneDodge', 'Switching lanes clears a solid barrier.', () => {
    game.z = 53;
    game.action('up');
    stepFor(game, 0.25);
    return game.lane === 0 && game.health === 3;
  });
  check('jumpGap', 'A timed jump clears the full ravine and awards a combo.', () => {
    game.z = 81;
    game.action('jump');
    stepFor(game, 0.59);
    return game.z > 93 && game.health === 3 && game.combo === 1;
  });
  check('slideBeam', 'Sliding lets the runner pass under the energy beam.', () => {
    game.z = 117;
    game.lane = 0;
    game.y = VIEW.lanes[0];
    game.action('slide');
    stepFor(game, 0.24);
    return game.z > 121 && game.health === 3;
  });
  check('boostCombo', 'A boost increases speed and consecutive crate hits multiply score.', () => {
    game.z = 16;
    stepFor(game, 1.05);
    return game.z > 45 && game.speed > game.track.speed && game.combo === 3 && game.score >= 650;
  });
  check('finishAndNext', 'Finishing banks health points and opens the next authored track.', () => {
    game.z = game.track.length - 0.1;
    stepFor(game, 0.02);
    return game.getState().result === 'win' && game.score >= 300 &&
      game.action('next_level') && game.level === 1 && game.score === 0 && game.z === 0;
  });
  check('wipeoutAndRetry', 'A missed ravine costs the last integrity bar, and retry resets the run.', () => {
    game.z = 85.9;
    game.health = 1;
    stepFor(game, 0.03);
    return game.getState().result === 'loss' && game.action('restart') &&
      game.phase === 'playing' && game.health === RULES.maxHealth;
  });
  return checks;
}
