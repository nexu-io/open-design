import { FIELD, STAGES, clamp } from './config.js';

const names = { o: 'orb', '+': 'high', t: 'thorn', b: 'bramble', p: 'pad', s: 'sweeper' };

export class Game {
  constructor(level = 0) {
    this.level = level;
    this.tick = 0;
    this.phase = 'ready';
    this.reset();
  }

  reset() {
    this.x = this.target = this.z = this.vz = this.lean = 0;
    this.distance = this.time = this.score = this.combo = this.bestCombo = this.orbs = this.mercy = 0;
    this.hearts = FIELD.hearts;
    this.events = [];
    this.stage = STAGES[this.level];
    this.objects = this.stage.rows.flatMap((row, index) => [...row].flatMap((symbol, lane) =>
      symbol === '.' ? [] : [{
        kind: names[symbol], lane: FIELD.lanes[lane], row: index,
        distance: FIELD.firstRow + index * FIELD.rowGap, used: false,
      }]
    ));
    this.finish = FIELD.firstRow + (this.stage.rows.length - 1) * FIELD.rowGap + FIELD.finishGap;
  }

  select(level) {
    if (!Number.isInteger(level) || level < 0 || level >= STAGES.length || this.phase === 'playing') return false;
    this.level = level;
    this.reset();
    this.phase = 'ready';
    return true;
  }

  start() {
    this.reset();
    this.phase = 'playing';
    this.events.push({ kind: 'start' });
    return true;
  }

  steer(target) {
    if (this.phase !== 'playing' || !Number.isFinite(target)) return false;
    this.target = clamp(target, -FIELD.edge, FIELD.edge);
    return true;
  }

  hop() {
    if (this.phase !== 'playing' || this.z > 1 || this.vz > 0) return false;
    this.vz = FIELD.jump;
    this.events.push({ kind: 'jump', x: this.x, z: 0 });
    return true;
  }

  action(name, value) {
    switch (name) {
      case 'start': return this.phase === 'ready' && this.start();
      case 'restart': return this.start();
      case 'pause':
        if (this.phase !== 'playing') return false;
        this.phase = 'paused';
        return true;
      case 'resume':
        if (this.phase !== 'paused') return false;
        this.phase = 'playing';
        return true;
      case 'next_level':
        if (this.phase !== 'win' || this.level + 1 >= STAGES.length) return false;
        this.select(this.level + 1);
        return this.start();
      case 'select_level': return this.phase === 'ready' && this.select(value - 1);
      case 'steer':
      case 'drag': return this.steer(value);
      case 'left': return this.steer(Math.max(-1, Math.round(this.target) - 1));
      case 'right': return this.steer(Math.min(1, Math.round(this.target) + 1));
      case 'tap': {
        const moved = this.steer(value);
        return this.hop() || moved;
      }
      case 'jump':
      case 'bounce': return this.hop();
      default: return false;
    }
  }

  objectLane(object) {
    if (object.kind !== 'sweeper') return object.lane;
    const from = object.lane || (object.row % 2 ? 1 : -1);
    const travel = Math.sin(this.time * 2.9 + object.row * .93);
    return from * (.34 + .66 * travel);
  }

  contact(object, lane, delta) {
    const { kind } = object;
    if (kind === 'orb' || kind === 'high') {
      const high = kind === 'high';
      if (Math.abs(this.z - (high ? 88 : 20)) > (high ? 42 : 47)) return;
      const points = (high ? 150 : 100) + Math.min(this.combo, 9) * 25;
      this.orbs++;
      this.combo++;
      this.bestCombo = Math.max(this.combo, this.bestCombo);
      this.score += points;
      this.events.push({ kind: 'collect', x: lane, z: this.z + 36, points, combo: this.combo });
    } else if (kind === 'pad') {
      if (this.z > 23) return;
      const beat = FIELD.rowGap / this.stage.speed;
      this.vz = FIELD.springLift / beat + FIELD.gravity * beat / 2;
      this.events.push({ kind: 'spring', x: lane, z: 0 });
    } else {
      if (this.mercy > 0 || (kind !== 'bramble' && this.z > 39)) return;
      if (kind === 'bramble' && Math.abs(delta) > 22) return;
      this.hearts--;
      this.combo = 0;
      this.mercy = FIELD.mercy;
      this.events.push({ kind: 'hit', x: this.x, z: this.z });
      if (this.hearts === 0) {
        this.phase = 'loss';
        this.events.push({ kind: 'loss' });
      }
    }
    object.used = true;
  }

  step(dt) {
    if (this.phase !== 'playing' || dt <= 0 || !Number.isFinite(dt)) return;
    this.tick++;
    this.time += dt;
    this.distance += this.stage.speed * dt;
    this.mercy = Math.max(0, this.mercy - dt);
    const gap = this.target - this.x;
    this.x += gap * (1 - Math.exp(-FIELD.steering * dt));
    this.lean += (clamp(gap * .7, -.48, .48) - this.lean) * Math.min(1, dt * 12);

    if (this.z > 0 || this.vz > 0) {
      this.vz -= FIELD.gravity * dt;
      this.z = Math.max(0, this.z + this.vz * dt);
      if (!this.z) {
        this.vz = 0;
        this.events.push({ kind: 'land', x: this.x, z: 0 });
      }
    }

    for (const object of this.objects) {
      if (object.used) continue;
      const delta = object.distance - this.distance;
      if (delta < -27) {
        object.used = true;
        continue;
      }
      if (delta > 26) break;
      const lane = this.objectLane(object);
      const range = object.kind === 'bramble' ? .42 : .37;
      if (Math.abs(this.x - lane) <= range) this.contact(object, lane, delta);
      if (this.phase === 'loss') return;
    }

    if (this.distance >= this.finish) {
      this.score += this.hearts * 250;
      this.phase = 'win';
      this.events.push({ kind: 'win', x: this.x, z: 38 });
    }
  }

  getState() {
    const result = this.phase === 'win' || this.phase === 'loss' ? this.phase : null;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.x, z: this.z } },
      phase: this.phase,
      result,
    };
  }

  getStats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick, hearts: this.hearts,
      orbs: this.orbs, combo: this.combo, bestCombo: this.bestCombo,
      progress: clamp(this.distance / this.finish, 0, 1),
    };
  }

  drainEvents() {
    return this.events.splice(0);
  }
}
