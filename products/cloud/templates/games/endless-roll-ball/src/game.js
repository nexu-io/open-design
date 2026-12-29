import { LEVELS, RULES } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const smooth = t => t * t * (3 - 2 * t);

export function roadX(level, z) {
  let x = 0;
  for (const feature of level.features) {
    if (z < feature.z) break;
    if (feature.kind === 'turn') {
      const t = clamp((z - feature.z) / (feature.end - feature.z), 0, 1);
      x = feature.from + (feature.to - feature.from) * smooth(t);
    }
  }
  return x;
}

export class RollGame {
  constructor() {
    this.tick = 0;
    this.reset(0, 'title');
  }

  reset(index, phase) {
    this.index = index;
    this.level = LEVELS[index];
    this.phase = phase;
    this.x = 0;
    this.z = 0;
    this.height = 0;
    this.featureIndex = 0;
    this.armed = null;
    this.active = null;
    this.bonus = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.perfects = 0;
    this.events = [];
    this.reason = '';
  }

  get score() {
    return Math.floor(this.z * 4) + this.bonus;
  }

  get nextFeature() {
    return this.level.features[this.featureIndex];
  }

  get tapRange() {
    return this.level.speed * this.level.tapSeconds;
  }

  action(kind = 'tap') {
    if (this.phase !== 'playing' || !this.nextFeature || this.armed) return false;
    const feature = this.nextFeature;
    const distance = feature.z - this.z;
    if (distance <= 0 || distance > this.tapRange || (kind !== 'tap' && kind !== feature.kind)) return false;
    this.armed = { perfect: distance <= this.tapRange * RULES.perfectRatio };
    this.emit('armed');
    return true;
  }

  emit(type, data = {}) {
    this.events.push({ type, x: this.x, z: this.z, height: this.height, ...data });
  }

  update(dt) {
    if (this.phase !== 'playing' || dt <= 0) return;
    this.tick++;
    const ahead = this.nextFeature;
    const nextZ = Math.min(this.level.finish, this.z + this.level.speed * dt);
    if (ahead && nextZ >= ahead.z) {
      this.z = ahead.z;
      if (!this.armed) {
        this.reason = ahead.kind === 'jump' ? 'Missed the jump' : 'Missed the turn';
        this.phase = 'gameover';
        this.emit('fall');
        return;
      }
      this.active = { ...ahead, perfect: this.armed.perfect };
      this.featureIndex++;
      this.armed = null;
      this.emit(ahead.kind);
    }

    this.z = nextZ;
    this.x = roadX(this.level, this.z);
    if (this.active) {
      const move = this.active;
      const end = move.end + (move.kind === 'jump' ? RULES.jumpRunout : 0);
      const t = clamp((this.z - move.z) / (end - move.z), 0, 1);
      this.height = move.kind === 'jump' ? 4 * RULES.jumpHeight * t * (1 - t) : 0;
      if (t === 1) {
        this.combo++;
        this.bestCombo = Math.max(this.combo, this.bestCombo);
        if (move.perfect) this.perfects++;
        const points = (move.perfect ? 120 : 75) + 25 * Math.min(this.combo - 1, RULES.chainCap);
        this.bonus += points;
        this.emit('clear', { points, perfect: move.perfect, combo: this.combo, kind: move.kind });
        this.active = null;
      }
    }

    if (this.z === this.level.finish) {
      this.bonus += 300;
      this.phase = 'victory';
      this.emit('finish');
    }
  }
}
