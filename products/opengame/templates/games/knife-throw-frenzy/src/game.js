import { FIELD, SCORING, STAGES } from './config.js';

const BOTTOM = Math.PI / 2;
const TAU = Math.PI * 2;
const IMPACT = FIELD.y + FIELD.radius - 3;
const degrees = (angle) => angle * Math.PI / 180;
const wrap = (angle) => ((angle + Math.PI) % TAU + TAU) % TAU - Math.PI;

export function rotationAt(stage, time) {
  return -.47 + stage.speed * time + stage.sway * Math.sin(stage.tempo * time) / stage.tempo;
}

// Clip the exposed blade's centerline against the incoming knife's padded footprint.
function crossesKnife(angle, tip) {
  const x = Math.cos(angle);
  const y = Math.sin(angle);
  if (y <= 0 || Math.abs(x) * (FIELD.radius + 6) > 13) return false;
  const near = Math.max(FIELD.radius + 6, (tip - FIELD.y - 4) / y);
  const far = Math.min(
    FIELD.radius + FIELD.knifeLength - 3,
    (tip + FIELD.knifeLength - FIELD.y + 4) / y,
    x === 0 ? Infinity : 13 / Math.abs(x),
  );
  return near <= far;
}

export class Game {
  constructor(index = 0) {
    this.selected = index;
    this.stageIndex = index;
    this.state = 'title';
    this.resetRun();
  }

  get stage() { return STAGES[this.stageIndex]; }

  resetRun() {
    this.stageStart = null;
    this.score = 0;
    this.tick = 0;
    this.applesCut = 0;
    this.totalHits = 0;
    this.totalThrows = 0;
    this.resetStage(this.selected);
  }

  resetStage(index) {
    this.stageIndex = index;
    this.time = 0;
    this.rotation = rotationAt(this.stage, 0);
    this.blades = this.stage.blades.map((angle) => ({ angle: BOTTOM + degrees(angle), obstacle: true }));
    this.apples = this.stage.apples.map((angle) => BOTTOM + degrees(angle));
    this.remaining = this.stage.throws;
    this.combo = 0;
    this.lastHit = -Infinity;
    this.flight = null;
    this.events = [];
  }

  selectStage(level) {
    if (this.state !== 'title' || !Number.isInteger(level) || level < 1 || level > STAGES.length) return false;
    this.selected = level - 1;
    this.resetRun();
    return true;
  }

  action(type) {
    switch (type) {
      case 'start':
        if (this.state !== 'title') return false;
        this.resetRun();
        this.state = 'playing';
        return true;
      case 'restart':
        this.resetRun();
        this.state = 'playing';
        return true;
      case 'retry_stage':
        if (this.state !== 'gameover') return false;
        this.score = this.stageStart?.score ?? 0;
        this.applesCut = this.stageStart?.applesCut ?? 0;
        this.totalHits = this.stageStart?.totalHits ?? 0;
        this.totalThrows = this.stageStart?.totalThrows ?? 0;
        this.resetStage(this.stageIndex);
        this.state = 'playing';
        return true;
      case 'pause':
        if (this.state !== 'playing') return false;
        this.state = 'paused';
        return true;
      case 'resume':
        if (this.state !== 'paused') return false;
        this.state = 'playing';
        return true;
      case 'next_level':
        if (this.state !== 'victory' || this.stageIndex >= STAGES.length - 1) return false;
        const { score, applesCut, totalHits, totalThrows } = this;
        this.stageStart = { score, applesCut, totalHits, totalThrows };
        this.resetStage(this.stageIndex + 1);
        this.state = 'playing';
        return true;
      case 'title':
        this.resetRun();
        this.state = 'title';
        return true;
      case 'throw':
        if (this.state !== 'playing' || this.flight || this.remaining === 0) return false;
        this.flight = { y: FIELD.dock };
        this.totalThrows += 1;
        this.events.push({ type: 'throw' });
        return true;
      default:
        return false;
    }
  }

  step(dt) {
    if (this.state !== 'playing') return;
    this.tick += 1;
    this.time += dt;
    this.rotation = rotationAt(this.stage, this.time);
    if (!this.flight) return;

    this.flight.y = Math.max(IMPACT, this.flight.y - FIELD.flightSpeed * dt);
    if (this.blades.some(({ angle }) => crossesKnife(angle + this.rotation, this.flight.y))) {
      this.events.push({ type: 'clash', y: this.flight.y });
      this.flight = null;
      this.state = 'gameover';
      return;
    }
    if (this.flight.y > IMPACT) return;

    this.flight = null;
    const angle = BOTTOM - this.rotation;
    this.blades.push({ angle, obstacle: false });
    this.remaining -= 1;
    this.totalHits += 1;
    this.combo = this.time - this.lastHit <= SCORING.comboWindow ? this.combo + 1 : 1;
    this.lastHit = this.time;
    const multiplier = Math.min(3, 1 + Math.floor((this.combo - 1) / 2));
    const points = SCORING.hit * multiplier;
    this.score += points;
    this.events.push({ type: 'hit', points, multiplier, y: IMPACT });

    const apple = this.apples.findIndex((position) => Math.abs(wrap(position - angle)) < .15);
    if (apple !== -1) {
      this.apples.splice(apple, 1);
      this.applesCut += 1;
      this.score += SCORING.apple;
      this.events.push({ type: 'apple', points: SCORING.apple, y: IMPACT + 13 });
    }

    if (this.remaining === 0) {
      const bonus = this.stage.boss ? SCORING.boss : SCORING.clear;
      this.score += bonus;
      this.state = 'victory';
      this.events.push({ type: 'clear', points: bonus, boss: Boolean(this.stage.boss), y: IMPACT });
    }
  }

  drainEvents() {
    return this.events.splice(0);
  }

  getStats() {
    return {
      score: this.score,
      level: this.stageIndex + 1,
      tick: this.tick,
      remaining: this.remaining,
      hits: this.totalHits,
      throws: this.totalThrows,
      apples: this.applesCut,
      combo: this.combo,
    };
  }
}
