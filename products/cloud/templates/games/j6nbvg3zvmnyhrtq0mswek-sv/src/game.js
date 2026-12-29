import { FIELD, STAGES } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const { width, top, bottom, shipX, shipRadius, rewindSeconds } = FIELD;
const titleY = (top + bottom) / 2;
const rewindFrames = Math.ceil(rewindSeconds / FIELD.step);

export function hitboxes(obstacle, stage) {
  const { type, x, y, width, height, age, polarity } = obstacle;
  if (type !== 'gate') return [{ x, y: y - height / 2, width, height }];
  const gap = stage.gap + (1 + Math.sin(age * 3.3 * polarity)) * 19;
  const upper = Math.max(top, y - gap / 2);
  const lower = Math.min(bottom, y + gap / 2);
  return [
    { x, y: top, width, height: upper - top },
    { x, y: lower, width, height: bottom - lower },
  ];
}

function touchesShip(rect, y) {
  if (rect.height <= 0) return false;
  const dx = shipX - clamp(shipX, rect.x, rect.x + rect.width);
  const dy = y - clamp(y, rect.y, rect.y + rect.height);
  return dx * dx + dy * dy < shipRadius ** 2;
}

export class Game {
  constructor() {
    this.tick = 0;
    this.reset(0, 'title');
  }

  get stage() { return STAGES[this.stageIndex]; }

  reset(stageIndex = this.stageIndex, phase = 'playing') {
    this.stageIndex = clamp(stageIndex, 0, STAGES.length - 1);
    this.phase = phase;
    this.time = 0;
    this.spawnIndex = 0;
    this.score = 0;
    this.y = titleY;
    this.targetY = titleY;
    this.obstacles = [];
    this.history = new Array(rewindFrames);
    this.historyEnd = 0;
    this.historySize = 0;
    this.fuel = rewindSeconds;
    this.furthestPass = 0;
    this.rewindHeld = false;
    this.rewinding = false;
    this.events = [];
  }

  steer(y) {
    if (this.phase !== 'playing' || !Number.isFinite(y)) return false;
    this.targetY = clamp(y, top + shipRadius, bottom - shipRadius);
    return true;
  }

  holdRewind(held) {
    if (held && this.phase !== 'playing') return false;
    this.rewindHeld = held;
    return true;
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.holdRewind(false);
    this.rewinding = false;
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  next() {
    if (this.phase !== 'victory' || this.stageIndex + 1 >= STAGES.length) return false;
    this.reset(this.stageIndex + 1);
    return true;
  }

  remember() {
    this.history[this.historyEnd] = {
      time: this.time,
      score: this.score,
      y: this.y,
      spawnIndex: this.spawnIndex,
      obstacles: this.obstacles.map(obstacle => ({ ...obstacle })),
    };
    this.historyEnd = (this.historyEnd + 1) % rewindFrames;
    this.historySize = Math.min(this.historySize + 1, rewindFrames);
  }

  rewind(dt) {
    const frames = Math.min(FIELD.rewindRate, this.historySize, Math.floor((this.fuel + 1e-8) / dt));
    for (let i = 0; i < frames; i++) {
      this.historyEnd = (this.historyEnd + rewindFrames - 1) % rewindFrames;
      const { time, score, y, spawnIndex, obstacles } = this.history[this.historyEnd];
      this.history[this.historyEnd] = undefined;
      this.historySize--;
      Object.assign(this, { time, score, y, targetY: y, spawnIndex, obstacles });
    }
    this.fuel = Math.max(0, this.fuel - dt * frames);
    if (frames && !this.rewinding) this.events.push({ type: 'rewind' });
    this.rewinding = frames > 0;
    return this.rewinding;
  }

  step(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (this.rewindHeld) {
      if (this.rewind(dt)) return;
      this.rewindHeld = false;
    }
    this.rewinding = false;
    this.remember();
    this.time += dt;
    this.y += clamp(this.targetY - this.y, -FIELD.steering * dt, FIELD.steering * dt);
    const { patterns, speed } = this.stage;
    while (this.spawnIndex < patterns.length && patterns[this.spawnIndex].at <= this.time) {
      const pattern = patterns[this.spawnIndex++];
      this.obstacles.push({ ...pattern, x: width + 8, y: pattern.lane, age: 0, passed: false });
    }

    for (const obstacle of this.obstacles) {
      obstacle.x -= speed * dt;
      obstacle.age += dt;
      if (obstacle.type === 'sine') {
        obstacle.y = obstacle.lane + Math.sin(obstacle.age * 2.45) * 65 * obstacle.polarity;
      }
      if (obstacle.type === 'tracker' && obstacle.x > shipX + FIELD.trackerLockRange) {
        obstacle.y += clamp(this.y - obstacle.y, -113 * dt, 113 * dt);
      }
      obstacle.y = clamp(obstacle.y, top + 51, bottom - 51);
      if (!obstacle.passed && hitboxes(obstacle, this.stage).some(rect => touchesShip(rect, this.y))) {
        this.phase = 'gameover';
        this.rewindHeld = false;
        this.events.push({ type: 'crash', y: this.y });
        return;
      }
      if (!obstacle.passed && obstacle.x + obstacle.width < shipX - shipRadius) {
        obstacle.passed = true;
        this.score += FIELD.points;
        if (this.score > this.furthestPass) {
          this.furthestPass = this.score;
          this.fuel = Math.min(rewindSeconds, this.fuel + FIELD.chargePerPass);
        }
        this.events.push({ type: 'pass', y: this.y, streak: this.score / FIELD.points });
      }
    }

    this.obstacles = this.obstacles.filter(obstacle => obstacle.x + obstacle.width > -12);
    if (this.spawnIndex === patterns.length && this.obstacles.length === 0) {
      this.phase = 'victory';
      this.events.push({ type: 'clear', y: this.y });
    }
  }
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: test(new Game()) === true, detail };
    } catch (error) {
      results[name] = { pass: false, detail: `${detail} (${error.message})` };
    }
  }
  check('fixedTick', 'Only a playing update advances the tick.', game => {
    game.step(FIELD.step);
    game.reset();
    game.step(FIELD.step);
    game.pause();
    game.step(FIELD.step);
    return game.tick === 1 && game.resume() && game.phase === 'playing';
  });
  check('boundedSteering', 'Flight is clamped to the corridor.', game => {
    game.reset();
    game.steer(-200);
    for (let i = 0; i < 40; i++) game.step(FIELD.step);
    return game.y === top + shipRadius && !game.steer(NaN);
  });
  check('passScoresOnce', 'One obstacle pass awards exactly ten points.', game => {
    game.reset();
    game.obstacles.push({ type: 'block', x: shipX - shipRadius - 2, y: top + 51, width: 1, height: 10, age: 0 });
    game.step(FIELD.step);
    game.step(FIELD.step);
    return game.score === FIELD.points && game.events.length === 1;
  });
  check('rewindRestoresTimeline', 'Rewind restores steering, obstacles and score while spending charge.', game => {
    game.reset();
    game.obstacles.push({ type: 'block', x: shipX - shipRadius - 2, y: top + 51, width: 1, height: 10, age: 0 });
    game.steer(560);
    game.step(FIELD.step);
    game.step(FIELD.step);
    game.holdRewind(true);
    game.step(FIELD.step);
    return game.time === 0 && game.y === titleY && game.score === 0
      && !game.obstacles[0].passed && game.fuel < rewindSeconds;
  });
  check('emptyHistoryResumesFlight', 'A held rewind stops at the earliest available frame.', game => {
    game.reset();
    game.step(FIELD.step);
    game.holdRewind(true);
    game.step(FIELD.step);
    game.step(FIELD.step);
    game.step(FIELD.step);
    return game.time === 2 * FIELD.step && !game.rewinding && !game.rewindHeld;
  });
  check('pistonCollision', 'A gate opening clears the ship and its piston breaches the hull.', game => {
    game.reset(4);
    const gate = { type: 'gate', x: shipX - 3, y: titleY, width: 38, age: 0, polarity: 1 };
    game.obstacles.push(gate);
    game.step(FIELD.step);
    if (game.phase !== 'playing') return false;
    game.y = game.targetY = top + 30;
    game.step(FIELD.step);
    return game.phase === 'gameover' && game.events.at(-1).type === 'crash';
  });
  check('stageProgression', 'Clearing an authored stage unlocks the next flight.', game => {
    game.reset();
    game.spawnIndex = game.stage.patterns.length;
    game.step(FIELD.step);
    return game.phase === 'victory' && game.next() && game.stageIndex === 1 && game.score === 0;
  });
  return results;
}
